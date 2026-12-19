import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockBatchUpdate = vi.fn((..._args: any[]) => undefined);
const mockBatchCommit = vi.fn(async () => undefined);
const mockUpdateDoc = vi.fn(async (..._args: any[]) => undefined);
const mockSetDoc = vi.fn(async (..._args: any[]) => undefined);
const mockDeleteField = vi.fn(() => ({ __deleteField: true }));
const mockDoc = vi.fn((_db: any, ...segments: string[]) => ({ path: segments.join('/') }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: (...args: any[]) => (mockDoc as any)(...args),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  setDoc: (...args: any[]) => (mockSetDoc as any)(...args),
  updateDoc: (...args: any[]) => (mockUpdateDoc as any)(...args),
  deleteDoc: vi.fn(),
  query: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  startAfter: vi.fn(),
  documentId: vi.fn(),
  where: vi.fn(),
  Timestamp: {},
  writeBatch: vi.fn(() => ({
    update: mockBatchUpdate,
    commit: mockBatchCommit,
  })),
  deleteField: () => mockDeleteField(),
  onSnapshot: vi.fn(),
}));

vi.mock('../services/firebase', () => ({
  db: { _mock: true },
  auth: { currentUser: { uid: 'admin_1' } },
  FIRESTORE_COLLECTIONS: {
    USERS: 'users',
    DEVICE_CHANGE_REQUESTS: 'device_change_requests',
    AUDIT_LOGS: 'audit_logs',
  },
}));

import { ApiService } from '../services/api';

describe('Admin Dashboard Device Binding & Face Recovery Approval Workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('approves Device Rebind request without altering faceEnrollmentStatus and invalidates device_requests cache', async () => {
    const invSpy = vi.spyOn(ApiService, 'invalidateCache');
    await ApiService.approveDeviceChangeRequest(
      'dcr_1',
      {
        id: 'dcr_1',
        userId: 'staff_1',
        userName: 'Ramnivas',
        userEmail: 'ram@example.com',
        newDeviceId: 'dev_new',
        newDevicePublicKey: 'pk_new',
        newDeviceModel: 'Pixel 8',
        newDevicePlatform: 'android',
        reason: 'Reinstalled app on same phone',
        status: 'pending',
        createdAt: '2026-12-01T10:00:00Z',
      },
      { id: 'admin_1', name: 'Admin' }
    );

    expect(mockBatchUpdate).toHaveBeenCalledTimes(2);
    const userPatch = mockBatchUpdate.mock.calls[0][1];
    expect(userPatch.deviceId).toBe('dev_new');
    expect(userPatch.deviceBindingStatus).toBe('approved');
    expect(userPatch.faceEnrollmentStatus).toBeUndefined();
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    expect(invSpy).toHaveBeenCalledWith('users');
    expect(invSpy).toHaveBeenCalledWith('device_requests');
  });

  it('approves [Face Recovery] request and atomically sets faceEnrollmentStatus=approved', async () => {
    const invSpy = vi.spyOn(ApiService, 'invalidateCache');
    await ApiService.approveDeviceChangeRequest(
      'dcr_face_1',
      {
        id: 'dcr_face_1',
        userId: 'staff_1',
        userName: 'Ramnivas',
        userEmail: 'ram@example.com',
        newDeviceId: 'dev_new',
        newDevicePublicKey: 'pk_new',
        newDeviceModel: 'Pixel 8',
        newDevicePlatform: 'android',
        reason: '[Face Recovery] Staff re-enrolled face template after app reinstall',
        status: 'pending',
        createdAt: '2026-12-01T10:00:00Z',
      },
      { id: 'admin_1', name: 'Admin' }
    );

    const userPatch = mockBatchUpdate.mock.calls[0][1];
    expect(userPatch.deviceBindingStatus).toBe('approved');
    expect(userPatch.faceEnrollmentStatus).toBe('approved');
    expect(userPatch.hasFaceRegistered).toBe(true);
    expect(invSpy).toHaveBeenCalledWith('device_requests');
  });

  it('rejects request with reason and invalidates device_requests and users caches', async () => {
    const invSpy = vi.spyOn(ApiService, 'invalidateCache');
    await ApiService.rejectDeviceChangeRequest('dcr_rej_1', 'Unknown device', {
      id: 'admin_1',
      name: 'Admin',
    });

    expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
    expect(mockUpdateDoc.mock.calls[0][1]).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Unknown device',
    });
    expect(invSpy).toHaveBeenCalledWith('device_requests');
    expect(invSpy).toHaveBeenCalledWith('users');
  });
});
