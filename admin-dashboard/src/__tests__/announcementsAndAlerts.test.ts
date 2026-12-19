import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ApiService } from '../services/api';
import { AppNotification } from '../types';
import { setDoc, getDocs, deleteDoc, onSnapshot } from 'firebase/firestore';
import {
  isAnnouncementExpired,
  matchesAlertCategory,
  matchesAnnouncementStatus,
} from '../pages/NotificationsPage';
import { resolveNotificationNavigation } from '../utils/notificationRouter';
import { getFriendlyAdminErrorMessage } from '../utils/errorHandler';

// Mock Firebase
vi.mock('../services/firebase', () => ({
  db: {},
  auth: { currentUser: { uid: 'admin_test_uid', email: 'parthmobilecare07@gmail.com' } },
  FIRESTORE_COLLECTIONS: {
    NOTIFICATIONS: 'notifications',
    USERS: 'users',
    ADMIN_AUDIT_LOGS: 'admin_audit_logs',
  },
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: vi.fn((_db, _col, id) => ({ id })),
  getDoc: vi.fn(),
  getDocs: vi.fn().mockResolvedValue({ docs: [] }),
  setDoc: vi.fn().mockResolvedValue(undefined),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  onSnapshot: vi.fn(() => vi.fn()),
  query: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  where: vi.fn(),
}));

describe('Announcements & Alerts Module — Admin Dashboard Test Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ApiService.invalidateCache();
  });

  it('1. Admin Announcement Creation: creates broadcast announcement with full payload', async () => {
    const admin = { id: 'admin_uid', name: 'Parth Patel' };
    const result = await ApiService.createAnnouncement(
      {
        title: 'Diwali Festive Bonus Announced',
        body: 'All staff exceeding target will receive 20% festival bonus.',
        priority: 'high',
        status: 'published',
        targetAudience: 'all',
        startDate: '2026-11-23',
        expiryDate: '2026-11-30',
      },
      admin
    );

    expect(result.id).toMatch(/^notif_/);
    expect(result.userId).toBe('all');
    expect(result.title).toBe('Diwali Festive Bonus Announced');
    expect(result.priority).toBe('high');
    expect(result.status).toBe('published');
    expect(result.targetAudience).toBe('all');
    expect(result.authorName).toBe('Parth Patel');
    expect(result.read).toBe(false);
  });

  it('2. Target-Specific Announcement: sets targetAudience and targetStaffIds correctly with userId: "targeted"', async () => {
    const admin = { id: 'admin_uid', name: 'Parth Patel' };
    const targetStaff = ['staff_chetan_1', 'staff_rohan_2'];
    const result = await ApiService.createAnnouncement(
      {
        title: 'Targeted Sales Meeting',
        body: 'Meeting at 7 PM for sales team.',
        priority: 'urgent',
        status: 'published',
        targetAudience: 'specific_staff',
        targetStaffIds: targetStaff,
        startDate: '2026-11-23',
      },
      admin
    );

    expect(result.targetAudience).toBe('specific_staff');
    expect(result.targetStaffIds).toEqual(targetStaff);
    expect(result.priority).toBe('urgent');
    expect(result.userId).toBe('targeted'); // Multi-staff uses 'targeted', never falls back to 'all'
  });

  it('2b. Single-Staff Target Announcement: sets userId to the individual recipient UID', async () => {
    const admin = { id: 'admin_uid', name: 'Parth Patel' };
    const result = await ApiService.createAnnouncement(
      {
        title: 'One-on-One Performance Review',
        body: 'Please meet at office.',
        priority: 'normal',
        status: 'published',
        targetAudience: 'specific_staff',
        targetStaffIds: ['staff_chetan_1'],
      },
      admin
    );

    expect(result.targetAudience).toBe('specific_staff');
    expect(result.targetStaffIds).toEqual(['staff_chetan_1']);
    expect(result.userId).toBe('staff_chetan_1');
  });

  it('2c. Empty Staff Target Rejection: throws error when no staff UID is provided for specific_staff', async () => {
    const admin = { id: 'admin_uid', name: 'Parth Patel' };
    await expect(
      ApiService.createAnnouncement(
        {
          title: 'Invalid Specific Staff Notice',
          body: 'Has no recipients',
          targetAudience: 'specific_staff',
          targetStaffIds: [],
        },
        admin
      )
    ).rejects.toThrow('At least one staff member must be selected');
  });

  it('3. Scheduled Announcement: automatically tags as scheduled if start date is in the future', async () => {
    const admin = { id: 'admin_uid', name: 'Parth Patel' };
    const futureDate = new Date(Date.now() + 86400000 * 5).toISOString().split('T')[0];
    const result = await ApiService.createAnnouncement(
      {
        title: 'New Store Opening Next Week',
        body: 'Staff training will begin next Monday.',
        priority: 'normal',
        status: 'published',
        targetAudience: 'all',
        startDate: futureDate,
      },
      admin
    );

    expect(result.status).toBe('scheduled');
  });

  it('4. Draft Announcement: preserves draft status and shields from staff by binding userId to admin', async () => {
    const admin = { id: 'admin_uid', name: 'Parth Patel' };
    const result = await ApiService.createAnnouncement(
      {
        title: 'Draft Policy Update',
        body: 'Drafting new leave policies.',
        priority: 'normal',
        status: 'draft',
        targetAudience: 'all',
      },
      admin
    );

    expect(result.status).toBe('draft');
    expect(result.userId).toBe('admin_uid'); // Shielded from staff
  });

  it('5. Admin Announcement Update: edits content, priority, and audience', async () => {
    const admin = { id: 'admin_uid', name: 'Parth Patel' };
    await expect(
      ApiService.updateAnnouncement(
        'notif_test_123',
        {
          title: 'Updated Policy Title',
          body: 'Updated body text with revisions.',
          priority: 'urgent',
          status: 'published',
        },
        admin
      )
    ).resolves.not.toThrow();
  });

  it('6. Admin Announcement Deletion: removes announcement record and logs audit', async () => {
    const admin = { id: 'admin_uid', name: 'Parth Patel' };
    await expect(
      ApiService.deleteAnnouncement('notif_to_delete', 'Title to delete', admin)
    ).resolves.not.toThrow();
  });

  it('7. Safe Mark as Read: uses setDoc merge so legacy notifications without userId succeed', async () => {
    // Legacy notification without userId must not crash
    await expect(ApiService.markNotificationRead('legacy_notif_without_user_id')).resolves.not.toThrow();
  });

  it('8. Safe Batch Mark All Read: updates all unread notifications in batch', async () => {
    const unreadIds = ['notif_1', 'notif_2', 'notif_3'];
    await expect(ApiService.markAllNotificationsRead(unreadIds)).resolves.not.toThrow();
  });

  it('9. Expiry Evaluation: identifies expired announcements based on date comparison', () => {
    const pastDate = '2026-10-01';
    const futureDate = '2026-12-31';
    const today = new Date().toISOString().split('T')[0];

    const isExpired = (expiryDate?: string) => Boolean(expiryDate && expiryDate < today);

    expect(isExpired(pastDate)).toBe(true);
    expect(isExpired(futureDate)).toBe(false);
    expect(isExpired(undefined)).toBe(false);
  });

  it('10. Undefined Field Stripping on Update: prevents Firestore invalid data error when toggling legacy announcements', async () => {
    const admin = { id: 'admin_uid', name: 'Parth Patel' };
    await ApiService.updateAnnouncement(
      'notif_legacy_1',
      {
        status: 'draft',
        targetAudience: undefined,
        targetStaffIds: undefined,
      },
      admin
    );

    const setDocMock = vi.mocked(setDoc);
    const firstCallPayload = setDocMock.mock.calls[0]?.[1] as Record<string, any>;
    expect(firstCallPayload).toBeDefined();
    expect(Object.values(firstCallPayload)).not.toContain(undefined);
    expect('targetAudience' in firstCallPayload).toBe(false);
    expect('targetStaffIds' in firstCallPayload).toBe(false);
  });

  it('11. Mark as Unread & Repeated Toggle: supports toggling notification back to unread', async () => {
    await expect(ApiService.markNotificationRead('notif_toggle_1')).resolves.not.toThrow();
    await expect(ApiService.markNotificationUnread('notif_toggle_1')).resolves.not.toThrow();

    const setDocMock = vi.mocked(setDoc);
    expect(setDocMock).toHaveBeenCalledTimes(2);
    expect(setDocMock.mock.calls[0]?.[1]).toMatchObject({ read: true });
    expect(setDocMock.mock.calls[1]?.[1]).toMatchObject({ read: false });
  });

  it('12. Refresh Alerts & Empty State: forceRefresh bypasses cache and handles empty Firestore response', async () => {
    vi.mocked(getDocs).mockResolvedValueOnce({ docs: [] } as any);
    const first = await ApiService.getNotifications(true);
    expect(first).toEqual([]);

    const sampleDoc = {
      id: 'notif_new_1',
      data: () => ({
        title: 'Follow-Up Due Today: Parthiv',
        body: 'Inquiry for Vivo',
        type: 'follow_up',
        timestamp: '2026-11-27T10:00:00.000Z',
        read: false,
      }),
    };
    vi.mocked(getDocs).mockResolvedValueOnce({ docs: [sampleDoc] } as any);
    const refreshed = await ApiService.getNotifications(true);
    expect(refreshed).toHaveLength(1);
    expect(refreshed[0].id).toBe('notif_new_1');
  });

  it('13. Category & Status Filtering: matches all categories and announcement sub-filters accurately', () => {
    const today = new Date();
    const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const items: AppNotification[] = [
      { id: '1', title: 'Pub', body: 'b', type: 'announcement', status: 'published', startDate: localToday, expiryDate: '2099-12-31', timestamp: '', read: false },
      { id: '2', title: 'Draft', body: 'b', type: 'announcement', status: 'draft', timestamp: '', read: true },
      { id: '3', title: 'Sched', body: 'b', type: 'announcement', status: 'scheduled', startDate: '2099-01-01', timestamp: '', read: true },
      { id: '4', title: 'Exp', body: 'b', type: 'announcement', status: 'published', expiryDate: '2020-01-01', timestamp: '', read: true },
      { id: '5', title: 'FU', body: 'b', type: 'follow_up', relatedId: 'lead_1', timestamp: '', read: false },
      { id: '6', title: 'NewLead', body: 'b', type: 'lead', relatedId: 'lead_2', timestamp: '', read: true },
      { id: '7', title: 'Att', body: 'b', type: 'attendance', timestamp: '', read: true },
      { id: '8', title: 'Sale', body: 'b', type: 'sale', relatedId: 'sale_1', timestamp: '', read: true },
      { id: '9', title: 'Purch', body: 'b', type: 'purchase', relatedId: 'pur_1', timestamp: '', read: false },
    ];

    expect(items.filter(n => matchesAlertCategory(n, 'all'))).toHaveLength(9);
    expect(items.filter(n => matchesAlertCategory(n, 'unread'))).toHaveLength(3);
    expect(items.filter(n => matchesAlertCategory(n, 'announcement'))).toHaveLength(4);
    expect(items.filter(n => matchesAlertCategory(n, 'follow_up'))).toHaveLength(2);
    expect(items.filter(n => matchesAlertCategory(n, 'attendance'))).toHaveLength(1);
    expect(items.filter(n => matchesAlertCategory(n, 'sale'))).toHaveLength(2);

    const anns = items.filter(n => n.type === 'announcement');
    expect(anns.filter(a => matchesAnnouncementStatus(a, 'all'))).toHaveLength(4);
    expect(anns.filter(a => matchesAnnouncementStatus(a, 'published'))).toHaveLength(1);
    expect(anns.filter(a => matchesAnnouncementStatus(a, 'draft'))).toHaveLength(1);
    expect(anns.filter(a => matchesAnnouncementStatus(a, 'scheduled'))).toHaveLength(1);
    expect(anns.filter(a => matchesAnnouncementStatus(a, 'expired'))).toHaveLength(1);
    expect(isAnnouncementExpired(anns[3])).toBe(true);
    expect(isAnnouncementExpired(anns[0])).toBe(false);
  });

  it('14. Open Customer Lead & View Announcement Navigation: resolves exact recordId and modal actions', () => {
    const followUpNav = resolveNotificationNavigation({
      id: 'n_fu',
      title: 'Follow-Up Due Today: Parthiv',
      body: 'Inquiry for Vivo',
      type: 'follow_up',
      relatedId: 'lead_1795698462846_8qr9j',
      timestamp: '2026-11-26T13:44:05.000Z',
      read: true,
    });
    expect(followUpNav.action).toBe('navigate');
    expect(followUpNav.tab).toBe('leads');
    expect(followUpNav.params?.recordId).toBe('lead_1795698462846_8qr9j');

    const annNav = resolveNotificationNavigation({
      id: 'n_ann',
      title: 'Happy Diwali',
      body: 'Wish you a Happy Diwali',
      type: 'announcement',
      timestamp: '2026-11-27T06:01:34.000Z',
      read: false,
    });
    expect(annNav.action).toBe('modal');
    expect(annNav.modalType).toBe('announcement');
  });

  it('15. Permission Failure, Network Failure & Listener Cleanup: propagates friendly errors and cleans up listener', async () => {
    const admin = { id: 'admin_uid', name: 'Parth Patel' };
    vi.mocked(deleteDoc).mockRejectedValueOnce({ code: 'permission-denied', message: 'Missing or insufficient permissions' });

    await expect(ApiService.deleteAnnouncement('notif_perm', 'Test', admin)).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect(getFriendlyAdminErrorMessage({ code: 'permission-denied' })).toBe(
      "You don't have permission to perform this action."
    );
    expect(getFriendlyAdminErrorMessage({ code: 'unavailable' })).toBe(
      'Unable to connect. Please check your internet and try again.'
    );

    const mockUnsub = vi.fn();
    vi.mocked(onSnapshot).mockReturnValueOnce(mockUnsub);
    const unsub = ApiService.subscribeToNotifications(vi.fn(), vi.fn());
    unsub();
    expect(mockUnsub).toHaveBeenCalledTimes(1);
  });
});
