import { describe, it, expect, vi, beforeEach } from 'vitest';

const getDocsMock = vi.fn();
const getDocMock = vi.fn();
const setDocMock = vi.fn();
const onSnapshotMock = vi.fn();
const writeBatchMock = vi.fn();

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, name) => ({ path: name })),
  doc: vi.fn((_db, ...segments) => ({ path: segments.join('/') })),
  query: vi.fn((...args) => ({ args })),
  orderBy: vi.fn((field, dir) => ({ field, dir })),
  limit: vi.fn((n) => ({ n })),
  startAfter: vi.fn((cursor) => ({ cursor })),
  documentId: vi.fn(() => '__name__'),
  where: vi.fn((f, op, v) => ({ f, op, v })),
  getDocs: (...args: any[]) => getDocsMock(...args),
  getDoc: (...args: any[]) => getDocMock(...args),
  setDoc: (...args: any[]) => setDocMock(...args),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  onSnapshot: (...args: any[]) => onSnapshotMock(...args),
  writeBatch: (...args: any[]) => writeBatchMock(...args),
}));

vi.mock('../services/firebase', () => ({
  db: {},
  auth: { currentUser: { uid: 'admin_1', displayName: 'Admin' } },
  functions: {},
  storage: {},
  FIRESTORE_COLLECTIONS: {
    USERS: 'users',
    ATTENDANCE: 'attendance',
    LEADS: 'leads',
    MOBILE_PRICES: 'mobile_prices',
    SECOND_HAND_PURCHASES: 'second_hand_purchases',
    SECOND_HAND_SALES: 'second_hand_sales',
    SALES_TARGETS: 'sales_targets',
    SALARY_SLIPS: 'salary_slips',
    NOTIFICATIONS: 'notifications',
    SHOP_CONFIG: 'shop_config',
    DEVICE_CHANGE_REQUESTS: 'device_change_requests',
    ADMIN_AUDIT_LOGS: 'admin_audit_logs',
  },
}));

import { ApiService } from '../services/api';

describe('Instant SWR Cache & Real-Time Cache Population', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ApiService.invalidateCache();
  });

  it('getStaleCache returns expired cache entries without deleting them while cachedFetch refreshes', async () => {
    ApiService.setCache('leads', [{ id: 'lead_1', name: 'Old Lead' }], -1);

    expect(ApiService.getFromCache('leads')).toBeNull();
    expect(ApiService.getStaleCache('leads')).toEqual([{ id: 'lead_1', name: 'Old Lead' }]);

    const fresh = await ApiService.cachedFetch('leads', 30000, false, async () => [
      { id: 'lead_2', name: 'Fresh Lead' },
    ]);
    expect(fresh).toEqual([{ id: 'lead_2', name: 'Fresh Lead' }]);
    expect(ApiService.getFromCache('leads')).toEqual([{ id: 'lead_2', name: 'Fresh Lead' }]);
  });

  it('subscribeTo* listeners populate memoryCache with matching keys for instant page navigation', () => {
    const triggerSnapshot = (docs: Array<{ id: string; data: () => Record<string, any> }>) => {
      onSnapshotMock.mockImplementationOnce((_q, onNext) => {
        onNext({ docs });
        return vi.fn();
      });
    };

    triggerSnapshot([{ id: 'u1', data: () => ({ name: 'Iron Man', role: 'staff' }) }]);
    ApiService.subscribeToUsers(vi.fn());
    expect(ApiService.getStaleCache('users')).toHaveLength(1);

    triggerSnapshot([{ id: 'inv1', data: () => ({ email: 'a@b.com' }) }]);
    ApiService.subscribeToStaffInvitations(vi.fn());
    expect(ApiService.getStaleCache('invitations')).toHaveLength(1);

    triggerSnapshot([{ id: 'dcr1', data: () => ({ status: 'pending' }) }]);
    ApiService.subscribeToDeviceChangeRequests(vi.fn());
    expect(ApiService.getStaleCache('device_requests')).toHaveLength(1);

    triggerSnapshot([{ id: 'att1', data: () => ({ date: '2026-12-04' }) }]);
    ApiService.subscribeToAttendanceRecords(300, vi.fn());
    expect(ApiService.getStaleCache('attendance_300')).toHaveLength(1);

    triggerSnapshot([{ id: 'l1', data: () => ({ name: 'Customer A' }) }]);
    ApiService.subscribeToLeads(vi.fn());
    expect(ApiService.getStaleCache('leads')).toHaveLength(1);

    triggerSnapshot([{ id: 'pr1', data: () => ({ brand: 'Vivo', model: 'X300' }) }]);
    ApiService.subscribeToMobilePrices(vi.fn());
    expect(ApiService.getStaleCache('prices')).toHaveLength(1);

    triggerSnapshot([{ id: 'pur1', data: () => ({ brand: 'Vivo', model: 'X300' }) }]);
    ApiService.subscribeToSecondHandPurchases(vi.fn());
    expect(ApiService.getStaleCache('purchases')).toHaveLength(1);

    triggerSnapshot([{ id: 'sal1', data: () => ({ buyerName: 'Buyer A' }) }]);
    ApiService.subscribeToSecondHandSales(vi.fn());
    expect(ApiService.getStaleCache('sales')).toHaveLength(1);

    triggerSnapshot([{ id: 'tgt1', data: () => ({ month: '2026-12' }) }]);
    ApiService.subscribeToSalesTargets('2026-12', vi.fn());
    expect(ApiService.getStaleCache('targets_2026-12')).toHaveLength(1);

    triggerSnapshot([{ id: 'slp1', data: () => ({ monthKey: '2026-12' }) }]);
    ApiService.subscribeToSalarySlips('2026-12', vi.fn());
    expect(ApiService.getStaleCache('slips_2026-12')).toHaveLength(1);

    triggerSnapshot([{ id: 'n1', data: () => ({ title: 'Notice' }) }]);
    ApiService.subscribeToNotifications(vi.fn());
    expect(ApiService.getStaleCache('notifications')).toHaveLength(1);
  });

  it('getSecondHandPurchaseKyc deduplicates concurrent fetches, populates getCachedPurchaseKycMap, and does not cache transient errors', async () => {
    getDocMock.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ id: 'record', purchaseId: 'pur_1', customerName: 'Ruthik Sharma' }),
    });

    const [a, b] = await Promise.all([
      ApiService.getSecondHandPurchaseKyc('pur_1'),
      ApiService.getSecondHandPurchaseKyc('pur_1'),
    ]);

    expect(getDocMock).toHaveBeenCalledTimes(1);
    expect(a?.customerName).toBe('Ruthik Sharma');
    expect(b?.customerName).toBe('Ruthik Sharma');
    expect(ApiService.getCachedPurchaseKycMap(['pur_1', 'pur_missing'])).toEqual({
      pur_1: { id: 'record', purchaseId: 'pur_1', customerName: 'Ruthik Sharma' },
    });

    // Transient error must not poison the cache with null
    getDocMock.mockRejectedValueOnce(new Error('network timeout'));
    const errResult = await ApiService.getSecondHandPurchaseKyc('pur_err');
    expect(errResult).toBeNull();
    expect(ApiService.getCachedPurchaseKycMap(['pur_err'])).toEqual({});
  });
});
