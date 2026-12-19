import FirebaseService from './firebase';
import { FIRESTORE_COLLECTIONS } from './firestoreSync';

export type AdminActivityModule =
  | 'staff'
  | 'attendance'
  | 'leads'
  | 'secondhand'
  | 'payroll'
  | 'prices';

export interface EmitAdminActivityInput {
  module: AdminActivityModule;
  eventType: string;
  actorId: string;
  actorName: string;
  actorRole?: string;
  recordId: string;
  title: string;
  description: string;
}

/**
 * Builds a deterministic document ID so retried operations or reconnected listeners
 * cannot create duplicate admin activity notifications for the same event & record.
 */
export function buildAdminActivityNotificationId(eventType: string, recordId: string): string {
  const safeEvent = String(eventType || 'event').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
  const safeRecord = String(recordId || 'rec').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 90);
  return `act_${safeEvent}_${safeRecord}`.slice(0, 150);
}

/**
 * Builds the Firestore payload for `admin_activity_notifications` using serverTimestamp().
 */
export function buildAdminActivityNotificationPayload(
  input: EmitAdminActivityInput,
  serverTimestampValue: any
): Record<string, any> {
  const id = buildAdminActivityNotificationId(input.eventType, input.recordId);
  return {
    id,
    module: input.module,
    eventType: String(input.eventType).slice(0, 80),
    actorId: String(input.actorId).slice(0, 100),
    actorName: String(input.actorName || 'Staff').slice(0, 100),
    recordId: String(input.recordId).slice(0, 120),
    title: String(input.title).slice(0, 160),
    description: String(input.description).slice(0, 300),
    createdAt: serverTimestampValue,
    read: false,
  };
}

/**
 * Emits a trusted, deduplicated admin activity notification into `admin_activity_notifications`.
 * Skips admin-originated changes and never throws to avoid interrupting primary staff workflows.
 */
export async function emitAdminActivityNotification(input: EmitAdminActivityInput): Promise<boolean> {
  if (!input.actorId || !input.recordId) return false;
  if (input.actorRole === 'admin') return false;

  const db = FirebaseService.getFirestore();
  if (!db) return false;

  try {
    const { doc, setDoc, serverTimestamp } = require('firebase/firestore');
    const payload = buildAdminActivityNotificationPayload(input, serverTimestamp());
    await setDoc(doc(db, FIRESTORE_COLLECTIONS.ADMIN_ACTIVITY_NOTIFICATIONS, payload.id), payload);
    return true;
  } catch {
    // Expected when deterministic ID already exists (retry) or offline; never block primary action
    return false;
  }
}
