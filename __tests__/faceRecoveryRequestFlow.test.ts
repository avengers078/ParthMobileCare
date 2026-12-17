import { User } from '../src/types';

const mockSetDoc = jest.fn().mockResolvedValue(undefined);
const mockGetDoc = jest.fn();
const mockGetDocs = jest.fn();

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn().mockResolvedValue(true),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'staff_uid_1' } })),
    getFirestore: jest.fn(() => ({ _isMockDb: true })),
    getStorage: jest.fn(() => ({})),
  },
}));

jest.mock('firebase/firestore', () => ({
  collection: jest.fn((_db, name) => ({ name })),
  doc: jest.fn((_db, col, id) => ({ path: `${col}/${id}`, id })),
  query: jest.fn((...args) => ({ args })),
  where: jest.fn((...args) => ({ args })),
  setDoc: (...args: any[]) => mockSetDoc(...args),
  getDoc: (...args: any[]) => mockGetDoc(...args),
  getDocs: (...args: any[]) => mockGetDocs(...args),
  serverTimestamp: jest.fn(() => ({ _serverTimestamp: true })),
  writeBatch: jest.fn(() => {
    const ops: Array<() => Promise<any>> = [];
    return {
      set: (ref: any, data: any) => ops.push(() => mockSetDoc(ref, data)),
      update: (ref: any, data: any) => ops.push(() => mockSetDoc(ref, data)),
      delete: () => ops.push(async () => undefined),
      commit: async () => {
        for (const op of ops) {
          await op();
        }
      },
    };
  }),
}));

jest.mock('../src/services/deviceSecurityService', () => ({
  DeviceSecurityService: {
    getDeviceInfo: jest.fn().mockResolvedValue({
      installationId: 'dev_android_new_123',
      publicKey: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEtest',
      model: 'Vivo I2301',
      platform: 'android',
    }),
  },
}));

import { DeviceBindingService } from '../src/services/deviceBindingService';
import { FaceRecognitionService } from '../src/services/faceRecognitionService';
import { StorageService } from '../src/services/storageService';

describe('Face Recovery Request Flow & Device Binding Isolation', () => {
  const mockStaff: User = {
    id: 'staff_uid_1',
    name: 'Iron Man',
    email: 'ironman@parthmobile.com',
    phone: '9876543210',
    role: 'staff',
    designation: 'Sales Exec',
    joinedDate: '2026-11-29',
    basicSalary: 20000,
    monthlyTarget: 200000,
    isActive: true,
    faceEnrollmentStatus: 'approved',
    hasFaceRegistered: true,
    faceApprovedAt: '2026-11-29T10:00:00.000Z',
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    await StorageService.saveUser(mockStaff);
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ name: 'Iron Man', email: 'ironman@parthmobile.com' }),
    });
  });

  test('submits Face Recovery request even when a Device Binding request is already pending', async () => {
    // Existing pending Device Binding request in Firestore
    mockGetDocs.mockResolvedValue({
      empty: false,
      docs: [
        {
          id: 'dcr_staff_uid_1_1000',
          data: () => ({
            id: 'dcr_staff_uid_1_1000',
            userId: 'staff_uid_1',
            reason: 'Reinstalled',
            status: 'pending',
          }),
        },
      ],
    });

    const res = await DeviceBindingService.submitFaceRecoveryRequest(mockStaff);

    expect(res.success).toBe(true);
    expect(res.request?.id.startsWith('fcr_staff_uid_1_')).toBe(true);
    expect(res.request?.requestKind).toBe('face_recovery');
    expect(res.request?.status).toBe('pending');
    expect(res.request?.reason.startsWith('[Face Recovery]')).toBe(true);
    const reqSetCalls = mockSetDoc.mock.calls.filter(([ref]) =>
      ref.path.startsWith('device_change_requests/')
    );
    expect(reqSetCalls).toHaveLength(1);
  });

  test('prevents duplicate pending Face Recovery requests', async () => {
    mockGetDocs.mockResolvedValue({
      empty: false,
      docs: [
        {
          id: 'fcr_staff_uid_1_2000',
          data: () => ({
            id: 'fcr_staff_uid_1_2000',
            userId: 'staff_uid_1',
            reason: '[Face Recovery] Staff re-enrolled face template',
            status: 'pending',
          }),
        },
      ],
    });

    const res = await DeviceBindingService.submitFaceRecoveryRequest(mockStaff);

    expect(res.success).toBe(false);
    expect(res.message).toContain('face recovery request pending');
    const reqSetCalls = mockSetDoc.mock.calls.filter(([ref]) =>
      ref.path.startsWith('device_change_requests/')
    );
    expect(reqSetCalls).toHaveLength(0);
  });

  test('propagates Firestore permission errors honestly without swallowing', async () => {
    mockGetDocs.mockResolvedValue({ empty: true, docs: [] });
    mockSetDoc.mockRejectedValueOnce(new Error('permission-denied: Missing or insufficient permissions'));

    const res = await DeviceBindingService.submitFaceRecoveryRequest(mockStaff);

    expect(res.success).toBe(false);
    expect(res.message).toContain('permission-denied');
  });

  test('transitions staff from RECOVERY_PENDING to ENROLLED_AND_APPROVED once Admin approves', async () => {
    const enrolledAt = '2026-12-01T08:00:00.000Z';
    const approvedAt = '2026-12-01T08:05:00.000Z';

    await StorageService.saveFaceTemplate({
      id: 'ft_1',
      userId: 'staff_uid_1',
      userName: 'Iron Man',
      embeddings: ['emb_1'],
      registeredAt: enrolledAt,
      registeredBy: 'staff_uid_1',
      sampleCount: 1,
      status: 'active',
      approvalStatus: 'pending_recovery',
      modelVersion: 'facenet_512',
    } as any);

    const beforeApproval = await FaceRecognitionService.getBiometricEnrollmentStatus(mockStaff);
    expect(beforeApproval.detailedState).toBe('RECOVERY_PENDING');
    expect(beforeApproval.canVerify).toBe(false);

    const afterApproval = await FaceRecognitionService.getBiometricEnrollmentStatus({
      ...mockStaff,
      faceEnrollmentStatus: 'approved',
      hasFaceRegistered: true,
      faceApprovedAt: approvedAt,
    });
    expect(afterApproval.state).toBe('ENROLLED_AND_READY');
    expect(afterApproval.canVerify).toBe(true);
  });

  test('submits Device Binding request even when a Face Recovery request is already pending', async () => {
    mockGetDocs.mockResolvedValue({
      empty: false,
      docs: [
        {
          id: 'fcr_staff_uid_1_2000',
          data: () => ({
            id: 'fcr_staff_uid_1_2000',
            userId: 'staff_uid_1',
            requestKind: 'face_recovery',
            reason: '[Face Recovery] Staff re-enrolled face template',
            status: 'pending',
          }),
        },
      ],
    });

    const res = await DeviceBindingService.submitDeviceChangeRequest(mockStaff, 'Reinstalled app');

    expect(res.success).toBe(true);
    expect(res.request?.id.startsWith('dcr_staff_uid_1_')).toBe(true);
    expect(res.request?.requestKind).toBe('device');
    expect(res.request?.status).toBe('pending');
  });

  test('preserves exact Firebase errorCode and message when Firestore rejects submission', async () => {
    mockGetDocs.mockResolvedValue({ empty: true, docs: [] });
    mockSetDoc.mockRejectedValueOnce({
      code: 'permission-denied',
      message: 'Missing or insufficient permissions.',
    });

    const res = await DeviceBindingService.submitDeviceChangeRequest(mockStaff, 'Reinstalled app');

    expect(res.success).toBe(false);
    expect(res.errorCode).toBe('permission-denied');
    expect(res.message).toContain('Missing or insufficient permissions.');
    expect(res.message).toContain('permission-denied');
  });

  test('does NOT enter false RECOVERY_PENDING state when Face Recovery Firestore submission fails', async () => {
    const submitSpy = jest
      .spyOn(DeviceBindingService, 'submitFaceRecoveryRequest')
      .mockResolvedValueOnce({
        success: false,
        message: 'Missing or insufficient permissions. (permission-denied)',
        errorCode: 'permission-denied',
      });

    const recRes = await FaceRecognitionService.recoverApprovedFaceTemplateOnDevice({
      user: mockStaff,
      samples: ['base64_sample_1'],
    });

    expect(recRes.success).toBe(false);
    expect(recRes.errorCode).toBe('permission-denied');
    expect(recRes.template?.approvalStatus).toBe('recovery_unsubmitted');

    const status = await FaceRecognitionService.getBiometricEnrollmentStatus(mockStaff);
    expect(status.detailedState).toBe('RECOVERY_SUBMISSION_FAILED');
    expect(status.state).toBe('RE_ENROLLMENT_REQUIRED');
    expect(status.canVerify).toBe(false);

    submitSpy.mockRestore();
  });
});
