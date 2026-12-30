import * as admin from 'firebase-admin';
import { HttpsError } from 'firebase-functions/v2/https';
import {
  AutomationSettings,
  AutomationWorkflow,
  Campaign,
  CampaignAudienceFilter,
  ConsentSource,
  CRM_TO_LEGACY_STATUS,
  CrmLeadDocument,
  CrmLeadStatus,
  DEFAULT_BUSINESS_ID,
  LeadActivity,
  LeadPriority,
  LeadSource,
  MessageHistoryRecord,
  ScheduledMessage,
  TemplateCategory,
  WhatsAppTemplate,
  WorkflowEnrollment,
  WorkflowStep,
  WorkflowTriggerType,
} from './types';
import {
  adjustForQuietHours,
  buildLeadTemplateVariables,
  buildMessageIdempotencyKey,
  buildPhoneIndexKey,
  buildSafeMessagePreview,
  computeDelayTargetMs,
  computeRetryBackoffMs,
  detectOptOutKeyword,
  getDefaultAutomationSettings,
  getSeedMockTemplates,
  isTemplateEligibleForSend,
  normalizeToE164,
  renderTemplateBody,
  toLegacyLocalPhone,
} from './utils';
import {
  enqueueCloudTask,
  LEAD_MESSAGE_TASK_QUEUE,
  WORKFLOW_STEP_TASK_QUEUE,
} from './scheduler';
import { createWhatsAppProvider, MetaCloudConfig } from './whatsappProvider';
import { getBusinessRefs } from './auth';

const LEASE_DURATION_MS = 2 * 60 * 1000;
const MAX_MESSAGE_ATTEMPTS = 3;
const MAX_INSTANT_STEPS_PER_RUN = 15;

export async function logLeadActivity(
  db: admin.firestore.Firestore,
  businessId: string,
  activity: Omit<LeadActivity, 'id' | 'businessId' | 'createdAt'>
): Promise<void> {
  const refs = getBusinessRefs(db, businessId);
  const id = `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  await refs.activities.doc(id).set({
    id,
    businessId,
    ...activity,
    createdAt: now,
  });
}

export async function getOrCreateSettings(
  db: admin.firestore.Firestore,
  businessId: string
): Promise<AutomationSettings> {
  const refs = getBusinessRefs(db, businessId);
  const snap = await refs.settings.doc('default').get();
  if (snap.exists) {
    return {
      ...getDefaultAutomationSettings(businessId),
      ...(snap.data() as Partial<AutomationSettings>),
      id: 'default',
      businessId,
    };
  }
  return getDefaultAutomationSettings(businessId);
}

/**
 * Ensures initial Mock Mode settings, 4 draft templates, and the example
 * "Mobile Purchase Follow-up" workflow exist (idempotent).
 */
export async function seedDefaultAutomationData(
  db: admin.firestore.Firestore,
  businessId: string,
  actorUid = 'system'
): Promise<{ seededTemplates: number; seededWorkflows: number; seededSettings: boolean }> {
  const refs = getBusinessRefs(db, businessId);
  let seededSettings = false;
  let seededTemplates = 0;
  let seededWorkflows = 0;

  const settingsRef = refs.settings.doc('default');
  const settingsSnap = await settingsRef.get();
  if (!settingsSnap.exists) {
    await settingsRef.set(getDefaultAutomationSettings(businessId));
    seededSettings = true;
  }

  const templates = getSeedMockTemplates(businessId, actorUid);
  for (const tpl of templates) {
    const ref = refs.templates.doc(tpl.id);
    const snap = await ref.get();
    if (!snap.exists) {
      await ref.set(tpl);
      seededTemplates++;
    }
  }

  const defaultWorkflowId = 'wf_mobile_purchase_followup';
  const wfRef = refs.workflows.doc(defaultWorkflowId);
  const wfSnap = await wfRef.get();
  if (!wfSnap.exists) {
    const now = new Date().toISOString();
    const workflow: AutomationWorkflow = {
      id: defaultWorkflowId,
      businessId,
      name: 'Mobile Purchase Follow-up',
      description:
        'Default example sequence: welcomes new opted-in leads after 5 minutes, checks reply after 1 day, and sends follow-ups or creates an internal reminder.',
      trigger: {
        type: 'new_lead_created',
        requireOptIn: true,
      },
      steps: [
        {
          id: 'step_trigger',
          type: 'trigger',
          label: 'When new opted-in lead is created',
          config: {},
        },
        {
          id: 'step_delay_5m',
          type: 'delay',
          label: 'Wait 5 minutes',
          config: { delay: { unit: 'minutes', amount: 5 } },
        },
        {
          id: 'step_send_welcome',
          type: 'send_whatsapp_message',
          label: 'Send welcome draft template',
          config: { templateId: 'tpl_welcome_draft', messageCategory: 'UTILITY' },
        },
        {
          id: 'step_delay_1d',
          type: 'delay',
          label: 'Wait 1 day',
          config: { delay: { unit: 'days', amount: 1 } },
        },
        {
          id: 'step_check_reply_1',
          type: 'condition',
          label: 'Has customer replied?',
          config: {
            condition: {
              field: 'has_replied',
              operator: 'equals',
              value: true,
              onTrueAction: 'jump',
              onTrueStepId: 'step_notify_reply',
              onFalseAction: 'jump',
              onFalseStepId: 'step_send_followup_1',
            },
          },
        },
        {
          id: 'step_send_followup_1',
          type: 'send_whatsapp_message',
          label: 'Send follow-up template',
          config: { templateId: 'tpl_followup_draft', messageCategory: 'MARKETING' },
        },
        {
          id: 'step_delay_2d',
          type: 'delay',
          label: 'Wait 2 days',
          config: { delay: { unit: 'days', amount: 2 } },
        },
        {
          id: 'step_check_optin_2',
          type: 'condition',
          label: 'Still opted in and no reply?',
          config: {
            condition: {
              field: 'has_replied',
              operator: 'equals',
              value: false,
              onTrueAction: 'continue',
              onFalseAction: 'jump',
              onFalseStepId: 'step_notify_reply',
            },
          },
        },
        {
          id: 'step_send_new_stock',
          type: 'send_whatsapp_message',
          label: 'Send new stock options',
          config: { templateId: 'tpl_new_stock_draft', messageCategory: 'MARKETING' },
        },
        {
          id: 'step_mark_followup',
          type: 'update_lead_status',
          label: 'Update status to Follow-up Required',
          config: { targetStatus: 'follow_up_required' },
        },
        {
          id: 'step_create_reminder',
          type: 'create_followup_reminder',
          label: 'Create internal follow-up reminder',
          config: {
            notificationTitle: 'Manual follow-up required',
            notificationBody: 'Customer has not replied after automated follow-ups.',
            reminderOffsetHours: 24,
          },
        },
        {
          id: 'step_stop_final',
          type: 'stop_automation',
          label: 'Stop workflow',
          config: { stopReason: 'sequence_completed' },
        },
        {
          id: 'step_notify_reply',
          type: 'send_internal_notification',
          label: 'Notify assigned employee of reply',
          config: {
            notificationTitle: 'Customer replied on WhatsApp',
            notificationBody: 'Automated follow-ups paused for manual response.',
          },
        },
      ],
      version: 1,
      isActive: false, // Left inactive until shop owner explicitly activates
      enrollmentCount: 0,
      createdAt: now,
      updatedAt: now,
      createdBy: actorUid,
    };
    await wfRef.set(workflow);
    seededWorkflows++;
  }

  return { seededTemplates, seededWorkflows, seededSettings };
}

/**
 * Normalizes an incoming lead status (accepting either legacy or rich CRM status).
 */
export function resolveStatuses(inputStatus?: string): {
  crmStatus: CrmLeadStatus;
  legacyStatus: 'new' | 'follow_up' | 'interested' | 'purchased' | 'lost';
} {
  const raw = String(inputStatus || 'new').trim().toLowerCase();
  const validCrm: CrmLeadStatus[] = [
    'new',
    'contacted',
    'interested',
    'follow_up_required',
    'hot_lead',
    'negotiation',
    'converted',
    'not_interested',
    'lost',
    'unsubscribed',
  ];
  if (validCrm.includes(raw as CrmLeadStatus)) {
    const crmStatus = raw as CrmLeadStatus;
    return { crmStatus, legacyStatus: CRM_TO_LEGACY_STATUS[crmStatus] };
  }
  if (raw === 'follow_up') return { crmStatus: 'follow_up_required', legacyStatus: 'follow_up' };
  if (raw === 'purchased') return { crmStatus: 'converted', legacyStatus: 'purchased' };
  return { crmStatus: 'new', legacyStatus: 'new' };
}

/**
 * Validates and creates a lead atomically with duplicate phone protection.
 */
export async function createCrmLead(
  db: admin.firestore.Firestore,
  params: {
    businessId: string;
    actorUid: string;
    actorName: string;
    input: {
      name: string;
      phone: string;
      whatsappNumber?: string;
      alternatePhone?: string;
      interestedBrand?: string;
      interestedModel?: string;
      budget?: number;
      requirements?: string;
      remarks?: string;
      notes?: string;
      source?: LeadSource;
      status?: CrmLeadStatus;
      priority?: LeadPriority;
      tags?: string[];
      assignedTo?: string;
      assignedToName?: string;
      followUpDate?: string;
      followUpTime?: string;
      whatsappOptIn?: boolean;
      consentSource?: ConsentSource;
      consentAt?: string;
    };
    triggerType?: WorkflowTriggerType;
  }
): Promise<CrmLeadDocument> {
  const { businessId, actorUid, actorName, input } = params;
  const refs = getBusinessRefs(db, businessId);
  const settings = await getOrCreateSettings(db, businessId);

  const name = String(input.name || '').trim();
  if (name.length < 2 || name.length > 100) {
    throw new HttpsError('invalid-argument', 'Customer name must be between 2 and 100 characters.');
  }

  let normalizedPhone: string;
  let normalizedWhatsApp: string;
  try {
    normalizedPhone = normalizeToE164(input.phone, settings.defaultCountryCode);
    normalizedWhatsApp = input.whatsappNumber
      ? normalizeToE164(input.whatsappNumber, settings.defaultCountryCode)
      : normalizedPhone;
  } catch (err: any) {
    throw new HttpsError('invalid-argument', err?.message || 'Invalid mobile number.');
  }

  const budget = Math.max(0, Number(input.budget || 0));
  if (Number.isNaN(budget)) {
    throw new HttpsError('invalid-argument', 'Budget must be a valid number.');
  }

  const { crmStatus, legacyStatus } = resolveStatuses(input.status);
  const phoneKey = buildPhoneIndexKey(normalizedPhone);
  const phoneIndexRef = refs.phoneIndex.doc(phoneKey);
  const leadId = `lead_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const leadRef = refs.leads.doc(leadId);
  const now = new Date().toISOString();

  const whatsappOptIn = Boolean(input.whatsappOptIn);
  const tags = Array.isArray(input.tags)
    ? Array.from(new Set(input.tags.map(t => String(t).trim()).filter(Boolean))).slice(0, 20)
    : [];

  const leadDoc: CrmLeadDocument = {
    id: leadId,
    businessId,
    name,
    phone: toLegacyLocalPhone(normalizedPhone),
    normalizedPhone,
    whatsappNumber: normalizedWhatsApp,
    ...(input.alternatePhone ? { alternatePhone: String(input.alternatePhone).trim().slice(0, 20) } : {}),
    interestedBrand: String(input.interestedBrand || 'Other').trim().slice(0, 50) || 'Other',
    interestedModel: String(input.interestedModel || 'Smartphone').trim().slice(0, 100) || 'Smartphone',
    budget,
    ...(input.requirements ? { requirements: String(input.requirements).trim().slice(0, 500) } : {}),
    remarks: String(input.remarks || input.notes || '').trim().slice(0, 1000),
    ...(input.notes ? { notes: String(input.notes).trim().slice(0, 1000) } : {}),
    source: input.source || 'manual_entry',
    status: legacyStatus,
    crmStatus,
    priority: input.priority || 'medium',
    tags,
    assignedTo: input.assignedTo || actorUid,
    assignedToName: input.assignedToName || actorName,
    ...(input.followUpDate ? { followUpDate: String(input.followUpDate).trim().slice(0, 50) } : {}),
    ...(input.followUpTime ? { followUpTime: String(input.followUpTime).trim().slice(0, 50) } : {}),
    whatsappOptIn,
    ...(whatsappOptIn
      ? {
          consentSource: input.consentSource || 'in_store_verbal',
          consentAt: input.consentAt || now,
        }
      : {}),
    hasUnreadReply: false,
    unreadReplyCount: 0,
    automationPaused: false,
    createdBy: actorUid,
    createdByName: actorName,
    createdAt: now,
    updatedAt: now,
    history: [
      {
        timestamp: now,
        updatedBy: actorName,
        status: legacyStatus,
        notes: input.remarks || input.notes || 'Lead added via Lead Automation CRM',
      },
    ],
  };

  await db.runTransaction(async tx => {
    const existingIndex = await tx.get(phoneIndexRef);
    if (existingIndex.exists) {
      const existingLeadId = existingIndex.data()?.leadId;
      if (existingLeadId) {
        const existingLeadSnap = await tx.get(refs.leads.doc(existingLeadId));
        if (existingLeadSnap.exists) {
          throw new HttpsError(
            'already-exists',
            `A lead with mobile number ${normalizedPhone} already exists.`
          );
        }
      }
    }

    tx.set(phoneIndexRef, {
      phone: normalizedPhone,
      leadId,
      businessId,
      createdAt: now,
    });
    tx.set(leadRef, leadDoc);
  });

  await logLeadActivity(db, businessId, {
    leadId,
    type: 'lead_created',
    title: 'Lead Created',
    description: `${name} (${leadDoc.interestedBrand} ${leadDoc.interestedModel}) added from ${leadDoc.source}.`,
    actorId: actorUid,
    actorName,
    metadata: { whatsappOptIn, source: leadDoc.source },
  });

  if (whatsappOptIn) {
    await logLeadActivity(db, businessId, {
      leadId,
      type: 'consent_updated',
      title: 'WhatsApp Opt-in Recorded',
      description: `Consent captured via ${leadDoc.consentSource}.`,
      actorId: actorUid,
      actorName,
    });
  }

  // Auto-enroll matching active workflows if automation is enabled
  if (settings.automationEnabled) {
    const triggersToMatch: WorkflowTriggerType[] = [
      'new_lead_created',
      ...(params.triggerType === 'lead_manually_added' ? (['lead_manually_added'] as WorkflowTriggerType[]) : []),
    ];
    await autoEnrollMatchingWorkflows(db, businessId, leadDoc, triggersToMatch, actorUid);
  }

  return leadDoc;
}

/**
 * Matches active workflows against a trigger event and enrolls the lead idempotently.
 */
export async function autoEnrollMatchingWorkflows(
  db: admin.firestore.Firestore,
  businessId: string,
  lead: CrmLeadDocument,
  triggerTypes: WorkflowTriggerType[],
  actorUid: string,
  context?: { targetStatus?: CrmLeadStatus; targetTag?: string }
): Promise<string[]> {
  const refs = getBusinessRefs(db, businessId);
  const enrolledIds: string[] = [];

  const wfSnap = await refs.workflows.where('isActive', '==', true).get();
  for (const docSnap of wfSnap.docs) {
    const wf = docSnap.data() as AutomationWorkflow;
    if (!wf?.trigger || !triggerTypes.includes(wf.trigger.type)) continue;
    if (wf.trigger.requireOptIn && (!lead.whatsappOptIn || lead.crmStatus === 'unsubscribed')) {
      continue;
    }
    if (wf.trigger.type === 'lead_status_changed' && wf.trigger.targetStatus) {
      if (wf.trigger.targetStatus !== (context?.targetStatus || lead.crmStatus)) continue;
    }
    if (wf.trigger.type === 'tag_added' && wf.trigger.targetTag) {
      if (wf.trigger.targetTag.toLowerCase() !== String(context?.targetTag || '').toLowerCase()) continue;
    }

    try {
      const enrollment = await enrollLeadInWorkflow(db, {
        businessId,
        leadId: lead.id,
        workflowId: wf.id,
        actorUid,
      });
      enrolledIds.push(enrollment.id);
    } catch (err: any) {
      console.warn(`[Engine] Auto-enroll skipped for lead ${lead.id} -> ${wf.id}:`, err?.message || err);
    }
  }

  return enrolledIds;
}

/**
 * Cancels all pending/processing scheduled messages matching optional filters.
 */
export async function cancelPendingMessagesForLead(
  db: admin.firestore.Firestore,
  params: {
    businessId: string;
    leadId?: string;
    enrollmentId?: string;
    workflowId?: string;
    campaignId?: string;
    promotionalOnly?: boolean;
    reason: string;
  }
): Promise<number> {
  const refs = getBusinessRefs(db, params.businessId);
  let q: admin.firestore.Query = refs.scheduledMessages.where('status', '==', 'pending');

  if (params.leadId) q = q.where('leadId', '==', params.leadId);
  else if (params.enrollmentId) q = q.where('enrollmentId', '==', params.enrollmentId);
  else if (params.campaignId) q = q.where('campaignId', '==', params.campaignId);
  else if (params.workflowId) q = q.where('workflowId', '==', params.workflowId);

  const snap = await q.limit(500).get();
  if (snap.empty) return 0;

  const now = new Date().toISOString();
  let cancelled = 0;
  let batch = db.batch();
  let opsInBatch = 0;

  for (const docSnap of snap.docs) {
    const data = docSnap.data() as ScheduledMessage;
    if (params.enrollmentId && data.enrollmentId !== params.enrollmentId) continue;
    if (params.workflowId && data.workflowId !== params.workflowId) continue;
    if (params.campaignId && data.campaignId !== params.campaignId) continue;
    if (params.promotionalOnly && data.messageCategory !== 'MARKETING') continue;

    batch.update(docSnap.ref, {
      status: 'cancelled',
      cancelledAt: now,
      updatedAt: now,
      failureReason: params.reason,
    });
    cancelled++;
    opsInBatch++;

    if (opsInBatch >= 400) {
      await batch.commit();
      batch = db.batch();
      opsInBatch = 0;
    }
  }

  if (opsInBatch > 0) {
    await batch.commit();
  }

  return cancelled;
}

/**
 * Enrolls a lead into a workflow and kicks off step execution.
 */
export async function enrollLeadInWorkflow(
  db: admin.firestore.Firestore,
  params: {
    businessId: string;
    leadId: string;
    workflowId: string;
    actorUid: string;
    actorName?: string;
  }
): Promise<WorkflowEnrollment> {
  const { businessId, leadId, workflowId, actorUid } = params;
  const refs = getBusinessRefs(db, businessId);
  const settings = await getOrCreateSettings(db, businessId);

  if (!settings.automationEnabled) {
    throw new HttpsError('failed-precondition', 'Lead automation is currently disabled in settings.');
  }

  const [leadSnap, wfSnap] = await Promise.all([
    refs.leads.doc(leadId).get(),
    refs.workflows.doc(workflowId).get(),
  ]);

  if (!leadSnap.exists) throw new HttpsError('not-found', 'Lead not found.');
  if (!wfSnap.exists) throw new HttpsError('not-found', 'Workflow not found.');

  const lead = leadSnap.data() as CrmLeadDocument;
  const wf = wfSnap.data() as AutomationWorkflow;

  if (!wf.isActive) {
    throw new HttpsError('failed-precondition', 'Workflow is paused/inactive. Activate it before enrolling leads.');
  }
  if (wf.trigger?.requireOptIn && (!lead.whatsappOptIn || lead.crmStatus === 'unsubscribed')) {
    throw new HttpsError(
      'failed-precondition',
      'Lead has not opted in to WhatsApp messages or has unsubscribed.'
    );
  }

  // Prevent duplicate active enrollment for the same lead + workflow version
  const existingActive = await refs.enrollments
    .where('leadId', '==', leadId)
    .where('workflowId', '==', workflowId)
    .where('status', '==', 'active')
    .limit(1)
    .get();
  if (!existingActive.empty) {
    return existingActive.docs[0].data() as WorkflowEnrollment;
  }

  const now = new Date().toISOString();
  const enrollmentId = `enr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const enrollment: WorkflowEnrollment = {
    id: enrollmentId,
    businessId,
    leadId,
    workflowId,
    workflowName: wf.name,
    workflowVersion: wf.version || 1,
    status: 'active',
    currentStepIndex: 0,
    currentStepId: wf.steps?.[0]?.id,
    repliedDuringEnrollment: false,
    enrolledBy: actorUid,
    enrolledAt: now,
    updatedAt: now,
  };

  const batch = db.batch();
  batch.set(refs.enrollments.doc(enrollmentId), enrollment);
  batch.update(refs.leads.doc(leadId), {
    activeEnrollmentId: enrollmentId,
    automationPaused: false,
    updatedAt: now,
  });
  batch.update(refs.workflows.doc(workflowId), {
    enrollmentCount: admin.firestore.FieldValue.increment(1),
  });
  await batch.commit();

  await logLeadActivity(db, businessId, {
    leadId,
    type: 'workflow_enrolled',
    title: 'Enrolled in Workflow',
    description: `Enrolled into "${wf.name}" (v${wf.version || 1}).`,
    actorId: actorUid,
    actorName: params.actorName,
    metadata: { workflowId, enrollmentId },
  });

  // Immediately advance workflow until the first delay or completion
  await processWorkflowStep(db, { businessId, enrollmentId });

  const updated = await refs.enrollments.doc(enrollmentId).get();
  return (updated.data() as WorkflowEnrollment) || enrollment;
}

/**
 * Evaluates a workflow condition step against the current lead + enrollment state.
 */
function evaluateCondition(
  step: WorkflowStep,
  lead: CrmLeadDocument,
  enrollment: WorkflowEnrollment
): boolean {
  const cond = step.config?.condition;
  if (!cond) return true;

  let actual: any;
  switch (cond.field) {
    case 'has_replied':
      actual = enrollment.repliedDuringEnrollment || Boolean(lead.lastInboundAt && lead.lastInboundAt >= enrollment.enrolledAt);
      break;
    case 'whatsapp_opt_in':
      actual = Boolean(lead.whatsappOptIn) && lead.crmStatus !== 'unsubscribed';
      break;
    case 'lead_status':
      actual = lead.crmStatus || lead.status;
      break;
    case 'lead_priority':
      actual = lead.priority;
      break;
    case 'has_tag':
      actual = Array.isArray(lead.tags) ? lead.tags.map(t => t.toLowerCase()) : [];
      return cond.operator === 'not_equals'
        ? !actual.includes(String(cond.value).toLowerCase())
        : actual.includes(String(cond.value).toLowerCase());
    case 'budget_gte':
      return Number(lead.budget || 0) >= Number(cond.value || 0);
    case 'budget_lte':
      return Number(lead.budget || 0) <= Number(cond.value || 0);
    default:
      return false;
  }

  switch (cond.operator) {
    case 'equals':
      return actual === cond.value || String(actual).toLowerCase() === String(cond.value).toLowerCase();
    case 'not_equals':
      return actual !== cond.value && String(actual).toLowerCase() !== String(cond.value).toLowerCase();
    case 'contains':
      return String(actual).toLowerCase().includes(String(cond.value).toLowerCase());
    case 'gte':
      return Number(actual) >= Number(cond.value);
    case 'lte':
      return Number(actual) <= Number(cond.value);
    default:
      return false;
  }
}

/**
 * Checks daily/weekly promotional frequency caps for a lead.
 */
async function checkFrequencyCap(
  db: admin.firestore.Firestore,
  businessId: string,
  leadId: string,
  settings: AutomationSettings,
  category: TemplateCategory
): Promise<{ allowed: boolean; reason?: string }> {
  if (category !== 'MARKETING') return { allowed: true };

  const refs = getBusinessRefs(db, businessId);
  const weekAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const dayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const snap = await refs.messageHistory
    .where('leadId', '==', leadId)
    .where('direction', '==', 'outbound')
    .where('createdAt', '>=', weekAgoIso)
    .limit(50)
    .get();

  let weekCount = 0;
  let dayCount = 0;
  snap.forEach(docSnap => {
    const m = docSnap.data() as MessageHistoryRecord;
    if (m.status === 'failed' || m.status === 'cancelled' || m.status === 'skipped') return;
    weekCount++;
    if (m.createdAt >= dayAgoIso) dayCount++;
  });

  if (settings.maxPromotionalPerLeadPerDay > 0 && dayCount >= settings.maxPromotionalPerLeadPerDay) {
    return {
      allowed: false,
      reason: `Daily promotional cap (${settings.maxPromotionalPerLeadPerDay}) reached for this lead.`,
    };
  }
  if (settings.maxPromotionalPerLeadPerWeek > 0 && weekCount >= settings.maxPromotionalPerLeadPerWeek) {
    return {
      allowed: false,
      reason: `Weekly promotional cap (${settings.maxPromotionalPerLeadPerWeek}) reached for this lead.`,
    };
  }
  return { allowed: true };
}

/**
 * Persists a scheduled WhatsApp message idempotently and enqueues a Cloud Task (if inside window).
 */
export async function scheduleWhatsAppMessageRecord(
  db: admin.firestore.Firestore,
  params: {
    businessId: string;
    lead: CrmLeadDocument;
    templateId: string;
    messageCategory?: TemplateCategory;
    scheduledAtMs: number;
    workflowId?: string;
    enrollmentId?: string;
    workflowStepId?: string;
    workflowVersion?: number;
    campaignId?: string;
    customScope?: string;
    actorUid: string;
    respectQuietHours?: boolean;
  }
): Promise<ScheduledMessage> {
  const { businessId, lead, templateId } = params;
  const refs = getBusinessRefs(db, businessId);
  const settings = await getOrCreateSettings(db, businessId);

  const tplSnap = await refs.templates.doc(templateId).get();
  if (!tplSnap.exists) {
    throw new HttpsError('not-found', `WhatsApp template '${templateId}' not found.`);
  }
  const tpl = tplSnap.data() as WhatsAppTemplate;

  const eligibility = isTemplateEligibleForSend(tpl, settings.provider);
  if (!eligibility.eligible) {
    throw new HttpsError('failed-precondition', eligibility.reason || 'Template is not eligible.');
  }

  const category = params.messageCategory || tpl.category || 'UTILITY';
  if (category === 'MARKETING' && (!lead.whatsappOptIn || lead.crmStatus === 'unsubscribed')) {
    throw new HttpsError('failed-precondition', 'Lead does not have active WhatsApp opt-in consent.');
  }

  const normalizedRecipient = normalizeToE164(
    lead.whatsappNumber || lead.normalizedPhone || lead.phone,
    settings.defaultCountryCode
  );

  const idempotencyKey = buildMessageIdempotencyKey({
    businessId,
    leadId: lead.id,
    enrollmentId: params.enrollmentId,
    workflowStepId: params.workflowStepId,
    campaignId: params.campaignId,
    customScope: params.customScope,
  });

  // Return existing record if already created with the exact same idempotency key
  const existingRef = refs.scheduledMessages.doc(idempotencyKey);
  const existingSnap = await existingRef.get();
  if (existingSnap.exists) {
    return existingSnap.data() as ScheduledMessage;
  }

  const variables = buildLeadTemplateVariables({
    lead,
    shopName: settings.businessDisplayName,
  });
  const rendered = renderTemplateBody(tpl.body, variables);
  const effectiveScheduleMs =
    params.respectQuietHours !== false
      ? adjustForQuietHours(Math.max(Date.now(), params.scheduledAtMs), settings)
      : Math.max(Date.now(), params.scheduledAtMs);

  const now = new Date().toISOString();
  const msgDoc: ScheduledMessage = {
    id: idempotencyKey,
    businessId,
    leadId: lead.id,
    leadName: lead.name,
    recipientPhone: normalizedRecipient,
    ...(params.workflowId ? { workflowId: params.workflowId } : {}),
    ...(params.enrollmentId ? { enrollmentId: params.enrollmentId } : {}),
    ...(params.workflowStepId ? { workflowStepId: params.workflowStepId } : {}),
    ...(params.workflowVersion ? { workflowVersion: params.workflowVersion } : {}),
    ...(params.campaignId ? { campaignId: params.campaignId } : {}),
    templateId: tpl.id,
    templateName: tpl.name,
    messageCategory: category,
    renderedPreview: buildSafeMessagePreview(rendered.renderedText),
    renderedVariables: variables,
    provider: settings.provider,
    scheduledAt: new Date(effectiveScheduleMs).toISOString(),
    scheduledAtMs: effectiveScheduleMs,
    status: 'pending',
    attempts: 0,
    maxAttempts: MAX_MESSAGE_ATTEMPTS,
    idempotencyKey,
    createdAt: now,
    updatedAt: now,
    createdBy: params.actorUid,
  };

  await existingRef.set(msgDoc);

  // Enqueue persistent Cloud Task if within scheduling window
  const enqueueRes = await enqueueCloudTask({
    queueName: LEAD_MESSAGE_TASK_QUEUE,
    payload: { businessId, messageId: idempotencyKey },
    scheduleTimeMs: effectiveScheduleMs,
    taskId: `msg_${idempotencyKey}`,
  });

  await existingRef.update({
    cloudTaskEnqueued: enqueueRes.enqueued,
    cloudTaskWindowDeferred: enqueueRes.deferredBeyondWindow,
    ...(enqueueRes.cloudTaskName ? { cloudTaskName: enqueueRes.cloudTaskName } : {}),
    updatedAt: new Date().toISOString(),
  });

  await logLeadActivity(db, businessId, {
    leadId: lead.id,
    type: 'message_scheduled',
    title: 'Message Scheduled',
    description: `"${tpl.name}" scheduled for ${msgDoc.scheduledAt} (${settings.provider.toUpperCase()} mode).`,
    actorId: params.actorUid,
    metadata: { messageId: idempotencyKey, templateId: tpl.id, campaignId: params.campaignId },
  });

  return {
    ...msgDoc,
    cloudTaskEnqueued: enqueueRes.enqueued,
    cloudTaskWindowDeferred: enqueueRes.deferredBeyondWindow,
  };
}

/**
 * Executes pending workflow steps starting at `enrollment.currentStepIndex`.
 * Stops cleanly at a Delay step (persisting nextRunAt + enqueueing Cloud Task),
 * a Stop step, completion, or when workflow/lead is paused/opted out.
 */
export async function processWorkflowStep(
  db: admin.firestore.Firestore,
  params: { businessId: string; enrollmentId: string; targetStepIndex?: number }
): Promise<{ status: string; stepsProcessed: number }> {
  const { businessId, enrollmentId } = params;
  const refs = getBusinessRefs(db, businessId);
  const settings = await getOrCreateSettings(db, businessId);

  const enrRef = refs.enrollments.doc(enrollmentId);
  const enrSnap = await enrRef.get();
  if (!enrSnap.exists) return { status: 'missing', stepsProcessed: 0 };

  let enrollment = enrSnap.data() as WorkflowEnrollment;
  if (enrollment.status !== 'active') {
    return { status: enrollment.status, stepsProcessed: 0 };
  }

  if (!settings.automationEnabled) {
    return { status: 'automation_disabled', stepsProcessed: 0 };
  }

  const [leadSnap, wfSnap] = await Promise.all([
    refs.leads.doc(enrollment.leadId).get(),
    refs.workflows.doc(enrollment.workflowId).get(),
  ]);

  if (!leadSnap.exists) {
    await enrRef.update({ status: 'cancelled', pauseReason: 'lead_deleted', updatedAt: new Date().toISOString() });
    return { status: 'cancelled', stepsProcessed: 0 };
  }
  if (!wfSnap.exists) {
    await enrRef.update({ status: 'cancelled', pauseReason: 'workflow_deleted', updatedAt: new Date().toISOString() });
    return { status: 'cancelled', stepsProcessed: 0 };
  }

  const wf = wfSnap.data() as AutomationWorkflow;
  if (!wf.isActive) {
    await enrRef.update({ status: 'paused', pauseReason: 'workflow_paused', updatedAt: new Date().toISOString() });
    return { status: 'paused', stepsProcessed: 0 };
  }

  let lead = leadSnap.data() as CrmLeadDocument;
  if (lead.crmStatus === 'unsubscribed') {
    await enrRef.update({ status: 'stopped_on_opt_out', updatedAt: new Date().toISOString() });
    return { status: 'stopped_on_opt_out', stepsProcessed: 0 };
  }

  const steps = Array.isArray(wf.steps) ? wf.steps : [];
  let idx = params.targetStepIndex !== undefined ? params.targetStepIndex : enrollment.currentStepIndex || 0;
  let processed = 0;
  const nowIso = () => new Date().toISOString();

  while (idx < steps.length && processed < MAX_INSTANT_STEPS_PER_RUN) {
    const step = steps[idx];
    processed++;

    if (step.type === 'trigger') {
      idx++;
      continue;
    }

    if (step.type === 'delay') {
      const targetMs = adjustForQuietHours(
        computeDelayTargetMs(step.config?.delay, Date.now(), settings.timeZone),
        settings
      );
      const nextIdx = idx + 1;
      await enrRef.update({
        currentStepIndex: nextIdx,
        currentStepId: steps[nextIdx]?.id || step.id,
        nextRunAt: new Date(targetMs).toISOString(),
        updatedAt: nowIso(),
      });

      await enqueueCloudTask({
        queueName: WORKFLOW_STEP_TASK_QUEUE,
        payload: { businessId, enrollmentId, targetStepIndex: nextIdx },
        scheduleTimeMs: targetMs,
        taskId: `wf_${enrollmentId}_${step.id}_${nextIdx}`,
      });

      return { status: 'waiting_delay', stepsProcessed: processed };
    }

    if (step.type === 'send_whatsapp_message') {
      const tplId = step.config?.templateId;
      if (tplId) {
        const category = step.config?.messageCategory || 'UTILITY';
        try {
          await scheduleWhatsAppMessageRecord(db, {
            businessId,
            lead,
            templateId: tplId,
            messageCategory: category,
            scheduledAtMs: Date.now(),
            workflowId: wf.id,
            enrollmentId,
            workflowStepId: step.id,
            workflowVersion: wf.version || 1,
            actorUid: 'workflow_engine',
            respectQuietHours: true,
          });
        } catch (err: any) {
          await logLeadActivity(db, businessId, {
            leadId: lead.id,
            type: 'message_failed',
            title: 'Workflow Message Skipped',
            description: String(err?.message || 'Message could not be scheduled.'),
            metadata: { workflowId: wf.id, stepId: step.id },
          });
        }
      }
      idx++;
      continue;
    }

    if (step.type === 'condition') {
      const matched = evaluateCondition(step, lead, enrollment);
      const cond = step.config?.condition;
      const action = matched ? cond?.onTrueAction || 'continue' : cond?.onFalseAction || 'continue';
      const jumpStepId = matched ? cond?.onTrueStepId : cond?.onFalseStepId;

      if (action === 'stop') {
        await enrRef.update({
          status: 'completed',
          currentStepIndex: idx,
          currentStepId: step.id,
          completedAt: nowIso(),
          updatedAt: nowIso(),
        });
        return { status: 'completed', stepsProcessed: processed };
      }
      if (action === 'jump' && jumpStepId) {
        const jumpIdx = steps.findIndex(s => s.id === jumpStepId);
        if (jumpIdx >= 0) {
          idx = jumpIdx;
          continue;
        }
      }
      idx++;
      continue;
    }

    if (step.type === 'update_lead_status' && step.config?.targetStatus) {
      const { crmStatus, legacyStatus } = resolveStatuses(step.config.targetStatus);
      await refs.leads.doc(lead.id).update({
        crmStatus,
        status: legacyStatus,
        updatedAt: nowIso(),
      });
      lead = { ...lead, crmStatus, status: legacyStatus };
      await logLeadActivity(db, businessId, {
        leadId: lead.id,
        type: 'status_changed',
        title: 'Status Updated by Workflow',
        description: `Status updated to "${crmStatus}" by "${wf.name}".`,
        metadata: { workflowId: wf.id, stepId: step.id },
      });
      idx++;
      continue;
    }

    if (step.type === 'add_tag' && step.config?.tag) {
      const tag = step.config.tag.trim();
      await refs.leads.doc(lead.id).update({
        tags: admin.firestore.FieldValue.arrayUnion(tag),
        updatedAt: nowIso(),
      });
      lead = { ...lead, tags: Array.from(new Set([...(lead.tags || []), tag])) };
      await logLeadActivity(db, businessId, {
        leadId: lead.id,
        type: 'tag_added',
        title: 'Tag Added by Workflow',
        description: `Added tag "${tag}".`,
      });
      idx++;
      continue;
    }

    if (step.type === 'remove_tag' && step.config?.tag) {
      const tag = step.config.tag.trim();
      await refs.leads.doc(lead.id).update({
        tags: admin.firestore.FieldValue.arrayRemove(tag),
        updatedAt: nowIso(),
      });
      lead = { ...lead, tags: (lead.tags || []).filter(t => t !== tag) };
      await logLeadActivity(db, businessId, {
        leadId: lead.id,
        type: 'tag_removed',
        title: 'Tag Removed by Workflow',
        description: `Removed tag "${tag}".`,
      });
      idx++;
      continue;
    }

    if (step.type === 'assign_employee' && step.config?.employeeId) {
      await refs.leads.doc(lead.id).update({
        assignedTo: step.config.employeeId,
        assignedToName: step.config.employeeName || 'Staff Member',
        updatedAt: nowIso(),
      });
      lead = { ...lead, assignedTo: step.config.employeeId, assignedToName: step.config.employeeName };
      await logLeadActivity(db, businessId, {
        leadId: lead.id,
        type: 'employee_assigned',
        title: 'Lead Reassigned by Workflow',
        description: `Assigned to ${step.config.employeeName || step.config.employeeId}.`,
      });
      idx++;
      continue;
    }

    if (step.type === 'send_internal_notification' || step.type === 'create_followup_reminder') {
      const targetUserId = lead.assignedTo || lead.createdBy || 'all';
      const notifId = `notif_wf_${enrollmentId}_${step.id}`;
      const title = step.config?.notificationTitle || (step.type === 'create_followup_reminder' ? 'Follow-up Reminder' : 'Lead Automation Alert');
      const body = step.config?.notificationBody || `${lead.name} requires attention.`;
      await db.collection('notifications').doc(notifId).set({
        id: notifId,
        userId: targetUserId,
        title,
        body,
        type: step.type === 'create_followup_reminder' ? 'follow_up' : 'lead',
        timestamp: nowIso(),
        read: false,
        relatedId: lead.id,
      }, { merge: true });

      if (step.type === 'create_followup_reminder') {
        const offsetMs = Number(step.config?.reminderOffsetHours || 24) * 60 * 60 * 1000;
        const followUpDate = new Date(Date.now() + offsetMs).toISOString().slice(0, 10);
        await refs.leads.doc(lead.id).update({ followUpDate, updatedAt: nowIso() });
      }
      await logLeadActivity(db, businessId, {
        leadId: lead.id,
        type: 'reminder_created',
        title,
        description: body,
      });
      idx++;
      continue;
    }

    if (step.type === 'stop_automation') {
      await enrRef.update({
        status: 'completed',
        currentStepIndex: idx,
        currentStepId: step.id,
        pauseReason: step.config?.stopReason || 'stopped_by_step',
        completedAt: nowIso(),
        updatedAt: nowIso(),
      });
      await logLeadActivity(db, businessId, {
        leadId: lead.id,
        type: 'workflow_stopped',
        title: 'Workflow Stopped',
        description: step.label || 'Workflow reached Stop Automation step.',
      });
      return { status: 'completed', stepsProcessed: processed };
    }

    idx++;
  }

  // Reached end of workflow
  await enrRef.update({
    status: 'completed',
    currentStepIndex: idx,
    nextRunAt: admin.firestore.FieldValue.delete(),
    completedAt: nowIso(),
    updatedAt: nowIso(),
  });
  await logLeadActivity(db, businessId, {
    leadId: lead.id,
    type: 'workflow_completed',
    title: 'Workflow Completed',
    description: `"${wf.name}" finished all steps.`,
  });
  return { status: 'completed', stepsProcessed: processed };
}

/**
 * Safely dispatches a persisted scheduled message using a transactional lease claim.
 * Rechecks lead consent, opt-out, workflow active status, campaign status, template
 * approval, and frequency caps IMMEDIATELY before invoking the WhatsApp provider.
 */
export async function dispatchScheduledMessageById(
  db: admin.firestore.Firestore,
  params: {
    businessId: string;
    messageId: string;
    simulateFailureMode?: 'none' | 'temporary' | 'permanent';
    metaConfig?: MetaCloudConfig;
    nowMs?: number;
  }
): Promise<{ status: string; providerMessageId?: string; reason?: string }> {
  const { businessId, messageId } = params;
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const refs = getBusinessRefs(db, businessId);
  const msgRef = refs.scheduledMessages.doc(messageId);
  const leaseOwner = `worker_${process.pid}_${Math.random().toString(36).slice(2, 7)}`;

  // 1. Atomic lease acquisition prevents duplicate execution on at-least-once task retries
  const claimedMsg = await db.runTransaction(async tx => {
    const snap = await tx.get(msgRef);
    if (!snap.exists) return null;
    const data = snap.data() as ScheduledMessage;

    if (['sent', 'delivered', 'read', 'replied', 'cancelled', 'skipped'].includes(data.status)) {
      return { skip: true, status: data.status } as any;
    }
    if (data.status === 'failed' && data.isPermanentFailure) {
      return { skip: true, status: 'failed' } as any;
    }
    if (data.status === 'processing' && data.leasedUntilMs && data.leasedUntilMs > nowMs) {
      return { skip: true, status: 'processing_by_other_worker' } as any;
    }
    if (data.nextRetryAtMs && data.nextRetryAtMs > nowMs) {
      return { skip: true, status: 'waiting_retry_backoff' } as any;
    }

    const nextAttempts = (data.attempts || 0) + 1;
    tx.update(msgRef, {
      status: 'processing',
      attempts: nextAttempts,
      leaseOwner,
      leasedUntilMs: nowMs + LEASE_DURATION_MS,
      updatedAt: nowIso,
    });
    return { ...data, attempts: nextAttempts } as ScheduledMessage;
  });

  if (!claimedMsg) return { status: 'not_found' };
  if ((claimedMsg as any).skip) return { status: (claimedMsg as any).status };

  const skipMessage = async (reason: string) => {
    await msgRef.update({
      status: 'skipped',
      failureReason: reason,
      leaseOwner: admin.firestore.FieldValue.delete(),
      leasedUntilMs: admin.firestore.FieldValue.delete(),
      processedAt: nowIso,
      updatedAt: nowIso,
    });
    return { status: 'skipped', reason };
  };

  // 2. Recheck live state immediately before send
  const settings = await getOrCreateSettings(db, businessId);
  if (!settings.automationEnabled) {
    return skipMessage('Automation is disabled in settings.');
  }

  const leadSnap = await refs.leads.doc(claimedMsg.leadId).get();
  if (!leadSnap.exists) {
    return skipMessage('Lead no longer exists.');
  }
  const lead = leadSnap.data() as CrmLeadDocument;

  if (lead.crmStatus === 'unsubscribed') {
    return skipMessage('Lead has unsubscribed.');
  }
  if (claimedMsg.messageCategory === 'MARKETING' && !lead.whatsappOptIn) {
    return skipMessage('Lead opted out before message dispatch.');
  }
  if (settings.stopOnConversion && lead.crmStatus === 'converted' && claimedMsg.messageCategory === 'MARKETING') {
    return skipMessage('Lead already converted.');
  }

  if (claimedMsg.workflowId) {
    const wfSnap = await refs.workflows.doc(claimedMsg.workflowId).get();
    if (!wfSnap.exists || !wfSnap.data()?.isActive) {
      return skipMessage('Workflow is paused or deleted.');
    }
  }
  if (claimedMsg.enrollmentId) {
    const enrSnap = await refs.enrollments.doc(claimedMsg.enrollmentId).get();
    if (!enrSnap.exists || enrSnap.data()?.status !== 'active') {
      return skipMessage(`Workflow enrollment is ${enrSnap.data()?.status || 'missing'}.`);
    }
  }
  if (claimedMsg.campaignId) {
    const campSnap = await refs.campaigns.doc(claimedMsg.campaignId).get();
    if (!campSnap.exists || ['paused', 'cancelled'].includes(String(campSnap.data()?.status))) {
      return skipMessage(`Campaign is ${campSnap.data()?.status || 'missing'}.`);
    }
  }

  const tplSnap = await refs.templates.doc(claimedMsg.templateId).get();
  if (!tplSnap.exists) {
    return skipMessage('Template no longer exists.');
  }
  const tpl = tplSnap.data() as WhatsAppTemplate;

  const tplEligibility = isTemplateEligibleForSend(tpl, settings.provider);
  if (!tplEligibility.eligible) {
    return skipMessage(tplEligibility.reason || 'Template is not eligible for current provider.');
  }

  const cap = await checkFrequencyCap(db, businessId, lead.id, settings, claimedMsg.messageCategory);
  if (!cap.allowed) {
    return skipMessage(cap.reason || 'Frequency cap reached.');
  }

  // 3. Dispatch through provider abstraction (Mock or Official Meta Cloud API)
  const provider = createWhatsAppProvider(settings.provider, {
    mockFailureRate: settings.mockSimulateFailureRate,
    metaConfig: params.metaConfig,
  });

  const bodyParams = (tpl.variables || []).map(v => String(claimedMsg.renderedVariables?.[v] || ''));
  const result = await provider.sendTemplateMessage({
    toPhoneE164: claimedMsg.recipientPhone,
    metaTemplateName: tpl.metaTemplateName || tpl.id,
    language: tpl.language || 'en',
    bodyParameters: bodyParams,
    headerText: tpl.header,
    idempotencyKey: claimedMsg.idempotencyKey,
    renderedPreview: claimedMsg.renderedPreview,
    simulateFailureMode: params.simulateFailureMode,
  });

  const historyId = `hist_${claimedMsg.id}`;
  const historyRef = refs.messageHistory.doc(historyId);

  if (result.success && result.providerMessageId) {
    const finalStatus = result.isSimulated ? 'delivered' : 'sent';
    const batch = db.batch();

    batch.update(msgRef, {
      status: finalStatus,
      provider: result.provider,
      providerMessageId: result.providerMessageId,
      processedAt: nowIso,
      updatedAt: nowIso,
      failureReason: admin.firestore.FieldValue.delete(),
      failureCode: admin.firestore.FieldValue.delete(),
      leaseOwner: admin.firestore.FieldValue.delete(),
      leasedUntilMs: admin.firestore.FieldValue.delete(),
    });

    const histRecord: MessageHistoryRecord = {
      id: historyId,
      businessId,
      leadId: lead.id,
      leadName: lead.name,
      direction: 'outbound',
      provider: result.provider,
      messageType: 'template',
      templateId: tpl.id,
      templateName: tpl.name,
      ...(claimedMsg.campaignId ? { campaignId: claimedMsg.campaignId } : {}),
      ...(claimedMsg.workflowId ? { workflowId: claimedMsg.workflowId } : {}),
      scheduledMessageId: claimedMsg.id,
      messagePreview: claimedMsg.renderedPreview,
      providerMessageId: result.providerMessageId,
      status: finalStatus,
      sentAt: nowIso,
      ...(finalStatus === 'delivered' ? { deliveredAt: nowIso } : {}),
      isSimulated: result.isSimulated,
      createdAt: nowIso,
    };
    batch.set(historyRef, histRecord, { merge: true });

    batch.update(refs.leads.doc(lead.id), {
      lastOutboundAt: nowIso,
      lastContactedAt: nowIso,
      updatedAt: nowIso,
    });

    if (claimedMsg.campaignId) {
      batch.update(refs.campaigns.doc(claimedMsg.campaignId), {
        sentCount: admin.firestore.FieldValue.increment(1),
        ...(finalStatus === 'delivered'
          ? { deliveredCount: admin.firestore.FieldValue.increment(1) }
          : {}),
        updatedAt: nowIso,
      });
    }

    await batch.commit();

    await logLeadActivity(db, businessId, {
      leadId: lead.id,
      type: finalStatus === 'delivered' ? 'message_delivered' : 'message_sent',
      title: result.isSimulated ? 'Mock WhatsApp Delivered' : 'WhatsApp Sent',
      description: `"${tpl.name}" ${finalStatus} (${result.providerMessageId}).`,
      metadata: { messageId: claimedMsg.id, provider: result.provider, isSimulated: result.isSimulated },
    });

    return { status: finalStatus, providerMessageId: result.providerMessageId };
  }

  // Handle failure with bounded exponential backoff (temporary only!)
  const isPermanent = Boolean(result.isPermanentFailure);
  const canRetry = !isPermanent && claimedMsg.attempts < (claimedMsg.maxAttempts || MAX_MESSAGE_ATTEMPTS);
  const nextRetryAtMs = canRetry ? nowMs + computeRetryBackoffMs(claimedMsg.attempts) : undefined;

  const batch = db.batch();
  batch.update(msgRef, {
    status: canRetry ? 'pending' : 'failed',
    failureCode: result.errorCode || 'PROVIDER_ERROR',
    failureReason: result.errorMessage || 'Provider send failed.',
    isPermanentFailure: isPermanent,
    ...(nextRetryAtMs ? { nextRetryAtMs } : { processedAt: nowIso }),
    leaseOwner: admin.firestore.FieldValue.delete(),
    leasedUntilMs: admin.firestore.FieldValue.delete(),
    updatedAt: nowIso,
  });

  batch.set(
    historyRef,
    {
      id: historyId,
      businessId,
      leadId: lead.id,
      leadName: lead.name,
      direction: 'outbound',
      provider: result.provider,
      messageType: 'template',
      templateId: tpl.id,
      templateName: tpl.name,
      ...(claimedMsg.campaignId ? { campaignId: claimedMsg.campaignId } : {}),
      ...(claimedMsg.workflowId ? { workflowId: claimedMsg.workflowId } : {}),
      scheduledMessageId: claimedMsg.id,
      messagePreview: claimedMsg.renderedPreview,
      providerMessageId: claimedMsg.providerMessageId || `failed_${claimedMsg.id}`,
      status: 'failed',
      errorCode: result.errorCode || 'PROVIDER_ERROR',
      errorMessage: result.errorMessage || 'Provider send failed.',
      isSimulated: result.isSimulated,
      createdAt: nowIso,
    } as MessageHistoryRecord,
    { merge: true }
  );

  if (!canRetry && claimedMsg.campaignId) {
    batch.update(refs.campaigns.doc(claimedMsg.campaignId), {
      failedCount: admin.firestore.FieldValue.increment(1),
      updatedAt: nowIso,
    });
  }

  await batch.commit();

  if (canRetry && nextRetryAtMs) {
    await enqueueCloudTask({
      queueName: LEAD_MESSAGE_TASK_QUEUE,
      payload: { businessId, messageId: claimedMsg.id },
      scheduleTimeMs: nextRetryAtMs,
      taskId: `retry_${claimedMsg.id}_${claimedMsg.attempts}`,
    });
  } else if (settings.notifyOnMessageFailure) {
    const notifId = `notif_wa_fail_${claimedMsg.id}`;
    await db.collection('notifications').doc(notifId).set({
      id: notifId,
      userId: lead.assignedTo || lead.createdBy || 'all',
      title: 'WhatsApp Message Failed',
      body: `Failed to send "${tpl.name}" to ${lead.name} (${result.errorCode || 'error'}).`,
      type: 'whatsapp_failure',
      priority: 'high',
      timestamp: nowIso,
      read: false,
      relatedId: lead.id,
    }, { merge: true });
  }

  await logLeadActivity(db, businessId, {
    leadId: lead.id,
    type: 'message_failed',
    title: canRetry ? 'Message Retry Scheduled' : 'Message Failed',
    description: `${result.errorMessage || 'Send failed'} (${result.errorCode || 'ERROR'}).`,
    metadata: { messageId: claimedMsg.id, isPermanent, attempt: claimedMsg.attempts },
  });

  return { status: canRetry ? 'pending_retry' : 'failed', reason: result.errorMessage };
}

/**
 * Processes an incoming customer WhatsApp reply (from official Meta webhook OR mock simulator).
 * Handles opt-out detection, pausing active promotional workflows, cancelling pending sends,
 * updating unread counters, and notifying the assigned employee.
 */
export async function handleIncomingWhatsAppMessage(
  db: admin.firestore.Firestore,
  params: {
    businessId: string;
    fromPhone: string;
    text: string;
    providerMessageId: string;
    provider: 'mock' | 'meta';
    isSimulated?: boolean;
    receivedAtIso?: string;
  }
): Promise<{
  matchedLeadId: string | null;
  optOutDetected: boolean;
  cancelledMessages: number;
  pausedEnrollments: number;
}> {
  const { businessId, providerMessageId, provider } = params;
  const refs = getBusinessRefs(db, businessId);
  const settings = await getOrCreateSettings(db, businessId);
  const nowIso = params.receivedAtIso || new Date().toISOString();

  // Deduplicate webhook events by providerMessageId
  const dedupRef = refs.webhookEvents.doc(`in_${providerMessageId.replace(/[^a-zA-Z0-9_-]/g, '_')}`);
  const alreadyProcessed = await db.runTransaction(async tx => {
    const snap = await tx.get(dedupRef);
    if (snap.exists) return true;
    tx.set(dedupRef, { id: dedupRef.id, type: 'inbound', createdAt: nowIso });
    return false;
  });
  if (alreadyProcessed) {
    return { matchedLeadId: null, optOutDetected: false, cancelledMessages: 0, pausedEnrollments: 0 };
  }

  let normalizedPhone: string;
  try {
    normalizedPhone = normalizeToE164(params.fromPhone, settings.defaultCountryCode);
  } catch {
    return { matchedLeadId: null, optOutDetected: false, cancelledMessages: 0, pausedEnrollments: 0 };
  }

  // Find lead by phoneIndex first, fallback to leads query
  let leadSnap: admin.firestore.DocumentSnapshot | null = null;
  const idxSnap = await refs.phoneIndex.doc(buildPhoneIndexKey(normalizedPhone)).get();
  if (idxSnap.exists && idxSnap.data()?.leadId) {
    const candidate = await refs.leads.doc(String(idxSnap.data()!.leadId)).get();
    if (candidate.exists) leadSnap = candidate;
  }
  if (!leadSnap) {
    const local10 = toLegacyLocalPhone(normalizedPhone);
    const byLocal = await refs.leads.where('phone', '==', local10).limit(1).get();
    if (!byLocal.empty) leadSnap = byLocal.docs[0];
  }
  if (!leadSnap || !leadSnap.exists) {
    return { matchedLeadId: null, optOutDetected: false, cancelledMessages: 0, pausedEnrollments: 0 };
  }

  const lead = leadSnap.data() as CrmLeadDocument;
  const optOutPhrase = detectOptOutKeyword(params.text, settings.optOutKeywords);
  const optOutDetected = Boolean(optOutPhrase);

  // Record inbound message metadata (minimized preview)
  const historyId = `hist_in_${providerMessageId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)}`;
  await refs.messageHistory.doc(historyId).set({
    id: historyId,
    businessId,
    leadId: lead.id,
    leadName: lead.name,
    direction: 'inbound',
    provider,
    messageType: optOutDetected ? 'opt_out' : 'inbound_text',
    messagePreview: buildSafeMessagePreview(params.text, 200),
    providerMessageId,
    status: 'replied',
    receivedAt: nowIso,
    isSimulated: Boolean(params.isSimulated),
    createdAt: nowIso,
  } as MessageHistoryRecord);

  // Cancel pending promotional follow-ups
  let cancelledMessages = 0;
  let pausedEnrollments = 0;

  if (optOutDetected || settings.stopOnReply) {
    cancelledMessages = await cancelPendingMessagesForLead(db, {
      businessId,
      leadId: lead.id,
      promotionalOnly: !optOutDetected,
      reason: optOutDetected ? `Customer opted out (${optOutPhrase})` : 'Customer replied; promotional follow-ups stopped',
    });

    const activeEnrSnap = await refs.enrollments
      .where('leadId', '==', lead.id)
      .where('status', '==', 'active')
      .get();

    const batch = db.batch();
    activeEnrSnap.forEach(enrDoc => {
      batch.update(enrDoc.ref, {
        status: optOutDetected ? 'stopped_on_opt_out' : 'stopped_on_reply',
        repliedDuringEnrollment: true,
        pauseReason: optOutDetected ? `opt_out:${optOutPhrase}` : 'customer_replied',
        updatedAt: nowIso,
      });
      pausedEnrollments++;
    });
    if (pausedEnrollments > 0) {
      await batch.commit();
    }
  }

  // Update lead record
  const leadPatch: Record<string, any> = {
    lastInboundAt: nowIso,
    lastContactedAt: nowIso,
    hasUnreadReply: true,
    unreadReplyCount: admin.firestore.FieldValue.increment(1),
    updatedAt: nowIso,
  };

  if (optOutDetected) {
    leadPatch.whatsappOptIn = false;
    leadPatch.consentWithdrawnAt = nowIso;
    leadPatch.crmStatus = 'unsubscribed';
    leadPatch.status = CRM_TO_LEGACY_STATUS.unsubscribed;
    leadPatch.automationPaused = true;
  } else if (settings.stopOnReply) {
    leadPatch.automationPaused = true;
    if (lead.crmStatus === 'new' || lead.crmStatus === 'contacted') {
      leadPatch.crmStatus = 'follow_up_required';
      leadPatch.status = CRM_TO_LEGACY_STATUS.follow_up_required;
    }
  }

  await refs.leads.doc(lead.id).update(leadPatch);

  await logLeadActivity(db, businessId, {
    leadId: lead.id,
    type: optOutDetected ? 'customer_opted_out' : 'customer_replied',
    title: optOutDetected ? 'Customer Opted Out' : 'Customer Replied on WhatsApp',
    description: optOutDetected
      ? `Opt-out phrase detected ("${optOutPhrase}"). All pending messages cancelled.`
      : `Reply received${cancelledMessages > 0 ? `; ${cancelledMessages} promotional message(s) cancelled` : ''}.`,
    metadata: { providerMessageId, isSimulated: Boolean(params.isSimulated), cancelledMessages },
  });

  // Notify assigned employee
  if (settings.notifyAssignedEmployeeOnReply) {
    const notifId = `notif_wa_reply_${historyId.slice(0, 50)}`;
    await db.collection('notifications').doc(notifId).set({
      id: notifId,
      userId: lead.assignedTo || lead.createdBy || 'all',
      title: optOutDetected ? 'Lead Unsubscribed' : 'New WhatsApp Reply',
      body: optOutDetected
        ? `${lead.name} opted out of WhatsApp updates.`
        : `${lead.name} replied on WhatsApp. Automated follow-ups paused for manual reply.`,
      type: 'lead',
      priority: 'high',
      timestamp: nowIso,
      read: false,
      relatedId: lead.id,
    }, { merge: true });
  }

  return { matchedLeadId: lead.id, optOutDetected, cancelledMessages, pausedEnrollments };
}

/**
 * Updates delivery/read/failed status from Meta webhook callbacks (idempotent).
 */
export async function applyMessageDeliveryStatusUpdate(
  db: admin.firestore.Firestore,
  params: {
    businessId: string;
    providerMessageId: string;
    status: 'sent' | 'delivered' | 'read' | 'failed';
    timestampIso?: string;
    errorCode?: string;
    errorMessage?: string;
  }
): Promise<boolean> {
  const { businessId, providerMessageId, status } = params;
  const refs = getBusinessRefs(db, businessId);
  const nowIso = params.timestampIso || new Date().toISOString();

  const msgSnap = await refs.scheduledMessages
    .where('providerMessageId', '==', providerMessageId)
    .limit(1)
    .get();

  const histSnap = await refs.messageHistory
    .where('providerMessageId', '==', providerMessageId)
    .limit(1)
    .get();

  if (msgSnap.empty && histSnap.empty) return false;

  const rank: Record<string, number> = {
    pending: 0,
    processing: 1,
    sent: 2,
    delivered: 3,
    read: 4,
    replied: 5,
    failed: 2,
  };

  let campaignId: string | undefined;
  let leadId: string | undefined;

  if (!msgSnap.empty) {
    const docSnap = msgSnap.docs[0];
    const current = docSnap.data() as ScheduledMessage;
    campaignId = current.campaignId;
    leadId = current.leadId;
    if ((rank[status] ?? 0) >= (rank[current.status] ?? 0) || status === 'failed') {
      await docSnap.ref.update({
        status,
        ...(status === 'failed'
          ? { failureCode: params.errorCode, failureReason: params.errorMessage, isPermanentFailure: true }
          : {}),
        updatedAt: nowIso,
      });
    }
  }

  if (!histSnap.empty) {
    const docSnap = histSnap.docs[0];
    const current = docSnap.data() as MessageHistoryRecord;
    campaignId = campaignId || current.campaignId;
    leadId = leadId || current.leadId;
    if ((rank[status] ?? 0) >= (rank[current.status] ?? 0) || status === 'failed') {
      const patch: Record<string, any> = { status };
      if (status === 'delivered') patch.deliveredAt = nowIso;
      if (status === 'read') patch.readAt = nowIso;
      if (status === 'failed') {
        patch.errorCode = params.errorCode;
        patch.errorMessage = params.errorMessage;
      }
      await docSnap.ref.update(patch);

      if (campaignId && current.status !== status) {
        if (status === 'delivered' && current.status !== 'read') {
          await refs.campaigns.doc(campaignId).update({
            deliveredCount: admin.firestore.FieldValue.increment(1),
          });
        } else if (status === 'read') {
          await refs.campaigns.doc(campaignId).update({
            readCount: admin.firestore.FieldValue.increment(1),
          });
        }
      }
    }
  }

  if (leadId && (status === 'delivered' || status === 'read')) {
    await logLeadActivity(db, businessId, {
      leadId,
      type: status === 'read' ? 'message_read' : 'message_delivered',
      title: status === 'read' ? 'Message Read' : 'Message Delivered',
      description: `Provider status updated to ${status} (${providerMessageId}).`,
    });
  }

  return true;
}

/**
 * Filters leads against a CampaignAudienceFilter (excludes unsubscribed / missing opt-in when required).
 */
export function filterLeadsForCampaign(
  leads: CrmLeadDocument[],
  filter: CampaignAudienceFilter
): CrmLeadDocument[] {
  const selectedSet =
    Array.isArray(filter.selectedLeadIds) && filter.selectedLeadIds.length > 0
      ? new Set(filter.selectedLeadIds)
      : null;

  return leads.filter(lead => {
    if (selectedSet && !selectedSet.has(lead.id)) return false;
    if (filter.excludeUnsubscribed !== false && lead.crmStatus === 'unsubscribed') return false;
    if (filter.requireOptIn !== false && !lead.whatsappOptIn) return false;
    if (filter.statuses && filter.statuses.length > 0) {
      const effectiveStatus = lead.crmStatus || resolveStatuses(lead.status).crmStatus;
      if (!filter.statuses.includes(effectiveStatus)) return false;
    }
    if (filter.brands && filter.brands.length > 0) {
      const matchesBrand = filter.brands.some(
        b => b.toLowerCase() === String(lead.interestedBrand || '').toLowerCase()
      );
      if (!matchesBrand) return false;
    }
    if (filter.models && filter.models.length > 0) {
      const matchesModel = filter.models.some(m =>
        String(lead.interestedModel || '').toLowerCase().includes(m.toLowerCase())
      );
      if (!matchesModel) return false;
    }
    if (filter.priorities && filter.priorities.length > 0 && !filter.priorities.includes(lead.priority)) {
      return false;
    }
    if (filter.sources && filter.sources.length > 0 && !filter.sources.includes(lead.source)) {
      return false;
    }
    if (filter.minBudget !== undefined && Number(lead.budget || 0) < filter.minBudget) return false;
    if (filter.maxBudget !== undefined && Number(lead.budget || 0) > filter.maxBudget) return false;
    if (filter.tags && filter.tags.length > 0) {
      const leadTags = (lead.tags || []).map(t => t.toLowerCase());
      if (!filter.tags.some(t => leadTags.includes(t.toLowerCase()))) return false;
    }
    return true;
  });
}

/**
 * Schedules a campaign by creating individual persisted scheduledMessages staggered
 * by `dispatchRatePerMinute` (never a frontend loop!).
 */
export async function scheduleCampaignMessages(
  db: admin.firestore.Firestore,
  params: {
    businessId: string;
    campaignId: string;
    actorUid: string;
  }
): Promise<{ queuedCount: number }> {
  const { businessId, campaignId, actorUid } = params;
  const refs = getBusinessRefs(db, businessId);
  const campRef = refs.campaigns.doc(campaignId);
  const campSnap = await campRef.get();
  if (!campSnap.exists) throw new HttpsError('not-found', 'Campaign not found.');

  const campaign = campSnap.data() as Campaign;
  if (campaign.status === 'cancelled') {
    throw new HttpsError('failed-precondition', 'Cancelled campaigns cannot be scheduled.');
  }

  const leadsSnap = await refs.leads.get();
  const allLeads = leadsSnap.docs.map(d => d.data() as CrmLeadDocument);
  const eligibleLeads = filterLeadsForCampaign(allLeads, campaign.audienceFilter);

  const baseMs = Math.max(Date.now(), Date.parse(campaign.scheduledAt) || Date.now());
  const ratePerMin = Math.max(1, Math.min(60, Number(campaign.dispatchRatePerMinute || 10)));
  const spacingMs = Math.round(60_000 / ratePerMin);

  let queuedCount = 0;
  for (let i = 0; i < eligibleLeads.length; i++) {
    const lead = eligibleLeads[i];
    const targetMs = baseMs + i * spacingMs;
    try {
      await scheduleWhatsAppMessageRecord(db, {
        businessId,
        lead,
        templateId: campaign.templateId,
        scheduledAtMs: targetMs,
        campaignId,
        actorUid,
        respectQuietHours: true,
      });
      queuedCount++;
    } catch (err: any) {
      console.warn(`[Campaign] Skipped lead ${lead.id}:`, err?.message || err);
    }
  }

  await campRef.update({
    status: 'scheduled',
    totalQueued: queuedCount,
    estimatedRecipients: eligibleLeads.length,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  return { queuedCount };
}

/**
 * Cloud Scheduler Reconciliation Job:
 * 1. Picks up overdue pending scheduledMessages (including ones previously deferred beyond Cloud Tasks 30-day window or missed in local/transient outages).
 * 2. Recovers stuck `processing` messages whose lease expired.
 * 3. Advances active workflow enrollments whose `nextRunAt` has arrived.
 */
export async function reconcileDueAutomationTasks(
  db: admin.firestore.Firestore,
  businessId = DEFAULT_BUSINESS_ID,
  nowMs = Date.now()
): Promise<{
  dispatchedMessages: number;
  recoveredStuckLeases: number;
  advancedEnrollments: number;
}> {
  const refs = getBusinessRefs(db, businessId);
  let dispatchedMessages = 0;
  let recoveredStuckLeases = 0;
  let advancedEnrollments = 0;

  // 1. Recover stuck processing leases
  const stuckSnap = await refs.scheduledMessages
    .where('status', '==', 'processing')
    .where('leasedUntilMs', '<=', nowMs)
    .limit(50)
    .get();
  for (const docSnap of stuckSnap.docs) {
    await docSnap.ref.update({
      status: 'pending',
      leaseOwner: admin.firestore.FieldValue.delete(),
      leasedUntilMs: admin.firestore.FieldValue.delete(),
      updatedAt: new Date(nowMs).toISOString(),
    });
    recoveredStuckLeases++;
  }

  // 2. Dispatch overdue pending messages
  const dueSnap = await refs.scheduledMessages
    .where('status', '==', 'pending')
    .where('scheduledAtMs', '<=', nowMs)
    .limit(50)
    .get();

  for (const docSnap of dueSnap.docs) {
    const res = await dispatchScheduledMessageById(db, {
      businessId,
      messageId: docSnap.id,
      nowMs,
    });
    if (res.status !== 'waiting_retry_backoff' && res.status !== 'processing_by_other_worker') {
      dispatchedMessages++;
    }
  }

  // 3. Advance due workflow enrollments
  const nowIso = new Date(nowMs).toISOString();
  const enrSnap = await refs.enrollments
    .where('status', '==', 'active')
    .where('nextRunAt', '<=', nowIso)
    .limit(50)
    .get();
  for (const docSnap of enrSnap.docs) {
    await processWorkflowStep(db, { businessId, enrollmentId: docSnap.id });
    advancedEnrollments++;
  }

  return { dispatchedMessages, recoveredStuckLeases, advancedEnrollments };
}

/**
 * Computes comprehensive Lead Automation analytics on the backend.
 */
export async function computeLeadAnalytics(
  db: admin.firestore.Firestore,
  businessId: string,
  days = 30
): Promise<Record<string, any>> {
  const refs = getBusinessRefs(db, businessId);
  const nowMs = Date.now();
  const todayStartIso = new Date(nowMs).toISOString().slice(0, 10);
  const rangeStartIso = new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();

  const [leadsSnap, msgSnap, schedSnap, wfSnap, campSnap] = await Promise.all([
    refs.leads.get(),
    refs.messageHistory.where('createdAt', '>=', rangeStartIso).get(),
    refs.scheduledMessages.where('status', '==', 'pending').get(),
    refs.workflows.where('isActive', '==', true).get(),
    refs.campaigns.get(),
  ]);

  const byStatus: Record<string, number> = {};
  const bySource: Record<string, number> = {};
  let newToday = 0;
  let interestedLeads = 0;
  let hotLeads = 0;
  let pendingFollowUps = 0;
  let convertedLeads = 0;
  let optedInLeads = 0;

  leadsSnap.forEach(docSnap => {
    const l = docSnap.data() as CrmLeadDocument;
    const st = l.crmStatus || resolveStatuses(l.status).crmStatus;
    byStatus[st] = (byStatus[st] || 0) + 1;
    const src = l.source || 'manual_entry';
    bySource[src] = (bySource[src] || 0) + 1;

    if (String(l.createdAt || '').startsWith(todayStartIso)) newToday++;
    if (st === 'interested' || st === 'negotiation') interestedLeads++;
    if (st === 'hot_lead') hotLeads++;
    if (st === 'follow_up_required' || (l.followUpDate && l.followUpDate <= todayStartIso && st !== 'converted' && st !== 'lost')) {
      pendingFollowUps++;
    }
    if (st === 'converted' || l.status === 'purchased') convertedLeads++;
    if (l.whatsappOptIn && st !== 'unsubscribed') optedInLeads++;
  });

  let messagesSent = 0;
  let messagesDelivered = 0;
  let messagesRead = 0;
  let customerReplies = 0;
  let failedMessages = 0;

  msgSnap.forEach(docSnap => {
    const m = docSnap.data() as MessageHistoryRecord;
    if (m.direction === 'inbound') {
      customerReplies++;
      return;
    }
    if (m.status === 'sent') messagesSent++;
    if (m.status === 'delivered') {
      messagesSent++;
      messagesDelivered++;
    }
    if (m.status === 'read') {
      messagesSent++;
      messagesDelivered++;
      messagesRead++;
    }
    if (m.status === 'failed') failedMessages++;
  });

  const totalLeads = leadsSnap.size;
  const conversionRate = totalLeads > 0 ? Math.round((convertedLeads / totalLeads) * 1000) / 10 : 0;

  return {
    totalLeads,
    newToday,
    interestedLeads,
    hotLeads,
    pendingFollowUps,
    scheduledMessages: schedSnap.size,
    messagesSent,
    messagesDelivered,
    messagesRead,
    customerReplies,
    convertedLeads,
    conversionRate,
    failedMessages,
    activeWorkflows: wfSnap.size,
    optedInLeads,
    activeCampaigns: campSnap.docs.filter(d => ['scheduled', 'running'].includes(String(d.data()?.status))).length,
    byStatus,
    bySource,
    rangeDays: days,
    generatedAt: new Date(nowMs).toISOString(),
  };
}

/**
 * Helper to avoid unused import warning for WorkflowStep type if referenced elsewhere.
 */
export type { WorkflowStep };
