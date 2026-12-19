import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ApiService } from '../services/api';
import { mergeApprovedLeavesIntoAttendance } from '../utils/leaveUtils';
import { AttendanceRecord, LeaveRequest } from '../types';

const mockLeaveDocs = new Map<string, any>();
const mockNotifDocs = new Map<string, any>();
const mockAuditLogs: any[] = [];

vi.mock('../services/firebase', () => ({
  db: { _mock: true },
  auth: { currentUser: { uid: 'admin_1', email: 'parthmobilecare07@gmail.com' } },
  FIRESTORE_COLLECTIONS: {
    USERS: 'users',
    ATTENDANCE: 'attendance',
    LEADS: 'leads',
    MOBILE_PRICES: 'mobile_prices',
    MOBILE_PRICES_PUBLIC: 'mobile_prices_public',
    SECOND_HAND_PURCHASES: 'second_hand_purchases',
    SECOND_HAND_SALES: 'second_hand_sales',
    SALES_TARGETS: 'sales_targets',
    SALARY_SLIPS: 'salary_slips',
    NOTIFICATIONS: 'notifications',
    SHOP_CONFIG: 'shop_config',
    BRANCHES: 'branches',
    DEVICE_CHANGE_REQUESTS: 'device_change_requests',
    LEAVE_REQUESTS: 'leave_requests',
  },
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, name) => ({ name })),
  doc: vi.fn((_db, col, id) => ({ col, id, path: `${col}/${id}` })),
  query: vi.fn((colRef, ...rest) => ({ colRef, rest })),
  orderBy: vi.fn(),
  setDoc: vi.fn(async (ref, data) => {
    if (ref.col === 'notifications') mockNotifDocs.set(ref.id, data);
    if (ref.col === 'admin_audit_logs') mockAuditLogs.push(data);
  }),
  runTransaction: vi.fn(async (_db, fn) => {
    const tx = {
      get: async (ref: any) => {
        const d = mockLeaveDocs.get(ref.id);
        return { exists: () => Boolean(d), id: ref.id, data: () => (d ? { ...d } : undefined) };
      },
      update: (ref: any, partial: Record<string, any>) => {
        const existing = mockLeaveDocs.get(ref.id) || {};
        mockLeaveDocs.set(ref.id, { ...existing, ...partial });
      },
    };
    return fn(tx);
  }),
}));

describe('Admin Leave Requests Management', () => {
  beforeEach(() => {
    mockLeaveDocs.clear();
    mockNotifDocs.clear();
    mockAuditLogs.length = 0;
    vi.clearAllMocks();
  });

  it('approves pending leave atomically, notifies staff, and blocks duplicate re-approval', async () => {
    mockLeaveDocs.set('leave_1', {
      id: 'leave_1',
      staffId: 'staff_1',
      staffName: 'Ramesh',
      leaveType: 'casual',
      fromDate: '2026-12-20',
      toDate: '2026-12-21',
      reason: 'Family event',
      status: 'pending',
      createdAt: '2026-12-17T00:00:00.000Z',
    });

    const approved = await ApiService.reviewLeaveRequest('leave_1', 'approved', {
      id: 'admin_1',
      name: 'Parth Patel',
    });

    expect(approved.status).toBe('approved');
    expect(approved.reviewedBy).toBe('admin_1');
    expect(mockLeaveDocs.get('leave_1')?.status).toBe('approved');
    expect(mockNotifDocs.get('notif_leave_leave_1_approved')?.userId).toBe('staff_1');
    expect(mockNotifDocs.get('notif_leave_leave_1_approved')?.type).toBe('attendance');

    await expect(
      ApiService.reviewLeaveRequest('leave_1', 'rejected', { id: 'admin_1', name: 'Parth Patel' }, 'Late')
    ).rejects.toThrow(/already been approved/i);
  });

  it('rejects pending leave with optional rejection reason and notifies staff', async () => {
    mockLeaveDocs.set('leave_2', {
      id: 'leave_2',
      staffId: 'staff_2',
      staffName: 'Suresh',
      leaveType: 'sick',
      fromDate: '2026-12-22',
      toDate: '2026-12-22',
      reason: 'Checkup',
      status: 'pending',
      createdAt: '2026-12-17T00:00:00.000Z',
    });

    const rejected = await ApiService.reviewLeaveRequest(
      'leave_2',
      'rejected',
      { id: 'admin_1', name: 'Parth Patel' },
      'High store traffic'
    );

    expect(rejected.status).toBe('rejected');
    expect(rejected.rejectionReason).toBe('High store traffic');
    expect(mockNotifDocs.get('notif_leave_leave_2_rejected')?.body).toContain('High store traffic');
  });

  it('merges only approved leaves into Admin Attendance records without overwriting punches', () => {
    const punch: AttendanceRecord = {
      id: 'att_1',
      userId: 'staff_1',
      userName: 'Ramesh',
      userRole: 'staff',
      date: '2026-12-20',
      punchInTime: '09:55:00',
      status: 'present',
      totalHours: 9,
      isLate: false,
      isEarlyExit: false,
    };
    const leaves: LeaveRequest[] = [
      {
        id: 'l1',
        staffId: 'staff_1',
        staffName: 'Ramesh',
        leaveType: 'casual',
        fromDate: '2026-12-20',
        toDate: '2026-12-21',
        reason: 'Leave',
        status: 'approved',
        createdAt: '2026-12-17T00:00:00.000Z',
      },
      {
        id: 'l2',
        staffId: 'staff_1',
        staffName: 'Ramesh',
        leaveType: 'sick',
        fromDate: '2026-12-22',
        toDate: '2026-12-22',
        reason: 'Pending',
        status: 'pending',
        createdAt: '2026-12-17T00:00:00.000Z',
      },
    ];

    const merged = mergeApprovedLeavesIntoAttendance([punch], leaves);
    expect(merged).toHaveLength(2);
    expect(merged.find(r => r.date === '2026-12-20')?.status).toBe('present');
    expect(merged.find(r => r.date === '2026-12-21')?.status).toBe('leave');
    expect(merged.some(r => r.date === '2026-12-22')).toBe(false);
  });
});
