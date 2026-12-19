import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ApiService } from '../services/api';
import {
  computeModuleUnreadCounts,
  formatBadgeCount,
} from '../utils/adminActivityUtils';
import { AdminActivityNotification } from '../types';

const mockActivityDocs = new Map<string, any>();
const mockLeaveDocs = new Map<string, any>();
const mockDeviceReqDocs = new Map<string, any>();
const mockLeadDocs = new Map<string, any>();
let latestSnapshotCallback: ((snap: any) => void) | null = null;
let failNextActivityUpdate = false;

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
    ADMIN_ACTIVITY_NOTIFICATIONS: 'admin_activity_notifications',
  },
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, name) => ({ name })),
  doc: vi.fn((_db, col, id) => ({ col, id })),
  query: vi.fn((colRef, ...rest) => ({ colRef, rest })),
  orderBy: vi.fn(),
  limit: vi.fn(),
  onSnapshot: vi.fn((_q, cb) => {
    latestSnapshotCallback = cb;
    return () => {
      latestSnapshotCallback = null;
    };
  }),
  serverTimestamp: vi.fn(() => ({ _serverTimestamp: true })),
  deleteField: vi.fn(() => ({ _deleteField: true })),
  getDoc: vi.fn(async (ref: any) => {
    if (ref.col === 'admin_activity_notifications') {
      const d = mockActivityDocs.get(ref.id);
      return { exists: () => Boolean(d), id: ref.id, data: () => (d ? { ...d } : undefined) };
    }
    if (ref.col === 'leave_requests') {
      const d = mockLeaveDocs.get(ref.id);
      return { exists: () => Boolean(d), id: ref.id, data: () => (d ? { ...d } : undefined) };
    }
    return { exists: () => false, id: ref.id, data: () => undefined };
  }),
  setDoc: vi.fn(async (ref: any, data: any) => {
    if (ref.col === 'leads') {
      mockLeadDocs.set(ref.id, { ...data });
    }
  }),
  deleteDoc: vi.fn(async (ref: any) => {
    if (ref.col === 'leads') {
      mockLeadDocs.delete(ref.id);
    }
  }),
  updateDoc: vi.fn(async (ref: any, partial: Record<string, any>) => {
    if (ref.col === 'admin_activity_notifications') {
      if (failNextActivityUpdate) {
        failNextActivityUpdate = false;
        throw new Error('Transient Firestore error');
      }
      const existing = mockActivityDocs.get(ref.id) || {};
      mockActivityDocs.set(ref.id, { ...existing, ...partial });
    } else if (ref.col === 'device_change_requests') {
      const existing = mockDeviceReqDocs.get(ref.id);
      if (!existing) throw new Error('Device change request not found');
      mockDeviceReqDocs.set(ref.id, { ...existing, ...partial });
    }
  }),
  runTransaction: vi.fn(async (_db, fn) => {
    const txStaged = new Map<string, { col: string; id: string; data: any }>();
    const tx = {
      get: async (ref: any) => {
        const store = ref.col === 'leave_requests' ? mockLeaveDocs : mockActivityDocs;
        const d = store.get(ref.id);
        return { exists: () => Boolean(d), id: ref.id, data: () => (d ? { ...d } : undefined) };
      },
      update: (ref: any, partial: Record<string, any>) => {
        const store = ref.col === 'leave_requests' ? mockLeaveDocs : mockActivityDocs;
        const existing = store.get(ref.id) || {};
        txStaged.set(`${ref.col}/${ref.id}`, { col: ref.col, id: ref.id, data: { ...existing, ...partial } });
      },
    };
    const result = await fn(tx);
    for (const entry of txStaged.values()) {
      const store = entry.col === 'leave_requests' ? mockLeaveDocs : mockActivityDocs;
      store.set(entry.id, entry.data);
    }
    return result;
  }),
  writeBatch: vi.fn(() => {
    const ops: Array<() => void> = [];
    return {
      set: (ref: any, data: Record<string, any>) => {
        ops.push(() => {
          if (ref.col === 'second_hand_sales') return;
        });
      },
      update: (ref: any, partial: Record<string, any>) => {
        ops.push(() => {
          if (ref.col === 'admin_activity_notifications') {
            const existing = mockActivityDocs.get(ref.id) || {};
            mockActivityDocs.set(ref.id, { ...existing, ...partial });
          } else if (ref.col === 'device_change_requests') {
            const existing = mockDeviceReqDocs.get(ref.id) || {};
            mockDeviceReqDocs.set(ref.id, { ...existing, ...partial });
          }
        });
      },
      commit: async () => {
        ops.forEach(fn => fn());
      },
    };
  }),
}));

const sampleItems: AdminActivityNotification[] = [
  {
    id: 'act_1',
    module: 'attendance',
    eventType: 'leave_submitted',
    actorId: 's1',
    actorName: 'Iron Man',
    recordId: 'leave_1',
    title: 'Leave Request Submitted',
    description: 'Iron Man submitted a leave request.',
    createdAt: '2026-12-17T08:00:00.000Z',
    read: false,
  },
  {
    id: 'act_2',
    module: 'attendance',
    eventType: 'leave_submitted',
    actorId: 's2',
    actorName: 'Ramesh',
    recordId: 'leave_2',
    title: 'Leave Request Submitted',
    description: 'Ramesh submitted a leave request.',
    createdAt: '2026-12-17T08:05:00.000Z',
    read: false,
  },
  {
    id: 'act_3',
    module: 'leads',
    eventType: 'lead_created',
    actorId: 's1',
    actorName: 'Iron Man',
    recordId: 'lead_1',
    title: 'New Customer Lead',
    description: 'Iron Man added a new lead.',
    createdAt: '2026-12-17T08:10:00.000Z',
    read: false,
  },
  {
    id: 'act_4',
    module: 'secondhand',
    eventType: 'secondhand_purchase_created',
    actorId: 's1',
    actorName: 'Iron Man',
    recordId: 'pur_1',
    title: 'Second-Hand Purchase Recorded',
    description: 'Iron Man submitted a purchase.',
    createdAt: '2026-12-17T08:15:00.000Z',
    read: true,
  },
];

describe('Admin Dashboard Module Notifications & Unread Counts', () => {
  beforeEach(() => {
    mockActivityDocs.clear();
    mockLeaveDocs.clear();
    mockDeviceReqDocs.clear();
    mockLeadDocs.clear();
    failNextActivityUpdate = false;
    sampleItems.forEach(i => mockActivityDocs.set(i.id, { ...i }));
    vi.clearAllMocks();
  });

  it('computes module-specific unread counts and formats badges (0 hidden, 1..99, 99+)', () => {
    const counts = computeModuleUnreadCounts(sampleItems);
    expect(counts.attendance).toBe(2);
    expect(counts.leads).toBe(1);
    expect(counts.secondhand).toBe(0);
    expect(counts.staff).toBe(0);

    expect(formatBadgeCount(0)).toBeUndefined();
    expect(formatBadgeCount(3)).toBe('3');
    expect(formatBadgeCount(99)).toBe('99');
    expect(formatBadgeCount(105)).toBe('99+');
  });

  it('marks a single notification read without deleting history or affecting other modules', async () => {
    await ApiService.markAdminActivityRead('act_1', 'admin_1');
    expect(mockActivityDocs.get('act_1')?.read).toBe(true);
    expect(mockActivityDocs.get('act_1')?.readBy).toBe('admin_1');

    const updatedList = Array.from(mockActivityDocs.values());
    const counts = computeModuleUnreadCounts(updatedList);
    expect(counts.attendance).toBe(1);
    expect(counts.leads).toBe(1);
  });

  it('marks all unread notifications in one module read while keeping other modules unread', async () => {
    const count = await ApiService.markAllModuleActivityRead('attendance', sampleItems, 'admin_1');
    expect(count).toBe(2);
    expect(mockActivityDocs.get('act_1')?.read).toBe(true);
    expect(mockActivityDocs.get('act_2')?.read).toBe(true);
    expect(mockActivityDocs.get('act_3')?.read).toBe(false);

    const counts = computeModuleUnreadCounts(Array.from(mockActivityDocs.values()));
    expect(counts.attendance).toBe(0);
    expect(counts.leads).toBe(1);
  });

  it('subscribes to real-time updates and normalizes server timestamps', () => {
    const received: AdminActivityNotification[][] = [];
    const unsub = ApiService.subscribeToAdminActivityNotifications(items => received.push(items));

    expect(latestSnapshotCallback).toBeTypeOf('function');
    latestSnapshotCallback?.({
      docs: [
        {
          id: 'act_live_1',
          data: () => ({
            module: 'secondhand',
            eventType: 'secondhand_sale_created',
            actorId: 's1',
            actorName: 'Iron Man',
            recordId: 'sale_1',
            title: 'Second-Hand Sale Completed',
            description: 'Iron Man completed a sale.',
            createdAt: { toDate: () => new Date('2026-12-17T08:20:00.000Z') },
            read: false,
          }),
        },
      ],
    });

    expect(received).toHaveLength(1);
    expect(received[0][0].createdAt).toBe('2026-12-17T08:20:00.000Z');
    expect(computeModuleUnreadCounts(received[0]).secondhand).toBe(1);
    unsub();
  });

  it('automatically marks leave notification read on approval and rejection without clearing other notifications', async () => {
    mockActivityDocs.clear();
    mockLeaveDocs.set('leave_a1', {
      id: 'leave_a1',
      staffId: 's1',
      staffName: 'Iron Man',
      leaveType: 'casual',
      fromDate: '2026-12-20',
      toDate: '2026-12-21',
      reason: 'Personal',
      status: 'pending',
      createdAt: '2026-12-17T08:00:00.000Z',
    });
    mockLeaveDocs.set('leave_a2', {
      id: 'leave_a2',
      staffId: 's2',
      staffName: 'Ramesh',
      leaveType: 'sick',
      fromDate: '2026-12-22',
      toDate: '2026-12-22',
      reason: 'Fever',
      status: 'pending',
      createdAt: '2026-12-17T08:05:00.000Z',
    });
    mockActivityDocs.set('act_leave_submitted_leave_a1', {
      id: 'act_leave_submitted_leave_a1',
      module: 'attendance',
      eventType: 'leave_submitted',
      actorId: 's1',
      actorName: 'Iron Man',
      recordId: 'leave_a1',
      title: 'Leave Request Submitted',
      description: 'Iron Man submitted leave.',
      createdAt: '2026-12-17T08:00:00.000Z',
      read: false,
    });
    mockActivityDocs.set('act_leave_submitted_leave_a2', {
      id: 'act_leave_submitted_leave_a2',
      module: 'attendance',
      eventType: 'leave_submitted',
      actorId: 's2',
      actorName: 'Ramesh',
      recordId: 'leave_a2',
      title: 'Leave Request Submitted',
      description: 'Ramesh submitted leave.',
      createdAt: '2026-12-17T08:05:00.000Z',
      read: false,
    });

    expect(computeModuleUnreadCounts(Array.from(mockActivityDocs.values())).attendance).toBe(2);

    // Approve leave_a1 -> marks only act_leave_submitted_leave_a1 as read, preserves history
    await ApiService.reviewLeaveRequest('leave_a1', 'approved', { id: 'admin_1', name: 'Parth Patel' });

    const notif1 = mockActivityDocs.get('act_leave_submitted_leave_a1');
    const notif2 = mockActivityDocs.get('act_leave_submitted_leave_a2');
    expect(notif1?.read).toBe(true);
    expect(notif1?.readBy).toBe('admin_1');
    expect(typeof notif1?.readAt).toBe('string');
    expect(Number.isNaN(Date.parse(notif1?.readAt))).toBe(false);
    expect(notif2?.read).toBe(false);
    expect(computeModuleUnreadCounts(Array.from(mockActivityDocs.values())).attendance).toBe(1);

    // Reject leave_a2 -> marks act_leave_submitted_leave_a2 as read, badge drops to 0
    await ApiService.reviewLeaveRequest('leave_a2', 'rejected', { id: 'admin_1', name: 'Parth Patel' }, 'Busy day');
    expect(mockActivityDocs.get('act_leave_submitted_leave_a2')?.read).toBe(true);
    expect(mockActivityDocs.get('act_leave_submitted_leave_a2')?.readBy).toBe('admin_1');
    expect(computeModuleUnreadCounts(Array.from(mockActivityDocs.values())).attendance).toBe(0);
    expect(mockActivityDocs.size).toBe(2);
  });

  it('keeps notification unread when leave approval fails', async () => {
    mockActivityDocs.clear();
    mockActivityDocs.set('act_leave_submitted_leave_missing', {
      id: 'act_leave_submitted_leave_missing',
      module: 'attendance',
      eventType: 'leave_submitted',
      actorId: 's1',
      actorName: 'Iron Man',
      recordId: 'leave_missing',
      title: 'Leave Request Submitted',
      description: 'Iron Man submitted leave.',
      createdAt: '2026-12-17T08:00:00.000Z',
      read: false,
    });

    await expect(
      ApiService.reviewLeaveRequest('leave_missing', 'approved', { id: 'admin_1', name: 'Parth Patel' })
    ).rejects.toThrow(/not found/i);

    expect(mockActivityDocs.get('act_leave_submitted_leave_missing')?.read).toBe(false);
    expect(computeModuleUnreadCounts(Array.from(mockActivityDocs.values())).attendance).toBe(1);
  });

  it('resolves device change, face recovery, and lead notifications only for matching records and allows safe retry', async () => {
    mockActivityDocs.clear();
    mockDeviceReqDocs.set('dcr_1', {
      id: 'dcr_1',
      userId: 's1',
      userName: 'Iron Man',
      userEmail: 'ironman@pmc.in',
      newDeviceId: 'dev_2',
      newDevicePublicKey: 'pk_2',
      newDeviceModel: 'Pixel 8',
      newDevicePlatform: 'android',
      requestKind: 'device',
      reason: 'New phone',
      status: 'pending',
      createdAt: '2026-12-17T08:00:00.000Z',
    });
    mockDeviceReqDocs.set('fcr_1', {
      id: 'fcr_1',
      userId: 's2',
      userName: 'Ramesh',
      userEmail: 'ramesh@pmc.in',
      newDeviceId: 'dev_3',
      newDevicePublicKey: 'pk_3',
      newDeviceModel: 'Pixel 8',
      newDevicePlatform: 'android',
      requestKind: 'face_recovery',
      reason: 'Face recovery',
      status: 'pending',
      createdAt: '2026-12-17T08:00:00.000Z',
    });
    mockActivityDocs.set('act_device_change_requested_dcr_1', {
      id: 'act_device_change_requested_dcr_1',
      module: 'staff',
      eventType: 'device_change_requested',
      actorId: 's1',
      actorName: 'Iron Man',
      recordId: 'dcr_1',
      title: 'Device Change Request',
      description: 'Device change',
      createdAt: '2026-12-17T08:00:00.000Z',
      read: false,
    });
    mockActivityDocs.set('act_face_recovery_requested_fcr_1', {
      id: 'act_face_recovery_requested_fcr_1',
      module: 'staff',
      eventType: 'face_recovery_requested',
      actorId: 's2',
      actorName: 'Ramesh',
      recordId: 'fcr_1',
      title: 'Face Recovery Request',
      description: 'Face recovery',
      createdAt: '2026-12-17T08:00:00.000Z',
      read: false,
    });
    mockActivityDocs.set('act_lead_created_lead_1', {
      id: 'act_lead_created_lead_1',
      module: 'leads',
      eventType: 'lead_created',
      actorId: 's1',
      actorName: 'Iron Man',
      recordId: 'lead_1',
      title: 'New Customer Lead',
      description: 'New lead',
      createdAt: '2026-12-17T08:00:00.000Z',
      read: false,
    });

    // Simulate transient notification update failure after business approval succeeds -> does not throw, allows safe retry
    failNextActivityUpdate = true;
    await ApiService.approveDeviceChangeRequest('dcr_1', mockDeviceReqDocs.get('dcr_1'), {
      id: 'admin_1',
      name: 'Parth Patel',
    });
    expect(mockDeviceReqDocs.get('dcr_1')?.status).toBe('approved');
    expect(mockActivityDocs.get('act_device_change_requested_dcr_1')?.read).toBe(false);

    // Safe retry resolves the notification
    const retryRes = await ApiService.resolveAdminActivityNotifications(
      ['act_device_change_requested_dcr_1'],
      'admin_1'
    );
    expect(retryRes.resolved).toEqual(['act_device_change_requested_dcr_1']);
    expect(mockActivityDocs.get('act_device_change_requested_dcr_1')?.read).toBe(true);
    expect(mockActivityDocs.get('act_face_recovery_requested_fcr_1')?.read).toBe(false);

    // Rejecting face recovery resolves only fcr_1 notification
    await ApiService.rejectDeviceChangeRequest('fcr_1', 'Blurry face', { id: 'admin_1', name: 'Parth Patel' });
    expect(mockActivityDocs.get('act_face_recovery_requested_fcr_1')?.read).toBe(true);
    expect(mockActivityDocs.get('act_lead_created_lead_1')?.read).toBe(false);

    // Closing a lead as purchased resolves its lead notification
    await ApiService.saveLead(
      {
        id: 'lead_1',
        name: 'Vinod',
        phone: '9876500001',
        interestedBrand: 'Apple',
        interestedModel: 'iPhone 15',
        budget: 65000,
        remarks: 'Sold',
        status: 'purchased',
        createdBy: 's1',
        createdByName: 'Iron Man',
        createdAt: '2026-12-17T08:00:00.000Z',
        updatedAt: '2026-12-17T09:00:00.000Z',
        history: [],
      },
      { id: 'admin_1', name: 'Parth Patel' }
    );
    expect(mockActivityDocs.get('act_lead_created_lead_1')?.read).toBe(true);
  });

  it('reconciles stale leave notifications for approved/rejected leaves while preserving pending, missing, already-read, unrelated attendance, and announcement counts', async () => {
    mockActivityDocs.clear();
    mockLeaveDocs.clear();

    mockLeaveDocs.set('leave_app', { id: 'leave_app', status: 'approved' });
    mockLeaveDocs.set('leave_rej', { id: 'leave_rej', status: 'rejected' });
    mockLeaveDocs.set('leave_pend', { id: 'leave_pend', status: 'pending' });
    mockLeaveDocs.set('leave_no_notif', { id: 'leave_no_notif', status: 'approved' });

    const notifications: AdminActivityNotification[] = [
      {
        id: 'act_leave_submitted_leave_app',
        module: 'attendance',
        eventType: 'leave_submitted',
        actorId: 's1',
        actorName: 'Iron Man',
        recordId: 'leave_app',
        title: 'Leave Request Submitted',
        description: 'Approved leave with stale unread notif',
        createdAt: '2026-12-17T08:00:00.000Z',
        read: false,
      },
      {
        id: 'act_leave_submitted_leave_rej',
        module: 'attendance',
        eventType: 'leave_submitted',
        actorId: 's2',
        actorName: 'Ramesh',
        recordId: 'leave_rej',
        title: 'Leave Request Submitted',
        description: 'Rejected leave with stale unread notif',
        createdAt: '2026-12-17T08:05:00.000Z',
        read: false,
      },
      {
        id: 'act_leave_submitted_leave_pend',
        module: 'attendance',
        eventType: 'leave_submitted',
        actorId: 's3',
        actorName: 'Suresh',
        recordId: 'leave_pend',
        title: 'Leave Request Submitted',
        description: 'Still pending',
        createdAt: '2026-12-17T08:10:00.000Z',
        read: false,
      },
      {
        id: 'act_leave_submitted_leave_already_read',
        module: 'attendance',
        eventType: 'leave_submitted',
        actorId: 's4',
        actorName: 'Mahesh',
        recordId: 'leave_app',
        title: 'Leave Request Submitted',
        description: 'Already read',
        createdAt: '2026-12-17T08:12:00.000Z',
        read: true,
      },
      {
        id: 'act_attendance_other_1',
        module: 'attendance',
        eventType: 'attendance_photo_flagged',
        actorId: 's5',
        actorName: 'Karan',
        recordId: 'att_5',
        title: 'Attendance Review',
        description: 'Unrelated attendance notification',
        createdAt: '2026-12-17T08:15:00.000Z',
        read: false,
      },
      {
        id: 'act_lead_created_l1',
        module: 'leads',
        eventType: 'lead_created',
        actorId: 's1',
        actorName: 'Iron Man',
        recordId: 'l1',
        title: 'Lead Created',
        description: 'Other module notification',
        createdAt: '2026-12-17T08:20:00.000Z',
        read: false,
      },
    ];
    notifications.forEach(n => mockActivityDocs.set(n.id, { ...n }));

    expect(computeModuleUnreadCounts(Array.from(mockActivityDocs.values())).attendance).toBe(4);
    expect(computeModuleUnreadCounts(Array.from(mockActivityDocs.values())).leads).toBe(1);

    const res = await ApiService.reconcileStaleLeaveNotifications(notifications, 'admin_1');
    expect(res.resolved).toEqual([
      'act_leave_submitted_leave_app',
      'act_leave_submitted_leave_rej',
    ]);
    expect(res.failed).toEqual([]);

    expect(mockActivityDocs.get('act_leave_submitted_leave_app')?.read).toBe(true);
    expect(mockActivityDocs.get('act_leave_submitted_leave_rej')?.read).toBe(true);
    expect(mockActivityDocs.get('act_leave_submitted_leave_pend')?.read).toBe(false);
    expect(mockActivityDocs.get('act_attendance_other_1')?.read).toBe(false);
    expect(mockActivityDocs.get('act_lead_created_l1')?.read).toBe(false);

    // History preserved, only pending + unrelated attendance remain unread (2)
    expect(mockActivityDocs.size).toBe(6);
    const updatedCounts = computeModuleUnreadCounts(Array.from(mockActivityDocs.values()));
    expect(updatedCounts.attendance).toBe(2);
    expect(updatedCounts.leads).toBe(1);

    // Safe no-op when re-run on already-reconciled items
    const secondRun = await ApiService.reconcileStaleLeaveNotifications(
      Array.from(mockActivityDocs.values()),
      'admin_1'
    );
    expect(secondRun.resolved).toEqual([]);
    expect(secondRun.failed).toEqual([]);
  });
});
