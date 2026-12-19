"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendAdminNotification = exports.getServerTime = exports.correctAttendanceRecord = exports.rejectStaffEnrollment = exports.approveStaffEnrollment = exports.repairStaffProfile = exports.setStaffAccountStatus = exports.resendStaffInvitation = exports.createStaffAccount = exports.pushPublishedAnnouncement = exports.dispatchDueLeadFollowUps = void 0;
exports.normalizePhone = normalizePhone;
exports.normalizeEmail = normalizeEmail;
exports.validateCreateStaffInput = validateCreateStaffInput;
exports.verifyCallerIsActiveAdmin = verifyCallerIsActiveAdmin;
exports.sanitizePushPreview = sanitizePushPreview;
exports.isUnregisteredTokenError = isUnregisteredTokenError;
exports.validatePushNotificationInput = validatePushNotificationInput;
exports.buildFcmMulticastMessage = buildFcmMulticastMessage;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const emailService_1 = require("./emailService");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const firestore_1 = require("firebase-functions/v2/firestore");
// Initialize Admin SDK once if not already initialized
if (!admin.apps.length) {
    admin.initializeApp();
}
const db = admin.firestore();
const auth = admin.auth();
const OPEN_LEAD_STATUSES = new Set(['new', 'follow_up', 'interested']);
const istDateTimeToUtc = (date, time) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
        return null;
    const match24 = time.match(/^(\d{2}):(\d{2})$/);
    const match12 = time.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    let hours;
    let minutes;
    if (match24) {
        hours = Number(match24[1]);
        minutes = Number(match24[2]);
    }
    else if (match12) {
        hours = Number(match12[1]) % 12 + (match12[3].toUpperCase() === 'PM' ? 12 : 0);
        minutes = Number(match12[2]);
    }
    else {
        return null;
    }
    if (hours > 23 || minutes > 59)
        return null;
    const normalizedTime = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    // Asia/Kolkata is UTC+05:30; ISO date/time fields in the app are store-local.
    const result = new Date(`${date}T${normalizedTime}:00+05:30`);
    return Number.isNaN(result.getTime()) ? null : result;
};
async function deliverServerNotification(params) {
    const ref = db.collection('notifications').doc(params.id);
    const created = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const old = snap.data() || {};
        if (old.deliveryStatus === 'attempted' || old.deliveryStatus === 'partial')
            return false;
        const lockUntil = Date.parse(old.pushAttemptStartedAt || '');
        if (old.deliveryStatus === 'attempting' && lockUntil > Date.now() - 5 * 60 * 1000)
            return false;
        const payload = {
            id: params.id, userId: params.userId, title: params.title, body: params.body,
            type: params.type, relatedId: params.relatedId, timestamp: new Date().toISOString(),
            read: old.read === true, deliveryStatus: 'attempting', pushAttemptStartedAt: new Date().toISOString(),
        };
        tx.set(ref, payload, { merge: true });
        return true;
    });
    if (!created)
        return;
    const staff = await db.collection('users').doc(params.userId).get();
    const tokens = (staff.data()?.fcmTokens || []).filter((t) => typeof t === 'string' && t.length > 10);
    if (!tokens.length) {
        await ref.set({ deliveryStatus: 'no_tokens' }, { merge: true });
        return;
    }
    try {
        const result = await admin.messaging().sendEachForMulticast({
            tokens,
            notification: { title: params.title, body: params.body },
            data: { notificationId: params.id, type: params.type, relatedId: params.relatedId },
            android: { priority: 'high', ttl: 24 * 60 * 60 * 1000, notification: { channelId: 'pmc_alerts_v1' } },
        });
        await ref.set({ deliveryStatus: result.failureCount ? (result.successCount ? 'partial' : 'failed') : 'attempted',
            pushAttemptedAt: new Date().toISOString(), pushSuccessCount: result.successCount,
            pushFailureCount: result.failureCount }, { merge: true });
    }
    catch (error) {
        await ref.set({ deliveryStatus: 'failed', pushError: String(error?.code || 'send-failed'),
            pushAttemptedAt: new Date().toISOString() }, { merge: true });
        throw error;
    }
}
/** Durable due-time scan. Current lead state is re-read before each idempotent send. */
exports.dispatchDueLeadFollowUps = (0, scheduler_1.onSchedule)({
    schedule: 'every 1 minutes', timeZone: 'Asia/Kolkata', region: 'us-central1', retryCount: 3,
}, async () => {
    const now = new Date();
    const leads = await db.collection('leads').where('followUpDate', '<=', new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now)).get();
    for (const leadDoc of leads.docs) {
        const lead = leadDoc.data();
        if (!OPEN_LEAD_STATUSES.has(lead.status) || !lead.assignedTo || !lead.followUpDate || !lead.followUpTime)
            continue;
        const storedUtc = typeof lead.followUpAtUtc === 'string' ? new Date(lead.followUpAtUtc) : null;
        const dueAt = storedUtc && !Number.isNaN(storedUtc.getTime())
            ? storedUtc
            : istDateTimeToUtc(lead.followUpDate, lead.followUpTime);
        if (!dueAt || dueAt > now)
            continue;
        const scheduleKey = `${lead.followUpDate}_${lead.followUpTime}`;
        await deliverServerNotification({
            id: `notif_followup_due_${leadDoc.id}_${scheduleKey}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
            userId: lead.assignedTo, title: 'Lead follow-up due',
            body: `A follow-up is due for ${lead.name || 'your lead'}. Open the lead for details.`,
            type: 'follow_up', relatedId: leadDoc.id,
        });
    }
});
/** Fan out a published announcement to trusted active staff tokens. */
exports.pushPublishedAnnouncement = (0, firestore_1.onDocumentCreated)({
    document: 'notifications/{notificationId}', region: 'us-central1', retry: true,
}, async (event) => {
    const data = event.data?.data();
    if (!data || data.type !== 'announcement' || data.status === 'draft' || data.status === 'archived')
        return;
    if (data.startDate && data.startDate > new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()))
        return;
    const claimed = await db.runTransaction(async (tx) => {
        const live = await tx.get(event.data.ref);
        const existing = live.data() || {};
        if (['attempted', 'partial', 'no_tokens'].includes(existing.deliveryStatus))
            return false;
        const attemptStarted = Date.parse(existing.pushAttemptStartedAt || '');
        if (existing.deliveryStatus === 'attempting' && attemptStarted > Date.now() - 5 * 60 * 1000)
            return false;
        tx.set(event.data.ref, { deliveryStatus: 'attempting', pushAttemptStartedAt: new Date().toISOString() }, { merge: true });
        return true;
    });
    if (!claimed)
        return;
    const targets = data.targetAudience === 'specific_staff' ? (data.targetStaffIds || []) : [];
    const users = targets.length
        ? (await Promise.all(targets.map(id => db.collection('users').doc(id).get()))).filter(s => s.exists)
        : (await db.collection('users').where('role', '==', 'staff').get()).docs;
    const recipients = users.filter(s => s.data()?.isActive === true && (s.data()?.role || 'staff') === 'staff');
    const title = sanitizePushPreview(String(data.title || 'Announcement'));
    const body = sanitizePushPreview(String(data.body || ''));
    let successes = 0, failures = 0, tokensCount = 0;
    for (const user of recipients) {
        const tokens = user.data()?.fcmTokens || [];
        tokensCount += tokens.length;
        for (let i = 0; i < tokens.length; i += 500) {
            const batch = tokens.slice(i, i + 500);
            if (!batch.length)
                continue;
            try {
                const result = await admin.messaging().sendEachForMulticast({ tokens: batch,
                    notification: { title, body }, data: { notificationId: event.params.notificationId, type: 'announcement' },
                    android: { priority: 'high', ttl: 24 * 60 * 60 * 1000, notification: { channelId: 'pmc_alerts_v1' } } });
                successes += result.successCount;
                failures += result.failureCount;
            }
            catch {
                failures += batch.length;
            }
        }
    }
    await event.data?.ref.set({ deliveryStatus: tokensCount === 0 ? 'no_tokens' : failures ? (successes ? 'partial' : 'failed') : 'attempted',
        pushAttemptedAt: new Date().toISOString(), pushSuccessCount: successes, pushFailureCount: failures,
        resolvedRecipientCount: recipients.length }, { merge: true });
});
/**
 * Validates and normalizes phone number (supports 10-digit Indian numbers or E.164 format)
 */
function normalizePhone(rawPhone) {
    if (!rawPhone || typeof rawPhone !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'Phone number is required.');
    }
    const cleaned = rawPhone.replace(/[\s\-\(\)]/g, '').trim();
    const digitsOnly = cleaned.replace(/\D/g, '');
    if (digitsOnly.length === 10) {
        return `+91${digitsOnly}`;
    }
    if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
        return `+${digitsOnly}`;
    }
    if (cleaned.startsWith('+') && digitsOnly.length >= 10 && digitsOnly.length <= 15) {
        return cleaned;
    }
    throw new https_1.HttpsError('invalid-argument', 'Enter a valid 10-digit mobile number.');
}
/**
 * Validates and normalizes email
 */
function normalizeEmail(rawEmail) {
    if (!rawEmail || typeof rawEmail !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'Email address is required.');
    }
    const email = rawEmail.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email) || email.length > 254) {
        throw new https_1.HttpsError('invalid-argument', 'A valid email address is required.');
    }
    return email;
}
/**
 * Validates incoming staff creation payload
 */
function validateCreateStaffInput(data) {
    if (!data || typeof data !== 'object') {
        throw new https_1.HttpsError('invalid-argument', 'Request payload must be an object.');
    }
    const rawName = data.name;
    if (!rawName || typeof rawName !== 'string' || rawName.trim().length < 2) {
        throw new https_1.HttpsError('invalid-argument', 'Full name is required (at least 2 characters).');
    }
    if (rawName.trim().length > 100) {
        throw new https_1.HttpsError('invalid-argument', 'Full name cannot exceed 100 characters.');
    }
    const name = rawName.trim();
    const email = normalizeEmail(data.email);
    const phone = normalizePhone(data.phone);
    const role = data.role === 'admin' ? 'admin' : 'staff';
    let designation = typeof data.designation === 'string' ? data.designation.trim() : '';
    if (!designation) {
        designation = role === 'admin' ? 'Store Administrator' : 'Sales Executive';
    }
    else if (designation.length > 100) {
        throw new https_1.HttpsError('invalid-argument', 'Designation cannot exceed 100 characters.');
    }
    let basicSalary = 20000;
    if (data.basicSalary !== undefined && data.basicSalary !== null) {
        const parsedSalary = Number(data.basicSalary);
        if (isNaN(parsedSalary) || parsedSalary < 0) {
            throw new https_1.HttpsError('invalid-argument', 'Basic salary must be a non-negative number.');
        }
        basicSalary = Math.round(parsedSalary * 100) / 100;
    }
    let monthlyTarget = 200000;
    if (data.monthlyTarget !== undefined && data.monthlyTarget !== null) {
        const parsedTarget = Number(data.monthlyTarget);
        if (isNaN(parsedTarget) || parsedTarget < 0) {
            throw new https_1.HttpsError('invalid-argument', 'Monthly target must be a non-negative number.');
        }
        monthlyTarget = Math.round(parsedTarget * 100) / 100;
    }
    let currentAddress;
    if (data.currentAddress !== undefined && data.currentAddress !== null && String(data.currentAddress).trim() !== '') {
        const trimmedAddr = String(data.currentAddress).replace(/\s+/g, ' ').trim();
        if (trimmedAddr.length < 5 || trimmedAddr.length > 300) {
            throw new https_1.HttpsError('invalid-argument', 'Current residential address must be between 5 and 300 characters.');
        }
        currentAddress = trimmedAddr;
    }
    let dateOfBirth;
    if (data.dateOfBirth !== undefined && data.dateOfBirth !== null && String(data.dateOfBirth).trim() !== '') {
        const dob = String(data.dateOfBirth).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
            throw new https_1.HttpsError('invalid-argument', 'Date of Birth must be in YYYY-MM-DD format.');
        }
        const todayIso = new Date().toISOString().slice(0, 10);
        if (dob > todayIso) {
            throw new https_1.HttpsError('invalid-argument', 'Date of Birth cannot be in the future.');
        }
        dateOfBirth = dob;
    }
    let branchId;
    if (data.branchId !== undefined && data.branchId !== null && String(data.branchId).trim() !== '') {
        const trimmedBranch = String(data.branchId).trim();
        if (trimmedBranch.length > 64) {
            throw new https_1.HttpsError('invalid-argument', 'Invalid branch ID.');
        }
        branchId = trimmedBranch;
    }
    return {
        name,
        email,
        phone,
        role,
        designation,
        basicSalary,
        monthlyTarget,
        ...(currentAddress ? { currentAddress } : {}),
        ...(dateOfBirth ? { dateOfBirth } : {}),
        ...(branchId ? { branchId } : {}),
    };
}
/**
 * Verifies that the caller is an authenticated and active administrator
 */
async function verifyCallerIsActiveAdmin(callerUid, authUserToken) {
    let callerDocSnap = await db.collection('users').doc(callerUid).get();
    let callerData = callerDocSnap.exists ? (callerDocSnap.data() || {}) : null;
    // Fallback: lookup by email if caller document was created with email key or un-synced UID
    if (!callerData && authUserToken?.email) {
        const emailQuery = await db.collection('users').where('email', '==', authUserToken.email.toLowerCase()).limit(1).get();
        if (!emailQuery.empty) {
            callerData = emailQuery.docs[0].data();
        }
    }
    const isSuperAdminEmail = authUserToken?.email_verified === true &&
        String(authUserToken?.email || '').trim().toLowerCase() === 'parthmobilecare07@gmail.com';
    const hasAdminClaim = authUserToken?.role === 'admin';
    if (!callerData && !isSuperAdminEmail && !hasAdminClaim) {
        throw new https_1.HttpsError('permission-denied', 'Caller profile does not exist in store records. Action forbidden.');
    }
    const callerRole = String(callerData?.role || authUserToken?.role || (isSuperAdminEmail ? 'admin' : '')).toLowerCase();
    if (callerRole !== 'admin') {
        throw new https_1.HttpsError('permission-denied', 'Unauthorized: Only store administrators can provision new accounts.');
    }
    if (callerData && callerData.isActive === false) {
        throw new https_1.HttpsError('permission-denied', 'Caller account is inactive or disabled. Action forbidden.');
    }
    return callerData || { id: callerUid, role: 'admin', isActive: true };
}
/**
 * Callable Cloud Function v2 to create staff accounts with Firebase Admin SDK.
 * Handles validation, Auth user creation, custom claims, Firestore doc creation,
 * initial sales target creation, secure password setup link, and rollback on failure.
 */
exports.createStaffAccount = (0, https_1.onCall)({
    region: 'us-central1',
    maxInstances: 10,
    cors: true,
}, async (request) => {
    // 1. Authenticated caller check
    if (!request.auth || !request.auth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required. You must be signed in as an administrator to create staff accounts.');
    }
    const callerUid = request.auth.uid;
    // 2. Authorize caller against Firestore trusted record
    await verifyCallerIsActiveAdmin(callerUid, request.auth.token);
    // 3. Validate & normalize inputs
    const validated = validateCreateStaffInput(request.data);
    // 4. Duplicate checks in Auth & Firestore
    try {
        const existingAuthUser = await auth.getUserByEmail(validated.email);
        if (existingAuthUser) {
            throw new https_1.HttpsError('already-exists', `An account with email ${validated.email} already exists in Firebase Auth.`);
        }
    }
    catch (err) {
        if (err instanceof https_1.HttpsError)
            throw err;
        if (err.code !== 'auth/user-not-found') {
            throw new https_1.HttpsError('internal', `Failed to check existing account: ${err.message || err}`);
        }
    }
    const firestoreDuplicate = await db
        .collection('users')
        .where('email', '==', validated.email)
        .limit(1)
        .get();
    if (!firestoreDuplicate.empty) {
        throw new https_1.HttpsError('already-exists', `A staff record with email ${validated.email} already exists in store records.`);
    }
    // 5. Create Firebase Auth User
    let newUid = null;
    try {
        const createdUser = await auth.createUser({
            email: validated.email,
            displayName: validated.name,
            disabled: false,
        });
        newUid = createdUser.uid;
        // Set Custom Claims for security rules
        await auth.setCustomUserClaims(newUid, {
            role: validated.role,
        });
    }
    catch (authError) {
        if (authError.code === 'auth/email-already-exists') {
            throw new https_1.HttpsError('already-exists', 'An account with this email already exists.');
        }
        throw new https_1.HttpsError('internal', `Failed to create Firebase Authentication user: ${authError.message || authError}`);
    }
    // 6. Create Firestore user document and initial sales target with Rollback handling
    const today = new Date();
    const joinedDate = today.toISOString().slice(0, 10);
    const monthKey = joinedDate.substring(0, 7);
    const userDocRef = db.collection('users').doc(newUid);
    const targetDocRef = db.collection('sales_targets').doc(`target_${newUid}_${monthKey}`);
    try {
        const batch = db.batch();
        batch.set(userDocRef, {
            id: newUid,
            name: validated.name,
            email: validated.email,
            phone: validated.phone,
            role: validated.role,
            designation: validated.designation,
            ...(validated.currentAddress ? { currentAddress: validated.currentAddress } : {}),
            ...(validated.dateOfBirth ? { dateOfBirth: validated.dateOfBirth } : {}),
            ...(validated.branchId ? { branchId: validated.branchId } : {}),
            joinedDate,
            basicSalary: validated.basicSalary,
            monthlyTarget: validated.monthlyTarget,
            isActive: true,
            hasFaceRegistered: false,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            createdBy: callerUid,
        });
        batch.set(targetDocRef, {
            id: `target_${newUid}_${monthKey}`,
            staffId: newUid,
            staffName: validated.name,
            month: monthKey,
            targetAmount: validated.monthlyTarget,
            achievedAmount: 0,
            targetUnits: 15,
            achievedUnits: 0,
            incentivePercent: 2.0,
            calculatedIncentive: 0,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        await batch.commit();
    }
    catch (dbError) {
        // Rollback Auth user creation to avoid orphaned Auth record
        if (newUid) {
            try {
                await auth.deleteUser(newUid);
                console.warn(`Rollback: Deleted orphaned Auth user ${newUid} after database write failure.`);
            }
            catch (rollbackErr) {
                console.error(`Rollback failed for user ${newUid}:`, rollbackErr);
            }
        }
        throw new https_1.HttpsError('internal', `Failed to write staff profile to database. Creation was aborted: ${dbError.message || dbError}`);
    }
    // 7. Generate secure password setup / invite link
    let inviteLink = '';
    try {
        inviteLink = await auth.generatePasswordResetLink(validated.email);
    }
    catch (linkErr) {
        console.warn(`Could not generate invite link for ${validated.email}:`, linkErr);
        inviteLink = '';
    }
    // 8. Attempt email delivery via configured provider
    let emailDelivered = false;
    let emailProvider;
    let emailError;
    if (inviteLink) {
        try {
            const emailResult = await (0, emailService_1.sendPasswordSetupEmail)({
                to: validated.email,
                name: validated.name,
                inviteLink,
                isResend: false,
            });
            emailDelivered = emailResult.delivered;
            emailProvider = emailResult.provider;
            emailError = emailResult.error;
        }
        catch (err) {
            emailDelivered = false;
            emailError = err?.message || String(err);
        }
    }
    return {
        success: true,
        uid: newUid,
        email: validated.email,
        name: validated.name,
        role: validated.role,
        inviteLink,
        emailDelivered,
        emailProvider,
        emailError,
        message: emailDelivered
            ? 'Staff account created and invitation email sent successfully.'
            : 'Staff account created successfully. Email delivery not configured or pending.',
    };
});
/**
 * Callable function to regenerate a secure password setup / reset invitation link for an active staff member.
 * Only callable by active administrators.
 */
exports.resendStaffInvitation = (0, https_1.onCall)({
    region: 'us-central1',
    maxInstances: 10,
    cors: true,
}, async (request) => {
    if (!request.auth || !request.auth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required. You must be signed in as an administrator.');
    }
    await verifyCallerIsActiveAdmin(request.auth.uid, request.auth.token);
    const email = normalizeEmail(request.data?.email);
    let authUser;
    try {
        authUser = await auth.getUserByEmail(email);
    }
    catch (err) {
        if (err.code === 'auth/user-not-found') {
            throw new https_1.HttpsError('not-found', `No Firebase Auth account found for ${email}.`);
        }
        throw new https_1.HttpsError('internal', `Failed to lookup user: ${err.message || err}`);
    }
    const docSnap = await db.collection('users').doc(authUser.uid).get();
    if (!docSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Staff profile record does not exist in store records.');
    }
    const userData = docSnap.data() || {};
    if (userData.isActive === false) {
        throw new https_1.HttpsError('failed-precondition', 'Cannot send invitation to a deactivated account. Reactivate the account first.');
    }
    const inviteLink = await auth.generatePasswordResetLink(email);
    let emailDelivered = false;
    let emailProvider;
    let emailError;
    try {
        const emailResult = await (0, emailService_1.sendPasswordSetupEmail)({
            to: email,
            name: userData.name || '',
            inviteLink,
            isResend: true,
        });
        emailDelivered = emailResult.delivered;
        emailProvider = emailResult.provider;
        emailError = emailResult.error;
    }
    catch (err) {
        emailDelivered = false;
        emailError = err?.message || String(err);
    }
    return {
        success: true,
        email,
        inviteLink,
        emailDelivered,
        emailProvider,
        emailError,
        message: emailDelivered
            ? 'Password setup invitation emailed successfully.'
            : 'Password setup link regenerated. Email delivery not configured or pending.',
    };
});
/**
 * Callable function to activate or deactivate a staff member.
 * When deactivating, it disables the Auth user, revokes refresh tokens for true server-side invalidation,
 * and updates Firestore.
 */
exports.setStaffAccountStatus = (0, https_1.onCall)({
    region: 'us-central1',
    maxInstances: 10,
    cors: true,
}, async (request) => {
    if (!request.auth || !request.auth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required. You must be signed in as an administrator.');
    }
    await verifyCallerIsActiveAdmin(request.auth.uid, request.auth.token);
    const targetUid = request.data?.uid;
    const isActive = Boolean(request.data?.isActive);
    if (!targetUid || typeof targetUid !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'Valid staff UID is required.');
    }
    if (targetUid === request.auth.uid && !isActive) {
        throw new https_1.HttpsError('invalid-argument', 'Administrators cannot deactivate their own account.');
    }
    const targetDocRef = db.collection('users').doc(targetUid);
    const targetDoc = await targetDocRef.get();
    if (!targetDoc.exists) {
        throw new https_1.HttpsError('not-found', 'Staff profile record not found.');
    }
    // Server-side session invalidation & Auth state update
    try {
        if (!isActive) {
            await auth.updateUser(targetUid, { disabled: true });
            await auth.revokeRefreshTokens(targetUid);
        }
        else {
            await auth.updateUser(targetUid, { disabled: false });
        }
    }
    catch (authErr) {
        console.warn(`Auth update warning for ${targetUid}:`, authErr);
    }
    await targetDocRef.update({
        isActive,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return {
        success: true,
        uid: targetUid,
        isActive,
        message: isActive ? 'Account reactivated successfully.' : 'Account deactivated and active sessions revoked.',
    };
});
/**
 * Callable function to inspect and repair an existing Firebase Authentication user's
 * matching Firestore profile without losing records or creating duplicate accounts.
 * Only callable by active store administrators.
 */
exports.repairStaffProfile = (0, https_1.onCall)({
    region: 'us-central1',
    maxInstances: 10,
    cors: true,
}, async (request) => {
    if (!request.auth || !request.auth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required. Only store administrators can repair profiles.');
    }
    await verifyCallerIsActiveAdmin(request.auth.uid, request.auth.token);
    const email = normalizeEmail(request.data?.email);
    const assignedRole = request.data?.defaultRole === 'admin' ? 'admin' : 'staff';
    const designation = request.data?.designation?.trim() || (assignedRole === 'admin' ? 'Store Administrator' : 'Sales Executive');
    let authUser;
    try {
        authUser = await auth.getUserByEmail(email);
    }
    catch (err) {
        if (err.code === 'auth/user-not-found') {
            throw new https_1.HttpsError('not-found', `No Firebase Authentication user exists for ${email}. Create account first.`);
        }
        throw new https_1.HttpsError('internal', `Failed to lookup Auth user: ${err.message || err}`);
    }
    const userDocRef = db.collection('users').doc(authUser.uid);
    const docSnap = await userDocRef.get();
    if (!docSnap.exists) {
        // Create missing Firestore user profile linked to actual Auth UID
        const today = new Date().toISOString().slice(0, 10);
        await userDocRef.set({
            id: authUser.uid,
            name: authUser.displayName || email.split('@')[0],
            email: authUser.email || email,
            phone: authUser.phoneNumber || '+910000000000',
            role: assignedRole,
            designation,
            joinedDate: today,
            basicSalary: 20000,
            monthlyTarget: 200000,
            isActive: !authUser.disabled,
            hasFaceRegistered: false,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            createdBy: request.auth.uid,
        });
        // Synchronize custom claims
        await auth.setCustomUserClaims(authUser.uid, { role: assignedRole });
        return {
            success: true,
            uid: authUser.uid,
            email: authUser.email || email,
            role: assignedRole,
            wasCreated: true,
            message: `Created missing Firestore profile for ${email} linked to Auth UID ${authUser.uid}.`,
        };
    }
    // Profile exists — verify and repair role / status
    const existingData = docSnap.data() || {};
    const effectiveRole = (existingData.role === 'admin' || existingData.role === 'staff')
        ? existingData.role
        : assignedRole;
    await userDocRef.update({
        isActive: !authUser.disabled,
        role: effectiveRole,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    await auth.setCustomUserClaims(authUser.uid, { role: effectiveRole });
    return {
        success: true,
        uid: authUser.uid,
        email: authUser.email || email,
        role: effectiveRole,
        wasCreated: false,
        message: `Verified and repaired existing profile for ${email} (UID: ${authUser.uid}).`,
    };
});
/**
 * Callable function to approve a staff member's face enrollment.
 * Only callable by active store administrators.
 */
exports.approveStaffEnrollment = (0, https_1.onCall)({
    region: 'us-central1',
    maxInstances: 10,
    cors: true,
}, async (request) => {
    if (!request.auth || !request.auth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required. Only store administrators can approve enrollments.');
    }
    const adminData = await verifyCallerIsActiveAdmin(request.auth.uid, request.auth.token);
    const targetUid = request.data?.targetUid;
    if (!targetUid || typeof targetUid !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'Valid target UID is required.');
    }
    const userDocRef = db.collection('users').doc(targetUid);
    const userDoc = await userDocRef.get();
    if (!userDoc.exists) {
        throw new https_1.HttpsError('not-found', 'Staff profile record not found.');
    }
    const userData = userDoc.data() || {};
    const now = admin.firestore.FieldValue.serverTimestamp();
    await userDocRef.update({
        hasFaceRegistered: true,
        faceEnrollmentStatus: 'approved',
        faceApprovedAt: now,
        faceApprovedBy: request.auth.uid,
        faceRejectionReason: admin.firestore.FieldValue.delete(),
        updatedAt: now,
    });
    // Write immutable server-side audit log
    await db.collection('attendance_audit_logs').add({
        userId: targetUid,
        userName: userData.name || 'Staff',
        action: 'enrollment_approved',
        status: 'success',
        adminId: request.auth.uid,
        adminName: adminData.name || 'Administrator',
        timestamp: now,
        notes: `Biometric face enrollment approved by ${adminData.name || 'Administrator'}.`,
    });
    return {
        success: true,
        uid: targetUid,
        message: `Biometric face enrollment approved for ${userData.name || targetUid}.`,
    };
});
/**
 * Callable function to reject a staff member's face enrollment with a recorded reason.
 * Only callable by active store administrators.
 */
exports.rejectStaffEnrollment = (0, https_1.onCall)({
    region: 'us-central1',
    maxInstances: 10,
    cors: true,
}, async (request) => {
    if (!request.auth || !request.auth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required. Only store administrators can reject enrollments.');
    }
    const adminData = await verifyCallerIsActiveAdmin(request.auth.uid, request.auth.token);
    const targetUid = request.data?.targetUid;
    const reason = request.data?.reason?.trim();
    if (!targetUid || typeof targetUid !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'Valid target UID is required.');
    }
    if (!reason || reason.length < 3) {
        throw new https_1.HttpsError('invalid-argument', 'A specific rejection reason (at least 3 characters) is required.');
    }
    const userDocRef = db.collection('users').doc(targetUid);
    const userDoc = await userDocRef.get();
    if (!userDoc.exists) {
        throw new https_1.HttpsError('not-found', 'Staff profile record not found.');
    }
    const userData = userDoc.data() || {};
    const now = admin.firestore.FieldValue.serverTimestamp();
    await userDocRef.update({
        hasFaceRegistered: false,
        faceEnrollmentStatus: 'rejected',
        faceRejectionReason: reason,
        updatedAt: now,
    });
    // Write immutable server-side audit log
    await db.collection('attendance_audit_logs').add({
        userId: targetUid,
        userName: userData.name || 'Staff',
        action: 'enrollment_rejected',
        status: 'success',
        reason,
        adminId: request.auth.uid,
        adminName: adminData.name || 'Administrator',
        timestamp: now,
        notes: `Biometric face enrollment rejected: ${reason}`,
    });
    return {
        success: true,
        uid: targetUid,
        reason,
        message: `Biometric enrollment for ${userData.name || targetUid} rejected: ${reason}`,
    };
});
/**
 * Callable function for manual attendance review and administrative correction.
 * Only callable by active store administrators.
 */
exports.correctAttendanceRecord = (0, https_1.onCall)({
    region: 'us-central1',
    maxInstances: 10,
    cors: true,
}, async (request) => {
    if (!request.auth || !request.auth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required. Only store administrators can correct attendance.');
    }
    const adminData = await verifyCallerIsActiveAdmin(request.auth.uid, request.auth.token);
    const { recordId, targetUid, date, punchInTime, reason } = request.data || {};
    if (!recordId || !targetUid || !date || !punchInTime || !reason?.trim()) {
        throw new https_1.HttpsError('invalid-argument', 'Missing required fields for attendance correction.');
    }
    const now = admin.firestore.FieldValue.serverTimestamp();
    const attendanceDocRef = db.collection('attendance').doc(recordId);
    const userDoc = await db.collection('users').doc(targetUid).get();
    const userData = userDoc.data() || {};
    await attendanceDocRef.set({
        id: recordId,
        userId: targetUid,
        userName: userData.name || 'Staff',
        userRole: userData.role || 'staff',
        date,
        punchInTime,
        status: 'present',
        totalHours: 8,
        isLate: false,
        isEarlyExit: false,
        verificationMethod: 'manual_override',
        notes: `Admin Manual Review Override by ${adminData.name || request.auth.uid}: ${reason.trim()}`,
        correctedByAdminId: request.auth.uid,
        correctionReason: reason.trim(),
        correctedAt: now,
        _syncedAt: new Date().toISOString(),
    }, { merge: true });
    // Write immutable server-side audit log
    await db.collection('attendance_audit_logs').add({
        userId: targetUid,
        userName: userData.name || 'Staff',
        action: 'attendance_corrected',
        status: 'success',
        adminId: request.auth.uid,
        adminName: adminData.name || 'Administrator',
        timestamp: now,
        notes: `Attendance manually corrected for ${date} by ${adminData.name || 'Admin'}. Reason: ${reason.trim()}`,
    });
    return {
        success: true,
        recordId,
        message: `Attendance record ${recordId} successfully corrected by administrator.`,
    };
});
/**
 * Callable function to retrieve trusted server timestamp for anti-clock-tampering verification.
 */
exports.getServerTime = (0, https_1.onCall)({
    region: 'us-central1',
    maxInstances: 20,
    cors: true,
}, async () => {
    return {
        serverTime: new Date().toISOString(),
        timestamp: Date.now(),
    };
});
const DEFAULT_FCM_TTL_SECONDS = 86400; // 24 hours
const MAX_FCM_TTL_SECONDS = 2419200; // 28 days (FCM limit)
const MIN_FCM_TTL_SECONDS = 60;
function sanitizePushPreview(text) {
    if (!text)
        return '';
    return text
        .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '•••• •••• ••••')
        .replace(/\b(\+?91[\s-]?)?[6-9]\d{9}\b/g, '••••••');
}
function isUnregisteredTokenError(errorCode) {
    return (errorCode === 'messaging/registration-token-not-registered' ||
        errorCode === 'messaging/invalid-registration-token');
}
function validatePushNotificationInput(data) {
    if (!data || typeof data !== 'object') {
        throw new https_1.HttpsError('invalid-argument', 'Notification payload must be an object.');
    }
    const notificationId = String(data.notificationId || '').trim();
    if (!notificationId || notificationId.length > 128) {
        throw new https_1.HttpsError('invalid-argument', 'Valid notificationId is required.');
    }
    const rawTitle = String(data.title || '').trim();
    if (!rawTitle || rawTitle.length > 120) {
        throw new https_1.HttpsError('invalid-argument', 'Notification title is required (max 120 characters).');
    }
    const rawBody = String(data.body || '').trim();
    if (!rawBody || rawBody.length > 1000) {
        throw new https_1.HttpsError('invalid-argument', 'Notification message is required (max 1000 characters).');
    }
    const priority = data.priority === 'urgent' || data.priority === 'high' ? data.priority : 'normal';
    const targetAudience = data.targetAudience === 'specific_staff' ? 'specific_staff' : 'all';
    const targetStaffIds = Array.isArray(data.targetStaffIds)
        ? Array.from(new Set(data.targetStaffIds.map((id) => String(id || '').trim()).filter(Boolean)))
        : [];
    if (targetAudience === 'specific_staff' && targetStaffIds.length === 0) {
        throw new https_1.HttpsError('invalid-argument', 'At least one target staff UID is required for targeted notifications.');
    }
    const rawTtl = Number(data.ttlSeconds);
    const ttlSeconds = Number.isFinite(rawTtl)
        ? Math.min(Math.max(Math.floor(rawTtl), MIN_FCM_TTL_SECONDS), MAX_FCM_TTL_SECONDS)
        : DEFAULT_FCM_TTL_SECONDS;
    const expiryDate = typeof data.expiryDate === 'string' ? data.expiryDate.trim() : '';
    return {
        notificationId,
        title: sanitizePushPreview(rawTitle),
        body: sanitizePushPreview(rawBody),
        priority,
        targetAudience,
        targetStaffIds,
        ttlSeconds,
        expiryDate,
    };
}
function buildFcmMulticastMessage(params) {
    const isUrgent = params.priority === 'urgent' || params.priority === 'high';
    return {
        tokens: params.tokens,
        notification: {
            title: params.title,
            body: params.body,
        },
        data: {
            notificationId: params.notificationId,
            type: 'announcement',
            priority: params.priority,
            sentAt: params.sentAt,
            expiresAt: params.expiresAt,
            title: params.title,
            body: params.body,
        },
        android: {
            priority: isUrgent ? 'high' : 'normal',
            ttl: params.ttlSeconds * 1000,
            collapseKey: params.notificationId,
            notification: {
                channelId: 'pmc_alerts_v1',
                sound: 'default',
                defaultSound: true,
            },
        },
    };
}
/**
 * Callable Cloud Function v2 for authorized Admins to dispatch FCM push notifications
 * to all active staff or specific staff UIDs, with TTL, priority, and invalid-token cleanup.
 */
exports.sendAdminNotification = (0, https_1.onCall)({
    region: 'us-central1',
    maxInstances: 10,
    cors: true,
}, async (request) => {
    if (!request.auth || !request.auth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required to send staff notifications.');
    }
    await verifyCallerIsActiveAdmin(request.auth.uid, request.auth.token);
    const input = validatePushNotificationInput(request.data);
    // Resolve recipient active staff documents securely
    const tokenToUids = new Map();
    const collectTokens = (uid, userData) => {
        if (!userData || userData.isActive !== true)
            return;
        if (String(userData.role || 'staff').toLowerCase() !== 'staff')
            return;
        const tokens = Array.isArray(userData.fcmTokens) ? userData.fcmTokens : [];
        for (const rawTok of tokens) {
            if (typeof rawTok === 'string' && rawTok.trim().length > 10) {
                const tok = rawTok.trim();
                if (!tokenToUids.has(tok))
                    tokenToUids.set(tok, new Set());
                tokenToUids.get(tok).add(uid);
            }
        }
    };
    if (input.targetAudience === 'all') {
        const snap = await db.collection('users').where('role', '==', 'staff').get();
        snap.forEach(docSnap => collectTokens(docSnap.id, docSnap.data()));
    }
    else {
        const snaps = await Promise.all(input.targetStaffIds.map(uid => db.collection('users').doc(uid).get()));
        snaps.forEach(docSnap => {
            if (docSnap.exists)
                collectTokens(docSnap.id, docSnap.data());
        });
    }
    const allTokens = Array.from(tokenToUids.keys());
    const sentAt = new Date().toISOString();
    const expiresAt = input.expiryDate
        ? `${input.expiryDate}T23:59:59.999Z`
        : new Date(Date.now() + input.ttlSeconds * 1000).toISOString();
    if (allTokens.length === 0) {
        await db
            .collection('notifications')
            .doc(input.notificationId)
            .set({
            pushDelivery: {
                status: 'no_tokens',
                sentAt,
                totalTokens: 0,
                successCount: 0,
                failureCount: 0,
                invalidTokensRemoved: 0,
            },
        }, { merge: true });
        return {
            success: true,
            notificationId: input.notificationId,
            status: 'no_tokens',
            totalTokens: 0,
            successCount: 0,
            failureCount: 0,
            invalidTokensRemoved: 0,
            sentAt,
        };
    }
    let successCount = 0;
    let failureCount = 0;
    const invalidTokensByUid = new Map();
    // FCM sendEachForMulticast supports up to 500 tokens per batch
    for (let i = 0; i < allTokens.length; i += 500) {
        const chunk = allTokens.slice(i, i + 500);
        const msg = buildFcmMulticastMessage({
            tokens: chunk,
            notificationId: input.notificationId,
            title: input.title,
            body: input.body,
            priority: input.priority,
            ttlSeconds: input.ttlSeconds,
            sentAt,
            expiresAt,
        });
        const batchResp = await admin.messaging().sendEachForMulticast(msg);
        successCount += batchResp.successCount;
        failureCount += batchResp.failureCount;
        batchResp.responses.forEach((resp, idx) => {
            if (!resp.success && isUnregisteredTokenError(resp.error?.code)) {
                const badToken = chunk[idx];
                const uids = tokenToUids.get(badToken);
                uids?.forEach(uid => {
                    if (!invalidTokensByUid.has(uid))
                        invalidTokensByUid.set(uid, []);
                    invalidTokensByUid.get(uid).push(badToken);
                });
            }
        });
    }
    let invalidTokensRemoved = 0;
    if (invalidTokensByUid.size > 0) {
        await Promise.all(Array.from(invalidTokensByUid.entries()).map(([uid, badTokens]) => {
            invalidTokensRemoved += badTokens.length;
            return db
                .collection('users')
                .doc(uid)
                .update({
                fcmTokens: admin.firestore.FieldValue.arrayRemove(...badTokens),
            })
                .catch(() => { });
        }));
    }
    const status = successCount === allTokens.length
        ? 'sent'
        : successCount > 0
            ? 'partial'
            : 'failed';
    await db
        .collection('notifications')
        .doc(input.notificationId)
        .set({
        pushDelivery: {
            status,
            sentAt,
            totalTokens: allTokens.length,
            successCount,
            failureCount,
            invalidTokensRemoved,
        },
    }, { merge: true });
    return {
        success: successCount > 0 || failureCount === 0,
        notificationId: input.notificationId,
        status,
        totalTokens: allTokens.length,
        successCount,
        failureCount,
        invalidTokensRemoved,
        sentAt,
    };
});
//# sourceMappingURL=index.js.map