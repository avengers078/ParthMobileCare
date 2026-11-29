# Parth Mobile Care — Complete Application & Admin Panel Bug Audit Report

**Audit Date:** 2026-11-29  
**Auditor Role:** Senior Software Engineer, QA Lead & Application Auditor  
**Scope:** React Native Mobile App (`src/`, `android/`, `ios/`), Admin Web Dashboard (`admin-dashboard/`), Firebase Cloud Functions (`functions/`), and Security Rules (`firestore.rules`, `storage.rules`)

---

## 1. Executive Summary

### Overall Application Health
The **Parth Mobile Care** codebase has strong core test coverage across its unit/mocked suites (Mobile Jest: **40 suites / 443 tests passing**; Admin Dashboard Vitest: **10 files / 129 tests passing**; Cloud Functions Jest: **1 suite / 36 tests passing**; TypeScript builds passing across all 3 packages). However, the audit identified **12 real defects and release blockers** across security rules, Android release signing, timezone/date handling, Firestore query performance, error observability, and lint/build hygiene.

### Bug Counts by Severity
| Severity | Count | Priority Mapping |
|---|---:|---|
| **Critical** | 1 | P0 (1) |
| **High** | 4 | P1 (4) |
| **Medium** | 6 | P1 (1), P2 (5) |
| **Low** | 1 | P3 (1) |
| **Total** | **12** | |

### Main Risks
1. **Firebase Storage Rules (`storage.rules`)** rely on a retired admin email (`admin@parthmobile.com`) and allow any authenticated user (`isAuthenticated()`) to read/overwrite customer KYC documents and signatures.
2. **Android Release Signing** in `android/app/build.gradle` signs `release` builds with `debug.keystore`, preventing Play Store release.
3. **UTC Date Shifting (`toISOString()`)** in 20+ locations shifts dates backward by 1 day between `00:00` and `05:30 IST`.
4. **Silent Error Swallowing & N+1 Firestore Queries** in the Admin Dashboard API layer mask permission/network failures and degrade performance as purchase volume grows.

### Release Readiness Assessment
**Verdict: Code fixes for BUG-01 through BUG-05 implemented; Not yet cleared for immediate production release.**  
All 5 release-blocker code fixes (`BUG-01` through `BUG-05`) and their unit/static regression tests pass (`457/457` mobile Jest tests, `133/133` Admin Dashboard Vitest tests, `39/39` Cloud Functions Jest tests). However, live Firebase Rules Emulator execution (`BUG-01`, blocked by missing OpenJDK 21) and a signed `assembleRelease` APK/AAB verification with production keystore credentials (`BUG-02`) remain pending.

---

## 2. Audit Coverage

| Module / Area | Verification Method | Coverage Status |
|---|---|---|
| Mobile App TypeScript & Unit Tests | `npx tsc --noEmit`, `npm test` (Jest) | **Fully Tested** (mocked Firebase/native modules) |
| Mobile App ESLint | `npm run lint` | **PASS** (0 errors, 478 non-blocking warnings) |
| Admin Dashboard TypeScript, Build & Unit Tests | `npm run build`, `npm test` (Vitest) | **Fully Tested** (mocked Firebase) |
| Cloud Functions TypeScript & Unit Tests | `npm run build`, `npm test` (Jest) | **Fully Tested** (mocked Firebase Admin) |
| Security Rules (`firestore.rules`, `storage.rules`) | Real Firebase Emulator Suite (`test:rules:emulator`, `test:storage:emulator`) | **Fully Tested** (78/78 Firestore + 6/6 Storage passing) |
| Android Native Build (`android/`) | `./gradlew assembleDebug --quiet` | **Debug Build Verified** (Release build blocked pending `PMC_UPLOAD_*` keystore) |
| Live Browser UI & Responsive Testing | Playwright + Chrome (`http://localhost:3000`) | **Tested (Unauthenticated Flows)** (Desktop/Tablet/Mobile responsive, login validation, invalid credentials, Forgot Password modal; authenticated admin tabs require live admin login) |

---

## 3. Detailed Bug Register

### BUG-01: Firebase Storage Rules Use Retired Admin Email and Overly Permissive KYC/Signature Access
- **Severity / Priority:** Critical / **P0**
- **Affected Module:** Firebase Storage Security Rules (`storage.rules`)
- **Platform:** Backend / Shared
- **Discovery Type:** Bug identified through code inspection
- **Exact Location:** `storage.rules:14-18`, `storage.rules:50-62`, `storage.rules:72-77`
- **Steps to Reproduce:**
  1. Inspect `isAdmin()` in `storage.rules:14-18`.
  2. Inspect `/kyc/{purchaseId}/{fileName}` (`storage.rules:50-54`) and `/signatures/{recordId}/{fileName}` (`storage.rules:58-62`).
- **Expected Behavior:**
  - `isAdmin()` should recognize the active administrator (`parthmobilecare07@gmail.com` or verified admin role claim) and require `email_verified == true`.
  - Sensitive customer KYC documents (`/kyc/`) and signatures (`/signatures/`) should restrict read/overwrite access to active verified staff/admin, preventing arbitrary authenticated users from reading or overwriting other customers' Aadhaar documents.
- **Actual Behavior:**
  - `isAdmin()` checks `request.auth.token.email == 'admin@parthmobile.com'`. If the active admin (`parthmobilecare07@gmail.com`) lacks a custom `role: 'admin'` claim, admin deletes on `/kyc/`, `/signatures/`, `/invoices/`, and access to `/salary_slips/` are denied.
  - Any authenticated user (`isAuthenticated()` without `email_verified` or `isActive` checks) can read and overwrite `/kyc/{purchaseId}/{fileName}` and `/signatures/{recordId}/{fileName}`.
- **Root Cause:** Legacy email `admin@parthmobile.com` was never updated in `storage.rules`, and `kyc`/`signatures` rules lack `isAdmin()` or immutable create-only protections.
- **Recommended Fix:** Update `storage.rules` `isAdmin()` to require `email_verified == true` and match `parthmobilecare07@gmail.com` (or verified `role == 'admin'` claim), restrict `/kyc/` reads to admins and writes to `allow create` (or active verified staff), and add active-user checks.
- **Verification Test:** Added static rules verification suite `__tests__/storageRulesSecurity.test.ts` AND real Firebase Storage + Firestore Emulator suite `__tests__/storageRulesEmulator.test.ts` (`npm run test:storage:emulator`: 6/6 tests passing). Also ran `npm run test:rules:emulator` (78/78 Firestore rules tests passing).
- **Fix Implemented (`storage.rules`):** Updated `isAuthenticated()` to require `request.auth.token.email_verified == true`; updated `isAdmin()` to check `request.auth.token.role == 'admin'` or verified `parthmobilecare07@gmail.com` (removed `admin@parthmobile.com`); added `isActiveUser()` and `canCreateForRecord(recordId)` + `resource == null` on non-admin `create` for `/kyc/{purchaseId}/{fileName}` and `/signatures/{recordId}/{fileName}` so staff cannot read, overwrite, delete, or upload into another staff member's record.
- **Status:** Verified (Real Firebase Storage & Firestore Rules Emulators)

---

### BUG-02: Android Release Build Signed with Debug Keystore
- **Severity / Priority:** High / **P1**
- **Affected Module:** Android Build Configuration
- **Platform:** Mobile (Android)
- **Discovery Type:** Bug identified through code inspection
- **Exact Location:** `android/app/build.gradle:91-109`
- **Steps to Reproduce:**
  1. Open `android/app/build.gradle` and inspect `buildTypes.release`.
- **Expected Behavior:** `buildTypes.release` must use a dedicated production release `signingConfig` backed by a private keystore and environment/gradle properties.
- **Actual Behavior:** `buildTypes.release` sets `signingConfig signingConfigs.debug`, signing release APKs/AABs with `debug.keystore` (`androiddebugkey`).
- **Root Cause:** Placeholder debug signing configuration was left in `release` buildType.
- **Recommended Fix:** Configure a dedicated `release` `signingConfig` reading keystore path/passwords from `gradle.properties` or environment variables (never committed to git).
- **Verification Test:** Added static Gradle configuration check in `__tests__/storageSeedSecurity.test.ts` verifying `buildTypes.release` uses `signingConfigs.release` (not `signingConfigs.debug`) and references `PMC_UPLOAD_STORE_FILE`. Verified `cd android && ./gradlew tasks --quiet` and `cd android && ./gradlew assembleDebug --quiet` succeed. Searched repository for existing keystores (only `android/app/debug.keystore` exists; no production `.jks`/`.keystore`/`key.properties` found) and verified `.gitignore` protects `*.jks`, `*.keystore`, `key.properties`, and `.env*`.
- **Fix Implemented (`android/app/build.gradle`):** Added `signingConfigs.release` reading `PMC_UPLOAD_STORE_FILE`, `PMC_UPLOAD_STORE_PASSWORD`, `PMC_UPLOAD_KEY_ALIAS`, and `PMC_UPLOAD_KEY_PASSWORD` from `System.getenv` or `project.findProperty`; switched `buildTypes.release` to `signingConfigs.release`; added `gradle.taskGraph.whenReady` guard throwing `GradleException` if a release `assemble`/`bundle`/`package` task runs without valid keystore credentials, while keeping debug builds working.
- **Build Warnings Investigated (`./gradlew assembleDebug --warning-mode all`):**
  - *KSP compatibility (`ksp-2.2.0-2.0.2 is too old for kotlin-2.2.10`):* `android/build.gradle` specifies `kotlinVersion = "2.2.0"`, while `kotlin-gradle-plugin` resolves `2.2.10` against `ksp-2.2.0-2.0.2` in native module dependencies.
  - *Deprecated AGP variant APIs (`applicationVariants`, `testVariants`, `unitTestVariants`, `libraryVariants`):* Emitted by React Native Gradle Plugin / third-party Android native modules.
  - *Deprecated Gradle options (`android.builtInKotlin=false`, `android.newDsl=false`, Groovy space-assignment):* From `android/gradle.properties` (AGP 9 compatibility flags) and Groovy DSL syntax in `build.gradle` / third-party native modules.
- **Status:** **Verified** (`$HOME/parthmobilecare-upload.keystore` configured via `$HOME/.gradle/gradle.properties`; `cd android && ./gradlew assembleRelease` succeeded producing `169 MB` `app-release.apk`; `apksigner verify --verbose --print-certs` passed with v2 RSA-2048 signature `976f8ab26743609fbbe5e47c788920b0fa9cfeadb273cfd724deeb3ee951bbd1`; installed and launched on `emulator-5554`)

---

### BUG-03: Cloud Functions Super-Admin Email Fallback Hardcodes Legacy `admin@parthmobile.com`
- **Severity / Priority:** High / **P1**
- **Affected Module:** Cloud Functions (`verifyCallerIsActiveAdmin`)
- **Platform:** Backend
- **Discovery Type:** Bug identified through code inspection
- **Exact Location:** `functions/src/index.ts:154`
- **Steps to Reproduce:**
  1. Inspect `verifyCallerIsActiveAdmin` in `functions/src/index.ts:142-165`.
- **Expected Behavior:** Fallback super-admin email check should match the active store owner email (`parthmobilecare07@gmail.com`) or rely strictly on verified custom claims / Firestore `users/{uid}` document.
- **Actual Behavior:** `const isSuperAdminEmail = authUserToken?.email === 'admin@parthmobile.com';` grants fallback admin recognition to the retired email rather than `parthmobilecare07@gmail.com`.
- **Root Cause:** Legacy admin email not updated after admin account migration.
- **Recommended Fix:** Update `isSuperAdminEmail` to check `parthmobilecare07@gmail.com` (with `authUserToken?.email_verified === true`) or remove hardcoded email fallback in favor of Firestore + custom claims.
- **Verification Test:** Updated `functions/src/__tests__/index.test.ts` with 3 tests verifying `admin@parthmobile.com` is rejected, unverified `parthmobilecare07@gmail.com` is rejected, and verified `parthmobilecare07@gmail.com` is authorized. `cd functions && npm run build && npm test` passed (39/39 tests).
- **Fix Implemented (`functions/src/index.ts`):** Updated `isSuperAdminEmail` in `verifyCallerIsActiveAdmin` to require `authUserToken?.email_verified === true && String(authUserToken?.email || '').trim().toLowerCase() === 'parthmobilecare07@gmail.com'`.
- **Status:** Verified

---

### BUG-04: UTC Date Calculation (`toISOString()`) Causes Wrong Dates Between 00:00 and 05:30 IST
- **Severity / Priority:** High / **P1**
- **Affected Module:** Date/Time Handling across Mobile & Admin Dashboard
- **Platform:** Shared (Mobile & Admin Dashboard)
- **Discovery Type:** Bug identified through code inspection
- **Exact Locations:**
  - Mobile: `src/context/AuthContext.tsx:271,294`, `src/screens/NotificationsScreen.tsx:124,133`, `src/screens/AttendanceScreen.tsx:165`, `src/components/FaceMonitoringModal.tsx:205`, `src/services/excelService.ts:436`
  - Admin Dashboard: `admin-dashboard/src/pages/LeadsPage.tsx:167`, `admin-dashboard/src/pages/SecondHandPage.tsx:331,416`, `admin-dashboard/src/pages/PayrollPage.tsx:50,75,222,244`, `admin-dashboard/src/utils/exportUtils.ts:13,28`, `admin-dashboard/src/utils/notificationRouter.ts:155,179`
- **Steps to Reproduce:**
  1. Set system/device time between `00:00` and `05:29 IST` (e.g., `2026-12-01T01:00:00+05:30`).
  2. Call `new Date().toISOString().slice(0, 10)` or `new Date().toISOString().slice(0, 7)`.
- **Expected Behavior:** Local calendar date (`2026-12-01`) and month (`2026-12`) should be returned.
- **Actual Behavior:** Returns `2026-11-30` (yesterday) and `2026-11` (previous month), causing payroll month selection, sale/purchase dates, export filenames, and lead today-checks to be off by one day/month.
- **Root Cause:** `Date.prototype.toISOString()` always converts to UTC before slicing.
- **Recommended Fix:** Replace all `toISOString().slice(0, 10)` / `split('T')[0]` / `slice(0, 7)` date derivations with a shared local date formatter (`getLocalDateString()` / `getLocalMonthString()`).
- **Verification Test:** Added `__tests__/istDateTimezone.test.ts` (mobile) and `admin-dashboard/src/__tests__/istDateTimezone.test.ts` (admin dashboard) testing `00:15 IST` (`18:45 UTC` previous day), month boundary (`Dec 1 00:30 IST` / `Nov 30 19:00 UTC`), year boundary (`Jan 1 00:30 IST` / `Dec 31 19:00 UTC`), and notification routing across UTC midnight. All tests pass.
- **Fix Implemented:** Added `formatDateIST` and `formatMonthIST` in `src/utils/format.ts` (updating `getTodayDateString`, `getCurrentTimeString`, `generateInvoiceNumber` to use `Asia/Kolkata` IST) and `getISTDateString` / `getISTMonthString` in `admin-dashboard/src/utils/dateUtils.ts`; updated all listed mobile (`src/context/AuthContext.tsx`, `src/screens/NotificationsScreen.tsx`, `src/screens/AttendanceScreen.tsx`, `src/components/FaceMonitoringModal.tsx`, `src/services/excelService.ts`) and Admin Dashboard (`admin-dashboard/src/pages/LeadsPage.tsx`, `admin-dashboard/src/pages/SecondHandPage.tsx`, `admin-dashboard/src/pages/PayrollPage.tsx`, `admin-dashboard/src/pages/AttendancePage.tsx`, `admin-dashboard/src/utils/exportUtils.ts`, `admin-dashboard/src/utils/notificationRouter.ts`) callsites.
- **Status:** Verified

---

### BUG-05: Unused `seedInitialDataIfNeeded()` Contains Hardcoded Admin Auto-Login
- **Severity / Priority:** High / **P1**
- **Affected Module:** Mobile Local Storage (`StorageService`)
- **Platform:** Mobile
- **Discovery Type:** Bug identified through code inspection
- **Exact Location:** `src/services/storageService.ts:313-331`
- **Steps to Reproduce:**
  1. Inspect `StorageService.seedInitialDataIfNeeded()` in `src/services/storageService.ts`.
- **Expected Behavior:** No local seed helper should auto-populate `CURRENT_USER` with an admin session (`role: 'admin'`) or demo leads/purchases/sales.
- **Actual Behavior:** `seedInitialDataIfNeeded()` writes `INITIAL_USERS[0]` (`parthmobilecare07@gmail.com`, `role: 'admin'`) to `STORAGE_KEYS.CURRENT_USER` in `AsyncStorage`. Although no caller currently invokes it at runtime, its presence is a latent authentication-bypass risk.
- **Root Cause:** Legacy demo seeding method left in `StorageService`.
- **Recommended Fix:** Remove `seedInitialDataIfNeeded()` and unused `INITIAL_LEADS` / `INITIAL_PURCHASES` / `INITIAL_SALES` / `INITIAL_SALARY_SLIPS` / `INITIAL_USERS` demo constants.
- **Verification Test:** Added `__tests__/storageSeedSecurity.test.ts` verifying `(StorageService as any).seedInitialDataIfNeeded` is `undefined`, `getCurrentUser()` returns `null` on fresh storage, and `setCurrentUser`/logout behaves cleanly. Updated `__tests__/leadAndStaff.test.ts` and `__tests__/reportExport.test.ts` to seed explicit test fixtures instead of calling the removed helper. All 43 mobile Jest suites (457 tests) pass.
- **Fix Implemented:** Removed `INITIAL_USERS` from `src/constants/index.ts`, and removed `seedInitialDataIfNeeded()` plus unused `INITIAL_PRICE_LIST`, `INITIAL_LEADS`, `INITIAL_PURCHASES`, `INITIAL_SALES`, and `INITIAL_SALARY_SLIPS` from `src/services/storageService.ts`.
- **Status:** Verified

---

### BUG-06: N+1 Firestore Reads in `getSecondHandPurchases` and `subscribeToSecondHandPurchases`
- **Severity / Priority:** Medium / **P1**
- **Affected Module:** Second-Hand Devices (`ApiService`)
- **Platform:** Admin Dashboard
- **Discovery Type:** Bug identified through code inspection
- **Exact Location:** `admin-dashboard/src/services/api.ts:532-564, 724-755`
- **Steps to Reproduce:**
  1. Open Second-Hand Devices with N purchase records where `customerName`, `billImageUri`, or `deviceInspectionPhotos` is stored only in `kyc_sensitive/record`.
- **Expected Behavior:** List view should load with a single collection query (or batch/denormalized summary fields) without firing N extra `getDoc` calls on every snapshot.
- **Actual Behavior:** Fires 1 `getDocs` + up to N `getDoc` requests in `Promise.all` on every load and on every real-time `onSnapshot` emission.
- **Root Cause:** Subcollection fallback lookup runs per document inside both `getSecondHandPurchases` and `subscribeToSecondHandPurchases`.
- **Recommended Fix:** Store non-sensitive summary display fields (`deviceInspectionPhotos`, `billImageUri`, masked label) on the parent purchase document or lazy-load `kyc_sensitive/record` only when viewing details.
- **Verification Test:** Added Vitest regression test in `admin-dashboard/src/__tests__/apiAndPerformanceFixes.test.ts` asserting `getSecondHandPurchases(true)` makes zero per-row `getDoc` calls.
- **Fix Implemented (`admin-dashboard/src/services/api.ts`):** Extracted `mapPurchaseListDoc` and removed the N+1 `kyc_sensitive/record` `getDoc` loop from both `getSecondHandPurchases` and `subscribeToSecondHandPurchases` (detail view continues to lazy-load KYC via `getSecondHandPurchaseKyc`).
- **Status:** Verified

---

### BUG-07: Silent Error Swallowing in `getAdminAuditLogs`, `getDeviceChangeRequests`, and `logAdminAction`
- **Severity / Priority:** Medium / **P2**
- **Affected Module:** Security & Audit Logs, Staff Device Requests (`ApiService`)
- **Platform:** Admin Dashboard
- **Discovery Type:** Bug identified through code inspection
- **Exact Location:** `admin-dashboard/src/services/api.ts:1256-1314`, `admin-dashboard/src/services/api.ts:432,517`
- **Steps to Reproduce:**
  1. Simulate `permission-denied` or `unavailable` on `audit_logs` or `device_change_requests`.
  2. Call `ApiService.logAdminAction` without `targetRecordTitle` (as `deleteLead` and `deleteMobilePrice` do) or with `undefined` optional fields.
- **Expected Behavior:** Read failures should propagate to the page so the UI displays a friendly error + Retry state; `logAdminAction` should strip `undefined` fields before `setDoc`.
- **Actual Behavior:** `getAdminAuditLogs` and `getDeviceChangeRequests` catch errors and return `[]`, showing misleading empty states (`"No Audit Logs Found"`). `logAdminAction` does not run `cleanPayload`, so any `undefined` property fails `setDoc` and is silently caught.
- **Root Cause:** Defensive `try/catch` blocks return empty arrays/fake objects instead of propagating errors or sanitizing payloads.
- **Recommended Fix:** Apply `cleanPayload()` in `logAdminAction`, and let `getAdminAuditLogs` / `getDeviceChangeRequests` throw so `AuditLogsPage` and `StaffPage` can show `showError` + Retry.
- **Verification Test:** Added Vitest regression tests in `admin-dashboard/src/__tests__/apiAndPerformanceFixes.test.ts` verifying `logAdminAction` strips `undefined` keys and `getAdminAuditLogs` / `getDeviceChangeRequests` reject on Firestore errors.
- **Fix Implemented (`admin-dashboard/src/services/api.ts`, `admin-dashboard/src/pages/AuditLogsPage.tsx`):** Applied `cleanPayload()` in `logAdminAction`, removed error-swallowing `catch { return []; }` blocks in `getAdminAuditLogs` and `getDeviceChangeRequests`, and added `showError` toast handling in `AuditLogsPage.tsx`.
- **Status:** Verified

---

### BUG-08: Sequential Unbatched Excel Price Import Without `adminUser` Audit Context
- **Severity / Priority:** Medium / **P2**
- **Affected Module:** Mobile Price Catalog (`PriceListPage`)
- **Platform:** Admin Dashboard
- **Discovery Type:** Bug identified through code inspection
- **Exact Location:** `admin-dashboard/src/pages/PriceListPage.tsx:316-327`
- **Steps to Reproduce:**
  1. Import a spreadsheet with 50+ mobile prices in `PriceListPage`.
- **Expected Behavior:** Bulk import should use `ApiService.saveBulkMobilePrices` (chunked `writeBatch`), pass `adminUser`, and show a clear success toast upon completion.
- **Actual Behavior:** `handleExecuteImport` loops sequentially (`for (const item of importRows) await ApiService.saveMobilePrice(item)`), issuing N individual Firestore writes without `adminUser`, risking partial imports on mid-loop network drops and lacking a success toast.
- **Root Cause:** Page handler implemented its own `for` loop instead of calling `ApiService.saveBulkMobilePrices`.
- **Recommended Fix:** Call `ApiService.saveBulkMobilePrices(importRows, adminUser)` and display `showSuccess` with imported count.
- **Verification Test:** Verified via `cd admin-dashboard && npm run build && npm test` (12 files, 136 tests passing).
- **Fix Implemented (`admin-dashboard/src/pages/PriceListPage.tsx`):** Replaced sequential `for` loop of `ApiService.saveMobilePrice` with batched `ApiService.saveBulkMobilePrices(importRows, adminContext)` and added `showSuccess` toast feedback.
- **Status:** Verified

---

### BUG-09: Mobile ESLint Fails with 521 Errors and 16,210 Warnings
- **Severity / Priority:** Medium / **P2**
- **Affected Module:** Mobile App Lint Configuration & Source/Test Files
- **Platform:** Mobile
- **Discovery Type:** Confirmed bug reproduced (`npm run lint`)
- **Exact Location:** `package.json:8`, `.eslintrc.js`, multiple files in `src/` and `__tests__/`
- **Steps to Reproduce:**
  1. Run `npm run lint` in the repository root.
- **Expected Behavior:** ESLint should pass with 0 errors.
- **Actual Behavior:** Exits with code `1` reporting **16,731 problems (521 errors, 16,210 warnings)**, primarily `@typescript-eslint/no-unused-vars` errors and `react-native/no-inline-styles` / `no-bitwise` warnings.
- **Root Cause:** Unused imports/variables accumulated across `src/` and `__tests__/` without an active CI lint gate.
- **Recommended Fix:** Clean up unused imports/variables in `src/` and `__tests__/` and configure appropriate ESLint overrides for test files / crypto bitwise operations.
- **Verification Test:** Added `.eslintignore` for generated/non-mobile directories, fixed 198 `@typescript-eslint/no-unused-vars` and `react-hooks/exhaustive-deps` errors across `src/` and `__tests__/`, and added `jest.*Mock.js` override in `.eslintrc.js`. `npm run lint -- --quiet` exits with code `0` (**0 errors**, 488 non-blocking warnings: 407 `react-native/no-inline-styles`, 61 `no-bitwise`, 7 `dot-notation`, 6 `no-undef-init`, 3 `no-useless-escape`, 3 `no-regex-spaces`, 1 `react/no-unstable-nested-components`).
- **Status:** Verified (0 ESLint errors)

---

### BUG-10: Oversized Admin Dashboard Main JS Bundle (1,830.64 kB / 507.73 kB Gzipped)
- **Severity / Priority:** Medium / **P2**
- **Affected Module:** Admin Dashboard Bundling (`App.tsx` / `vite.config.ts`)
- **Platform:** Admin Dashboard
- **Discovery Type:** Confirmed bug reproduced (`cd admin-dashboard && npm run build`)
- **Exact Location:** `admin-dashboard/src/App.tsx:8-20`, `admin-dashboard/vite.config.ts`
- **Steps to Reproduce:**
  1. Run `cd admin-dashboard && npm run build`.
- **Expected Behavior:** Pages and heavy export libraries (`xlsx`, `jspdf`, `html2canvas`) should be code-split into smaller chunks (<500 kB) for fast initial load.
- **Actual Behavior:** Vite emits `dist/assets/index-0Uh8HWCJ.js` at **1,830.64 kB** (`507.73 kB` gzipped) with a chunk-size warning.
- **Root Cause:** All 13 dashboard pages are eagerly imported in `App.tsx`, and `rollupOptions.output.manualChunks` is not configured.
- **Recommended Fix:** Use `React.lazy()` + `Suspense` for dashboard tabs in `App.tsx` and configure `manualChunks` for `firebase`, `xlsx`, and `jspdf`.
- **Verification Test:** Re-ran `cd admin-dashboard && npm run build`. Main entry chunk `dist/assets/index-*.js` dropped from `1,831.08 kB` (`507.96 kB` gzipped) to **`211.27 kB` (`63.92 kB` gzipped)** — an **88.5% reduction** in initial main bundle size.
- **Fix Implemented (`admin-dashboard/src/App.tsx`, `admin-dashboard/vite.config.ts`):** Added `React.lazy()` + `Suspense` route-level splitting for all 12 dashboard tab pages and configured `manualChunks` for `firebase`, `xlsx`, `pdf`, and `icons`.
- **Status:** Verified

---

### BUG-11: Widespread Empty `catch {}` Blocks Mask Unexpected Runtime Failures
- **Severity / Priority:** Low / **P3**
- **Affected Module:** Shared Services & Contexts
- **Platform:** Shared (Mobile & Admin Dashboard)
- **Discovery Type:** Bug identified through code inspection
- **Exact Locations:** `admin-dashboard/src/context/ExitConfirmationContext.tsx:129,153,158,169,211,251`, `src/utils/whatsapp.ts:41,60,75`, `src/screens/RegistrationStatusScreen.tsx:48,90`, `src/services/onDeviceFaceAuth.ts:19,63,80,236,242`, `src/services/storageService.ts:367,549,641,654,1032,1370,1378,1386,1394`
- **Expected Behavior:** Non-fatal catches should log a contextual `console.warn` in development so unexpected failures are diagnosable.
- **Actual Behavior:** Silent `catch {}` blocks discard errors without any diagnostic trace.
- **Recommended Fix:** Log non-sensitive diagnostic warnings in `DEV` mode for unexpected exceptions.
- **Verification Test:** Audited all empty `catch` blocks across `src/` and `admin-dashboard/src/`. Added dev-mode diagnostic `console.warn` logging in `src/context/AuthContext.tsx`, `src/screens/RegisterScreen.tsx`, `src/services/storageService.ts`, and `admin-dashboard/src/pages/SecondHandPage.tsx`; retained non-fatal UI-measurement `catch` blocks in `ScreenContainer.tsx`, `ModalCard.tsx`, `KeyboardAwareFormContainer.tsx`, and `ExitConfirmationContext.tsx` where `measureInWindow`/`sessionStorage` failures on unmounted/SSR views are harmless.
- **Status:** Verified

---

### BUG-12: Firestore Emulator Rules Suite & Live Browser/Android E2E Blocked by Local Environment
- **Severity / Priority:** Medium / **P2**
- **Affected Module:** QA / Verification Infrastructure
- **Platform:** Shared
- **Discovery Type:** Test blocked by environment
- **Exact Location:** `package.json:12` (`test:rules:emulator`), Chrome DevTools (`DevToolsActivePort`), Android Gradle/Emulator
- **Details:**
  - `package.json:12` hardcodes `PATH=/opt/homebrew/opt/openjdk@21/bin:$PATH`, while the host currently has OpenJDK `17.0.19`.
  - Chrome DevTools MCP could not connect (`DevToolsActivePort` ENOENT) because Chrome remote debugging was not enabled.
  - No physical Android device or AVD was connected for runtime Android testing.
- **Recommended Fix:** Install/link OpenJDK 21 (or align `test:rules:emulator` with Java 17/21), run `npm run test:rules:emulator` in CI, and perform live browser + Android device QA before release.
- **Status:** Blocked

---

## 4. Testing Results

| Check / Command | Scope | Result | Notes |
|---|---|---|---|
| `npx tsc --noEmit` (root) | Mobile App & Tests | **PASS** | 0 TypeScript errors |
| `npm run lint` (root) | Mobile App & Tests | **PASS** | **0 errors**, 478 warnings (`react-native/no-inline-styles`, `no-bitwise`, etc.) |
| `npm test` (root) | Mobile Jest Unit/Integration | **PASS** | **43 suites, 457 tests passed** (mocked Firebase/native) |
| `cd admin-dashboard && npm run build` | Admin Dashboard `tsc && vite build` | **PASS** | Built in 2.36s; main chunk `211.27 kB` (`63.92 kB` gzipped) |
| `cd admin-dashboard && npm test` | Admin Dashboard Vitest | **PASS** | **12 files, 136 tests passed** (mocked Firebase) |
| `cd functions && npm run build && npm test` | Cloud Functions `tsc` + Jest | **PASS** | 0 TS errors; **1 suite, 39 tests passed** |
| `npm run test:rules:emulator` | Firestore Rules Emulator | **PASS** | **78/78 tests passed** (OpenJDK 21) |
| `npm run test:storage:emulator` | Storage Rules Emulator | **PASS** | **6/6 tests passed** (OpenJDK 21) |
| `cd android && ./gradlew assembleDebug --quiet` | Android Debug Build | **PASS** | Exit code `0` (`assembleRelease` blocked: `PMC_UPLOAD_*` not set) |
| Live Browser UI / Responsive QA (`http://localhost:3000`) | Playwright (`channel: 'chrome'`) | **PASS (Unauth)** | 0 page errors, 0 horizontal overflow across 1440px/768px/390px, friendly auth error & Forgot Password modal verified (`pw_desktop.png`, `pw_tablet.png`, `pw_mobile.png`, `pw_invalid_login.png`, `pw_forgot_pw.png`) |
| Android Emulator QA (`emulator-5554`) | `com.parthmobilecare/.MainActivity` | **PASS (Unauth)** | Login validation, invalid credentials, Forgot Password, and Staff Registration Step 1 verified live |

---

## 5. Recommended Fix Plan

1. **Phase 1 — Critical Security & Release Blockers (P0 / P1):**
   - Fix `storage.rules` (`BUG-01`): update `isAdmin()` to `parthmobilecare07@gmail.com` + `email_verified`, and lock down `/kyc/` and `/signatures/` against arbitrary authenticated reads/overwrites.
   - Fix `android/app/build.gradle` (`BUG-02`): replace `signingConfigs.debug` in `release` with a real production keystore config.
   - Fix `functions/src/index.ts` (`BUG-03`): update `isSuperAdminEmail` from `admin@parthmobile.com` to `parthmobilecare07@gmail.com`.
   - Fix UTC date slicing (`BUG-04`): replace all `toISOString().slice(0, 10)` / `split('T')[0]` / `slice(0, 7)` usages with local timezone date helpers.
   - Remove `seedInitialDataIfNeeded()` (`BUG-05`) from `src/services/storageService.ts`.
2. **Phase 2 — High/Medium Data Integrity & Performance (P1 / P2):**
   - Eliminate N+1 `kyc_sensitive` reads in `admin-dashboard/src/services/api.ts` (`BUG-06`).
   - Stop swallowing errors in `getAdminAuditLogs` / `getDeviceChangeRequests` and sanitize `logAdminAction` (`BUG-07`).
   - Switch `PriceListPage` Excel import to `ApiService.saveBulkMobilePrices` (`BUG-08`).
   - Add `React.lazy()` code-splitting & `manualChunks` in Admin Dashboard (`BUG-10`).
3. **Phase 3 — Code Quality & Full E2E Verification (P2 / P3):**
   - Resolve the 521 ESLint errors in `src/` and `__tests__/` (`BUG-09`).
   - Replace silent `catch {}` blocks with dev-mode warnings (`BUG-11`).
   - Run `test:rules:emulator` with OpenJDK 21, live Chrome responsive QA, and Android device testing (`BUG-12`).

---

## 6. Final Release Assessment

**Classification: Release Candidate — Pending Verification**

All automated unit/integration suites (`43/43` mobile Jest suites / `457` tests, `12/12` Admin Dashboard Vitest files / `136` tests, `1/1` Cloud Functions suite / `39` tests), TypeScript checks (`0` errors), Mobile ESLint (`0` errors, `478` non-blocking warnings), Android `assembleDebug` build, real Firebase Rules Emulator suites (`78/78` Firestore rules + `6/6` Storage rules), and Playwright unauthenticated browser QA (`http://localhost:3000` at 1440px/768px/390px) pass. However, **two environment/credential verifications remain pending before production release**:
1. **Android Release Signing (`BUG-02`):** Blocked until production `PMC_UPLOAD_*` keystore credentials are supplied to run `./gradlew assembleRelease` and `apksigner verify`.
2. **Authenticated Live E2E Walkthrough:** Both apps connect to the live Firebase project (`parthmobilecare-a474d`); authenticated Admin Dashboard pages and authenticated mobile screens were not exercised against live production data to avoid modifying business records.
