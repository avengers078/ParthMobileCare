import * as crypto from 'crypto';
import {
  adjustForQuietHours,
  buildLeadTemplateVariables,
  buildMessageIdempotencyKey,
  computeDelayTargetMs,
  computeRetryBackoffMs,
  detectOptOutKeyword,
  extractTemplateVariables,
  isTemplateEligibleForSend,
  isWithin24HourServiceWindow,
  normalizeToE164,
  renderTemplateBody,
  sanitizeCsvValue,
  toLegacyLocalPhone,
  verifyMetaWebhookSignature,
} from '../leadAutomation/utils';
import { MockWhatsAppProvider, MetaWhatsAppCloudProvider } from '../leadAutomation/whatsappProvider';
import { filterLeadsForCampaign } from '../leadAutomation/engine';
import { CrmLeadDocument } from '../leadAutomation/types';

describe('Lead Automation Utils', () => {
  test('normalizes Indian mobile numbers into E.164 format', () => {
    expect(normalizeToE164('9876543210')).toBe('+919876543210');
    expect(normalizeToE164('98765 43210')).toBe('+919876543210');
    expect(normalizeToE164('09876543210')).toBe('+919876543210');
    expect(normalizeToE164('919876543210')).toBe('+919876543210');
    expect(normalizeToE164('+91-98765-43210')).toBe('+919876543210');
    expect(toLegacyLocalPhone('+919876543210')).toBe('9876543210');
    expect(() => normalizeToE164('1234')).toThrow();
  });

  test('builds deterministic idempotency keys', () => {
    const k1 = buildMessageIdempotencyKey({
      businessId: 'parth_mobile_care',
      leadId: 'lead_1',
      enrollmentId: 'enr_1',
      workflowStepId: 'step_send_1',
    });
    const k2 = buildMessageIdempotencyKey({
      businessId: 'parth_mobile_care',
      leadId: 'lead_1',
      enrollmentId: 'enr_1',
      workflowStepId: 'step_send_1',
    });
    const k3 = buildMessageIdempotencyKey({
      businessId: 'parth_mobile_care',
      leadId: 'lead_1',
      enrollmentId: 'enr_1',
      workflowStepId: 'step_send_2',
    });
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
  });

  test('computes delay targets for minutes, hours, days, and specific datetime', () => {
    const base = Date.UTC(2026, 11, 29, 5, 0, 0); // 10:30 IST
    expect(computeDelayTargetMs({ unit: 'minutes', amount: 5 }, base)).toBe(base + 5 * 60_000);
    expect(computeDelayTargetMs({ unit: 'hours', amount: 2 }, base)).toBe(base + 2 * 3_600_000);
    expect(computeDelayTargetMs({ unit: 'days', amount: 3 }, base)).toBe(base + 3 * 86_400_000);
    const exactIso = '2026-12-30T10:00:00+05:30';
    expect(computeDelayTargetMs({ unit: 'specific_datetime', specificDateTimeIso: exactIso }, base)).toBe(
      Date.parse(exactIso)
    );
  });

  test('defers messages scheduled inside quiet hours to end of quiet hours', () => {
    // 23:00 IST (17:30 UTC) falls inside 21:00–09:00 quiet hours
    const nightUtc = Date.UTC(2026, 11, 29, 17, 30, 0);
    const adjusted = adjustForQuietHours(nightUtc, {
      quietHoursEnabled: true,
      quietHoursStart: '21:00',
      quietHoursEnd: '09:00',
      timeZone: 'Asia/Kolkata',
    });
    expect(adjusted).toBeGreaterThan(nightUtc);
    // 09:00 IST next day is 03:30 UTC
    expect(new Date(adjusted).toISOString()).toBe('2026-12-30T03:30:00.000Z');
  });

  test('detects opt-out keywords in English and Gujarati', () => {
    expect(detectOptOutKeyword('STOP')).toBeTruthy();
    expect(detectOptOutKeyword('Please unsubscribe me')).toBeTruthy();
    expect(detectOptOutKeyword('Not interested anymore')).toBeTruthy();
    expect(detectOptOutKeyword('બંધ કરો')).toBeTruthy();
    expect(detectOptOutKeyword('મેસેજ ન કરો')).toBeTruthy();
    expect(detectOptOutKeyword('Yes please send me price list')).toBeNull();
  });

  test('renders templates and enforces Meta approval eligibility rules', () => {
    const vars = buildLeadTemplateVariables({
      lead: { name: 'Ramesh', interestedModel: 'iPhone 16', budget: 75000 },
      shopName: 'Parth Mobile Care',
    });
    const rendered = renderTemplateBody('Hello {{customerName}}, interested in {{mobileModel}} ({{budget}})?', vars);
    expect(rendered.missingVariables).toEqual([]);
    expect(rendered.renderedText).toContain('Ramesh');
    expect(rendered.renderedText).toContain('iPhone 16');
    expect(extractTemplateVariables('Hi {{customerName}} - {{mobileModel}}')).toEqual(['customerName', 'mobileModel']);

    expect(
      isTemplateEligibleForSend({ approvalStatus: 'draft', isMockDraft: true }, 'mock').eligible
    ).toBe(true);
    expect(
      isTemplateEligibleForSend({ approvalStatus: 'draft', isMockDraft: true }, 'meta').eligible
    ).toBe(false);
    expect(
      isTemplateEligibleForSend(
        { approvalStatus: 'approved', isMockDraft: false, metaTemplateName: 'welcome_v1' },
        'meta'
      ).eligible
    ).toBe(true);
  });

  test('verifies Meta webhook X-Hub-Signature-256 HMAC signatures', () => {
    const body = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account' }));
    const secret = 'test_app_secret';
    const goodSig = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
    expect(verifyMetaWebhookSignature(body, goodSig, secret)).toBe(true);
    expect(verifyMetaWebhookSignature(body, 'sha256=deadbeef', secret)).toBe(false);
    expect(verifyMetaWebhookSignature(body, undefined, secret)).toBe(false);
  });

  test('validates 24h customer service window & CSV formula injection protection', () => {
    const now = Date.now();
    expect(isWithin24HourServiceWindow(new Date(now - 2 * 3_600_000).toISOString(), now)).toBe(true);
    expect(isWithin24HourServiceWindow(new Date(now - 25 * 3_600_000).toISOString(), now)).toBe(false);
    expect(sanitizeCsvValue('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
  });

  test('computes bounded exponential backoff', () => {
    const b1 = computeRetryBackoffMs(1, 60_000, 1_800_000);
    const b2 = computeRetryBackoffMs(2, 60_000, 1_800_000);
    expect(b1).toBeGreaterThanOrEqual(60_000);
    expect(b2).toBeGreaterThanOrEqual(120_000);
    expect(computeRetryBackoffMs(10, 60_000, 300_000)).toBeLessThanOrEqual(300_000);
  });
});

describe('WhatsApp Providers', () => {
  test('MockWhatsAppProvider simulates success, temporary failure, and permanent failure', async () => {
    const mock = new MockWhatsAppProvider();
    expect((await mock.checkStatus()).status).toBe('mock_mode');

    const ok = await mock.sendTemplateMessage({
      toPhoneE164: '+919876543210',
      metaTemplateName: 'tpl_welcome_draft',
      language: 'en',
      bodyParameters: ['Ramesh'],
      idempotencyKey: 'key_1',
      renderedPreview: 'Hello Ramesh',
    });
    expect(ok.success).toBe(true);
    expect(ok.isSimulated).toBe(true);
    expect(ok.providerMessageId).toMatch(/^mock_wamid\./);

    const tempFail = await mock.sendTemplateMessage({
      toPhoneE164: '+919876543210',
      metaTemplateName: 'tpl_welcome_draft',
      language: 'en',
      bodyParameters: ['Ramesh'],
      idempotencyKey: 'key_2',
      renderedPreview: 'Hello Ramesh',
      simulateFailureMode: 'temporary',
    });
    expect(tempFail.success).toBe(false);
    expect(tempFail.isPermanentFailure).toBe(false);

    const permFail = await mock.sendTemplateMessage({
      toPhoneE164: '+919876543210',
      metaTemplateName: 'tpl_welcome_draft',
      language: 'en',
      bodyParameters: ['Ramesh'],
      idempotencyKey: 'key_3',
      renderedPreview: 'Hello Ramesh',
      simulateFailureMode: 'permanent',
    });
    expect(permFail.success).toBe(false);
    expect(permFail.isPermanentFailure).toBe(true);
  });

  test('MetaWhatsAppCloudProvider reports not_configured when credentials missing', async () => {
    const meta = new MetaWhatsAppCloudProvider({ accessToken: '', phoneNumberId: '' });
    const status = await meta.checkStatus();
    expect(status.status).toBe('not_configured');
  });
});

describe('Campaign Audience Filtering', () => {
  const sampleLead = (overrides: Partial<CrmLeadDocument>): CrmLeadDocument => ({
    id: 'l1',
    businessId: 'parth_mobile_care',
    name: 'Test',
    phone: '9876543210',
    normalizedPhone: '+919876543210',
    whatsappNumber: '+919876543210',
    interestedBrand: 'Samsung',
    interestedModel: 'S24',
    budget: 50000,
    remarks: '',
    source: 'walk_in',
    status: 'interested',
    crmStatus: 'interested',
    priority: 'high',
    tags: ['vip'],
    whatsappOptIn: true,
    hasUnreadReply: false,
    unreadReplyCount: 0,
    automationPaused: false,
    createdBy: 'u1',
    createdByName: 'Staff',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    history: [],
    ...overrides,
  });

  test('excludes unsubscribed and non-opted-in leads', () => {
    const leads = [
      sampleLead({ id: 'opted_in' }),
      sampleLead({ id: 'no_consent', whatsappOptIn: false }),
      sampleLead({ id: 'unsub', crmStatus: 'unsubscribed', whatsappOptIn: false }),
      sampleLead({ id: 'low_budget', budget: 10000 }),
    ];

    const filtered = filterLeadsForCampaign(leads, {
      excludeUnsubscribed: true,
      requireOptIn: true,
      minBudget: 25000,
      brands: ['Samsung'],
    });
    expect(filtered.map(l => l.id)).toEqual(['opted_in']);
  });
});
