import {
  formatDateIST,
  formatMonthIST,
  getTodayDateString,
  getCurrentTimeString,
  generateInvoiceNumber,
} from '../src/utils/format';

describe('BUG-04: IST (Asia/Kolkata) Date & Timezone Handling (Mobile)', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('formats 00:15 IST (18:45 UTC previous day) as the IST calendar date', () => {
    const utcTimestamp = '2026-11-28T18:45:00.000Z'; // 2026-11-29 00:15:00 IST
    expect(formatDateIST(utcTimestamp)).toBe('2026-11-29');
    expect(formatMonthIST(utcTimestamp)).toBe('2026-11');
  });

  it('handles month boundary: Dec 1 00:30 IST (Nov 30 19:00 UTC)', () => {
    const monthBoundaryUtc = '2026-11-30T19:00:00.000Z';
    expect(formatDateIST(monthBoundaryUtc)).toBe('2026-12-01');
    expect(formatMonthIST(monthBoundaryUtc)).toBe('2026-12');
  });

  it('handles year boundary: Jan 1 00:30 IST (Dec 31 19:00 UTC)', () => {
    const yearBoundaryUtc = '2026-12-31T19:00:00.000Z';
    expect(formatDateIST(yearBoundaryUtc)).toBe('2027-01-01');
    expect(formatMonthIST(yearBoundaryUtc)).toBe('2027-01');
  });

  it('getTodayDateString, getCurrentTimeString, and generateInvoiceNumber use IST', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T19:15:30.000Z')); // 2027-01-01 00:45:30 IST
    expect(getTodayDateString()).toBe('2027-01-01');
    expect(getCurrentTimeString()).toBe('00:45:30');
    expect(generateInvoiceNumber('PMC')).toMatch(/^PMC-202701-\d{4}$/);
  });
});
