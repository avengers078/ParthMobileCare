import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DEFAULT_DATE_FILTER_STATE,
  getISTDateString,
  getISTQuickPresetRange,
  getISTTimestampRangeBounds,
  matchesDateFilter,
  resolveActiveDatePreset,
  shiftISTDateString,
  toISTDateKey,
  validateDateRange,
} from '../utils/dateUtils';
import { filterEnrichedPurchases, EnrichedPurchaseSummary } from '../utils/secondHandModule';
import { getAttendanceQuickPresetRange } from '../pages/AttendancePage';

describe('dateUtils IST Date Filtering', () => {
  it('converts UTC ISO timestamps across IST midnight accurately', () => {
    // 2026-12-15T18:29:59.999Z is 2026-12-15 23:59:59.999 IST
    expect(toISTDateKey('2026-12-15T18:29:59.999Z')).toBe('2026-12-15');
    // 2026-12-15T18:30:00.000Z is 2026-12-16 00:00:00.000 IST
    expect(toISTDateKey('2026-12-15T18:30:00.000Z')).toBe('2026-12-16');
    // Bare YYYY-MM-DD is preserved without timezone drift
    expect(toISTDateKey('2026-12-16')).toBe('2026-12-16');
    // Missing or invalid dates return empty string
    expect(toISTDateKey(undefined)).toBe('');
    expect(toISTDateKey('')).toBe('');
    expect(toISTDateKey('not-a-date')).toBe('');
  });

  it('computes getISTDateString consistently for Date objects', () => {
    const utcJustBeforeIstMidnight = new Date('2026-12-15T18:29:59.000Z');
    const utcAtIstMidnight = new Date('2026-12-15T18:30:00.000Z');
    expect(getISTDateString(utcJustBeforeIstMidnight)).toBe('2026-12-15');
    expect(getISTDateString(utcAtIstMidnight)).toBe('2026-12-16');
  });

  it('computes all IST quick presets accurately including Monday week start and Last Month', () => {
    // 2026-12-16 is a Wednesday
    const today = '2026-12-16';
    expect(getISTQuickPresetRange('today', today)).toEqual({
      mode: 'single',
      selectedDate: '2026-12-16',
      startDate: '2026-12-16',
      endDate: '2026-12-16',
    });
    expect(getISTQuickPresetRange('yesterday', today)).toEqual({
      mode: 'single',
      selectedDate: '2026-12-15',
      startDate: '2026-12-15',
      endDate: '2026-12-15',
    });
    expect(getISTQuickPresetRange('week', today)).toEqual({
      mode: 'range',
      selectedDate: '2026-12-16',
      startDate: '2026-12-14', // Monday
      endDate: '2026-12-16',
    });
    expect(getISTQuickPresetRange('month', today)).toEqual({
      mode: 'range',
      selectedDate: '2026-12-16',
      startDate: '2026-12-01',
      endDate: '2026-12-16',
    });
    expect(getISTQuickPresetRange('last_month', '2026-01-10')).toEqual({
      mode: 'range',
      selectedDate: '2025-12-31',
      startDate: '2025-12-01',
      endDate: '2025-12-31',
    });
    expect(getISTQuickPresetRange('last_7_days', today)).toEqual({
      mode: 'range',
      selectedDate: '2026-12-16',
      startDate: '2026-12-10',
      endDate: '2026-12-16',
    });
    expect(getISTQuickPresetRange('last_30_days', today)).toEqual({
      mode: 'range',
      selectedDate: '2026-12-16',
      startDate: '2026-11-17',
      endDate: '2026-12-16',
    });
  });

  it('validates invalid date ranges (endDate < startDate)', () => {
    expect(validateDateRange('2026-12-10', '2026-12-16')).toEqual({ valid: true });
    expect(validateDateRange('2026-12-16', '2026-12-16')).toEqual({ valid: true });
    expect(validateDateRange('2026-12-20', '2026-12-10')).toEqual({
      valid: false,
      error: 'End date cannot be earlier than start date.',
    });
  });

  it('matchesDateFilter handles all, preset, single, range, missing dates, and invalid ranges', () => {
    const today = '2026-12-16';
    expect(matchesDateFilter(undefined, DEFAULT_DATE_FILTER_STATE)).toBe(true);
    expect(
      matchesDateFilter(undefined, getISTQuickPresetRange('today', today))
    ).toBe(false);

    // IST boundary timestamp inside today
    expect(
      matchesDateFilter('2026-12-15T18:30:00.000Z', {
        mode: 'single',
        selectedDate: '2026-12-16',
        startDate: '2026-12-16',
        endDate: '2026-12-16',
      })
    ).toBe(true);
    expect(
      matchesDateFilter('2026-12-15T18:29:59.999Z', {
        mode: 'single',
        selectedDate: '2026-12-16',
        startDate: '2026-12-16',
        endDate: '2026-12-16',
      })
    ).toBe(false);

    // Invalid range rejects all records safely
    expect(
      matchesDateFilter('2026-12-16', {
        mode: 'range',
        selectedDate: '',
        startDate: '2026-12-20',
        endDate: '2026-12-10',
      })
    ).toBe(false);
  });

  it('getISTTimestampRangeBounds returns exact UTC ISO bounds for IST days', () => {
    const bounds = getISTTimestampRangeBounds({
      mode: 'single',
      selectedDate: '2026-12-16',
      startDate: '2026-12-16',
      endDate: '2026-12-16',
    });
    expect(bounds.valid).toBe(true);
    expect(bounds.startIso).toBe('2026-12-15T18:30:00.000Z');
    expect(bounds.endIsoExclusive).toBe('2026-12-16T18:30:00.000Z');
  });

  it('resolveActiveDatePreset identifies matching presets vs custom', () => {
    const today = '2026-12-16';
    const presets = ['all', 'today', 'yesterday', 'week', 'month'] as const;
    expect(resolveActiveDatePreset(DEFAULT_DATE_FILTER_STATE, presets, today)).toBe('all');
    expect(
      resolveActiveDatePreset(
        { mode: 'range', selectedDate: today, startDate: '2026-12-14', endDate: '2026-12-16' },
        presets,
        today
      )
    ).toBe('week');
    expect(
      resolveActiveDatePreset(
        { mode: 'range', selectedDate: today, startDate: '2026-12-01', endDate: '2026-12-05' },
        presets,
        today
      )
    ).toBe('custom');
  });

  it('shiftISTDateString shifts across month and year boundaries cleanly', () => {
    expect(shiftISTDateString('2026-01-01', -1)).toBe('2025-12-31');
    expect(shiftISTDateString('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('AttendancePage IST quick preset helper', () => {
  it('computes IST-consistent presets from a UTC Date near midnight', () => {
    const utcJustAfterIstMidnight = new Date('2026-12-15T18:35:00.000Z'); // 2026-12-16 00:05 IST
    expect(getAttendanceQuickPresetRange('today', utcJustAfterIstMidnight)).toEqual({
      dateMode: 'single',
      selectedDate: '2026-12-16',
    });
    expect(getAttendanceQuickPresetRange('yesterday', utcJustAfterIstMidnight)).toEqual({
      dateMode: 'single',
      selectedDate: '2026-12-15',
    });
  });
});

describe('SecondHand purchaseDate DateFilterState integration', () => {
  const makePurchase = (
    id: string,
    purchaseDate: string,
    status: 'in_stock' | 'sold',
    brand = 'Apple'
  ): EnrichedPurchaseSummary => ({
    purchase: {
      id,
      customerName: `Cust ${id}`,
      phone: '9876543210',
      brand,
      model: 'iPhone 15',
      imei: `12345678901234${id}`,
      purchaseAmount: 40000,
      purchaseDate,
      purchaseTime: '10:00',
      condition: 'Good',
      status,
      purchasedByStaffId: 'staff_1',
      purchasedByStaffName: 'Staff One',
      devicePhotos: [],
    },
    kyc: null,
    customerName: `Cust ${id}`,
    hasCustomerInfo: true,
    maskedPhone: 'XXXXXX3210',
    rawPhone: '9876543210',
    maskedImei: 'XXXXXXXXXXX2341',
    inspectionPhotoCount: 4,
    hasCompleteInspection: true,
    hasValidAadhaarFront: true,
    hasValidAadhaarBack: true,
    hasKycComplete: true,
    kycStatusLabel: 'KYC Complete',
    linkedSale: null,
  });

  it('filters purchases by purchaseDate DateFilterState combined with search and status', () => {
    const items = [
      makePurchase('1', '2026-12-16', 'in_stock', 'Apple'),
      makePurchase('2', '2026-12-15', 'sold', 'Samsung'),
      makePurchase('3', '2026-12-10', 'in_stock', 'Apple'),
    ];

    const res = filterEnrichedPurchases(items, {
      search: 'Apple',
      status: 'in_stock',
      dateFilter: {
        mode: 'range',
        selectedDate: '2026-12-16',
        startDate: '2026-12-14',
        endDate: '2026-12-16',
      },
      todayIso: '2026-12-16',
    });

    expect(res.map(r => r.purchase.id)).toEqual(['1']);
  });
});

describe('AuditLogs range query pagination (>200 records)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('queries Firestore with IST timestamp bounds and returns hasMore + cursor when >pageSize', async () => {
    const mockDocs = Array.from({ length: 201 }, (_, idx) => ({
      id: `audit_${idx}`,
      data: () => ({
        adminId: 'admin_1',
        adminName: 'Parth',
        actionType: 'payroll_generated',
        targetRecordId: `slip_${idx}`,
        timestamp: '2026-11-15T10:00:00.000Z',
      }),
    }));

    vi.doMock('firebase/firestore', async () => {
      const actual = await vi.importActual<any>('firebase/firestore');
      return {
        ...actual,
        getDocs: vi.fn().mockResolvedValue({ docs: mockDocs }),
      };
    });

    const { ApiService } = await import('../services/api');
    const bounds = getISTTimestampRangeBounds({
      mode: 'range',
      selectedDate: '2026-11-30',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    });
    const result = await ApiService.getAdminAuditLogsByRange({
      startIso: bounds.startIso,
      endIsoExclusive: bounds.endIsoExclusive,
      pageSize: 200,
    });

    expect(result.logs).toHaveLength(200);
    expect(result.hasMore).toBe(true);
    expect(result.lastDoc?.id).toBe('audit_199');
  });
});
