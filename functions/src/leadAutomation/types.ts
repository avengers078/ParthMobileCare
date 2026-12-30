export const DEFAULT_BUSINESS_ID = 'parth_mobile_care';

export type BusinessRole = 'owner' | 'admin' | 'manager' | 'employee';

export type LeadSource =
  | 'walk_in'
  | 'whatsapp'
  | 'instagram'
  | 'facebook'
  | 'advertisement'
  | 'referral'
  | 'website'
  | 'manual_entry'
  | 'other';

export type CrmLeadStatus =
  | 'new'
  | 'contacted'
  | 'interested'
  | 'follow_up_required'
  | 'hot_lead'
  | 'negotiation'
  | 'converted'
  | 'not_interested'
  | 'lost'
  | 'unsubscribed';

/** Legacy top-level `leads` status values preserved for existing screens & rules. */
export type LegacyLeadStatus = 'new' | 'follow_up' | 'interested' | 'purchased' | 'lost';

export type LeadPriority = 'low' | 'medium' | 'high' | 'urgent';

export type ConsentSource =
  | 'in_store_verbal'
  | 'in_store_form'
  | 'whatsapp_inbound'
  | 'website_form'
  | 'instagram_dm'
  | 'manual_verified'
  | 'other';

export type WhatsAppProviderType = 'mock' | 'meta';

export type TemplateCategory = 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';

export type TemplateApprovalStatus =
  | 'draft'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'paused'
  | 'disabled';

export type MessageStatus =
  | 'pending'
  | 'processing'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'replied'
  | 'failed'
  | 'cancelled'
  | 'skipped';

export type WorkflowTriggerType =
  | 'new_lead_created'
  | 'lead_manually_added'
  | 'lead_status_changed'
  | 'lead_marked_interested'
  | 'lead_marked_hot'
  | 'lead_assigned'
  | 'tag_added'
  | 'scheduled_date_reached'
  | 'manual_enrollment'
  | 'campaign_enrollment';

export type WorkflowStepType =
  | 'trigger'
  | 'delay'
  | 'send_whatsapp_message'
  | 'condition'
  | 'update_lead_status'
  | 'add_tag'
  | 'remove_tag'
  | 'assign_employee'
  | 'send_internal_notification'
  | 'create_followup_reminder'
  | 'stop_automation';

export type DelayUnit = 'minutes' | 'hours' | 'days' | 'specific_datetime';

export type ConditionField =
  | 'has_replied'
  | 'whatsapp_opt_in'
  | 'lead_status'
  | 'lead_priority'
  | 'has_tag'
  | 'budget_gte'
  | 'budget_lte';

export type IntegrationStatus =
  | 'mock_mode'
  | 'not_configured'
  | 'pending_verification'
  | 'connected'
  | 'restricted'
  | 'error';

export type CampaignType =
  | 'new_mobile_launch'
  | 'festival_offers'
  | 'new_stock_arrival'
  | 'exchange_offers'
  | 'accessories_offers'
  | 'repair_follow_up'
  | 'customer_re_engagement'
  | 'budget_phone_recommendations'
  | 'seasonal_promotions';

export type CampaignStatus =
  | 'draft'
  | 'scheduled'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled';

export interface DelayConfig {
  unit: DelayUnit;
  amount?: number;
  specificDateTimeIso?: string;
  preferredTimeOfDay?: string; // HH:mm in business timezone
}

export interface ConditionConfig {
  field: ConditionField;
  operator: 'equals' | 'not_equals' | 'contains' | 'gte' | 'lte';
  value: string | number | boolean;
  onTrueStepId?: string;
  onFalseStepId?: string;
  onTrueAction?: 'continue' | 'stop' | 'jump';
  onFalseAction?: 'continue' | 'stop' | 'jump';
}

export interface WorkflowStepConfig {
  // Delay
  delay?: DelayConfig;
  // Send WhatsApp Message
  templateId?: string;
  messageCategory?: TemplateCategory;
  // Condition
  condition?: ConditionConfig;
  // Update Lead Status
  targetStatus?: CrmLeadStatus;
  // Add/Remove Tag
  tag?: string;
  // Assign Employee
  employeeId?: string;
  employeeName?: string;
  // Send Internal Notification / Reminder
  notificationTitle?: string;
  notificationBody?: string;
  reminderOffsetHours?: number;
  // Stop Automation
  stopReason?: string;
}

export interface WorkflowStep {
  id: string;
  type: WorkflowStepType;
  label: string;
  config: WorkflowStepConfig;
}

export interface WorkflowTriggerConfig {
  type: WorkflowTriggerType;
  targetStatus?: CrmLeadStatus;
  targetTag?: string;
  requireOptIn: boolean;
}

export interface AutomationWorkflow {
  id: string;
  businessId: string;
  name: string;
  description: string;
  trigger: WorkflowTriggerConfig;
  steps: WorkflowStep[];
  version: number;
  isActive: boolean;
  enrollmentCount?: number;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface WorkflowEnrollment {
  id: string;
  businessId: string;
  leadId: string;
  workflowId: string;
  workflowName: string;
  workflowVersion: number;
  status: 'active' | 'paused' | 'completed' | 'cancelled' | 'stopped_on_reply' | 'stopped_on_opt_out' | 'stopped_on_conversion';
  currentStepIndex: number;
  currentStepId?: string;
  nextRunAt?: string;
  pauseReason?: string;
  repliedDuringEnrollment: boolean;
  enrolledBy: string;
  enrolledAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface TemplateButton {
  type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER';
  text: string;
  value?: string;
}

export interface WhatsAppTemplate {
  id: string;
  businessId: string;
  name: string;
  metaTemplateName?: string;
  metaTemplateId?: string;
  category: TemplateCategory;
  language: string; // e.g., 'en', 'en_US', 'gu', 'hi'
  header?: string;
  body: string;
  footer?: string;
  variables: string[]; // e.g., ['customerName', 'mobileModel']
  variableFieldMap: Record<string, string>; // e.g. { customerName: 'name' }
  buttons?: TemplateButton[];
  approvalStatus: TemplateApprovalStatus;
  isMockDraft: boolean;
  syncedFromMetaAt?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface ScheduledMessage {
  id: string;
  businessId: string;
  leadId: string;
  leadName?: string;
  recipientPhone: string; // normalized E.164 e.g. +919876543210
  workflowId?: string;
  enrollmentId?: string;
  workflowStepId?: string;
  workflowVersion?: number;
  campaignId?: string;
  templateId: string;
  templateName?: string;
  messageCategory: TemplateCategory;
  renderedPreview: string;
  renderedVariables: Record<string, string>;
  provider: WhatsAppProviderType;
  scheduledAt: string; // ISO UTC
  scheduledAtMs: number;
  cloudTaskName?: string;
  cloudTaskEnqueued?: boolean;
  cloudTaskWindowDeferred?: boolean; // true when > 30 days ahead; scheduler picks it up later
  status: MessageStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAtMs?: number;
  idempotencyKey: string;
  providerMessageId?: string;
  failureReason?: string;
  failureCode?: string;
  isPermanentFailure?: boolean;
  leaseOwner?: string;
  leasedUntilMs?: number;
  createdAt: string;
  updatedAt: string;
  processedAt?: string;
  cancelledAt?: string;
  createdBy: string;
}

export interface MessageHistoryRecord {
  id: string;
  businessId: string;
  leadId: string;
  leadName?: string;
  direction: 'outbound' | 'inbound';
  provider: WhatsAppProviderType;
  messageType: 'template' | 'session_text' | 'inbound_text' | 'opt_out';
  templateId?: string;
  templateName?: string;
  campaignId?: string;
  workflowId?: string;
  scheduledMessageId?: string;
  messagePreview: string; // minimized preview only
  providerMessageId: string;
  status: MessageStatus;
  sentAt?: string;
  deliveredAt?: string;
  readAt?: string;
  receivedAt?: string;
  errorCode?: string;
  errorMessage?: string;
  isSimulated?: boolean;
  createdAt: string;
}

export interface CampaignAudienceFilter {
  statuses?: CrmLeadStatus[];
  brands?: string[];
  models?: string[];
  minBudget?: number;
  maxBudget?: number;
  tags?: string[];
  sources?: LeadSource[];
  priorities?: LeadPriority[];
  selectedLeadIds?: string[];
  excludeUnsubscribed: boolean;
  requireOptIn: boolean;
}

export interface Campaign {
  id: string;
  businessId: string;
  name: string;
  description?: string;
  type: CampaignType;
  templateId: string;
  templateName?: string;
  audienceFilter: CampaignAudienceFilter;
  scheduledAt: string; // ISO UTC
  dispatchRatePerMinute: number;
  estimatedRecipients: number;
  totalQueued: number;
  sentCount: number;
  deliveredCount: number;
  readCount: number;
  repliedCount: number;
  failedCount: number;
  cancelledCount: number;
  status: CampaignStatus;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  startedAt?: string;
  completedAt?: string;
  pausedAt?: string;
  cancelledAt?: string;
}

export interface LeadActivity {
  id: string;
  businessId: string;
  leadId: string;
  type:
    | 'lead_created'
    | 'lead_updated'
    | 'status_changed'
    | 'note_added'
    | 'tag_added'
    | 'tag_removed'
    | 'employee_assigned'
    | 'consent_updated'
    | 'workflow_enrolled'
    | 'workflow_paused'
    | 'workflow_resumed'
    | 'workflow_stopped'
    | 'workflow_completed'
    | 'message_scheduled'
    | 'message_sent'
    | 'message_delivered'
    | 'message_read'
    | 'message_failed'
    | 'message_cancelled'
    | 'customer_replied'
    | 'customer_opted_out'
    | 'campaign_enrolled'
    | 'reminder_created';
  title: string;
  description: string;
  actorId?: string;
  actorName?: string;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface AutomationSettings {
  id: 'default';
  businessId: string;
  automationEnabled: boolean;
  provider: WhatsAppProviderType;
  businessDisplayName: string;
  defaultCountryCode: string; // e.g. '+91'
  timeZone: string; // default 'Asia/Kolkata'
  businessHoursStart: string; // '10:00'
  businessHoursEnd: string; // '21:00'
  quietHoursEnabled: boolean;
  quietHoursStart: string; // '21:00'
  quietHoursEnd: string; // '09:00'
  defaultFollowUpDelayMinutes: number;
  stopOnReply: boolean;
  stopOnConversion: boolean;
  maxPromotionalPerLeadPerDay: number;
  maxPromotionalPerLeadPerWeek: number;
  defaultWorkflowId?: string;
  notifyAssignedEmployeeOnReply: boolean;
  notifyOnMessageFailure: boolean;
  optOutKeywords: string[];
  mockSimulateFailureRate?: number; // 0..1 optional testing control
  mockAutoDeliverDelaySeconds?: number;
  // Status flags (no secrets stored in Firestore!)
  webhookStatus: IntegrationStatus;
  integrationStatus: IntegrationStatus;
  lastWebhookVerifiedAt?: string;
  lastTemplateSyncAt?: string;
  lastIntegrationError?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface CrmLeadDocument {
  id: string;
  businessId: string;
  name: string;
  phone: string; // stored cleanly for legacy compatibility (10 digits or E.164)
  normalizedPhone: string; // canonical E.164 +91XXXXXXXXXX
  whatsappNumber: string; // canonical E.164 +91XXXXXXXXXX
  alternatePhone?: string;
  interestedBrand: string;
  interestedModel: string;
  budget: number;
  requirements?: string;
  remarks: string;
  source: LeadSource;
  status: LegacyLeadStatus;
  crmStatus: CrmLeadStatus;
  priority: LeadPriority;
  notes?: string;
  tags: string[];
  assignedTo?: string;
  assignedToName?: string;
  followUpDate?: string;
  followUpTime?: string;
  whatsappOptIn: boolean;
  consentSource?: ConsentSource;
  consentAt?: string;
  consentWithdrawnAt?: string;
  lastContactedAt?: string;
  lastInboundAt?: string;
  lastOutboundAt?: string;
  hasUnreadReply: boolean;
  unreadReplyCount: number;
  activeEnrollmentId?: string;
  automationPaused: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  history: Array<{
    timestamp: string;
    updatedBy: string;
    status: LegacyLeadStatus;
    notes: string;
  }>;
  inquiryPhotos?: string[];
  repairPhotos?: string[];
}

export const DEFAULT_OPT_OUT_KEYWORDS = [
  'stop',
  'unsubscribe',
  'not interested',
  'cancel',
  'બંધ કરો',
  'મેસેજ ન કરો',
];

export const CRM_TO_LEGACY_STATUS: Record<CrmLeadStatus, LegacyLeadStatus> = {
  new: 'new',
  contacted: 'follow_up',
  interested: 'interested',
  follow_up_required: 'follow_up',
  hot_lead: 'interested',
  negotiation: 'interested',
  converted: 'purchased',
  not_interested: 'lost',
  lost: 'lost',
  unsubscribed: 'lost',
};
