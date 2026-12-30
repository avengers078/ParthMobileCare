# Parth Mobile Care — WhatsApp Lead Generation & Automation Guide

## 1. Architecture Overview

The Lead Automation module is built directly inside the existing **Parth Mobile Care** React Native + Firebase application without disturbing existing screens, authentication, or data collections.

- **Single Lead Source of Truth**: Reuses the existing top-level `leads/{leadId}` Firestore collection so `HomeScreen`, `LeadListScreen`, `admin-dashboard`, and `processDueLeadFollowUpReminders` continue working seamlessly. Rich CRM fields (`crmStatus`, `whatsappOptIn`, `consentSource`, `tags`, `priority`, `normalizedPhone`, etc.) extend `leads/{leadId}` while `status` remains mapped to the legacy values (`new | follow_up | interested | purchased | lost`).
- **Multi-Tenant Automation Namespace**: All automation data lives under `businesses/{businessId}/...` (default: `parth_mobile_care`).
- **Backend-Only Messaging**: React Native never calls Meta WhatsApp Cloud API directly. All outbound sends, workflow scheduling, retries, opt-out detection, and webhook processing run inside **Firebase Cloud Functions v2**.
- **Mock Mode by Default**: Ships configured in `mock` provider mode so leads, workflows, scheduling, failures, replies, and opt-outs can be tested safely with zero real WhatsApp messages sent.
- **Persistent Scheduling (No Client Timers)**: Uses **Firebase Cloud Tasks** (`onTaskDispatched` + `firebase-admin/functions` `taskQueue`) paired with a **Cloud Scheduler** reconciliation job (`reconcileLeadAutomationScheduler`, every 5 minutes in `Asia/Kolkata`) to handle delays beyond Cloud Tasks' 30-day window, recover stuck leases, and process overdue tasks if tasks aren't active locally.

---

## 2. Folder Structure (Added / Updated)

```text
functions/src/leadAutomation/
  types.ts              # Backend data models, statuses, defaults
  utils.ts              # E.164 normalization, idempotency keys, delays, quiet hours, opt-out, HMAC
  auth.ts               # Business membership & RBAC verification + collection ref helpers
  scheduler.ts          # Cloud Tasks enqueue wrapper + >29-day deferral handling
  whatsappProvider.ts   # MockWhatsAppProvider & Official MetaWhatsAppCloudProvider
  engine.ts             # Workflow engine, transactional dispatch lease, replies, campaigns, analytics
  index.ts              # Exported Cloud Functions, Cloud Tasks workers, Scheduler & Webhook
functions/src/__tests__/
  leadAutomation.test.ts

src/types/
  leadAutomation.ts     # React Native types & shared formatting helpers
src/services/
  leadAutomationService.ts
src/components/leadAutomation/
  index.tsx             # Status badges, WorkflowStepCard, DelaySelector, TemplatePreview, SimpleBarChart
src/navigation/
  LeadAutomationNavigator.tsx
src/screens/leadAutomation/
  LeadDashboardScreen.tsx
  AllLeadsScreen.tsx
  AddLeadScreen.tsx
  LeadDetailsScreen.tsx
  AutomationWorkflowsScreen.tsx
  WorkflowBuilderScreen.tsx
  WhatsAppTemplatesScreen.tsx
  CampaignsScreen.tsx
  ScheduledMessagesScreen.tsx
  MessageHistoryScreen.tsx
  LeadAnalyticsScreen.tsx
  AutomationSettingsScreen.tsx
__tests__/
  leadAutomation.test.ts
```

Modified existing files:
- `functions/src/index.ts` (re-exports Lead Automation Cloud Functions)
- `src/navigation/RootNavigator.tsx` (registers `LeadAutomation` stack route)
- `src/screens/LeadListScreen.tsx` (adds `Automation` header button)
- `firestore.rules` (extends `isValidLead` + adds strict rules for `businesses/{businessId}/...`)
- `firestore.indexes.json` (adds composite indexes for automation queries)

---

## 3. Firestore Collections

| Path | Purpose | Client Write Access |
|---|---|---|
| `leads/{leadId}` | Single lead source of truth (extended with CRM & consent fields) | Existing rules + optional CRM fields |
| `businesses/{businessId}/members/{uid}` | Explicit role membership (`owner`, `admin`, `manager`, `employee`) | Admin/Owner only |
| `businesses/{businessId}/phoneIndex/{normalizedDigits}` | Transactional duplicate phone lock | Denied (Admin SDK only) |
| `businesses/{businessId}/processedWebhookEvents/{eventId}` | Webhook event deduplication | Denied (Admin SDK only) |
| `businesses/{businessId}/automationWorkflows/{workflowId}` | Workflow definitions, trigger, steps, version | Admin/Owner |
| `businesses/{businessId}/workflowEnrollments/{enrollmentId}` | Per-lead enrollment state & `nextRunAt` | Denied (Backend only) |
| `businesses/{businessId}/scheduledMessages/{messageId}` | Persisted scheduled WhatsApp queue with lease & idempotency | Denied (Backend only) |
| `businesses/{businessId}/messageHistory/{messageId}` | Minimized inbound/outbound log | Denied (Backend only) |
| `businesses/{businessId}/whatsappTemplates/{templateId}` | Draft mock templates & synced Meta templates | Admin/Owner drafts only (cannot self-approve) |
| `businesses/{businessId}/campaigns/{campaignId}` | Campaign config & progress counters | Denied (Backend only) |
| `businesses/{businessId}/leadActivities/{activityId}` | Immutable customer timeline | Append manual note/tag events only |
| `businesses/{businessId}/automationSettings/default` | Non-secret settings & integration status | Denied (Backend only) |

> **Security Note**: Never store Meta API access tokens, App Secrets, or webhook verify tokens in Firestore or inside the React Native bundle.

---

## 4. Cloud Functions Exported

- `initLeadAutomation` — Seeds default Mock Mode settings, 4 draft templates, and the example `Mobile Purchase Follow-up` workflow.
- `createLead`, `updateLead`, `deleteLead`, `importLeads`
- `createWorkflow`, `updateWorkflow`, `activateWorkflow`, `pauseWorkflow`
- `enrollLeadInWorkflowCallable`, `setLeadAutomationPaused`
- `scheduleWhatsAppMessage`, `cancelPendingMessages`, `retryEligibleMessage`
- `simulateWhatsAppReply` (Mock Mode testing — runs the same inbound/opt-out pipeline as real webhooks)
- `createCampaign`, `scheduleCampaign`, `pauseCampaign`
- `syncWhatsAppTemplates`, `updateAutomationSettings`, `getLeadAnalytics`
- `dispatchScheduledMessageTask` (`onTaskDispatched` — Cloud Tasks queue)
- `processWorkflowStepTask` (`onTaskDispatched` — Cloud Tasks queue)
- `reconcileLeadAutomationScheduler` (`onSchedule` — every 5 minutes, `Asia/Kolkata`)
- `whatsappWebhook` (`onRequest` — Meta GET verification & HMAC-verified POST events)

---

## 5. Required Firebase Services & Billing

- **Firebase Blaze (Pay-as-you-go) Plan** is required to deploy:
  - Cloud Functions v2 (with external HTTPS calls to Meta Graph API)
  - Cloud Tasks (`onTaskDispatched`)
  - Cloud Scheduler (`onSchedule`)
  - Google Cloud Secret Manager (`defineSecret`)
- **APIs to enable in Google Cloud Console** (project `parthmobilecare-a474d`):
  - Cloud Functions API
  - Cloud Tasks API
  - Cloud Scheduler API
  - Secret Manager API
  - Cloud Build API / Artifact Registry API

---

## 6. Secrets & Meta WhatsApp Cloud API Setup

When your Meta Business verification and WhatsApp phone number restriction are resolved, configure secrets exclusively via Firebase CLI:

```bash
firebase functions:secrets:set WHATSAPP_ACCESS_TOKEN
firebase functions:secrets:set WHATSAPP_PHONE_NUMBER_ID
firebase functions:secrets:set WHATSAPP_BUSINESS_ACCOUNT_ID
firebase functions:secrets:set WHATSAPP_WEBHOOK_VERIFY_TOKEN
firebase functions:secrets:set WHATSAPP_APP_SECRET
```

Optional non-secret environment variable:
- `WHATSAPP_GRAPH_VERSION` (defaults to `v21.0`)

### Webhook Configuration in Meta App Dashboard
1. Deploy `whatsappWebhook`.
2. Set Callback URL to:
   `https://us-central1-parthmobilecare-a474d.cloudfunctions.net/whatsappWebhook?businessId=parth_mobile_care`
3. Set Verify Token to the exact value stored in `WHATSAPP_WEBHOOK_VERIFY_TOKEN`.
4. Subscribe to the `messages` webhook field.
5. In the app, go to **Lead Automation → Templates → Sync Approved Templates from Meta**.
6. Go to **Lead Automation → Automation Settings**, switch provider from **Mock Mode** to **Official Meta API**, and save. The backend will verify credentials live against Graph API before reporting status.

---

## 7. Local Development, Testing & Commands

### Install dependencies (if not yet installed)
```bash
npm install
cd functions && npm install && cd ..
```

### Build Cloud Functions
```bash
cd functions
npm run build
```

### Run Unit Tests
```bash
# Backend unit tests
cd functions
npm test

# Frontend unit tests
cd ..
npm test -- __tests__/leadAutomation.test.ts
```

### Run Firebase Emulator Suite
```bash
# Firestore rules emulator test
npm run test:rules:emulator

# Local Functions + Firestore emulator
cd functions
npm run serve
```

> **Note on Cloud Tasks locally**: In emulator/test mode (`FUNCTIONS_EMULATOR=true` or `JEST_WORKER_ID`), Cloud Tasks enqueue calls are gracefully skipped and persisted Firestore records remain `pending` so `reconcileDueAutomationTasks` / direct calls can execute them cleanly.

---

## 8. Deployment Commands (Manual — Do Not Auto-Deploy Without Approval)

```bash
# 1. Deploy Firestore rules & composite indexes
firebase deploy --only firestore:rules,firestore:indexes

# 2. Build & deploy Cloud Functions
cd functions
npm run build
cd ..
firebase deploy --only functions
```

---

## 9. Mock Mode Testing Checklist

1. Open **Leads → Automation** (Lead Automation Dashboard).
2. Tap **Initialize Mock Templates & Example Workflow** (creates Mock Mode settings, 4 draft templates, and `Mobile Purchase Follow-up` workflow).
3. Add a lead with **WhatsApp Opt-in** enabled. Verify E.164 normalization (`+91...`).
4. Try adding a duplicate phone number — verify backend rejects it (`already-exists`).
5. Open **Automation Workflows** and activate `Mobile Purchase Follow-up`.
6. Open **Lead Details** → **Enroll Workflow** (or **Send Template (API)** in Mock Mode).
7. Verify mock delivery appears in **Scheduled Messages** and **Message History** with `MOCK` badge and `mock_wamid...` ID.
8. Tap **Simulate Reply (Mock)** with `"Yes, please share price"` — verify pending promotional messages are cancelled and workflow stops.
9. Tap **Simulate Reply (Mock)** with `"STOP"` or `"બંધ કરો"` — verify `whatsappOptIn` turns `false`, status becomes `unsubscribed`, and future promotional enrollments are blocked.
10. Create a campaign in **Campaigns** targeting opted-in leads — verify unsubscribed leads are excluded automatically.

---

## 10. Known Limitations & Production Readiness Checklist

- **Meta Approval Required**: The 4 seeded templates (`tpl_welcome_draft`, `tpl_followup_draft`, `tpl_new_stock_draft`, `tpl_appointment_draft`) are **mock drafts only**. In `meta` provider mode, the backend blocks sending any template that is not `approved` and synced from Meta.
- **Mobile App Role Gate**: The existing `AuthContext.tsx` restricts mobile app sign-in to `staff` role (admins use `admin-dashboard/`). Consequently, admin-only actions (activating workflows, deleting leads, switching provider settings, syncing Meta templates) enforce `owner`/`admin` role server-side and in Firestore rules; expose these screens in `admin-dashboard/` or grant explicit `businesses/parth_mobile_care/members/{uid}` roles as needed.
- **No External Packages Added**: Zero new npm dependencies were added (uses existing `react-native-svg`, `papaparse`, `lucide-react-native`, `firebase-admin/functions`, `firebase-functions/v2/tasks`).
- **CSV Import via File Picker**: The Import modal currently supports pasting CSV rows cleanly; attaching `@react-native-documents/picker` + `react-native-file-access` can be wired in as a small enhancement if staff need on-device `.csv` file browsing.
- **Live Tests Pending Deployment**: Real Cloud Tasks execution, Cloud Scheduler cadence, and Meta Cloud API webhook delivery require deploying to a Blaze-enabled Firebase project with verified Meta credentials.

### Production Readiness Checklist
- [ ] Upgrade Firebase project to Blaze billing plan
- [ ] Enable Cloud Tasks, Cloud Scheduler, Secret Manager APIs
- [ ] Set all 5 WhatsApp secrets via `firebase functions:secrets:set`
- [ ] Deploy `firestore:rules`, `firestore:indexes`, and `functions`
- [ ] Configure Meta webhook callback URL & verify handshake
- [ ] Submit & get Meta approval for Marketing/Utility templates
- [ ] Sync templates inside the app
- [ ] Test end-to-end delivery, reply-stop, and opt-out on an allowlisted test number
- [ ] Switch provider from `mock` to `meta` in **Automation Settings**
