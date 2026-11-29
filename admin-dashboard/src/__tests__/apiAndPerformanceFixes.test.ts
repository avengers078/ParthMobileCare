import { describe, it, expect, vi, beforeEach } from 'vitest';

const getDocsMock = vi.fn();
const getDocMock = vi.fn();
const setDocMock = vi.fn();
const writeBatchMock = vi.fn();

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, name) => ({ path: name })),
  doc: vi.fn((_db, ...segments) => ({ path: segments.join('/') })),
  query: vi.fn((...args) => ({ args })),
  orderBy: vi.fn((field, dir) => ({ field, dir })),
  limit: vi.fn((n) => ({ n })),
  where: vi.fn((f, op, v) => ({ f, op, v })),
  getDocs: (...args: any[]) => getDocsMock(...args),
  getDoc: (...args: any[]) => getDocMock(...args),
  setDoc: (...args: any[]) => setDocMock(...args),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  onSnapshot: vi.fn(),
  writeBatch: (...args: any[]) => writeBatchMock(...args),
}));

vi.mock('../services/firebase', () => ({
  db: {},
  auth: { currentUser: { uid: 'admin_1' } },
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
  },
}));

import { ApiService } from '../services/api';

describe('BUG-06, BUG-07 & BUG-08: ApiService Performance & Error Propagation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ApiService.invalidateCache();
  });

  it('BUG-06: getSecondHandPurchases does not issue N+1 getDoc calls per purchase row', async () => {
    getDocsMock.mockResolvedValueOnce({
      docs: [
        {
          id: 'pur_1',
          data: () => ({
            brand: 'Apple',
            model: 'iPhone 14',
            hasSensitiveKyc: true,
            purchaseDate: '2026-11-28',
          }),
        },
        {
          id: 'pur_2',
          data: () => ({
            brand: 'Samsung',
            model: 'S24',
            customerName: 'Rohan',
            purchaseDate: '2026-11-27',
          }),
        },
      ],
    });

    const purchases = await ApiService.getSecondHandPurchases(true);
    expect(purchases).toHaveLength(2);
    expect(purchases[0].customerName).toBe('Verified Seller (KYC)');
    expect(purchases[1].customerName).toBe('Rohan');
    expect(getDocMock).not.toHaveBeenCalled();
  });

  it('BUG-07: logAdminAction strips undefined optional fields before setDoc', async () => {
    setDocMock.mockResolvedValueOnce(undefined);

    await ApiService.logAdminAction({
      adminId: 'admin_1',
      adminName: 'Parth Patel',
      actionType: 'lead_deleted',
      targetRecordId: 'lead_1',
      targetRecordTitle: undefined,
      details: undefined,
    });

    expect(setDocMock).toHaveBeenCalledTimes(1);
    const savedPayload = setDocMock.mock.calls[0][1];
    expect('targetRecordTitle' in savedPayload).toBe(false);
    expect('details' in savedPayload).toBe(false);
    expect(savedPayload.adminId).toBe('admin_1');
  });

  it('BUG-07: getAdminAuditLogs and getDeviceChangeRequests propagate Firestore errors instead of returning []', async () => {
    getDocsMock.mockRejectedValueOnce({ code: 'permission-denied', message: 'Missing permissions' });
    await expect(ApiService.getAdminAuditLogs(50, true)).rejects.toMatchObject({ code: 'permission-denied' });

    getDocsMock.mockRejectedValueOnce({ code: 'unavailable', message: 'Network unavailable' });
    await expect(ApiService.getDeviceChangeRequests(true)).rejects.toMatchObject({ code: 'unavailable' });
  });
});
