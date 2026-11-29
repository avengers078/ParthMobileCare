import { Platform, PermissionsAndroid } from 'react-native';
import { StorageService } from './storageService';
import { LeadService } from './leadService';
import { AppNotification } from '../types';
import FirebaseService from './firebase';
import { doc, updateDoc, arrayUnion } from 'firebase/firestore';
import { getTodayDateString } from '../utils/format';

export interface NotificationPermissionResult {
  granted: boolean;
  canAskAgain?: boolean;
}

export class NotificationService {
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
}

