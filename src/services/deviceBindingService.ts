import { User, DeviceChangeRequest } from '../types';
import { DeviceSecurityService } from './deviceSecurityService';
import { StorageService } from './storageService';
import FirebaseService from './firebase';

export type DeviceStatusType =
  | 'APPROVED'
  | 'PENDING_APPROVAL'
  | 'UNREGISTERED'
  | 'REJECTED'
  | 'DEVICE_MISMATCH';

export interface DeviceBindingCheckResult {
  status: DeviceStatusType;
  canPunch: boolean;
  message: string;
  currentDeviceId: string;
  registeredDeviceId?: string;
  registeredModel?: string;
  rejectionReason?: string;
}

export class DeviceBindingService {
  /**
   * Evaluates the current device against the authenticated user's Firestore profile.
   * Auto-refreshes profile from Firestore when connected so Admin approvals are reflected immediately.
   */
  static async checkDeviceStatus(user: User): Promise<DeviceBindingCheckResult> {
    const currentDevice = await DeviceSecurityService.getDeviceInfo();
    const currentId = currentDevice.installationId;

    if (!user || !user.id) {
      return {
        status: 'UNREGISTERED',
        canPunch: false,
        message: 'No active staff session.',
        currentDeviceId: currentId,
      };
    }

    let activeUser = user;
    const db = FirebaseService.getFirestore();
    if (db && user.id) {
      try {
        const { doc, getDoc } = require('firebase/firestore');
        const userDocRef = doc(db, 'users', user.id);
        const userDoc = await getDoc(userDocRef);
        if (userDoc.exists()) {
          const freshData = userDoc.data() as User;
          activeUser = { ...user, ...freshData, id: user.id };
          await StorageService.saveUser(activeUser);
        }
      } catch {
        // Offline or non-blocking, continue with activeUser
      }
    }

    // 1. Explicitly unregistered status
    if (activeUser.deviceBindingStatus === 'unregistered') {
      const pendingChange = await this.getPendingDeviceChangeRequest(activeUser.id);
      if (pendingChange && pendingChange.status === 'pending') {
        return {
          status: 'PENDING_APPROVAL',
          canPunch: false,
          message: 'Your device registration request is waiting for administrator approval.',
          currentDeviceId: currentId,
        };
      }
      const rejectedReq = await this.getLatestRejectedRequestForDevice(activeUser.id, currentId);
      if (rejectedReq) {
        return {
          status: 'REJECTED',
          canPunch: false,
          message: `Device registration was rejected by Administrator: ${rejectedReq.rejectionReason || 'Contact your administrator.'}`,
          currentDeviceId: currentId,
          rejectionReason: rejectedReq.rejectionReason,
        };
      }
      return {
        status: 'UNREGISTERED',
        canPunch: false,
        message: 'This phone is not registered for your account. Please request approval from your administrator.',
        currentDeviceId: currentId,
      };
    }

    // 2. Pending or rejected status
    if (activeUser.deviceBindingStatus === 'pending_approval') {
      return {
        status: 'PENDING_APPROVAL',
        canPunch: false,
        message: 'Your device change request is waiting for administrator approval.',
        currentDeviceId: currentId,
        registeredDeviceId: activeUser.deviceId,
        registeredModel: activeUser.deviceModel,
      };
    }

    if (activeUser.deviceBindingStatus === 'rejected') {
      return {
        status: 'REJECTED',
        canPunch: false,
        message: `Device registration was rejected by Administrator: ${activeUser.deviceRejectionReason || 'Contact your administrator.'}`,
        currentDeviceId: currentId,
        registeredDeviceId: activeUser.deviceId,
        registeredModel: activeUser.deviceModel,
        rejectionReason: activeUser.deviceRejectionReason,
      };
    }

    // 3. Device ID is registered: verify hardware match
    if (activeUser.deviceId) {
      if (activeUser.deviceId !== currentId) {
        // Check if a device change request is already submitted and pending for this user
        const pendingChange = await this.getPendingDeviceChangeRequest(activeUser.id);
        if (pendingChange && pendingChange.status === 'pending') {
          return {
            status: 'PENDING_APPROVAL',
            canPunch: false,
            message: 'Your device change request is waiting for administrator approval.',
            currentDeviceId: currentId,
            registeredDeviceId: activeUser.deviceId,
            registeredModel: activeUser.deviceModel,
          };
        }

        const rejectedReq = await this.getLatestRejectedRequestForDevice(activeUser.id, currentId);
        if (rejectedReq) {
          return {
            status: 'REJECTED',
            canPunch: false,
            message: `Device request was rejected by Administrator: ${rejectedReq.rejectionReason || 'Contact your administrator.'}`,
            currentDeviceId: currentId,
            registeredDeviceId: activeUser.deviceId,
            registeredModel: activeUser.deviceModel,
            rejectionReason: rejectedReq.rejectionReason,
          };
        }

        return {
          status: 'DEVICE_MISMATCH',
          canPunch: false,
          message: 'This phone is not registered for your account. Please request approval from your administrator.',
          currentDeviceId: currentId,
          registeredDeviceId: activeUser.deviceId,
          registeredModel: activeUser.deviceModel,
        };
      }

      return {
        status: 'APPROVED',
        canPunch: true,
        message: 'Device verified and approved for attendance.',
        currentDeviceId: currentId,
        registeredDeviceId: activeUser.deviceId,
        registeredModel: activeUser.deviceModel,
      };
    }

    // 4. Neither deviceId nor deviceBindingStatus is defined
    if (activeUser.role === 'admin' || activeUser.deviceBindingStatus === undefined) {
      return {
        status: 'APPROVED',
        canPunch: true,
        message: 'Device verified.',
        currentDeviceId: currentId,
      };
    }

    return {
      status: 'UNREGISTERED',
      canPunch: false,
      message: 'This phone is not registered for your account. Please request approval from your administrator.',
      currentDeviceId: currentId,
    };
  }

  /**
   * Registers the current device for a staff account that is not yet bound to an approved device.
   * Strictly prevents overwriting an existing approved device.
   */
  static async registerDevice(user: User): Promise<{ success: boolean; message: string; updatedUser?: User }> {
    if (!user || !user.id) {
      return { success: false, message: 'Authentication required.' };
    }

    // Safety: Prevent overwriting an already approved device binding
    if (user.deviceId && user.deviceBindingStatus === 'approved') {
      const current = await DeviceSecurityService.getDeviceInfo();
      if (user.deviceId !== current.installationId) {
        return {
          success: false,
          message: 'Cannot overwrite an existing approved device. Please submit a Device Change Request.',
        };
      }
      return { success: true, message: 'This device is already approved.' };
    }

    // Approved staff cannot directly mutate deviceBindingStatus/deviceId on users/{uid}
    // per Firestore security rules; submit an authoritative device_change_requests document instead.
    const reqResult = await this.submitDeviceChangeRequest(
      user,
      '[Initial Device Registration] Staff requested device binding for attendance.'
    );
    if (!reqResult.success) {
      return {
        success: false,
        message: reqResult.message,
      };
    }

    const deviceInfo = await DeviceSecurityService.getDeviceInfo();
    const nowIso = new Date().toISOString();
    const updatedUser: User = {
      ...user,
      deviceId: deviceInfo.installationId,
      devicePublicKey: deviceInfo.publicKey,
      deviceModel: deviceInfo.model,
      devicePlatform: deviceInfo.platform,
      deviceBindingStatus: 'pending_approval',
      deviceRegisteredAt: nowIso,
      deviceRejectionReason: undefined,
    };
    await StorageService.saveUser(updatedUser);
    await StorageService.addAttendanceAuditLog({
      userId: user.id,
      userName: user.name,
      action: 'register_device' as any,
      status: 'pending' as any,
      notes: `Device registration submitted: ${deviceInfo.model} (${deviceInfo.installationId.substring(0, 16)}...)`,
    });

    return {
      success: true,
      message: 'Device registration request submitted! Awaiting Administrator approval.',
      updatedUser,
    };
  }

  /**
   * Submits an idempotent Face Recovery approval request into device_change_requests
   * (isolated from Device Binding requests so a pending Device Binding request never blocks Face Recovery).
   */
  static async submitFaceRecoveryRequest(
    user: User
  ): Promise<{ success: boolean; message: string; request?: DeviceChangeRequest; errorCode?: string }> {
    return this.submitDeviceChangeRequest(
      user,
      '[Face Recovery] Staff re-enrolled face template after app reinstall or data reset — awaiting Admin verification.',
      'face_recovery'
    );
  }

  private static isFaceRecoveryRequest(req: Pick<DeviceChangeRequest, 'requestKind' | 'reason'>): boolean {
    if (req.requestKind) {
      return req.requestKind === 'face_recovery';
    }
    return (req.reason || '').startsWith('[Face Recovery]');
  }

  /**
   * Submits a formal Device Change Request when an employee switches phones or reinstalls.
   */
  static async submitDeviceChangeRequest(
    user: User,
    reason: string,
    requestKind: 'device' | 'face_recovery' = 'device'
  ): Promise<{ success: boolean; message: string; request?: DeviceChangeRequest; errorCode?: string }> {
    if (!user || !user.id) {
      return { success: false, message: 'Authentication required.' };
    }

    const cleanReason = reason?.trim();
    if (!cleanReason || cleanReason.length < 5) {
      return { success: false, message: 'Please provide a clear reason for the device change (minimum 5 characters).' };
    }

    try {
      const db = FirebaseService.getFirestore();
      const deviceInfo = await DeviceSecurityService.getDeviceInfo(true);

      const existing = await this.getPendingDeviceChangeRequest(user.id, requestKind);
      if (existing) {
        return {
          success: false,
          message:
            requestKind === 'face_recovery'
              ? 'You already have a face recovery request pending Administrator approval.'
              : 'You already have a device change request pending Administrator approval.',
          request: existing,
        };
      }

      const nowIso = new Date().toISOString();
      const prefix = requestKind === 'face_recovery' ? 'fcr' : 'dcr';
      const requestId = `${prefix}_${user.id}_${Date.now()}`;

      // Pre-fetch canonical Firestore user doc to ensure strict conformance with firestore.rules
      let canonicalName = user.name;
      let canonicalEmail = user.email;
      let currentDeviceId = user.deviceId;
      let currentDeviceModel = user.deviceModel;

      if (db) {
        try {
          const { doc, getDoc } = require('firebase/firestore');
          const userDocSnap = await getDoc(doc(db, 'users', user.id));
          if (userDocSnap.exists()) {
            const data = userDocSnap.data();
            if (data.name) canonicalName = data.name;
            if (data.email) canonicalEmail = data.email;
            currentDeviceId = data.deviceId || undefined;
            currentDeviceModel = data.deviceModel || undefined;
          }
        } catch (fetchErr) {
          console.warn('[DeviceBindingService] Pre-fetch canonical user profile error:', fetchErr);
        }
      }

      const request: DeviceChangeRequest = {
        id: requestId,
        userId: user.id,
        userName: canonicalName,
        userEmail: canonicalEmail,
        ...(currentDeviceId ? { currentDeviceId } : {}),
        ...(currentDeviceModel ? { currentDeviceModel } : {}),
        newDeviceId: deviceInfo.installationId,
        newDevicePublicKey: deviceInfo.publicKey,
        newDeviceModel: deviceInfo.model,
        newDevicePlatform: deviceInfo.platform,
        requestKind,
        reason: cleanReason,
        status: 'pending',
        createdAt: nowIso,
      };

      // 1. Save to Cloud Firestore when initialized (atomic batch with admin activity notification for staff)
      if (db) {
        const { doc, setDoc, writeBatch, serverTimestamp } = require('firebase/firestore');
        const docRef = doc(db, 'device_change_requests', requestId);
        if (user.role !== 'admin') {
          if (typeof writeBatch !== 'function' || typeof serverTimestamp !== 'function') {
            throw new Error('Atomic Firestore batch support is unavailable.');
          }
          const eventType = requestKind === 'face_recovery' ? 'face_recovery_requested' : 'device_change_requested';
          const notifInput = {
            module: 'staff' as const,
            eventType,
            actorId: user.id,
            actorName: user.name,
            actorRole: user.role,
            recordId: requestId,
            title: requestKind === 'face_recovery' ? 'Face Recovery Request' : 'Device Change Request',
            description: `${user.name} submitted a ${requestKind === 'face_recovery' ? 'face recovery' : 'device binding change'} request.`,
          };
          const { buildAdminActivityNotificationPayload } = require('./adminActivityNotificationService');
          const actPayload = buildAdminActivityNotificationPayload(notifInput, serverTimestamp());
          const batch = writeBatch(db);
          batch.set(docRef, request);
          batch.set(doc(db, 'admin_activity_notifications', actPayload.id), actPayload);
          await batch.commit();
        } else {
          await setDoc(docRef, request);
        }
      }

      // 2. Save locally only after Firestore write succeeds (or in offline unit tests)
      await StorageService.saveDeviceChangeRequest(request);

      // 3. Log audit event
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'device_change_request' as any,
        status: 'pending' as any,
        notes: `Device replacement request submitted: "${cleanReason}". Target model: ${deviceInfo.model}`,
      });

      return {
        success: true,
        message:
          requestKind === 'face_recovery'
            ? 'Face recovery request submitted. You will be notified once the Administrator approves it.'
            : 'Device change request submitted. You will be notified once the Administrator approves it.',
        request,
      };
    } catch (error: any) {
      const errorCode = typeof error?.code === 'string' && error.code ? error.code : 'unknown';
      const rawMessage =
        typeof error?.message === 'string' && error.message
          ? error.message
          : 'Failed to submit device change request.';
      const userMessage =
        errorCode !== 'unknown' && !rawMessage.includes(errorCode)
          ? `${rawMessage} (${errorCode})`
          : rawMessage;

      console.warn('[DeviceBindingService] Request submission failed:', {
        code: errorCode,
        message: rawMessage,
        collection: 'device_change_requests',
        requestKind,
        userId: user.id,
      });
      return {
        success: false,
        message: userMessage,
        errorCode,
      };
    }
  }

  /**
   * Queries Cloud Firestore directly for any pending device_change_requests doc for this user
   * matching the requested kind ('device' or 'face_recovery').
   */
  private static async getFirestorePendingDeviceChangeRequest(
    userId: string,
    requestKind: 'device' | 'face_recovery' = 'device'
  ): Promise<DeviceChangeRequest | null> {
    const db = FirebaseService.getFirestore();
    if (!db) return null;
    try {
      const { collection, query, where, getDocs } = require('firebase/firestore');
      const colRef = collection(db, 'device_change_requests');
      const q = query(colRef, where('userId', '==', userId), where('status', '==', 'pending'));
      const snapshot = await getDocs(q);
      if (!snapshot.empty) {
        const docs = snapshot.docs.map((d: any) => ({ ...d.data(), id: d.id } as DeviceChangeRequest));
        const match = docs.find((r: DeviceChangeRequest) =>
          requestKind === 'face_recovery'
            ? this.isFaceRecoveryRequest(r)
            : !this.isFaceRecoveryRequest(r)
        );
        return match || null;
      }
      return null;
    } catch (dbErr) {
      console.warn('[DeviceBindingService] Firestore pending request query error:', dbErr);
      throw dbErr;
    }
  }

  /**
   * Checks whether the current device installation ID has an explicit rejected request in Firestore.
   */
  private static async getLatestRejectedRequestForDevice(
    userId: string,
    deviceId: string
  ): Promise<DeviceChangeRequest | null> {
    const db = FirebaseService.getFirestore();
    if (!db || !deviceId) return null;
    try {
      const { collection, query, where, getDocs } = require('firebase/firestore');
      const colRef = collection(db, 'device_change_requests');
      const q = query(
        colRef,
        where('userId', '==', userId),
        where('newDeviceId', '==', deviceId),
        where('status', '==', 'rejected')
      );
      const snapshot = await getDocs(q);
      if (snapshot.empty) return null;
      const docs = snapshot.docs
        .map((d: any) => ({ ...d.data(), id: d.id } as DeviceChangeRequest))
        .sort((a: DeviceChangeRequest, b: DeviceChangeRequest) =>
          (b.reviewedAt || b.createdAt || '').localeCompare(a.reviewedAt || a.createdAt || '')
        );
      return docs[0] || null;
    } catch {
      return null;
    }
  }

  /**
   * Retrieves any active pending device change (or face recovery) request for this user.
   */
  static async getPendingDeviceChangeRequest(
    userId: string,
    requestKind: 'device' | 'face_recovery' = 'device'
  ): Promise<DeviceChangeRequest | null> {
    const matchesKind = (r: DeviceChangeRequest) =>
      r.userId === userId &&
      r.status === 'pending' &&
      (requestKind === 'face_recovery'
        ? this.isFaceRecoveryRequest(r)
        : !this.isFaceRecoveryRequest(r));

    try {
      // 1. Try Firestore
      const db = FirebaseService.getFirestore();
      if (db) {
        try {
          const remotePending = await this.getFirestorePendingDeviceChangeRequest(userId, requestKind);
          if (remotePending) return remotePending;

          // Reconcile any local 'pending' request against its authoritative Firestore document
          const localList = await StorageService.getDeviceChangeRequests();
          const localPending = localList.find(matchesKind);
          if (localPending) {
            try {
              const { doc, getDoc } = require('firebase/firestore');
              const snap = await getDoc(doc(db, 'device_change_requests', localPending.id));
              if (snap.exists()) {
                const remoteData = { ...snap.data(), id: snap.id } as DeviceChangeRequest;
                await StorageService.saveDeviceChangeRequest(remoteData);
                if (remoteData.status === 'pending') return remoteData;
                return null;
              }
            } catch {
              // Fall through to local fallback if getDoc fails
            }
          }
        } catch (dbErr) {
          console.warn('[DeviceBindingService] Firestore query error, falling back to local:', dbErr);
        }
      }

      // 2. Local fallback
      const localList = await StorageService.getDeviceChangeRequests();
      const found = localList.find(matchesKind);
      return found || null;
    } catch (error) {
      console.warn('[DeviceBindingService] getPendingDeviceChangeRequest error:', error);
      return null;
    }
  }

  /**
   * Cancels a pending device change request (staff initiated).
   */
  static async cancelDeviceChangeRequest(requestId: string, _userId: string): Promise<boolean> {
    try {
      const db = FirebaseService.getFirestore();
      if (db) {
        try {
          const { doc, updateDoc } = require('firebase/firestore');
          const docRef = doc(db, 'device_change_requests', requestId);
          await updateDoc(docRef, { status: 'cancelled' });
        } catch (dbErr) {
          console.warn('[DeviceBindingService] Firestore cancel error:', dbErr);
        }
      }

      await StorageService.updateDeviceChangeRequestStatus(requestId, 'cancelled');
      return true;
    } catch (error) {
      console.warn('[DeviceBindingService] Cancel error:', error);
      return false;
    }
  }
}
