import fs from 'fs';
import path from 'path';
import {
  normalizeMobileInput,
  validateMobileNumber,
  getMobileNumberError,
  MOBILE_NUMBER_ERROR_MESSAGE,
} from '../src/utils/validation';

describe('Issue 1: Buy & Sell Mobile Number / IMEI Input Isolation', () => {
  it('normalizes pasted 10-digit, +91, 91, and 0-prefixed Indian mobile numbers without losing digits', () => {
    expect(normalizeMobileInput('9876543210')).toBe('9876543210');
    expect(normalizeMobileInput('+91 9163557252')).toBe('9163557252');
    expect(normalizeMobileInput('+919163557252')).toBe('9163557252');
    expect(normalizeMobileInput('919163557252')).toBe('9163557252');
    expect(normalizeMobileInput('09163557252')).toBe('9163557252');
    expect(normalizeMobileInput('98765-43210')).toBe('9876543210');
  });

  it('validates digit-by-digit typing and rejects incomplete or non-numeric mobile numbers', () => {
    expect(validateMobileNumber('9', true, true, '9')).toBe(MOBILE_NUMBER_ERROR_MESSAGE);
    expect(validateMobileNumber('916355725', true, true, '916355725')).toBe(MOBILE_NUMBER_ERROR_MESSAGE);
    expect(validateMobileNumber('9163557252', true, true, '9163557252')).toBe('');
    expect(getMobileNumberError('9163557252', true)).toBe('');
    expect(getMobileNumberError('+919163557252', true)).toBe(MOBILE_NUMBER_ERROR_MESSAGE);
  });

  it('disables Android/iOS Autofill on shared Input component to prevent cross-field phone injection', () => {
    const inputSource = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'components', 'Input.tsx'),
      'utf8'
    );
    expect(inputSource).toContain('autoComplete="off"');
    expect(inputSource).toContain('importantForAutofill="no"');
    expect(inputSource).toContain('textContentType="none"');
  });

  it('keeps SecondHandScreen purchase fields bound to independent state with autofill disabled and 16-char paste capacity', () => {
    const screenSource = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'screens', 'SecondHandScreen.tsx'),
      'utf8'
    );
    expect(screenSource).toContain('value={custPhone}');
    expect(screenSource).toContain('setCustPhone(clean)');
    expect(screenSource).toContain('value={custAltPhone}');
    expect(screenSource).toContain('setCustAltPhone(clean)');
    expect(screenSource).toContain('value={purModel}');
    expect(screenSource).toContain('value={purImei}');
    expect(screenSource).toContain('value={purAmount}');
    expect(screenSource).toContain('maxLength={16}');
    expect(screenSource).toContain('maxLength={15}');
    expect(screenSource).toContain('normalizeMobileInput(val)');
  });
});
