import AsyncStorage from '@react-native-async-storage/async-storage';
import FirebaseService from './firebase';
import { FIRESTORE_COLLECTIONS } from './firestoreSync';
import { LeaveRequest, LeaveType } from '../types';
import { validateLeaveRequestInput } from '../utils/leaveUtils';
import { buildAdminActivityNotificationPayload } from './adminActivityNotificationService';

const cacheKey = (staffId: string) => `@pmc_leave_requests_${staffId}`;

export class LeaveService {
  static async getMyLeaveRequests(
    staffId: string,
    options?: { throwOnError?: boolean }
  ): Promise<LeaveRequest[]> {
    if (!staffId) return [];
    const db = FirebaseService.getFirestore();
    if (db) {
      try {
        const { collection, getDocs, query, where } = require('firebase/firestore');
        const q = query(
          collection(db, FIRESTORE_COLLECTIONS.LEAVE_REQUESTS),
          where('staffId', '==', staffId)
        );
        const snap = await getDocs(q);
        const list = snap.docs
          .map((d: any) => d.data() as LeaveRequest)
          .sort((a: LeaveRequest, b: LeaveRequest) =>
            String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
          );
        await AsyncStorage.setItem(cacheKey(staffId), JSON.stringify(list)).catch(() => {});
        return list;
      } catch (err: any) {
        if (options?.throwOnError) throw err;
        if (__DEV__) console.warn('[LeaveService] Remote fetch error:', err?.message || err);
      }
    }

    try {
      const raw = await AsyncStorage.getItem(cacheKey(staffId));
      return raw ? (JSON.parse(raw) as LeaveRequest[]) : [];
    } catch {
      return [];
    }
  }

  static subscribeToMyLeaveRequests(
    staffId: string,
    onData: (requests: LeaveRequest[]) => void,
    onError?: (err: any) => void
  ): () => void {
    if (!staffId) return () => {};
    const db = FirebaseService.getFirestore();
    if (!db) return () => {};
    try {
      const { collection, onSnapshot, query, where } = require('firebase/firestore');
      const q = query(
        collection(db, FIRESTORE_COLLECTIONS.LEAVE_REQUESTS),
        where('staffId', '==', staffId)
      );
      return onSnapshot(
        q,
        (snap: any) => {
          const list = snap.docs
            .map((d: any) => d.data() as LeaveRequest)
            .sort((a: LeaveRequest, b: LeaveRequest) =>
              String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
            );
          AsyncStorage.setItem(cacheKey(staffId), JSON.stringify(list)).catch(() => {});
          onData(list);
        },
        (err: any) => {
          if (onError) onError(err);
        }
      );
    } catch {
      return () => {};
    }
  }

  static async submitLeaveRequest(input: {
    staffId: string;
    staffName: string;
    branchId?: string;
    branchName?: string;
    leaveType: LeaveType;
    fromDate: string;
    toDate: string;
    reason: string;
  }): Promise<LeaveRequest> {
    const existing = await this.getMyLeaveRequests(input.staffId).catch(() => []);
    const validationError = validateLeaveRequestInput(input, existing);
    if (validationError) {
      throw new Error(validationError);
    }

    const db = FirebaseService.getFirestore();
    if (!db) {
      throw new Error('Firebase is not connected. Please try again when online.');
    }

    const id = `leave_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const nowIso = new Date().toISOString();
    const record: LeaveRequest = {
      id,
      staffId: input.staffId,
      staffName: input.staffName,
      ...(input.branchId ? { branchId: input.branchId } : {}),
      ...(input.branchName ? { branchName: input.branchName } : {}),
      leaveType: input.leaveType,
      fromDate: input.fromDate,
      toDate: input.toDate,
      reason: input.reason.trim(),
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso,
      _syncedAt: nowIso,
    };

    const { doc, writeBatch, serverTimestamp } = require('firebase/firestore');
    if (typeof writeBatch !== 'function' || typeof serverTimestamp !== 'function') {
      throw new Error('Atomic Firestore batch support is unavailable.');
    }
    const leaveRef = doc(db, FIRESTORE_COLLECTIONS.LEAVE_REQUESTS, id);
    const notifInput = {
      module: 'attendance' as const,
      eventType: 'leave_submitted',
      actorId: input.staffId,
      actorName: input.staffName,
      recordId: id,
      title: 'Leave Request Submitted',
      description: `${input.staffName} submitted a leave request (${input.fromDate} to ${input.toDate}).`,
    };

    const batch = writeBatch(db);
    const actPayload = buildAdminActivityNotificationPayload(notifInput, serverTimestamp());
    batch.set(leaveRef, record);
    batch.set(doc(db, FIRESTORE_COLLECTIONS.ADMIN_ACTIVITY_NOTIFICATIONS, actPayload.id), actPayload);
    await batch.commit();

    const updated = [record, ...existing];
    await AsyncStorage.setItem(cacheKey(input.staffId), JSON.stringify(updated)).catch(() => {});
    return record;
  }
}
