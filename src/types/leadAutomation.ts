export const DEFAULT_BUSINESS_ID = 'parth_mobile_care';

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
export type TemplateApprovalStatus = 'draft' | 'pending_review' | 'approved' | 'rejected' | 'paused' | 'disabled';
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

export type CampaignStatus = 'draft' | 'scheduled' | 'running' | 'paused' | 'completed' | 'cancelled';

export interface DelayConfig {
  unit: DelayUnit;
  amount?: number;
  specificDateTimeIso?: string;
  preferredTimeOfDay?: string;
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
  delay?: DelayConfig;
  templateId?: string;
  messageCategory?: TemplateCategory;
  condition?: ConditionConfig;
  targetStatus?: CrmLeadStatus;
  tag?: string;
  employeeId?: string;
  employeeName?: string;
  notificationTitle?: string;
  notificationBody?: string;
  reminderOffsetHours?: number;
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

export interface WhatsAppTemplate {
  id: string;
  businessId: string;
  name: string;
  metaTemplateName?: string;
  metaTemplateId?: string;
  category: TemplateCategory;
  language: string;
  header?: string;
  body: string;
  footer?: string;
  variables: string[];
  variableFieldMap: Record<string, string>;
  buttons?: Array<{ type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER'; text: string; value?: string }>;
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
  recipientPhone: string;
  workflowId?: string;
  enrollmentId?: string;
  workflowStepId?: string;
  campaignId?: string;
  templateId: string;
  templateName?: string;
  messageCategory: TemplateCategory;
  renderedPreview: string;
  provider: WhatsAppProviderType;
  scheduledAt: string;
  scheduledAtMs: number;
  cloudTaskEnqueued?: boolean;
  cloudTaskWindowDeferred?: boolean;
  status: MessageStatus;
  attempts: number;
  maxAttempts: number;
  idempotencyKey: string;
  providerMessageId?: string;
  failureReason?: string;
  failureCode?: string;
  isPermanentFailure?: boolean;
  createdAt: string;
  processedAt?: string;
  cancelledAt?: string;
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
  messagePreview: string;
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
  scheduledAt: string;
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
}

export interface LeadActivity {
  id: string;
  businessId: string;
  leadId: string;
  type: string;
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
  defaultCountryCode: string;
  timeZone: string;
  businessHoursStart: string;
  businessHoursEnd: string;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  defaultFollowUpDelayMinutes: number;
  stopOnReply: boolean;
  stopOnConversion: boolean;
  maxPromotionalPerLeadPerDay: number;
  maxPromotionalPerLeadPerWeek: number;
  defaultWorkflowId?: string;
  notifyAssignedEmployeeOnReply: boolean;
  notifyOnMessageFailure: boolean;
  optOutKeywords: string[];
  mockSimulateFailureRate?: number;
  mockAutoDeliverDelaySeconds?: number;
  webhookStatus: IntegrationStatus;
  integrationStatus: IntegrationStatus;
  lastWebhookVerifiedAt?: string;
  lastTemplateSyncAt?: string;
  lastIntegrationError?: string;
  updatedAt: string;
}

export interface CrmLead {
  id: string;
  businessId?: string;
  name: string;
  phone: string;
  normalizedPhone?: string;
  whatsappNumber?: string;
  alternatePhone?: string;
  interestedBrand: string;
  interestedModel: string;
  budget: number;
  requirements?: string;
  remarks: string;
  notes?: string;
  source?: LeadSource;
  status: 'new' | 'follow_up' | 'interested' | 'purchased' | 'lost';
  crmStatus?: CrmLeadStatus;
  priority?: LeadPriority;
  tags?: string[];
  assignedTo?: string;
  assignedToName?: string;
  followUpDate?: string;
  followUpTime?: string;
  whatsappOptIn?: boolean;
  consentSource?: ConsentSource;
  consentAt?: string;
  consentWithdrawnAt?: string;
  lastContactedAt?: string;
  lastInboundAt?: string;
  lastOutboundAt?: string;
  hasUnreadReply?: boolean;
  unreadReplyCount?: number;
  activeEnrollmentId?: string;
  automationPaused?: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeadAnalyticsSummary {
  totalLeads: number;
  newToday: number;
  interestedLeads: number;
  hotLeads: number;
  pendingFollowUps: number;
  scheduledMessages: number;
  messagesSent: number;
  messagesDelivered: number;
  messagesRead: number;
  customerReplies: number;
  convertedLeads: number;
  conversionRate: number;
  failedMessages: number;
  activeWorkflows: number;
  optedInLeads: number;
  activeCampaigns: number;
  byStatus: Record<string, number>;
  bySource: Record<string, number>;
  rangeDays: number;
  generatedAt: string;
}

export const LEAD_SOURCES: Array<{ value: LeadSource; label: string }> = [
  { value: 'walk_in', label: 'Walk-in' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'advertisement', label: 'Advertisement' },
  { value: 'referral', label: 'Referral' },
  { value: 'website', label: 'Website' },
  { value: 'manual_entry', label: 'Manual entry' },
  { value: 'other', label: 'Other' },
];

export const CRM_LEAD_STATUSES: Array<{ value: CrmLeadStatus; label: string }> = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'interested', label: 'Interested' },
  { value: 'follow_up_required', label: 'Follow-up Required' },
  { value: 'hot_lead', label: 'Hot Lead' },
  { value: 'negotiation', label: 'Negotiation' },
  { value: 'converted', label: 'Converted' },
  { value: 'not_interested', label: 'Not Interested' },
  { value: 'lost', label: 'Lost' },
  { value: 'unsubscribed', label: 'Unsubscribed' },
];

export const LEAD_PRIORITIES: Array<{ value: LeadPriority; label: string }> = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];

export const CONSENT_SOURCES: Array<{ value: ConsentSource; label: string }> = [
  { value: 'in_store_verbal', label: 'In-store verbal consent' },
  { value: 'in_store_form', label: 'In-store written form' },
  { value: 'whatsapp_inbound', label: 'Customer WhatsApp message' },
  { value: 'website_form', label: 'Website opt-in form' },
  { value: 'instagram_dm', label: 'Instagram DM consent' },
  { value: 'manual_verified', label: 'Manually verified opt-in' },
  { value: 'other', label: 'Other' },
];

export const WORKFLOW_TRIGGERS: Array<{ value: WorkflowTriggerType; label: string }> = [
  { value: 'new_lead_created', label: 'New lead created' },
  { value: 'lead_manually_added', label: 'Lead manually added' },
  { value: 'lead_status_changed', label: 'Lead status changed' },
  { value: 'lead_marked_interested', label: 'Lead marked interested' },
  { value: 'lead_marked_hot', label: 'Lead marked hot' },
  { value: 'lead_assigned', label: 'Lead assigned to employee' },
  { value: 'tag_added', label: 'Tag added' },
  { value: 'scheduled_date_reached', label: 'Scheduled date reached' },
  { value: 'manual_enrollment', label: 'Manual workflow enrollment' },
  { value: 'campaign_enrollment', label: 'Approved campaign enrollment' },
];

export const CAMPAIGN_TYPES: Array<{ value: CampaignType; label: string }> = [
  { value: 'new_mobile_launch', label: 'New mobile launch' },
  { value: 'festival_offers', label: 'Festival offers' },
  { value: 'new_stock_arrival', label: 'New stock arrival' },
  { value: 'exchange_offers', label: 'Exchange offers' },
  { value: 'accessories_offers', label: 'Accessories offers' },
  { value: 'repair_follow_up', label: 'Repair follow-up' },
  { value: 'customer_re_engagement', label: 'Customer re-engagement' },
  { value: 'budget_phone_recommendations', label: 'Budget phone recommendations' },
  { value: 'seasonal_promotions', label: 'Seasonal promotions' },
];

export const TEMPLATE_VARIABLES = [
  { key: 'customerName', label: 'Customer Name', field: 'name' },
  { key: 'mobileModel', label: 'Mobile Model', field: 'interestedModel' },
  { key: 'brandName', label: 'Brand Name', field: 'interestedBrand' },
  { key: 'budget', label: 'Budget', field: 'budget' },
  { key: 'shopName', label: 'Shop Name', field: 'shopName' },
  { key: 'employeeName', label: 'Employee Name', field: 'assignedToName' },
] as const;

export function getEffectiveCrmStatus(lead: Partial<CrmLead>): CrmLeadStatus {
  if (lead.crmStatus) return lead.crmStatus;
  if (lead.status === 'follow_up') return 'follow_up_required';
  if (lead.status === 'interested') return 'interested';
  if (lead.status === 'purchased') return 'converted';
  if (lead.status === 'lost') return 'lost';
  return 'new';
}

export function normalizeIndianPhoneClient(raw: string, defaultCountryCode = '+91'): string {
  const trimmed = String(raw || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  const cc = defaultCountryCode.replace(/\D/g, '') || '91';
  if (digits.length === 10) return `+${cc}${digits}`;
  if (digits.length === 11 && digits.startsWith('0') && cc === '91') return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91') && cc === '91') return `+${digits}`;
  if (trimmed.startsWith('+') && digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  return '';
}

export function renderTemplatePreview(
  body: string,
  vars: Record<string, string | number | undefined>
): string {
  return String(body || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k) => {
    const v = vars[k];
    return v !== undefined && v !== null && String(v).trim() !== '' ? String(v).trim() : `{{${k}}}`;
  });
}

export function extractTemplateVariablesClient(body: string): string[] {
  const set = new Set<string>();
  const re = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(body || ''))) !== null) set.add(m[1]);
  return Array.from(set);
}
