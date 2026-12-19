import { Platform, PermissionsAndroid, NativeModules, AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StorageService } from './storageService';
import { LeadService } from './leadService';
import { AppNotification } from '../types';
import FirebaseService from './firebase';
import { doc, updateDoc, arrayUnion, arrayRemove } from 'firebase/firestore';
import { getTodayDateString } from '../utils/format';

export interface NotificationPermissionResult {
  granted: boolean;
  canAskAgain?: boolean;
}

export type NotificationNavigationTarget =
  | { screen: 'MainTabs'; params: { screen: 'LeadsTab' } }
  | { screen: 'Attendance' }
  | { screen: 'BuySell' }
  | { screen: 'Notifications'; params?: { notificationId?: string } };

export type BannerListener = (notif: AppNotification) => void;

const ALERTED_IDS_STORAGE_PREFIX = '@pmc_alerted_notif_ids_';
const MAX_PERSISTED_ALERT_IDS = 250;

export class NotificationService {
  /**
   * Check whether Android 13+ notification permission is currently granted without prompting.
   */
  static async getPermissionStatus(): Promise<NotificationPermissionResult> {
    if (Platform.OS !== 'android') {
      return { granted: true };
    }
    try {
      if (Platform.Version >= 33) {
        const permission = 'android.permission.POST_NOTIFICATIONS' as any;
        const hasPermission = await PermissionsAndroid.check(permission);
        return { granted: hasPermission };
      }
      return { granted: true };
    } catch {
      return { granted: true };
    }
  }

  /**
   * Request Android 13+ (API 33+) runtime POST_NOTIFICATIONS permission
   */
  static async requestNotificationPermission(): Promise<NotificationPermissionResult> {
    if (Platform.OS !== 'android') {
      return { granted: true };
    }

    try {
      if (Platform.Version >= 33) {
        const permission = 'android.permission.POST_NOTIFICATIONS' as any;
        const hasPermission = await PermissionsAndroid.check(permission);
        if (hasPermission) {
          return { granted: true };
        }

        const status = await PermissionsAndroid.request(permission, {
          title: 'Notification Permission',
          message: 'Parth Mobile Care needs notification permission for customer lead follow-ups and store alerts.',
          buttonPositive: 'Allow',
          buttonNegative: 'Deny',
        });

        return {
          granted: status === PermissionsAndroid.RESULTS.GRANTED,
          canAskAgain: status !== PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN,
        };
      }

      // Android 12 and below grant notifications at install time
      return { granted: true };
    } catch (error) {
      console.warn('[NotificationService] Permission request failed:', error);
      return { granted: false };
    }
  }

  private static leadReminderCheckInFlight: Promise<number> | null = null;

  /**
   * Check for scheduled lead follow-ups due today or overdue and enqueue idempotent reminders
   */
  static async checkAndTriggerLeadReminders(): Promise<number> {
    if (this.leadReminderCheckInFlight) {
      return this.leadReminderCheckInFlight;
    }

    this.leadReminderCheckInFlight = (async () => {
      try {
        const dueLeads = await LeadService.getDueFollowUps();
        if (!dueLeads || dueLeads.length === 0) return 0;

        const today = getTodayDateString();
        const existingNotifs = await StorageService.getNotifications();
        let triggeredCount = 0;

        for (const lead of dueLeads) {
          if (!lead.followUpDate) continue;
          const isOverdue = lead.followUpDate < today;
          const sanitizedDate = lead.followUpDate.replace(/[^a-zA-Z0-9_-]/g, '_');
          const deterministicId = isOverdue
            ? `notif_followup_overdue_${lead.id}_${sanitizedDate}`
            : `notif_followup_due_${lead.id}_${sanitizedDate}`;

          // Prevent duplicate reminder for the same lead, date, and due/overdue state
          const alreadyNotified = existingNotifs.some(
            n =>
              n.id === deterministicId ||
              (n.type === 'follow_up' &&
                n.relatedId === lead.id &&
                n.body.includes(lead.followUpDate || '') &&
                (isOverdue
                  ? n.title.startsWith('Follow-Up Overdue')
                  : n.title.startsWith('Follow-Up Due Today')))
          );

          if (!alreadyNotified) {
            const timeText = lead.followUpTime ? ` at ${lead.followUpTime}` : '';
            await StorageService.addNotification({
              id: deterministicId,
              title: isOverdue
                ? `Follow-Up Overdue: ${lead.name}`
                : `Follow-Up Due Today: ${lead.name}`,
              body: `Inquiry for ${lead.interestedBrand} ${lead.interestedModel}. Contact scheduled for ${lead.followUpDate}${timeText}.`,
              type: 'follow_up',
              relatedId: lead.id,
            });
            triggeredCount++;
          }
        }

        return triggeredCount;
      } catch (err) {
        console.warn('[NotificationService] Lead reminders check failed:', err);
        return 0;
      } finally {
        this.leadReminderCheckInFlight = null;
      }
    })();

    return this.leadReminderCheckInFlight;
  }

  /**
   * Register or update staff device FCM token in Firestore (if FCM is configured)
   * Safely links the device registration without logging tokens or credentials.
   */
  static async registerDeviceToken(userId: string, token: string): Promise<boolean> {
    if (!userId || !token) return false;
    try {
      const db = FirebaseService.getFirestore();
      if (!db) return false;

      const userDocRef = doc(db, 'users', userId);
      await updateDoc(userDocRef, {
        fcmTokens: arrayUnion(token),
        lastDeviceRegistration: new Date().toISOString(),
      });
      return true;
    } catch {
      // In offline or rules-enforced scenarios, retain local state safely
      return false;
    }
  }

  /**
   * Unregister the current device's FCM token from Firestore and delete local FCM token on logout.
   */
  static async unregisterDeviceToken(userId?: string): Promise<boolean> {
    if (!userId) return false;
    try {
      const messagingInstance = this.getMessagingInstance();
      if (!messagingInstance) return false;
      const token = await messagingInstance.getToken().catch(() => null);
      if (token) {
        const db = FirebaseService.getFirestore();
        if (db) {
          await updateDoc(doc(db, 'users', userId), {
            fcmTokens: arrayRemove(token),
          }).catch(() => {});
        }
      }
      await messagingInstance.deleteToken().catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  static getMessagingInstance(): any {
    try {
      // Lazy-require so unit tests and environments without native RNFB still run cleanly
      const mod = require('@react-native-firebase/messaging');
      const messagingFn = mod?.default || mod;
      return typeof messagingFn === 'function' ? messagingFn() : null;
    } catch {
      return null;
    }
  }

  static isNotificationExpired(expiresAt?: string, nowMs = Date.now()): boolean {
    if (!expiresAt) return false;
    const parsed = Date.parse(expiresAt);
    if (Number.isNaN(parsed)) return false;
    return parsed < nowMs;
  }

  /**
   * Convert an incoming FCM RemoteMessage into an AppNotification and route through
   * the unified deduplicating alert pipeline (ignoring expired or duplicate messages).
   */
  static async handleRemoteMessage(
    remoteMessage: any,
    userId?: string,
    options?: { fromBackgroundHandler?: boolean }
  ): Promise<boolean> {
    if (!remoteMessage) return false;
    const data = remoteMessage.data || {};
    const expiresAt = typeof data.expiresAt === 'string' ? data.expiresAt : undefined;
    if (this.isNotificationExpired(expiresAt)) {
      return false;
    }

    const id = String(data.notificationId || remoteMessage.messageId || '').trim();
    if (!id) return false;

    const title = String(remoteMessage.notification?.title || data.title || 'Store Alert');
    const body = String(remoteMessage.notification?.body || data.body || '');
    const priority =
      data.priority === 'urgent' || data.priority === 'high' ? data.priority : 'normal';
    const rawType = String(data.type || 'announcement');
    const validType: AppNotification['type'] =
      rawType === 'follow_up' ||
      rawType === 'attendance' ||
      rawType === 'lead' ||
      rawType === 'purchase' ||
      rawType === 'sale' ||
      rawType === 'target' ||
      rawType === 'announcement'
        ? rawType
        : 'announcement';

    const notif: AppNotification = {
      id,
      userId: userId || 'all',
      title: this.sanitizeNotificationPreview(title),
      body: this.sanitizeNotificationPreview(body),
      type: validType,
      priority,
      timestamp: typeof data.sentAt === 'string' ? data.sentAt : new Date().toISOString(),
      read: false,
      relatedId: typeof data.relatedId === 'string' ? data.relatedId : undefined,
    };

    // Persist into local notification history idempotently
    await StorageService.mergeCloudCollection('notifications', [notif]).catch(() => {});

    // If Android already displayed a system notification payload in background/terminated state,
    // mark seen so returning to foreground does not replay a duplicate banner/sound.
    if (options?.fromBackgroundHandler && remoteMessage.notification) {
      await this.markIdsSeen([id], userId);
      return true;
    }

    return this.notifyIncoming(notif, userId);
  }

  /**
   * Initialize Firebase Cloud Messaging for the authenticated staff member:
   * - ensures notification channel
   * - registers FCM token & listens for token refresh
   * - handles foreground messages, background tray taps, and terminated cold-start taps
   */
  static initFcmForUser(
    userId: string,
    onNotificationOpened?: (notif: Pick<AppNotification, 'id' | 'type'>) => void
  ): () => void {
    if (!userId || Platform.OS !== 'android') return () => {};
    const messagingInstance = this.getMessagingInstance();
    if (!messagingInstance) return () => {};

    let disposed = false;

    this.ensureNotificationChannel().catch(() => {});

    const registerCurrentToken = async (attempt = 0) => {
      if (disposed) return;
      try {
        if (typeof messagingInstance.registerDeviceForRemoteMessages === 'function') {
          await messagingInstance.registerDeviceForRemoteMessages().catch(() => {});
        }
        const token = await messagingInstance.getToken();
        if (!disposed && token) {
          const ok = await this.registerDeviceToken(userId, token);
          if (!ok && attempt < 2 && !disposed) {
            setTimeout(() => {
              registerCurrentToken(attempt + 1).catch(() => {});
            }, 3000 * (attempt + 1));
          }
        }
      } catch {
        // Ignore when messaging is unavailable
      }
    };

    registerCurrentToken().catch(() => {});

    const unsubRefresh = messagingInstance.onTokenRefresh((newToken: string) => {
      if (!disposed && newToken) {
        this.registerDeviceToken(userId, newToken).catch(() => {});
      }
    });

    const unsubForeground = messagingInstance.onMessage(async (remoteMessage: any) => {
      if (disposed) return;
      await this.handleRemoteMessage(remoteMessage, userId).catch(() => {});
    });

    const unsubOpened = messagingInstance.onNotificationOpenedApp((remoteMessage: any) => {
      if (disposed || !remoteMessage) return;
      const data = remoteMessage.data || {};
      const id = String(data.notificationId || remoteMessage.messageId || '');
      const type = (data.type || 'announcement') as AppNotification['type'];
      if (id) {
        this.markIdsSeen([id], userId).catch(() => {});
        onNotificationOpened?.({ id, type });
      }
    });

    messagingInstance
      .getInitialNotification()
      .then((remoteMessage: any) => {
        if (disposed || !remoteMessage) return;
        const data = remoteMessage.data || {};
        const id = String(data.notificationId || remoteMessage.messageId || '');
        const type = (data.type || 'announcement') as AppNotification['type'];
        if (id) {
          this.markIdsSeen([id], userId).catch(() => {});
          setTimeout(() => {
            if (!disposed) onNotificationOpened?.({ id, type });
          }, 350);
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      try { unsubRefresh?.(); } catch {}
      try { unsubForeground?.(); } catch {}
      try { unsubOpened?.(); } catch {}
    };
  }

  /**
   * Dispatch an internal business alert notification
   */
  static async dispatchEventNotification(
    title: string,
    body: string,
    type: AppNotification['type'],
    relatedId?: string
  ): Promise<void> {
    await StorageService.addNotification({
      title,
      body,
      type,
      relatedId,
    });
  }

  private static seenAlertIds = new Set<string>();
  private static hydratedAlertUid: string | null = null;
  private static bannerListeners = new Set<BannerListener>();

  /**
   * Mask phone numbers (10+ digits) and Aadhaar-like 12-digit numbers in notification previews
   * so private customer details are never exposed on banners or lockscreen tray notifications.
   */
  static sanitizeNotificationPreview(text: string): string {
    if (!text) return '';
    return text
      .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '•••• •••• ••••')
      .replace(/\b(\+?91[\s-]?)?[6-9]\d{9}\b/g, '••••••');
  }

  /**
   * Map a notification to its destination screen inside RootNavigator.
   */
  static resolveNotificationRoute(
    notif: Pick<AppNotification, 'type'> & { id?: string }
  ): NotificationNavigationTarget {
    switch (notif.type) {
      case 'follow_up':
      case 'lead':
      case 'whatsapp_failure':
        return { screen: 'MainTabs', params: { screen: 'LeadsTab' } };
      case 'attendance':
        return { screen: 'Attendance' };
      case 'purchase':
      case 'sale':
        return { screen: 'BuySell' };
      default:
        return notif.id
          ? { screen: 'Notifications', params: { notificationId: notif.id } }
          : { screen: 'Notifications' };
    }
  }

  static subscribeToBanner(listener: BannerListener): () => void {
    this.bannerListeners.add(listener);
    return () => {
      this.bannerListeners.delete(listener);
    };
  }

  private static async ensureSeenIdsHydrated(userId?: string): Promise<string> {
    let uid = userId;
    if (!uid) {
      const current = await StorageService.getCurrentUser().catch(() => null);
      uid = current?.id || 'default_user';
    }
    if (this.hydratedAlertUid === uid) return uid;
    try {
      const raw = await AsyncStorage.getItem(`${ALERTED_IDS_STORAGE_PREFIX}${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach(id => {
            if (typeof id === 'string') this.seenAlertIds.add(id);
          });
        }
      }
    } catch {
      // Ignore storage read errors
    }
    this.hydratedAlertUid = uid;
    return uid;
  }

  private static async persistSeenIds(uid: string): Promise<void> {
    try {
      const recent = Array.from(this.seenAlertIds).slice(-MAX_PERSISTED_ALERT_IDS);
      await AsyncStorage.setItem(`${ALERTED_IDS_STORAGE_PREFIX}${uid}`, JSON.stringify(recent));
    } catch {
      // Ignore storage write errors
    }
  }

  /**
   * Mark existing notification IDs as already alerted (e.g. on initial cloud sync)
   * so historical notifications never replay sounds or banners.
   */
  static async markIdsSeen(ids: string[], userId?: string): Promise<void> {
    if (!ids.length) return;
    const uid = await this.ensureSeenIdsHydrated(userId);
    let added = false;
    for (const id of ids) {
      if (id && !this.seenAlertIds.has(id)) {
        this.seenAlertIds.add(id);
        added = true;
      }
    }
    if (added) {
      await this.persistSeenIds(uid);
    }
  }

  static async ensureNotificationChannel(): Promise<boolean> {
    if (Platform.OS !== 'android') return true;
    try {
      const helper = NativeModules.NotificationHelper;
      if (!helper?.createChannelIfNeeded) return false;
      return Boolean(await helper.createChannelIfNeeded());
    } catch {
      return false;
    }
  }

  static async playAlertSound(): Promise<boolean> {
    if (Platform.OS !== 'android') return false;
    try {
      const helper = NativeModules.NotificationHelper;
      if (!helper?.playNotificationSound) return false;
      return Boolean(await helper.playNotificationSound());
    } catch {
      return false;
    }
  }

  static async postTrayNotification(notif: AppNotification): Promise<boolean> {
    if (Platform.OS !== 'android') return false;
    try {
      const helper = NativeModules.NotificationHelper;
      if (!helper?.showLocalNotification) return false;
      const safeTitle = this.sanitizeNotificationPreview(notif.title);
      const safeBody = this.sanitizeNotificationPreview(notif.body);
      return Boolean(
        await helper.showLocalNotification(
          notif.id,
          safeTitle,
          safeBody,
          notif.type || 'system',
          notif.relatedId || ''
        )
      );
    } catch {
      return false;
    }
  }

  /**
   * Unified entry point for newly received notifications (local reminders or real-time cloud alerts).
   * Deduplicates by ID, skips already-read notifications, and routes to foreground banner+sound
   * or background Android tray notification.
   */
  static async notifyIncoming(notif: AppNotification, userId?: string): Promise<boolean> {
    if (!notif?.id || notif.read) return false;
    const uid = await this.ensureSeenIdsHydrated(userId);

    const readIds = await StorageService.getReadNotificationIds(uid).catch(() => new Set<string>());
    if (readIds.has(notif.id) || this.seenAlertIds.has(notif.id)) {
      return false;
    }

    this.seenAlertIds.add(notif.id);
    await this.persistSeenIds(uid);

    const sanitizedNotif: AppNotification = {
      ...notif,
      title: this.sanitizeNotificationPreview(notif.title),
      body: this.sanitizeNotificationPreview(notif.body),
    };

    if (AppState.currentState === 'active') {
      this.bannerListeners.forEach(listener => {
        try {
          listener(sanitizedNotif);
        } catch {
          // Isolate listener errors
        }
      });
      await this.playAlertSound();
    } else {
      await this.postTrayNotification(sanitizedNotif);
    }

    return true;
  }

  static resetAlertStateForTests(): void {
    this.seenAlertIds.clear();
    this.hydratedAlertUid = null;
    this.bannerListeners.clear();
  }
}

