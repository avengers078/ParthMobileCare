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
exports.normalizeToE164 = normalizeToE164;
exports.toLegacyLocalPhone = toLegacyLocalPhone;
exports.buildPhoneIndexKey = buildPhoneIndexKey;
exports.buildMessageIdempotencyKey = buildMessageIdempotencyKey;
exports.zonedWallClockToUtcMs = zonedWallClockToUtcMs;
exports.computeDelayTargetMs = computeDelayTargetMs;
exports.adjustForQuietHours = adjustForQuietHours;
exports.renderTemplateBody = renderTemplateBody;
exports.extractTemplateVariables = extractTemplateVariables;
exports.buildLeadTemplateVariables = buildLeadTemplateVariables;
exports.detectOptOutKeyword = detectOptOutKeyword;
exports.computeRetryBackoffMs = computeRetryBackoffMs;
exports.isTemplateEligibleForSend = isTemplateEligibleForSend;
exports.isWithin24HourServiceWindow = isWithin24HourServiceWindow;
exports.verifyMetaWebhookSignature = verifyMetaWebhookSignature;
exports.getDefaultAutomationSettings = getDefaultAutomationSettings;
exports.getSeedMockTemplates = getSeedMockTemplates;
exports.buildSafeMessagePreview = buildSafeMessagePreview;
exports.sanitizeCsvValue = sanitizeCsvValue;
const crypto = __importStar(require("crypto"));
const types_1 = require("./types");
/**
 * Normalizes an Indian (or E.164) mobile number into canonical international E.164 format.
 * Examples:
 *  - "98765 43210" -> "+919876543210"
 *  - "09876543210" -> "+919876543210"
 *  - "919876543210" -> "+919876543210"
 *  - "+91-9876543210" -> "+919876543210"
 *  - "+14155551234" -> "+14155551234"
 */
function normalizeToE164(raw, defaultCountryCode = '+91') {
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
        if (rest.length === 10)
            return `+91${rest}`;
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
function toLegacyLocalPhone(normalizedE164) {
    const digits = normalizedE164.replace(/\D/g, '');
    if (digits.startsWith('91') && digits.length === 12) {
        return digits.slice(2);
    }
    return digits.slice(-10);
}
/**
 * Safe Firestore document ID key for phone deduplication lock.
 */
function buildPhoneIndexKey(normalizedE164) {
    return normalizedE164.replace(/[^0-9]/g, '');
}
/**
 * Deterministic idempotency key for scheduled messages & workflow steps.
 * Guarantees repeated triggers/retries produce the exact same key.
 */
function buildMessageIdempotencyKey(params) {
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
function getZonedDateParts(date, timeZone) {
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
    const get = (type) => Number(parts.find(p => p.type === type)?.value || '0');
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
function getTimeZoneOffsetMs(utcDate, timeZone) {
    const parts = getZonedDateParts(utcDate, timeZone);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return asUtc - utcDate.getTime();
}
/**
 * Converts a local date/time in `timeZone` to UTC epoch ms.
 */
function zonedWallClockToUtcMs(year, month1Based, day, hour, minute, timeZone = 'Asia/Kolkata') {
    const naiveUtc = Date.UTC(year, month1Based - 1, day, hour, minute, 0);
    const offset = getTimeZoneOffsetMs(new Date(naiveUtc), timeZone);
    return naiveUtc - offset;
}
/**
 * Calculates target execution timestamp (UTC ms) for a workflow delay step.
 */
function computeDelayTargetMs(delay, fromMs = Date.now(), timeZone = 'Asia/Kolkata') {
    if (!delay)
        return fromMs;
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
            const candidate = zonedWallClockToUtcMs(targetDay.getUTCFullYear(), targetDay.getUTCMonth() + 1, targetDay.getUTCDate(), h, m, timeZone);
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
function adjustForQuietHours(targetMs, settings) {
    if (!settings.quietHoursEnabled)
        return targetMs;
    const tz = settings.timeZone || 'Asia/Kolkata';
    const startMatch = /^(\d{2}):(\d{2})$/.exec(settings.quietHoursStart || '21:00');
    const endMatch = /^(\d{2}):(\d{2})$/.exec(settings.quietHoursEnd || '09:00');
    if (!startMatch || !endMatch)
        return targetMs;
    const startMin = Number(startMatch[1]) * 60 + Number(startMatch[2]);
    const endMin = Number(endMatch[1]) * 60 + Number(endMatch[2]);
    const parts = getZonedDateParts(new Date(targetMs), tz);
    const currentMin = parts.hour * 60 + parts.minute;
    const isOvernight = startMin > endMin;
    const inQuiet = isOvernight
        ? currentMin >= startMin || currentMin < endMin
        : currentMin >= startMin && currentMin < endMin;
    if (!inQuiet)
        return targetMs;
    let addDays = 0;
    if (isOvernight && currentMin >= startMin) {
        addDays = 1;
    }
    const dayDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + addDays));
    return zonedWallClockToUtcMs(dayDate.getUTCFullYear(), dayDate.getUTCMonth() + 1, dayDate.getUTCDate(), Number(endMatch[1]), Number(endMatch[2]), tz);
}
/**
 * Renders template body with dynamic lead/business variables.
 */
function renderTemplateBody(body, variables) {
    const missing = [];
    const renderedText = body.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => {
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
function extractTemplateVariables(body) {
    const found = new Set();
    const regex = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
    let match;
    while ((match = regex.exec(body)) !== null) {
        found.add(match[1]);
    }
    return Array.from(found);
}
/**
 * Builds standard variable mapping for a lead + shop context.
 */
function buildLeadTemplateVariables(params) {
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
function detectOptOutKeyword(incomingText, configuredKeywords = types_1.DEFAULT_OPT_OUT_KEYWORDS) {
    if (!incomingText || typeof incomingText !== 'string')
        return null;
    const normalized = incomingText.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!normalized)
        return null;
    const list = configuredKeywords.length > 0 ? configuredKeywords : types_1.DEFAULT_OPT_OUT_KEYWORDS;
    for (const phrase of list) {
        const cleanPhrase = String(phrase || '').trim().toLowerCase();
        if (!cleanPhrase)
            continue;
        if (normalized === cleanPhrase)
            return phrase;
        // Word-boundary check for ASCII keywords; substring check for Indic scripts / multi-word phrases
        if (/^[a-z0-9\s]+$/i.test(cleanPhrase)) {
            const escaped = cleanPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            if (new RegExp(`(^|\\b)${escaped}(\\b|$)`, 'i').test(normalized)) {
                return phrase;
            }
        }
        else if (normalized.includes(cleanPhrase)) {
            return phrase;
        }
    }
    return null;
}
/**
 * Bounded exponential backoff for temporary WhatsApp provider failures.
 */
function computeRetryBackoffMs(attempt, baseMs = 60_000, maxMs = 30 * 60_000) {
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
function isTemplateEligibleForSend(template, provider) {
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
function isWithin24HourServiceWindow(lastInboundAtIso, nowMs = Date.now()) {
    if (!lastInboundAtIso)
        return false;
    const parsed = Date.parse(lastInboundAtIso);
    if (Number.isNaN(parsed))
        return false;
    return nowMs - parsed <= 24 * 60 * 60 * 1000;
}
/**
 * Verifies Meta X-Hub-Signature-256 HMAC header against raw webhook payload bytes.
 */
function verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret) {
    if (!signatureHeader || !appSecret)
        return false;
    const expectedPrefix = 'sha256=';
    if (!signatureHeader.startsWith(expectedPrefix))
        return false;
    const providedSig = signatureHeader.slice(expectedPrefix.length);
    const computedSig = crypto
        .createHmac('sha256', appSecret)
        .update(rawBody)
        .digest('hex');
    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(computedSig, 'utf8');
    if (a.length !== b.length)
        return false;
    return crypto.timingSafeEqual(a, b);
}
/**
 * Returns conservative default AutomationSettings (Mock Mode ON by default).
 */
function getDefaultAutomationSettings(businessId = types_1.DEFAULT_BUSINESS_ID) {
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
        optOutKeywords: [...types_1.DEFAULT_OPT_OUT_KEYWORDS],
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
function getSeedMockTemplates(businessId = types_1.DEFAULT_BUSINESS_ID, createdBy = 'system') {
    const now = new Date().toISOString();
    const base = (id, name, category, body, variables, approvalStatus = 'draft', footer = 'Reply STOP to unsubscribe') => ({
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
        base('tpl_welcome_draft', 'Welcome Message', 'UTILITY', 'Hello {{customerName}} 👋\n\nThank you for your interest in {{mobileModel}} at Parth Mobile Care.\n\nOur team will be happy to help you find the right smartphone within your budget.', ['customerName', 'mobileModel'], 'draft'),
        base('tpl_followup_draft', 'Follow-up Message', 'MARKETING', 'Hello {{customerName}}!\n\nAre you still looking for {{mobileModel}}?\n\nLet us know if you would like more information about available options.', ['customerName', 'mobileModel'], 'draft'),
        base('tpl_new_stock_draft', 'New Stock Message', 'MARKETING', 'Good news, {{customerName}}!\n\nWe have new smartphone options available within your budget.\n\nContact Parth Mobile Care for more details.', ['customerName'], 'draft'),
        base('tpl_appointment_draft', 'Appointment Reminder', 'UTILITY', 'Hello {{customerName}},\n\nThis is a friendly reminder about your scheduled visit to Parth Mobile Care.\n\nWe look forward to assisting you.', ['customerName'], 'draft'),
    ];
}
/**
 * Truncates message preview so minimal customer text is retained in Firestore history.
 */
function buildSafeMessagePreview(text, maxLen = 280) {
    const clean = String(text || '').trim();
    if (clean.length <= maxLen)
        return clean;
    return `${clean.slice(0, maxLen - 3)}...`;
}
/**
 * Safe CSV cell escaping against formula injection (=, +, -, @).
 */
function sanitizeCsvValue(raw) {
    const s = String(raw ?? '');
    const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    if (/[",\n\r]/.test(neutralized)) {
        return `"${neutralized.replace(/"/g, '""')}"`;
    }
    return neutralized;
}
//# sourceMappingURL=utils.js.map