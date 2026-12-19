import { extractDeviceInspectionPhotos } from '../utils/purchasePhotos';
import { calculateSalesIncentive } from '../utils/payrollUtils';
import { computeMonthlySalesPerformance, evaluateTargetIncentive } from '../utils/targetPerformance';
import {
  buildStaffPublicPriceProjection,
  formatOptionalINR,
  resolveCatalogDisplayFields,
} from '../utils/priceCatalogExcel';
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  runTransaction,
  query,
  orderBy,
  limit,
  startAfter,
  documentId,
  where,
  Timestamp,
  writeBatch,
  deleteField,
  onSnapshot,
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, auth, functions, FIRESTORE_COLLECTIONS } from './firebase';
import {
  User,
  Branch,
  AttendanceRecord,
  CustomerLead,
  MobilePriceItem,
  SecondHandPurchase,
  SecondHandKycRecord,
  SecondHandSale,
  SecondHandSaleKycRecord,
  SalesTarget,
  SalarySlip,
  AppNotification,
  ShopConfig,
  StaffInvitation,
  AdminAuditEntry,
  DeviceChangeRequest,
  LeaveRequest,
  AdminActivityModule,
  AdminActivityNotification,
} from '../types';
import { normalizeActivityTimestamp } from '../utils/adminActivityUtils';

interface CacheEntry<T> {
  data: T;
  timestamp: number;
  ttl: number;
}

const memoryCache = new Map<string, CacheEntry<any>>();
const inFlightRequests = new Map<string, Promise<any>>();

function cleanPayload<T extends Record<string, any>>(obj: T): T {
  const result: any = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

export class ApiService {
  // --- High-Performance Memory Cache & Deduplication (Spark-Tier Optimized) ---
  static getFromCache<T>(key: string): T | null {
    const entry = memoryCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > entry.ttl) {
      return null;
    }
    return entry.data as T;
  }

  static getStaleCache<T>(key: string): T | null {
    const entry = memoryCache.get(key);
    return entry ? (entry.data as T) : null;
  }

  static getCachedPurchaseKycMap(purchaseIds: string[]): Record<string, SecondHandKycRecord | null> {
    const map: Record<string, SecondHandKycRecord | null> = {};
    for (const id of purchaseIds) {
      const entry = memoryCache.get(`purchase_kyc_${id}`);
      if (entry) {
        map[id] = entry.data as SecondHandKycRecord | null;
      }
    }
    return map;
  }

  static setCache<T>(key: string, data: T, ttlMs = 30000): void {
    memoryCache.set(key, { data, timestamp: Date.now(), ttl: ttlMs });
  }

  static invalidateCache(keyPrefix?: string): void {
    if (!keyPrefix) {
      memoryCache.clear();
      return;
    }
    for (const key of Array.from(memoryCache.keys())) {
      if (key.startsWith(keyPrefix)) {
        memoryCache.delete(key);
      }
    }
  }

  static async cachedFetch<T>(
    key: string,
    ttlMs: number,
    forceRefresh: boolean,
    fetcher: () => Promise<T>
  ): Promise<T> {
    if (!forceRefresh) {
      const cached = this.getFromCache<T>(key);
      if (cached !== null) {
        return cached;
      }
    }

    if (inFlightRequests.has(key)) {
      return inFlightRequests.get(key) as Promise<T>;
    }

    const promise = this.withRetry(() => fetcher(), `cachedFetch(${key})`)
      .then(result => {
        this.setCache(key, result, ttlMs);
        inFlightRequests.delete(key);
        return result;
      })
      .catch(err => {
        inFlightRequests.delete(key);
        throw err;
      });

    inFlightRequests.set(key, promise);
    return promise;
  }

  private static isTransientError(err: any): boolean {
    const code = String(err?.code || '').toLowerCase();
    const msg = String(err?.message || '').toLowerCase();
    if (
      code.includes('permission-denied') ||
      code.includes('unauthenticated') ||
      code.includes('invalid-argument') ||
      code.includes('not-found') ||
      code.includes('already-exists')
    ) {
      return false;
    }
    return (
      code.includes('unavailable') ||
      code.includes('deadline-exceeded') ||
      code.includes('resource-exhausted') ||
      code.includes('aborted') ||
      code.includes('internal') ||
      msg.includes('network') ||
      msg.includes('timeout') ||
      msg.includes('timed out')
    );
  }

  static async withRetry<T>(fn: () => Promise<T>, label = 'api', maxAttempts = 3, timeoutMs = 15000): Promise<T> {
    let lastErr: any;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
        });
        return await Promise.race([fn(), timeoutPromise]);
      } catch (err: any) {
        lastErr = err;
        if (!this.isTransientError(err) || attempt === maxAttempts) {
          throw err;
        }
        const delay = 400 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
        await new Promise<void>(r => setTimeout(r, delay));
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    }
    throw lastErr;
  }

  /**
   * Cursor-based Firestore pagination using startAfter() so large collections
   * are fetched in bounded pages without silent truncation.
   */
  static async fetchAllPaginated<T>(
    baseQuery: Query<any>,
    pageSize: number,
    mapper: (id: string, data: any) => T,
    maxPages = 50
  ): Promise<T[]> {
    const allItems: T[] = [];
    let lastDoc: QueryDocumentSnapshot<any> | null = null;

    for (let page = 0; page < maxPages; page++) {
      const pagedQuery: Query<any> = lastDoc
        ? query(baseQuery, startAfter(lastDoc), limit(pageSize))
        : query(baseQuery, limit(pageSize));
      const snap: any = await getDocs(pagedQuery);
      snap.docs.forEach((d: any) => {
        allItems.push(mapper(d.id, d.data()));
      });
      if (snap.docs.length < pageSize) {
        break;
      }
      lastDoc = snap.docs[snap.docs.length - 1];
    }

    return allItems;
  }

  // --- Secure Spark-Compatible Invitation Workflow ---
  static async createStaffInvitation(
    data: {
      name: string;
      email: string;
      phone: string;
      role?: 'staff';
      designation?: string;
      basicSalary?: number;
      monthlyTarget?: number;
      currentAddress?: string;
      dateOfBirth?: string;
      branchId?: string;
    },
    adminUser: { id: string; name: string }
  ): Promise<StaffInvitation> {
    const randomHex = Math.random().toString(36).substring(2, 6).toUpperCase();
    const randomHex2 = Math.random().toString(36).substring(2, 6).toUpperCase();
    const token = `PMC-INV-${randomHex}-${randomHex2}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000); // 7-day validity

    const invitation: StaffInvitation = cleanPayload({
      id: token,
      token,
      name: data.name.trim(),
      email: data.email.trim().toLowerCase(),
      phone: data.phone.trim(),
      role: 'staff',
      designation: data.designation?.trim() || 'Sales Executive',
      basicSalary: Number(data.basicSalary) || 20000,
      monthlyTarget: Number(data.monthlyTarget) || 200000,
      currentAddress: data.currentAddress?.trim(),
      dateOfBirth: data.dateOfBirth?.trim(),
      branchId: data.branchId?.trim(),
      createdBy: adminUser.id,
      createdByName: adminUser.name,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      expiresAtTimestamp: Timestamp.fromDate(expiresAt),
      status: 'pending',
    });

    await setDoc(doc(db, 'staff_invitations', token), invitation);

    await this.logAdminAction({
      adminId: adminUser.id,
      adminName: adminUser.name,
      actionType: 'staff_invitation_created',
      targetRecordId: token,
      targetRecordTitle: invitation.name,
      details: `Generated invitation token for ${invitation.email} (${invitation.designation})`,
    });

    return invitation;
  }

  static async getStaffInvitations(forceRefresh = false, pageSize = 200): Promise<StaffInvitation[]> {
    return this.cachedFetch('invitations', 20000, forceRefresh, async () => {
      try {
        const baseQ = query(collection(db, 'staff_invitations'), orderBy('createdAt', 'desc'));
        return await this.fetchAllPaginated(baseQ, pageSize, (id, data) => ({ ...data, id } as StaffInvitation));
      } catch (e) {
        console.warn('Could not fetch invitations:', e);
        return [];
      }
    });
  }

  static async revokeStaffInvitation(tokenId: string, adminUser: { id: string; name: string }): Promise<void> {
    await updateDoc(doc(db, 'staff_invitations', tokenId), {
      status: 'revoked',
      revokedAt: new Date().toISOString(),
      revokedBy: adminUser.name,
    });

    await this.logAdminAction({
      adminId: adminUser.id,
      adminName: adminUser.name,
      actionType: 'staff_invitation_revoked',
      targetRecordId: tokenId,
      details: `Revoked pending staff invitation token ${tokenId}`,
    });
  }

  static async setStaffAccountStatus(
    uid: string,
    isActive: boolean,
    adminUser?: { id: string; name: string }
  ): Promise<{ success: boolean; uid: string; isActive: boolean; message: string }> {
    const adminId = auth.currentUser?.uid || adminUser?.id;
    const adminName = adminUser?.name || auth.currentUser?.displayName || 'Administrator';

    await updateDoc(doc(db, FIRESTORE_COLLECTIONS.USERS, uid), {
      isActive,
      _syncedAt: new Date().toISOString(),
    });

    if (adminId) {
      await this.logAdminAction({
        adminId,
        adminName,
        actionType: isActive ? 'staff_activated' : 'staff_deactivated',
        targetRecordId: uid,
        details: `Account status set to ${isActive ? 'ACTIVE' : 'INACTIVE'}`,
      });
    }

    this.invalidateCache('users');

    return {
      success: true,
      uid,
      isActive,
      message: `Staff account ${isActive ? 'activated' : 'deactivated'} successfully.`,
    };
  }

  // --- Users & Staff Directory ---
  static async getUsers(forceRefresh = false, pageSize = 250): Promise<User[]> {
    return this.cachedFetch('users', 30000, forceRefresh, async () => {
      const baseQ = query(collection(db, FIRESTORE_COLLECTIONS.USERS), orderBy(documentId()));
      return this.fetchAllPaginated(baseQ, pageSize, (id, data) => ({ ...data, id } as User));
    });
  }

  static async saveUser(user: User, adminUser?: { id: string; name: string }, salaryChangeReason?: string): Promise<void> {
    const adminId = auth.currentUser?.uid || adminUser?.id;
    const adminName = adminUser?.name || auth.currentUser?.displayName || 'Administrator';
    const nowIso = new Date().toISOString();

    const userRef = doc(db, FIRESTORE_COLLECTIONS.USERS, user.id);
    const existingSnap = await getDoc(userRef).catch(() => null);
    const existingData = existingSnap && existingSnap.exists() ? (existingSnap.data() as Partial<User>) : null;

    const cleanUser: Record<string, any> = {};
    for (const [k, v] of Object.entries(user)) {
      if (v !== undefined && v !== null) {
        cleanUser[k] = v;
      }
    }
    const payload: Record<string, any> = {
      ...cleanUser,
      updatedAt: typeof user.updatedAt === 'string' && user.updatedAt ? user.updatedAt : nowIso,
      _syncedAt: nowIso,
    };

    if (existingData) {
      if (user.currentAddress === undefined && 'currentAddress' in existingData) {
        payload.currentAddress = deleteField();
      }
      if (user.dateOfBirth === undefined && 'dateOfBirth' in existingData) {
        payload.dateOfBirth = deleteField();
      }
      if (user.branchId === undefined && 'branchId' in existingData) {
        payload.branchId = deleteField();
      }
      await updateDoc(userRef, payload);
    } else {
      await setDoc(userRef, payload, { merge: true });
    }

    this.invalidateCache('users');

    if (adminId) {
      await this.logAdminAction({
        adminId,
        adminName,
        actionType: 'staff_profile_updated',
        targetRecordId: user.id,
        targetRecordTitle: user.name,
        details: `Updated staff profile: ${user.designation}, Salary: ₹${user.basicSalary}, Target: ₹${user.monthlyTarget}`,
      });

      if (
        existingData &&
        (Number(existingData.basicSalary ?? 0) !== Number(user.basicSalary ?? 0) ||
          Number(existingData.monthlyTarget ?? 0) !== Number(user.monthlyTarget ?? 0))
      ) {
        await this.logAdminAction({
          adminId,
          adminName,
          actionType: 'salary_config_updated',
          targetRecordId: user.id,
          targetRecordTitle: user.name,
          details: `Salary config updated for ${user.name}: Basic ₹${existingData.basicSalary ?? 0} → ₹${user.basicSalary}, Target ₹${existingData.monthlyTarget ?? 0} → ₹${user.monthlyTarget}${salaryChangeReason ? ` | Reason: ${salaryChangeReason}` : ''}`,
          beforeValue: {
            basicSalary: Number(existingData.basicSalary ?? 0),
            monthlyTarget: Number(existingData.monthlyTarget ?? 0),
          },
          afterValue: {
            basicSalary: Number(user.basicSalary ?? 0),
            monthlyTarget: Number(user.monthlyTarget ?? 0),
          },
        });
      }
    }
  }

  /**
   * Real-time listener for users / staff directory.
   */
  static subscribeToUsers(
    onUpdate: (users: User[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const colRef = collection(db, FIRESTORE_COLLECTIONS.USERS);
    return onSnapshot(colRef, (snap) => {
      const users = snap.docs.map(d => ({ ...d.data(), id: d.id } as User));
      this.setCache('users', users, 30000);
      onUpdate(users);
    }, (err) => {
      console.warn('[AdminApi] Users snapshot error:', err);
      onError?.(err);
    });
  }

  /**
   * Real-time listener for staff invitations.
   */
  static subscribeToStaffInvitations(
    onUpdate: (invitations: StaffInvitation[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const colRef = collection(db, 'staff_invitations');
    return onSnapshot(colRef, (snap) => {
      const invitations = snap.docs.map(d => ({ ...d.data(), id: d.id } as StaffInvitation));
      this.setCache('invitations', invitations, 20000);
      onUpdate(invitations);
    }, (err) => {
      console.warn('[AdminApi] Staff invitations snapshot error:', err);
      onError?.(err);
    });
  }

  /**
   * Real-time listener for device change requests.
   */
  static subscribeToDeviceChangeRequests(
    onUpdate: (requests: DeviceChangeRequest[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const colRef = collection(db, FIRESTORE_COLLECTIONS.DEVICE_CHANGE_REQUESTS);
    return onSnapshot(colRef, (snap) => {
      const requests = snap.docs.map(d => ({ ...d.data(), id: d.id } as DeviceChangeRequest));
      this.setCache('device_requests', requests, 20000);
      onUpdate(requests);
    }, (err) => {
      console.warn('[AdminApi] Device change requests snapshot error:', err);
      onError?.(err);
    });
  }

  // --- Attendance ---
  static async getAttendanceRecords(limitCount = 300, forceRefresh = false): Promise<AttendanceRecord[]> {
    return this.cachedFetch(`attendance_${limitCount}`, 20000, forceRefresh, async () => {
      const q = query(
        collection(db, FIRESTORE_COLLECTIONS.ATTENDANCE),
        orderBy('date', 'desc'),
        limit(limitCount)
      );
      const snap = await getDocs(q);
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as AttendanceRecord));
    });
  }

  /**
   * Real-time listener for attendance records.
   */
  static subscribeToAttendanceRecords(
    limitCount = 300,
    onUpdate: (records: AttendanceRecord[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const q = query(
      collection(db, FIRESTORE_COLLECTIONS.ATTENDANCE),
      orderBy('date', 'desc'),
      limit(limitCount)
    );
    return onSnapshot(q, (snap) => {
      const records = snap.docs.map(d => ({ ...d.data(), id: d.id } as AttendanceRecord));
      this.setCache(`attendance_${limitCount}`, records, 20000);
      onUpdate(records);
    }, (err) => {
      console.warn('[AdminApi] Attendance snapshot error:', err);
      onError?.(err);
    });
  }

  static async correctAttendanceRecord(
    recordId: string,
    updates: Partial<AttendanceRecord>,
    adminName: string,
    reason: string,
    adminId = 'admin'
  ): Promise<void> {
    const recordRef = doc(db, FIRESTORE_COLLECTIONS.ATTENDANCE, recordId);
    await updateDoc(recordRef, {
      ...updates,
      verificationMethod: 'manual_override',
      auditCorrection: {
        correctedBy: adminName,
        correctedAt: new Date().toISOString(),
        reason,
      },
    });

    this.invalidateCache('attendance');

    await this.logAdminAction({
      adminId,
      adminName,
      actionType: 'attendance_correction',
      targetRecordId: recordId,
      details: `Corrected attendance status to ${updates.status || 'present'}. Reason: ${reason}`,
    });
  }

  // --- Leads ---
  static async getLeads(forceRefresh = false, pageSize = 500): Promise<CustomerLead[]> {
    return this.cachedFetch('leads', 30000, forceRefresh, async () => {
      const baseQ = query(collection(db, FIRESTORE_COLLECTIONS.LEADS), orderBy('createdAt', 'desc'));
      return this.fetchAllPaginated(baseQ, pageSize, (id, data) => ({ ...data, id } as CustomerLead));
    });
  }

  /**
   * Real-time listener for customer leads.
   */
  static subscribeToLeads(
    onUpdate: (leads: CustomerLead[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const q = query(collection(db, FIRESTORE_COLLECTIONS.LEADS), orderBy('createdAt', 'desc'));
    return onSnapshot(q, (snap) => {
      const leads = snap.docs.map(d => ({ ...d.data(), id: d.id } as CustomerLead));
      this.setCache('leads', leads, 30000);
      onUpdate(leads);
    }, (err) => {
      console.warn('[AdminApi] Leads snapshot error:', err);
      onError?.(err);
    });
  }

  static async saveLead(lead: CustomerLead, adminUser?: { id: string; name: string }): Promise<void> {
    const payload = cleanPayload({
      ...lead,
      _syncedAt: new Date().toISOString(),
    });
    await setDoc(doc(db, FIRESTORE_COLLECTIONS.LEADS, lead.id), payload, { merge: true });
    this.invalidateCache('leads');

    if (lead.status === 'purchased' || lead.status === 'lost') {
      await this.resolveAdminActivityNotifications([`act_lead_created_${lead.id}`], adminUser?.id);
    }

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'lead_updated',
        targetRecordId: lead.id,
        targetRecordTitle: lead.name,
        details: `Lead ${lead.name} (${lead.interestedBrand} ${lead.interestedModel}) status: ${lead.status}, assigned: ${lead.assignedToName || 'Unassigned'}`,
      });
    }
  }

  static async deleteLead(leadId: string, adminUser?: { id: string; name: string }): Promise<void> {
    await deleteDoc(doc(db, FIRESTORE_COLLECTIONS.LEADS, leadId));
    this.invalidateCache('leads');

    await this.resolveAdminActivityNotifications([`act_lead_created_${leadId}`], adminUser?.id);

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'lead_deleted',
        targetRecordId: leadId,
        details: `Deleted lead document ID: ${leadId}`,
      });
    }
  }

  // --- Mobile Prices ---
  static async getMobilePrices(forceRefresh = false, pageSize = 500): Promise<MobilePriceItem[]> {
    return this.cachedFetch('prices', 60000, forceRefresh, async () => {
      const baseQ = query(collection(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES), orderBy(documentId()));
      return this.fetchAllPaginated(baseQ, pageSize, (id, data) => ({ ...data, id } as MobilePriceItem));
    });
  }

  /**
   * Real-time listener for mobile prices catalog.
   */
  static subscribeToMobilePrices(
    onUpdate: (prices: MobilePriceItem[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const colRef = collection(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES);
    return onSnapshot(colRef, (snap) => {
      const prices = snap.docs.map(d => ({ ...d.data(), id: d.id } as MobilePriceItem));
      this.setCache('prices', prices, 60000);
      onUpdate(prices);
    }, (err) => {
      console.warn('[AdminApi] Mobile prices snapshot error:', err);
      onError?.(err);
    });
  }

  static async saveMobilePrice(
    item: MobilePriceItem,
    adminUser?: { id: string; name: string }
  ): Promise<{
    primaryCount: number;
    publicSyncStatus: 'synced' | 'partial' | 'failed';
    publicSyncedCount: number;
    publicFailedIds: string[];
    publicSyncErrorCode?: string;
    publicSyncErrorMessage?: string;
  }> {
    const syncedAt = new Date().toISOString();
    const payload = cleanPayload({
      ...item,
      _syncedAt: syncedAt,
    });
    const publicPayload = cleanPayload({
      ...buildStaffPublicPriceProjection(item),
      _syncedAt: syncedAt,
    });

    let publicSyncStatus: 'synced' | 'partial' | 'failed' = 'synced';
    let publicSyncedCount = 1;
    let publicFailedIds: string[] = [];
    let publicSyncErrorCode: string | undefined;
    let publicSyncErrorMessage: string | undefined;

    try {
      // Atomic batch when both mobile_prices and mobile_prices_public rules are active
      const batch = writeBatch(db);
      batch.set(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES, item.id), payload, { merge: true });
      batch.set(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC, item.id), publicPayload, { merge: true });
      await batch.commit();
    } catch (batchErr: any) {
      // Primary Admin catalog write must succeed or throw directly
      await setDoc(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES, item.id), payload, { merge: true });
      try {
        await setDoc(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC, item.id), publicPayload, { merge: true });
      } catch (pubErr: any) {
        publicSyncStatus = 'failed';
        publicSyncedCount = 0;
        publicFailedIds = [item.id];
        publicSyncErrorCode = pubErr?.code || batchErr?.code || 'sync-failed';
        publicSyncErrorMessage =
          pubErr?.message || batchErr?.message || 'Staff projection sync failed.';
      }
    }

    this.invalidateCache('prices');

    if (adminUser) {
      const display = resolveCatalogDisplayFields(item);
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'price_item_saved',
        targetRecordId: item.id,
        targetRecordTitle: display.itemModel,
        details: `Set MOP: ${formatOptionalINR(display.mopOldPrice)}, NLC: ${formatOptionalINR(display.nlcOldPrice)} (Staff sync: ${publicSyncStatus})`,
      });
    }

    return {
      primaryCount: 1,
      publicSyncStatus,
      publicSyncedCount,
      publicFailedIds,
      publicSyncErrorCode,
      publicSyncErrorMessage,
    };
  }

  static async saveBulkMobilePrices(
    items: MobilePriceItem[],
    adminUser?: { id: string; name: string }
  ): Promise<{
    primaryCount: number;
    publicSyncStatus: 'synced' | 'partial' | 'failed';
    publicSyncedCount: number;
    publicFailedIds: string[];
    publicSyncErrorCode?: string;
    publicSyncErrorMessage?: string;
  }> {
    const syncedAt = new Date().toISOString();
    let primaryCount = 0;
    let publicSyncedCount = 0;
    const publicFailedIds: string[] = [];
    let publicSyncErrorCode: string | undefined;
    let publicSyncErrorMessage: string | undefined;

    const CHUNK_SIZE = 200; // 2 writes per item = 400 ops (< 500 Firestore batch limit)
    for (let i = 0; i < items.length; i += CHUNK_SIZE) {
      const chunk = items.slice(i, i + CHUNK_SIZE);
      try {
        const batch = writeBatch(db);
        for (const item of chunk) {
          const payload = cleanPayload({ ...item, _syncedAt: syncedAt });
          const publicPayload = cleanPayload({
            ...buildStaffPublicPriceProjection(item),
            _syncedAt: syncedAt,
          });
          batch.set(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES, item.id), payload, { merge: true });
          batch.set(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC, item.id), publicPayload, { merge: true });
        }
        await batch.commit();
        primaryCount += chunk.length;
        publicSyncedCount += chunk.length;
      } catch (batchErr: any) {
        // Primary Admin catalog chunk must succeed or throw directly
        const primaryBatch = writeBatch(db);
        for (const item of chunk) {
          primaryBatch.set(
            doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES, item.id),
            cleanPayload({ ...item, _syncedAt: syncedAt }),
            { merge: true }
          );
        }
        await primaryBatch.commit();
        primaryCount += chunk.length;

        try {
          const publicBatch = writeBatch(db);
          for (const item of chunk) {
            publicBatch.set(
              doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC, item.id),
              cleanPayload({ ...buildStaffPublicPriceProjection(item), _syncedAt: syncedAt }),
              { merge: true }
            );
          }
          await publicBatch.commit();
          publicSyncedCount += chunk.length;
        } catch (pubErr: any) {
          for (const item of chunk) {
            publicFailedIds.push(item.id);
          }
          publicSyncErrorCode = pubErr?.code || batchErr?.code || 'sync-failed';
          publicSyncErrorMessage =
            pubErr?.message || batchErr?.message || 'Staff projection bulk sync failed.';
        }
      }
    }

    this.invalidateCache('prices');

    const publicSyncStatus: 'synced' | 'partial' | 'failed' =
      publicFailedIds.length === 0
        ? 'synced'
        : publicSyncedCount > 0
        ? 'partial'
        : 'failed';

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'price_catalog_bulk_imported',
        targetRecordId: 'catalog_bulk',
        details: `Imported ${primaryCount} price list entries (Staff sync: ${publicSyncStatus}, ${publicSyncedCount}/${primaryCount})`,
      });
    }

    return {
      primaryCount,
      publicSyncStatus,
      publicSyncedCount,
      publicFailedIds,
      publicSyncErrorCode,
      publicSyncErrorMessage,
    };
  }

  static async deleteMobilePrice(
    itemId: string,
    adminUser?: { id: string; name: string }
  ): Promise<{
    primaryCount: number;
    publicSyncStatus: 'synced' | 'partial' | 'failed';
    publicSyncedCount: number;
    publicFailedIds: string[];
    publicSyncErrorCode?: string;
    publicSyncErrorMessage?: string;
  }> {
    let publicSyncStatus: 'synced' | 'partial' | 'failed' = 'synced';
    let publicSyncedCount = 1;
    let publicFailedIds: string[] = [];
    let publicSyncErrorCode: string | undefined;
    let publicSyncErrorMessage: string | undefined;

    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES, itemId));
      batch.delete(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC, itemId));
      await batch.commit();
    } catch (batchErr: any) {
      await deleteDoc(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES, itemId));
      try {
        await deleteDoc(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC, itemId));
      } catch (pubErr: any) {
        publicSyncStatus = 'failed';
        publicSyncedCount = 0;
        publicFailedIds = [itemId];
        publicSyncErrorCode = pubErr?.code || batchErr?.code || 'sync-failed';
        publicSyncErrorMessage =
          pubErr?.message || batchErr?.message || 'Staff projection delete sync failed.';
      }
    }

    this.invalidateCache('prices');

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'price_item_deleted',
        targetRecordId: itemId,
        details: `Deleted catalog price entry ID: ${itemId} (Staff sync: ${publicSyncStatus})`,
      });
    }

    return {
      primaryCount: 1,
      publicSyncStatus,
      publicSyncedCount,
      publicFailedIds,
      publicSyncErrorCode,
      publicSyncErrorMessage,
    };
  }

  /**
   * Idempotent retry/reconciliation for Staff-safe mobile_prices_public projection.
   * Uses deterministic document IDs so retries never create duplicate products.
   */
  static async reconcilePublicPriceCatalog(
    items: MobilePriceItem[],
    deletedIds: string[] = []
  ): Promise<{
    publicSyncedCount: number;
    publicFailedIds: string[];
    publicSyncErrorCode?: string;
    publicSyncErrorMessage?: string;
  }> {
    const syncedAt = new Date().toISOString();
    let publicSyncedCount = 0;
    const publicFailedIds: string[] = [];
    let publicSyncErrorCode: string | undefined;
    let publicSyncErrorMessage: string | undefined;

    for (const item of items) {
      try {
        const publicPayload = cleanPayload({
          ...buildStaffPublicPriceProjection(item),
          _syncedAt: syncedAt,
        });
        await setDoc(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC, item.id), publicPayload, {
          merge: true,
        });
        publicSyncedCount++;
      } catch (err: any) {
        publicFailedIds.push(item.id);
        publicSyncErrorCode = err?.code || 'sync-failed';
        publicSyncErrorMessage = err?.message || 'Staff projection sync failed.';
      }
    }

    for (const id of deletedIds) {
      try {
        await deleteDoc(doc(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC, id));
        publicSyncedCount++;
      } catch (err: any) {
        publicFailedIds.push(id);
        publicSyncErrorCode = err?.code || 'sync-failed';
        publicSyncErrorMessage = err?.message || 'Staff projection delete sync failed.';
      }
    }

    return {
      publicSyncedCount,
      publicFailedIds,
      publicSyncErrorCode,
      publicSyncErrorMessage,
    };
  }

  /**
   * Read-only dry-run audit comparing mobile_prices (Admin) against mobile_prices_public (Staff projection).
   * Enables reload-safe reconciliation without duplicating records.
   */
  static async getPublicPriceCatalogDiff(adminPrices?: MobilePriceItem[]): Promise<{
    accessible: boolean;
    errorCode?: string;
    primaryCount: number;
    publicCount: number;
    missingPublicItems: MobilePriceItem[];
    outdatedPublicItems: MobilePriceItem[];
    orphanedPublicIds: string[];
  }> {
    const primary = adminPrices ?? (await this.getMobilePrices(true));
    try {
      const baseQ = query(collection(db, FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC), orderBy(documentId()));
      const publicDocs = await this.fetchAllPaginated<Record<string, any>>(baseQ, 500, (id, data) => ({ ...data, id }));
      const publicMap = new Map<string, Record<string, any>>(publicDocs.map(d => [d.id, d]));
      const primaryIds = new Set(primary.map(p => p.id));

      const missingPublicItems: MobilePriceItem[] = [];
      const outdatedPublicItems: MobilePriceItem[] = [];

      for (const item of primary) {
        const pub = publicMap.get(item.id);
        if (!pub) {
          missingPublicItems.push(item);
          continue;
        }
        const expected = buildStaffPublicPriceProjection(item);
        const pubMop = pub.mopOldPrice !== undefined ? pub.mopOldPrice : (pub.sellingPrice ?? null);
        const hasConfidentialLeak = 'nlcOldPrice' in pub || 'purchasePrice' in pub || 'priceHistory' in pub;
        if (
          hasConfidentialLeak ||
          pub.itemModel !== expected.itemModel ||
          pubMop !== expected.mopOldPrice ||
          (pub.inStock ?? true) !== (expected.inStock ?? true)
        ) {
          outdatedPublicItems.push(item);
        }
      }

      const orphanedPublicIds = publicDocs.filter(d => !primaryIds.has(d.id)).map(d => d.id);

      return {
        accessible: true,
        primaryCount: primary.length,
        publicCount: publicDocs.length,
        missingPublicItems,
        outdatedPublicItems,
        orphanedPublicIds,
      };
    } catch (err: any) {
      return {
        accessible: false,
        errorCode: err?.code || 'unknown',
        primaryCount: primary.length,
        publicCount: 0,
        missingPublicItems: [],
        outdatedPublicItems: [],
        orphanedPublicIds: [],
      };
    }
  }

  // --- Second Hand Purchases ---
  private static mapPurchaseListDoc(id: string, data: Record<string, any>): SecondHandPurchase {
    const customerName = data.customerName || data.sellerName || data.customer || '';
    const phone = data.phone || data.sellerPhone || data.contact || '';
    const deviceInspectionPhotos = extractDeviceInspectionPhotos(data);
    const billImageUri: string = data.billImageUri || '';

    return {
      ...data,
      id,
      customerName: customerName || (data.hasSensitiveKyc ? 'Verified Seller (KYC)' : 'Name unavailable'),
      phone: phone || '—',
      deviceInspectionPhotos,
      devicePhotos: deviceInspectionPhotos,
      billImageUri,
    } as SecondHandPurchase;
  }

  private static async getSecondHandFinancialsMap(forceRefresh = false): Promise<{
    purchases: Map<string, number>;
    sales: Map<string, { purchaseAmount: number; profitAmount: number; marginPercent: number }>;
    invalidPurchases: Set<string>;
    invalidSales: Set<string>;
  }> {
    return this.cachedFetch('financial_sensitive', 30000, forceRefresh, async () => {
      const purchases = new Map<string, number>();
      const sales = new Map<string, { purchaseAmount: number; profitAmount: number; marginPercent: number }>();
      const invalidPurchases = new Set<string>();
      const invalidSales = new Set<string>();

      const purchaseBuckets = new Map<string, { canonical?: Record<string, any>; others: Record<string, any>[] }>();
      const saleBuckets = new Map<string, { canonical?: Record<string, any>; others: Record<string, any>[] }>();

      try {
        if (typeof collectionGroup !== 'function') {
          return { purchases, sales, invalidPurchases, invalidSales };
        }
        const snap = await getDocs(collectionGroup(db, 'financial_sensitive'));
        snap.forEach((docSnap) => {
          const data = docSnap.data() || {};
          const docId = docSnap.id;
          const parentDocId = docSnap.ref?.parent?.parent?.id;
          const parentColId = docSnap.ref?.parent?.parent?.parent?.id;
          const purchaseId = typeof data.purchaseId === 'string' && data.purchaseId
            ? data.purchaseId
            : parentColId === FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES
            ? parentDocId
            : undefined;
          const saleId = typeof data.saleId === 'string' && data.saleId
            ? data.saleId
            : parentColId === FIRESTORE_COLLECTIONS.SECOND_HAND_SALES
            ? parentDocId
            : undefined;

          if (purchaseId) {
            const bucket = purchaseBuckets.get(purchaseId) || { others: [] };
            if (docId === 'record') bucket.canonical = data;
            else bucket.others.push(data);
            purchaseBuckets.set(purchaseId, bucket);
          }
          if (saleId) {
            const bucket = saleBuckets.get(saleId) || { others: [] };
            if (docId === 'record') bucket.canonical = data;
            else bucket.others.push(data);
            saleBuckets.set(saleId, bucket);
          }
        });

        for (const [purchaseId, bucket] of purchaseBuckets.entries()) {
          if (bucket.canonical) {
            const amt = bucket.canonical.purchaseAmount;
            if (typeof amt === 'number' && Number.isFinite(amt) && amt >= 0) {
              purchases.set(purchaseId, amt);
            } else {
              invalidPurchases.add(purchaseId);
            }
          } else if (bucket.others.length === 1) {
            const amt = bucket.others[0].purchaseAmount;
            if (typeof amt === 'number' && Number.isFinite(amt) && amt >= 0) {
              purchases.set(purchaseId, amt);
            } else {
              invalidPurchases.add(purchaseId);
            }
          } else if (bucket.others.length > 1) {
            invalidPurchases.add(purchaseId);
          }
        }

        for (const [saleId, bucket] of saleBuckets.entries()) {
          const chosen = bucket.canonical
            ? bucket.canonical
            : bucket.others.length === 1
            ? bucket.others[0]
            : null;
          if (!chosen) {
            if (bucket.others.length > 1) invalidSales.add(saleId);
            continue;
          }
          const pa = chosen.purchaseAmount;
          const pr = chosen.profitAmount;
          const mp = chosen.marginPercent;
          if (
            typeof pa === 'number' &&
            Number.isFinite(pa) &&
            pa >= 0 &&
            typeof pr === 'number' &&
            Number.isFinite(pr)
          ) {
            sales.set(saleId, {
              purchaseAmount: pa,
              profitAmount: pr,
              marginPercent: typeof mp === 'number' && Number.isFinite(mp) ? mp : 0,
            });
          } else {
            invalidSales.add(saleId);
          }
        }
      } catch (e) {
        console.warn('[AdminApi] collectionGroup financial_sensitive fetch fallback:', e);
      }
      return { purchases, sales, invalidPurchases, invalidSales };
    });
  }

  private static hydratePurchaseFinancials(
    purchases: SecondHandPurchase[],
    finMap: Map<string, number>
  ): SecondHandPurchase[] {
    return purchases.map((p) => {
      if (typeof p.purchaseAmount === 'number' && Number.isFinite(p.purchaseAmount)) {
        return p;
      }
      const hydratedAmount = finMap.get(p.id);
      return typeof hydratedAmount === 'number' ? { ...p, purchaseAmount: hydratedAmount } : p;
    });
  }

  private static hydrateSaleFinancials(
    sales: SecondHandSale[],
    finMap: {
      purchases: Map<string, number>;
      sales: Map<string, { purchaseAmount: number; profitAmount: number; marginPercent: number }>;
      invalidPurchases?: Set<string>;
      invalidSales?: Set<string>;
    }
  ): SecondHandSale[] {
    return sales.map((s) => {
      const hasLinkedPurchase = Boolean(s.purchaseRecordId && String(s.purchaseRecordId).trim());

      if (hasLinkedPurchase) {
        const purchaseId = String(s.purchaseRecordId).trim();
        const isInvalidPurchase = finMap.invalidPurchases?.has(purchaseId);
        const canonicalCost = finMap.purchases.get(purchaseId);

        if (!isInvalidPurchase && typeof canonicalCost === 'number' && Number.isFinite(canonicalCost) && canonicalCost >= 0) {
          const sellingAmount = Number(s.sellingAmount || 0);
          const profitAmount = sellingAmount - canonicalCost;
          const marginPercent =
            canonicalCost > 0 ? Math.round((profitAmount / canonicalCost) * 1000) / 10 : 0;
          return {
            ...s,
            purchaseAmount: canonicalCost,
            profitAmount,
            marginPercent,
          };
        }

        // Linked sale with missing, malformed, duplicated, or ambiguous canonical purchase cost:
        // NEVER fall back to Staff-submitted sale financial values.
        return {
          ...s,
          purchaseAmount: undefined as unknown as number,
          profitAmount: undefined as unknown as number,
          marginPercent: undefined as unknown as number,
        };
      }

      // Standalone sale (no purchaseRecordId): preserve valid legacy parent fields or hydrate from sale/financial_sensitive
      if (
        typeof s.purchaseAmount === 'number' &&
        Number.isFinite(s.purchaseAmount) &&
        typeof s.profitAmount === 'number' &&
        Number.isFinite(s.profitAmount)
      ) {
        return s;
      }
      if (finMap.invalidSales?.has(s.id)) {
        return {
          ...s,
          purchaseAmount: undefined as unknown as number,
          profitAmount: undefined as unknown as number,
          marginPercent: undefined as unknown as number,
        };
      }
      const hydrated = finMap.sales.get(s.id);
      if (!hydrated) return s;
      return {
        ...s,
        purchaseAmount: hydrated.purchaseAmount,
        profitAmount: hydrated.profitAmount,
        marginPercent: hydrated.marginPercent,
      };
    });
  }

  static async getSecondHandPurchases(forceRefresh = false, pageSize = 300): Promise<SecondHandPurchase[]> {
    return this.cachedFetch('purchases', 30000, forceRefresh, async () => {
      const baseQ = query(collection(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES), orderBy('purchaseDate', 'desc'));
      const [purchases, finMap] = await Promise.all([
        this.fetchAllPaginated(baseQ, pageSize, (id, data) => this.mapPurchaseListDoc(id, data)),
        this.getSecondHandFinancialsMap(forceRefresh),
      ]);
      return this.hydratePurchaseFinancials(purchases, finMap.purchases);
    });
  }

  static async getSecondHandPurchaseFinancials(purchaseId: string, forceRefresh = false): Promise<{ purchaseAmount: number } | null> {
    try {
      return await this.cachedFetch(`purchase_fin_${purchaseId}`, 60000, forceRefresh, async () => {
        const snap = await getDoc(doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, purchaseId, 'financial_sensitive', 'record'));
        if (snap.exists()) {
          const data = snap.data();
          return { purchaseAmount: Number(data.purchaseAmount || 0) };
        }
        return null;
      });
    } catch (e) {
      console.warn('[AdminApi] Failed to fetch purchase financial_sensitive:', e);
      return null;
    }
  }

  static async getSecondHandPurchaseKyc(purchaseId: string, forceRefresh = false): Promise<SecondHandKycRecord | null> {
    try {
      return await this.cachedFetch(`purchase_kyc_${purchaseId}`, 60000, forceRefresh, async () => {
        const snap = await getDoc(doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, purchaseId, 'kyc_sensitive', 'record'));
        if (snap.exists()) {
          return snap.data() as SecondHandKycRecord;
        }
        return null;
      });
    } catch (e) {
      console.warn('[AdminApi] Failed to fetch KYC record:', e);
      return null;
    }
  }

  static async updatePurchaseInspectionPhotos(purchaseId: string, photos: string[]): Promise<void> {
    const docRef = doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, purchaseId);
    await setDoc(docRef, {
      devicePhotos: photos,
      deviceInspectionPhotos: photos,
      _syncedAt: new Date().toISOString(),
    }, { merge: true });
    this.invalidateCache('purchases');
  }

  static async updateLeadInquiryPhotos(leadId: string, photos: string[]): Promise<void> {
    const docRef = doc(db, FIRESTORE_COLLECTIONS.LEADS, leadId);
    await setDoc(docRef, {
      inquiryPhotos: photos,
      repairPhotos: photos,
      updatedAt: new Date().toISOString(),
      _syncedAt: new Date().toISOString(),
    }, { merge: true });
    this.invalidateCache('leads');
  }

  static async updateUserAvatar(userId: string, avatarUrl: string): Promise<void> {
    const docRef = doc(db, FIRESTORE_COLLECTIONS.USERS, userId);
    await setDoc(docRef, {
      avatarUrl,
      _syncedAt: new Date().toISOString(),
    }, { merge: true });
    this.invalidateCache('users');
  }

  static async saveSecondHandPurchase(purchase: SecondHandPurchase, adminUser?: { id: string; name: string }): Promise<void> {
    const {
      customerName,
      phone,
      alternatePhone,
      aadhaarNumber,
      rawAadhaarNumber,
      address,
      customerPhotoUri,
      aadhaarFrontUri,
      aadhaarBackUri,
      aadhaarFrontPublicId,
      aadhaarBackPublicId,
      billImageUri,
      digitalSignatureUri,
      purchaseAmount,
      ...inventoryData
    } = purchase;

    const parentPayload = cleanPayload({
      ...inventoryData,
      hasSensitiveKyc: true,
      _syncedAt: new Date().toISOString(),
    });

    const batch = writeBatch(db);
    const parentRef = doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, purchase.id);
    batch.set(parentRef, parentPayload, { merge: true });

    if (typeof purchaseAmount === 'number' && Number.isFinite(purchaseAmount)) {
      const finDocRef = doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, purchase.id, 'financial_sensitive', 'record');
      batch.set(finDocRef, cleanPayload({
        id: 'record',
        purchaseId: purchase.id,
        purchaseAmount,
        recordedByStaffId: purchase.purchasedByStaffId || adminUser?.id || 'admin',
        recordedByStaffName: purchase.purchasedByStaffName || adminUser?.name || 'Admin',
        createdAt: new Date().toISOString(),
        _syncedAt: new Date().toISOString(),
      }), { merge: true });
    }

    // Store sensitive KYC in isolated Admin-only subcollection
    if (customerName || aadhaarNumber || customerPhotoUri) {
      const kycDocRef = doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, purchase.id, 'kyc_sensitive', 'record');
      const kycPayload: SecondHandKycRecord = cleanPayload({
        id: 'record',
        purchaseId: purchase.id,
        customerName: customerName || 'Verified Customer',
        phone: phone || '',
        alternatePhone: alternatePhone || '',
        aadhaarNumber: rawAadhaarNumber || aadhaarNumber || '',
        rawAadhaarNumber: rawAadhaarNumber || aadhaarNumber || '',
        address: address || '',
        customerPhotoUri: customerPhotoUri || '',
        aadhaarFrontUri: aadhaarFrontUri || '',
        aadhaarBackUri: aadhaarBackUri || '',
        aadhaarFrontPublicId: aadhaarFrontPublicId || '',
        aadhaarBackPublicId: aadhaarBackPublicId || '',
        billImageUri: billImageUri || '',
        digitalSignatureUri: digitalSignatureUri || '',
        createdAt: new Date().toISOString(),
        _syncedAt: new Date().toISOString(),
        recordedByStaffId: purchase.purchasedByStaffId || adminUser?.id || 'admin',
        recordedByStaffName: purchase.purchasedByStaffName || adminUser?.name || 'Admin',
      });
      batch.set(kycDocRef, kycPayload, { merge: true });
    }

    await batch.commit();

    this.invalidateCache('purchases');
    this.invalidateCache('financial_sensitive');
    this.invalidateCache(`purchase_kyc_${purchase.id}`);

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'second_hand_purchase_saved',
        targetRecordId: purchase.id,
        targetRecordTitle: `${purchase.brand} ${purchase.model} (IMEI: ${purchase.imei})`,
        details: `Customer: ${customerName || 'Verified'}, Purchase Amount: ₹${purchase.purchaseAmount}`,
      });
    }
  }

  // --- Second Hand Sales ---
  static async getSecondHandSales(forceRefresh = false, pageSize = 300): Promise<SecondHandSale[]> {
    return this.cachedFetch('sales', 30000, forceRefresh, async () => {
      const baseQ = query(collection(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES), orderBy('saleDate', 'desc'));
      const [sales, finMap] = await Promise.all([
        this.fetchAllPaginated(baseQ, pageSize, (id, data) => ({ ...data, id } as SecondHandSale)),
        this.getSecondHandFinancialsMap(forceRefresh),
      ]);
      return this.hydrateSaleFinancials(sales, finMap);
    });
  }

  static async getSecondHandSaleFinancials(
    saleId: string,
    forceRefresh = false
  ): Promise<{ purchaseAmount: number; profitAmount: number; marginPercent: number } | null> {
    try {
      return await this.cachedFetch(`sale_fin_${saleId}`, 60000, forceRefresh, async () => {
        const snap = await getDoc(doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES, saleId, 'financial_sensitive', 'record'));
        if (snap.exists()) {
          const data = snap.data();
          return {
            purchaseAmount: Number(data.purchaseAmount || 0),
            profitAmount: Number(data.profitAmount || 0),
            marginPercent: Number(data.marginPercent || 0),
          };
        }
        return null;
      });
    } catch (e) {
      console.warn('[AdminApi] Failed to fetch sale financial_sensitive:', e);
      return null;
    }
  }

  static async getSecondHandSaleKyc(saleId: string, forceRefresh = false): Promise<SecondHandSaleKycRecord | null> {
    try {
      return await this.cachedFetch(`sale_kyc_${saleId}`, 60000, forceRefresh, async () => {
        const snap = await getDoc(doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES, saleId, 'kyc_sensitive', 'record'));
        if (snap.exists()) {
          return snap.data() as SecondHandSaleKycRecord;
        }
        return null;
      });
    } catch (e) {
      console.warn('[AdminApi] Failed to fetch Sale KYC record:', e);
      return null;
    }
  }

  /**
   * Real-time listener for second-hand purchases.
   * Returns an unsubscribe function to detach the listener.
   */
  static subscribeToSecondHandPurchases(
    onUpdate: (purchases: SecondHandPurchase[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const q = query(collection(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES), orderBy('purchaseDate', 'desc'));
    return onSnapshot(q, (snap) => {
      try {
        const rawPurchases = snap.docs.map(d => this.mapPurchaseListDoc(d.id, d.data()));
        const cachedFin = this.getStaleCache<{ purchases: Map<string, number> }>('financial_sensitive');
        const purchases = cachedFin
          ? this.hydratePurchaseFinancials(rawPurchases, cachedFin.purchases)
          : rawPurchases;
        this.setCache('purchases', purchases, 30000);
        onUpdate(purchases);

        const needsHydration = purchases.some((p) => typeof p.purchaseAmount !== 'number' || !Number.isFinite(p.purchaseAmount));
        if (needsHydration && !cachedFin) {
          this.getSecondHandFinancialsMap(true)
            .then((finMap) => {
              if (finMap.purchases.size === 0) return;
              const hydrated = this.hydratePurchaseFinancials(rawPurchases, finMap.purchases);
              this.setCache('purchases', hydrated, 30000);
              onUpdate(hydrated);
            })
            .catch(() => {});
        }
      } catch (err) {
        console.warn('[AdminApi] Error processing purchase snapshot:', err);
        onError?.(err);
      }
    }, (err) => {
      console.warn('[AdminApi] Purchase snapshot listener error:', err);
      onError?.(err);
    });
  }

  /**
   * Real-time listener for second-hand sales.
   * Returns an unsubscribe function to detach the listener.
   */
  static subscribeToSecondHandSales(
    onUpdate: (sales: SecondHandSale[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const q = query(collection(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES), orderBy('saleDate', 'desc'));
    return onSnapshot(q, (snap) => {
      try {
        const rawSales = snap.docs.map(d => ({ ...d.data(), id: d.id } as SecondHandSale));
        const cachedFin = this.getStaleCache<{
          purchases: Map<string, number>;
          sales: Map<string, { purchaseAmount: number; profitAmount: number; marginPercent: number }>;
          invalidPurchases?: Set<string>;
          invalidSales?: Set<string>;
        }>('financial_sensitive');
        const sales = cachedFin
          ? this.hydrateSaleFinancials(rawSales, cachedFin)
          : rawSales;
        this.setCache('sales', sales, 30000);
        onUpdate(sales);

        const needsHydration = sales.some(
          (s) =>
            Boolean(s.purchaseRecordId) ||
            typeof s.purchaseAmount !== 'number' ||
            !Number.isFinite(s.purchaseAmount) ||
            typeof s.profitAmount !== 'number' ||
            !Number.isFinite(s.profitAmount)
        );
        if (needsHydration && !cachedFin) {
          this.getSecondHandFinancialsMap(true)
            .then((finMap) => {
              const hydrated = this.hydrateSaleFinancials(rawSales, finMap);
              this.setCache('sales', hydrated, 30000);
              onUpdate(hydrated);
            })
            .catch(() => {});
        }
      } catch (err) {
        console.warn('[AdminApi] Error processing sale snapshot:', err);
        onError?.(err);
      }
    }, (err) => {
      console.warn('[AdminApi] Sale snapshot listener error:', err);
      onError?.(err);
    });
  }

  static async saveSecondHandSale(sale: SecondHandSale, adminUser?: { id: string; name: string }): Promise<void> {
    const {
      aadhaarNumber,
      rawAadhaarNumber,
      aadhaarPhotoUri,
      aadhaarPhotoPublicId,
      buyerPhotoUri,
      alternatePhone,
      purchaseAmount,
      profitAmount,
      marginPercent,
      ...saleInventory
    } = sale;

    const parentPayload = cleanPayload({
      ...saleInventory,
      hasSensitiveKyc: !!aadhaarNumber,
      _syncedAt: new Date().toISOString(),
    });

    const batch = writeBatch(db);
    const saleRef = doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES, sale.id);
    batch.set(saleRef, parentPayload, { merge: true });

    if (sale.purchaseRecordId) {
      const purchaseRef = doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, sale.purchaseRecordId);
      batch.update(purchaseRef, {
        status: 'sold',
        soldSaleId: sale.id,
        _syncedAt: new Date().toISOString(),
      });
    }

    if (typeof purchaseAmount === 'number' || typeof profitAmount === 'number') {
      const finDocRef = doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES, sale.id, 'financial_sensitive', 'record');
      batch.set(finDocRef, cleanPayload({
        id: 'record',
        saleId: sale.id,
        purchaseAmount: Number(purchaseAmount || 0),
        profitAmount: Number(profitAmount || 0),
        marginPercent: Number(marginPercent || 0),
        recordedByStaffId: sale.soldByStaffId || adminUser?.id || 'admin',
        recordedByStaffName: sale.soldByStaffName || adminUser?.name || 'Admin',
        createdAt: new Date().toISOString(),
        _syncedAt: new Date().toISOString(),
      }), { merge: true });
    }

    if (aadhaarNumber || buyerPhotoUri || aadhaarPhotoUri) {
      const kycDocRef = doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES, sale.id, 'kyc_sensitive', 'record');
      const kycPayload: SecondHandSaleKycRecord = cleanPayload({
        id: 'record',
        saleId: sale.id,
        buyerName: sale.buyerName,
        phone: sale.phone,
        alternatePhone: alternatePhone || '',
        address: sale.address,
        aadhaarNumber: rawAadhaarNumber || aadhaarNumber || '',
        rawAadhaarNumber: rawAadhaarNumber || aadhaarNumber || '',
        aadhaarPhotoUri: aadhaarPhotoUri || '',
        aadhaarPhotoPublicId: aadhaarPhotoPublicId || '',
        buyerPhotoUri: buyerPhotoUri || '',
        digitalSignatureUri: sale.digitalSignatureUri || '',
        createdAt: new Date().toISOString(),
        recordedAt: new Date().toISOString(),
        _syncedAt: new Date().toISOString(),
        recordedByStaffId: sale.soldByStaffId || adminUser?.id || 'admin',
        recordedByStaffName: sale.soldByStaffName || adminUser?.name || 'Admin',
      });
      batch.set(kycDocRef, kycPayload, { merge: true });
    }

    await batch.commit();

    if (sale.purchaseRecordId) {
      await this.resolveAdminActivityNotifications(
        [`act_secondhand_purchase_created_${sale.purchaseRecordId}`],
        adminUser?.id
      );
    }

    this.invalidateCache('sales');
    this.invalidateCache('purchases');
    this.invalidateCache('financial_sensitive');
    this.invalidateCache(`sale_kyc_${sale.id}`);
    this.invalidateCache(`sale_kyc_${sale.id}`);
    this.invalidateCache('purchases');

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'second_hand_sale_saved',
        targetRecordId: sale.id,
        targetRecordTitle: `Invoice #${sale.invoiceNumber} - ${sale.brand} ${sale.model}`,
        details: `Buyer: ${sale.buyerName}, Amount: ₹${sale.sellingAmount}, Margin: ₹${sale.profitAmount}`,
      });
    }
  }

  // --- Sales Targets ---
  static async getSalesTargets(monthKey?: string, forceRefresh = false): Promise<SalesTarget[]> {
    const cacheKey = `targets_${monthKey || 'all'}`;
    return this.cachedFetch(cacheKey, 30000, forceRefresh, async () => {
      let q = query(collection(db, FIRESTORE_COLLECTIONS.SALES_TARGETS));
      if (monthKey) {
        q = query(collection(db, FIRESTORE_COLLECTIONS.SALES_TARGETS), where('month', '==', monthKey));
      }
      const snap = await getDocs(q);
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as SalesTarget));
    });
  }

  /**
   * Real-time listener for sales targets.
   */
  static subscribeToSalesTargets(
    monthKey: string | undefined,
    onUpdate: (targets: SalesTarget[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const colRef = collection(db, FIRESTORE_COLLECTIONS.SALES_TARGETS);
    const q = monthKey ? query(colRef, where('month', '==', monthKey)) : colRef;
    return onSnapshot(q, (snap) => {
      const targets = snap.docs.map(d => ({ ...d.data(), id: d.id } as SalesTarget));
      this.setCache(`targets_${monthKey || 'all'}`, targets, 30000);
      onUpdate(targets);
    }, (err) => {
      console.warn('[AdminApi] Sales targets snapshot error:', err);
      onError?.(err);
    });
  }

  static async saveSalesTarget(target: SalesTarget, adminUser?: { id: string; name: string }): Promise<void> {
    const nowIso = new Date().toISOString();
    const ruleType = target.incentiveRuleType || (target.incentivePercent > 0 ? 'percentage_of_sales' : 'unconfigured');
    const salesPerf = computeMonthlySalesPerformance({
      sales: [{ id: '__agg__', sellingAmount: target.achievedAmount, soldByStaffId: target.staffId, saleDate: `${target.month}-01` }],
      target,
      staffId: target.staffId,
      monthKey: target.month,
    });
    const evalIncentive =
      target.incentiveThresholdPercent !== undefined
        ? evaluateTargetIncentive({ target: { ...target, incentiveRuleType: ruleType }, salesPerformance: salesPerf })
        : calculateSalesIncentive(target.achievedAmount, target.incentivePercent, ruleType);
    const payload = cleanPayload({
      ...target,
      incentiveRuleType: ruleType,
      calculatedIncentive: evalIncentive.amount,
      updatedAt: nowIso,
      _syncedAt: nowIso,
    });
    const targetRef = doc(db, FIRESTORE_COLLECTIONS.SALES_TARGETS, target.id);
    const prevSnap = await getDoc(targetRef).catch(() => null);
    const prevData = prevSnap && prevSnap.exists() ? prevSnap.data() : null;

    try {
      await setDoc(targetRef, payload, { merge: true });
    } catch (err: any) {
      // Backward compatibility if deployed Firestore rules do not yet whitelist incentiveThresholdPercent
      if (
        (err?.code === 'permission-denied' || /permission/i.test(String(err?.message || ''))) &&
        'incentiveThresholdPercent' in payload
      ) {
        const { incentiveThresholdPercent: _omit, ...legacyPayload } = payload;
        await setDoc(targetRef, legacyPayload, { merge: true });
      } else {
        throw err;
      }
    }
    this.invalidateCache('targets');

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'sales_target_assigned',
        targetRecordId: target.id,
        targetRecordTitle: `${target.staffName} (${target.month})`,
        details: `Assigned Target: ₹${target.targetAmount}, Incentive: ${target.incentivePercent}% (${evalIncentive.breakdown}) | Status: ${target.incentiveStatus || 'pending'}`,
        beforeValue: prevData ? { targetAmount: prevData.targetAmount, incentivePercent: prevData.incentivePercent, calculatedIncentive: prevData.calculatedIncentive, incentiveStatus: prevData.incentiveStatus } : undefined,
        afterValue: { targetAmount: payload.targetAmount, incentivePercent: payload.incentivePercent, calculatedIncentive: payload.calculatedIncentive, incentiveStatus: payload.incentiveStatus || 'pending' },
      });
    }
  }

  // --- Salary Slips ---
  static async getSalarySlips(monthKey?: string, forceRefresh = false): Promise<SalarySlip[]> {
    const cacheKey = `slips_${monthKey || 'all'}`;
    return this.cachedFetch(cacheKey, 30000, forceRefresh, async () => {
      let q = query(collection(db, FIRESTORE_COLLECTIONS.SALARY_SLIPS));
      if (monthKey) {
        q = query(collection(db, FIRESTORE_COLLECTIONS.SALARY_SLIPS), where('monthKey', '==', monthKey));
      }
      const snap = await getDocs(q);
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as SalarySlip));
    });
  }

  /**
   * Real-time listener for salary slips.
   */
  static subscribeToSalarySlips(
    monthKey: string | undefined,
    onUpdate: (slips: SalarySlip[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const colRef = collection(db, FIRESTORE_COLLECTIONS.SALARY_SLIPS);
    const q = monthKey ? query(colRef, where('monthKey', '==', monthKey)) : colRef;
    return onSnapshot(q, (snap) => {
      const slips = snap.docs.map(d => ({ ...d.data(), id: d.id } as SalarySlip));
      this.setCache(`slips_${monthKey || 'all'}`, slips, 30000);
      onUpdate(slips);
    }, (err) => {
      console.warn('[AdminApi] Salary slips snapshot error:', err);
      onError?.(err);
    });
  }

  static async saveSalarySlip(slip: SalarySlip, adminUser?: { id: string; name: string }): Promise<void> {
    const nowIso = new Date().toISOString();
    const slipRef = doc(db, FIRESTORE_COLLECTIONS.SALARY_SLIPS, slip.id);

    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(slipRef);
      if (existingSnap.exists()) {
        const existing = existingSnap.data() as SalarySlip;
        if (existing.isPaid || existing.status === 'paid' || existing.status === 'approved') {
          throw new Error('This salary slip is already approved or paid and is locked. Use Reverse / Unlock with a reason before editing.');
        }
      }

      const payload = cleanPayload({
        ...slip,
        status: slip.status || (slip.isPaid ? 'paid' : 'draft'),
        _syncedAt: nowIso,
      });
      tx.set(slipRef, payload, { merge: true });
    });

    this.invalidateCache('slips');

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'salary_slip_generated',
        targetRecordId: slip.id,
        targetRecordTitle: `${slip.staffName} (${slip.monthKey})`,
        details: `Net Salary: ₹${slip.netSalary}, Basic: ₹${slip.basicSalary}, Incentive: ₹${slip.salesIncentive}, Deductions: ₹${slip.deductions}`,
      });
    }
  }

  static async approveSalarySlip(slipId: string, adminUser: { id: string; name: string }): Promise<void> {
    const nowIso = new Date().toISOString();
    const slipRef = doc(db, FIRESTORE_COLLECTIONS.SALARY_SLIPS, slipId);
    let slipData: SalarySlip | null = null;

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(slipRef);
      if (!snap.exists()) {
        throw new Error('Salary slip not found.');
      }
      const existing = snap.data() as SalarySlip;
      if (existing.isPaid || existing.status === 'paid') {
        throw new Error('Salary slip is already marked as paid.');
      }
      if (existing.status === 'approved') {
        throw new Error('Salary slip is already approved.');
      }
      slipData = existing;
      tx.update(slipRef, {
        status: 'approved',
        approvedAt: nowIso,
        approvedBy: adminUser.id,
        approvedByName: adminUser.name,
        _syncedAt: nowIso,
      });
    });

    this.invalidateCache('slips');
    if (slipData) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'salary_slip_approved',
        targetRecordId: slipId,
        targetRecordTitle: `${(slipData as SalarySlip).staffName} (${(slipData as SalarySlip).monthKey})`,
        details: `Approved payroll slip for Net ₹${(slipData as SalarySlip).netSalary}`,
      });
    }
  }

  static async confirmSalaryPayment(
    slipId: string,
    payment: { paidDate: string; paymentMethod: 'Bank Transfer' | 'UPI' | 'Cash'; transactionRef?: string; paymentNotes?: string },
    adminUser: { id: string; name: string }
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const slipRef = doc(db, FIRESTORE_COLLECTIONS.SALARY_SLIPS, slipId);
    let slipData: SalarySlip | null = null;

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(slipRef);
      if (!snap.exists()) {
        throw new Error('Salary slip not found.');
      }
      const existing = snap.data() as SalarySlip;
      if (existing.isPaid || existing.status === 'paid') {
        throw new Error('Salary slip is already marked as paid.');
      }
      slipData = existing;
      tx.update(slipRef, cleanPayload({
        status: 'paid',
        isPaid: true,
        paidDate: payment.paidDate,
        paymentDate: payment.paidDate,
        paymentMethod: payment.paymentMethod,
        transactionRef: payment.transactionRef?.trim() || undefined,
        paymentReference: payment.transactionRef?.trim() || undefined,
        paymentNotes: payment.paymentNotes?.trim() || undefined,
        paidByAdminId: adminUser.id,
        paidByAdminName: adminUser.name,
        _syncedAt: nowIso,
      }));
    });

    this.invalidateCache('slips');
    if (slipData) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'salary_payment_confirmed',
        targetRecordId: slipId,
        targetRecordTitle: `${(slipData as SalarySlip).staffName} (${(slipData as SalarySlip).monthKey})`,
        details: `Disbursed ₹${(slipData as SalarySlip).netSalary} via ${payment.paymentMethod} on ${payment.paidDate}${payment.transactionRef ? ` (Ref: ${payment.transactionRef})` : ''}`,
      });
    }
  }

  static async reverseSalarySlip(slipId: string, reason: string, adminUser: { id: string; name: string }): Promise<void> {
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      throw new Error('A reversal reason (minimum 5 characters) is required.');
    }
    const nowIso = new Date().toISOString();
    const slipRef = doc(db, FIRESTORE_COLLECTIONS.SALARY_SLIPS, slipId);
    let prevSlip: SalarySlip | null = null;

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(slipRef);
      if (!snap.exists()) {
        throw new Error('Salary slip not found.');
      }
      const existing = snap.data() as SalarySlip;
      if (!existing.isPaid && (!existing.status || existing.status === 'draft')) {
        throw new Error('Salary slip is already in draft state and cannot be reversed again.');
      }
      prevSlip = existing;
      tx.update(slipRef, {
        status: 'draft',
        isPaid: false,
        paidDate: deleteField(),
        paymentDate: deleteField(),
        paymentMethod: deleteField(),
        transactionRef: deleteField(),
        paymentReference: deleteField(),
        paymentNotes: deleteField(),
        paidByAdminId: deleteField(),
        paidByAdminName: deleteField(),
        reversalReason: cleanReason,
        reversedAt: nowIso,
        reversedBy: adminUser.name,
        _syncedAt: nowIso,
      });
    });

    this.invalidateCache('slips');
    if (prevSlip) {
      const prev = prevSlip as SalarySlip;
      const prevPaidDate = prev.paidDate || prev.paymentDate;
      const prevRef = prev.transactionRef || prev.paymentReference;
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'salary_slip_reversed',
        targetRecordId: slipId,
        targetRecordTitle: `${prev.staffName} (${prev.monthKey})`,
        details: `Reversed/unlocked payroll slip to draft. Reason: ${cleanReason}${prev.isPaid ? ` | Previous payment: ₹${prev.netSalary} via ${prev.paymentMethod || 'N/A'} on ${prevPaidDate || 'N/A'}${prevRef ? ` (Ref: ${prevRef})` : ''}` : ''}`,
        beforeValue: cleanPayload({
          status: prev.status || (prev.isPaid ? 'paid' : 'draft'),
          isPaid: prev.isPaid,
          netSalary: prev.netSalary,
          approvedAt: prev.approvedAt,
          approvedBy: prev.approvedBy,
          paidDate: prev.paidDate,
          paymentDate: prev.paymentDate,
          paymentMethod: prev.paymentMethod,
          transactionRef: prev.transactionRef,
          paymentReference: prev.paymentReference,
          paymentNotes: prev.paymentNotes,
          paidByAdminId: prev.paidByAdminId,
          paidByAdminName: prev.paidByAdminName,
        }),
        afterValue: { status: 'draft', isPaid: false, reversalReason: cleanReason, reversedAt: nowIso, reversedBy: adminUser.name },
      });
    }
  }

  // --- Notifications & Announcements ---
  private static getLocalTodayDateString(): string {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  static async getNotifications(forceRefresh = false): Promise<AppNotification[]> {
    return this.cachedFetch('notifications', 20000, forceRefresh, async () => {
      const q = query(collection(db, FIRESTORE_COLLECTIONS.NOTIFICATIONS), orderBy('timestamp', 'desc'), limit(100));
      const snap = await getDocs(q);
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as AppNotification));
    });
  }

  /**
   * Real-time listener for notifications.
   */
  static subscribeToNotifications(
    onUpdate: (notifications: AppNotification[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const q = query(collection(db, FIRESTORE_COLLECTIONS.NOTIFICATIONS), orderBy('timestamp', 'desc'), limit(100));
    return onSnapshot(q, (snap) => {
      const notifs = snap.docs.map(d => ({ ...d.data(), id: d.id } as AppNotification));
      this.setCache('notifications', notifs, 20000);
      onUpdate(notifs);
    }, (err) => {
      console.warn('[AdminApi] Notifications snapshot error:', err);
      onError?.(err);
    });
  }

  static async createAnnouncement(
    announcement: {
      title: string;
      body: string;
      priority?: 'normal' | 'high' | 'urgent';
      status?: 'published' | 'draft' | 'scheduled';
      targetAudience?: 'all' | 'specific_staff';
      targetStaffIds?: string[];
      startDate?: string;
      expiryDate?: string;
    },
    adminUser: { id: string; name: string }
  ): Promise<AppNotification> {
    const notifId = 'notif_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
    const nowIso = new Date().toISOString();
    const todayLocal = this.getLocalTodayDateString();
    
    // Determine schedule status if startDate is strictly in the future (local date)
    let finalStatus = announcement.status || 'published';
    if (announcement.startDate && announcement.startDate > todayLocal && finalStatus === 'published') {
      finalStatus = 'scheduled';
    }

    const targetAudience = announcement.targetAudience || 'all';
    let targetStaffIds = announcement.targetStaffIds || [];
    let targetUserId = 'all';

    if (targetAudience === 'specific_staff') {
      if (!targetStaffIds || targetStaffIds.length === 0) {
        throw new Error('At least one staff member must be selected for targeted announcements.');
      }
      // Single staff uses their specific UID; multi-staff uses 'targeted'
      targetUserId = targetStaffIds.length === 1 ? targetStaffIds[0] : 'targeted';
    } else {
      // Broadcast announcement
      targetUserId = 'all';
      targetStaffIds = [];
    }

    // If draft, bind userId to the creating admin UID so staff queries never return it
    if (finalStatus === 'draft') {
      targetUserId = adminUser.id;
    }

    const notification: AppNotification = {
      id: notifId,
      userId: targetUserId,
      title: announcement.title.trim(),
      body: announcement.body.trim(),
      type: 'announcement',
      priority: announcement.priority || 'normal',
      status: finalStatus,
      targetAudience: targetAudience,
      targetStaffIds: targetStaffIds,
      startDate: announcement.startDate || todayLocal,
      expiryDate: announcement.expiryDate || '',
      authorName: adminUser.name,
      createdBy: adminUser.id,
      timestamp: nowIso,
      read: false,
      readBy: [],
      _syncedAt: nowIso,
      ...(finalStatus === 'published'
        ? { pushDelivery: { status: 'pending_deployment', sentAt: nowIso, totalTokens: 0, successCount: 0, failureCount: 0, invalidTokensRemoved: 0 } }
        : {}),
    };

    await setDoc(doc(db, FIRESTORE_COLLECTIONS.NOTIFICATIONS, notifId), notification);
    if (finalStatus === 'published') {
      try {
        const send = httpsCallable(functions, 'sendAdminNotification');
        const result = await send({
          notificationId: notifId,
          title: notification.title,
          body: notification.body,
          priority: notification.priority,
          targetAudience,
          targetStaffIds,
          ttlSeconds: 86400,
          expiryDate: notification.expiryDate,
        });
        const delivery = result.data as {
          status: 'sent' | 'partial' | 'no_tokens' | 'failed';
          sentAt: string;
          totalTokens: number;
          successCount: number;
          failureCount: number;
          invalidTokensRemoved: number;
        };
        notification.pushDelivery = delivery;
      } catch (error) {
        console.warn('[AdminApi] Announcement saved, but push dispatch failed:', error);
      }
    }
    this.invalidateCache('notifications');

    await this.logAdminAction({
      adminId: adminUser.id,
      adminName: adminUser.name,
      actionType: 'announcement_broadcast',
      targetRecordId: notifId,
      targetRecordTitle: notification.title,
      details: `${notification.body.substring(0, 100)} | Priority: ${notification.priority} | Status: ${notification.status} | Audience: ${notification.targetAudience}`,
    });

    return notification;
  }

  static async updateAnnouncement(
    id: string,
    updates: Partial<AppNotification>,
    adminUser: { id: string; name: string }
  ): Promise<void> {
    if (!id) {
      throw new Error('Announcement ID is required for update.');
    }

    const nowIso = new Date().toISOString();
    const todayLocal = this.getLocalTodayDateString();
    const updatePayload: Record<string, any> = {
      _syncedAt: nowIso,
    };

    // Copy only defined fields so Firestore setDoc never rejects `undefined`
    for (const [key, value] of Object.entries(updates)) {
      if (value !== undefined) {
        updatePayload[key] = value;
      }
    }

    if (typeof updates.title === 'string') updatePayload.title = updates.title.trim();
    if (typeof updates.body === 'string') updatePayload.body = updates.body.trim();

    if (
      typeof updatePayload.startDate === 'string' &&
      updatePayload.startDate > todayLocal &&
      updatePayload.status === 'published'
    ) {
      updatePayload.status = 'scheduled';
    }

    // Recompute userId if audience, staff targets, or status change
    if (updatePayload.status === 'draft') {
      updatePayload.userId = adminUser.id;
    } else if (
      updatePayload.targetAudience === 'specific_staff' ||
      (Array.isArray(updatePayload.targetStaffIds) && updatePayload.targetStaffIds.length > 0)
    ) {
      const staffIds: string[] = Array.isArray(updatePayload.targetStaffIds)
        ? updatePayload.targetStaffIds
        : [];
      if (staffIds.length === 0 && updatePayload.targetAudience === 'specific_staff') {
        throw new Error('At least one staff member must be selected for targeted announcements.');
      }
      updatePayload.userId = staffIds.length === 1 ? staffIds[0] : 'targeted';
      updatePayload.targetAudience = 'specific_staff';
    } else if (updatePayload.targetAudience === 'all') {
      updatePayload.userId = 'all';
      updatePayload.targetStaffIds = [];
    }

    await setDoc(doc(db, FIRESTORE_COLLECTIONS.NOTIFICATIONS, id), updatePayload, { merge: true });
    this.invalidateCache('notifications');

    await this.logAdminAction({
      adminId: adminUser.id,
      adminName: adminUser.name,
      actionType: 'announcement_updated' as any,
      targetRecordId: id,
      targetRecordTitle: updatePayload.title || 'Announcement Updated',
      details: `Updated announcement fields: ${Object.keys(updates).filter(k => (updates as any)[k] !== undefined).join(', ')}`,
    });
  }

  static async deleteAnnouncement(
    id: string,
    title: string,
    adminUser: { id: string; name: string }
  ): Promise<void> {
    if (!id) {
      throw new Error('Announcement ID is required for deletion.');
    }

    await deleteDoc(doc(db, FIRESTORE_COLLECTIONS.NOTIFICATIONS, id));
    this.invalidateCache('notifications');

    await this.logAdminAction({
      adminId: adminUser.id,
      adminName: adminUser.name,
      actionType: 'announcement_deleted' as any,
      targetRecordId: id,
      targetRecordTitle: title,
      details: `Permanently removed announcement record: ${id}`,
    });
  }

  static async markNotificationRead(id: string): Promise<void> {
    if (!id) return;
    await setDoc(
      doc(db, FIRESTORE_COLLECTIONS.NOTIFICATIONS, id),
      { read: true, _syncedAt: new Date().toISOString() },
      { merge: true }
    );
    this.invalidateCache('notifications');
  }

  static async markNotificationUnread(id: string): Promise<void> {
    if (!id) return;
    await setDoc(
      doc(db, FIRESTORE_COLLECTIONS.NOTIFICATIONS, id),
      { read: false, _syncedAt: new Date().toISOString() },
      { merge: true }
    );
    this.invalidateCache('notifications');
  }

  static async markAllNotificationsRead(ids: string[]): Promise<void> {
    if (!ids || ids.length === 0) return;
    const nowIso = new Date().toISOString();
    await Promise.all(
      ids.map(id =>
        setDoc(
          doc(db, FIRESTORE_COLLECTIONS.NOTIFICATIONS, id),
          { read: true, _syncedAt: nowIso },
          { merge: true }
        )
      )
    );
    this.invalidateCache('notifications');
  }

  // --- Shop Config ---
  // Unified with mobile app using 'main_store' with fallback to 'main'
  static async getShopConfig(forceRefresh = false): Promise<ShopConfig | null> {
    return this.cachedFetch('shopConfig', 60000, forceRefresh, async () => {
      try {
        const snapStore = await getDoc(doc(db, FIRESTORE_COLLECTIONS.SHOP_CONFIG, 'main_store'));
        if (snapStore.exists()) {
          return snapStore.data() as ShopConfig;
        }
        const snapMain = await getDoc(doc(db, FIRESTORE_COLLECTIONS.SHOP_CONFIG, 'main'));
        if (snapMain.exists()) {
          return snapMain.data() as ShopConfig;
        }
      } catch (e) {
        console.warn('Could not load shop config:', e);
      }
      return null;
    });
  }

  static async saveShopConfig(config: ShopConfig, adminUser?: { id: string; name: string }): Promise<void> {
    const payload = cleanPayload({
      ...config,
      _syncedAt: new Date().toISOString(),
    });
    // Write to both 'main_store' (standard mobile) and 'main' for 100% synchronization compatibility
    await setDoc(doc(db, FIRESTORE_COLLECTIONS.SHOP_CONFIG, 'main_store'), payload, { merge: true });
    await setDoc(doc(db, FIRESTORE_COLLECTIONS.SHOP_CONFIG, 'main'), payload, { merge: true });
    this.invalidateCache('shopConfig');

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'shop_config_updated',
        targetRecordId: 'main_store',
        targetRecordTitle: config.shopName,
        details: `Updated Store GPS: (${config.latitude}, ${config.longitude}), Radius: ${config.allowedRadiusMeters}m`,
      });
    }
  }

  // --- Branches (Centralized Store Branches, Max 3) ---
  static async getBranches(forceRefresh = false): Promise<Branch[]> {
    return this.cachedFetch('branches', 60000, forceRefresh, async () => {
      const snap = await getDocs(query(collection(db, FIRESTORE_COLLECTIONS.BRANCHES), orderBy(documentId())));
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as Branch));
    });
  }

  static subscribeToBranches(
    onUpdate: (branches: Branch[]) => void,
    onError?: (error: any) => void
  ): () => void {
    const q = query(collection(db, FIRESTORE_COLLECTIONS.BRANCHES), orderBy(documentId()));
    return onSnapshot(q, (snap) => {
      const branches = snap.docs.map(d => ({ ...d.data(), id: d.id } as Branch));
      this.setCache('branches', branches, 60000);
      onUpdate(branches);
    }, (err) => {
      console.warn('[AdminApi] Branches snapshot error:', err);
      onError?.(err);
    });
  }

  static async saveBranch(branch: Branch, adminUser?: { id: string; name: string }): Promise<void> {
    const BRANCH_SLOTS = ['branch_1', 'branch_2', 'branch_3'] as const;
    const nowIso = new Date().toISOString();
    const isEditing = Boolean(branch.id && BRANCH_SLOTS.includes(branch.id as any));

    if (branch.id && !isEditing) {
      throw new Error('Invalid branch slot ID. Only branch_1, branch_2, and branch_3 are permitted.');
    }

    const lat = Number(branch.latitude);
    const lng = Number(branch.longitude);
    const radius = Number(branch.allowedRadiusMeters ?? 50);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new Error('Branch latitude must be between -90 and 90.');
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new Error('Branch longitude must be between -180 and 180.');
    }
    if (lat === 0 && lng === 0) {
      throw new Error('Enter valid branch GPS coordinates.');
    }
    if (!Number.isFinite(radius) || radius < 5 || radius > 5000) {
      throw new Error('Allowed geofence radius must be between 5 and 5000 meters.');
    }

    const basePayload = cleanPayload({
      ...branch,
      branchName: branch.branchName.trim(),
      completeAddress: branch.completeAddress.trim(),
      city: branch.city.trim(),
      state: branch.state.trim(),
      pinCode: branch.pinCode.trim(),
      latitude: lat,
      longitude: lng,
      allowedRadiusMeters: Math.round(radius),
      createdAt: branch.createdAt || nowIso,
      updatedAt: nowIso,
      _syncedAt: nowIso,
    });

    const savedId = await runTransaction(db, async (tx) => {
      if (isEditing) {
        const branchRef = doc(db, FIRESTORE_COLLECTIONS.BRANCHES, branch.id);
        const existingSnap = await tx.get(branchRef);
        if (!existingSnap.exists()) {
          throw new Error(`Branch slot ${branch.id} does not exist.`);
        }
        tx.set(branchRef, { ...basePayload, id: branch.id }, { merge: true });
        return branch.id;
      }

      const slotSnaps = await Promise.all(
        BRANCH_SLOTS.map(slotId => tx.get(doc(db, FIRESTORE_COLLECTIONS.BRANCHES, slotId)))
      );
      const freeIndex = slotSnaps.findIndex(snap => !snap.exists());
      if (freeIndex === -1) {
        throw new Error('Maximum of 3 branches allowed. Edit an existing branch instead.');
      }

      const freeSlotId = BRANCH_SLOTS[freeIndex];
      tx.set(doc(db, FIRESTORE_COLLECTIONS.BRANCHES, freeSlotId), {
        ...basePayload,
        id: freeSlotId,
      });
      return freeSlotId;
    });

    this.invalidateCache('branches');

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'branch_saved' as any,
        targetRecordId: savedId,
        targetRecordTitle: basePayload.branchName,
        details: `${isEditing ? 'Updated' : 'Created'} branch ${basePayload.branchName} (${basePayload.city}, ${basePayload.pinCode}) | Active: ${basePayload.isActive}`,
      });
    }
  }

  static async deleteBranch(branchId: string, adminUser?: { id: string; name: string }): Promise<void> {
    const [assignedSnap, pendingInvSnap, attendanceSnap] = await Promise.all([
      getDocs(query(collection(db, FIRESTORE_COLLECTIONS.USERS), where('branchId', '==', branchId), limit(1))),
      getDocs(query(collection(db, 'staff_invitations'), where('branchId', '==', branchId), where('status', '==', 'pending'), limit(1))),
      getDocs(query(collection(db, FIRESTORE_COLLECTIONS.ATTENDANCE), where('branchId', '==', branchId), limit(1))),
    ]);
    if (!assignedSnap.empty) {
      throw new Error('Cannot delete branch while staff members are assigned to it. Reassign affected staff first.');
    }
    if (!pendingInvSnap.empty) {
      throw new Error('Cannot delete branch while pending staff invitations reference it. Revoke pending invitations first.');
    }
    if (!attendanceSnap.empty) {
      throw new Error('Cannot delete branch with historical attendance records. Deactivate the branch instead.');
    }

    await deleteDoc(doc(db, FIRESTORE_COLLECTIONS.BRANCHES, branchId));
    this.invalidateCache('branches');

    if (adminUser) {
      await this.logAdminAction({
        adminId: adminUser.id,
        adminName: adminUser.name,
        actionType: 'branch_deleted' as any,
        targetRecordId: branchId,
        details: `Deleted branch ID: ${branchId}`,
      });
    }
  }

  // --- Administrative Audit Logs ---
  static async logAdminAction(entry: {
    adminId: string;
    adminName: string;
    actionType: string;
    targetRecordId: string;
    targetRecordTitle?: string;
    details?: string;
    beforeValue?: any;
    afterValue?: any;
  }): Promise<AdminAuditEntry> {
    try {
      const logId = 'audit_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
      const auditDoc = cleanPayload({
        ...entry,
        id: logId,
        timestamp: new Date().toISOString(),
      }) as AdminAuditEntry;
      await setDoc(doc(db, 'audit_logs', logId), auditDoc);
      return auditDoc;
    } catch (e) {
      console.warn('Could not record audit entry:', e);
      return cleanPayload({
        ...entry,
        id: 'local_' + Date.now(),
        timestamp: new Date().toISOString(),
      }) as AdminAuditEntry;
    }
  }

  static async getAdminAuditLogs(limitCount = 200, forceRefresh = false): Promise<AdminAuditEntry[]> {
    return this.cachedFetch(`audit_logs_${limitCount}`, 20000, forceRefresh, async () => {
      const q = query(collection(db, 'audit_logs'), orderBy('timestamp', 'desc'), limit(limitCount));
      const snap = await getDocs(q);
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as AdminAuditEntry));
    });
  }

  /**
   * Fetch audit logs within an explicit UTC ISO timestamp range [startIso, endIsoExclusive)
   * with cursor-based pagination so custom/older date ranges are not truncated by limit(200).
   */
  static async getAdminAuditLogsByRange(options: {
    startIso?: string;
    endIsoExclusive?: string;
    pageSize?: number;
    cursor?: QueryDocumentSnapshot | null;
  }): Promise<{
    logs: AdminAuditEntry[];
    lastDoc: QueryDocumentSnapshot | null;
    hasMore: boolean;
  }> {
    const pageSize = options.pageSize ?? 200;
    const constraints: any[] = [];
    if (options.startIso) {
      constraints.push(where('timestamp', '>=', options.startIso));
    }
    if (options.endIsoExclusive) {
      constraints.push(where('timestamp', '<', options.endIsoExclusive));
    }
    constraints.push(orderBy('timestamp', 'desc'));
    if (options.cursor) {
      constraints.push(startAfter(options.cursor));
    }
    constraints.push(limit(pageSize + 1));

    const q = query(collection(db, 'audit_logs'), ...constraints);
    const snap = await getDocs(q);
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      logs: pageDocs.map(d => ({ ...d.data(), id: d.id } as AdminAuditEntry)),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  }

  // --- Device Management & Approval Workflow ---

  static async getDeviceChangeRequests(forceRefresh = false): Promise<DeviceChangeRequest[]> {
    return this.cachedFetch('device_requests', 20000, forceRefresh, async () => {
      const q = query(
        collection(db, FIRESTORE_COLLECTIONS.DEVICE_CHANGE_REQUESTS),
        orderBy('createdAt', 'desc')
      );
      const snap = await getDocs(q);
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as DeviceChangeRequest));
    });
  }

  static async approveDeviceRegistration(
    userId: string,
    admin: { id: string; name: string }
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const userRef = doc(db, FIRESTORE_COLLECTIONS.USERS, userId);
    await updateDoc(userRef, {
      deviceBindingStatus: 'approved',
      deviceApprovedAt: nowIso,
      deviceApprovedBy: admin.name || admin.id,
      deviceRejectionReason: deleteField(),
    });
    this.invalidateCache('users');

    await this.logAdminAction({
      adminId: admin.id,
      adminName: admin.name,
      actionType: 'security_policy_change',
      targetRecordId: userId,
      targetRecordTitle: 'Device Registration Approved',
      details: `Admin approved device registration for staff ID ${userId}`,
    });
  }

  static async rejectDeviceRegistration(
    userId: string,
    reason: string,
    admin: { id: string; name: string }
  ): Promise<void> {
    const userRef = doc(db, FIRESTORE_COLLECTIONS.USERS, userId);
    await updateDoc(userRef, {
      deviceBindingStatus: 'rejected',
      deviceRejectionReason: reason.trim(),
    });
    this.invalidateCache('users');

    await this.logAdminAction({
      adminId: admin.id,
      adminName: admin.name,
      actionType: 'security_policy_change',
      targetRecordId: userId,
      targetRecordTitle: 'Device Registration Rejected',
      details: `Admin rejected device registration for staff ID ${userId}. Reason: ${reason}`,
    });
  }

  static async approveDeviceChangeRequest(
    requestId: string,
    request: DeviceChangeRequest,
    admin: { id: string; name: string }
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const batch = writeBatch(db);

    const isFaceRecovery = request.requestKind
      ? request.requestKind === 'face_recovery'
      : (request.reason || '').startsWith('[Face Recovery]');

    // 1. Update user profile with the new device binding (and face approval only if this is a Face Recovery request)
    const userRef = doc(db, FIRESTORE_COLLECTIONS.USERS, request.userId);
    batch.update(userRef, {
      deviceId: request.newDeviceId,
      devicePublicKey: request.newDevicePublicKey,
      deviceModel: request.newDeviceModel,
      devicePlatform: request.newDevicePlatform,
      deviceBindingStatus: 'approved',
      deviceApprovedAt: nowIso,
      deviceApprovedBy: admin.name || admin.id,
      deviceRejectionReason: deleteField(),
      ...(isFaceRecovery
        ? {
            faceEnrollmentStatus: 'approved',
            hasFaceRegistered: true,
            faceApprovedAt: nowIso,
            faceApprovedBy: admin.name || admin.id,
            faceRejectionReason: deleteField(),
          }
        : {}),
    });

    // 2. Mark the change request as approved
    const reqRef = doc(db, FIRESTORE_COLLECTIONS.DEVICE_CHANGE_REQUESTS, requestId);
    batch.update(reqRef, {
      status: 'approved',
      reviewedAt: nowIso,
      reviewedBy: admin.id,
      reviewedByName: admin.name,
    });

    // Commit atomically
    await batch.commit();
    this.invalidateCache('users');
    this.invalidateCache('device_requests');

    const eventType = isFaceRecovery ? 'face_recovery_requested' : 'device_change_requested';
    await this.resolveAdminActivityNotifications([`act_${eventType}_${requestId}`], admin.id);

    // 3. Log audit entry
    await this.logAdminAction({
      adminId: admin.id,
      adminName: admin.name,
      actionType: 'security_policy_change',
      targetRecordId: request.userId,
      targetRecordTitle: 'Device Change Approved',
      details: `Replaced device for ${request.userName} (${request.userEmail}) to ${request.newDeviceModel} (${request.newDeviceId.substring(0, 16)}...). Reason: ${request.reason}`,
    });
  }

  static async rejectDeviceChangeRequest(
    requestId: string,
    reason: string,
    admin: { id: string; name: string }
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const reqRef = doc(db, FIRESTORE_COLLECTIONS.DEVICE_CHANGE_REQUESTS, requestId);
    await updateDoc(reqRef, {
      status: 'rejected',
      rejectionReason: reason.trim(),
      reviewedAt: nowIso,
      reviewedBy: admin.id,
      reviewedByName: admin.name,
    });
    this.invalidateCache('device_requests');
    this.invalidateCache('users');

    await this.resolveAdminActivityNotifications(
      [`act_device_change_requested_${requestId}`, `act_face_recovery_requested_${requestId}`],
      admin.id
    );

    await this.logAdminAction({
      adminId: admin.id,
      adminName: admin.name,
      actionType: 'security_policy_change',
      targetRecordId: requestId,
      targetRecordTitle: 'Device Change Rejected',
      details: `Rejected device change request ${requestId}. Reason: ${reason}`,
    });
  }

  static async resetStaffDeviceBinding(
    userId: string,
    admin: { id: string; name: string }
  ): Promise<void> {
    const userRef = doc(db, FIRESTORE_COLLECTIONS.USERS, userId);
    await updateDoc(userRef, {
      deviceId: deleteField(),
      devicePublicKey: deleteField(),
      deviceModel: deleteField(),
      devicePlatform: deleteField(),
      deviceBindingStatus: 'unregistered',
      deviceApprovedAt: deleteField(),
      deviceApprovedBy: deleteField(),
      deviceRejectionReason: deleteField(),
    });
    this.invalidateCache('users');

    await this.logAdminAction({
      adminId: admin.id,
      adminName: admin.name,
      actionType: 'security_policy_change',
      targetRecordId: userId,
      targetRecordTitle: 'Device Binding Reset',
      details: `Admin reset device binding for staff ID ${userId}. Staff must register new device on next login.`,
    });
  }

  // --- Biometric Face Registration Review ---
  static async approveFaceEnrollment(
    userId: string,
    admin: { id: string; name: string }
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const userRef = doc(db, FIRESTORE_COLLECTIONS.USERS, userId);
    await updateDoc(userRef, {
      faceEnrollmentStatus: 'approved',
      hasFaceRegistered: true,
      faceApprovedAt: nowIso,
      faceApprovedBy: admin.name || admin.id,
      faceRejectionReason: null,
    });
    this.invalidateCache('users');

    await this.logAdminAction({
      adminId: admin.id,
      adminName: admin.name,
      actionType: 'security_policy_change',
      targetRecordId: userId,
      targetRecordTitle: 'Face Enrollment Approved',
      details: `Admin approved biometric face enrollment for staff ID ${userId}`,
    });
  }

  static async rejectFaceEnrollment(
    userId: string,
    reason: string,
    admin: { id: string; name: string }
  ): Promise<void> {
    const userRef = doc(db, FIRESTORE_COLLECTIONS.USERS, userId);
    await updateDoc(userRef, {
      faceEnrollmentStatus: 'rejected',
      hasFaceRegistered: false,
      faceRejectionReason: reason.trim(),
    });
    this.invalidateCache('users');

    await this.logAdminAction({
      adminId: admin.id,
      adminName: admin.name,
      actionType: 'security_policy_change',
      targetRecordId: userId,
      targetRecordTitle: 'Face Enrollment Rejected',
      details: `Admin rejected biometric face enrollment for staff ID ${userId}. Reason: ${reason}`,
    });
  }

  // --- Direct Staff Registration Approval Workflow ---
  static async approveStaffRegistration(
    userId: string,
    params: {
      basicSalary: number;
      monthlyTarget: number;
      branchId?: string;
    },
    admin: { id: string; name: string }
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const userRef = doc(db, FIRESTORE_COLLECTIONS.USERS, userId);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      throw new Error(`Staff user ${userId} not found.`);
    }
    const userData = snap.data();

    await updateDoc(userRef, cleanPayload({
      registrationStatus: 'approved',
      isActive: true,
      basicSalary: Number(params.basicSalary) || 0,
      monthlyTarget: Number(params.monthlyTarget) || 0,
      ...(params.branchId ? { branchId: params.branchId } : {}),
      updatedAt: nowIso,
      approvedAt: nowIso,
      approvedBy: admin.id,
      approvedByName: admin.name || admin.id,
      rejectionReason: deleteField(),
      faceEnrollmentStatus: 'approved',
      hasFaceRegistered: true,
      faceApprovedAt: nowIso,
      faceApprovedBy: admin.name || admin.id,
      deviceBindingStatus: 'approved',
      deviceApprovedAt: nowIso,
      deviceApprovedBy: admin.name || admin.id,
    }));
    this.invalidateCache('users');

    await this.logAdminAction({
      adminId: admin.id,
      adminName: admin.name,
      actionType: 'user_management',
      targetRecordId: userId,
      targetRecordTitle: `Staff Registration Approved: ${userData.name || userId}`,
      details: `Admin approved staff registration for ${userData.name} (${userData.email}). Set basic salary: ₹${params.basicSalary}, monthly target: ₹${params.monthlyTarget}.`,
    });
  }

  static async rejectStaffRegistration(
    userId: string,
    reason: string,
    admin: { id: string; name: string }
  ): Promise<void> {
    if (!reason || reason.trim().length < 5) {
      throw new Error('A detailed rejection reason (minimum 5 characters) is required.');
    }
    const nowIso = new Date().toISOString();
    const userRef = doc(db, FIRESTORE_COLLECTIONS.USERS, userId);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      throw new Error(`Staff user ${userId} not found.`);
    }
    const userData = snap.data();

    await updateDoc(userRef, {
      registrationStatus: 'rejected',
      isActive: false,
      rejectedAt: nowIso,
      rejectedBy: admin.id,
      rejectedByName: admin.name || admin.id,
      rejectionReason: reason.trim(),
      faceEnrollmentStatus: 'rejected',
      hasFaceRegistered: false,
      faceRejectionReason: reason.trim(),
      deviceBindingStatus: 'rejected',
      deviceRejectionReason: reason.trim(),
    });
    this.invalidateCache('users');

    await this.logAdminAction({
      adminId: admin.id,
      adminName: admin.name,
      actionType: 'user_management',
      targetRecordId: userId,
      targetRecordTitle: `Staff Registration Rejected: ${userData.name || userId}`,
      details: `Admin rejected staff registration for ${userData.name} (${userData.email}). Reason: ${reason.trim()}`,
    });
  }

  // --- Leave Requests ---
  static async getLeaveRequests(forceRefresh = false): Promise<LeaveRequest[]> {
    return this.cachedFetch('leave_requests', 30000, forceRefresh, async () => {
      const q = query(
        collection(db, FIRESTORE_COLLECTIONS.LEAVE_REQUESTS),
        orderBy('createdAt', 'desc')
      );
      const snap = await getDocs(q);
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as LeaveRequest));
    });
  }

  static subscribeToLeaveRequests(
    onData: (requests: LeaveRequest[]) => void,
    onError?: (err: any) => void
  ): () => void {
    const q = query(
      collection(db, FIRESTORE_COLLECTIONS.LEAVE_REQUESTS),
      orderBy('createdAt', 'desc')
    );
    return onSnapshot(
      q,
      snap => {
        const list = snap.docs.map(d => ({ ...d.data(), id: d.id } as LeaveRequest));
        memoryCache.set('leave_requests', { data: list, timestamp: Date.now(), ttl: 30000 });
        onData(list);
      },
      err => {
        console.error('Leave requests subscription error:', err);
        onError?.(err);
      }
    );
  }

  static async reviewLeaveRequest(
    requestId: string,
    decision: 'approved' | 'rejected',
    admin: { id: string; name: string },
    rejectionReason?: string
  ): Promise<LeaveRequest> {
    if (!requestId) throw new Error('Leave request ID is required.');
    if (decision !== 'approved' && decision !== 'rejected') {
      throw new Error('Invalid leave decision.');
    }

    const reqRef = doc(db, FIRESTORE_COLLECTIONS.LEAVE_REQUESTS, requestId);
    const actRef = doc(db, this.getAdminActivityCollectionName(), `act_leave_submitted_${requestId}`);
    const nowIso = new Date().toISOString();
    const trimmedReason = (rejectionReason || '').trim();

    const updated = await runTransaction(db, async tx => {
      const snap = await tx.get(reqRef);
      const actSnap = await tx.get(actRef);
      if (!snap.exists()) {
        throw new Error('Leave request not found.');
      }
      const existing = { ...snap.data(), id: snap.id } as LeaveRequest;
      if (existing.status !== 'pending') {
        throw new Error(`Leave request has already been ${existing.status}.`);
      }

      const nextRecord: LeaveRequest = cleanPayload({
        ...existing,
        status: decision,
        reviewedBy: admin.id,
        reviewedByName: admin.name || admin.id,
        reviewedAt: nowIso,
        updatedAt: nowIso,
        _syncedAt: nowIso,
        ...(decision === 'rejected' && trimmedReason ? { rejectionReason: trimmedReason } : {}),
      });

      tx.update(reqRef, cleanPayload({
        status: decision,
        reviewedBy: admin.id,
        reviewedByName: admin.name || admin.id,
        reviewedAt: nowIso,
        updatedAt: nowIso,
        _syncedAt: nowIso,
        ...(decision === 'rejected' && trimmedReason ? { rejectionReason: trimmedReason } : {}),
      }));

      if (actSnap && actSnap.exists() && actSnap.data()?.read !== true) {
        tx.update(actRef, {
          read: true,
          readAt: nowIso,
          readBy: admin.id || auth.currentUser?.uid || 'admin',
        });
      }

      return nextRecord;
    });

    this.invalidateCache('leave_requests');

    // Notify staff member via existing PMC notifications collection
    const notifId = `notif_leave_${requestId}_${decision}`;
    const title = decision === 'approved' ? 'Leave Request Approved' : 'Leave Request Rejected';
    const body =
      decision === 'approved'
        ? `Your leave request (${updated.fromDate} to ${updated.toDate}) has been approved.`
        : `Your leave request (${updated.fromDate} to ${updated.toDate}) was rejected.${trimmedReason ? ` Reason: ${trimmedReason}` : ''}`;

    await setDoc(doc(db, FIRESTORE_COLLECTIONS.NOTIFICATIONS, notifId), {
      id: notifId,
      userId: updated.staffId,
      title,
      body,
      type: 'attendance',
      timestamp: nowIso,
      read: false,
      relatedId: requestId,
      createdBy: admin.id,
      authorName: admin.name || 'Admin',
      priority: 'normal',
      status: 'published',
      targetAudience: 'specific_staff',
      targetStaffIds: [updated.staffId],
      _syncedAt: nowIso,
    }).catch(err => {
      console.warn('Could not dispatch leave status notification:', err);
    });

    await this.logAdminAction({
      adminId: admin.id,
      adminName: admin.name,
      actionType: 'attendance',
      targetRecordId: requestId,
      targetRecordTitle: `Leave ${decision === 'approved' ? 'Approved' : 'Rejected'}: ${updated.staffName}`,
      details: `${decision === 'approved' ? 'Approved' : 'Rejected'} ${updated.leaveType} leave (${updated.fromDate} to ${updated.toDate}) for ${updated.staffName}.${trimmedReason ? ` Reason: ${trimmedReason}` : ''}`,
    });

    return updated;
  }

  // --- Real-Time Admin Activity Notifications ---
  static subscribeToAdminActivityNotifications(
    onData: (items: AdminActivityNotification[]) => void,
    onError?: (err: any) => void
  ): () => void {
    const q = query(
      collection(db, FIRESTORE_COLLECTIONS.ADMIN_ACTIVITY_NOTIFICATIONS),
      orderBy('createdAt', 'desc'),
      limit(200)
    );
    return onSnapshot(
      q,
      snap => {
        const items: AdminActivityNotification[] = snap.docs.map(d => {
          const data = d.data() as any;
          return {
            ...data,
            id: d.id,
            createdAt: normalizeActivityTimestamp(data.createdAt),
            ...(data.readAt ? { readAt: normalizeActivityTimestamp(data.readAt) } : {}),
            read: Boolean(data.read),
          } as AdminActivityNotification;
        });
        onData(items);
      },
      err => {
        console.warn('Admin activity notifications listener note:', err?.message || err);
        onError?.(err);
      }
    );
  }

  private static getAdminActivityCollectionName(): string {
    return FIRESTORE_COLLECTIONS.ADMIN_ACTIVITY_NOTIFICATIONS || 'admin_activity_notifications';
  }

  /**
   * Marks specific deterministic admin_activity_notifications documents as read after an Admin
   * completes the corresponding action. Never throws or blocks the already-completed business
   * action; logs failures so they can be retried safely.
   * Uses ISO-8601 string for `readAt` so updates are compatible with both deployed rules
   * (`isValidOptionalString`) and updated rules (`timestamp | string`).
   */
  static async resolveAdminActivityNotifications(
    notificationIds: string[],
    adminUid?: string
  ): Promise<{ resolved: string[]; failed: Array<{ id: string; error: string }> }> {
    const resolved: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    const uid = adminUid || auth.currentUser?.uid || 'admin';
    const actCol = this.getAdminActivityCollectionName();
    const nowIso = new Date().toISOString();

    for (const notifId of notificationIds) {
      if (!notifId) continue;
      try {
        const ref = doc(db, actCol, notifId);
        const snap = await getDoc(ref);
        if (!snap || !snap.exists()) {
          continue;
        }
        const data = snap.data() as any;
        if (data?.read === true) {
          continue;
        }
        await updateDoc(ref, {
          read: true,
          readAt: nowIso,
          readBy: uid,
        });
        resolved.push(notifId);
      } catch (err: any) {
        const msg = err?.message || String(err);
        console.warn(`[AdminApi] Could not auto-mark admin activity notification ${notifId} as read:`, msg);
        failed.push({ id: notifId, error: msg });
      }
    }

    return { resolved, failed };
  }

  /**
   * Reconciles stale unread `attendance` / `leave_submitted` notifications whose linked
   * leave request is already `approved` or `rejected` (e.g. processed before auto-clearing
   * was deployed). Never touches `pending` leave requests, missing records, other
   * attendance event types, announcements, or other modules.
   */
  static async reconcileStaleLeaveNotifications(
    activityNotifications: AdminActivityNotification[],
    adminUid?: string,
    knownLeaveRequests?: LeaveRequest[]
  ): Promise<{ resolved: string[]; failed: Array<{ id: string; error: string }> }> {
    const candidates = (activityNotifications || []).filter(
      item =>
        item &&
        !item.read &&
        item.module === 'attendance' &&
        item.eventType === 'leave_submitted' &&
        Boolean(item.recordId)
    );
    if (candidates.length === 0) {
      return { resolved: [], failed: [] };
    }

    const leaveById = new Map<string, LeaveRequest>();
    for (const req of knownLeaveRequests || []) {
      if (req?.id) leaveById.set(req.id, req);
    }

    const staleIds: string[] = [];
    for (const item of candidates) {
      let leaveStatus: string | undefined = leaveById.get(item.recordId)?.status;
      if (!leaveStatus) {
        try {
          const leaveSnap = await getDoc(doc(db, FIRESTORE_COLLECTIONS.LEAVE_REQUESTS, item.recordId));
          if (leaveSnap && leaveSnap.exists()) {
            leaveStatus = (leaveSnap.data() as any)?.status;
          }
        } catch (err: any) {
          console.warn(`[AdminApi] Could not inspect leave request ${item.recordId} during reconciliation:`, err?.message || err);
        }
      }
      if (leaveStatus === 'approved' || leaveStatus === 'rejected') {
        staleIds.push(item.id);
      }
    }

    if (staleIds.length === 0) {
      return { resolved: [], failed: [] };
    }
    return this.resolveAdminActivityNotifications(staleIds, adminUid);
  }

  static async markAdminActivityRead(notificationId: string, adminUid: string): Promise<void> {
    if (!notificationId) return;
    await updateDoc(doc(db, this.getAdminActivityCollectionName(), notificationId), {
      read: true,
      readAt: new Date().toISOString(),
      readBy: adminUid || 'admin',
    });
  }

  static async markAllModuleActivityRead(
    module: AdminActivityModule,
    items: AdminActivityNotification[],
    adminUid: string
  ): Promise<number> {
    const targets = (items || []).filter(i => i.module === module && !i.read);
    if (targets.length === 0) return 0;
    const nowIso = new Date().toISOString();
    const batch = writeBatch(db);
    for (const item of targets) {
      batch.update(doc(db, FIRESTORE_COLLECTIONS.ADMIN_ACTIVITY_NOTIFICATIONS, item.id), {
        read: true,
        readAt: nowIso,
        readBy: adminUid || 'admin',
      });
    }
    await batch.commit();
    return targets.length;
  }

  // --- Attendance Analytics Helpers ---
  static async getStaffAttendanceForMonth(staffId: string, monthKey: string, forceRefresh = false): Promise<AttendanceRecord[]> {
    return this.cachedFetch(`att_${staffId}_${monthKey}`, 30000, forceRefresh, async () => {
      try {
        const q = query(
          collection(db, FIRESTORE_COLLECTIONS.ATTENDANCE),
          where('userId', '==', staffId)
        );
        const snap = await getDocs(q);
        const allRecords = snap.docs.map(d => ({ ...d.data(), id: d.id } as AttendanceRecord));
        return allRecords.filter(r => r.date && r.date.startsWith(monthKey));
      } catch (e) {
        console.warn('Could not fetch staff attendance for month:', e);
        return [];
      }
    });
  }
}

