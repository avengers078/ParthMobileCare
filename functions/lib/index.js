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
exports.whatsappWebhook = exports.reconcileLeadAutomationScheduler = exports.processWorkflowStepTask = exports.dispatchScheduledMessageTask = exports.getLeadAnalytics = exports.updateAutomationSettings = exports.syncWhatsAppTemplates = exports.pauseCampaign = exports.scheduleCampaign = exports.createCampaign = exports.retryEligibleMessage = exports.simulateWhatsAppReply = exports.cancelPendingMessages = exports.scheduleWhatsAppMessage = exports.setLeadAutomationPaused = exports.enrollLeadInWorkflowCallable = exports.pauseWorkflow = exports.activateWorkflow = exports.updateWorkflow = exports.createWorkflow = exports.importLeads = exports.deleteLead = exports.updateLead = exports.createLead = exports.initLeadAutomation = exports.cleanupOldNotificationRecords = exports.reportWhatsAppFailure = exports.dispatchScheduledAnnouncements = exports.processDueLeadFollowUpReminders = exports.sendAdminNotification = exports.getServerTime = exports.correctAttendanceRecord = exports.rejectStaffEnrollment = exports.approveStaffEnrollment = exports.repairStaffProfile = exports.setStaffAccountStatus = exports.resendStaffInvitation = exports.createStaffAccount = void 0;
exports.normalizePhone = normalizePhone;
exports.normalizeEmail = normalizeEmail;
exports.validateCreateStaffInput = validateCreateStaffInput;
exports.verifyCallerIsActiveAdmin = verifyCallerIsActiveAdmin;
exports.sanitizePushPreview = sanitizePushPreview;
exports.isUnregisteredTokenError = isUnregisteredTokenError;
exports.validatePushNotificationInput = validatePushNotificationInput;
exports.buildFcmMulticastMessage = buildFcmMulticastMessage;
exports.getIstTodayDateString = getIstTodayDateString;
exports.parseFollowUpDueUtcMs = parseFollowUpDueUtcMs;
exports.buildLeadReminderKey = buildLeadReminderKey;
exports.runDueLeadFollowUpReminders = runDueLeadFollowUpReminders;
exports.processWhatsAppFailureEvent = processWhatsAppFailureEvent;
exports.runNotificationRetentionCleanup = runNotificationRetentionCleanup;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const emailService_1 = require("./emailService");
// Initialize Admin SDK once if not already initialized
if (!admin.apps.length) {
    admin.initializeApp();
}
const db = admin.firestore();
const auth = admin.auth();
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
            type: params.type || 'announcement',
            ...(params.relatedId ? { relatedId: params.relatedId } : {}),
            priority: params.priority,
            sentAt: params.sentAt,
            expiresAt: params.expiresAt,
            title: params.title,
            body: params.body,
        },
        android: {
            // Always use high priority for user-visible alerts so Android Doze/background
            // restrictions do not defer announcements when the app is backgrounded or closed.
            priority: 'high',
            ttl: params.ttlSeconds * 1000,
            collapseKey: params.notificationId,
            notification: {
                channelId: 'pmc_alerts_v1',
                sound: 'default',
                defaultSound: true,
                defaultVibrateTimings: true,
                visibility: 'private',
                priority: isUrgent ? 'max' : 'high',
            },
        },
    };
}
const IST_OFFSET_MS = 330 * 60 * 1000;
function getIstTodayDateString(nowMs = Date.now()) {
    return new Date(nowMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}
/**
 * Parses YYYY-MM-DD and optional hh:mm AM/PM (or HH:mm) in Asia/Kolkata (UTC+05:30)
 * into a UTC epoch timestamp in milliseconds. Defaults to 10:00 AM IST if time is omitted.
 */
function parseFollowUpDueUtcMs(followUpDate, followUpTime) {
    const dateMatch = String(followUpDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!dateMatch)
        return null;
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    let hours = 10;
    let minutes = 0;
    const rawTime = String(followUpTime || '').trim();
    if (rawTime) {
        const ampmMatch = rawTime.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
        const h24Match = rawTime.match(/^(\d{1,2}):(\d{2})$/);
        if (ampmMatch) {
            hours = Number(ampmMatch[1]) % 12;
            if (ampmMatch[3].toUpperCase() === 'PM')
                hours += 12;
            minutes = Number(ampmMatch[2]);
        }
        else if (h24Match) {
            hours = Number(h24Match[1]);
            minutes = Number(h24Match[2]);
        }
    }
    return Date.UTC(year, month - 1, day, hours, minutes, 0, 0) - IST_OFFSET_MS;
}
function buildLeadReminderKey(leadId, followUpDate, followUpTime) {
    const cleanDate = String(followUpDate || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanTime = String(followUpTime || '10_00_AM').replace(/[^a-zA-Z0-9_-]/g, '_');
    return `${leadId}_${cleanDate}_${cleanTime}`;
}
async function dispatchPushToUserDocs(params) {
    const tokenToUids = new Map();
    for (const userDoc of params.userDocs) {
        const userData = userDoc.data;
        if (!userData || userData.isActive === false)
            continue;
        const role = String(userData.role || 'staff').toLowerCase();
        if (!params.allowAdminRecipients && role !== 'staff')
            continue;
        const tokens = Array.isArray(userData.fcmTokens) ? userData.fcmTokens : [];
        for (const rawTok of tokens) {
            if (typeof rawTok === 'string' && rawTok.trim().length > 10) {
                const tok = rawTok.trim();
                if (!tokenToUids.has(tok))
                    tokenToUids.set(tok, new Set());
                tokenToUids.get(tok).add(userDoc.id);
            }
        }
    }
    const allTokens = Array.from(tokenToUids.keys());
    const sentAt = new Date().toISOString();
    const expiresAt = params.expiryDate
        ? `${params.expiryDate}T23:59:59.999Z`
        : new Date(Date.now() + params.ttlSeconds * 1000).toISOString();
    if (allTokens.length === 0) {
        return {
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
    let lastError;
    const invalidTokensByUid = new Map();
    for (let i = 0; i < allTokens.length; i += 500) {
        const chunk = allTokens.slice(i, i + 500);
        const msg = buildFcmMulticastMessage({
            tokens: chunk,
            notificationId: params.notificationId,
            title: sanitizePushPreview(params.title),
            body: sanitizePushPreview(params.body),
            priority: params.priority,
            type: params.type,
            relatedId: params.relatedId,
            ttlSeconds: params.ttlSeconds,
            sentAt,
            expiresAt,
        });
        try {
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
        catch (err) {
            failureCount += chunk.length;
            lastError = sanitizePushPreview(String(err?.message || 'FCM multicast dispatch failed')).slice(0, 200);
        }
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
    const status = successCount === allTokens.length && failureCount === 0
        ? 'sent'
        : successCount > 0
            ? 'partial'
            : 'failed';
    return {
        status,
        totalTokens: allTokens.length,
        successCount,
        failureCount,
        invalidTokensRemoved,
        sentAt,
        ...(lastError ? { error: lastError } : {}),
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
    const forceRetry = Boolean(request.data?.forceRetry);
    const pushType = request.data?.type === 'follow_up' ||
        request.data?.type === 'whatsapp_failure' ||
        request.data?.type === 'attendance' ||
        request.data?.type === 'lead'
        ? request.data.type
        : 'announcement';
    const relatedId = typeof request.data?.relatedId === 'string' ? request.data.relatedId.trim() : undefined;
    // Rate-limit rapid accidental Admin broadcasts (max 10 dispatches per 60s per Admin)
    const rateRef = db.collection('admin_push_rate_limits').doc(request.auth.uid);
    await db.runTransaction(async (tx) => {
        const rateSnap = await tx.get(rateRef);
        const nowMs = Date.now();
        const windowStartMs = rateSnap.exists ? Number(rateSnap.data()?.windowStartMs || 0) : 0;
        const count = rateSnap.exists ? Number(rateSnap.data()?.count || 0) : 0;
        if (nowMs - windowStartMs < 60_000) {
            if (count >= 10) {
                throw new https_1.HttpsError('resource-exhausted', 'Too many notification broadcasts in a short window. Please wait a minute and try again.');
            }
            tx.set(rateRef, { windowStartMs, count: count + 1, updatedAt: new Date(nowMs).toISOString() });
        }
        else {
            tx.set(rateRef, { windowStartMs: nowMs, count: 1, updatedAt: new Date(nowMs).toISOString() });
        }
    });
    // Idempotency guard: prevent duplicate sends for the same notificationId
    const notifRef = db.collection('notifications').doc(input.notificationId);
    const existingDispatch = await db.runTransaction(async (tx) => {
        const notifSnap = await tx.get(notifRef);
        const existingPush = notifSnap.exists ? notifSnap.data()?.pushDelivery : null;
        if (existingPush) {
            const st = String(existingPush.status || '');
            const attemptedMs = existingPush.attemptedAt ? Date.parse(String(existingPush.attemptedAt)) : 0;
            const isStaleInProgress = st === 'in_progress' && attemptedMs > 0 && Date.now() - attemptedMs > 5 * 60 * 1000;
            if (st === 'sent' ||
                st === 'no_tokens' ||
                (st === 'in_progress' && !(forceRetry && isStaleInProgress)) ||
                (st === 'partial' && !forceRetry)) {
                return existingPush;
            }
        }
        tx.set(notifRef, {
            pushDelivery: {
                status: 'in_progress',
                attemptedAt: new Date().toISOString(),
            },
        }, { merge: true });
        return null;
    });
    if (existingDispatch) {
        return {
            success: existingDispatch.status !== 'failed' && existingDispatch.status !== 'in_progress',
            notificationId: input.notificationId,
            status: existingDispatch.status,
            deduplicated: true,
            totalTokens: Number(existingDispatch.totalTokens || 0),
            successCount: Number(existingDispatch.successCount || 0),
            failureCount: Number(existingDispatch.failureCount || 0),
            invalidTokensRemoved: Number(existingDispatch.invalidTokensRemoved || 0),
            sentAt: String(existingDispatch.sentAt || new Date().toISOString()),
            ...(existingDispatch.error ? { error: String(existingDispatch.error) } : {}),
        };
    }
    try {
        // Resolve recipient active staff documents securely from Firestore
        const userDocs = [];
        if (input.targetAudience === 'all') {
            const snap = await db.collection('users').where('role', '==', 'staff').get();
            snap.forEach(docSnap => userDocs.push({ id: docSnap.id, data: docSnap.data() }));
        }
        else {
            const snaps = await Promise.all(input.targetStaffIds.map(uid => db.collection('users').doc(uid).get()));
            snaps.forEach(docSnap => {
                if (docSnap.exists)
                    userDocs.push({ id: docSnap.id, data: docSnap.data() });
            });
        }
        const delivery = await dispatchPushToUserDocs({
            userDocs,
            notificationId: input.notificationId,
            title: input.title,
            body: input.body,
            priority: input.priority,
            type: pushType,
            relatedId,
            ttlSeconds: input.ttlSeconds,
            expiryDate: input.expiryDate,
        });
        await notifRef.set({
            pushDelivery: {
                status: delivery.status,
                sentAt: delivery.sentAt,
                totalTokens: delivery.totalTokens,
                successCount: delivery.successCount,
                failureCount: delivery.failureCount,
                invalidTokensRemoved: delivery.invalidTokensRemoved,
                ...(delivery.error ? { error: delivery.error } : {}),
            },
        }, { merge: true });
        return {
            success: delivery.status === 'sent' || delivery.status === 'no_tokens',
            notificationId: input.notificationId,
            status: delivery.status,
            totalTokens: delivery.totalTokens,
            successCount: delivery.successCount,
            failureCount: delivery.failureCount,
            invalidTokensRemoved: delivery.invalidTokensRemoved,
            sentAt: delivery.sentAt,
            ...(delivery.error ? { error: delivery.error } : {}),
        };
    }
    catch (err) {
        const sentAt = new Date().toISOString();
        const safeError = sanitizePushPreview(String(err?.message || 'Push dispatch failed')).slice(0, 200);
        await notifRef
            .set({
            pushDelivery: {
                status: 'failed',
                sentAt,
                totalTokens: 0,
                successCount: 0,
                failureCount: 0,
                invalidTokensRemoved: 0,
                error: safeError,
            },
        }, { merge: true })
            .catch(() => { });
        return {
            success: false,
            notificationId: input.notificationId,
            status: 'failed',
            totalTokens: 0,
            successCount: 0,
            failureCount: 0,
            invalidTokensRemoved: 0,
            sentAt,
            error: safeError,
        };
    }
});
/**
 * Core processor for due lead follow-up reminders (Asia/Kolkata).
 * Exported for deterministic unit testing and invoked every 5 minutes by Cloud Scheduler.
 */
async function runDueLeadFollowUpReminders(nowMs = Date.now()) {
    const todayIst = getIstTodayDateString(nowMs);
    const activeStatuses = ['new', 'follow_up', 'interested'];
    const leadsSnap = await db
        .collection('leads')
        .where('status', 'in', activeStatuses)
        .where('followUpDate', '<=', todayIst)
        .limit(200)
        .get();
    let sentReminders = 0;
    let cancelledObsolete = 0;
    for (const leadDoc of leadsSnap.docs) {
        const lead = leadDoc.data() || {};
        const leadId = leadDoc.id;
        const assignedUid = String(lead.assignedTo || lead.createdBy || '').trim();
        const followUpDate = String(lead.followUpDate || '').trim();
        const followUpTime = typeof lead.followUpTime === 'string' ? lead.followUpTime.trim() : '';
        if (lead.isDeleted === true || !assignedUid || !followUpDate) {
            continue;
        }
        const dueUtcMs = parseFollowUpDueUtcMs(followUpDate, followUpTime);
        if (dueUtcMs === null || dueUtcMs > nowMs) {
            continue;
        }
        const reminderKey = buildLeadReminderKey(leadId, followUpDate, followUpTime);
        // Cancel any obsolete pending/failed leases for this lead whose follow-up changed
        const oldLeasesSnap = await db
            .collection('lead_reminder_leases')
            .where('leadId', '==', leadId)
            .limit(10)
            .get();
        for (const oldLease of oldLeasesSnap.docs) {
            const ld = oldLease.data() || {};
            if (oldLease.id !== reminderKey && (ld.status === 'pending' || ld.status === 'processing' || ld.status === 'failed')) {
                await oldLease.ref.update({ status: 'cancelled', cancelledAt: new Date(nowMs).toISOString() }).catch(() => { });
                cancelledObsolete++;
            }
        }
        const leaseRef = db.collection('lead_reminder_leases').doc(reminderKey);
        const claimResult = await db.runTransaction(async (tx) => {
            const [freshLeadSnap, leaseSnap] = await Promise.all([tx.get(leadDoc.ref), tx.get(leaseRef)]);
            if (!freshLeadSnap.exists)
                return { shouldSend: false };
            const freshLead = freshLeadSnap.data() || {};
            const freshStatus = String(freshLead.status || '').toLowerCase();
            if (freshLead.isDeleted === true ||
                !activeStatuses.includes(freshStatus) ||
                String(freshLead.followUpDate || '').trim() !== followUpDate ||
                String(freshLead.followUpTime || '').trim() !== followUpTime) {
                if (leaseSnap.exists && leaseSnap.data()?.status !== 'sent') {
                    tx.update(leaseRef, { status: 'cancelled', cancelledAt: new Date(nowMs).toISOString() });
                }
                return { shouldSend: false };
            }
            if (leaseSnap.exists) {
                const leaseData = leaseSnap.data() || {};
                if (leaseData.status === 'sent' || leaseData.status === 'cancelled') {
                    return { shouldSend: false };
                }
                if (leaseData.status === 'processing' && nowMs - Number(leaseData.leasedAtMs || 0) < 5 * 60 * 1000) {
                    return { shouldSend: false };
                }
                if (Number(leaseData.retryCount || 0) >= 3) {
                    return { shouldSend: false };
                }
            }
            tx.set(leaseRef, {
                leadId,
                assignedStaffId: assignedUid,
                followUpDate,
                followUpTime,
                status: 'processing',
                leasedAtMs: nowMs,
                retryCount: leaseSnap.exists ? Number(leaseSnap.data()?.retryCount || 0) : 0,
            }, { merge: true });
            return { shouldSend: true, freshLead };
        });
        if (!claimResult.shouldSend)
            continue;
        const notifId = `notif_followup_due_${reminderKey}`;
        const leadName = String(claimResult.freshLead?.name || 'Customer');
        const modelText = [claimResult.freshLead?.interestedBrand, claimResult.freshLead?.interestedModel]
            .filter(Boolean)
            .join(' ')
            .trim();
        const timeText = followUpTime ? ` at ${followUpTime}` : '';
        const title = `Follow-Up Reminder: ${leadName}`;
        const body = modelText
            ? `Scheduled follow-up for ${modelText} (${followUpDate}${timeText}).`
            : `Scheduled follow-up due (${followUpDate}${timeText}).`;
        try {
            const userSnap = await db.collection('users').doc(assignedUid).get();
            const userDocs = userSnap.exists ? [{ id: userSnap.id, data: userSnap.data() }] : [];
            const delivery = await dispatchPushToUserDocs({
                userDocs,
                notificationId: notifId,
                title,
                body,
                priority: 'high',
                type: 'follow_up',
                relatedId: leadId,
                ttlSeconds: 86400,
            });
            await db.collection('notifications').doc(notifId).set({
                id: notifId,
                userId: assignedUid,
                title,
                body: sanitizePushPreview(body),
                type: 'follow_up',
                priority: 'high',
                relatedId: leadId,
                timestamp: new Date(nowMs).toISOString(),
                read: false,
                pushDelivery: {
                    status: delivery.status,
                    sentAt: delivery.sentAt,
                    totalTokens: delivery.totalTokens,
                    successCount: delivery.successCount,
                    failureCount: delivery.failureCount,
                    invalidTokensRemoved: delivery.invalidTokensRemoved,
                },
            }, { merge: true });
            await leaseRef.set({
                status: 'sent',
                sentAt: delivery.sentAt,
                notificationId: notifId,
            }, { merge: true });
            sentReminders++;
        }
        catch (err) {
            await leaseRef.set({
                status: 'failed',
                lastError: err?.message || 'Reminder dispatch failed',
                retryCount: admin.firestore.FieldValue.increment(1),
            }, { merge: true });
        }
    }
    return {
        checkedLeads: leadsSnap.size,
        sentReminders,
        cancelledObsolete,
    };
}
exports.processDueLeadFollowUpReminders = (0, scheduler_1.onSchedule)({
    schedule: 'every 5 minutes',
    timeZone: 'Asia/Kolkata',
    region: 'us-central1',
    maxInstances: 1,
}, async () => {
    await runDueLeadFollowUpReminders();
});
/**
 * Publishes and dispatches scheduled Admin announcements whose startDate (Asia/Kolkata) has arrived.
 */
exports.dispatchScheduledAnnouncements = (0, scheduler_1.onSchedule)({
    schedule: 'every 15 minutes',
    timeZone: 'Asia/Kolkata',
    region: 'us-central1',
    maxInstances: 1,
}, async () => {
    const todayIst = getIstTodayDateString();
    const snap = await db
        .collection('notifications')
        .where('type', '==', 'announcement')
        .where('status', '==', 'scheduled')
        .where('startDate', '<=', todayIst)
        .limit(50)
        .get();
    for (const docSnap of snap.docs) {
        const data = docSnap.data() || {};
        const claimed = await db.runTransaction(async (tx) => {
            const fresh = await tx.get(docSnap.ref);
            if (!fresh.exists || fresh.data()?.status !== 'scheduled')
                return false;
            tx.update(docSnap.ref, { status: 'published', _syncedAt: new Date().toISOString() });
            return true;
        });
        if (!claimed)
            continue;
        try {
            const userDocs = [];
            if (data.targetAudience === 'specific_staff' && Array.isArray(data.targetStaffIds)) {
                const snaps = await Promise.all(data.targetStaffIds.map((uid) => db.collection('users').doc(uid).get()));
                snaps.forEach(s => {
                    if (s.exists)
                        userDocs.push({ id: s.id, data: s.data() });
                });
            }
            else {
                const staffSnap = await db.collection('users').where('role', '==', 'staff').get();
                staffSnap.forEach(s => userDocs.push({ id: s.id, data: s.data() }));
            }
            const delivery = await dispatchPushToUserDocs({
                userDocs,
                notificationId: docSnap.id,
                title: String(data.title || 'Store Announcement'),
                body: String(data.body || ''),
                priority: data.priority === 'urgent' || data.priority === 'high' ? data.priority : 'normal',
                type: 'announcement',
                ttlSeconds: 86400,
                expiryDate: typeof data.expiryDate === 'string' ? data.expiryDate : undefined,
            });
            await docSnap.ref.set({ pushDelivery: delivery }, { merge: true });
        }
        catch (err) {
            const safeError = sanitizePushPreview(String(err?.message || 'Scheduled push dispatch failed')).slice(0, 200);
            console.error('[dispatchScheduledAnnouncements] Push failed:', docSnap.id, safeError);
            await docSnap.ref
                .set({
                pushDelivery: {
                    status: 'failed',
                    sentAt: new Date().toISOString(),
                    totalTokens: 0,
                    successCount: 0,
                    failureCount: 0,
                    invalidTokensRemoved: 0,
                    error: safeError,
                },
            }, { merge: true })
                .catch(() => { });
        }
    }
});
/**
 * Future WhatsApp automation integration handler:
 * - Sends at most ONE initial alert on first failure and ONE escalation alert on retry exhaustion.
 * - Suppresses alerts on intermediate retries and marks event resolved on retry success.
 * - Never includes customer phone numbers or message bodies in push payloads.
 */
async function processWhatsAppFailureEvent(input) {
    const eventRef = db.collection('whatsapp_failure_events').doc(input.eventId);
    const nowIso = new Date().toISOString();
    if (input.resolved) {
        await eventRef.set({
            eventId: input.eventId,
            leadId: input.leadId,
            assignedStaffId: input.assignedStaffId,
            status: 'resolved',
            resolvedAt: nowIso,
            updatedAt: nowIso,
        }, { merge: true });
        return { status: 'resolved', alertDispatched: 'none' };
    }
    const transition = await db.runTransaction(async (tx) => {
        const snap = await tx.get(eventRef);
        const prev = snap.exists ? snap.data() || {} : {};
        const initialSent = Boolean(prev.initialAlertSent);
        const escalationSent = Boolean(prev.escalationAlertSent);
        const exhausted = input.attemptCount >= input.maxRetries;
        let alertType = 'none';
        if (!initialSent) {
            alertType = 'initial';
        }
        else if (exhausted && !escalationSent) {
            alertType = 'escalation';
        }
        const nextStatus = exhausted ? 'escalated' : 'pending_retry';
        tx.set(eventRef, {
            eventId: input.eventId,
            leadId: input.leadId,
            assignedStaffId: input.assignedStaffId,
            failureCategory: input.failureCategory,
            attemptCount: input.attemptCount,
            maxRetries: input.maxRetries,
            status: nextStatus,
            initialAlertSent: initialSent || alertType === 'initial',
            escalationAlertSent: escalationSent || alertType === 'escalation',
            lastAttemptAt: nowIso,
            updatedAt: nowIso,
        }, { merge: true });
        return { alertType, nextStatus };
    });
    if (transition.alertType === 'none') {
        return { status: transition.nextStatus, alertDispatched: 'none' };
    }
    const isEscalation = transition.alertType === 'escalation';
    const notifId = isEscalation
        ? `notif_wa_fail_final_${input.eventId}`
        : `notif_wa_fail_init_${input.eventId}`;
    const title = isEscalation
        ? 'WhatsApp Delivery Failed (Action Required)'
        : 'WhatsApp Automation Retry Alert';
    const body = isEscalation
        ? `WhatsApp alert failed after ${input.attemptCount} attempts (${input.failureCategory}). Open lead to follow up manually.`
        : `Initial WhatsApp send failed (${input.failureCategory}). Automatic retries are in progress.`;
    // Notify assigned staff + active Admins (without customer PII)
    const [staffSnap, adminsSnap] = await Promise.all([
        db.collection('users').doc(input.assignedStaffId).get(),
        db.collection('users').where('role', '==', 'admin').get(),
    ]);
    const userDocs = [];
    if (staffSnap.exists)
        userDocs.push({ id: staffSnap.id, data: staffSnap.data() });
    adminsSnap.forEach(a => userDocs.push({ id: a.id, data: a.data() }));
    const delivery = await dispatchPushToUserDocs({
        userDocs,
        notificationId: notifId,
        title,
        body,
        priority: isEscalation ? 'urgent' : 'high',
        type: 'whatsapp_failure',
        relatedId: input.leadId,
        ttlSeconds: 86400,
        allowAdminRecipients: true,
    });
    await db.collection('notifications').doc(notifId).set({
        id: notifId,
        userId: input.assignedStaffId,
        title,
        body,
        type: 'whatsapp_failure',
        priority: isEscalation ? 'urgent' : 'high',
        relatedId: input.leadId,
        timestamp: nowIso,
        read: false,
        pushDelivery: delivery,
    }, { merge: true });
    return { status: transition.nextStatus, alertDispatched: transition.alertType };
}
/**
 * Authorized server-side callable entry point for future WhatsApp automation failure reporting.
 */
exports.reportWhatsAppFailure = (0, https_1.onCall)({ region: 'us-central1', maxInstances: 5, cors: true }, async (request) => {
    if (!request.auth || !request.auth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required.');
    }
    await verifyCallerIsActiveAdmin(request.auth.uid, request.auth.token);
    const data = request.data;
    if (!data?.eventId || !data?.leadId || !data?.assignedStaffId) {
        throw new https_1.HttpsError('invalid-argument', 'eventId, leadId, and assignedStaffId are required.');
    }
    return processWhatsAppFailureEvent(data);
});
/**
 * Retention cleanup: purges notification & expired reminder lease records older than 90 days
 * in bounded paginated batches. Never deletes active/pending reminder leases or WhatsApp audit events.
 */
async function runNotificationRetentionCleanup(nowMs = Date.now()) {
    const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
    const cutoffMs = nowMs - RETENTION_MS;
    const cutoffIso = new Date(cutoffMs).toISOString();
    const MAX_PAGES = 5;
    const PAGE_SIZE = 200;
    let deletedNotifications = 0;
    let lastNotifDoc = null;
    for (let page = 0; page < MAX_PAGES; page++) {
        let q = db
            .collection('notifications')
            .where('timestamp', '<', cutoffIso)
            .orderBy('timestamp', 'asc')
            .limit(PAGE_SIZE);
        if (lastNotifDoc) {
            q = q.startAfter(lastNotifDoc);
        }
        const snap = await q.get();
        if (snap.empty)
            break;
        const batch = db.batch();
        snap.docs.forEach(d => batch.delete(d.ref));
        await batch.commit();
        deletedNotifications += snap.docs.length;
        lastNotifDoc = snap.docs[snap.docs.length - 1];
        if (snap.docs.length < PAGE_SIZE)
            break;
    }
    let deletedLeases = 0;
    let lastLeaseDoc = null;
    const terminalLeaseStatuses = new Set(['sent', 'cancelled', 'failed']);
    for (let page = 0; page < MAX_PAGES; page++) {
        let q = db
            .collection('lead_reminder_leases')
            .where('leasedAtMs', '<', cutoffMs)
            .orderBy('leasedAtMs', 'asc')
            .limit(PAGE_SIZE);
        if (lastLeaseDoc) {
            q = q.startAfter(lastLeaseDoc);
        }
        const snap = await q.get();
        if (snap.empty)
            break;
        const deletableDocs = snap.docs.filter(d => {
            const status = String(d.data()?.status || '').toLowerCase();
            return terminalLeaseStatuses.has(status);
        });
        if (deletableDocs.length > 0) {
            const batch = db.batch();
            deletableDocs.forEach(d => batch.delete(d.ref));
            await batch.commit();
            deletedLeases += deletableDocs.length;
        }
        lastLeaseDoc = snap.docs[snap.docs.length - 1];
        if (snap.docs.length < PAGE_SIZE)
            break;
    }
    return { deletedNotifications, deletedLeases };
}
exports.cleanupOldNotificationRecords = (0, scheduler_1.onSchedule)({
    schedule: 'every 24 hours',
    timeZone: 'Asia/Kolkata',
    region: 'us-central1',
    maxInstances: 1,
}, async () => {
    await runNotificationRetentionCleanup();
});
// Export modular Lead Automation & WhatsApp Cloud API backend functions
var leadAutomation_1 = require("./leadAutomation");
Object.defineProperty(exports, "initLeadAutomation", { enumerable: true, get: function () { return leadAutomation_1.initLeadAutomation; } });
Object.defineProperty(exports, "createLead", { enumerable: true, get: function () { return leadAutomation_1.createLead; } });
Object.defineProperty(exports, "updateLead", { enumerable: true, get: function () { return leadAutomation_1.updateLead; } });
Object.defineProperty(exports, "deleteLead", { enumerable: true, get: function () { return leadAutomation_1.deleteLead; } });
Object.defineProperty(exports, "importLeads", { enumerable: true, get: function () { return leadAutomation_1.importLeads; } });
Object.defineProperty(exports, "createWorkflow", { enumerable: true, get: function () { return leadAutomation_1.createWorkflow; } });
Object.defineProperty(exports, "updateWorkflow", { enumerable: true, get: function () { return leadAutomation_1.updateWorkflow; } });
Object.defineProperty(exports, "activateWorkflow", { enumerable: true, get: function () { return leadAutomation_1.activateWorkflow; } });
Object.defineProperty(exports, "pauseWorkflow", { enumerable: true, get: function () { return leadAutomation_1.pauseWorkflow; } });
Object.defineProperty(exports, "enrollLeadInWorkflowCallable", { enumerable: true, get: function () { return leadAutomation_1.enrollLeadInWorkflowCallable; } });
Object.defineProperty(exports, "setLeadAutomationPaused", { enumerable: true, get: function () { return leadAutomation_1.setLeadAutomationPaused; } });
Object.defineProperty(exports, "scheduleWhatsAppMessage", { enumerable: true, get: function () { return leadAutomation_1.scheduleWhatsAppMessage; } });
Object.defineProperty(exports, "cancelPendingMessages", { enumerable: true, get: function () { return leadAutomation_1.cancelPendingMessages; } });
Object.defineProperty(exports, "simulateWhatsAppReply", { enumerable: true, get: function () { return leadAutomation_1.simulateWhatsAppReply; } });
Object.defineProperty(exports, "retryEligibleMessage", { enumerable: true, get: function () { return leadAutomation_1.retryEligibleMessage; } });
Object.defineProperty(exports, "createCampaign", { enumerable: true, get: function () { return leadAutomation_1.createCampaign; } });
Object.defineProperty(exports, "scheduleCampaign", { enumerable: true, get: function () { return leadAutomation_1.scheduleCampaign; } });
Object.defineProperty(exports, "pauseCampaign", { enumerable: true, get: function () { return leadAutomation_1.pauseCampaign; } });
Object.defineProperty(exports, "syncWhatsAppTemplates", { enumerable: true, get: function () { return leadAutomation_1.syncWhatsAppTemplates; } });
Object.defineProperty(exports, "updateAutomationSettings", { enumerable: true, get: function () { return leadAutomation_1.updateAutomationSettings; } });
Object.defineProperty(exports, "getLeadAnalytics", { enumerable: true, get: function () { return leadAutomation_1.getLeadAnalytics; } });
Object.defineProperty(exports, "dispatchScheduledMessageTask", { enumerable: true, get: function () { return leadAutomation_1.dispatchScheduledMessageTask; } });
Object.defineProperty(exports, "processWorkflowStepTask", { enumerable: true, get: function () { return leadAutomation_1.processWorkflowStepTask; } });
Object.defineProperty(exports, "reconcileLeadAutomationScheduler", { enumerable: true, get: function () { return leadAutomation_1.reconcileLeadAutomationScheduler; } });
Object.defineProperty(exports, "whatsappWebhook", { enumerable: true, get: function () { return leadAutomation_1.whatsappWebhook; } });
//# sourceMappingURL=index.js.map