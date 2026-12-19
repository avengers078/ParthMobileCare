import FirebaseService from './firebase';
import { StorageService } from './storageService';

export const FIRESTORE_COLLECTIONS = {
  USERS: 'users',
  ATTENDANCE: 'attendance',
  LEAVE_REQUESTS: 'leave_requests',
  ADMIN_ACTIVITY_NOTIFICATIONS: 'admin_activity_notifications',
  LEADS: 'leads',
  MOBILE_PRICES: 'mobile_prices',
  MOBILE_PRICES_PUBLIC: 'mobile_prices_public',
  SECOND_HAND_PURCHASES: 'second_hand_purchases',
  SECOND_HAND_SALES: 'second_hand_sales',
  SALES_TARGETS: 'sales_targets',
  SALARY_SLIPS: 'salary_slips',
  NOTIFICATIONS: 'notifications',
  SHOP_CONFIG: 'shop_config',
  BRANCHES: 'branches',
  DEVICE_CHANGE_REQUESTS: 'device_change_requests',
  CONNECTION_TEST: '_connection_test',
} as const;

let firestoreLib: any = null;
function getFirestoreLib() {
  if (!firestoreLib) {
    try {
      firestoreLib = require('firebase/firestore');
    } catch {
      firestoreLib = null;
    }
  }
  return firestoreLib;
}

export interface SyncResult {
  success: boolean;
  syncedCount: number;
  error?: string;
  details?: Record<string, number>;
}

export class FirestoreSyncService {
  private static inFlightPull: Promise<Record<string, number>> | null = null;
  private static readonly REQUEST_TIMEOUT_MS = 15000;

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
      msg.includes('timed out') ||
      msg.includes('offline')
    );
  }

  private static async withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
    let timeoutId: ReturnType<typeof setTimeout>;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error(`${label} timed out after ${this.REQUEST_TIMEOUT_MS}ms`)), this.REQUEST_TIMEOUT_MS);
    });
    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      clearTimeout(timeoutId!);
    }
  }

  static async withRetry<T>(fn: () => Promise<T>, label: string, maxAttempts = 3): Promise<T> {
    let lastError: any;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.withTimeout(fn(), label);
      } catch (err: any) {
        lastError = err;
        if (!this.isTransientError(err) || attempt === maxAttempts) {
          throw err;
        }
        const delayMs = 400 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
        await new Promise<void>(r => setTimeout(r, delayMs));
      }
    }
    throw lastError;
  }

  /**
   * Run live runtime connectivity diagnostics
   */
  static async testConnection() {
    return FirebaseService.testFirestoreConnection();
  }

  /**
   * Sync a single document to Cloud Firestore
   */
  static async syncDocument(collectionName: string, docId: string, data: any): Promise<boolean> {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib) {
        console.warn(`[FirestoreSync] Firestore not ready – skipping write to ${collectionName}/${docId}`);
        return false;
      }

      // Remove undefined fields and local-only flags to prevent Firestore serialization errors
      const sanitized = JSON.parse(JSON.stringify(data));
      delete sanitized._syncPending;

      const docRef = fLib.doc(db, collectionName, docId);
      await this.withRetry(
        () => fLib.setDoc(docRef, { ...sanitized, _syncedAt: new Date().toISOString() }, { merge: true }),
        `setDoc(${collectionName}/${docId})`
      );
      return true;
    } catch (e: any) {
      console.warn(`[FirestoreSync] Write error for ${collectionName}/${docId}:`, e?.message || e);
      throw e;
    }
  }

  /**
   * Extract ONLY the inventory-safe fields from a purchase record for the parent document.
   * Confidential purchaseAmount is isolated into `financial_sensitive/record`.
   */
  static sanitizePurchaseForParent(pur: any): Record<string, any> {
    return {
      id: pur.id,
      brand: pur.brand,
      model: pur.model,
      ram: pur.ram || '',
      storage: pur.storage || '',
      imei: pur.imei,
      condition: pur.condition,
      purchaseDate: pur.purchaseDate,
      purchaseTime: pur.purchaseTime,
      purchasedByStaffId: pur.purchasedByStaffId,
      purchasedByStaffName: pur.purchasedByStaffName,
      status: pur.status,
      notes: pur.notes || '',
      hasSensitiveKyc: true,
      _syncedAt: new Date().toISOString(),
    };
  }

  /**
   * Build Admin-only financial subcollection payload for a second-hand purchase.
   */
  static buildPurchaseFinancialPayload(pur: any): Record<string, any> {
    return {
      id: 'record',
      purchaseId: pur.id,
      purchaseAmount: Number(pur.purchaseAmount || 0),
      recordedByStaffId: pur.purchasedByStaffId,
      recordedByStaffName: pur.purchasedByStaffName,
      createdAt: pur.createdAt || new Date().toISOString(),
      _syncedAt: new Date().toISOString(),
    };
  }

  /**
   * Extract ONLY the sale-safe fields from a sale record for the parent document.
   * Confidential purchaseAmount, profitAmount, and marginPercent are isolated into `financial_sensitive/record`.
   */
  static sanitizeSaleForParent(sale: any): Record<string, any> {
    return {
      id: sale.id,
      purchaseRecordId: sale.purchaseRecordId || '',
      buyerName: sale.buyerName,
      phone: sale.phone,
      address: sale.address,
      brand: sale.brand,
      model: sale.model,
      ram: sale.ram || '',
      storage: sale.storage || '',
      imei: sale.imei,
      sellingAmount: sale.sellingAmount,
      invoiceNumber: sale.invoiceNumber,
      digitalSignatureUri: sale.digitalSignatureUri,
      saleDate: sale.saleDate,
      saleTime: sale.saleTime,
      soldByStaffId: sale.soldByStaffId,
      soldByStaffName: sale.soldByStaffName,
      paymentMethod: sale.paymentMethod,
      warrantyMonths: sale.warrantyMonths || 0,
      notes: sale.notes || '',
      hasSensitiveKyc: !!(sale.aadhaarNumber || sale.buyerPhotoUri || sale.aadhaarPhotoUri),
      _syncedAt: new Date().toISOString(),
    };
  }

  /**
   * Build Admin-only financial subcollection payload for a second-hand sale.
   */
  static buildSaleFinancialPayload(sale: any): Record<string, any> {
    return {
      id: 'record',
      saleId: sale.id,
      purchaseAmount: Number(sale.purchaseAmount || 0),
      profitAmount: Number(sale.profitAmount || 0),
      marginPercent: Number(sale.marginPercent || 0),
      recordedByStaffId: sale.soldByStaffId,
      recordedByStaffName: sale.soldByStaffName,
      createdAt: sale.createdAt || new Date().toISOString(),
      _syncedAt: new Date().toISOString(),
    };
  }

  /**
   * Verify document exists in Cloud Firestore
   */
  static async verifyDocumentExists(collectionName: string, docId: string): Promise<boolean> {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib) return false;

      const docRef = fLib.doc(db, collectionName, docId);
      const snap = await fLib.getDoc(docRef);
      return snap.exists();
    } catch {
      return false;
    }
  }

  /**
   * Strip confidential cost/profit fields from second-hand sales for non-admin staff.
   */
  static stripConfidentialSaleFieldsForStaff(sale: Record<string, any>): Record<string, any> {
    if (!sale || typeof sale !== 'object') return sale;
    const safeSale = { ...sale };
    delete safeSale.purchaseAmount;
    delete safeSale.profitAmount;
    delete safeSale.marginPercent;
    delete safeSale.rawAadhaarNumber;
    return safeSale;
  }

  /**
   * Fetch owner-scoped second-hand sales from Firestore for the authenticated staff member.
   * Strips confidential purchase cost and profit fields before returning to staff client code.
   */
  static async fetchMySecondHandSales(
    staffId: string,
    options?: { throwOnError?: boolean }
  ): Promise<any[]> {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib || !staffId) return [];
      const colRef = fLib.collection(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES);
      const q = fLib.query(colRef, fLib.where('soldByStaffId', '==', staffId));
      const snap = await this.withTimeout(fLib.getDocs(q), 'fetchMySecondHandSales');
      const list: any[] = [];
      (snap as any).forEach((docSnap: any) => {
        list.push(this.stripConfidentialSaleFieldsForStaff({ ...docSnap.data(), id: docSnap.id }));
      });
      return list;
    } catch (e) {
      if (__DEV__) console.warn('[FirestoreSync] fetchMySecondHandSales error:', e);
      if (options?.throwOnError) {
        throw e;
      }
      return [];
    }
  }

  /**
   * Admin-only fetch of all second-hand sales across all staff.
   * Authoritatively enforced by Firestore Rules (`isAdmin()`).
   */
  static async fetchAllSecondHandSalesAdmin(
    options?: { throwOnError?: boolean }
  ): Promise<any[]> {
    try {
      const currentUser = await StorageService.getCurrentUser().catch(() => null);
      if (currentUser && currentUser.role !== 'admin') {
        const err: any = new Error('Missing or insufficient permissions.');
        err.code = 'permission-denied';
        throw err;
      }

      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib) return [];
      const colRef = fLib.collection(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES);
      const snap = await this.withTimeout(fLib.getDocs(colRef), 'fetchAllSecondHandSalesAdmin');
      const list: any[] = [];
      (snap as any).forEach((docSnap: any) => {
        list.push({ ...docSnap.data(), id: docSnap.id });
      });
      return list;
    } catch (e) {
      if (__DEV__) console.warn('[FirestoreSync] fetchAllSecondHandSalesAdmin error:', e);
      if (options?.throwOnError) {
        throw e;
      }
      return [];
    }
  }

  /**
   * Fetch owner-scoped sales targets from Firestore for the authenticated staff member.
   */
  static async fetchMySalesTargets(
    staffId: string,
    monthKey?: string,
    options?: { throwOnError?: boolean }
  ): Promise<any[]> {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib || !staffId) return [];
      const colRef = fLib.collection(db, FIRESTORE_COLLECTIONS.SALES_TARGETS);
      const q = monthKey
        ? fLib.query(colRef, fLib.where('staffId', '==', staffId), fLib.where('month', '==', monthKey))
        : fLib.query(colRef, fLib.where('staffId', '==', staffId));
      const snap = await this.withTimeout(fLib.getDocs(q), 'fetchMySalesTargets');
      const list: any[] = [];
      (snap as any).forEach((docSnap: any) => {
        list.push({ ...docSnap.data(), id: docSnap.id });
      });
      return list;
    } catch (e) {
      if (__DEV__) console.warn('[FirestoreSync] fetchMySalesTargets error:', e);
      if (options?.throwOnError) {
        throw e;
      }
      return [];
    }
  }

  /**
   * Fetch owner-scoped salary slips from Firestore for the authenticated staff member.
   */
  static async fetchMySalarySlips(staffId: string): Promise<any[]> {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib || !staffId) return [];
      const colRef = fLib.collection(db, FIRESTORE_COLLECTIONS.SALARY_SLIPS);
      const q = fLib.query(colRef, fLib.where('staffId', '==', staffId));
      const snap = await this.withTimeout(fLib.getDocs(q), 'fetchMySalarySlips');
      const list: any[] = [];
      (snap as any).forEach((docSnap: any) => {
        list.push({ ...docSnap.data(), id: docSnap.id });
      });
      return list;
    } catch (e) {
      if (__DEV__) console.warn('[FirestoreSync] fetchMySalarySlips error:', e);
      return [];
    }
  }

  /**
   * Fetch centralized store branches from Firestore (`branches` collection).
   * When `branchId` is provided (staff least-privilege mode), fetches only that single assigned branch doc.
   */
  static async fetchBranches(options?: { activeOnly?: boolean; branchId?: string }): Promise<any[]> {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib) return [];

      if (options?.branchId) {
        const docRef = fLib.doc(db, FIRESTORE_COLLECTIONS.BRANCHES, options.branchId);
        const docSnap = await this.withTimeout(
          fLib.getDoc(docRef),
          'fetchBranches:assigned'
        );
        if (docSnap && (docSnap as any).exists()) {
          const branch = { ...(docSnap as any).data(), id: (docSnap as any).id };
          if (options.activeOnly && branch.isActive !== true) {
            return [];
          }
          return [branch];
        }
        return [];
      }

      const colRef = fLib.collection(db, FIRESTORE_COLLECTIONS.BRANCHES);
      const q = options?.activeOnly
        ? fLib.query(colRef, fLib.where('isActive', '==', true))
        : colRef;
      const snap = await this.withTimeout(
        fLib.getDocs(q),
        'fetchBranches'
      );
      const list: any[] = [];
      (snap as any).forEach((docSnap: any) => {
        list.push({ ...docSnap.data(), id: docSnap.id });
      });
      return list;
    } catch (e) {
      if (__DEV__) console.warn('[FirestoreSync] fetchBranches error:', e);
      throw e;
    }
  }

  /**
   * Real-time listener for customer leads
   */
  static subscribeToLeads(
    user: any,
    onUpdate: (leads: any[]) => void,
    onError?: (error: any) => void
  ): (() => void) {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib) return () => {};

      const colRef = fLib.collection(db, FIRESTORE_COLLECTIONS.LEADS);
      const isStaff = user && user.role !== 'admin';
      const q = isStaff && user?.id
        ? (fLib.query ? fLib.query(colRef, fLib.where('createdBy', '==', user.id)) : colRef)
        : colRef;

      if (!fLib.onSnapshot) return () => {};

      const unsubscribe = fLib.onSnapshot(
        q,
        (snapshot: any) => {
          const records: any[] = [];
          snapshot.forEach((docSnap: any) => {
            records.push({ ...docSnap.data(), id: docSnap.id });
          });
          onUpdate(records);
        },
        (error: any) => {
          console.warn('[FirestoreSync] Leads real-time subscription error:', error);
          onError?.(error);
        }
      );

      return unsubscribe;
    } catch (e) {
      console.warn('[FirestoreSync] Failed to initialize leads subscription:', e);
      return () => {};
    }
  }

  /**
   * Real-time listener for staff/admin notifications and announcements.
   * Marks initial snapshot IDs as seen so historical notifications do not replay sounds,
   * and triggers NotificationService.notifyIncoming only for newly added unread records.
   */
  static subscribeToNotifications(
    user: any,
    onUpdate?: (notifications: any[]) => void,
    onError?: (error: any) => void
  ): (() => void) {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib || !fLib.onSnapshot || !user?.id) return () => {};

      const colRef = fLib.collection(db, FIRESTORE_COLLECTIONS.NOTIFICATIONS);
      const isStaff = user.role !== 'admin';
      const queries = isStaff
        ? [
            fLib.query(colRef, fLib.where('userId', '==', user.id), fLib.orderBy('timestamp', 'desc'), fLib.limit(100)),
            fLib.query(colRef, fLib.where('userId', '==', 'all'), fLib.orderBy('timestamp', 'desc'), fLib.limit(100)),
            fLib.query(colRef, fLib.where('targetStaffIds', 'array-contains', user.id), fLib.orderBy('timestamp', 'desc'), fLib.limit(100)),
          ]
        : [fLib.query(colRef, fLib.orderBy('timestamp', 'desc'), fLib.limit(100))];

      const buckets: any[][] = queries.map(() => []);
      const initializedBuckets = queries.map(() => false);
      const unsubscribers: Array<() => void> = [];

      const getLocalToday = () => {
        const d = new Date();
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
      };

      const mergeAndNotify = async (addedItems: any[], isInitialForBucket: boolean) => {
        const today = getLocalToday();
        const combined: any[] = [];
        const seen = new Set<string>();
        for (const bucket of buckets) {
          for (const item of bucket) {
            if (!item?.id || seen.has(item.id)) continue;
            if (isStaff && (item.status === 'draft' || item.status === 'archived')) continue;
            if (isStaff && item.startDate && item.startDate > today) continue;
            seen.add(item.id);
            combined.push(item);
          }
        }

        if (combined.length > 0) {
          await StorageService.mergeCloudCollection(FIRESTORE_COLLECTIONS.NOTIFICATIONS, combined).catch(() => {});
        }
        onUpdate?.(combined);

        try {
          const { NotificationService } = require('./notificationService');
          if (isInitialForBucket) {
            await NotificationService.markIdsSeen(
              combined.map(n => n.id),
              user.id
            );
          } else {
            for (const item of addedItems) {
              if (!item?.id) continue;
              if (isStaff && (item.status === 'draft' || item.status === 'archived')) continue;
              if (isStaff && item.startDate && item.startDate > today) continue;
              await NotificationService.notifyIncoming(item, user.id);
            }
          }
        } catch {
          // Ignore if NotificationService is unavailable
        }
      };

      queries.forEach((q, idx) => {
        const unsub = fLib.onSnapshot(
          q,
          (snapshot: any) => {
            const list: any[] = [];
            snapshot.forEach((docSnap: any) => {
              list.push({ ...docSnap.data(), id: docSnap.id });
            });
            buckets[idx] = list;

            const isInitial = !initializedBuckets[idx];
            initializedBuckets[idx] = true;

            const addedItems: any[] = [];
            if (!isInitial && typeof snapshot.docChanges === 'function') {
              snapshot.docChanges().forEach((change: any) => {
                if (change.type === 'added') {
                  addedItems.push({ ...change.doc.data(), id: change.doc.id });
                }
              });
            }

            mergeAndNotify(addedItems, isInitial).catch(() => {});
          },
          (error: any) => {
            console.warn('[FirestoreSync] Notifications real-time subscription error:', error);
            onError?.(error);
          }
        );
        unsubscribers.push(unsub);
      });

      return () => {
        unsubscribers.forEach(u => {
          try {
            u();
          } catch {}
        });
      };
    } catch (e) {
      console.warn('[FirestoreSync] Failed to initialize notifications subscription:', e);
      return () => {};
    }
  }

  /**
   * Delete document from Cloud Firestore
   */
  static async deleteDocument(collectionName: string, docId: string): Promise<boolean> {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib) return false;

      const docRef = fLib.doc(db, collectionName, docId);
      await fLib.deleteDoc(docRef);
      return true;
    } catch (e: any) {
      console.log(`[FirestoreSync] Delete offline fallback for ${collectionName}/${docId}:`, e?.message || e);
      return false;
    }
  }

  /**
   * Fetch all records from a Cloud Firestore collection
   */
  static async fetchCollection<T>(collectionName: string): Promise<T[]> {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib) return [];

      const colRef = fLib.collection(db, collectionName);
      const snapshot: any = await this.withRetry(
        () => fLib.getDocs(colRef),
        `getDocs(${collectionName})`
      );
      const records: T[] = [];
      snapshot.forEach((docSnap: any) => {
        // The Firestore document path is the canonical record ID.
        records.push({ ...docSnap.data(), id: docSnap.id } as T);
      });
      return records;
    } catch (e: any) {
      console.warn(`[FirestoreSync] Fetch error for ${collectionName}:`, e?.message || e);
      return [];
    }
  }

  /**
   * Pull collection from cloud and merge into local AsyncStorage
   */
  static async pullCollectionAndMerge(collectionName: string, pruneDeleted: boolean = false): Promise<number> {
    try {
      const remote = await this.fetchCollection<any>(collectionName);
      if (!remote) return 0;
      const shouldPrune = pruneDeleted || collectionName === FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC;
      if (remote.length === 0 && !shouldPrune) return 0;
      await StorageService.mergeCloudCollection(collectionName, remote, shouldPrune);
      return remote.length;
    } catch (e) {
      console.warn(`[FirestoreSync] Pull merge error for ${collectionName}:`, e);
      return 0;
    }
  }

  /**
   * Fetch scoped collection with a where query
   */
  static async fetchCollectionWithQuery<T>(
    collectionName: string,
    field: string,
    op: any,
    value: any,
    options?: {
      orderByField?: string;
      orderDirection?: 'asc' | 'desc';
      limitCount?: number;
    }
  ): Promise<T[]> {
    try {
      const db = FirebaseService.getFirestore();
      const fLib = getFirestoreLib();
      if (!db || !fLib) return [];

      const colRef = fLib.collection(db, collectionName);
      const buildQuery = (withOrderBy: boolean) => {
        if (!fLib.query) return colRef;
        const constraints: any[] = [fLib.where(field, op, value)];
        if (withOrderBy && options?.orderByField && fLib.orderBy) {
          constraints.push(fLib.orderBy(options.orderByField, options.orderDirection || 'desc'));
        }
        if (typeof options?.limitCount === 'number' && options.limitCount > 0 && fLib.limit) {
          constraints.push(fLib.limit(options.limitCount));
        }
        return fLib.query(colRef, ...constraints);
      };

      let snapshot: any;
      try {
        snapshot = await this.withRetry(
          () => fLib.getDocs(buildQuery(true)),
          `getDocs(${collectionName},${field})`
        );
      } catch (orderedErr: any) {
        if (options?.orderByField) {
          snapshot = await this.withRetry(
            () => fLib.getDocs(buildQuery(false)),
            `getDocs(${collectionName},${field},fallback)`
          );
        } else {
          throw orderedErr;
        }
      }

      const records: T[] = [];
      snapshot.forEach((docSnap: any) => {
        records.push({ ...docSnap.data(), id: docSnap.id } as T);
      });
      return records;
    } catch (e: any) {
      console.warn(`[FirestoreSync] Scoped query error for ${collectionName}:`, e?.message || e);
      return [];
    }
  }

  /** Pull cloud records into the local cache after Firebase authentication, scoped by role. */
  static async pullAllCloudToLocal(currentUser?: any): Promise<Record<string, number>> {
    if (this.inFlightPull) {
      return this.inFlightPull;
    }
    this.inFlightPull = this._executePullAllCloudToLocal(currentUser).finally(() => {
      this.inFlightPull = null;
    });
    return this.inFlightPull;
  }

  private static async _executePullAllCloudToLocal(currentUser?: any): Promise<Record<string, number>> {
    const isStaff = currentUser && currentUser.role !== 'admin';
    const collectionsToPull: string[] = [
      FIRESTORE_COLLECTIONS.SHOP_CONFIG,
      isStaff ? FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC : FIRESTORE_COLLECTIONS.MOBILE_PRICES,
      FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES,
      FIRESTORE_COLLECTIONS.SECOND_HAND_SALES,
    ];

    if (!isStaff) {
      // Admin pulls all collections
      collectionsToPull.push(
        FIRESTORE_COLLECTIONS.NOTIFICATIONS,
        FIRESTORE_COLLECTIONS.USERS,
        FIRESTORE_COLLECTIONS.ATTENDANCE,
        FIRESTORE_COLLECTIONS.LEADS,
        FIRESTORE_COLLECTIONS.SALES_TARGETS,
        FIRESTORE_COLLECTIONS.SALARY_SLIPS
      );
      const results = await Promise.all(collectionsToPull.map(async name => [name, await this.pullCollectionAndMerge(name)] as const));
      return Object.fromEntries(results);
    }

    // Scoped pull for staff: only pull own attendance, own leads, own salary slips, and authorized notifications
    const results: [string, number][] = await Promise.all(
      collectionsToPull.map(async name => [name, await this.pullCollectionAndMerge(name)] as const)
    );

    if (currentUser?.id) {
      // Pull own notifications & broadcast announcements & targeted staff announcements (bounded to 100 each)
      // Plus bounded unordered supplement so legacy docs missing `timestamp` (only `createdAt`) are never silently excluded.
      const notifQueryOpts = { orderByField: 'timestamp', orderDirection: 'desc' as const, limitCount: 100 };
      const legacyNotifOpts = { limitCount: 50 };
      const [
        ownNotifs,
        broadcastNotifs,
        targetedNotifs,
        legacyOwnNotifs,
        legacyBroadcastNotifs,
        legacyTargetedNotifs,
      ] = await Promise.all([
        this.fetchCollectionWithQuery<any>(FIRESTORE_COLLECTIONS.NOTIFICATIONS, 'userId', '==', currentUser.id, notifQueryOpts),
        this.fetchCollectionWithQuery<any>(FIRESTORE_COLLECTIONS.NOTIFICATIONS, 'userId', '==', 'all', notifQueryOpts),
        this.fetchCollectionWithQuery<any>(FIRESTORE_COLLECTIONS.NOTIFICATIONS, 'targetStaffIds', 'array-contains', currentUser.id, notifQueryOpts).catch(() => []),
        this.fetchCollectionWithQuery<any>(FIRESTORE_COLLECTIONS.NOTIFICATIONS, 'userId', '==', currentUser.id, legacyNotifOpts).catch(() => []),
        this.fetchCollectionWithQuery<any>(FIRESTORE_COLLECTIONS.NOTIFICATIONS, 'userId', '==', 'all', legacyNotifOpts).catch(() => []),
        this.fetchCollectionWithQuery<any>(FIRESTORE_COLLECTIONS.NOTIFICATIONS, 'targetStaffIds', 'array-contains', currentUser.id, legacyNotifOpts).catch(() => []),
      ]);
      const d = new Date();
      const todayLocal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const combinedMap = new Map<string, any>();
      [...ownNotifs, ...legacyOwnNotifs].forEach(n => {
        if (n?.id && !combinedMap.has(n.id)) combinedMap.set(n.id, n);
      });
      [...broadcastNotifs, ...targetedNotifs, ...legacyBroadcastNotifs, ...legacyTargetedNotifs].forEach(n => {
        // Staff should only receive published announcements whose startDate has arrived
        if (n.status === 'draft' || n.status === 'archived') return;
        if (n.startDate && n.startDate > todayLocal) return;
        if (n?.id && !combinedMap.has(n.id)) combinedMap.set(n.id, n);
      });
      const combinedNotifs = Array.from(combinedMap.values());
      const { sortNotificationsLatestFirst } = require('../utils/notificationUtils');
      const sortedNotifs = sortNotificationsLatestFirst(combinedNotifs);
      if (sortedNotifs.length) await StorageService.mergeCloudCollection(FIRESTORE_COLLECTIONS.NOTIFICATIONS, sortedNotifs);
      results.push([FIRESTORE_COLLECTIONS.NOTIFICATIONS, sortedNotifs.length]);

      // Pull own attendance
      const ownAtt = await this.fetchCollectionWithQuery<any>(FIRESTORE_COLLECTIONS.ATTENDANCE, 'userId', '==', currentUser.id);
      if (ownAtt.length) await StorageService.mergeCloudCollection(FIRESTORE_COLLECTIONS.ATTENDANCE, ownAtt);
      results.push([FIRESTORE_COLLECTIONS.ATTENDANCE, ownAtt.length]);

      // Pull own leads (createdBy or assignedTo)
      const ownCreatedLeads = await this.fetchCollectionWithQuery<any>(FIRESTORE_COLLECTIONS.LEADS, 'createdBy', '==', currentUser.id);
      const ownAssignedLeads = await this.fetchCollectionWithQuery<any>(FIRESTORE_COLLECTIONS.LEADS, 'assignedTo', '==', currentUser.id);
      const combinedLeads = [...ownCreatedLeads];
      ownAssignedLeads.forEach(l => {
        if (!combinedLeads.some(c => c.id === l.id)) combinedLeads.push(l);
      });
      await StorageService.mergeCloudCollection(FIRESTORE_COLLECTIONS.LEADS, combinedLeads, true);
      results.push([FIRESTORE_COLLECTIONS.LEADS, combinedLeads.length]);

      // Pull own salary slips
      const ownSalaries = await this.fetchCollectionWithQuery<any>(FIRESTORE_COLLECTIONS.SALARY_SLIPS, 'userId', '==', currentUser.id);
      if (ownSalaries.length) await StorageService.mergeCloudCollection(FIRESTORE_COLLECTIONS.SALARY_SLIPS, ownSalaries);
      results.push([FIRESTORE_COLLECTIONS.SALARY_SLIPS, ownSalaries.length]);
    }

    return Object.fromEntries(results);
  }

  /**
   * Complete Bi-Directional Cloud Synchronization
   * Pushes all local AsyncStorage records into Cloud Firestore collections
   */
  static async syncAllLocalToCloud(): Promise<SyncResult> {
    let syncedCount = 0;
    let expectedCount = 0;
    const details: Record<string, number> = {};

    try {
      if (!(await FirebaseService.init())) {
        return { success: false, syncedCount: 0, error: 'Firebase initialization failed' };
      }
      const db = FirebaseService.getFirestore();
      if (!db) {
        return { success: false, syncedCount: 0, error: 'Database service unavailable' };
      }

      // 1. Users
      const users = await StorageService.getAllUsers();
      expectedCount += users.length;
      let userCount = 0;
      for (const u of users) {
        const ok = await this.syncDocument(FIRESTORE_COLLECTIONS.USERS, u.id, u);
        if (ok) {
          syncedCount++;
          userCount++;
        }
      }
      details[FIRESTORE_COLLECTIONS.USERS] = userCount;

      // 2. Attendance
      const attendance = await StorageService.getAttendanceRecords();
      expectedCount += attendance.length;
      let attCount = 0;
      for (const a of attendance) {
        const ok = await this.syncDocument(FIRESTORE_COLLECTIONS.ATTENDANCE, a.id, a);
        if (ok) {
          syncedCount++;
          attCount++;
        }
      }
      details[FIRESTORE_COLLECTIONS.ATTENDANCE] = attCount;

      // 3. Customer Leads
      const leads = await StorageService.getLeads();
      expectedCount += leads.length;
      let leadCount = 0;
      for (const l of leads) {
        const ok = await this.syncDocument(FIRESTORE_COLLECTIONS.LEADS, l.id, l);
        if (ok) {
          syncedCount++;
          leadCount++;
        }
      }
      details[FIRESTORE_COLLECTIONS.LEADS] = leadCount;

      // 4. Mobile Prices (Admin-only write; Staff cannot write mobile_prices)
      const activeUser = await StorageService.getCurrentUser().catch(() => null);
      if (activeUser?.role === 'admin') {
        const prices = await StorageService.getPriceList();
        expectedCount += prices.length;
        let priceCount = 0;
        for (const p of prices) {
          const ok = await this.syncDocument(FIRESTORE_COLLECTIONS.MOBILE_PRICES, p.id, p);
          if (ok) {
            syncedCount++;
            priceCount++;
          }
        }
        details[FIRESTORE_COLLECTIONS.MOBILE_PRICES] = priceCount;
      }

      // 5. Second Hand Purchases – sync ONLY inventory-safe parent fields + isolated financial_sensitive
      const purchases = await StorageService.getPurchases();
      expectedCount += purchases.length;
      let purCount = 0;
      for (const pur of purchases) {
        const parentDoc = this.sanitizePurchaseForParent(pur);
        const ok = await this.syncDocument(FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, pur.id, parentDoc);
        if (ok) {
          if (Number.isFinite(Number(pur.purchaseAmount)) && pur.purchasedByStaffId) {
            await this.syncDocument(
              `${FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES}/${pur.id}/financial_sensitive`,
              'record',
              this.buildPurchaseFinancialPayload(pur)
            ).catch(() => false);
          }
          syncedCount++;
          purCount++;
        }
      }
      details[FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES] = purCount;

      // 6. Second Hand Sales – sync ONLY sale-safe parent fields + isolated financial_sensitive
      const sales = await StorageService.getSales();
      expectedCount += sales.length;
      let saleCount = 0;
      for (const s of sales) {
        const parentDoc = this.sanitizeSaleForParent(s);
        const ok = await this.syncDocument(FIRESTORE_COLLECTIONS.SECOND_HAND_SALES, s.id, parentDoc);
        if (ok) {
          if (s.soldByStaffId) {
            await this.syncDocument(
              `${FIRESTORE_COLLECTIONS.SECOND_HAND_SALES}/${s.id}/financial_sensitive`,
              'record',
              this.buildSaleFinancialPayload(s)
            ).catch(() => false);
          }
          syncedCount++;
          saleCount++;
        }
      }
      details[FIRESTORE_COLLECTIONS.SECOND_HAND_SALES] = saleCount;

      // 7. Sales Targets
      const targets = await StorageService.getSalesTargets();
      expectedCount += targets.length;
      let targetCount = 0;
      for (const t of targets) {
        const ok = await this.syncDocument(FIRESTORE_COLLECTIONS.SALES_TARGETS, t.id, t);
        if (ok) {
          syncedCount++;
          targetCount++;
        }
      }
      details[FIRESTORE_COLLECTIONS.SALES_TARGETS] = targetCount;

      // 8. Salary Slips
      const slips = await StorageService.getSalarySlips();
      expectedCount += slips.length;
      let slipCount = 0;
      for (const slip of slips) {
        const ok = await this.syncDocument(FIRESTORE_COLLECTIONS.SALARY_SLIPS, slip.id, slip);
        if (ok) {
          syncedCount++;
          slipCount++;
        }
      }
      details[FIRESTORE_COLLECTIONS.SALARY_SLIPS] = slipCount;

      // 9. Notifications
      const notifs = await StorageService.getNotifications();
      expectedCount += notifs.length;
      let notifCount = 0;
      for (const n of notifs) {
        const ok = await this.syncDocument(FIRESTORE_COLLECTIONS.NOTIFICATIONS, n.id, n);
        if (ok) {
          syncedCount++;
          notifCount++;
        }
      }
      details[FIRESTORE_COLLECTIONS.NOTIFICATIONS] = notifCount;

      // 10. Shop Config
      const config = await StorageService.getShopConfig();
      expectedCount += 1;
      const okConfig = await this.syncDocument(FIRESTORE_COLLECTIONS.SHOP_CONFIG, 'main_store', config);
      if (okConfig) {
        syncedCount++;
      }
      details[FIRESTORE_COLLECTIONS.SHOP_CONFIG] = okConfig ? 1 : 0;

      const allRecordsSynced = syncedCount === expectedCount;
      return {
        success: allRecordsSynced,
        syncedCount,
        details,
        error: allRecordsSynced ? undefined : 'Some records could not be uploaded. Check Firebase Authentication and Firestore security rules.',
      };
    } catch (e: any) {
      console.warn('Sync all error:', e);
      return { success: false, syncedCount, error: e?.message || 'Sync failed', details };
    }
  }

  /**
   * Upload an image/file to Firebase Storage if configured and online.
   */
  static async uploadFileToStorage(
    storagePath: string,
    localUri: string
  ): Promise<{ success: boolean; downloadUrl?: string; error?: string }> {
    try {
      if (!localUri || localUri.startsWith('http')) {
        return { success: false, error: 'Local file URI required' };
      }
      const storage = FirebaseService.getStorage();
      if (!storage) {
        return { success: false, error: 'Firebase Storage not initialized' };
      }
      let storageLib: any;
      try {
        storageLib = require('firebase/storage');
      } catch {
        return { success: false, error: 'firebase/storage module not available' };
      }
      const fileRef = storageLib.ref(storage, storagePath);
      const response = await fetch(localUri);
      const blob = await response.blob();
      const snapshot = await storageLib.uploadBytes(fileRef, blob);
      const downloadUrl = await storageLib.getDownloadURL(snapshot.ref);
      return { success: true, downloadUrl };
    } catch (err: any) {
      console.log(`[StorageUpload] Local file retained. Cloud upload result: ${err?.message || 'offline'}`);
      return { success: false, error: err?.message || 'Storage upload failed' };
    }
  }
}
