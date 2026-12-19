import AsyncStorage from '@react-native-async-storage/async-storage';
import { LeaveService } from '../src/services/leaveService';
import {
  mergeApprovedLeavesIntoAttendance,
  validateLeaveRequestInput,
} from '../src/utils/leaveUtils';
import { AttendanceRecord, LeaveRequest } from '../src/types';

const mockLeaveStore = new Map<string, LeaveRequest>();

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
  setDoc: jest.fn(async (ref: any, data: LeaveRequest) => {
    mockLeaveStore.set(ref.id, { ...data });
  }),
  serverTimestamp: jest.fn(() => ({ _serverTimestamp: true })),
  writeBatch: jest.fn(() => {
    const ops: Array<() => void> = [];
    return {
      set: (ref: any, data: any) => {
        ops.push(() => {
          if (ref.col === 'leave_requests') {
            mockLeaveStore.set(ref.id, { ...data });
          }
        });
      },
      commit: async () => {
        ops.forEach(op => op());
      },
    };
  }),
  getDocs: jest.fn(async (q: any) => {
    const staffConstraint = q.constraints?.find((c: any) => c.field === 'staffId');
    const docs = Array.from(mockLeaveStore.values())
      .filter(r => !staffConstraint || r.staffId === staffConstraint.value)
      .map(r => ({ id: r.id, data: () => ({ ...r }) }));
    return { docs };
  }),
  onSnapshot: jest.fn(),
}));

describe('Staff Leave Management (RN)', () => {
  beforeEach(async () => {
    mockLeaveStore.clear();
    jest.clearAllMocks();
    await AsyncStorage.clear();
  });

  it('creates a pending leave request for staff and returns it in getMyLeaveRequests', async () => {
    const created = await LeaveService.submitLeaveRequest({
      staffId: 'staff_1',
      staffName: 'Ramesh',
      branchId: 'branch_1',
      branchName: 'Main Store',
      leaveType: 'casual',
      fromDate: '2026-12-20',
      toDate: '2026-12-21',
      reason: 'Family function',
    });

    expect(created.status).toBe('pending');
    expect(created.staffId).toBe('staff_1');
    expect(created.leaveType).toBe('casual');

    const myRequests = await LeaveService.getMyLeaveRequests('staff_1');
    expect(myRequests).toHaveLength(1);
    expect(myRequests[0].id).toBe(created.id);

    const otherStaffRequests = await LeaveService.getMyLeaveRequests('staff_2');
    expect(otherStaffRequests).toHaveLength(0);
  });

  it('prevents invalid date ranges, short reasons, and duplicate overlapping pending/approved requests', async () => {
    await LeaveService.submitLeaveRequest({
      staffId: 'staff_1',
      staffName: 'Ramesh',
      leaveType: 'sick',
      fromDate: '2026-12-20',
      toDate: '2026-12-22',
      reason: 'Fever and rest',
    });

    await expect(
      LeaveService.submitLeaveRequest({
        staffId: 'staff_1',
        staffName: 'Ramesh',
        leaveType: 'casual',
        fromDate: '2026-12-25',
        toDate: '2026-12-24',
        reason: 'Invalid range',
      })
    ).rejects.toThrow(/earlier than From Date/i);

    await expect(
      LeaveService.submitLeaveRequest({
        staffId: 'staff_1',
        staffName: 'Ramesh',
        leaveType: 'casual',
        fromDate: '2026-12-26',
        toDate: '2026-12-26',
        reason: 'ok',
      })
    ).rejects.toThrow(/at least 3 characters/i);

    await expect(
      LeaveService.submitLeaveRequest({
        staffId: 'staff_1',
        staffName: 'Ramesh',
        leaveType: 'emergency',
        fromDate: '2026-12-21',
        toDate: '2026-12-23',
        reason: 'Overlapping request',
      })
    ).rejects.toThrow(/overlapping/i);

    // Rejected requests do NOT block re-applying for the same dates
    const errAfterRejection = validateLeaveRequestInput(
      {
        staffId: 'staff_1',
        leaveType: 'casual',
        fromDate: '2026-12-20',
        toDate: '2026-12-21',
        reason: 'Resubmitting leave',
      },
      [
        {
          id: 'leave_rej_1',
          staffId: 'staff_1',
          staffName: 'Ramesh',
          leaveType: 'casual',
          fromDate: '2026-12-20',
          toDate: '2026-12-21',
          reason: 'Old reason',
          status: 'rejected',
          rejectionReason: 'Peak day',
          createdAt: '2026-12-17T00:00:00.000Z',
        },
      ]
    );
    expect(errAfterRejection).toBeNull();
  });

  it('shows updated approval/rejection status and merges ONLY approved leaves into Attendance without overwriting punch records', async () => {
    const existingPunch: AttendanceRecord = {
      id: 'att_staff_1_2026-12-20',
      userId: 'staff_1',
      userName: 'Ramesh',
      userRole: 'staff',
      date: '2026-12-20',
      punchInTime: '10:02:00',
      punchOutTime: '20:05:00',
      status: 'present',
      totalHours: 10,
      isLate: false,
      isEarlyExit: false,
    };

    const requests: LeaveRequest[] = [
      {
        id: 'leave_app_1',
        staffId: 'staff_1',
        staffName: 'Ramesh',
        leaveType: 'casual',
        fromDate: '2026-12-20',
        toDate: '2026-12-21',
        reason: 'Personal work',
        status: 'approved',
        createdAt: '2026-12-17T00:00:00.000Z',
      },
      {
        id: 'leave_pend_1',
        staffId: 'staff_1',
        staffName: 'Ramesh',
        leaveType: 'sick',
        fromDate: '2026-12-22',
        toDate: '2026-12-22',
        reason: 'Doctor checkup',
        status: 'pending',
        createdAt: '2026-12-17T00:00:00.000Z',
      },
      {
        id: 'leave_rej_1',
        staffId: 'staff_1',
        staffName: 'Ramesh',
        leaveType: 'other',
        fromDate: '2026-12-23',
        toDate: '2026-12-23',
        reason: 'Trip',
        status: 'rejected',
        rejectionReason: 'Insufficient staff',
        createdAt: '2026-12-17T00:00:00.000Z',
      },
    ];

    const merged = mergeApprovedLeavesIntoAttendance([existingPunch], requests, {
      userRole: 'staff',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });

    // 2026-12-20 keeps original punch record; 2026-12-21 gets virtual LEAVE; 22 & 23 (pending/rejected) excluded
    expect(merged).toHaveLength(2);
    const dec20 = merged.find(r => r.date === '2026-12-20');
    const dec21 = merged.find(r => r.date === '2026-12-21');
    expect(dec20?.status).toBe('present');
    expect(dec20?.punchInTime).toBe('10:02:00');
    expect(dec21?.status).toBe('leave');
    expect(merged.some(r => r.date === '2026-12-22' || r.date === '2026-12-23')).toBe(false);
  });
});
