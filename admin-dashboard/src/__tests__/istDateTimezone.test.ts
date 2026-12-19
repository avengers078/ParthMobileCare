import { describe, it, expect, vi, afterEach } from 'vitest';
import { getISTDateString, getISTMonthString } from '../utils/dateUtils';
import { resolveNotificationNavigation } from '../utils/notificationRouter';
import { AppNotification } from '../types';

describe('BUG-04: IST (Asia/Kolkata) Date & Timezone Handling (Admin Dashboard)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('formats 00:15 IST (18:45 UTC previous day) as the IST calendar date', () => {
    const utcTimestamp = '2026-11-28T18:45:00.000Z'; // 2026-11-29 00:15:00 IST
    expect(getISTDateString(utcTimestamp)).toBe('2026-11-29');
    expect(getISTMonthString(utcTimestamp)).toBe('2026-11');
  });

  it('handles month boundary: Dec 1 00:30 IST (Nov 30 19:00 UTC)', () => {
    const monthBoundaryUtc = '2026-11-30T19:00:00.000Z';
    expect(getISTDateString(monthBoundaryUtc)).toBe('2026-12-01');
    expect(getISTMonthString(monthBoundaryUtc)).toBe('2026-12');
  });

  it('handles year boundary: Jan 1 00:30 IST (Dec 31 19:00 UTC)', () => {
    const yearBoundaryUtc = '2026-12-31T19:00:00.000Z';
    expect(getISTDateString(yearBoundaryUtc)).toBe('2027-01-01');
    expect(getISTMonthString(yearBoundaryUtc)).toBe('2027-01');
  });

  it('routes attendance and salary notifications using IST date/month across UTC midnight', () => {
    const attendanceNotification: AppNotification = {
      id: 'n_att_1',
      title: 'Staff Punch In',
      body: 'Punched in at 00:15 IST',
      type: 'attendance',
      read: false,
      timestamp: '2026-11-30T18:45:00.000Z', // 2026-12-01 00:15 IST
      relatedId: 'att_1',
      userId: 'staff_1',
    };

    const attNav = resolveNotificationNavigation(attendanceNotification);
    expect(attNav.action).toBe('navigate');
    expect(attNav.tab).toBe('attendance');
    expect(attNav.params?.date).toBe('2026-12-01');

    const salaryNotification: AppNotification = {
      id: 'n_sal_1',
      title: 'Salary Slip Generated',
      body: 'December salary slip ready',
      type: 'salary',
      read: false,
      timestamp: '2026-12-31T19:00:00.000Z', // 2027-01-01 00:30 IST
      relatedId: 'sal_1',
      userId: 'staff_1',
    };

    const salNav = resolveNotificationNavigation(salaryNotification);
    expect(salNav.action).toBe('navigate');
    expect(salNav.tab).toBe('payroll');
    expect(salNav.params?.month).toBe('2027-01');
  });
});
