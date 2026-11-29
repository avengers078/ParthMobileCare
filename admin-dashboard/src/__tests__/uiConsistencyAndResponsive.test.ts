import { describe, it, expect, vi } from 'vitest';
import {
  formatLocalDate,
  getAttendanceQuickPresetRange,
  resolveActiveAttendancePreset,
} from '../pages/AttendancePage';
import { computeExportMenuPosition } from '../components/common/ExportDropdown';

vi.mock('../services/firebase', () => ({
  db: {},
  auth: { currentUser: { uid: 'admin_test_uid' } },
  FIRESTORE_COLLECTIONS: {
    ATTENDANCE: 'attendance',
    USERS: 'users',
  },
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  setDoc: vi.fn(),
  onSnapshot: vi.fn(() => vi.fn()),
  query: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
}));

describe('Admin Panel UI Consistency & Active State Verification', () => {
  it('resolves exact active state for All Records, Today, Yesterday, This Week, and This Month', () => {
    // Reference date: Friday, 27 Nov 2026
    const refDate = new Date(2026, 10, 27, 12, 15, 0);

    const allPreset = getAttendanceQuickPresetRange('all', refDate);
    expect(
      resolveActiveAttendancePreset({
        dateMode: allPreset.dateMode,
        selectedDate: '',
        startDate: '',
        endDate: '',
        referenceDate: refDate,
      })
    ).toBe('all');

    const todayPreset = getAttendanceQuickPresetRange('today', refDate);
    expect(todayPreset.selectedDate).toBe('2026-11-27');
    expect(
      resolveActiveAttendancePreset({
        dateMode: todayPreset.dateMode,
        selectedDate: todayPreset.selectedDate!,
        startDate: '',
        endDate: '',
        referenceDate: refDate,
      })
    ).toBe('today');

    const yesterdayPreset = getAttendanceQuickPresetRange('yesterday', refDate);
    expect(yesterdayPreset.selectedDate).toBe('2026-11-26');
    expect(
      resolveActiveAttendancePreset({
        dateMode: yesterdayPreset.dateMode,
        selectedDate: yesterdayPreset.selectedDate!,
        startDate: '',
        endDate: '',
        referenceDate: refDate,
      })
    ).toBe('yesterday');

    const weekPreset = getAttendanceQuickPresetRange('week', refDate);
    expect(weekPreset.startDate).toBe('2026-11-23');
    expect(weekPreset.endDate).toBe('2026-11-27');
    expect(
      resolveActiveAttendancePreset({
        dateMode: weekPreset.dateMode,
        selectedDate: '',
        startDate: weekPreset.startDate!,
        endDate: weekPreset.endDate!,
        referenceDate: refDate,
      })
    ).toBe('week');

    const monthPreset = getAttendanceQuickPresetRange('month', refDate);
    // Must strictly be local 1st of month ('2026-11-01'), never UTC-shifted '2026-10-31'
    expect(monthPreset.startDate).toBe('2026-11-01');
    expect(monthPreset.endDate).toBe('2026-11-27');
    expect(
      resolveActiveAttendancePreset({
        dateMode: monthPreset.dateMode,
        selectedDate: '',
        startDate: monthPreset.startDate!,
        endDate: monthPreset.endDate!,
        referenceDate: refDate,
      })
    ).toBe('month');
  });

  it('returns custom when user picks a non-preset date or range', () => {
    const refDate = new Date(2026, 10, 27, 12, 15, 0);
    expect(
      resolveActiveAttendancePreset({
        dateMode: 'single',
        selectedDate: '2026-11-15',
        startDate: '',
        endDate: '',
        referenceDate: refDate,
      })
    ).toBe('custom');

    expect(
      resolveActiveAttendancePreset({
        dateMode: 'range',
        selectedDate: '',
        startDate: '2026-11-10',
        endDate: '2026-11-20',
        referenceDate: refDate,
      })
    ).toBe('custom');
  });

  it('formats local dates without UTC midnight rollback', () => {
    const firstOfMonthMidnight = new Date(2026, 10, 1, 0, 5, 0);
    expect(formatLocalDate(firstOfMonthMidnight)).toBe('2026-11-01');
  });

  it('keeps ExportDropdown inside viewport bounds on narrow mobile screens and near bottom edge', () => {
    // Mobile 375x812 where Export button is on the left side (like Screenshot 3: left=16, right=108)
    const mobileLeftPos = computeExportMenuPosition(
      { left: 16, right: 108, top: 240, bottom: 272 },
      375,
      812
    );
    expect(mobileLeftPos.left).toBeGreaterThanOrEqual(8);
    expect(mobileLeftPos.left + mobileLeftPos.width).toBeLessThanOrEqual(375 - 8);
    expect(mobileLeftPos.openUpward).toBe(false);

    // Mobile 375x812 where Export button is near the right edge
    const mobileRightPos = computeExportMenuPosition(
      { left: 265, right: 359, top: 240, bottom: 272 },
      375,
      812
    );
    expect(mobileRightPos.left).toBeGreaterThanOrEqual(8);
    expect(mobileRightPos.left + mobileRightPos.width).toBeLessThanOrEqual(375 - 8);

    // Near bottom of viewport -> opens upward so menu options stay visible
    const bottomPos = computeExportMenuPosition(
      { left: 200, right: 292, top: 740, bottom: 772 },
      375,
      812
    );
    expect(bottomPos.openUpward).toBe(true);
    expect(bottomPos.top).toBeLessThan(740);
    expect(bottomPos.top).toBeGreaterThanOrEqual(8);
  });
});
