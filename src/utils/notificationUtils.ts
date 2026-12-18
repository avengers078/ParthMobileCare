import { AppNotification } from '../types';
import { getTodayDateString } from './format';

type NotificationTimestampInput =
  | string
  | number
  | Date
  | { toDate?: () => Date; seconds?: number; nanoseconds?: number }
  | null
  | undefined;

/**
 * Safely resolves a notification timestamp (createdAt or timestamp) into epoch ms.
 * Returns `null` when missing or unparseable.
 */
export function parseNotificationTimestampMs(value: NotificationTimestampInput): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      try {
        const d = value.toDate();
        if (d instanceof Date) {
          const ms = d.getTime();
          return Number.isFinite(ms) ? ms : null;
        }
      } catch {
        return null;
      }
    }
    if (typeof value.seconds === 'number' && Number.isFinite(value.seconds)) {
      const nanos =
        typeof value.nanoseconds === 'number' && Number.isFinite(value.nanoseconds)
          ? value.nanoseconds
          : 0;
      return value.seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return null;
}

/**
 * Sorts notifications newest-first (descending chronological order) using
 * `createdAt` (preferred when present) or `timestamp`, with deterministic `id` tiebreaker.
 * Never mutates the input array and never reorders based on `read` or `updatedAt`.
 */
export function sortNotificationsLatestFirst<T extends Pick<AppNotification, 'id' | 'timestamp'> & { createdAt?: unknown }>(
  notifications: readonly T[]
): T[] {
  return [...notifications].sort((a, b) => {
    const aMs =
      parseNotificationTimestampMs(a.createdAt as NotificationTimestampInput) ??
      parseNotificationTimestampMs(a.timestamp as NotificationTimestampInput);
    const bMs =
      parseNotificationTimestampMs(b.createdAt as NotificationTimestampInput) ??
      parseNotificationTimestampMs(b.timestamp as NotificationTimestampInput);

    if (aMs !== null && bMs !== null && aMs !== bMs) {
      return bMs - aMs;
    }
    if (aMs !== null && bMs === null) return -1;
    if (aMs === null && bMs !== null) return 1;
    return String(b.id || '').localeCompare(String(a.id || ''));
  });
}

/**
 * Returns notifications visible to the current staff user in latest-first order,
 * excluding archived, deleted, draft, future-scheduled announcements, and other users' private alerts.
 */
export function getVisibleNotifications(
  notifications: readonly AppNotification[],
  userId?: string,
  todayStr: string = getTodayDateString()
): AppNotification[] {
  const filtered = notifications.filter(n => {
    if (!n) return false;
    const anyNotif = n as AppNotification & { archived?: boolean; deleted?: boolean };
    if (anyNotif.archived === true || anyNotif.deleted === true) {
      return false;
    }

    if (userId && n.userId && n.userId !== 'all' && n.userId !== 'staff' && n.userId !== userId) {
      const targetedToUser =
        Array.isArray(n.targetStaffIds) && n.targetStaffIds.includes(userId);
      if (!targetedToUser) {
        return false;
      }
    }

    if (n.type === 'announcement') {
      if (n.status === 'draft' || n.status === 'archived') return false;
      if (n.startDate && n.startDate > todayStr) return false;
    }

    return true;
  });

  return sortNotificationsLatestFirst(filtered);
}

/**
 * Computes the exact unread notification count for the logged-in staff user.
 */
export function getUnreadNotificationCount(
  notifications: readonly AppNotification[],
  userId?: string,
  todayStr: string = getTodayDateString()
): number {
  return getVisibleNotifications(notifications, userId, todayStr).filter(n => n.read !== true).length;
}
