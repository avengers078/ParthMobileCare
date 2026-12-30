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
exports.whatsappWebhook = exports.reconcileLeadAutomationScheduler = exports.processWorkflowStepTask = exports.dispatchScheduledMessageTask = exports.getLeadAnalytics = exports.updateAutomationSettings = exports.syncWhatsAppTemplates = exports.pauseCampaign = exports.scheduleCampaign = exports.createCampaign = exports.retryEligibleMessage = exports.simulateWhatsAppReply = exports.cancelPendingMessages = exports.scheduleWhatsAppMessage = exports.setLeadAutomationPaused = exports.enrollLeadInWorkflowCallable = exports.pauseWorkflow = exports.activateWorkflow = exports.updateWorkflow = exports.createWorkflow = exports.importLeads = exports.deleteLead = exports.updateLead = exports.createLead = exports.initLeadAutomation = void 0;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const tasks_1 = require("firebase-functions/v2/tasks");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const auth_1 = require("./auth");
const engine_1 = require("./engine");
const types_1 = require("./types");
const utils_1 = require("./utils");
const whatsappProvider_1 = require("./whatsappProvider");
// Secret Manager bindings (`defineSecret`) are intentionally omitted while running
// in Mock Mode so functions deploy without enabling Secret Manager API.
// When switching to Official Meta Cloud API, re-add `defineSecret(...)` bindings
// and attach `secrets: [...]` to Meta-facing functions (see docs/LEAD_AUTOMATION_GUIDE.md).
function getDb() {
    if (!admin.apps.length)
        admin.initializeApp();
    return admin.firestore();
}
function getSafeMetaConfigFromSecrets() {
    return {
        accessToken: process.env.WHATSAPP_ACCESS_TOKEN || undefined,
        phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || undefined,
        wabaId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || undefined,
        graphVersion: process.env.WHATSAPP_GRAPH_VERSION || 'v21.0',
    };
}
/**
 * 1. Initialize default Mock Mode settings, draft templates, and example workflow.
 */
exports.initLeadAutomation = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 5 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId);
    const result = await (0, engine_1.seedDefaultAutomationData)(db, actor.businessId, actor.uid);
    const settings = await (0, engine_1.getOrCreateSettings)(db, actor.businessId);
    return { success: true, businessId: actor.businessId, role: actor.role, ...result, settings };
});
/**
 * 2. Create CRM Lead (with E.164 normalization, duplicate phone prevention & auto-enrollment)
 */
exports.createLead = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 10 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId);
    const lead = await (0, engine_1.createCrmLead)(db, {
        businessId: actor.businessId,
        actorUid: actor.uid,
        actorName: actor.name,
        input: request.data?.lead || request.data,
        triggerType: 'lead_manually_added',
    });
    return { success: true, lead };
});
/**
 * 3. Update CRM Lead (handles consent withdrawal, status triggers, conversion stop, tag triggers)
 */
exports.updateLead = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 10 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId);
    const { leadId, patch } = request.data || {};
    if (!leadId || !patch || typeof patch !== 'object') {
        throw new https_1.HttpsError('invalid-argument', 'leadId and patch object are required.');
    }
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const leadRef = refs.leads.doc(leadId);
    const snap = await leadRef.get();
    if (!snap.exists)
        throw new https_1.HttpsError('not-found', 'Lead not found.');
    const existing = snap.data();
    if (!(0, auth_1.isManagerOrAbove)(actor.role) && existing.assignedTo !== actor.uid && existing.createdBy !== actor.uid) {
        throw new https_1.HttpsError('permission-denied', 'You are not authorized to update this lead.');
    }
    const settings = await (0, engine_1.getOrCreateSettings)(db, actor.businessId);
    const now = new Date().toISOString();
    const updates = { updatedAt: now };
    const allowedFields = [
        'name',
        'alternatePhone',
        'interestedBrand',
        'interestedModel',
        'budget',
        'requirements',
        'remarks',
        'notes',
        'source',
        'priority',
        'tags',
        'assignedTo',
        'assignedToName',
        'followUpDate',
        'followUpTime',
        'consentSource',
        'hasUnreadReply',
        'unreadReplyCount',
    ];
    for (const key of allowedFields) {
        if (patch[key] !== undefined)
            updates[key] = patch[key];
    }
    if (patch.phone && typeof patch.phone === 'string') {
        const normalized = (0, utils_1.normalizeToE164)(patch.phone, settings.defaultCountryCode);
        const oldKey = (0, utils_1.buildPhoneIndexKey)(existing.normalizedPhone || (0, utils_1.normalizeToE164)(existing.phone, settings.defaultCountryCode));
        const newKey = (0, utils_1.buildPhoneIndexKey)(normalized);
        if (newKey !== oldKey) {
            const dupSnap = await refs.phoneIndex.doc(newKey).get();
            if (dupSnap.exists && dupSnap.data()?.leadId !== leadId) {
                throw new https_1.HttpsError('already-exists', `Phone number ${normalized} is already assigned to another lead.`);
            }
            await refs.phoneIndex.doc(newKey).set({ phone: normalized, leadId, businessId: actor.businessId, createdAt: now });
            await refs.phoneIndex.doc(oldKey).delete().catch(() => { });
        }
        updates.normalizedPhone = normalized;
        updates.phone = (0, utils_1.toLegacyLocalPhone)(normalized);
        updates.whatsappNumber = patch.whatsappNumber
            ? (0, utils_1.normalizeToE164)(patch.whatsappNumber, settings.defaultCountryCode)
            : normalized;
    }
    else if (patch.whatsappNumber && typeof patch.whatsappNumber === 'string') {
        updates.whatsappNumber = (0, utils_1.normalizeToE164)(patch.whatsappNumber, settings.defaultCountryCode);
    }
    let statusChanged = false;
    let newCrmStatus = existing.crmStatus;
    if (patch.crmStatus || patch.status) {
        const resolved = (0, engine_1.resolveStatuses)(patch.crmStatus || patch.status);
        updates.crmStatus = resolved.crmStatus;
        updates.status = resolved.legacyStatus;
        statusChanged = resolved.crmStatus !== existing.crmStatus;
        newCrmStatus = resolved.crmStatus;
    }
    if (typeof patch.whatsappOptIn === 'boolean' && patch.whatsappOptIn !== existing.whatsappOptIn) {
        updates.whatsappOptIn = patch.whatsappOptIn;
        if (patch.whatsappOptIn) {
            updates.consentAt = now;
            updates.consentSource = patch.consentSource || 'manual_verified';
        }
        else {
            updates.consentWithdrawnAt = now;
            updates.crmStatus = 'unsubscribed';
            updates.status = types_1.CRM_TO_LEGACY_STATUS.unsubscribed;
            updates.automationPaused = true;
            await (0, engine_1.cancelPendingMessagesForLead)(db, {
                businessId: actor.businessId,
                leadId,
                promotionalOnly: true,
                reason: 'Consent withdrawn manually',
            });
        }
    }
    if (statusChanged && newCrmStatus === 'converted' && settings.stopOnConversion) {
        updates.automationPaused = true;
        await (0, engine_1.cancelPendingMessagesForLead)(db, {
            businessId: actor.businessId,
            leadId,
            promotionalOnly: true,
            reason: 'Lead converted',
        });
    }
    await leadRef.update(updates);
    if (statusChanged) {
        await (0, engine_1.logLeadActivity)(db, actor.businessId, {
            leadId,
            type: 'status_changed',
            title: 'Status Updated',
            description: `Status changed from "${existing.crmStatus || existing.status}" to "${newCrmStatus}".`,
            actorId: actor.uid,
            actorName: actor.name,
        });
        const mergedLead = { ...existing, ...updates };
        if (settings.automationEnabled && mergedLead.crmStatus !== 'unsubscribed') {
            const triggers = ['lead_status_changed'];
            if (newCrmStatus === 'interested')
                triggers.push('lead_marked_interested');
            if (newCrmStatus === 'hot_lead')
                triggers.push('lead_marked_hot');
            await (0, engine_1.autoEnrollMatchingWorkflows)(db, actor.businessId, mergedLead, triggers, actor.uid, {
                targetStatus: newCrmStatus,
            });
        }
    }
    const updatedSnap = await leadRef.get();
    return { success: true, lead: updatedSnap.data() };
});
/**
 * 4. Delete CRM Lead (and cancel any pending messages + clean phoneIndex lock)
 */
exports.deleteLead = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 10 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, [
        'owner',
        'admin',
        'manager',
    ]);
    const leadId = String(request.data?.leadId || '').trim();
    if (!leadId)
        throw new https_1.HttpsError('invalid-argument', 'leadId is required.');
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const leadRef = refs.leads.doc(leadId);
    const snap = await leadRef.get();
    if (!snap.exists)
        throw new https_1.HttpsError('not-found', 'Lead not found.');
    const lead = snap.data();
    await (0, engine_1.cancelPendingMessagesForLead)(db, {
        businessId: actor.businessId,
        leadId,
        reason: 'Lead deleted',
    });
    if (lead.normalizedPhone) {
        await refs.phoneIndex.doc((0, utils_1.buildPhoneIndexKey)(lead.normalizedPhone)).delete().catch(() => { });
    }
    await leadRef.delete();
    return { success: true, leadId };
});
/**
 * 5. Import Leads from parsed CSV rows (with deduplication & E.164 normalization)
 */
exports.importLeads = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 5, timeoutSeconds: 120 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, [
        'owner',
        'admin',
        'manager',
    ]);
    const rows = Array.isArray(request.data?.rows) ? request.data.rows.slice(0, 250) : [];
    if (rows.length === 0) {
        throw new https_1.HttpsError('invalid-argument', 'No lead rows provided for import.');
    }
    let imported = 0;
    let duplicates = 0;
    const errors = [];
    for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        try {
            await (0, engine_1.createCrmLead)(db, {
                businessId: actor.businessId,
                actorUid: actor.uid,
                actorName: actor.name,
                input: {
                    name: r.name || r.customerName || '',
                    phone: r.phone || r.mobile || r.whatsappNumber || '',
                    whatsappNumber: r.whatsappNumber || r.phone || r.mobile || '',
                    interestedBrand: r.interestedBrand || r.brand || 'Other',
                    interestedModel: r.interestedModel || r.model || 'Smartphone',
                    budget: Number(r.budget || 0),
                    requirements: r.requirements || '',
                    notes: r.notes || r.remarks || '',
                    source: r.source || 'manual_entry',
                    priority: r.priority || 'medium',
                    status: r.status || 'new',
                    tags: Array.isArray(r.tags)
                        ? r.tags
                        : typeof r.tags === 'string'
                            ? r.tags.split(',').map((s) => s.trim()).filter(Boolean)
                            : [],
                    whatsappOptIn: r.whatsappOptIn === true || String(r.whatsappOptIn).toLowerCase() === 'true' || String(r.whatsappOptIn).toLowerCase() === 'yes',
                    consentSource: r.consentSource || 'in_store_form',
                },
                triggerType: 'new_lead_created',
            });
            imported++;
        }
        catch (err) {
            if (err?.code === 'already-exists') {
                duplicates++;
            }
            else {
                errors.push({ row: i + 1, reason: String(err?.message || 'Invalid row') });
            }
        }
    }
    return { success: true, imported, duplicates, errors };
});
/**
 * 6. Create Workflow
 */
exports.createWorkflow = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 5 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const wf = request.data?.workflow;
    if (!wf?.name || !wf?.trigger || !Array.isArray(wf.steps)) {
        throw new https_1.HttpsError('invalid-argument', 'Workflow name, trigger, and steps are required.');
    }
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const id = `wf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    const doc = {
        id,
        businessId: actor.businessId,
        name: String(wf.name).trim().slice(0, 120),
        description: String(wf.description || '').trim().slice(0, 500),
        trigger: wf.trigger,
        steps: wf.steps,
        version: 1,
        isActive: false,
        enrollmentCount: 0,
        createdAt: now,
        updatedAt: now,
        createdBy: actor.uid,
    };
    await refs.workflows.doc(id).set(doc);
    return { success: true, workflow: doc };
});
/**
 * 7. Update Workflow (increments version cleanly)
 */
exports.updateWorkflow = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 5 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const { workflowId, patch } = request.data || {};
    if (!workflowId || !patch)
        throw new https_1.HttpsError('invalid-argument', 'workflowId and patch are required.');
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const ref = refs.workflows.doc(workflowId);
    const snap = await ref.get();
    if (!snap.exists)
        throw new https_1.HttpsError('not-found', 'Workflow not found.');
    const prev = snap.data();
    const now = new Date().toISOString();
    await ref.update({
        ...(patch.name !== undefined ? { name: String(patch.name).trim().slice(0, 120) } : {}),
        ...(patch.description !== undefined ? { description: String(patch.description).trim().slice(0, 500) } : {}),
        ...(patch.trigger ? { trigger: patch.trigger } : {}),
        ...(Array.isArray(patch.steps) ? { steps: patch.steps } : {}),
        version: (prev.version || 1) + 1,
        updatedAt: now,
    });
    const updated = await ref.get();
    return { success: true, workflow: updated.data() };
});
/**
 * 8. Activate / Pause Workflow
 */
exports.activateWorkflow = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 5 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const workflowId = String(request.data?.workflowId || '').trim();
    if (!workflowId)
        throw new https_1.HttpsError('invalid-argument', 'workflowId is required.');
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    await refs.workflows.doc(workflowId).update({ isActive: true, updatedAt: new Date().toISOString() });
    return { success: true, workflowId, isActive: true };
});
exports.pauseWorkflow = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 5 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const workflowId = String(request.data?.workflowId || '').trim();
    if (!workflowId)
        throw new https_1.HttpsError('invalid-argument', 'workflowId is required.');
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const now = new Date().toISOString();
    await refs.workflows.doc(workflowId).update({ isActive: false, updatedAt: now });
    const cancelled = await (0, engine_1.cancelPendingMessagesForLead)(db, {
        businessId: actor.businessId,
        workflowId,
        reason: 'Workflow paused by admin',
    });
    return { success: true, workflowId, isActive: false, cancelledMessages: cancelled };
});
/**
 * 9. Enroll Lead in Workflow
 */
exports.enrollLeadInWorkflowCallable = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 10 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId);
    const { leadId, workflowId } = request.data || {};
    if (!leadId || !workflowId)
        throw new https_1.HttpsError('invalid-argument', 'leadId and workflowId are required.');
    const enrollment = await (0, engine_1.enrollLeadInWorkflow)(db, {
        businessId: actor.businessId,
        leadId,
        workflowId,
        actorUid: actor.uid,
        actorName: actor.name,
    });
    return { success: true, enrollment };
});
/**
 * 10. Pause / Resume Lead Enrollment
 */
exports.setLeadAutomationPaused = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 10 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId);
    const { leadId, paused } = request.data || {};
    if (!leadId)
        throw new https_1.HttpsError('invalid-argument', 'leadId is required.');
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const now = new Date().toISOString();
    const leadSnap = await refs.leads.doc(leadId).get();
    if (!leadSnap.exists)
        throw new https_1.HttpsError('not-found', 'Lead not found.');
    const lead = leadSnap.data();
    if (paused) {
        await (0, engine_1.cancelPendingMessagesForLead)(db, {
            businessId: actor.businessId,
            leadId,
            promotionalOnly: false,
            reason: 'Automation paused by user',
        });
        const activeEnrs = await refs.enrollments.where('leadId', '==', leadId).where('status', '==', 'active').get();
        const batch = db.batch();
        activeEnrs.forEach(d => batch.update(d.ref, { status: 'paused', pauseReason: 'manual_pause', updatedAt: now }));
        batch.update(refs.leads.doc(leadId), { automationPaused: true, updatedAt: now });
        await batch.commit();
        await (0, engine_1.logLeadActivity)(db, actor.businessId, {
            leadId,
            type: 'workflow_paused',
            title: 'Automation Paused',
            description: `Paused by ${actor.name}.`,
            actorId: actor.uid,
            actorName: actor.name,
        });
    }
    else {
        if (!lead.whatsappOptIn || lead.crmStatus === 'unsubscribed') {
            throw new https_1.HttpsError('failed-precondition', 'Cannot resume automation for an unsubscribed or non-opted-in lead.');
        }
        const pausedEnrs = await refs.enrollments.where('leadId', '==', leadId).where('status', '==', 'paused').get();
        const batch = db.batch();
        const resumeIds = [];
        pausedEnrs.forEach(d => {
            batch.update(d.ref, { status: 'active', pauseReason: admin.firestore.FieldValue.delete(), updatedAt: now });
            resumeIds.push(d.id);
        });
        batch.update(refs.leads.doc(leadId), { automationPaused: false, updatedAt: now });
        await batch.commit();
        for (const id of resumeIds) {
            await (0, engine_1.processWorkflowStep)(db, { businessId: actor.businessId, enrollmentId: id });
        }
        await (0, engine_1.logLeadActivity)(db, actor.businessId, {
            leadId,
            type: 'workflow_resumed',
            title: 'Automation Resumed',
            description: `Resumed by ${actor.name}.`,
            actorId: actor.uid,
            actorName: actor.name,
        });
    }
    return { success: true, leadId, paused: Boolean(paused) };
});
/**
 * 11. Schedule or send a WhatsApp message via backend
 */
exports.scheduleWhatsAppMessage = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 10 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId);
    const { leadId, templateId, scheduledAtIso, dispatchImmediately, simulateFailureMode } = request.data || {};
    if (!leadId || !templateId)
        throw new https_1.HttpsError('invalid-argument', 'leadId and templateId are required.');
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const leadSnap = await refs.leads.doc(leadId).get();
    if (!leadSnap.exists)
        throw new https_1.HttpsError('not-found', 'Lead not found.');
    const lead = leadSnap.data();
    const scheduledAtMs = scheduledAtIso ? Math.max(Date.now(), Date.parse(scheduledAtIso)) : Date.now();
    const msg = await (0, engine_1.scheduleWhatsAppMessageRecord)(db, {
        businessId: actor.businessId,
        lead,
        templateId,
        scheduledAtMs,
        customScope: `manual_${Date.now()}`,
        actorUid: actor.uid,
        respectQuietHours: !dispatchImmediately,
    });
    if (dispatchImmediately) {
        const dispatchRes = await (0, engine_1.dispatchScheduledMessageById)(db, {
            businessId: actor.businessId,
            messageId: msg.id,
            simulateFailureMode,
        });
        return { success: true, message: msg, dispatchResult: dispatchRes };
    }
    return { success: true, message: msg };
});
exports.cancelPendingMessages = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 10 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId);
    const { leadId, campaignId, messageId, reason } = request.data || {};
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    if (messageId) {
        const ref = refs.scheduledMessages.doc(messageId);
        const snap = await ref.get();
        if (!snap.exists)
            throw new https_1.HttpsError('not-found', 'Scheduled message not found.');
        if (snap.data()?.status !== 'pending') {
            return { success: true, cancelled: 0 };
        }
        await ref.update({
            status: 'cancelled',
            cancelledAt: new Date().toISOString(),
            failureReason: reason || 'Cancelled manually',
            updatedAt: new Date().toISOString(),
        });
        return { success: true, cancelled: 1 };
    }
    const cancelled = await (0, engine_1.cancelPendingMessagesForLead)(db, {
        businessId: actor.businessId,
        leadId,
        campaignId,
        reason: reason || 'Cancelled manually',
    });
    return { success: true, cancelled };
});
/**
 * 12. Simulate Incoming WhatsApp Reply (Mock Mode testing!)
 */
exports.simulateWhatsAppReply = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 10 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId);
    const { leadId, text } = request.data || {};
    if (!leadId || !text || !String(text).trim()) {
        throw new https_1.HttpsError('invalid-argument', 'leadId and reply text are required.');
    }
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const leadSnap = await refs.leads.doc(leadId).get();
    if (!leadSnap.exists)
        throw new https_1.HttpsError('not-found', 'Lead not found.');
    const lead = leadSnap.data();
    const result = await (0, engine_1.handleIncomingWhatsAppMessage)(db, {
        businessId: actor.businessId,
        fromPhone: lead.whatsappNumber || lead.normalizedPhone || lead.phone,
        text: String(text).trim(),
        providerMessageId: `mock_in_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        provider: 'mock',
        isSimulated: true,
    });
    return { success: true, ...result };
});
/**
 * 13. Retry Eligible Failed Message (never retries permanent failures)
 */
exports.retryEligibleMessage = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 10 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId);
    const messageId = String(request.data?.messageId || '').trim();
    if (!messageId)
        throw new https_1.HttpsError('invalid-argument', 'messageId is required.');
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const msgSnap = await refs.scheduledMessages.doc(messageId).get();
    if (!msgSnap.exists)
        throw new https_1.HttpsError('not-found', 'Scheduled message not found.');
    const msg = msgSnap.data();
    if (msg.isPermanentFailure) {
        throw new https_1.HttpsError('failed-precondition', 'Permanent failures cannot be retried automatically.');
    }
    await refs.scheduledMessages.doc(messageId).update({
        status: 'pending',
        nextRetryAtMs: admin.firestore.FieldValue.delete(),
        updatedAt: new Date().toISOString(),
    });
    const res = await (0, engine_1.dispatchScheduledMessageById)(db, { businessId: actor.businessId, messageId });
    return { success: true, ...res };
});
/**
 * 14. Campaigns CRUD & Controls
 */
exports.createCampaign = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 5 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, [
        'owner',
        'admin',
        'manager',
    ]);
    const c = request.data?.campaign;
    if (!c?.name || !c?.templateId || !c?.audienceFilter) {
        throw new https_1.HttpsError('invalid-argument', 'Campaign name, templateId, and audienceFilter are required.');
    }
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const tplSnap = await refs.templates.doc(c.templateId).get();
    if (!tplSnap.exists)
        throw new https_1.HttpsError('not-found', 'Selected template not found.');
    const id = `camp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    const doc = {
        id,
        businessId: actor.businessId,
        name: String(c.name).trim().slice(0, 120),
        description: String(c.description || '').trim().slice(0, 500),
        type: c.type || 'new_stock_arrival',
        templateId: c.templateId,
        templateName: String(tplSnap.data()?.name || ''),
        audienceFilter: c.audienceFilter,
        scheduledAt: c.scheduledAt || now,
        dispatchRatePerMinute: Math.max(1, Math.min(60, Number(c.dispatchRatePerMinute || 10))),
        estimatedRecipients: Number(c.estimatedRecipients || 0),
        totalQueued: 0,
        sentCount: 0,
        deliveredCount: 0,
        readCount: 0,
        repliedCount: 0,
        failedCount: 0,
        cancelledCount: 0,
        status: 'draft',
        createdAt: now,
        updatedAt: now,
        createdBy: actor.uid,
    };
    await refs.campaigns.doc(id).set(doc);
    let queuedCount = 0;
    if (request.data?.scheduleNow) {
        const sched = await (0, engine_1.scheduleCampaignMessages)(db, {
            businessId: actor.businessId,
            campaignId: id,
            actorUid: actor.uid,
        });
        queuedCount = sched.queuedCount;
    }
    const fresh = await refs.campaigns.doc(id).get();
    return { success: true, campaign: fresh.data(), queuedCount };
});
exports.scheduleCampaign = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 5 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, [
        'owner',
        'admin',
        'manager',
    ]);
    const campaignId = String(request.data?.campaignId || '').trim();
    if (!campaignId)
        throw new https_1.HttpsError('invalid-argument', 'campaignId is required.');
    const res = await (0, engine_1.scheduleCampaignMessages)(db, {
        businessId: actor.businessId,
        campaignId,
        actorUid: actor.uid,
    });
    return { success: true, ...res };
});
exports.pauseCampaign = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 5 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, [
        'owner',
        'admin',
        'manager',
    ]);
    const { campaignId, cancelAll } = request.data || {};
    if (!campaignId)
        throw new https_1.HttpsError('invalid-argument', 'campaignId is required.');
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const now = new Date().toISOString();
    const cancelled = await (0, engine_1.cancelPendingMessagesForLead)(db, {
        businessId: actor.businessId,
        campaignId,
        reason: cancelAll ? 'Campaign cancelled' : 'Campaign paused',
    });
    await refs.campaigns.doc(campaignId).update({
        status: cancelAll ? 'cancelled' : 'paused',
        ...(cancelAll ? { cancelledAt: now } : { pausedAt: now }),
        cancelledCount: admin.firestore.FieldValue.increment(cancelled),
        updatedAt: now,
    });
    return { success: true, cancelled };
});
/**
 * 15. Templates Sync from Official Meta Cloud API
 */
exports.syncWhatsAppTemplates = (0, https_1.onCall)({
    region: 'us-central1',
    cors: true,
    maxInstances: 3,
}, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const provider = (0, whatsappProvider_1.createWhatsAppProvider)('meta', { metaConfig: getSafeMetaConfigFromSecrets() });
    const remoteTemplates = await (provider.syncTemplates?.() || Promise.resolve([]));
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    const now = new Date().toISOString();
    for (const remote of remoteTemplates) {
        const docId = `meta_${remote.metaTemplateId || remote.metaTemplateName}`.replace(/[^a-zA-Z0-9_-]/g, '_');
        const tpl = {
            id: docId,
            businessId: actor.businessId,
            name: remote.metaTemplateName,
            metaTemplateName: remote.metaTemplateName,
            metaTemplateId: remote.metaTemplateId,
            category: remote.category,
            language: remote.language,
            header: remote.header,
            body: remote.body,
            footer: remote.footer,
            variables: (0, utils_1.extractTemplateVariables)(remote.body),
            variableFieldMap: {},
            approvalStatus: remote.approvalStatus,
            isMockDraft: false,
            syncedFromMetaAt: now,
            createdAt: now,
            updatedAt: now,
            createdBy: actor.uid,
        };
        await refs.templates.doc(docId).set(tpl, { merge: true });
    }
    await refs.settings.doc('default').set({ lastTemplateSyncAt: now, updatedAt: now }, { merge: true });
    return { success: true, syncedCount: remoteTemplates.length };
});
/**
 * 16. Update Automation Settings & Verify Provider Status
 */
exports.updateAutomationSettings = (0, https_1.onCall)({
    region: 'us-central1',
    cors: true,
    maxInstances: 5,
}, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const patch = request.data?.patch || {};
    // Never persist credentials in Firestore
    const sanitizedPatch = { updatedAt: new Date().toISOString(), updatedBy: actor.uid };
    const safeKeys = [
        'automationEnabled',
        'provider',
        'businessDisplayName',
        'defaultCountryCode',
        'timeZone',
        'businessHoursStart',
        'businessHoursEnd',
        'quietHoursEnabled',
        'quietHoursStart',
        'quietHoursEnd',
        'defaultFollowUpDelayMinutes',
        'stopOnReply',
        'stopOnConversion',
        'maxPromotionalPerLeadPerDay',
        'maxPromotionalPerLeadPerWeek',
        'defaultWorkflowId',
        'notifyAssignedEmployeeOnReply',
        'notifyOnMessageFailure',
        'optOutKeywords',
        'mockSimulateFailureRate',
        'mockAutoDeliverDelaySeconds',
    ];
    for (const k of safeKeys) {
        if (patch[k] !== undefined)
            sanitizedPatch[k] = patch[k];
    }
    const providerType = (sanitizedPatch.provider || 'mock');
    const provider = (0, whatsappProvider_1.createWhatsAppProvider)(providerType, {
        metaConfig: getSafeMetaConfigFromSecrets(),
    });
    const statusCheck = await provider.checkStatus();
    sanitizedPatch.integrationStatus = statusCheck.status;
    sanitizedPatch.webhookStatus = providerType === 'mock' ? 'mock_mode' : statusCheck.status;
    sanitizedPatch.lastIntegrationError =
        statusCheck.status === 'error' || statusCheck.status === 'not_configured' || statusCheck.status === 'restricted'
            ? statusCheck.detail
            : admin.firestore.FieldValue.delete();
    const refs = (0, auth_1.getBusinessRefs)(db, actor.businessId);
    await refs.settings.doc('default').set(sanitizedPatch, { merge: true });
    const fresh = await (0, engine_1.getOrCreateSettings)(db, actor.businessId);
    return { success: true, settings: fresh, statusDetail: statusCheck.detail };
});
/**
 * 17. Lead Analytics Callable
 */
exports.getLeadAnalytics = (0, https_1.onCall)({ region: 'us-central1', cors: true, maxInstances: 10 }, async (request) => {
    const db = getDb();
    const actor = await (0, auth_1.requireBusinessMember)(db, request.auth, request.data?.businessId);
    const days = Math.max(1, Math.min(365, Number(request.data?.days || 30)));
    const analytics = await (0, engine_1.computeLeadAnalytics)(db, actor.businessId, days);
    return { success: true, analytics };
});
/**
 * 18. Cloud Tasks Worker: Dispatch Scheduled WhatsApp Message
 */
exports.dispatchScheduledMessageTask = (0, tasks_1.onTaskDispatched)({
    region: 'us-central1',
    retryConfig: { maxAttempts: 3, minBackoffSeconds: 60 },
    rateLimits: { maxConcurrentDispatches: 5, maxDispatchesPerSecond: 5 },
}, async (req) => {
    const db = getDb();
    const data = (req.data || {});
    if (!data.businessId || !data.messageId)
        return;
    await (0, engine_1.dispatchScheduledMessageById)(db, {
        businessId: data.businessId,
        messageId: data.messageId,
        metaConfig: getSafeMetaConfigFromSecrets(),
    });
});
/**
 * 19. Cloud Tasks Worker: Resume Delayed Workflow Step
 */
exports.processWorkflowStepTask = (0, tasks_1.onTaskDispatched)({
    region: 'us-central1',
    retryConfig: { maxAttempts: 3, minBackoffSeconds: 30 },
    rateLimits: { maxConcurrentDispatches: 5, maxDispatchesPerSecond: 5 },
}, async (req) => {
    const db = getDb();
    const data = (req.data || {});
    if (!data.businessId || !data.enrollmentId)
        return;
    await (0, engine_1.processWorkflowStep)(db, {
        businessId: data.businessId,
        enrollmentId: data.enrollmentId,
        targetStepIndex: data.targetStepIndex,
    });
});
/**
 * 20. Cloud Scheduler Reconciliation:
 * Handles delays > 29 days, stuck leases, and overdue tasks even without Cloud Tasks.
 */
exports.reconcileLeadAutomationScheduler = (0, scheduler_1.onSchedule)({
    schedule: 'every 5 minutes',
    timeZone: 'Asia/Kolkata',
    region: 'us-central1',
    maxInstances: 1,
}, async () => {
    const db = getDb();
    await (0, engine_1.reconcileDueAutomationTasks)(db, types_1.DEFAULT_BUSINESS_ID);
});
/**
 * 21. Official Meta WhatsApp Cloud API Webhook (GET verification + POST signed events)
 */
exports.whatsappWebhook = (0, https_1.onRequest)({
    region: 'us-central1',
    maxInstances: 10,
}, async (req, res) => {
    const db = getDb();
    const businessId = String(req.query.businessId || types_1.DEFAULT_BUSINESS_ID);
    // GET: Meta Webhook Challenge Verification
    if (req.method === 'GET') {
        const mode = String(req.query['hub.mode'] || '');
        const token = String(req.query['hub.verify_token'] || '');
        const challenge = String(req.query['hub.challenge'] || '');
        const expectedToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
        if (mode === 'subscribe' && expectedToken && token === expectedToken) {
            await (0, auth_1.getBusinessRefs)(db, businessId).settings.doc('default').set({ webhookStatus: 'connected', lastWebhookVerifiedAt: new Date().toISOString() }, { merge: true });
            res.status(200).send(challenge);
            return;
        }
        res.status(403).send('Forbidden');
        return;
    }
    // POST: Incoming messages & delivery/read status updates
    if (req.method === 'POST') {
        const appSecret = process.env.WHATSAPP_APP_SECRET || '';
        const signature = String(req.header('x-hub-signature-256') || '');
        const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
        if (!(0, utils_1.verifyMetaWebhookSignature)(rawBody, signature, appSecret)) {
            res.status(401).send('Invalid signature');
            return;
        }
        const body = req.body || {};
        const entries = Array.isArray(body.entry) ? body.entry : [];
        for (const entry of entries) {
            const changes = Array.isArray(entry?.changes) ? entry.changes : [];
            for (const change of changes) {
                const val = change?.value || {};
                // Incoming customer messages
                const messages = Array.isArray(val.messages) ? val.messages : [];
                for (const msg of messages) {
                    const from = String(msg?.from || '');
                    const text = String(msg?.text?.body || msg?.button?.text || msg?.interactive?.button_reply?.title || '');
                    const id = String(msg?.id || '');
                    if (from && id) {
                        await (0, engine_1.handleIncomingWhatsAppMessage)(db, {
                            businessId,
                            fromPhone: from,
                            text,
                            providerMessageId: id,
                            provider: 'meta',
                            isSimulated: false,
                        });
                    }
                }
                // Delivery / Read / Failed status updates
                const statuses = Array.isArray(val.statuses) ? val.statuses : [];
                for (const st of statuses) {
                    const wamid = String(st?.id || '');
                    const statusName = String(st?.status || '').toLowerCase();
                    if (wamid && ['sent', 'delivered', 'read', 'failed'].includes(statusName)) {
                        const err = st?.errors?.[0];
                        await (0, engine_1.applyMessageDeliveryStatusUpdate)(db, {
                            businessId,
                            providerMessageId: wamid,
                            status: statusName,
                            errorCode: err?.code ? String(err.code) : undefined,
                            errorMessage: err?.title || err?.message || undefined,
                        });
                    }
                }
            }
        }
        res.status(200).send('EVENT_RECEIVED');
        return;
    }
    res.status(405).send('Method Not Allowed');
});
//# sourceMappingURL=index.js.map