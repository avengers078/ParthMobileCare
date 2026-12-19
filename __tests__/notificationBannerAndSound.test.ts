import { AppState, NativeModules, Platform } from 'react-native';

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn().mockResolvedValue(true),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'staff_1' } })),
    getFirestore: jest.fn(() => ({})),
    getStorage: jest.fn(() => ({})),
  },
}));

import { NotificationService } from '../src/services/notificationService';
import { StorageService } from '../src/services/storageService';
import { AppNotification } from '../src/types';

describe('Notification Banner, Sound & Deduplication', () => {
  const playSoundMock = jest.fn().mockResolvedValue(true);
  const showLocalMock = jest.fn().mockResolvedValue(true);
  const createChannelMock = jest.fn().mockResolvedValue(true);

  beforeEach(() => {
    jest.clearAllMocks();
    NotificationService.resetAlertStateForTests();
    (Platform as any).OS = 'android';
    (NativeModules as any).NotificationHelper = {
      createChannelIfNeeded: createChannelMock,
      playNotificationSound: playSoundMock,
      showLocalNotification: showLocalMock,
    };
    jest.spyOn(StorageService, 'getReadNotificationIds').mockResolvedValue(new Set<string>());
    jest.spyOn(StorageService, 'getCurrentUser').mockResolvedValue({
      id: 'staff_1',
      name: 'Staff',
      email: 'staff@example.com',
      role: 'staff',
      isActive: true,
    } as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sanitizes phone numbers and Aadhaar numbers in notification previews', () => {
    const raw = 'Customer 9876543210 Aadhaar 1234 5678 9012 submitted';
    const sanitized = NotificationService.sanitizeNotificationPreview(raw);
    expect(sanitized).not.toContain('9876543210');
    expect(sanitized).not.toContain('1234 5678 9012');
    expect(sanitized).toContain('••••••');
    expect(sanitized).toContain('•••• •••• ••••');
  });

  it('resolves contextual navigation targets for all notification types', () => {
    expect(NotificationService.resolveNotificationRoute({ type: 'lead' })).toEqual({
      screen: 'MainTabs',
      params: { screen: 'LeadsTab' },
    });
    expect(NotificationService.resolveNotificationRoute({ type: 'follow_up' })).toEqual({
      screen: 'MainTabs',
      params: { screen: 'LeadsTab' },
    });
    expect(NotificationService.resolveNotificationRoute({ type: 'attendance' })).toEqual({
      screen: 'Attendance',
    });
    expect(NotificationService.resolveNotificationRoute({ type: 'purchase' })).toEqual({
      screen: 'BuySell',
    });
    expect(NotificationService.resolveNotificationRoute({ type: 'announcement' })).toEqual({
      screen: 'Notifications',
    });
  });

  it('shows in-app banner and plays sound once in foreground, and deduplicates repeat deliveries', async () => {
    (AppState as any).currentState = 'active';
    const received: AppNotification[] = [];
    const unsub = NotificationService.subscribeToBanner(n => received.push(n));

    const notif: AppNotification = {
      id: 'notif_fg_1',
      userId: 'all',
      title: 'Store Meeting',
      body: 'Team huddle at 5 PM.',
      type: 'announcement',
      timestamp: new Date().toISOString(),
      read: false,
    };

    const first = await NotificationService.notifyIncoming(notif, 'staff_1');
    const second = await NotificationService.notifyIncoming(notif, 'staff_1');

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(received).toHaveLength(1);
    expect(received[0].title).toBe('Store Meeting');
    expect(playSoundMock).toHaveBeenCalledTimes(1);
    expect(showLocalMock).not.toHaveBeenCalled();

    unsub();
  });

  it('posts Android tray notification in background instead of in-app banner', async () => {
    (AppState as any).currentState = 'background';
    const received: AppNotification[] = [];
    const unsub = NotificationService.subscribeToBanner(n => received.push(n));

    const notif: AppNotification = {
      id: 'notif_bg_1',
      userId: 'staff_1',
      title: 'Target Update',
      body: 'Monthly target updated by admin.',
      type: 'announcement',
      timestamp: new Date().toISOString(),
      read: false,
    };

    const alerted = await NotificationService.notifyIncoming(notif, 'staff_1');
    expect(alerted).toBe(true);
    expect(received).toHaveLength(0);
    expect(showLocalMock).toHaveBeenCalledWith(
      'notif_bg_1',
      'Target Update',
      'Monthly target updated by admin.',
      'announcement',
      ''
    );
    expect(playSoundMock).not.toHaveBeenCalled();

    unsub();
  });

  it('never plays sound or shows banner for already-read notifications', async () => {
    (AppState as any).currentState = 'active';
    jest.spyOn(StorageService, 'getReadNotificationIds').mockResolvedValue(new Set(['notif_read_2']));

    const readDirect: AppNotification = {
      id: 'notif_read_1',
      userId: 'all',
      title: 'Old Alert',
      body: 'Already read.',
      type: 'announcement',
      timestamp: new Date().toISOString(),
      read: true,
    };
    const readInSet: AppNotification = {
      ...readDirect,
      id: 'notif_read_2',
      read: false,
    };

    expect(await NotificationService.notifyIncoming(readDirect, 'staff_1')).toBe(false);
    expect(await NotificationService.notifyIncoming(readInSet, 'staff_1')).toBe(false);
    expect(playSoundMock).not.toHaveBeenCalled();
  });

  it('ensures notification channel via NotificationHelper native module', async () => {
    const ok = await NotificationService.ensureNotificationChannel();
    expect(ok).toBe(true);
    expect(createChannelMock).toHaveBeenCalledTimes(1);
  });

  it('ignores expired offline FCM messages and deduplicates background-displayed FCM payloads', async () => {
    (AppState as any).currentState = 'active';
    const mergeSpy = jest.spyOn(StorageService, 'mergeCloudCollection').mockResolvedValue(undefined as any);

    const expiredOk = await NotificationService.handleRemoteMessage(
      {
        messageId: 'msg_exp',
        data: {
          notificationId: 'notif_exp_1',
          title: 'Expired Promo',
          body: 'Old offer',
          expiresAt: '2020-01-01T00:00:00.000Z',
        },
      },
      'staff_1'
    );
    expect(expiredOk).toBe(false);
    expect(mergeSpy).not.toHaveBeenCalled();

    // Background-displayed FCM notification marks ID seen without replaying foreground sound
    const bgHandled = await NotificationService.handleRemoteMessage(
      {
        messageId: 'msg_bg',
        notification: { title: 'Urgent Alert', body: 'Call 9876543210' },
        data: { notificationId: 'notif_fcm_bg_1', priority: 'urgent', type: 'announcement' },
      },
      'staff_1',
      { fromBackgroundHandler: true }
    );
    expect(bgHandled).toBe(true);
    expect(playSoundMock).not.toHaveBeenCalled();

    // Re-receiving the same notificationId in foreground must be deduplicated
    const replay = await NotificationService.handleRemoteMessage(
      {
        messageId: 'msg_bg',
        data: { notificationId: 'notif_fcm_bg_1', title: 'Urgent Alert', body: 'Call 9876543210' },
      },
      'staff_1'
    );
    expect(replay).toBe(false);
    expect(playSoundMock).not.toHaveBeenCalled();
  });

  it('checks permission status without prompting and routes whatsapp_failure to LeadsTab', async () => {
    const perm = await NotificationService.getPermissionStatus();
    expect(perm).toEqual({ granted: true });
    expect(NotificationService.resolveNotificationRoute({ type: 'whatsapp_failure' })).toEqual({
      screen: 'MainTabs',
      params: { screen: 'LeadsTab' },
    });
  });
});
