import { AppState, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NotificationService } from '../src/services/notificationService';
import { StorageService } from '../src/services/storageService';
import {
  getVisibleNotifications,
  sortNotificationsLatestFirst,
} from '../src/utils/notificationUtils';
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

describe('FCM Push Delivery (Foreground / Background / Closed) & Latest-First Ordering', () => {
  const origOS = Platform.OS;
  const origVersion = Platform.Version;

  beforeEach(async () => {
    jest.clearAllMocks();
    (Platform as any).OS = 'android';
    (Platform as any).Version = 33;
    await AsyncStorage.clear();
    (StorageService as any).memoryCache.clear();
    NotificationService.resetAlertStateForTests();
    NativeModules.NotificationHelper = {
      createChannelIfNeeded: jest.fn().mockResolvedValue(true),
      playNotificationSound: jest.fn().mockResolvedValue(true),
      showLocalNotification: jest.fn().mockResolvedValue(true),
    };
  });

  afterEach(() => {
    (Platform as any).OS = origOS;
    (Platform as any).Version = origVersion;
  });

  it('delivers foreground announcement as in-app banner + sound and avoids duplicate on Firestore sync', async () => {
    (AppState as any).currentState = 'active';
    const bannerSpy = jest.fn();
    const unsub = NotificationService.subscribeToBanner(bannerSpy);

    const remoteMsg = {
      messageId: 'fcm_msg_1',
      notification: { title: 'Store Alert', body: 'New price list live' },
      data: {
        notificationId: 'notif_fg_1',
        type: 'announcement',
        priority: 'normal',
        sentAt: '2026-12-18T14:00:00.000Z',
        expiresAt: '2026-12-25T14:00:00.000Z',
      },
    };

    const first = await NotificationService.handleRemoteMessage(remoteMsg, 'staff_1');
    expect(first).toBe(true);
    expect(bannerSpy).toHaveBeenCalledTimes(1);
    expect(NativeModules.NotificationHelper.playNotificationSound).toHaveBeenCalledTimes(1);
    expect(NativeModules.NotificationHelper.showLocalNotification).not.toHaveBeenCalled();

    // Duplicate delivery from Firestore listener for same ID must be suppressed
    const duplicate = await NotificationService.notifyIncoming(
      {
        id: 'notif_fg_1',
        userId: 'all',
        title: 'Store Alert',
        body: 'New price list live',
        type: 'announcement',
        timestamp: '2026-12-18T14:00:00.000Z',
        read: false,
      },
      'staff_1'
    );
    expect(duplicate).toBe(false);
    expect(bannerSpy).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('persists background/closed FCM notification without replaying duplicate banner on reopen', async () => {
    (AppState as any).currentState = 'background';
    const bannerSpy = jest.fn();
    const unsub = NotificationService.subscribeToBanner(bannerSpy);

    const remoteMsg = {
      messageId: 'fcm_msg_bg',
      notification: { title: 'Background Alert', body: 'Meeting at 7 PM' },
      data: {
        notificationId: 'notif_bg_1',
        type: 'announcement',
        priority: 'high',
        sentAt: '2026-12-18T15:00:00.000Z',
        expiresAt: '2026-12-25T15:00:00.000Z',
      },
    };

    const handled = await NotificationService.handleRemoteMessage(remoteMsg, undefined, {
      fromBackgroundHandler: true,
    });
    expect(handled).toBe(true);
    // System tray notification already shown by Android FCM for `notification` payload
    expect(NativeModules.NotificationHelper.showLocalNotification).not.toHaveBeenCalled();
    expect(bannerSpy).not.toHaveBeenCalled();

    const stored = await StorageService.getNotifications();
    expect(stored.some(n => n.id === 'notif_bg_1')).toBe(true);

    // When app reopens in foreground, Firestore listener sees notif_bg_1 -> must NOT replay banner
    (AppState as any).currentState = 'active';
    const replayed = await NotificationService.notifyIncoming(stored.find(n => n.id === 'notif_bg_1')!, 'staff_1');
    expect(replayed).toBe(false);
    expect(bannerSpy).not.toHaveBeenCalled();
    unsub();
  });

  it('handles data-only background notification by posting local Android tray notification', async () => {
    (AppState as any).currentState = 'background';
    const handled = await NotificationService.handleRemoteMessage(
      {
        data: {
          notificationId: 'notif_data_only',
          title: 'Follow-Up Due',
          body: 'Call customer',
          type: 'follow_up',
          sentAt: '2026-12-18T15:00:00.000Z',
        },
      },
      'staff_1'
    );
    expect(handled).toBe(true);
    expect(NativeModules.NotificationHelper.showLocalNotification).toHaveBeenCalledWith(
      'notif_data_only',
      'Follow-Up Due',
      'Call customer',
      'follow_up',
      ''
    );
  });

  it('handles denied notification permission and missing/invalid FCM tokens gracefully', async () => {
    Object.defineProperty(Platform, 'Version', { value: 33, configurable: true });
    jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
    jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('denied' as any);

    const perm = await NotificationService.requestNotificationPermission();
    expect(perm.granted).toBe(false);

    expect(await NotificationService.registerDeviceToken('', 'tok_1')).toBe(false);
    expect(await NotificationService.registerDeviceToken('staff_1', '')).toBe(false);
  });

  it('maps announcement tap navigation with notificationId and resolves category routes', () => {
    expect(
      NotificationService.resolveNotificationRoute({ id: 'ann_42', type: 'announcement' })
    ).toEqual({
      screen: 'Notifications',
      params: { notificationId: 'ann_42' },
    });
    expect(
      NotificationService.resolveNotificationRoute({ id: 'fu_1', type: 'follow_up' })
    ).toEqual({
      screen: 'MainTabs',
      params: { screen: 'LeadsTab' },
    });
  });

  it('sorts notifications strictly latest-first across mixed timestamps, preserves read/unread, and keeps order after reading', async () => {
    const items: Array<AppNotification & { createdAt?: unknown }> = [
      {
        id: 'n_old',
        userId: 'staff_1',
        title: 'Old Lead',
        body: 'Old',
        type: 'lead',
        timestamp: '2026-11-29T10:00:00.000Z',
        read: false,
      },
      {
        id: 'n_ts_obj',
        userId: 'all',
        title: 'Firestore TS',
        body: 'Latest',
        type: 'announcement',
        status: 'published',
        createdAt: { toDate: () => new Date('2026-12-18T12:00:00.000Z') },
        timestamp: '2026-12-18T12:00:00.000Z',
        read: false,
      },
      {
        id: 'n_mid',
        userId: 'staff_1',
        title: 'Mid Purchase',
        body: 'Mid',
        type: 'purchase',
        timestamp: '2026-12-01T10:00:00.000Z',
        read: true,
      },
      {
        id: 'n_missing_ts',
        userId: 'staff_1',
        title: 'Missing TS',
        body: 'Legacy',
        type: 'attendance',
        timestamp: '',
        read: false,
      },
    ];

    const sorted = sortNotificationsLatestFirst(items);
    expect(sorted.map(n => n.id)).toEqual(['n_ts_obj', 'n_mid', 'n_old', 'n_missing_ts']);

    // Reading n_old must NOT move it to the top
    await AsyncStorage.setItem('@pmc_notifications', JSON.stringify(items));
    await StorageService.markNotificationRead('n_old');
    const afterRead = getVisibleNotifications(await StorageService.getNotifications(), 'staff_1', '2026-12-18');
    expect(afterRead.map(n => n.id)).toEqual(['n_ts_obj', 'n_mid', 'n_old', 'n_missing_ts']);
    expect(afterRead.find(n => n.id === 'n_old')?.read).toBe(true);
  });
});
