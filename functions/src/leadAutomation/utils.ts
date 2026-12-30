import * as crypto from 'crypto';
import {
  DEFAULT_OPT_OUT_KEYWORDS,
  DelayConfig,
  TemplateApprovalStatus,
  TemplateCategory,
  WhatsAppTemplate,
  AutomationSettings,
  DEFAULT_BUSINESS_ID,
} from './types';

/**
 * Normalizes an Indian (or E.164) mobile number into canonical international E.164 format.
 * Examples:
 *  - "98765 43210" -> "+919876543210"
 *  - "09876543210" -> "+919876543210"
 *  - "919876543210" -> "+919876543210"
 *  - "+91-9876543210" -> "+919876543210"
 *  - "+14155551234" -> "+14155551234"
 */
export function normalizeToE164(raw: string, defaultCountryCode = '+91'): string {
  if (!raw || typeof raw !== 'string') {
    throw new Error('Mobile number is required.');
  }
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  const ccDigits = defaultCountryCode.replace(/\D/g, '') || '91';

  if (digits.length === 10 && /^[6-9]/.test(digits) && ccDigits === '91') {
    return `+91${digits}`;
  }
  if (digits.length === 10 && !hasPlus) {
    return `+${ccDigits}${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0') && ccDigits === '91') {
    const rest = digits.slice(1);
    if (rest.length === 10) return `+91${rest}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && ccDigits === '91') {
    return `+${digits}`;
  }
  if (hasPlus && digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  if (digits.length >= 11 && digits.length <= 15) {
    return `+${digits}`;
  }
  throw new Error('Enter a valid mobile number (e.g. 10-digit Indian number or E.164 format).');
}

/**
 * Returns the local 10-digit suffix for compatibility with legacy app fields.
 */
export function toLegacyLocalPhone(normalizedE164: string): string {
  const digits = normalizedE164.replace(/\D/g, '');
  if (digits.startsWith('91') && digits.length === 12) {
    return digits.slice(2);
  }
  return digits.slice(-10);
}

/**
 * Safe Firestore document ID key for phone deduplication lock.
 */
export function buildPhoneIndexKey(normalizedE164: string): string {
  return normalizedE164.replace(/[^0-9]/g, '');
}

/**
 * Deterministic idempotency key for scheduled messages & workflow steps.
 * Guarantees repeated triggers/retries produce the exact same key.
 */
export function buildMessageIdempotencyKey(params: {
  businessId: string;
  leadId: string;
  enrollmentId?: string;
  workflowStepId?: string;
  campaignId?: string;
  customScope?: string;
}): string {
  const scope = params.campaignId
    ? `camp:${params.campaignId}`
    : params.enrollmentId && params.workflowStepId
    ? `wf:${params.enrollmentId}:${params.workflowStepId}`
    : params.customScope || 'manual';
  const raw = `${params.businessId}|${params.leadId}|${scope}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 40);
}

/**
 * Converts a local HH:mm wall clock in an IANA timezone to the next UTC Date occurrence.
 */
function getZonedDateParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = dtf.formatToParts(date);
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value || '0');
  const hour = get('hour');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: hour === 24 ? 0 : hour,
    minute: get('minute'),
    second: get('second'),
  };
}

/**
 * Computes the UTC offset in milliseconds for a timezone at a given UTC timestamp.
 */
function getTimeZoneOffsetMs(utcDate: Date, timeZone: string): number {
  const parts = getZonedDateParts(utcDate, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - utcDate.getTime();
}

/**
 * Converts a local date/time in `timeZone` to UTC epoch ms.
 */
export function zonedWallClockToUtcMs(
  year: number,
  month1Based: number,
  day: number,
  hour: number,
  minute: number,
  timeZone = 'Asia/Kolkata'
): number {
  const naiveUtc = Date.UTC(year, month1Based - 1, day, hour, minute, 0);
  const offset = getTimeZoneOffsetMs(new Date(naiveUtc), timeZone);
  return naiveUtc - offset;
}

/**
 * Calculates target execution timestamp (UTC ms) for a workflow delay step.
 */
export function computeDelayTargetMs(
  delay: DelayConfig | undefined,
  fromMs = Date.now(),
  timeZone = 'Asia/Kolkata'
): number {
  if (!delay) return fromMs;

  if (delay.unit === 'specific_datetime' && delay.specificDateTimeIso) {
    const parsed = Date.parse(delay.specificDateTimeIso);
    if (!Number.isNaN(parsed)) {
      return Math.max(fromMs, parsed);
    }
  }

  const amount = Math.max(0, Number(delay.amount || 0));
  if (delay.unit === 'minutes') {
    return fromMs + amount * 60 * 1000;
  }
  if (delay.unit === 'hours') {
    return fromMs + amount * 60 * 60 * 1000;
  }
  if (delay.unit === 'days') {
    if (delay.preferredTimeOfDay && /^\d{2}:\d{2}$/.test(delay.preferredTimeOfDay)) {
      const [h, m] = delay.preferredTimeOfDay.split(':').map(Number);
      const base = getZonedDateParts(new Date(fromMs), timeZone);
      const targetDay = new Date(Date.UTC(base.year, base.month - 1, base.day + amount));
      const candidate = zonedWallClockToUtcMs(
        targetDay.getUTCFullYear(),
        targetDay.getUTCMonth() + 1,
        targetDay.getUTCDate(),
        h,
        m,
        timeZone
      );
      return Math.max(fromMs + 60 * 1000, candidate);
    }
    return fromMs + amount * 24 * 60 * 60 * 1000;
  }
  return fromMs;
}

/**
 * If quiet hours are enabled and targetMs falls inside quiet hours in `timeZone`,
 * defers execution to the end of quiet hours (e.g. 09:00 Asia/Kolkata).
 */
export function adjustForQuietHours(
  targetMs: number,
  settings: Pick<AutomationSettings, 'quietHoursEnabled' | 'quietHoursStart' | 'quietHoursEnd' | 'timeZone'>
): number {
  if (!settings.quietHoursEnabled) return targetMs;
  const tz = settings.timeZone || 'Asia/Kolkata';
  const startMatch = /^(\d{2}):(\d{2})$/.exec(settings.quietHoursStart || '21:00');
  const endMatch = /^(\d{2}):(\d{2})$/.exec(settings.quietHoursEnd || '09:00');
  if (!startMatch || !endMatch) return targetMs;

  const startMin = Number(startMatch[1]) * 60 + Number(startMatch[2]);
  const endMin = Number(endMatch[1]) * 60 + Number(endMatch[2]);
  const parts = getZonedDateParts(new Date(targetMs), tz);
  const currentMin = parts.hour * 60 + parts.minute;

  const isOvernight = startMin > endMin;
  const inQuiet = isOvernight
    ? currentMin >= startMin || currentMin < endMin
    : currentMin >= startMin && currentMin < endMin;

  if (!inQuiet) return targetMs;

  let addDays = 0;
  if (isOvernight && currentMin >= startMin) {
    addDays = 1;
  }
  const dayDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + addDays));
  return zonedWallClockToUtcMs(
    dayDate.getUTCFullYear(),
    dayDate.getUTCMonth() + 1,
    dayDate.getUTCDate(),
    Number(endMatch[1]),
    Number(endMatch[2]),
    tz
  );
}

/**
 * Renders template body with dynamic lead/business variables.
 */
export function renderTemplateBody(
  body: string,
  variables: Record<string, string | number | undefined | null>
): { renderedText: string; missingVariables: string[] } {
  const missing: string[] = [];
  const renderedText = body.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const val = variables[key];
    if (val === undefined || val === null || String(val).trim() === '') {
      missing.push(key);
      return '';
    }
    return String(val).trim();
  });
  return {
    renderedText: renderedText.replace(/\n{3,}/g, '\n\n').trim(),
    missingVariables: Array.from(new Set(missing)),
  };
}

/**
 * Extracts {{variableName}} placeholders from a template body.
 */
export function extractTemplateVariables(body: string): string[] {
  const found = new Set<string>();
  const regex = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(body)) !== null) {
    found.add(match[1]);
  }
  return Array.from(found);
}

/**
 * Builds standard variable mapping for a lead + shop context.
 */
export function buildLeadTemplateVariables(params: {
  lead: {
    name?: string;
    interestedBrand?: string;
    interestedModel?: string;
    budget?: number;
    assignedToName?: string;
  };
  shopName?: string;
  customVariables?: Record<string, string>;
}): Record<string, string> {
  const budgetValue = Number(params.lead.budget || 0);
  const formattedBudget = budgetValue > 0 ? `₹${budgetValue.toLocaleString('en-IN')}` : 'your budget';
  return {
    customerName: params.lead.name || 'Customer',
    mobileModel: params.lead.interestedModel || 'smartphone',
    brandName: params.lead.interestedBrand || 'leading brands',
    budget: formattedBudget,
    shopName: params.shopName || 'Parth Mobile Care',
    employeeName: params.lead.assignedToName || 'our team',
    ...(params.customVariables || {}),
  };
}

/**
 * Detects whether an incoming customer text matches any configured opt-out phrase.
 * Supports English and Gujarati opt-out phrases.
 */
export function detectOptOutKeyword(
  incomingText: string,
  configuredKeywords: string[] = DEFAULT_OPT_OUT_KEYWORDS
): string | null {
  if (!incomingText || typeof incomingText !== 'string') return null;
  const normalized = incomingText.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return null;

  const list = configuredKeywords.length > 0 ? configuredKeywords : DEFAULT_OPT_OUT_KEYWORDS;
  for (const phrase of list) {
    const cleanPhrase = String(phrase || '').trim().toLowerCase();
    if (!cleanPhrase) continue;
    if (normalized === cleanPhrase) return phrase;
    // Word-boundary check for ASCII keywords; substring check for Indic scripts / multi-word phrases
    if (/^[a-z0-9\s]+$/i.test(cleanPhrase)) {
      const escaped = cleanPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(^|\\b)${escaped}(\\b|$)`, 'i').test(normalized)) {
        return phrase;
      }
    } else if (normalized.includes(cleanPhrase)) {
      return phrase;
    }
  }
  return null;
}

/**
 * Bounded exponential backoff for temporary WhatsApp provider failures.
 */
export function computeRetryBackoffMs(attempt: number, baseMs = 60_000, maxMs = 30 * 60_000): number {
  const safeAttempt = Math.max(1, attempt);
  const exp = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt - 1));
  const jitter = Math.floor(Math.random() * 5_000);
  return Math.min(maxMs, exp + jitter);
}

/**
 * Determines whether a template is eligible to be sent automatically in the active provider mode.
 * In `mock` mode, draft templates are allowed for testing.
 * In `meta` (production) mode, ONLY Meta-approved templates with a metaTemplateName/Id are eligible.
 */
export function isTemplateEligibleForSend(
  template: Pick<WhatsAppTemplate, 'approvalStatus' | 'isMockDraft' | 'metaTemplateName' | 'metaTemplateId'>,
  provider: 'mock' | 'meta'
): { eligible: boolean; reason?: string } {
  if (provider === 'mock') {
    return { eligible: true };
  }
  if (template.approvalStatus !== 'approved') {
    return {
      eligible: false,
      reason: `Template status is '${template.approvalStatus}'. Only Meta-approved templates can be sent in official mode.`,
    };
  }
  if (template.isMockDraft || (!template.metaTemplateName && !template.metaTemplateId)) {
    return {
      eligible: false,
      reason: 'Template is a local draft without a verified Meta template name/ID.',
    };
  }
  return { eligible: true };
}

/**
 * Validates whether a customer is currently within the 24-hour Meta customer service window
 * for free-form session messages.
 */
export function isWithin24HourServiceWindow(lastInboundAtIso?: string | null, nowMs = Date.now()): boolean {
  if (!lastInboundAtIso) return false;
  const parsed = Date.parse(lastInboundAtIso);
  if (Number.isNaN(parsed)) return false;
  return nowMs - parsed <= 24 * 60 * 60 * 1000;
}

/**
 * Verifies Meta X-Hub-Signature-256 HMAC header against raw webhook payload bytes.
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const expectedPrefix = 'sha256=';
  if (!signatureHeader.startsWith(expectedPrefix)) return false;
  const providedSig = signatureHeader.slice(expectedPrefix.length);
  const computedSig = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(computedSig, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Returns conservative default AutomationSettings (Mock Mode ON by default).
 */
export function getDefaultAutomationSettings(businessId = DEFAULT_BUSINESS_ID): AutomationSettings {
  return {
    id: 'default',
    businessId,
    automationEnabled: true,
    provider: 'mock',
    businessDisplayName: 'Parth Mobile Care',
    defaultCountryCode: '+91',
    timeZone: 'Asia/Kolkata',
    businessHoursStart: '10:00',
    businessHoursEnd: '21:00',
    quietHoursEnabled: true,
    quietHoursStart: '21:00',
    quietHoursEnd: '09:00',
    defaultFollowUpDelayMinutes: 5,
    stopOnReply: true,
    stopOnConversion: true,
    maxPromotionalPerLeadPerDay: 2,
    maxPromotionalPerLeadPerWeek: 5,
    notifyAssignedEmployeeOnReply: true,
    notifyOnMessageFailure: true,
    optOutKeywords: [...DEFAULT_OPT_OUT_KEYWORDS],
    mockSimulateFailureRate: 0,
    mockAutoDeliverDelaySeconds: 1,
    webhookStatus: 'mock_mode',
    integrationStatus: 'mock_mode',
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Seed mock draft templates (explicitly flagged as drafts, NOT Meta-approved).
 */
export function getSeedMockTemplates(businessId = DEFAULT_BUSINESS_ID, createdBy = 'system'): WhatsAppTemplate[] {
  const now = new Date().toISOString();
  const base = (
    id: string,
    name: string,
    category: TemplateCategory,
    body: string,
    variables: string[],
    approvalStatus: TemplateApprovalStatus = 'draft',
    footer = 'Reply STOP to unsubscribe'
  ): WhatsAppTemplate => ({
    id,
    businessId,
    name,
    category,
    language: 'en',
    header: 'Parth Mobile Care',
    body,
    footer,
    variables,
    variableFieldMap: {
      customerName: 'name',
      mobileModel: 'interestedModel',
      brandName: 'interestedBrand',
      budget: 'budget',
      shopName: 'shopName',
      employeeName: 'assignedToName',
    },
    buttons: [],
    approvalStatus,
    isMockDraft: true,
    createdAt: now,
    updatedAt: now,
    createdBy,
  });

  return [
    base(
      'tpl_welcome_draft',
      'Welcome Message',
      'UTILITY',
      'Hello {{customerName}} 👋\n\nThank you for your interest in {{mobileModel}} at Parth Mobile Care.\n\nOur team will be happy to help you find the right smartphone within your budget.',
      ['customerName', 'mobileModel'],
      'draft'
    ),
    base(
      'tpl_followup_draft',
      'Follow-up Message',
      'MARKETING',
      'Hello {{customerName}}!\n\nAre you still looking for {{mobileModel}}?\n\nLet us know if you would like more information about available options.',
      ['customerName', 'mobileModel'],
      'draft'
    ),
    base(
      'tpl_new_stock_draft',
      'New Stock Message',
      'MARKETING',
      'Good news, {{customerName}}!\n\nWe have new smartphone options available within your budget.\n\nContact Parth Mobile Care for more details.',
      ['customerName'],
      'draft'
    ),
    base(
      'tpl_appointment_draft',
      'Appointment Reminder',
      'UTILITY',
      'Hello {{customerName}},\n\nThis is a friendly reminder about your scheduled visit to Parth Mobile Care.\n\nWe look forward to assisting you.',
      ['customerName'],
      'draft'
    ),
  ];
}

/**
 * Truncates message preview so minimal customer text is retained in Firestore history.
 */
export function buildSafeMessagePreview(text: string, maxLen = 280): string {
  const clean = String(text || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3)}...`;
}

/**
 * Safe CSV cell escaping against formula injection (=, +, -, @).
 */
export function sanitizeCsvValue(raw: string | number | null | undefined): string {
  const s = String(raw ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}
