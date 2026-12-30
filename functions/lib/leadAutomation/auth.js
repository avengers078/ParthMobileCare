"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getBusinessRefs = getBusinessRefs;
exports.normalizeRole = normalizeRole;
exports.isAdminOrOwner = isAdminOrOwner;
exports.isManagerOrAbove = isManagerOrAbove;
exports.sanitizeBusinessId = sanitizeBusinessId;
exports.requireBusinessMember = requireBusinessMember;
const https_1 = require("firebase-functions/v2/https");
const types_1 = require("./types");
function getBusinessRefs(db, businessId) {
    const bizRef = db.collection('businesses').doc(businessId);
    return {
        root: bizRef,
        leads: db.collection('leads'),
        members: bizRef.collection('members'),
        phoneIndex: bizRef.collection('phoneIndex'),
        workflows: bizRef.collection('automationWorkflows'),
        enrollments: bizRef.collection('workflowEnrollments'),
        scheduledMessages: bizRef.collection('scheduledMessages'),
        messageHistory: bizRef.collection('messageHistory'),
        templates: bizRef.collection('whatsappTemplates'),
        campaigns: bizRef.collection('campaigns'),
        activities: bizRef.collection('leadActivities'),
        settings: bizRef.collection('automationSettings'),
        events: bizRef.collection('automationEvents'),
        webhookEvents: bizRef.collection('processedWebhookEvents'),
    };
}
function normalizeRole(rawRole) {
    const r = String(rawRole || '').trim().toLowerCase();
    if (r === 'owner')
        return 'owner';
    if (r === 'admin')
        return 'admin';
    if (r === 'manager')
        return 'manager';
    return 'employee';
}
function isAdminOrOwner(role) {
    return role === 'owner' || role === 'admin';
}
function isManagerOrAbove(role) {
    return role === 'owner' || role === 'admin' || role === 'manager';
}
function sanitizeBusinessId(raw) {
    const candidate = typeof raw === 'string' && raw.trim() ? raw.trim() : types_1.DEFAULT_BUSINESS_ID;
    if (!/^[a-zA-Z0-9_-]{2,64}$/.test(candidate)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid businessId format.');
    }
    return candidate;
}
/**
 * Verifies authentication, business membership, active status, and optional minimum role.
 * Never trusts client-provided role claims or business IDs without server-side Firestore verification.
 */
async function requireBusinessMember(db, requestAuth, requestedBusinessId, allowedRoles) {
    if (!requestAuth || !requestAuth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required.');
    }
    const uid = requestAuth.uid;
    const businessId = sanitizeBusinessId(requestedBusinessId);
    // 1. Check explicit business membership doc first (supports multi-tenant isolation)
    const memberSnap = await db.collection('businesses').doc(businessId).collection('members').doc(uid).get();
    if (memberSnap.exists) {
        const member = memberSnap.data() || {};
        if (member.isActive === false) {
            throw new https_1.HttpsError('permission-denied', 'Your business membership is inactive.');
        }
        const role = normalizeRole(member.role);
        if (allowedRoles && !allowedRoles.includes(role)) {
            throw new https_1.HttpsError('permission-denied', `Requires one of roles: ${allowedRoles.join(', ')}.`);
        }
        return {
            uid,
            businessId,
            role,
            name: String(member.name || requestAuth.token?.name || 'Team Member'),
            email: String(member.email || requestAuth.token?.email || ''),
            isActive: true,
        };
    }
    // 2. Legacy compatibility fallback ONLY for the single default Parth Mobile Care business
    if (businessId !== types_1.DEFAULT_BUSINESS_ID) {
        throw new https_1.HttpsError('permission-denied', 'You do not belong to the requested business.');
    }
    const userSnap = await db.collection('users').doc(uid).get();
    if (!userSnap.exists) {
        throw new https_1.HttpsError('permission-denied', 'User profile not found in store records.');
    }
    const user = userSnap.data() || {};
    if (user.isActive === false) {
        throw new https_1.HttpsError('permission-denied', 'User account is inactive.');
    }
    if (user.registrationStatus === 'pending' || user.registrationStatus === 'rejected') {
        throw new https_1.HttpsError('permission-denied', 'Staff account registration is not approved.');
    }
    const role = normalizeRole(user.role);
    if (allowedRoles && !allowedRoles.includes(role)) {
        throw new https_1.HttpsError('permission-denied', `Action requires role: ${allowedRoles.join(' / ')}.`);
    }
    return {
        uid,
        businessId: types_1.DEFAULT_BUSINESS_ID,
        role,
        name: String(user.name || requestAuth.token?.name || 'Staff Member'),
        email: String(user.email || requestAuth.token?.email || ''),
        isActive: true,
    };
}
//# sourceMappingURL=auth.js.map