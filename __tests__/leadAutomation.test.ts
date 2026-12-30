import {
  extractTemplateVariablesClient,
  getEffectiveCrmStatus,
  normalizeIndianPhoneClient,
  renderTemplatePreview,
} from '../src/types/leadAutomation';

describe('Lead Automation Client Helpers', () => {
  test('normalizes Indian mobile numbers to E.164', () => {
    expect(normalizeIndianPhoneClient('9876543210')).toBe('+919876543210');
    expect(normalizeIndianPhoneClient('09876543210')).toBe('+919876543210');
    expect(normalizeIndianPhoneClient('+91 98765 43210')).toBe('+919876543210');
    expect(normalizeIndianPhoneClient('123')).toBe('');
  });

  test('maps legacy lead statuses cleanly when crmStatus is absent', () => {
    expect(getEffectiveCrmStatus({ status: 'follow_up' })).toBe('follow_up_required');
    expect(getEffectiveCrmStatus({ status: 'purchased' })).toBe('converted');
    expect(getEffectiveCrmStatus({ status: 'interested', crmStatus: 'hot_lead' })).toBe('hot_lead');
  });

  test('extracts and renders dynamic template placeholders', () => {
    const body = 'Hello {{customerName}}, check out {{mobileModel}}!';
    expect(extractTemplateVariablesClient(body)).toEqual(['customerName', 'mobileModel']);
    expect(
      renderTemplatePreview(body, { customerName: 'Chetan', mobileModel: 'OnePlus 13' })
    ).toBe('Hello Chetan, check out OnePlus 13!');
  });
});
