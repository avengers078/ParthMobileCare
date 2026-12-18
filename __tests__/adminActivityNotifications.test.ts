import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  buildAdminActivityNotificationId,
  emitAdminActivityNotification,
} from '../src/services/adminActivityNotificationService';
import { LeaveService } from '../src/services/leaveService';
import { LeadService } from '../src/services/leadService';
import { StorageService } from '../src/services/storageService';
import { User } from '../src/types';

const mockActivityStore = new Map<string, any>();
const mockSetDoc = jest.fn(async (ref: any, data: any) => {
  if (ref.col === 'admin_activity_notifications') {
    if (mockActivityStore.has(ref.id)) {
      const err: any = new Error('Document already exists');
      err.code = 'permission-denied';
      throw err;
    }
    mockActivityStore.set(ref.id, { ...data });
  }
});

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    getFirestore: jest.fn(() => ({ _mockDb: true })),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'staff_1' } })),
  },
}));

jest.mock('firebase/firestore', () => ({
  collection: jest.fn((_db: any, col: string) => ({ col })),
  doc: jest.fn((_db: any, col: string, id: string) => ({ col, id, path: `${col}/${id}` })),
  query: jest.fn((colRef: any, ...constraints: any[]) => ({ colRef, constraints })),
  where: jest.fn((field: string, op: string, value: any) => ({ field, op, value })),
  serverTimestamp: jest.fn(() => ({ _serverTimestamp: true })),
  setDoc: (...args: any[]) => (mockSetDoc as any)(...args),
  writeBatch: jest.fn(() => {
    const ops: Array<{ ref: any; data: any }> = [];
    return {
      set: (ref: any, data: any) => {
        ops.push({ ref, data });
      },
      commit: async () => {
        for (const op of ops) {
          await mockSetDoc(op.ref, op.data);
        }
      },
    };
  }),
  getDocs: jest.fn(async () => ({ docs: [] })),
  onSnapshot: jest.fn(),
}));

const staffUser: User = {
  id: 'staff_1',
  name: 'Iron Man',
  email: 'ironman@pmc.in',
  phone: '9876543210',
  role: 'staff',
  designation: 'Sales Executive',
  joinedDate: '2026-01-01',
  basicSalary: 15000,
  monthlyTarget: 100000,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('Admin Activity Notification Emitter (Staff App)', () => {
  beforeEach(async () => {
    mockActivityStore.clear();
    jest.clearAllMocks();
    await AsyncStorage.clear();
    StorageService.clearMemoryCache();
  });

  it('creates one Attendance notification when staff submits a leave request and prevents duplicates on retry', async () => {
    const leave = await LeaveService.submitLeaveRequest({
      staffId: staffUser.id,
      staffName: staffUser.name,
      leaveType: 'casual',
      fromDate: '2026-12-20',
      toDate: '2026-12-21',
      reason: 'Personal work',
    });

    await new Promise(r => setTimeout(r, 10));
    const expectedId = buildAdminActivityNotificationId('leave_submitted', leave.id);
    const notif = mockActivityStore.get(expectedId);
    expect(notif).toBeDefined();
    expect(notif.module).toBe('attendance');
    expect(notif.actorId).toBe('staff_1');
    expect(notif.actorName).toBe('Iron Man');
    expect(notif.read).toBe(false);

    // Retry with same event & record ID must not create a duplicate or throw
    const retried = await emitAdminActivityNotification({
      module: 'attendance',
      eventType: 'leave_submitted',
      actorId: staffUser.id,
      actorName: staffUser.name,
      recordId: leave.id,
      title: 'Leave Request Submitted',
      description: 'Retry',
    });
    expect(retried).toBe(false);
    expect(mockActivityStore.size).toBe(1);
  });

  it('creates one Leads notification when staff creates a new lead', async () => {
    const lead = await LeadService.createLead(
      {
        name: 'Vinod Sharma',
        phone: '9876500001',
        interestedBrand: 'Apple',
        interestedModel: 'iPhone 15',
        budget: 65000,
        remarks: 'Walk-in inquiry',
      },
      staffUser
    );

    await new Promise(r => setTimeout(r, 10));
    const expectedId = buildAdminActivityNotificationId('lead_created', lead.id);
    const notif = mockActivityStore.get(expectedId);
    expect(notif).toBeDefined();
    expect(notif.module).toBe('leads');
    expect(notif.recordId).toBe(lead.id);
    expect(notif.read).toBe(false);
  });

  it('creates Second-Hand notification without exposing financial or KYC fields and skips admin-originated events', async () => {
    await emitAdminActivityNotification({
      module: 'secondhand',
      eventType: 'secondhand_purchase_created',
      actorId: 'staff_1',
      actorName: 'Iron Man',
      actorRole: 'staff',
      recordId: 'pur_99',
      title: 'Second-Hand Purchase Recorded',
      description: 'Iron Man submitted a second-hand device purchase (Apple iPhone 14).',
    });

    const shId = buildAdminActivityNotificationId('secondhand_purchase_created', 'pur_99');
    const shNotif = mockActivityStore.get(shId);
    expect(shNotif.module).toBe('secondhand');
    expect(shNotif.description).not.toMatch(/purchaseAmount|profit|aadhaar/i);

    const adminSkipped = await emitAdminActivityNotification({
      module: 'leads',
      eventType: 'lead_created',
      actorId: 'admin_1',
      actorName: 'Parth Patel',
      actorRole: 'admin',
      recordId: 'lead_admin_1',
      title: 'New Customer Lead',
      description: 'Admin lead',
    });
    expect(adminSkipped).toBe(false);
  });
});
