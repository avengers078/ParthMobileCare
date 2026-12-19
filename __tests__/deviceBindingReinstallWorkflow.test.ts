import { User } from '../src/types';

const mockSetDoc = jest.fn<Promise<void>, [unknown, Record<string, any>]>(async () => undefined);
const mockGetDoc = jest.fn<
  Promise<{ exists: () => boolean; data: () => Record<string, unknown> }>,
  []
>(async () => ({ exists: () => false, data: () => ({}) }));
const mockGetDocs = jest.fn(async () => ({ empty: true, docs: [] as any[] }));
const mockDoc = jest.fn((_db: any, col: string, id: string) => ({ col, id }));
const mockCollection = jest.fn((_db: any, col: string) => ({ col }));
const mockQuery = jest.fn((...args: any[]) => ({ args }));
const mockWhere = jest.fn((field: string, op: string, val: any) => ({ field, op, val }));

jest.mock('firebase/firestore', () => ({
  doc: (...args: any[]) => (mockDoc as any)(...args),
  getDoc: (...args: any[]) => (mockGetDoc as any)(...args),
  getDocs: (...args: any[]) => (mockGetDocs as any)(...args),
  setDoc: (...args: any[]) => (mockSetDoc as any)(...args),
  collection: (...args: any[]) => (mockCollection as any)(...args),
  query: (...args: any[]) => (mockQuery as any)(...args),
  where: (...args: any[]) => (mockWhere as any)(...args),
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

const mockDb = { _mock: true };
jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    getFirestore: jest.fn(() => mockDb),
  },
}));

const mockGetDeviceInfo = jest.fn(async () => ({
  installationId: 'dev_new_install_123',
  publicKey: 'pk_new_123',
  model: 'Pixel 8',
  platform: 'android',
  isHardwareBacked: true,
}));

jest.mock('../src/services/deviceSecurityService', () => ({
  DeviceSecurityService: {
    getDeviceInfo: (...args: any[]) => (mockGetDeviceInfo as any)(...args),
  },
}));

const mockSaveUser = jest.fn(async () => undefined);
const mockSaveDeviceChangeRequest = jest.fn(async () => undefined);
const mockGetDeviceChangeRequests = jest.fn(async () => []);
const mockAddAttendanceAuditLog = jest.fn(async () => undefined);

jest.mock('../src/services/storageService', () => ({
  StorageService: {
    saveUser: (...args: any[]) => (mockSaveUser as any)(...args),
    saveDeviceChangeRequest: (...args: any[]) => (mockSaveDeviceChangeRequest as any)(...args),
    getDeviceChangeRequests: (...args: any[]) => (mockGetDeviceChangeRequests as any)(...args),
    addAttendanceAuditLog: (...args: any[]) => (mockAddAttendanceAuditLog as any)(...args),
  },
}));

import { DeviceBindingService } from '../src/services/deviceBindingService';

const baseStaff: User = {
  id: 'staff_uid_1',
  name: 'Ramnivas',
  email: 'ramnivas@example.com',
  phone: '9876543210',
  role: 'staff',
  designation: 'Sales Executive',
  joinedDate: '2026-01-01',
  basicSalary: 15000,
  monthlyTarget: 100000,
  isActive: true,
  registrationStatus: 'approved',
  deviceId: 'dev_old_install_999',
  deviceModel: 'Vivo V27',
  deviceBindingStatus: 'approved',
};

describe('Issue 2: Device Binding & Reinstall Approval Workflow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetDocs.mockResolvedValue({ empty: true, docs: [] });
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({
        name: 'Ramnivas',
        email: 'ramnivas@example.com',
        deviceId: 'dev_old_install_999',
        deviceModel: 'Vivo V27',
        deviceBindingStatus: 'approved',
      }),
    });
  });

  it('approves existing bound device normally when installationId matches', async () => {
    mockGetDeviceInfo.mockResolvedValueOnce({
      installationId: 'dev_old_install_999',
      publicKey: 'pk_old',
      model: 'Vivo V27',
      platform: 'android',
      isHardwareBacked: true,
    });
    const res = await DeviceBindingService.checkDeviceStatus(baseStaff);
    expect(res.status).toBe('APPROVED');
    expect(res.canPunch).toBe(true);
  });

  it('detects DEVICE_MISMATCH after reinstall and creates an Admin-visible device_change_requests doc', async () => {
    const mismatch = await DeviceBindingService.checkDeviceStatus(baseStaff);
    expect(mismatch.status).toBe('DEVICE_MISMATCH');
    expect(mismatch.canPunch).toBe(false);

    const submit = await DeviceBindingService.submitDeviceChangeRequest(
      baseStaff,
      'Reinstalled app on same phone after OS update'
    );
    expect(submit.success).toBe(true);
    const reqCalls = mockSetDoc.mock.calls.filter(([ref]: any[]) => ref?.col === 'device_change_requests');
    expect(reqCalls).toHaveLength(1);
    expect(reqCalls[0][1]).toMatchObject({
      userId: 'staff_uid_1',
      newDeviceId: 'dev_new_install_123',
      status: 'pending',
    });
  });

  it('prevents duplicate pending requests on repeated retries (idempotent)', async () => {
    mockGetDocs.mockResolvedValueOnce({
      empty: false,
      docs: [
        {
          id: 'dcr_existing_1',
          data: () => ({
            id: 'dcr_existing_1',
            userId: 'staff_uid_1',
            newDeviceId: 'dev_new_install_123',
            status: 'pending',
          }),
        },
      ],
    });

    const retry = await DeviceBindingService.submitDeviceChangeRequest(
      baseStaff,
      'Reinstalled app on same phone'
    );
    expect(retry.success).toBe(false);
    expect(retry.request?.id).toBe('dcr_existing_1');
    expect(mockSetDoc).not.toHaveBeenCalled();
  });

  it('surfaces Firestore permission/network errors instead of faking local pending_approval', async () => {
    mockSetDoc.mockRejectedValueOnce(new Error('permission-denied: Missing or insufficient permissions.'));
    const res = await DeviceBindingService.registerDevice({
      ...baseStaff,
      deviceId: undefined,
      deviceBindingStatus: 'unregistered',
    });
    expect(res.success).toBe(false);
    expect(res.message).toContain('permission-denied');
    expect(mockSaveDeviceChangeRequest).not.toHaveBeenCalled();
  });

  it('creates an explicit [Face Recovery] request in device_change_requests', async () => {
    const res = await DeviceBindingService.submitFaceRecoveryRequest(baseStaff);
    expect(res.success).toBe(true);
    const reqCalls = mockSetDoc.mock.calls.filter(([ref]: any[]) => ref?.col === 'device_change_requests');
    expect(reqCalls).toHaveLength(1);
    expect(reqCalls[0][1].reason).toContain('[Face Recovery]');
  });

  it('returns REJECTED when the latest request for the current device was rejected by Admin', async () => {
    mockGetDocs
      .mockResolvedValueOnce({ empty: true, docs: [] }) // pending check
      .mockResolvedValueOnce({
        empty: false,
        docs: [
          {
            id: 'dcr_rej_1',
            data: () => ({
              id: 'dcr_rej_1',
              userId: 'staff_uid_1',
              newDeviceId: 'dev_new_install_123',
              status: 'rejected',
              rejectionReason: 'Unauthorized phone',
              reviewedAt: '2026-12-01T10:00:00Z',
            }),
          },
        ],
      });

    const status = await DeviceBindingService.checkDeviceStatus(baseStaff);
    expect(status.status).toBe('REJECTED');
    expect(status.canPunch).toBe(false);
    expect(status.rejectionReason).toBe('Unauthorized phone');
  });
});
