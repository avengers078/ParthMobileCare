import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockBatchUpdate = vi.fn();
const mockBatchCommit = vi.fn().mockResolvedValue(undefined);

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<any>('firebase/firestore');
  return {
    ...actual,
    doc: vi.fn((_db, col, id) => ({ path: `${col}/${id}`, id })),
    writeBatch: vi.fn(() => ({
      update: mockBatchUpdate,
      commit: mockBatchCommit,
    })),
    addDoc: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    collection: vi.fn((_db, name) => ({ name })),
    deleteField: vi.fn(() => '__DELETE_FIELD__'),
  };
});

vi.mock('../services/firebase', () => ({
  db: {},
  auth: { currentUser: { uid: 'admin_1' } },
  FIRESTORE_COLLECTIONS: {
    USERS: 'users',
    DEVICE_CHANGE_REQUESTS: 'device_change_requests',
    AUDIT_LOGS: 'audit_logs',
  },
}));

import { ApiService } from '../services/api';
import { DeviceChangeRequest } from '../types';

describe('Admin Face Recovery Request Visibility & Approval Separation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('approving a [Face Recovery] request updates both faceEnrollmentStatus and request status', async () => {
    const faceRecoveryReq: DeviceChangeRequest = {
      id: 'fcr_staff1_1234',
      userId: 'staff_1',
      userName: 'Iron Man',
      userEmail: 'ironman@parthmobile.com',
      newDeviceId: 'dev_new_1',
      newDevicePublicKey: 'pk_1',
      newDeviceModel: 'Vivo I2301',
      newDevicePlatform: 'android',
      reason: '[Face Recovery] Staff re-enrolled face template after app reinstall',
      status: 'pending',
      createdAt: '2026-12-01T08:00:00.000Z',
    };

    await ApiService.approveDeviceChangeRequest(faceRecoveryReq.id, faceRecoveryReq, {
      id: 'admin_1',
      name: 'Parth Patel',
    });

    expect(mockBatchUpdate).toHaveBeenCalledTimes(2);
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);

    const userUpdate = mockBatchUpdate.mock.calls.find(([ref]) => ref.path === 'users/staff_1')![1];
    const reqUpdate = mockBatchUpdate.mock.calls.find(
      ([ref]) => ref.path === 'device_change_requests/fcr_staff1_1234'
    )![1];

    expect(userUpdate.faceEnrollmentStatus).toBe('approved');
    expect(userUpdate.hasFaceRegistered).toBe(true);
    expect(typeof userUpdate.faceApprovedAt).toBe('string');
    expect(reqUpdate.status).toBe('approved');
  });

  it('approving a normal Device Binding request does NOT overwrite faceEnrollmentStatus', async () => {
    const deviceReq: DeviceChangeRequest = {
      id: 'dcr_staff1_5678',
      userId: 'staff_1',
      userName: 'Iron Man',
      userEmail: 'ironman@parthmobile.com',
      newDeviceId: 'dev_new_2',
      newDevicePublicKey: 'pk_2',
      newDeviceModel: 'Vivo I2301',
      newDevicePlatform: 'android',
      requestKind: 'device',
      reason: 'Reinstalled app on same phone',
      status: 'pending',
      createdAt: '2026-12-01T08:00:00.000Z',
    };

    await ApiService.approveDeviceChangeRequest(deviceReq.id, deviceReq, {
      id: 'admin_1',
      name: 'Parth Patel',
    });

    const userUpdate = mockBatchUpdate.mock.calls.find(([ref]) => ref.path === 'users/staff_1')![1];
    expect(userUpdate.deviceBindingStatus).toBe('approved');
    expect(userUpdate.faceEnrollmentStatus).toBeUndefined();
    expect(userUpdate.hasFaceRegistered).toBeUndefined();
  });

  it('approving a request with explicit requestKind="face_recovery" updates faceEnrollmentStatus even without prefix', async () => {
    const faceRecoveryReq: DeviceChangeRequest = {
      id: 'fcr_staff1_9999',
      userId: 'staff_1',
      userName: 'Iron Man',
      userEmail: 'ironman@parthmobile.com',
      newDeviceId: 'dev_new_3',
      newDevicePublicKey: 'pk_3',
      newDeviceModel: 'Vivo I2301',
      newDevicePlatform: 'android',
      requestKind: 'face_recovery',
      reason: 'Staff re-enrolled face template',
      status: 'pending',
      createdAt: '2026-12-01T08:30:00.000Z',
    };

    await ApiService.approveDeviceChangeRequest(faceRecoveryReq.id, faceRecoveryReq, {
      id: 'admin_1',
      name: 'Parth Patel',
    });

    const userUpdate = mockBatchUpdate.mock.calls.find(([ref]) => ref.path === 'users/staff_1')![1];
    expect(userUpdate.faceEnrollmentStatus).toBe('approved');
    expect(userUpdate.hasFaceRegistered).toBe(true);
  });

  it('classifies coexisting Device Binding and Face Recovery requests into separate Admin tabs', () => {
    const isFaceRecoveryRequest = (r: DeviceChangeRequest) =>
      r.requestKind ? r.requestKind === 'face_recovery' : (r.reason || '').startsWith('[Face Recovery]');

    const requests: DeviceChangeRequest[] = [
      {
        id: 'dcr_staff1_100',
        userId: 'staff_1',
        userName: 'Iron Man',
        userEmail: 'ironman@parthmobile.com',
        newDeviceId: 'dev_1',
        newDevicePublicKey: 'pk_1',
        newDeviceModel: 'Vivo I2301',
        newDevicePlatform: 'android',
        requestKind: 'device',
        reason: 'Reinstalled',
        status: 'pending',
        createdAt: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'fcr_staff1_200',
        userId: 'staff_1',
        userName: 'Iron Man',
        userEmail: 'ironman@parthmobile.com',
        newDeviceId: 'dev_1',
        newDevicePublicKey: 'pk_1',
        newDeviceModel: 'Vivo I2301',
        newDevicePlatform: 'android',
        requestKind: 'face_recovery',
        reason: '[Face Recovery] Staff re-enrolled face template',
        status: 'pending',
        createdAt: '2026-12-01T08:01:00.000Z',
      },
    ];

    const pendingFaceRecoveryRequests = requests.filter(r => r.status === 'pending' && isFaceRecoveryRequest(r));
    const pendingDeviceBindingRequests = requests.filter(r => r.status === 'pending' && !isFaceRecoveryRequest(r));

    expect(pendingFaceRecoveryRequests.map(r => r.id)).toEqual(['fcr_staff1_200']);
    expect(pendingDeviceBindingRequests.map(r => r.id)).toEqual(['dcr_staff1_100']);
  });
});
