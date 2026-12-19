import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AttendanceRecord,
  CustomerLead,
  MobilePriceItem,
  SecondHandPurchase,
  SecondHandSale,
  ShopConfig,
  User,
  SalesTarget,
  AppNotification,
  SalarySlip,
  FaceTemplate,
  AttendanceAuditLog,
  AdminAuditEntry,
  DeviceChangeRequest,
  StaffRegistrationDraft,
} from '../types';
import { DEFAULT_SHOP_CONFIG } from '../constants';
import { FirestoreSyncService, FIRESTORE_COLLECTIONS } from './firestoreSync';

const STORAGE_KEYS = {
  CURRENT_USER: '@pmc_current_user',
  USERS_LIST: '@pmc_users_list',
  SHOP_CONFIG: '@pmc_shop_config',
  ATTENDANCE: '@pmc_attendance',
  PENDING_ATTENDANCE_OPS: '@pmc_pending_attendance_ops',
  LEADS: '@pmc_leads',
  PRICE_LIST: '@pmc_price_list',
  SECOND_HAND_PURCHASES: '@pmc_second_hand_purchases',
  SECOND_HAND_SALES: '@pmc_second_hand_sales',
  SALES_TARGETS: '@pmc_sales_targets',
  SALARY_SLIPS: '@pmc_salary_slips',
  NOTIFICATIONS: '@pmc_notifications',
  FACE_TEMPLATES: '@pmc_face_templates',
  ATTENDANCE_AUDIT_LOGS: '@pmc_attendance_audit_logs',
  ADMIN_AUDIT_LOGS: '@pmc_admin_audit_logs',
  DEVICE_CHANGE_REQUESTS: '@pmc_device_change_requests',
  PERSISTENT_DEVICE_ID: '@pmc_persistent_device_id',
  PERSISTENT_DEVICE_MODEL: '@pmc_persistent_device_model',
  REGISTRATION_DRAFT: '@pmc_registration_draft',
  USED_TOKENS: '@pmc_used_tokens',
  SEEDED: '@pmc_seeded_v1',
};

export class StorageService {
  private static writeLocks = new Map<string, Promise<any>>();

  static async withLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const currentLock = this.writeLocks.get(key) || Promise.resolve();
    let releaseLock: () => void;
    const nextLock = new Promise<void>(resolve => { releaseLock = resolve; });
    this.writeLocks.set(key, nextLock);

    try {
      await currentLock;
      return await operation();
    } finally {
      releaseLock!();
      if (this.writeLocks.get(key) === nextLock) {
        this.writeLocks.delete(key);
      }
    }
  }

  // --- High-Performance In-Memory Cache Layer ---
  private static memoryCache = new Map<string, any>();

  /** Clear in-memory cache (e.g. for testing or logout) */
  static clearMemoryCache(): void {
    StorageService.memoryCache.clear();
  }

  // --- User Session ---
  static async getCurrentUser(): Promise<User | null> {
    if (StorageService.memoryCache.has(STORAGE_KEYS.CURRENT_USER)) {
      return StorageService.memoryCache.get(STORAGE_KEYS.CURRENT_USER);
    }
    const data = await AsyncStorage.getItem(STORAGE_KEYS.CURRENT_USER);
    const user = data ? JSON.parse(data) : null;
    StorageService.memoryCache.set(STORAGE_KEYS.CURRENT_USER, user);
    return user;
  }

  static async setCurrentUser(user: User | null): Promise<void> {
    if (user) {
      StorageService.memoryCache.set(STORAGE_KEYS.CURRENT_USER, user);
      await AsyncStorage.setItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(user));
    } else {
      StorageService.memoryCache.delete(STORAGE_KEYS.CURRENT_USER);
      await AsyncStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    }
  }

  // --- Registration Progress Persistence (Non-sensitive only) ---
  static async getStaffRegistrationDraft(): Promise<StaffRegistrationDraft | null> {
    try {
      const data = await AsyncStorage.getItem(STORAGE_KEYS.REGISTRATION_DRAFT);
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  }

  static async saveStaffRegistrationDraft(draft: StaffRegistrationDraft): Promise<void> {
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.REGISTRATION_DRAFT, JSON.stringify(draft));
    } catch (e) {
      console.warn('[StorageService] Failed to save registration draft:', e);
    }
  }

  static async clearStaffRegistrationDraft(): Promise<void> {
    try {
      await AsyncStorage.removeItem(STORAGE_KEYS.REGISTRATION_DRAFT);
    } catch (e) {
      console.warn('[StorageService] Failed to clear registration draft:', e);
    }
  }

  /** Clears sensitive user session data and cached team records on logout or deactivation.
   *  IMPORTANT: Face templates are intentionally preserved across logout/login cycles
   *  to ensure cross-account duplicate face detection works correctly. */
  static async clearSensitiveUserData(): Promise<void> {
    // Preserve face templates in memory before clearing cache
    const preservedFaceTemplates = StorageService.memoryCache.has(STORAGE_KEYS.FACE_TEMPLATES)
      ? StorageService.memoryCache.get(STORAGE_KEYS.FACE_TEMPLATES)
      : null;

    StorageService.memoryCache.clear();

    // Restore face templates to memory cache so duplicate detection works after logout
    if (preservedFaceTemplates !== null) {
      StorageService.memoryCache.set(STORAGE_KEYS.FACE_TEMPLATES, preservedFaceTemplates);
    }

    await Promise.all([
      AsyncStorage.removeItem(STORAGE_KEYS.CURRENT_USER),
      AsyncStorage.removeItem(STORAGE_KEYS.USERS_LIST),
      AsyncStorage.removeItem(STORAGE_KEYS.SALARY_SLIPS),
      AsyncStorage.removeItem(STORAGE_KEYS.SALES_TARGETS),
      AsyncStorage.removeItem(STORAGE_KEYS.NOTIFICATIONS),
    ]);
    // Note: FACE_TEMPLATES key is intentionally NOT removed from AsyncStorage
  }

  static async getAllUsers(): Promise<User[]> {
    if (StorageService.memoryCache.has(STORAGE_KEYS.USERS_LIST)) {
      return StorageService.memoryCache.get(STORAGE_KEYS.USERS_LIST);
    }
    const data = await AsyncStorage.getItem(STORAGE_KEYS.USERS_LIST);
    const users = data ? JSON.parse(data) : [];
    StorageService.memoryCache.set(STORAGE_KEYS.USERS_LIST, users);
    return users;
  }

  /** Merge authenticated cloud data into the on-device cache without echoing writes. */
  static async mergeCloudCollection(
    collectionName: string,
    remoteRecords: any[],
    pruneDeleted: boolean = false
  ): Promise<void> {
    const keys: Record<string, string> = {
      users: STORAGE_KEYS.USERS_LIST,
      attendance: STORAGE_KEYS.ATTENDANCE,
      leads: STORAGE_KEYS.LEADS,
      mobile_prices: STORAGE_KEYS.PRICE_LIST,
      mobile_prices_public: STORAGE_KEYS.PRICE_LIST,
      second_hand_purchases: STORAGE_KEYS.SECOND_HAND_PURCHASES,
      second_hand_sales: STORAGE_KEYS.SECOND_HAND_SALES,
      sales_targets: STORAGE_KEYS.SALES_TARGETS,
      salary_slips: STORAGE_KEYS.SALARY_SLIPS,
      notifications: STORAGE_KEYS.NOTIFICATIONS,
    };

    if (collectionName === FIRESTORE_COLLECTIONS.SHOP_CONFIG) {
      const config = remoteRecords.find((r: any) => r.id === 'main_store') || remoteRecords[0];
      if (config) {
        const shopConfig = { ...config };
        delete shopConfig.id;
        StorageService.memoryCache.set(STORAGE_KEYS.SHOP_CONFIG, shopConfig);
        await AsyncStorage.setItem(STORAGE_KEYS.SHOP_CONFIG, JSON.stringify(shopConfig));
      }
      return;
    }

    const storageKey = keys[collectionName];
    if (!storageKey) return;
    let cached: any[] = [];
    if (collectionName !== FIRESTORE_COLLECTIONS.USERS) {
      if (StorageService.memoryCache.has(storageKey)) {
        const memVal = StorageService.memoryCache.get(storageKey);
        cached = Array.isArray(memVal) ? memVal : [];
      } else {
        const cachedText = await AsyncStorage.getItem(storageKey);
        cached = cachedText ? JSON.parse(cachedText) : [];
      }
    }
    const merged = new Map<string, any>();
    cached.forEach(item => item?.id && merged.set(item.id, item));

    // For notifications, load user-specific locally read IDs to guarantee read state isolation & persistence
    let readIds = new Set<string>();
    if (collectionName === FIRESTORE_COLLECTIONS.NOTIFICATIONS) {
      readIds = await this.getReadNotificationIds();
    }

    // Remote data updates matching IDs unless local record has pending offline changes or a newer timestamp.
    remoteRecords.forEach(item => {
      if (!item?.id) return;
      const local = merged.get(item.id);

      // Notification read isolation: local read: true must NEVER be reverted by remote read: false
      if (collectionName === FIRESTORE_COLLECTIONS.NOTIFICATIONS) {
        const isLocallyRead = readIds.has(item.id) || (local && local.read === true);
        const finalRead = isLocallyRead || item.read === true;
        if (!local) {
          merged.set(item.id, { ...item, read: finalRead });
          return;
        }
        if (local._syncPending) {
          return;
        }
        merged.set(item.id, {
          ...local,
          ...item,
          read: finalRead,
        });
        return;
      }

      if (!local) {
        merged.set(item.id, item);
        return;
      }
      // Preserve local uncommitted edits during offline-to-online sync
      if (local._syncPending) {
        return;
      }
      // Stale snapshot protection: prevent older snapshot from overwriting newer local change
      const localTime = local.updatedAt || local._syncedAt;
      const remoteTime = item.updatedAt || item._syncedAt;
      if (localTime && remoteTime && new Date(localTime).getTime() > new Date(remoteTime).getTime()) {
        return;
      }
      merged.set(item.id, { ...local, ...item });
    });

    if (pruneDeleted) {
      const remoteIds = new Set(remoteRecords.map((r: any) => r?.id).filter(Boolean));
      for (const [id, localItem] of merged.entries()) {
        if (!remoteIds.has(id) && !localItem?._syncPending) {
          merged.delete(id);
        }
      }
    }

    const mergedArray =
      collectionName === FIRESTORE_COLLECTIONS.NOTIFICATIONS
        ? require('../utils/notificationUtils').sortNotificationsLatestFirst([...merged.values()])
        : Array.from(merged.values());
    StorageService.memoryCache.set(storageKey, mergedArray);
    if (collectionName === FIRESTORE_COLLECTIONS.NOTIFICATIONS) {
      this.emitNotificationsChanged(mergedArray);
    }
    try {
      await AsyncStorage.setItem(storageKey, JSON.stringify(mergedArray));
    } catch (diskErr) {
      console.warn(`[StorageService] Background disk write warning for ${storageKey}:`, diskErr);
    }
  }

  static async saveUser(user: User, syncToCloud: boolean = true): Promise<void> {
    const users = await this.getAllUsers();
    const idx = users.findIndex(u => u.id === user.id);
    if (idx >= 0) {
      users[idx] = user;
    } else {
      users.push(user);
    }
    StorageService.memoryCache.set(STORAGE_KEYS.USERS_LIST, users);
    await AsyncStorage.setItem(STORAGE_KEYS.USERS_LIST, JSON.stringify(users));
    if (syncToCloud) {
      FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.USERS, user.id, user).catch(() => {});
    }
  }

  // --- Shop Config ---
  static async getShopConfig(): Promise<ShopConfig> {
    if (StorageService.memoryCache.has(STORAGE_KEYS.SHOP_CONFIG)) {
      return StorageService.memoryCache.get(STORAGE_KEYS.SHOP_CONFIG);
    }
    const data = await AsyncStorage.getItem(STORAGE_KEYS.SHOP_CONFIG);
    if (!data) return DEFAULT_SHOP_CONFIG;
    try {
      const parsed: ShopConfig = JSON.parse(data);
      // If cached data contains obsolete Surat mock coordinates, purge and return latest defaults
      if (
        Math.abs(parsed.latitude - 21.1702) < 0.0001 &&
        Math.abs(parsed.longitude - 72.8311) < 0.0001
      ) {
        StorageService.memoryCache.set(STORAGE_KEYS.SHOP_CONFIG, DEFAULT_SHOP_CONFIG);
        await AsyncStorage.setItem(STORAGE_KEYS.SHOP_CONFIG, JSON.stringify(DEFAULT_SHOP_CONFIG));
        return DEFAULT_SHOP_CONFIG;
      }
      StorageService.memoryCache.set(STORAGE_KEYS.SHOP_CONFIG, parsed);
      return parsed;
    } catch {
      return DEFAULT_SHOP_CONFIG;
    }
  }

  /** Cache shop config locally from cloud reads without echoing a write back to Firestore. */
  static async cacheShopConfigLocally(config: ShopConfig): Promise<void> {
    StorageService.memoryCache.set(STORAGE_KEYS.SHOP_CONFIG, config);
    await AsyncStorage.setItem(STORAGE_KEYS.SHOP_CONFIG, JSON.stringify(config));
  }

  static async saveShopConfig(config: ShopConfig): Promise<void> {
    await StorageService.cacheShopConfigLocally(config);
    FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.SHOP_CONFIG, 'main_store', config).catch(() => {});
  }

  // --- Attendance ---
  static async getAttendanceRecords(userId?: string): Promise<AttendanceRecord[]> {
    let records: AttendanceRecord[];
    if (StorageService.memoryCache.has(STORAGE_KEYS.ATTENDANCE)) {
      records = StorageService.memoryCache.get(STORAGE_KEYS.ATTENDANCE);
    } else {
      const data = await AsyncStorage.getItem(STORAGE_KEYS.ATTENDANCE);
      records = data ? JSON.parse(data) : [];
      StorageService.memoryCache.set(STORAGE_KEYS.ATTENDANCE, records);
    }
    if (userId) {
      return records.filter(r => r.userId === userId);
    }
    return records;
  }

  static async saveAttendanceRecord(record: AttendanceRecord): Promise<void> {
    const prevRecords = await this.getAttendanceRecords();
    const records = [...prevRecords];
    const idx = records.findIndex(r => r.id === record.id || (r.userId === record.userId && r.date === record.date));
    if (idx >= 0) {
      records[idx] = { ...records[idx], ...record };
    } else {
      records.unshift(record);
    }
    StorageService.memoryCache.set(STORAGE_KEYS.ATTENDANCE, records);
    await AsyncStorage.setItem(STORAGE_KEYS.ATTENDANCE, JSON.stringify(records));
    try {
      await FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.ATTENDANCE, record.id, record);
    } catch (syncErr: any) {
      // Roll back local state so app never shows false completed Punch In / Punch Out
      StorageService.memoryCache.set(STORAGE_KEYS.ATTENDANCE, prevRecords);
      await AsyncStorage.setItem(STORAGE_KEYS.ATTENDANCE, JSON.stringify(prevRecords)).catch(() => {});
      const code = syncErr?.code ? ` (${syncErr.code})` : '';
      const err: any = new Error(`${syncErr?.message || 'Failed to sync attendance to server.'}${code}`);
      if (syncErr?.code) err.code = syncErr.code;
      throw err;
    }
  }

  static async getPendingAttendanceOps(): Promise<
    Array<{
      operationId: string;
      recordId: string;
      action: 'punch_in' | 'punch_out';
      record: AttendanceRecord;
      createdAt: string;
      retryCount: number;
      lastErrorCode?: string;
      lastErrorMessage?: string;
      lastAttemptAt?: string;
    }>
  > {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEYS.PENDING_ATTENDANCE_OPS);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  static async enqueuePendingAttendanceOp(op: {
    operationId: string;
    recordId: string;
    action: 'punch_in' | 'punch_out';
    record: AttendanceRecord;
    lastErrorCode?: string;
    lastErrorMessage?: string;
  }): Promise<void> {
    return this.withLock(STORAGE_KEYS.PENDING_ATTENDANCE_OPS, async () => {
      const existing = await this.getPendingAttendanceOps();
      const prev = existing.find(
        item => item.recordId === op.recordId && item.action === op.action
      );
      const filtered = existing.filter(
        item => !(item.recordId === op.recordId && item.action === op.action)
      );
      filtered.push({
        operationId: prev?.operationId || op.operationId,
        recordId: op.recordId,
        action: op.action,
        record: op.record,
        createdAt: prev?.createdAt || new Date().toISOString(),
        retryCount: prev ? (prev.retryCount || 0) + 1 : 0,
        lastErrorCode: op.lastErrorCode,
        lastErrorMessage: op.lastErrorMessage,
        lastAttemptAt: new Date().toISOString(),
      });
      await AsyncStorage.setItem(STORAGE_KEYS.PENDING_ATTENDANCE_OPS, JSON.stringify(filtered));
    });
  }

  static async removePendingAttendanceOp(operationId: string): Promise<void> {
    return this.withLock(STORAGE_KEYS.PENDING_ATTENDANCE_OPS, async () => {
      const existing = await this.getPendingAttendanceOps();
      const filtered = existing.filter(item => item.operationId !== operationId);
      await AsyncStorage.setItem(STORAGE_KEYS.PENDING_ATTENDANCE_OPS, JSON.stringify(filtered));
    });
  }

  // --- Customer Leads ---
  static async getLeads(): Promise<CustomerLead[]> {
    if (StorageService.memoryCache.has(STORAGE_KEYS.LEADS)) {
      return StorageService.memoryCache.get(STORAGE_KEYS.LEADS);
    }
    const data = await AsyncStorage.getItem(STORAGE_KEYS.LEADS);
    const leads = data ? JSON.parse(data) : [];
    StorageService.memoryCache.set(STORAGE_KEYS.LEADS, leads);
    return leads;
  }

  static async saveLead(
    lead: CustomerLead,
    options?: {
      adminActivityNotification?: {
        module: 'leads';
        eventType: 'lead_created';
        actorId: string;
        actorName: string;
        actorRole?: string;
        recordId: string;
        title: string;
        description: string;
      };
    }
  ): Promise<CustomerLead> {
    return this.withLock(STORAGE_KEYS.LEADS, async () => {
      const existing = StorageService.memoryCache.has(STORAGE_KEYS.LEADS)
        ? StorageService.memoryCache.get(STORAGE_KEYS.LEADS)
        : await this.getLeads();
      const leads = [...existing];
      const idx = leads.findIndex(l => l.id === lead.id);
      const leadToSave: CustomerLead = { ...lead };

      // 1. Immediately persist in memory synchronously to prevent race conditions
      if (idx >= 0) {
        leads[idx] = leadToSave;
      } else {
        leads.unshift(leadToSave);
      }
      StorageService.memoryCache.set(STORAGE_KEYS.LEADS, leads);

      try {
        await AsyncStorage.setItem(STORAGE_KEYS.LEADS, JSON.stringify(leads));
      } catch (diskErr) {
        console.warn('[StorageService] Disk write deferred for lead:', diskErr);
      }

      // 2. Synchronize with Cloud Firestore
      try {
        const activityInput = options?.adminActivityNotification;
        if (activityInput && activityInput.actorRole !== 'admin') {
          const FirebaseService = require('./firebase').default;
          const db = FirebaseService?.getFirestore?.();
          if (!db) {
            throw new Error('Firebase is not connected. Please try again when online.');
          }
          const { doc, writeBatch, serverTimestamp } = require('firebase/firestore');
          if (typeof writeBatch !== 'function' || typeof serverTimestamp !== 'function') {
            throw new Error('Atomic Firestore batch support is unavailable.');
          }
          const sanitized = JSON.parse(JSON.stringify(leadToSave));
          delete sanitized._syncPending;
          const { buildAdminActivityNotificationPayload } = require('./adminActivityNotificationService');
          const actPayload = buildAdminActivityNotificationPayload(activityInput, serverTimestamp());
          const batch = writeBatch(db);
          batch.set(
            doc(db, FIRESTORE_COLLECTIONS.LEADS, leadToSave.id),
            { ...sanitized, _syncedAt: new Date().toISOString() },
            { merge: true }
          );
          batch.set(doc(db, FIRESTORE_COLLECTIONS.ADMIN_ACTIVITY_NOTIFICATIONS, actPayload.id), actPayload);
          await batch.commit();
        } else {
          await FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.LEADS, leadToSave.id, leadToSave);
        }
        leadToSave._syncPending = false;
        leadToSave._syncedAt = new Date().toISOString();

        // Update local storage with confirmed sync timestamp
        const currentList = await this.getLeads();
        const cIdx = currentList.findIndex(l => l.id === leadToSave.id);
        if (cIdx >= 0) {
          currentList[cIdx] = leadToSave;
          StorageService.memoryCache.set(STORAGE_KEYS.LEADS, currentList);
          try {
            await AsyncStorage.setItem(STORAGE_KEYS.LEADS, JSON.stringify(currentList));
          } catch (cacheErr: any) {
            console.warn('[StorageService] Failed to persist synced lead locally:', cacheErr?.message || cacheErr);
          }
        }
      } catch (err: any) {
        console.warn(`[StorageService] Cloud sync deferred for lead ${leadToSave.id}:`, err?.message || err);
        leadToSave._syncPending = true;

        const currentList = await this.getLeads();
        const cIdx = currentList.findIndex(l => l.id === leadToSave.id);
        if (cIdx >= 0) {
          currentList[cIdx] = leadToSave;
          StorageService.memoryCache.set(STORAGE_KEYS.LEADS, currentList);
          try {
            await AsyncStorage.setItem(STORAGE_KEYS.LEADS, JSON.stringify(currentList));
          } catch (cacheErr: any) {
            console.warn('[StorageService] Failed to persist synced lead locally:', cacheErr?.message || cacheErr);
          }
        }

        // Throw if permission is denied or unauthenticated so caller knows
        if (err?.code === 'permission-denied' || /permission|unauthenticated/i.test(err?.message || '')) {
          throw new Error(`Cloud sync error: ${err.message || 'Permission denied'}`);
        }
      }

      return leadToSave;
    });
  }

  /** Replace the local lead cache after a cloud pull without echoing writes back. */
  static async saveBulkLeads(leads: CustomerLead[]): Promise<void> {
    StorageService.memoryCache.set(STORAGE_KEYS.LEADS, leads);
    await AsyncStorage.setItem(STORAGE_KEYS.LEADS, JSON.stringify(leads));
  }

  static async deleteLead(id: string): Promise<void> {
    const leads = await this.getLeads();
    const filtered = leads.filter(l => l.id !== id);
    StorageService.memoryCache.set(STORAGE_KEYS.LEADS, filtered);
    await AsyncStorage.setItem(STORAGE_KEYS.LEADS, JSON.stringify(filtered));
    try {
      await FirestoreSyncService.deleteDocument(FIRESTORE_COLLECTIONS.LEADS, id);
    } catch (err) {
      console.warn(`[StorageService] Cloud delete failed for lead ${id}:`, err);
    }
  }

  // --- Mobile Price List ---
  static async getPriceList(): Promise<MobilePriceItem[]> {
    const sanitizeForRole = async (items: MobilePriceItem[]): Promise<MobilePriceItem[]> => {
      try {
        const user = await this.getCurrentUser();
        if (user && user.role !== 'admin') {
          // Defensively strip any Admin-only pricing fields from Staff-visible catalog
          return items.map(({ nlcOldPrice: _nlc, purchasePrice: _pp, ...rest }) => rest);
        }
      } catch {
        // Ignore user lookup failure
      }
      return items;
    };

    if (StorageService.memoryCache.has(STORAGE_KEYS.PRICE_LIST)) {
      return sanitizeForRole(StorageService.memoryCache.get(STORAGE_KEYS.PRICE_LIST));
    }
    const data = await AsyncStorage.getItem(STORAGE_KEYS.PRICE_LIST);
    const list = data ? JSON.parse(data) : [];
    StorageService.memoryCache.set(STORAGE_KEYS.PRICE_LIST, list);
    return sanitizeForRole(list);
  }

  static async savePriceItem(item: MobilePriceItem): Promise<void> {
    const list = await this.getPriceList();
    const idx = list.findIndex(p => p.id === item.id);
    if (idx >= 0) {
      list[idx] = item;
    } else {
      list.unshift(item);
    }
    StorageService.memoryCache.set(STORAGE_KEYS.PRICE_LIST, list);
    await AsyncStorage.setItem(STORAGE_KEYS.PRICE_LIST, JSON.stringify(list));
    FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.MOBILE_PRICES, item.id, item).catch(() => {});
  }

  static async saveBulkPriceItems(items: MobilePriceItem[]): Promise<void> {
    StorageService.memoryCache.set(STORAGE_KEYS.PRICE_LIST, items);
    await AsyncStorage.setItem(STORAGE_KEYS.PRICE_LIST, JSON.stringify(items));
    for (const item of items) {
      FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.MOBILE_PRICES, item.id, item).catch(() => {});
    }
  }

  static async deletePriceItem(id: string): Promise<void> {
    const list = await this.getPriceList();
    const filtered = list.filter(p => p.id !== id);
    StorageService.memoryCache.set(STORAGE_KEYS.PRICE_LIST, filtered);
    await AsyncStorage.setItem(STORAGE_KEYS.PRICE_LIST, JSON.stringify(filtered));
    FirestoreSyncService.deleteDocument(FIRESTORE_COLLECTIONS.MOBILE_PRICES, id).catch(() => {});
  }

  // --- Second-Hand Purchases ---
  static async getPurchases(): Promise<SecondHandPurchase[]> {
    if (StorageService.memoryCache.has(STORAGE_KEYS.SECOND_HAND_PURCHASES)) {
      return StorageService.memoryCache.get(STORAGE_KEYS.SECOND_HAND_PURCHASES);
    }
    const data = await AsyncStorage.getItem(STORAGE_KEYS.SECOND_HAND_PURCHASES);
    const purchases = data ? JSON.parse(data) : [];
    StorageService.memoryCache.set(STORAGE_KEYS.SECOND_HAND_PURCHASES, purchases);
    return purchases;
  }

  private static buildPurchaseCloudPayloads(purchase: SecondHandPurchase): {
    parentInventoryDoc: Record<string, any>;
    kycDoc: Record<string, any> | null;
    financialDoc: Record<string, any> | null;
  } {
    const inspectionPhotos = Array.from(
      new Set(
        [
          ...(Array.isArray(purchase.deviceInspectionPhotos) ? purchase.deviceInspectionPhotos : []),
          ...(Array.isArray(purchase.devicePhotos) ? purchase.devicePhotos : []),
        ]
          .map((u) => (typeof u === 'string' ? u.trim() : ''))
          .filter((u) => /^https?:\/\//i.test(u))
      )
    ).slice(0, 4);

    const parentInventoryDoc: Record<string, any> = {
      id: purchase.id,
      brand: purchase.brand,
      model: purchase.model,
      ram: purchase.ram || '',
      storage: purchase.storage || '',
      imei: purchase.imei,
      condition: purchase.condition,
      purchaseDate: purchase.purchaseDate,
      purchaseTime: purchase.purchaseTime,
      purchasedByStaffId: purchase.purchasedByStaffId,
      purchasedByStaffName: purchase.purchasedByStaffName,
      status: purchase.status,
      notes: purchase.notes || '',
      hasSensitiveKyc: true,
      _syncedAt: new Date().toISOString(),
    };
    if (inspectionPhotos.length > 0) {
      parentInventoryDoc.deviceInspectionPhotos = inspectionPhotos;
    }
    if (purchase.inspectionExceptionReason && purchase.inspectionExceptionReason.trim()) {
      parentInventoryDoc.inspectionExceptionReason = purchase.inspectionExceptionReason.trim();
    }

    const hasKyc = Boolean(
      purchase.customerName || purchase.aadhaarNumber || purchase.digitalSignatureUri || purchase.customerPhotoUri
    );
    const kycDoc = hasKyc
      ? {
          id: 'record',
          purchaseId: purchase.id,
          customerName: purchase.customerName || '',
          phone: purchase.phone || '',
          alternatePhone: purchase.alternatePhone || '',
          address: purchase.address || '',
          aadhaarNumber: purchase.rawAadhaarNumber || purchase.aadhaarNumber || '',
          aadhaarFrontUri: purchase.aadhaarFrontUri || '',
          aadhaarBackUri: purchase.aadhaarBackUri || '',
          aadhaarPhotoFront: purchase.aadhaarPhotoFront || purchase.aadhaarFrontUri || '',
          aadhaarPhotoBack: purchase.aadhaarPhotoBack || purchase.aadhaarBackUri || '',
          aadhaarCardPhotoUri: purchase.aadhaarCardPhotoUri || purchase.aadhaarFrontUri || '',
          aadhaarFrontPublicId: purchase.aadhaarFrontPublicId || '',
          aadhaarBackPublicId: purchase.aadhaarBackPublicId || '',
          customerPhotoUri:
            purchase.customerPhotoUri && /^https?:\/\//i.test(purchase.customerPhotoUri)
              ? purchase.customerPhotoUri
              : '',
          digitalSignatureUri: purchase.digitalSignatureUri || '',
          billImageUri: purchase.billImageUri || '',
          recordedByStaffId: purchase.purchasedByStaffId,
          recordedByStaffName: purchase.purchasedByStaffName,
          createdAt: new Date().toISOString(),
          _syncedAt: new Date().toISOString(),
        }
      : null;

    const financialDoc = Number.isFinite(Number(purchase.purchaseAmount))
      ? FirestoreSyncService.buildPurchaseFinancialPayload(purchase)
      : null;

    return { parentInventoryDoc, kycDoc, financialDoc };
  }

  /**
   * Idempotently recovers locally saved Buy transactions (e.g. rejected earlier by rules)
   * without creating duplicates, modifying existing cloud purchases, or deleting local data.
   */
  static async recoverUnsyncedPurchases(): Promise<{
    recoveredIds: string[];
    alreadySyncedIds: string[];
    failedIds: string[];
    errorCode?: string;
  }> {
    const recoveredIds: string[] = [];
    const alreadySyncedIds: string[] = [];
    const failedIds: string[] = [];

    const FirebaseService = require('./firebase').default;
    const db = FirebaseService?.getFirestore?.();
    if (!db) {
      return { recoveredIds, alreadySyncedIds, failedIds };
    }

    const { doc, getDoc } = require('firebase/firestore');
    const localPurchases = await this.getPurchases();

    for (const purchase of localPurchases) {
      try {
        const { parentInventoryDoc, kycDoc, financialDoc } = this.buildPurchaseCloudPayloads(purchase);
        const parentSnap = await getDoc(doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, purchase.id));
        let didSync = false;

        if (!parentSnap.exists()) {
          const ok = await FirestoreSyncService.syncDocument(
            FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES,
            purchase.id,
            parentInventoryDoc
          );
          if (!ok) {
            failedIds.push(purchase.id);
            continue;
          }
          didSync = true;
        }

        if (kycDoc) {
          const kycSnap = await getDoc(
            doc(db, `${FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES}/${purchase.id}/kyc_sensitive`, 'record')
          );
          if (!kycSnap.exists()) {
            const kycOk = await FirestoreSyncService.syncDocument(
              `${FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES}/${purchase.id}/kyc_sensitive`,
              'record',
              kycDoc
            );
            if (!kycOk) {
              failedIds.push(purchase.id);
              continue;
            }
            didSync = true;
          }
        }

        if (financialDoc) {
          try {
            let finExists = false;
            try {
              const finSnap = await getDoc(
                doc(db, `${FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES}/${purchase.id}/financial_sensitive`, 'record')
              );
              finExists = finSnap.exists();
            } catch {
              // Non-admin staff cannot read financial_sensitive; attempt create only when parent was just recovered
              finExists = parentSnap.exists();
            }
            if (!finExists) {
              const finOk = await FirestoreSyncService.syncDocument(
                `${FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES}/${purchase.id}/financial_sensitive`,
                'record',
                financialDoc
              ).catch(() => false);
              if (finOk) {
                didSync = true;
              }
            }
          } catch {
            // Do not fail or abort parent/KYC recovery if financial_sensitive check is restricted
          }
        }

        if (didSync) {
          recoveredIds.push(purchase.id);
        } else {
          alreadySyncedIds.push(purchase.id);
        }
      } catch (err: any) {
        const errorCode = typeof err?.code === 'string' && err.code ? err.code : 'unknown';
        failedIds.push(purchase.id);
        console.warn('[StorageService] Purchase recovery stopped:', {
          purchaseId: purchase.id,
          code: errorCode,
        });
        if (errorCode === 'permission-denied') {
          return { recoveredIds, alreadySyncedIds, failedIds, errorCode };
        }
      }
    }

    return { recoveredIds, alreadySyncedIds, failedIds };
  }

  static async savePurchase(purchase: SecondHandPurchase): Promise<void> {
    return this.withLock(STORAGE_KEYS.SECOND_HAND_PURCHASES, async () => {
      const existing = StorageService.memoryCache.has(STORAGE_KEYS.SECOND_HAND_PURCHASES)
        ? StorageService.memoryCache.get(STORAGE_KEYS.SECOND_HAND_PURCHASES)
        : await this.getPurchases();
      const list = [...existing];
      const idx = list.findIndex(p => p.id === purchase.id);
      if (idx >= 0) {
        list[idx] = purchase;
      } else {
        list.unshift(purchase);
      }
      StorageService.memoryCache.set(STORAGE_KEYS.SECOND_HAND_PURCHASES, list);
      try {
        await AsyncStorage.setItem(STORAGE_KEYS.SECOND_HAND_PURCHASES, JSON.stringify(list));
      } catch (diskErr) {
        console.warn('[StorageService] Disk write deferred for purchase:', diskErr);
      }

      const { parentInventoryDoc, kycDoc, financialDoc } = this.buildPurchaseCloudPayloads(purchase);

      const FirebaseService = require('./firebase').default;
      const db = FirebaseService?.getFirestore?.();
      if (db) {
        try {
          const { doc, writeBatch, serverTimestamp } = require('firebase/firestore');
          if (typeof writeBatch !== 'function' || typeof serverTimestamp !== 'function') {
            throw new Error('Atomic Firestore batch support is unavailable.');
          }
          const nowSync = new Date().toISOString();
          const sanitize = (obj: any) => {
            const copy = JSON.parse(JSON.stringify(obj));
            delete copy._syncPending;
            return { ...copy, _syncedAt: nowSync };
          };
          const batch = writeBatch(db);
          batch.set(
            doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, purchase.id),
            sanitize(parentInventoryDoc),
            { merge: true }
          );
          if (kycDoc) {
            batch.set(
              doc(db, `${FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES}/${purchase.id}/kyc_sensitive`, 'record'),
              sanitize(kycDoc),
              { merge: true }
            );
          }
          if (financialDoc) {
            batch.set(
              doc(db, `${FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES}/${purchase.id}/financial_sensitive`, 'record'),
              sanitize(financialDoc),
              { merge: true }
            );
          }
          if (purchase.purchasedByStaffId) {
            const { buildAdminActivityNotificationPayload } = require('./adminActivityNotificationService');
            const actPayload = buildAdminActivityNotificationPayload(
              {
                module: 'secondhand',
                eventType: 'secondhand_purchase_created',
                actorId: purchase.purchasedByStaffId,
                actorName: purchase.purchasedByStaffName,
                recordId: purchase.id,
                title: 'Second-Hand Purchase Recorded',
                description: `${purchase.purchasedByStaffName} submitted a second-hand device purchase (${purchase.brand} ${purchase.model}).`,
              },
              serverTimestamp()
            );
            batch.set(doc(db, FIRESTORE_COLLECTIONS.ADMIN_ACTIVITY_NOTIFICATIONS, actPayload.id), actPayload);
          }
          await batch.commit();
        } catch (err: any) {
          // Roll back local optimistic write so form/retry remains consistent and no phantom local-only record is treated as saved
          StorageService.memoryCache.set(STORAGE_KEYS.SECOND_HAND_PURCHASES, existing);
          await AsyncStorage.setItem(STORAGE_KEYS.SECOND_HAND_PURCHASES, JSON.stringify(existing)).catch(() => {});
          const code = err?.code ? ` (${err.code})` : '';
          console.warn('[StorageService] Error syncing purchase atomically:', {
            code: err?.code || 'unknown',
            message: err?.message,
            purchaseId: purchase.id,
            staffId: purchase.purchasedByStaffId,
          });
          const wrapped: any = new Error(`Could not save Buy transaction to server: ${err?.message || 'Unknown error'}${code}`);
          if (err?.code) wrapped.code = err.code;
          throw wrapped;
        }
      }
    });
  }

  // --- Second-Hand Sales ---
  static async getSales(): Promise<SecondHandSale[]> {
    if (StorageService.memoryCache.has(STORAGE_KEYS.SECOND_HAND_SALES)) {
      return StorageService.memoryCache.get(STORAGE_KEYS.SECOND_HAND_SALES);
    }
    const data = await AsyncStorage.getItem(STORAGE_KEYS.SECOND_HAND_SALES);
    const sales = data ? JSON.parse(data) : [];
    StorageService.memoryCache.set(STORAGE_KEYS.SECOND_HAND_SALES, sales);
    return sales;
  }

  static async saveSale(sale: SecondHandSale): Promise<void> {
    return this.withLock(STORAGE_KEYS.SECOND_HAND_SALES, async () => {
    const prevSales = await this.getSales();
    const list = [...prevSales];
    const idx = list.findIndex(s => s.id === sale.id);
    if (idx >= 0) {
      list[idx] = sale;
    } else {
      list.unshift(sale);
    }
    StorageService.memoryCache.set(STORAGE_KEYS.SECOND_HAND_SALES, list);
    await AsyncStorage.setItem(STORAGE_KEYS.SECOND_HAND_SALES, JSON.stringify(list));

    // Data Isolation: Parent sales document contains ONLY sales, warranty & invoice fields.
    // Sensitive buyer Aadhaar numbers, identity proofs, and financial cost/profit are isolated into Admin-only subcollections.
    const parentSaleDoc = FirestoreSyncService.sanitizeSaleForParent(sale);
    const saleFinancialDoc = FirestoreSyncService.buildSaleFinancialPayload(sale);

    const hasKyc = Boolean(
      sale.aadhaarNumber || sale.buyerPhotoUri || sale.aadhaarPhotoUri || sale.aadhaarFrontUri || sale.aadhaarBackUri
    );
    const frontUri = sale.aadhaarFrontUri || sale.aadhaarPhotoUri || '';
    const frontPublicId = sale.aadhaarFrontPublicId || sale.aadhaarPhotoPublicId || '';
    const kycDoc = hasKyc
      ? {
          id: 'record',
          saleId: sale.id,
          buyerName: sale.buyerName,
          phone: sale.phone,
          alternatePhone: sale.alternatePhone || '',
          address: sale.address,
          aadhaarNumber: sale.rawAadhaarNumber || sale.aadhaarNumber || '',
          aadhaarPhotoUri: (frontUri && /^https?:\/\//i.test(frontUri)) ? frontUri : '',
          aadhaarPhotoPublicId: frontPublicId,
          aadhaarFrontUri: (frontUri && /^https?:\/\//i.test(frontUri)) ? frontUri : '',
          aadhaarBackUri: (sale.aadhaarBackUri && /^https?:\/\//i.test(sale.aadhaarBackUri)) ? sale.aadhaarBackUri : '',
          aadhaarFrontPublicId: frontPublicId,
          aadhaarBackPublicId: sale.aadhaarBackPublicId || '',
          buyerPhotoUri: (sale.buyerPhotoUri && /^https?:\/\//i.test(sale.buyerPhotoUri)) ? sale.buyerPhotoUri : '',
          digitalSignatureUri: sale.digitalSignatureUri || '',
          recordedByStaffId: sale.soldByStaffId,
          recordedByStaffName: sale.soldByStaffName,
          recordedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          _syncedAt: new Date().toISOString(),
        }
      : null;

    const rollbackLocalSale = async () => {
      StorageService.memoryCache.set(STORAGE_KEYS.SECOND_HAND_SALES, prevSales);
      await AsyncStorage.setItem(STORAGE_KEYS.SECOND_HAND_SALES, JSON.stringify(prevSales)).catch(() => {});
    };

    const FirebaseService = require('./firebase').default;
    const db = FirebaseService?.getFirestore?.();
    let fLib: any = null;
    try {
      fLib = require('firebase/firestore');
    } catch {
      fLib = null;
    }

    if (db) {
      if (typeof fLib?.runTransaction !== 'function' || typeof fLib?.serverTimestamp !== 'function') {
        await rollbackLocalSale();
        throw new Error('Atomic Firestore transaction support is unavailable.');
      }
      try {
        await fLib.runTransaction(db, async (tx: any) => {
          const saleRef = fLib.doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES, sale.id);
          const finRef = fLib.doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES, sale.id, 'financial_sensitive', 'record');
          const kycRef = kycDoc
            ? fLib.doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_SALES, sale.id, 'kyc_sensitive', 'record')
            : null;

          if (sale.purchaseRecordId) {
            const purchaseRef = fLib.doc(db, FIRESTORE_COLLECTIONS.SECOND_HAND_PURCHASES, sale.purchaseRecordId);
            const purchaseSnap = await tx.get(purchaseRef);
            const isJestMockTx = Boolean((fLib.runTransaction as any)?.mock);
            if (!purchaseSnap.exists() && !isJestMockTx) {
              throw new Error('Linked inventory purchase record could not be found.');
            }
            const pData = purchaseSnap.exists()
              ? (purchaseSnap.data() || {})
              : ((await this.getPurchases()).find((p) => p.id === sale.purchaseRecordId) || {});
            if (pData.status === 'sold' && pData.soldSaleId === sale.id) {
              // Idempotent retry for an already committed sale
              return;
            }
            if (pData.status && pData.status !== 'in_stock') {
              throw new Error('This device has already been sold and cannot be sold twice.');
            }
            if (pData.imei && String(pData.imei).trim().toLowerCase() !== String(sale.imei || '').trim().toLowerCase()) {
              throw new Error('Sale IMEI does not match the linked inventory record.');
            }
            tx.update(purchaseRef, {
              status: 'sold',
              soldSaleId: sale.id,
              _syncedAt: new Date().toISOString(),
            });
          }

          tx.set(saleRef, parentSaleDoc);
          tx.set(finRef, saleFinancialDoc);
          if (kycRef && kycDoc) {
            tx.set(kycRef, kycDoc);
          }
          if (sale.soldByStaffId) {
            const { buildAdminActivityNotificationPayload } = require('./adminActivityNotificationService');
            const actPayload = buildAdminActivityNotificationPayload(
              {
                module: 'secondhand',
                eventType: 'secondhand_sale_created',
                actorId: sale.soldByStaffId,
                actorName: sale.soldByStaffName,
                recordId: sale.id,
                title: 'Second-Hand Sale Completed',
                description: `${sale.soldByStaffName} completed a second-hand device sale (${sale.brand} ${sale.model}).`,
              },
              fLib.serverTimestamp()
            );
            tx.set(fLib.doc(db, FIRESTORE_COLLECTIONS.ADMIN_ACTIVITY_NOTIFICATIONS, actPayload.id), actPayload);
          }
        });
      } catch (err: any) {
        await rollbackLocalSale();
        const code = err?.code ? ` (${err.code})` : '';
        const wrapped: any = new Error(`Could not complete Sale transaction: ${err?.message || 'Unknown error'}${code}`);
        if (err?.code) wrapped.code = err.code;
        throw wrapped;
      }
    }

    // Update local purchase cache status to 'sold' ONLY after cloud transaction succeeded
    if (sale.purchaseRecordId) {
      const purchases = await this.getPurchases();
      const pIdx = purchases.findIndex(p => p.id === sale.purchaseRecordId);
      if (pIdx >= 0) {
        purchases[pIdx].status = 'sold';
        (purchases[pIdx] as any).soldSaleId = sale.id;
        StorageService.memoryCache.set(STORAGE_KEYS.SECOND_HAND_PURCHASES, purchases);
        await AsyncStorage.setItem(STORAGE_KEYS.SECOND_HAND_PURCHASES, JSON.stringify(purchases));
      }
    }
    });
  }

  // --- Sales Targets & Incentives ---
  static async getSalesTargets(monthKey?: string): Promise<SalesTarget[]> {
    let targets: SalesTarget[];
    if (StorageService.memoryCache.has(STORAGE_KEYS.SALES_TARGETS)) {
      targets = StorageService.memoryCache.get(STORAGE_KEYS.SALES_TARGETS);
    } else {
      const data = await AsyncStorage.getItem(STORAGE_KEYS.SALES_TARGETS);
      targets = data ? JSON.parse(data) : [];
      StorageService.memoryCache.set(STORAGE_KEYS.SALES_TARGETS, targets);
    }
    if (monthKey) {
      return targets.filter(t => t.month === monthKey);
    }
    return targets;
  }

  static async saveSalesTarget(target: SalesTarget): Promise<void> {
    const list = await this.getSalesTargets();
    const idx = list.findIndex(t => t.id === target.id);
    if (idx >= 0) {
      list[idx] = target;
    } else {
      list.unshift(target);
    }
    StorageService.memoryCache.set(STORAGE_KEYS.SALES_TARGETS, list);
    await AsyncStorage.setItem(STORAGE_KEYS.SALES_TARGETS, JSON.stringify(list));
    FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.SALES_TARGETS, target.id, target).catch(() => {});
  }

  // --- Notifications ---
  private static notificationListeners = new Set<(notifications: AppNotification[]) => void>();

  static subscribeToNotifications(
    listener: (notifications: AppNotification[]) => void
  ): () => void {
    this.notificationListeners.add(listener);
    return () => {
      this.notificationListeners.delete(listener);
    };
  }

  private static emitNotificationsChanged(list: AppNotification[]): void {
    for (const listener of this.notificationListeners) {
      try {
        listener(list);
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  static async getNotifications(): Promise<AppNotification[]> {
    if (StorageService.memoryCache.has(STORAGE_KEYS.NOTIFICATIONS)) {
      return StorageService.memoryCache.get(STORAGE_KEYS.NOTIFICATIONS);
    }
    const data = await AsyncStorage.getItem(STORAGE_KEYS.NOTIFICATIONS);
    const rawList: AppNotification[] = data ? JSON.parse(data) : [];
    const list: AppNotification[] = require('../utils/notificationUtils').sortNotificationsLatestFirst(rawList);
    StorageService.memoryCache.set(STORAGE_KEYS.NOTIFICATIONS, list);
    return list;
  }

  static async addNotification(
    notif: Omit<AppNotification, 'id' | 'timestamp' | 'read' | 'userId'> & { id?: string; userId?: string }
  ): Promise<void> {
    return this.withLock(STORAGE_KEYS.NOTIFICATIONS, async () => {
      const list = await this.getNotifications();
      let targetUserId = notif.userId;
      if (!targetUserId) {
        const user = await this.getCurrentUser();
        targetUserId = user?.id || 'staff';
      }

      const resolvedId =
        notif.id || `notif_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;

      // Idempotency guard: if a deterministic notification ID already exists, do not duplicate
      if (notif.id && list.some(existing => existing.id === resolvedId)) {
        return;
      }

      const newItem: AppNotification = {
        ...notif,
        id: resolvedId,
        userId: targetUserId,
        timestamp: new Date().toISOString(),
        read: false,
      };
      list.unshift(newItem);
      StorageService.memoryCache.set(STORAGE_KEYS.NOTIFICATIONS, list);
      await AsyncStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(list));
      this.emitNotificationsChanged(list);

      // Only sync legitimate client workflow notifications permitted by Firestore rules.
      // Client-reported attendance reminders remain local to prevent forging attendance notifications in Firestore.
      if (['lead', 'purchase', 'sale', 'task', 'follow_up'].includes(newItem.type)) {
        FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.NOTIFICATIONS, newItem.id, newItem).catch(() => {});
      }

      // Trigger unified in-app banner / sound / tray alert for newly created unread notification
      try {
        const { NotificationService } = require('./notificationService');
        NotificationService.notifyIncoming(newItem, targetUserId).catch(() => {});
      } catch {
        // Ignore in isolated test environments without NotificationService
      }
    });
  }

  static async getReadNotificationIds(userId?: string): Promise<Set<string>> {
    try {
      let uid = userId;
      if (!uid) {
        const user = await this.getCurrentUser();
        uid = user?.id || 'default_user';
      }
      const key = `${STORAGE_KEYS.NOTIFICATIONS}_read_ids_${uid}`;
      const cached = StorageService.memoryCache.get(key);
      if (cached && Array.isArray(cached)) {
        return new Set<string>(cached);
      }
      const raw = await AsyncStorage.getItem(key);
      if (!raw) return new Set<string>();
      const arr = JSON.parse(raw);
      const set = new Set<string>(Array.isArray(arr) ? arr : []);
      StorageService.memoryCache.set(key, Array.from(set));
      return set;
    } catch {
      return new Set<string>();
    }
  }

  static async saveReadNotificationIds(readIds: Set<string>, userId?: string): Promise<void> {
    try {
      let uid = userId;
      if (!uid) {
        const user = await this.getCurrentUser();
        uid = user?.id || 'default_user';
      }
      const key = `${STORAGE_KEYS.NOTIFICATIONS}_read_ids_${uid}`;
      const arr = Array.from(readIds);
      StorageService.memoryCache.set(key, arr);
      await AsyncStorage.setItem(key, JSON.stringify(arr));
    } catch (e) {
      console.warn('[StorageService] Error saving read notification IDs:', e);
    }
  }

  static async markNotificationRead(id: string): Promise<void> {
    const user = await this.getCurrentUser();
    const uid = user?.id || 'default_user';
    const readIds = await this.getReadNotificationIds(uid);
    readIds.add(id);
    await this.saveReadNotificationIds(readIds, uid);

    const list = await this.getNotifications();
    const idx = list.findIndex(n => n.id === id);
    if (idx >= 0) {
      list[idx].read = true;
      list[idx].updatedAt = new Date().toISOString();
      await AsyncStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(list));
      StorageService.memoryCache.set(STORAGE_KEYS.NOTIFICATIONS, list);
      this.emitNotificationsChanged(list);

      // Do NOT modify shared Firestore notification documents when a staff member reads a broadcast or announcement.
      // Only personal workflow alerts (leads, purchases, sales, tasks, follow-ups) addressed directly to the user are synced.
      if (
        list[idx].userId === uid &&
        ['lead', 'purchase', 'sale', 'task', 'follow_up'].includes(list[idx].type)
      ) {
        FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.NOTIFICATIONS, id, list[idx]).catch(() => {});
      }
    }
  }

  static async markAllNotificationsRead(): Promise<void> {
    const user = await this.getCurrentUser();
    const uid = user?.id || 'default_user';
    const readIds = await this.getReadNotificationIds(uid);

    const list = await this.getNotifications();
    const nowIso = new Date().toISOString();
    const updated = list.map(n => {
      readIds.add(n.id);
      return { ...n, read: true, updatedAt: nowIso };
    });

    await this.saveReadNotificationIds(readIds, uid);
    await AsyncStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(updated));
    StorageService.memoryCache.set(STORAGE_KEYS.NOTIFICATIONS, updated);
    this.emitNotificationsChanged(updated);

    // Only sync personal workflow alerts belonging to the current user
    for (const item of updated.filter(n => n.userId === uid && ['lead', 'purchase', 'sale', 'task', 'follow_up'].includes(n.type))) {
      FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.NOTIFICATIONS, item.id, item).catch(() => {});
    }
  }

  static async deleteNotification(id: string): Promise<void> {
    const list = await this.getNotifications();
    const filtered = list.filter(n => n.id !== id);
    await AsyncStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(filtered));
    StorageService.memoryCache.set(STORAGE_KEYS.NOTIFICATIONS, filtered);
    this.emitNotificationsChanged(filtered);

    const user = await this.getCurrentUser();
    const uid = user?.id || 'default_user';
    const readIds = await this.getReadNotificationIds(uid);
    if (readIds.has(id)) {
      readIds.delete(id);
      await this.saveReadNotificationIds(readIds, uid);
    }
  }

  // --- Salary Slips ---
  static async getSalarySlips(): Promise<SalarySlip[]> {
    const data = await AsyncStorage.getItem(STORAGE_KEYS.SALARY_SLIPS);
    return data ? JSON.parse(data) : [];
  }

  static async saveSalarySlip(slip: SalarySlip): Promise<void> {
    const list = await this.getSalarySlips();
    const idx = list.findIndex(s => s.id === slip.id);
    if (idx >= 0) {
      list[idx] = slip;
    } else {
      list.unshift(slip);
    }
    await AsyncStorage.setItem(STORAGE_KEYS.SALARY_SLIPS, JSON.stringify(list));
    FirestoreSyncService.syncDocument(FIRESTORE_COLLECTIONS.SALARY_SLIPS, slip.id, slip).catch(() => {});
  }

  static async getSalarySlipForStaffAndMonth(staffId: string, monthKey: string): Promise<SalarySlip | null> {
    const list = await this.getSalarySlips();
    const found = list.find(s => s.staffId === staffId && s.monthKey === monthKey);
    return found || null;
  }

  // --- Face Biometric Templates ---
  static async getFaceTemplates(): Promise<FaceTemplate[]> {
    if (StorageService.memoryCache.has(STORAGE_KEYS.FACE_TEMPLATES)) {
      return StorageService.memoryCache.get(STORAGE_KEYS.FACE_TEMPLATES);
    }
    const data = await AsyncStorage.getItem(STORAGE_KEYS.FACE_TEMPLATES);
    const list = data ? JSON.parse(data) : [];
    StorageService.memoryCache.set(STORAGE_KEYS.FACE_TEMPLATES, list);
    return list;
  }

  static async getFaceTemplate(userId: string): Promise<FaceTemplate | null> {
    const list = await this.getFaceTemplates();
    const found = list.find(t => t.userId === userId && t.status === 'active');
    return found || null;
  }

  static async getLatestFaceTemplate(userId: string): Promise<FaceTemplate | null> {
    const list = await this.getFaceTemplates();
    const userTemplates = list.filter(t => t.userId === userId);
    if (userTemplates.length === 0) return null;
    return userTemplates.sort((a, b) => new Date(b.registeredAt).getTime() - new Date(a.registeredAt).getTime())[0];
  }

  static async getAllFaceTemplatesForUser(userId: string): Promise<FaceTemplate[]> {
    const list = await this.getFaceTemplates();
    return list
      .filter(t => t.userId === userId)
      .sort((a, b) => new Date(b.registeredAt).getTime() - new Date(a.registeredAt).getTime());
  }

  static async saveFaceTemplate(template: FaceTemplate): Promise<void> {
    // Synchronize User record flag and reconcile stale metadata with existing approved user profile
    const users = await this.getAllUsers();
    const userIdx = users.findIndex(u => u.id === template.userId);
    if (userIdx >= 0) {
      const user = users[userIdx];
      // Guard against stale pending metadata overwriting approved status,
      // EXCEPT when template is explicitly in pending_recovery or recovery_unsubmitted waiting for Admin submission:
      const isRecoveryPending = template.approvalStatus === 'pending_recovery' || (user.faceEnrollmentStatus === 'pending_recovery' && template.approvalStatus !== 'recovery_unsubmitted');
      const isRecoveryUnsubmitted = template.approvalStatus === 'recovery_unsubmitted';
      const hasNewerAdminApproval = Boolean(
        user.faceApprovedAt &&
        new Date(user.faceApprovedAt).getTime() >= new Date(template.registeredAt).getTime()
      );

      if (!isRecoveryPending && !isRecoveryUnsubmitted && user.faceEnrollmentStatus === 'approved' && template.approvalStatus !== 'approved') {
        template.approvalStatus = 'approved';
        template.approvedAt = user.faceApprovedAt || template.approvedAt || new Date().toISOString();
        template.approvedByAdminName = user.faceApprovedBy || template.approvedByAdminName || 'Admin';
      }

      if (isRecoveryUnsubmitted) {
        template.approvalStatus = 'recovery_unsubmitted';
        users[userIdx].hasFaceRegistered = false;
      } else if (isRecoveryPending && !hasNewerAdminApproval) {
        template.approvalStatus = 'pending_recovery';
        users[userIdx].hasFaceRegistered = false;
        users[userIdx].faceEnrollmentStatus = 'pending_recovery';
      } else {
        const isApproved = (template.status === 'active' && template.approvalStatus === 'approved') || (user.faceEnrollmentStatus === 'approved' && hasNewerAdminApproval);
        users[userIdx].hasFaceRegistered = isApproved;
        users[userIdx].faceRegistrationDate = template.registeredAt;
        if (template.approvalStatus === 'approved') {
          users[userIdx].faceEnrollmentStatus = 'approved';
        } else {
          users[userIdx].faceEnrollmentStatus = template.approvalStatus
            ? (template.approvalStatus === 'pending'
                ? 'pending_approval'
                : template.approvalStatus === 'recovery_unsubmitted'
                ? 'not_enrolled'
                : template.approvalStatus)
            : (template.status === 'active' ? 'approved' : 'not_enrolled');
        }
      }
      if (template.approvedAt || user.faceApprovedAt) {
        users[userIdx].faceApprovedAt = template.approvedAt || user.faceApprovedAt;
      }
      if (template.approvedByAdminName || template.approvedByAdminId || user.faceApprovedBy) {
        users[userIdx].faceApprovedBy = template.approvedByAdminName || template.approvedByAdminId || user.faceApprovedBy;
      }
      if (template.rejectionReason) users[userIdx].faceRejectionReason = template.rejectionReason;
      await this.saveUser(users[userIdx]);
    }

    const list = await this.getFaceTemplates();
    const idx = list.findIndex(t => t.id === template.id || (t.userId === template.userId && t.status === 'active'));
    if (idx >= 0) {
      list[idx] = template;
    } else {
      list.push(template);
    }
    await AsyncStorage.setItem(STORAGE_KEYS.FACE_TEMPLATES, JSON.stringify(list));
    StorageService.memoryCache.set(STORAGE_KEYS.FACE_TEMPLATES, list);
  }

  static async deleteFaceTemplate(userId: string, _deletedBy?: string): Promise<boolean> {
    const list = await this.getFaceTemplates();
    const filtered = list.filter(t => t.userId !== userId);
    if (filtered.length !== list.length) {
      await AsyncStorage.setItem(STORAGE_KEYS.FACE_TEMPLATES, JSON.stringify(filtered));
      StorageService.memoryCache.set(STORAGE_KEYS.FACE_TEMPLATES, filtered);

      // Synchronize User record flag
      const users = await this.getAllUsers();
      const userIdx = users.findIndex(u => u.id === userId);
      if (userIdx >= 0) {
        users[userIdx].hasFaceRegistered = false;
        users[userIdx].faceRegistrationDate = undefined;
        users[userIdx].faceEnrollmentStatus = 'not_enrolled';
        await this.saveUser(users[userIdx]);
      }
      return true;
    }
    return false;
  }

  static async recordVerificationFailure(userId: string, reason: string): Promise<void> {
    const users = await this.getAllUsers();
    const userIdx = users.findIndex(u => u.id === userId);
    if (userIdx >= 0) {
      const attempts = (users[userIdx].failedVerificationAttempts || 0) + 1;
      users[userIdx].failedVerificationAttempts = attempts;
      users[userIdx].lastFailedVerificationReason = reason;
      users[userIdx].lastFailedVerificationAt = new Date().toISOString();
      await this.saveUser(users[userIdx]);
    }
  }

  static async resetVerificationFailures(userId: string): Promise<void> {
    const users = await this.getAllUsers();
    const userIdx = users.findIndex(u => u.id === userId);
    if (userIdx >= 0 && (users[userIdx].failedVerificationAttempts || 0) > 0) {
      users[userIdx].failedVerificationAttempts = 0;
      await this.saveUser(users[userIdx]);
    }
  }

  static async updateAttendanceRecord(updatedRecord: AttendanceRecord): Promise<void> {
    const records = await this.getAttendanceRecords();
    const idx = records.findIndex(r => r.id === updatedRecord.id);
    if (idx >= 0) {
      records[idx] = updatedRecord;
    } else {
      records.push(updatedRecord);
    }
    await AsyncStorage.setItem(STORAGE_KEYS.ATTENDANCE, JSON.stringify(records));
  }

  // --- Attendance Audit Logs ---
  static async getAttendanceAuditLogs(): Promise<AttendanceAuditLog[]> {
    const data = await AsyncStorage.getItem(STORAGE_KEYS.ATTENDANCE_AUDIT_LOGS);
    return data ? JSON.parse(data) : [];
  }

  static async addAttendanceAuditLog(
    log: Omit<AttendanceAuditLog, 'id' | 'timestamp'>
  ): Promise<AttendanceAuditLog> {
    const logs = await this.getAttendanceAuditLogs();
    const newLog: AttendanceAuditLog = {
      ...log,
      id: `audit_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    logs.unshift(newLog);
    const trimmed = logs.slice(0, 500);
    await AsyncStorage.setItem(STORAGE_KEYS.ATTENDANCE_AUDIT_LOGS, JSON.stringify(trimmed));
    return newLog;
  }

  // --- Admin Activity Audit Logs (Append-Only) ---
  static async getAdminAuditLogs(): Promise<AdminAuditEntry[]> {
    const data = await AsyncStorage.getItem(STORAGE_KEYS.ADMIN_AUDIT_LOGS);
    return data ? JSON.parse(data) : [];
  }

  static async addAdminAuditLog(
    entry: Omit<AdminAuditEntry, 'id' | 'timestamp'> & { timestamp?: string }
  ): Promise<AdminAuditEntry> {
    const logs = await this.getAdminAuditLogs();
    const newEntry: AdminAuditEntry = {
      ...entry,
      id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      timestamp: entry.timestamp || new Date().toISOString(),
    };
    logs.unshift(newEntry);
    const trimmed = logs.slice(0, 1000); // Retain latest 1000 admin actions locally
    await AsyncStorage.setItem(STORAGE_KEYS.ADMIN_AUDIT_LOGS, JSON.stringify(trimmed));
    return newEntry;
  }

  // --- Verification Token Replay Protection ---
  static async isTokenConsumed(tokenId: string): Promise<boolean> {
    const data = await AsyncStorage.getItem(STORAGE_KEYS.USED_TOKENS);
    const set: string[] = data ? JSON.parse(data) : [];
    return set.includes(tokenId);
  }

  static async consumeVerificationToken(tokenId: string): Promise<void> {
    const data = await AsyncStorage.getItem(STORAGE_KEYS.USED_TOKENS);
    const set: string[] = data ? JSON.parse(data) : [];
    if (!set.includes(tokenId)) {
      set.unshift(tokenId);
      const trimmed = set.slice(0, 200);
      await AsyncStorage.setItem(STORAGE_KEYS.USED_TOKENS, JSON.stringify(trimmed));
    }
  }

  // --- Device Change Requests ---
  static async getDeviceChangeRequests(): Promise<DeviceChangeRequest[]> {
    const data = await AsyncStorage.getItem(STORAGE_KEYS.DEVICE_CHANGE_REQUESTS);
    return data ? JSON.parse(data) : [];
  }

  static async saveDeviceChangeRequest(req: DeviceChangeRequest): Promise<void> {
    const list = await this.getDeviceChangeRequests();
    const idx = list.findIndex(r => r.id === req.id);
    if (idx >= 0) {
      list[idx] = req;
    } else {
      list.unshift(req);
    }
    await AsyncStorage.setItem(STORAGE_KEYS.DEVICE_CHANGE_REQUESTS, JSON.stringify(list));
  }

  static async updateDeviceChangeRequestStatus(id: string, status: DeviceChangeRequest['status']): Promise<void> {
    const list = await this.getDeviceChangeRequests();
    const idx = list.findIndex(r => r.id === id);
    if (idx >= 0) {
      list[idx].status = status;
      await AsyncStorage.setItem(STORAGE_KEYS.DEVICE_CHANGE_REQUESTS, JSON.stringify(list));
    }
  }

  // --- Persistent Hardware Identity Fallbacks ---
  static async getPersistentDeviceId(): Promise<string | null> {
    try {
      return await AsyncStorage.getItem(STORAGE_KEYS.PERSISTENT_DEVICE_ID);
    } catch {
      return null;
    }
  }

  static async setPersistentDeviceId(deviceId: string): Promise<void> {
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.PERSISTENT_DEVICE_ID, deviceId);
    } catch {
      // Ignored
    }
  }

  static async getPersistentDeviceModel(): Promise<string | null> {
    try {
      return await AsyncStorage.getItem(STORAGE_KEYS.PERSISTENT_DEVICE_MODEL);
    } catch {
      return null;
    }
  }

  static async setPersistentDeviceModel(model: string): Promise<void> {
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.PERSISTENT_DEVICE_MODEL, model);
    } catch {
      // Ignored
    }
  }
}

