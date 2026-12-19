import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUnreadNotificationCount, getVisibleNotifications } from '../src/utils/notificationUtils';
import { StorageService } from '../src/services/storageService';
import { AppNotification } from '../src/types';

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn().mockResolvedValue(true),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'staff_1', getIdToken: async () => 'tok' } })),
    getFirestore: jest.fn(() => ({})),
    getStorage: jest.fn(() => ({})),
    getFunctions: jest.fn(() => ({})),
  },
}));

jest.mock('../src/services/firestoreSync', () => ({
  FirestoreSyncService: {
    syncDocument: jest.fn().mockResolvedValue(true),
    pullAllCloudToLocal: jest.fn().mockResolvedValue(true),
  },
  FIRESTORE_COLLECTIONS: {
    NOTIFICATIONS: 'notifications',
    USERS: 'users',
  },
}));

jest.mock('../src/services/notificationService', () => ({
  NotificationService: {
    requestNotificationPermission: jest.fn().mockResolvedValue({ granted: true }),
    getPermissionStatus: jest.fn().mockResolvedValue({ granted: true }),
    checkAndTriggerLeadReminders: jest.fn().mockResolvedValue(undefined),
    notifyIncoming: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../src/context/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    colors: {
      primary: '#194D9C',
      primaryLight: '#EFF6FF',
      background: '#FFFFFF',
      surface: '#F8FAFC',
      text: '#1E293B',
      textSecondary: '#64748B',
      textMuted: '#94A3B8',
      border: '#E2E8F0',
      borderLight: '#F1F5F9',
      danger: '#EF4444',
      success: '#10B981',
      warning: '#F59E0B',
      info: '#0EA5E9',
      card: '#FFFFFF',
    },
  }),
}));

jest.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: {
      id: 'staff_1',
      name: 'Iron Man',
      email: 'ironman@parthmobilecare.com',
      phone: '9999999999',
      role: 'staff',
      designation: 'Staff',
      joinedDate: '2026-01-01',
      basicSalary: 20000,
      monthlyTarget: 200000,
      isActive: true,
    },
  }),
}));

jest.mock('../src/context/ShopConfigContext', () => ({
  useShopConfig: () => ({
    config: {
      shopName: 'Parth Mobile Care',
      openingTime: '11:00',
      closingTime: '21:30',
      allowedRadiusMeters: 150,
    },
    branches: [],
    loading: false,
  }),
}));

jest.mock('../src/services/leadService', () => ({
  LeadService: {
    getDueFollowUps: jest.fn().mockResolvedValue([
      {
        id: 'lead_due_1',
        name: 'Mukesh Sharma',
        phone: '9543451619',
        interestedBrand: 'Samsung',
        interestedModel: 'A24',
        budget: 20000,
        status: 'follow_up',
        followUpDate: '2026-12-18',
        createdBy: 'staff_1',
        assignedTo: 'staff_1',
        createdAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-01T10:00:00Z',
      },
    ]),
  },
}));

jest.mock('../src/services/staffPerformanceService', () => ({
  StaffPerformanceService: {
    getStaffTargetOverview: jest.fn().mockResolvedValue(null),
    getStaffSalesValueOverview: jest.fn().mockResolvedValue({ status: 'ok', totalValue: 0 }),
  },
}));

import { HomeScreen } from '../src/screens/HomeScreen';

const makeNotif = (
  overrides: Partial<AppNotification & { archived?: boolean; deleted?: boolean }> = {}
): AppNotification & { archived?: boolean; deleted?: boolean } => ({
  id: 'n_1',
  userId: 'staff_1',
  title: 'Test Alert',
  body: 'Test message',
  type: 'lead',
  timestamp: '2026-12-18T10:00:00.000Z',
  read: false,
  ...overrides,
});

const countUnreadDots = (renderer: ReactTestRenderer.ReactTestRenderer) =>
  renderer.root.findAll(n => n.type === View && n.props?.testID === 'home-notification-unread-dot').length;

describe('Staff App Notification Badge & Unread Count Synchronization', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    (StorageService as any).memoryCache.clear();
  });

  it('computes unread counts accurately across categories and excludes read, archived, draft, deleted, and other-user items', () => {
    const today = '2026-12-18';
    const items: Array<AppNotification & { archived?: boolean; deleted?: boolean }> = [
      makeNotif({ id: 'n_lead_unread', type: 'lead', read: false }),
      makeNotif({ id: 'n_followup_read', type: 'follow_up', read: true }),
      makeNotif({ id: 'n_ann_published', type: 'announcement', userId: 'all', status: 'published', read: false }),
      makeNotif({ id: 'n_ann_draft', type: 'announcement', userId: 'all', status: 'draft', read: false }),
      makeNotif({ id: 'n_ann_archived', type: 'announcement', userId: 'all', status: 'archived', read: false }),
      makeNotif({ id: 'n_ann_future', type: 'announcement', userId: 'all', status: 'published', startDate: '2026-12-25', read: false }),
      makeNotif({ id: 'n_deleted', type: 'sale', deleted: true, read: false }),
      makeNotif({ id: 'n_archived_flag', type: 'purchase', archived: true, read: false }),
      makeNotif({ id: 'n_other_user', userId: 'staff_other', type: 'attendance', read: false }),
    ];

    const visible = getVisibleNotifications(items, 'staff_1', today);
    expect(visible.map(v => v.id)).toEqual(['n_lead_unread', 'n_followup_read', 'n_ann_published']);
    expect(getUnreadNotificationCount(items, 'staff_1', today)).toBe(2);
  });

  it('hides Home red dot when unread count is 0 even if follow-ups are due, and updates immediately on new/read', async () => {
    // Seed 1 already-read notification
    await AsyncStorage.setItem(
      '@pmc_notifications',
      JSON.stringify([makeNotif({ id: 'n_read_1', read: true })])
    );
    await AsyncStorage.setItem(
      '@pmc_user_session',
      JSON.stringify({ id: 'staff_1', name: 'Iron Man', role: 'staff' })
    );

    const navigation = { navigate: jest.fn(), addListener: jest.fn(() => jest.fn()) };
    let renderer!: ReactTestRenderer.ReactTestRenderer;

    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<HomeScreen navigation={navigation} />);
    });
    await ReactTestRenderer.act(async () => {
      await Promise.resolve();
    });

    // 0 unread notifications -> red dot MUST be hidden despite 1 due follow-up
    expect(countUnreadDots(renderer)).toBe(0);

    // 1 new unread notification arrives -> red dot MUST appear immediately
    await ReactTestRenderer.act(async () => {
      await StorageService.addNotification({
        id: 'n_new_1',
        title: 'New Announcement',
        body: 'Store meeting at 6 PM',
        type: 'announcement',
        userId: 'all',
      });
    });
    expect(countUnreadDots(renderer)).toBe(1);

    // Add second unread notification
    await ReactTestRenderer.act(async () => {
      await StorageService.addNotification({
        id: 'n_new_2',
        title: 'Lead Update',
        body: 'New lead assigned',
        type: 'lead',
        userId: 'staff_1',
      });
    });
    expect(countUnreadDots(renderer)).toBe(1);

    // Mark first unread as read -> still 1 unread, dot stays visible
    await ReactTestRenderer.act(async () => {
      await StorageService.markNotificationRead('n_new_1');
    });
    expect(countUnreadDots(renderer)).toBe(1);

    // Mark last unread as read -> dot disappears immediately
    await ReactTestRenderer.act(async () => {
      await StorageService.markNotificationRead('n_new_2');
    });
    expect(countUnreadDots(renderer)).toBe(0);

    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });

  it('persists read state across simulated app restart and never re-triggers badge for read notifications', async () => {
    await AsyncStorage.setItem(
      '@pmc_notifications',
      JSON.stringify([
        makeNotif({ id: 'n_1', type: 'announcement', userId: 'all', read: false }),
        makeNotif({ id: 'n_2', type: 'attendance', read: false }),
      ])
    );
    await AsyncStorage.setItem(
      '@pmc_user_session',
      JSON.stringify({ id: 'staff_1', name: 'Iron Man', role: 'staff' })
    );

    await StorageService.markAllNotificationsRead();

    // Simulate app restart by clearing in-memory cache
    (StorageService as any).memoryCache.clear();

    const navigation = { navigate: jest.fn(), addListener: jest.fn(() => jest.fn()) };
    let renderer!: ReactTestRenderer.ReactTestRenderer;

    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<HomeScreen navigation={navigation} />);
    });
    await ReactTestRenderer.act(async () => {
      await Promise.resolve();
    });

    expect(countUnreadDots(renderer)).toBe(0);

    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });
});
