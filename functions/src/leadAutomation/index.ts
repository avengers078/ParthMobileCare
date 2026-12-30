import * as admin from 'firebase-admin';
import { onCall, onRequest, HttpsError, CallableRequest } from 'firebase-functions/v2/https';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import {
  getBusinessRefs,
  isManagerOrAbove,
  requireBusinessMember,
} from './auth';
import {
  applyMessageDeliveryStatusUpdate,
  autoEnrollMatchingWorkflows,
  cancelPendingMessagesForLead,
  computeLeadAnalytics,
  createCrmLead,
  dispatchScheduledMessageById,
  enrollLeadInWorkflow,
  getOrCreateSettings,
  handleIncomingWhatsAppMessage,
  logLeadActivity,
  processWorkflowStep,
  reconcileDueAutomationTasks,
  resolveStatuses,
  scheduleCampaignMessages,
  scheduleWhatsAppMessageRecord,
  seedDefaultAutomationData,
} from './engine';
import {
  AutomationSettings,
  AutomationWorkflow,
  Campaign,
  CRM_TO_LEGACY_STATUS,
  CrmLeadDocument,
  DEFAULT_BUSINESS_ID,
  WhatsAppTemplate,
} from './types';
import {
  buildPhoneIndexKey,
  extractTemplateVariables,
  normalizeToE164,
  toLegacyLocalPhone,
  verifyMetaWebhookSignature,
} from './utils';
import { createWhatsAppProvider } from './whatsappProvider';

// Secret Manager bindings (`defineSecret`) are intentionally omitted while running
// in Mock Mode so functions deploy without enabling Secret Manager API.
// When switching to Official Meta Cloud API, re-add `defineSecret(...)` bindings
// and attach `secrets: [...]` to Meta-facing functions (see docs/LEAD_AUTOMATION_GUIDE.md).
function getDb(): admin.firestore.Firestore {
  if (!admin.apps.length) admin.initializeApp();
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
export const initLeadAutomation = onCall(
  { region: 'us-central1', cors: true, maxInstances: 5 },
  async (request: CallableRequest<{ businessId?: string }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId);
    const result = await seedDefaultAutomationData(db, actor.businessId, actor.uid);
    const settings = await getOrCreateSettings(db, actor.businessId);
    return { success: true, businessId: actor.businessId, role: actor.role, ...result, settings };
  }
);

/**
 * 2. Create CRM Lead (with E.164 normalization, duplicate phone prevention & auto-enrollment)
 */
export const createLead = onCall(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (request: CallableRequest<any>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId);
    const lead = await createCrmLead(db, {
      businessId: actor.businessId,
      actorUid: actor.uid,
      actorName: actor.name,
      input: request.data?.lead || request.data,
      triggerType: 'lead_manually_added',
    });
    return { success: true, lead };
  }
);

/**
 * 3. Update CRM Lead (handles consent withdrawal, status triggers, conversion stop, tag triggers)
 */
export const updateLead = onCall(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (request: CallableRequest<{ businessId?: string; leadId: string; patch: Record<string, any> }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId);
    const { leadId, patch } = request.data || {};
    if (!leadId || !patch || typeof patch !== 'object') {
      throw new HttpsError('invalid-argument', 'leadId and patch object are required.');
    }

    const refs = getBusinessRefs(db, actor.businessId);
    const leadRef = refs.leads.doc(leadId);
    const snap = await leadRef.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Lead not found.');

    const existing = snap.data() as CrmLeadDocument;
    if (!isManagerOrAbove(actor.role) && existing.assignedTo !== actor.uid && existing.createdBy !== actor.uid) {
      throw new HttpsError('permission-denied', 'You are not authorized to update this lead.');
    }

    const settings = await getOrCreateSettings(db, actor.businessId);
    const now = new Date().toISOString();
    const updates: Record<string, any> = { updatedAt: now };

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
      if (patch[key] !== undefined) updates[key] = patch[key];
    }

    if (patch.phone && typeof patch.phone === 'string') {
      const normalized = normalizeToE164(patch.phone, settings.defaultCountryCode);
      const oldKey = buildPhoneIndexKey(existing.normalizedPhone || normalizeToE164(existing.phone, settings.defaultCountryCode));
      const newKey = buildPhoneIndexKey(normalized);
      if (newKey !== oldKey) {
        const dupSnap = await refs.phoneIndex.doc(newKey).get();
        if (dupSnap.exists && dupSnap.data()?.leadId !== leadId) {
          throw new HttpsError('already-exists', `Phone number ${normalized} is already assigned to another lead.`);
        }
        await refs.phoneIndex.doc(newKey).set({ phone: normalized, leadId, businessId: actor.businessId, createdAt: now });
        await refs.phoneIndex.doc(oldKey).delete().catch(() => {});
      }
      updates.normalizedPhone = normalized;
      updates.phone = toLegacyLocalPhone(normalized);
      updates.whatsappNumber = patch.whatsappNumber
        ? normalizeToE164(patch.whatsappNumber, settings.defaultCountryCode)
        : normalized;
    } else if (patch.whatsappNumber && typeof patch.whatsappNumber === 'string') {
      updates.whatsappNumber = normalizeToE164(patch.whatsappNumber, settings.defaultCountryCode);
    }

    let statusChanged = false;
    let newCrmStatus = existing.crmStatus;
    if (patch.crmStatus || patch.status) {
      const resolved = resolveStatuses(patch.crmStatus || patch.status);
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
      } else {
        updates.consentWithdrawnAt = now;
        updates.crmStatus = 'unsubscribed';
        updates.status = CRM_TO_LEGACY_STATUS.unsubscribed;
        updates.automationPaused = true;
        await cancelPendingMessagesForLead(db, {
          businessId: actor.businessId,
          leadId,
          promotionalOnly: true,
          reason: 'Consent withdrawn manually',
        });
      }
    }

    if (statusChanged && newCrmStatus === 'converted' && settings.stopOnConversion) {
      updates.automationPaused = true;
      await cancelPendingMessagesForLead(db, {
        businessId: actor.businessId,
        leadId,
        promotionalOnly: true,
        reason: 'Lead converted',
      });
    }

    await leadRef.update(updates);

    if (statusChanged) {
      await logLeadActivity(db, actor.businessId, {
        leadId,
        type: 'status_changed',
        title: 'Status Updated',
        description: `Status changed from "${existing.crmStatus || existing.status}" to "${newCrmStatus}".`,
        actorId: actor.uid,
        actorName: actor.name,
      });

      const mergedLead = { ...existing, ...updates } as CrmLeadDocument;
      if (settings.automationEnabled && mergedLead.crmStatus !== 'unsubscribed') {
        const triggers: any[] = ['lead_status_changed'];
        if (newCrmStatus === 'interested') triggers.push('lead_marked_interested');
        if (newCrmStatus === 'hot_lead') triggers.push('lead_marked_hot');
        await autoEnrollMatchingWorkflows(db, actor.businessId, mergedLead, triggers, actor.uid, {
          targetStatus: newCrmStatus,
        });
      }
    }

    const updatedSnap = await leadRef.get();
    return { success: true, lead: updatedSnap.data() };
  }
);

/**
 * 4. Delete CRM Lead (and cancel any pending messages + clean phoneIndex lock)
 */
export const deleteLead = onCall(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (request: CallableRequest<{ businessId?: string; leadId: string }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, [
      'owner',
      'admin',
      'manager',
    ]);
    const leadId = String(request.data?.leadId || '').trim();
    if (!leadId) throw new HttpsError('invalid-argument', 'leadId is required.');

    const refs = getBusinessRefs(db, actor.businessId);
    const leadRef = refs.leads.doc(leadId);
    const snap = await leadRef.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Lead not found.');
    const lead = snap.data() as CrmLeadDocument;

    await cancelPendingMessagesForLead(db, {
      businessId: actor.businessId,
      leadId,
      reason: 'Lead deleted',
    });

    if (lead.normalizedPhone) {
      await refs.phoneIndex.doc(buildPhoneIndexKey(lead.normalizedPhone)).delete().catch(() => {});
    }
    await leadRef.delete();
    return { success: true, leadId };
  }
);

/**
 * 5. Import Leads from parsed CSV rows (with deduplication & E.164 normalization)
 */
export const importLeads = onCall(
  { region: 'us-central1', cors: true, maxInstances: 5, timeoutSeconds: 120 },
  async (request: CallableRequest<{ businessId?: string; rows: Array<Record<string, any>> }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, [
      'owner',
      'admin',
      'manager',
    ]);
    const rows = Array.isArray(request.data?.rows) ? request.data.rows.slice(0, 250) : [];
    if (rows.length === 0) {
      throw new HttpsError('invalid-argument', 'No lead rows provided for import.');
    }

    let imported = 0;
    let duplicates = 0;
    const errors: Array<{ row: number; reason: string }> = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      try {
        await createCrmLead(db, {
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
              ? r.tags.split(',').map((s: string) => s.trim()).filter(Boolean)
              : [],
            whatsappOptIn: r.whatsappOptIn === true || String(r.whatsappOptIn).toLowerCase() === 'true' || String(r.whatsappOptIn).toLowerCase() === 'yes',
            consentSource: r.consentSource || 'in_store_form',
          },
          triggerType: 'new_lead_created',
        });
        imported++;
      } catch (err: any) {
        if (err?.code === 'already-exists') {
          duplicates++;
        } else {
          errors.push({ row: i + 1, reason: String(err?.message || 'Invalid row') });
        }
      }
    }

    return { success: true, imported, duplicates, errors };
  }
);

/**
 * 6. Create Workflow
 */
export const createWorkflow = onCall(
  { region: 'us-central1', cors: true, maxInstances: 5 },
  async (request: CallableRequest<{ businessId?: string; workflow: Partial<AutomationWorkflow> }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const wf = request.data?.workflow;
    if (!wf?.name || !wf?.trigger || !Array.isArray(wf.steps)) {
      throw new HttpsError('invalid-argument', 'Workflow name, trigger, and steps are required.');
    }

    const refs = getBusinessRefs(db, actor.businessId);
    const id = `wf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    const doc: AutomationWorkflow = {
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
  }
);

/**
 * 7. Update Workflow (increments version cleanly)
 */
export const updateWorkflow = onCall(
  { region: 'us-central1', cors: true, maxInstances: 5 },
  async (request: CallableRequest<{ businessId?: string; workflowId: string; patch: Partial<AutomationWorkflow> }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const { workflowId, patch } = request.data || {};
    if (!workflowId || !patch) throw new HttpsError('invalid-argument', 'workflowId and patch are required.');

    const refs = getBusinessRefs(db, actor.businessId);
    const ref = refs.workflows.doc(workflowId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Workflow not found.');

    const prev = snap.data() as AutomationWorkflow;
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
  }
);

/**
 * 8. Activate / Pause Workflow
 */
export const activateWorkflow = onCall(
  { region: 'us-central1', cors: true, maxInstances: 5 },
  async (request: CallableRequest<{ businessId?: string; workflowId: string }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const workflowId = String(request.data?.workflowId || '').trim();
    if (!workflowId) throw new HttpsError('invalid-argument', 'workflowId is required.');
    const refs = getBusinessRefs(db, actor.businessId);
    await refs.workflows.doc(workflowId).update({ isActive: true, updatedAt: new Date().toISOString() });
    return { success: true, workflowId, isActive: true };
  }
);

export const pauseWorkflow = onCall(
  { region: 'us-central1', cors: true, maxInstances: 5 },
  async (request: CallableRequest<{ businessId?: string; workflowId: string }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const workflowId = String(request.data?.workflowId || '').trim();
    if (!workflowId) throw new HttpsError('invalid-argument', 'workflowId is required.');
    const refs = getBusinessRefs(db, actor.businessId);
    const now = new Date().toISOString();
    await refs.workflows.doc(workflowId).update({ isActive: false, updatedAt: now });
    const cancelled = await cancelPendingMessagesForLead(db, {
      businessId: actor.businessId,
      workflowId,
      reason: 'Workflow paused by admin',
    });
    return { success: true, workflowId, isActive: false, cancelledMessages: cancelled };
  }
);

/**
 * 9. Enroll Lead in Workflow
 */
export const enrollLeadInWorkflowCallable = onCall(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (request: CallableRequest<{ businessId?: string; leadId: string; workflowId: string }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId);
    const { leadId, workflowId } = request.data || {};
    if (!leadId || !workflowId) throw new HttpsError('invalid-argument', 'leadId and workflowId are required.');
    const enrollment = await enrollLeadInWorkflow(db, {
      businessId: actor.businessId,
      leadId,
      workflowId,
      actorUid: actor.uid,
      actorName: actor.name,
    });
    return { success: true, enrollment };
  }
);

/**
 * 10. Pause / Resume Lead Enrollment
 */
export const setLeadAutomationPaused = onCall(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (request: CallableRequest<{ businessId?: string; leadId: string; paused: boolean }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId);
    const { leadId, paused } = request.data || {};
    if (!leadId) throw new HttpsError('invalid-argument', 'leadId is required.');

    const refs = getBusinessRefs(db, actor.businessId);
    const now = new Date().toISOString();
    const leadSnap = await refs.leads.doc(leadId).get();
    if (!leadSnap.exists) throw new HttpsError('not-found', 'Lead not found.');
    const lead = leadSnap.data() as CrmLeadDocument;

    if (paused) {
      await cancelPendingMessagesForLead(db, {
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
      await logLeadActivity(db, actor.businessId, {
        leadId,
        type: 'workflow_paused',
        title: 'Automation Paused',
        description: `Paused by ${actor.name}.`,
        actorId: actor.uid,
        actorName: actor.name,
      });
    } else {
      if (!lead.whatsappOptIn || lead.crmStatus === 'unsubscribed') {
        throw new HttpsError('failed-precondition', 'Cannot resume automation for an unsubscribed or non-opted-in lead.');
      }
      const pausedEnrs = await refs.enrollments.where('leadId', '==', leadId).where('status', '==', 'paused').get();
      const batch = db.batch();
      const resumeIds: string[] = [];
      pausedEnrs.forEach(d => {
        batch.update(d.ref, { status: 'active', pauseReason: admin.firestore.FieldValue.delete(), updatedAt: now });
        resumeIds.push(d.id);
      });
      batch.update(refs.leads.doc(leadId), { automationPaused: false, updatedAt: now });
      await batch.commit();
      for (const id of resumeIds) {
        await processWorkflowStep(db, { businessId: actor.businessId, enrollmentId: id });
      }
      await logLeadActivity(db, actor.businessId, {
        leadId,
        type: 'workflow_resumed',
        title: 'Automation Resumed',
        description: `Resumed by ${actor.name}.`,
        actorId: actor.uid,
        actorName: actor.name,
      });
    }
    return { success: true, leadId, paused: Boolean(paused) };
  }
);

/**
 * 11. Schedule or send a WhatsApp message via backend
 */
export const scheduleWhatsAppMessage = onCall(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (
    request: CallableRequest<{
      businessId?: string;
      leadId: string;
      templateId: string;
      scheduledAtIso?: string;
      dispatchImmediately?: boolean;
      simulateFailureMode?: 'none' | 'temporary' | 'permanent';
    }>
  ) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId);
    const { leadId, templateId, scheduledAtIso, dispatchImmediately, simulateFailureMode } = request.data || {};
    if (!leadId || !templateId) throw new HttpsError('invalid-argument', 'leadId and templateId are required.');

    const refs = getBusinessRefs(db, actor.businessId);
    const leadSnap = await refs.leads.doc(leadId).get();
    if (!leadSnap.exists) throw new HttpsError('not-found', 'Lead not found.');
    const lead = leadSnap.data() as CrmLeadDocument;

    const scheduledAtMs = scheduledAtIso ? Math.max(Date.now(), Date.parse(scheduledAtIso)) : Date.now();
    const msg = await scheduleWhatsAppMessageRecord(db, {
      businessId: actor.businessId,
      lead,
      templateId,
      scheduledAtMs,
      customScope: `manual_${Date.now()}`,
      actorUid: actor.uid,
      respectQuietHours: !dispatchImmediately,
    });

    if (dispatchImmediately) {
      const dispatchRes = await dispatchScheduledMessageById(db, {
        businessId: actor.businessId,
        messageId: msg.id,
        simulateFailureMode,
      });
      return { success: true, message: msg, dispatchResult: dispatchRes };
    }
    return { success: true, message: msg };
  }
);

export const cancelPendingMessages = onCall(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (request: CallableRequest<{ businessId?: string; leadId?: string; campaignId?: string; messageId?: string; reason?: string }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId);
    const { leadId, campaignId, messageId, reason } = request.data || {};
    const refs = getBusinessRefs(db, actor.businessId);

    if (messageId) {
      const ref = refs.scheduledMessages.doc(messageId);
      const snap = await ref.get();
      if (!snap.exists) throw new HttpsError('not-found', 'Scheduled message not found.');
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

    const cancelled = await cancelPendingMessagesForLead(db, {
      businessId: actor.businessId,
      leadId,
      campaignId,
      reason: reason || 'Cancelled manually',
    });
    return { success: true, cancelled };
  }
);

/**
 * 12. Simulate Incoming WhatsApp Reply (Mock Mode testing!)
 */
export const simulateWhatsAppReply = onCall(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (request: CallableRequest<{ businessId?: string; leadId: string; text: string }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId);
    const { leadId, text } = request.data || {};
    if (!leadId || !text || !String(text).trim()) {
      throw new HttpsError('invalid-argument', 'leadId and reply text are required.');
    }

    const refs = getBusinessRefs(db, actor.businessId);
    const leadSnap = await refs.leads.doc(leadId).get();
    if (!leadSnap.exists) throw new HttpsError('not-found', 'Lead not found.');
    const lead = leadSnap.data() as CrmLeadDocument;

    const result = await handleIncomingWhatsAppMessage(db, {
      businessId: actor.businessId,
      fromPhone: lead.whatsappNumber || lead.normalizedPhone || lead.phone,
      text: String(text).trim(),
      providerMessageId: `mock_in_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      provider: 'mock',
      isSimulated: true,
    });
    return { success: true, ...result };
  }
);

/**
 * 13. Retry Eligible Failed Message (never retries permanent failures)
 */
export const retryEligibleMessage = onCall(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (request: CallableRequest<{ businessId?: string; messageId: string }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId);
    const messageId = String(request.data?.messageId || '').trim();
    if (!messageId) throw new HttpsError('invalid-argument', 'messageId is required.');

    const refs = getBusinessRefs(db, actor.businessId);
    const msgSnap = await refs.scheduledMessages.doc(messageId).get();
    if (!msgSnap.exists) throw new HttpsError('not-found', 'Scheduled message not found.');
    const msg = msgSnap.data() as any;

    if (msg.isPermanentFailure) {
      throw new HttpsError('failed-precondition', 'Permanent failures cannot be retried automatically.');
    }
    await refs.scheduledMessages.doc(messageId).update({
      status: 'pending',
      nextRetryAtMs: admin.firestore.FieldValue.delete(),
      updatedAt: new Date().toISOString(),
    });
    const res = await dispatchScheduledMessageById(db, { businessId: actor.businessId, messageId });
    return { success: true, ...res };
  }
);

/**
 * 14. Campaigns CRUD & Controls
 */
export const createCampaign = onCall(
  { region: 'us-central1', cors: true, maxInstances: 5 },
  async (request: CallableRequest<{ businessId?: string; campaign: Partial<Campaign>; scheduleNow?: boolean }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, [
      'owner',
      'admin',
      'manager',
    ]);
    const c = request.data?.campaign;
    if (!c?.name || !c?.templateId || !c?.audienceFilter) {
      throw new HttpsError('invalid-argument', 'Campaign name, templateId, and audienceFilter are required.');
    }

    const refs = getBusinessRefs(db, actor.businessId);
    const tplSnap = await refs.templates.doc(c.templateId).get();
    if (!tplSnap.exists) throw new HttpsError('not-found', 'Selected template not found.');

    const id = `camp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    const doc: Campaign = {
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
      const sched = await scheduleCampaignMessages(db, {
        businessId: actor.businessId,
        campaignId: id,
        actorUid: actor.uid,
      });
      queuedCount = sched.queuedCount;
    }
    const fresh = await refs.campaigns.doc(id).get();
    return { success: true, campaign: fresh.data(), queuedCount };
  }
);

export const scheduleCampaign = onCall(
  { region: 'us-central1', cors: true, maxInstances: 5 },
  async (request: CallableRequest<{ businessId?: string; campaignId: string }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, [
      'owner',
      'admin',
      'manager',
    ]);
    const campaignId = String(request.data?.campaignId || '').trim();
    if (!campaignId) throw new HttpsError('invalid-argument', 'campaignId is required.');
    const res = await scheduleCampaignMessages(db, {
      businessId: actor.businessId,
      campaignId,
      actorUid: actor.uid,
    });
    return { success: true, ...res };
  }
);

export const pauseCampaign = onCall(
  { region: 'us-central1', cors: true, maxInstances: 5 },
  async (request: CallableRequest<{ businessId?: string; campaignId: string; cancelAll?: boolean }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, [
      'owner',
      'admin',
      'manager',
    ]);
    const { campaignId, cancelAll } = request.data || {};
    if (!campaignId) throw new HttpsError('invalid-argument', 'campaignId is required.');

    const refs = getBusinessRefs(db, actor.businessId);
    const now = new Date().toISOString();
    const cancelled = await cancelPendingMessagesForLead(db, {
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
  }
);

/**
 * 15. Templates Sync from Official Meta Cloud API
 */
export const syncWhatsAppTemplates = onCall(
  {
    region: 'us-central1',
    cors: true,
    maxInstances: 3,
  },
  async (request: CallableRequest<{ businessId?: string }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const provider = createWhatsAppProvider('meta', { metaConfig: getSafeMetaConfigFromSecrets() });
    const remoteTemplates = await (provider.syncTemplates?.() || Promise.resolve([]));
    const refs = getBusinessRefs(db, actor.businessId);
    const now = new Date().toISOString();

    for (const remote of remoteTemplates) {
      const docId = `meta_${remote.metaTemplateId || remote.metaTemplateName}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      const tpl: WhatsAppTemplate = {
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
        variables: extractTemplateVariables(remote.body),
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
  }
);

/**
 * 16. Update Automation Settings & Verify Provider Status
 */
export const updateAutomationSettings = onCall(
  {
    region: 'us-central1',
    cors: true,
    maxInstances: 5,
  },
  async (request: CallableRequest<{ businessId?: string; patch: Partial<AutomationSettings> }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId, ['owner', 'admin']);
    const patch = request.data?.patch || {};

    // Never persist credentials in Firestore
    const sanitizedPatch: Record<string, any> = { updatedAt: new Date().toISOString(), updatedBy: actor.uid };
    const safeKeys: Array<keyof AutomationSettings> = [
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
      if (patch[k] !== undefined) sanitizedPatch[k] = patch[k];
    }

    const providerType = (sanitizedPatch.provider || 'mock') as 'mock' | 'meta';
    const provider = createWhatsAppProvider(providerType, {
      metaConfig: getSafeMetaConfigFromSecrets(),
    });
    const statusCheck = await provider.checkStatus();
    sanitizedPatch.integrationStatus = statusCheck.status;
    sanitizedPatch.webhookStatus = providerType === 'mock' ? 'mock_mode' : statusCheck.status;
    sanitizedPatch.lastIntegrationError =
      statusCheck.status === 'error' || statusCheck.status === 'not_configured' || statusCheck.status === 'restricted'
        ? statusCheck.detail
        : admin.firestore.FieldValue.delete();

    const refs = getBusinessRefs(db, actor.businessId);
    await refs.settings.doc('default').set(sanitizedPatch, { merge: true });
    const fresh = await getOrCreateSettings(db, actor.businessId);
    return { success: true, settings: fresh, statusDetail: statusCheck.detail };
  }
);

/**
 * 17. Lead Analytics Callable
 */
export const getLeadAnalytics = onCall(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (request: CallableRequest<{ businessId?: string; days?: number }>) => {
    const db = getDb();
    const actor = await requireBusinessMember(db, request.auth, request.data?.businessId);
    const days = Math.max(1, Math.min(365, Number(request.data?.days || 30)));
    const analytics = await computeLeadAnalytics(db, actor.businessId, days);
    return { success: true, analytics };
  }
);

/**
 * 18. Cloud Tasks Worker: Dispatch Scheduled WhatsApp Message
 */
export const dispatchScheduledMessageTask = onTaskDispatched(
  {
    region: 'us-central1',
    retryConfig: { maxAttempts: 3, minBackoffSeconds: 60 },
    rateLimits: { maxConcurrentDispatches: 5, maxDispatchesPerSecond: 5 },
  },
  async req => {
    const db = getDb();
    const data = (req.data || {}) as { businessId?: string; messageId?: string };
    if (!data.businessId || !data.messageId) return;
    await dispatchScheduledMessageById(db, {
      businessId: data.businessId,
      messageId: data.messageId,
      metaConfig: getSafeMetaConfigFromSecrets(),
    });
  }
);

/**
 * 19. Cloud Tasks Worker: Resume Delayed Workflow Step
 */
export const processWorkflowStepTask = onTaskDispatched(
  {
    region: 'us-central1',
    retryConfig: { maxAttempts: 3, minBackoffSeconds: 30 },
    rateLimits: { maxConcurrentDispatches: 5, maxDispatchesPerSecond: 5 },
  },
  async req => {
    const db = getDb();
    const data = (req.data || {}) as { businessId?: string; enrollmentId?: string; targetStepIndex?: number };
    if (!data.businessId || !data.enrollmentId) return;
    await processWorkflowStep(db, {
      businessId: data.businessId,
      enrollmentId: data.enrollmentId,
      targetStepIndex: data.targetStepIndex,
    });
  }
);

/**
 * 20. Cloud Scheduler Reconciliation:
 * Handles delays > 29 days, stuck leases, and overdue tasks even without Cloud Tasks.
 */
export const reconcileLeadAutomationScheduler = onSchedule(
  {
    schedule: 'every 5 minutes',
    timeZone: 'Asia/Kolkata',
    region: 'us-central1',
    maxInstances: 1,
  },
  async () => {
    const db = getDb();
    await reconcileDueAutomationTasks(db, DEFAULT_BUSINESS_ID);
  }
);

/**
 * 21. Official Meta WhatsApp Cloud API Webhook (GET verification + POST signed events)
 */
export const whatsappWebhook = onRequest(
  {
    region: 'us-central1',
    maxInstances: 10,
  },
  async (req, res) => {
    const db = getDb();
    const businessId = String(req.query.businessId || DEFAULT_BUSINESS_ID);

    // GET: Meta Webhook Challenge Verification
    if (req.method === 'GET') {
      const mode = String(req.query['hub.mode'] || '');
      const token = String(req.query['hub.verify_token'] || '');
      const challenge = String(req.query['hub.challenge'] || '');
      const expectedToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';

      if (mode === 'subscribe' && expectedToken && token === expectedToken) {
        await getBusinessRefs(db, businessId).settings.doc('default').set(
          { webhookStatus: 'connected', lastWebhookVerifiedAt: new Date().toISOString() },
          { merge: true }
        );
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
      const rawBody = (req as any).rawBody || Buffer.from(JSON.stringify(req.body || {}));

      if (!verifyMetaWebhookSignature(rawBody, signature, appSecret)) {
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
              await handleIncomingWhatsAppMessage(db, {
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
              await applyMessageDeliveryStatusUpdate(db, {
                businessId,
                providerMessageId: wamid,
                status: statusName as 'sent' | 'delivered' | 'read' | 'failed',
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
  }
);
