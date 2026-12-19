import { AttendanceRecord, Branch, GeoPoint, ShopConfig, User, FaceVerificationToken } from '../types';
import {
  calculateDistanceMeters,
  checkBusinessHours,
  calculateWorkingHours,
  isPunchInLate,
  isEarlyExit,
} from '../utils/geo';
import { getCurrentTimeString, getTodayDateString } from '../utils/format';
import { StorageService } from './storageService';
import { FaceRecognitionService } from './faceRecognitionService';
import { LocationService } from './locationService';
import { DeviceBindingService } from './deviceBindingService';
import { FirestoreSyncService } from './firestoreSync';
import { resolveAssignedBranchGeofence } from '../utils/staffValidation';

export interface PunchResult {
  success: boolean;
  message: string;
  record?: AttendanceRecord;
  currentDistanceMeters?: number;
  userCoords?: GeoPoint;
}

export class AttendanceService {
  /**
   * Request native runtime location permission on Android
   */
  static async requestLocationPermission(): Promise<boolean> {
    const status = await LocationService.requestLocationPermissions();
    return status.granted;
  }

  /**
   * Acquire live GPS position from device with multi-tier fallback (High Accuracy -> Network)
   */
  static async getCurrentPosition(options?: { freshOnly?: boolean; timeoutMs?: number }): Promise<GeoPoint> {
    return await LocationService.getCurrentLocation({
      requirePrecise: true,
      freshOnly: options?.freshOnly ?? false,
      maxAgeMs: options?.freshOnly ? 0 : 15000,
      timeoutMs: options?.timeoutMs ?? 15000,
      allowCachedFallback: !options?.freshOnly,
    });
  }

  private static async resolveBranchForAttendance(
    user: User,
    action: 'punch_in' | 'punch_out',
    providedBranches?: Branch[]
  ): Promise<
    | { valid: true; branch: Branch; coords: GeoPoint; allowedRadiusMeters: number }
    | { valid: false; message: string }
  > {
    if (!user.branchId || !user.branchId.trim()) {
      const msg = 'No store branch is assigned to your account. Please contact your administrator.';
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action,
        status: 'blocked',
        reason: msg,
      });
      return { valid: false, message: msg };
    }

    let branches: Branch[] = [];
    if (Array.isArray(providedBranches) && providedBranches.length > 0) {
      branches = providedBranches;
    } else {
      try {
        branches = (await FirestoreSyncService.fetchBranches(
          user.role === 'admin' ? undefined : { branchId: user.branchId }
        )) as Branch[];
      } catch {
        const msg = 'Unable to verify your assigned store branch. Check your internet connection and retry.';
        await StorageService.addAttendanceAuditLog({
          userId: user.id,
          userName: user.name,
          action,
          status: 'blocked',
          reason: msg,
        });
        return { valid: false, message: msg };
      }
    }

    const resolution = resolveAssignedBranchGeofence(user.branchId, branches);
    if (!resolution.valid) {
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action,
        status: 'blocked',
        reason: resolution.message,
      });
      return { valid: false, message: resolution.message };
    }

    return {
      valid: true,
      branch: resolution.branch,
      coords: resolution.coords,
      allowedRadiusMeters: resolution.allowedRadiusMeters,
    };
  }

  /**
   * Perform Punch In
   * Strictly enforces:
   * 1. Must have an active assigned branch with valid geofence coordinates
   * 2. Must be within assigned branch radius
   * 3. Must be within official business hours (after opening time)
   * 4. Must have valid cryptographic face recognition verification token
   */
  static async punchIn(
    user: User,
    shopConfig: ShopConfig,
    providedCoords?: GeoPoint,
    verificationToken?: FaceVerificationToken,
    providedBranches?: Branch[]
  ): Promise<PunchResult> {
    const today = getTodayDateString();
    const timeNow = getCurrentTimeString();

    // 1. User Account & Status Validation
    if (!user || !user.id) {
      return { success: false, message: 'Authentication required. No active session.' };
    }
    if (user.isActive === false) {
      const reason = 'Staff account is inactive or disabled. Attendance rejected.';
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_in',
        status: 'blocked',
        reason,
      });
      return { success: false, message: reason };
    }

    // 2. Business Hours Validation
    const hoursCheck = checkBusinessHours(
      shopConfig.openingTime,
      shopConfig.closingTime
    );

    if (!hoursCheck.canPunchIn) {
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_in',
        status: 'blocked',
        reason: hoursCheck.message,
      });
      return {
        success: false,
        message: hoursCheck.message,
      };
    }

    // 3. Assigned Branch Geofence Resolution & Real-Time GPS Geo-Fencing
    const branchCheck = await this.resolveBranchForAttendance(user, 'punch_in', providedBranches);
    if (!branchCheck.valid) {
      return { success: false, message: branchCheck.message };
    }

    let coords: GeoPoint;
    try {
      coords = providedCoords || (await this.getCurrentPosition());
    } catch (gpsError: any) {
      const errorMsg = gpsError?.message || 'Could not acquire GPS position for punch in.';
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_in',
        status: 'blocked',
        reason: errorMsg,
      });
      return {
        success: false,
        message: `GPS check required: ${errorMsg}`,
      };
    }

    const branchCoords: GeoPoint = branchCheck.coords;
    const allowedRadius = branchCheck.allowedRadiusMeters;

    const distance = calculateDistanceMeters(coords, branchCoords);
    const accuracyTolerance = coords.accuracy ? Math.min(Math.max(coords.accuracy * 0.4, 0), 20) : 10;
    const effectiveRadius = allowedRadius + accuracyTolerance;

    if (distance > effectiveRadius) {
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_in',
        status: 'blocked',
        reason: `Branch geofence violation at ${branchCheck.branch.branchName} (${distance.toFixed(1)}m > ${allowedRadius}m + ${accuracyTolerance.toFixed(1)}m tol)`,
        distanceMeters: distance,
      });
      return {
        success: false,
        currentDistanceMeters: distance,
        message: `You are outside your assigned branch (${branchCheck.branch.branchName}) geofence. Please reach the branch location and refresh GPS.`,
      };
    }

    // 4. Biometric Face Enrollment & Admin Approval Validation
    const bioStatus = await FaceRecognitionService.getBiometricEnrollmentStatus(user);
    if (!bioStatus.canVerify) {
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_in',
        status: 'blocked',
        reason: bioStatus.message,
      });
      return { success: false, message: bioStatus.message };
    }

    // 5. Cryptographic Server-Side Face Recognition Token Validation
    const tokenValidation = await FaceRecognitionService.validateVerificationToken(
      verificationToken,
      user.id,
      'punch_in'
    );

    if (!tokenValidation.valid) {
      await StorageService.recordVerificationFailure(user.id, tokenValidation.reason || 'Face verification failed.');
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_in',
        status: 'failed',
        reason: tokenValidation.reason,
        similarityScore: verificationToken?.similarityScore,
        livenessScore: verificationToken?.livenessScore,
        distanceMeters: distance,
      });
      return {
        success: false,
        currentDistanceMeters: distance,
        userCoords: coords,
        message: tokenValidation.reason || 'Face verification failed.',
      };
    }

    const photoRef = verificationToken?.facePhotoStoragePath || '';
    const hasValidPhotoRef =
      photoRef.startsWith(`attendance_face_photos/${user.id}/`) ||
      photoRef.startsWith(`cloudinary_auth:parth_mobile_care/attendance_private/${user.id}/`);
    if (!hasValidPhotoRef) {
      return { success: false, message: 'Attendance photo is missing. Please complete face verification and photo capture again.' };
    }

    // Single-use token consumption
    await StorageService.consumeVerificationToken(verificationToken!.tokenId);
    await StorageService.resetVerificationFailures(user.id);

    // 6. Attendance State Transition: Check existing today's record
    const existingRecords = await StorageService.getAttendanceRecords(user.id);
    const todayRecord = existingRecords.find(r => r.date === today);

    if (todayRecord && todayRecord.punchInTime) {
      return {
        success: false,
        message: `You have already punched in today at ${todayRecord.punchInTime}.`,
        record: todayRecord,
      };
    }

    // 7. Hardware Device Binding Validation
    const deviceCheck = await DeviceBindingService.checkDeviceStatus(user);
    if (!deviceCheck.canPunch) {
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_in',
        status: 'blocked',
        reason: deviceCheck.message,
      });
      return { success: false, message: deviceCheck.message };
    }

    // 8. Late Arrival Check
    const isLate = isPunchInLate(timeNow, shopConfig.openingTime, 15);

    const newRecord: AttendanceRecord = {
      id: `att_${user.id}_${today}`,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      date: today,
      timestamp: new Date().toISOString(),
      punchInTime: timeNow,
      punchInCoords: {
        latitude: coords.latitude,
        longitude: coords.longitude,
        distanceMeters: distance,
        accuracyMeters: coords.accuracy,
        timestamp: new Date().toISOString(),
        isMocked: coords.isMocked,
      },
      status: isLate ? 'late' : 'present',
      totalHours: 0,
      isLate,
      isEarlyExit: false,
      verificationMethod: 'face_recognition',
      faceVerificationScore: verificationToken?.similarityScore,
      faceLivenessScore: verificationToken?.livenessScore,
      faceVerificationTokenId: verificationToken?.tokenId,
      punchInFacePhotoPath: verificationToken?.facePhotoStoragePath,
      facePhotoReviewStatus: verificationToken?.facePhotoStoragePath ? 'pending' : undefined,
      deviceId: deviceCheck.currentDeviceId,
      branchId: branchCheck.branch.id,
      branchName: branchCheck.branch.branchName,
    };

    const operationId = `op_in_${user.id}_${today}_${Date.now()}`;
    try {
      await StorageService.saveAttendanceRecord(newRecord);
      await StorageService.removePendingAttendanceOp(operationId).catch(() => {});
    } catch (syncErr: any) {
      const errCode = String(syncErr?.code || '');
      const errMsg = String(syncErr?.message || '');
      const isAuthOrPerm =
        errCode === 'permission-denied' ||
        errCode === 'unauthenticated' ||
        errCode.startsWith('auth/') ||
        /permission|unauthenticated/i.test(errMsg);
      if (!isAuthOrPerm) {
        await StorageService.enqueuePendingAttendanceOp({
          operationId,
          recordId: newRecord.id,
          action: 'punch_in',
          record: newRecord,
          lastErrorCode: errCode || 'network_or_write_error',
          lastErrorMessage: errMsg.slice(0, 200),
        }).catch(() => {});
      }
      return {
        success: false,
        message: syncErr?.message || 'Could not save Punch In to server. Please retry.',
      };
    }

    await StorageService.addAttendanceAuditLog({
      userId: user.id,
      userName: user.name,
      action: 'punch_in',
      status: 'success',
      similarityScore: verificationToken?.similarityScore,
      livenessScore: verificationToken?.livenessScore,
      distanceMeters: distance,
      notes: `Punch In Verified via Face Recognition at ${timeNow}`,
    });

    await StorageService.addNotification({
      userId: user.id,
      title: 'Punch In Recorded',
      body: `Punched in with Face Recognition at ${timeNow} (${distance.toFixed(1)}m from shop). Status: ${
        isLate ? 'Late Arrival' : 'On Time'
      }`,
      type: 'attendance',
      relatedId: newRecord.id,
    });

    return {
      success: true,
      message: `Punch In successful at ${timeNow}! (${distance.toFixed(1)}m from shop)`,
      record: newRecord,
      currentDistanceMeters: distance,
      userCoords: coords,
    };
  }

  /**
   * Perform Punch Out
   * Strictly enforces:
   * 1. Must have already punched in
   * 2. Must be within shop radius
   * 3. Must be before closing time
   * 4. Must have valid cryptographic face recognition verification token
   */
  static async punchOut(
    user: User,
    shopConfig: ShopConfig,
    providedCoords?: GeoPoint,
    verificationToken?: FaceVerificationToken,
    providedBranches?: Branch[]
  ): Promise<PunchResult> {
    const today = getTodayDateString();
    const timeNow = getCurrentTimeString();

    // 1. User Account & Status Validation
    if (!user || !user.id) {
      return { success: false, message: 'Authentication required. No active session.' };
    }
    if (user.isActive === false) {
      const reason = 'Staff account is inactive or disabled. Attendance rejected.';
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_out',
        status: 'blocked',
        reason,
      });
      return { success: false, message: reason };
    }

    // 2. Business Hours Validation
    const hoursCheck = checkBusinessHours(
      shopConfig.openingTime,
      shopConfig.closingTime
    );

    if (!hoursCheck.canPunchOut) {
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_out',
        status: 'blocked',
        reason: hoursCheck.message,
      });
      return {
        success: false,
        message: hoursCheck.message,
      };
    }

    // 3. Attendance State Transition: Fetch today's punch in
    const existingRecords = await StorageService.getAttendanceRecords(user.id);
    const todayRecord = existingRecords.find(r => r.date === today);

    if (!todayRecord || !todayRecord.punchInTime) {
      return {
        success: false,
        message: 'No Punch In record found for today. You must Punch In first.',
      };
    }

    if (todayRecord.punchOutTime) {
      return {
        success: false,
        message: `You have already punched out today at ${todayRecord.punchOutTime}.`,
        record: todayRecord,
      };
    }

    // 4. Assigned Branch Geofence Resolution & Real-Time GPS Geo-Fencing
    const branchCheck = await this.resolveBranchForAttendance(user, 'punch_out', providedBranches);
    if (!branchCheck.valid) {
      return { success: false, message: branchCheck.message };
    }

    let coords: GeoPoint;
    try {
      coords = providedCoords || (await this.getCurrentPosition());
    } catch (gpsError: any) {
      const errorMsg = gpsError?.message || 'Could not acquire GPS position for punch out.';
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_out',
        status: 'blocked',
        reason: errorMsg,
      });
      return {
        success: false,
        message: `GPS check required: ${errorMsg}`,
      };
    }

    const branchCoords: GeoPoint = branchCheck.coords;
    const allowedRadius = branchCheck.allowedRadiusMeters;

    const distance = calculateDistanceMeters(coords, branchCoords);
    const accuracyTolerance = coords.accuracy ? Math.min(Math.max(coords.accuracy * 0.4, 0), 20) : 10;
    const effectiveRadius = allowedRadius + accuracyTolerance;

    if (distance > effectiveRadius) {
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_out',
        status: 'blocked',
        reason: `Branch geofence violation at ${branchCheck.branch.branchName} (${distance.toFixed(1)}m > ${allowedRadius}m + ${accuracyTolerance.toFixed(1)}m tol)`,
        distanceMeters: distance,
      });
      return {
        success: false,
        currentDistanceMeters: distance,
        message: `You are outside your assigned branch (${branchCheck.branch.branchName}) geofence. Please reach the branch location and refresh GPS.`,
      };
    }

    // 5. Biometric Face Enrollment & Admin Approval Validation
    const bioStatus = await FaceRecognitionService.getBiometricEnrollmentStatus(user);
    if (!bioStatus.canVerify) {
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_out',
        status: 'blocked',
        reason: bioStatus.message,
      });
      return { success: false, message: bioStatus.message };
    }

    // 6. Cryptographic Server-Side Face Recognition Token Validation
    const tokenValidation = await FaceRecognitionService.validateVerificationToken(
      verificationToken,
      user.id,
      'punch_out'
    );

    if (!tokenValidation.valid) {
      await StorageService.recordVerificationFailure(user.id, tokenValidation.reason || 'Face verification failed.');
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_out',
        status: 'failed',
        reason: tokenValidation.reason,
        similarityScore: verificationToken?.similarityScore,
        livenessScore: verificationToken?.livenessScore,
        distanceMeters: distance,
      });
      return {
        success: false,
        currentDistanceMeters: distance,
        userCoords: coords,
        message: tokenValidation.reason || 'Face verification failed.',
      };
    }

    const photoRef = verificationToken?.facePhotoStoragePath || '';
    const hasValidPhotoRef =
      photoRef.startsWith(`attendance_face_photos/${user.id}/`) ||
      photoRef.startsWith(`cloudinary_auth:parth_mobile_care/attendance_private/${user.id}/`);
    if (!hasValidPhotoRef) {
      return { success: false, message: 'Attendance photo is missing. Please complete face verification and photo capture again.' };
    }

    // Single-use token consumption
    await StorageService.consumeVerificationToken(verificationToken!.tokenId);
    await StorageService.resetVerificationFailures(user.id);

    // 7. Hardware Device Binding Validation
    const deviceCheck = await DeviceBindingService.checkDeviceStatus(user);
    if (!deviceCheck.canPunch) {
      await StorageService.addAttendanceAuditLog({
        userId: user.id,
        userName: user.name,
        action: 'punch_out',
        status: 'blocked',
        reason: deviceCheck.message,
      });
      return { success: false, message: deviceCheck.message };
    }

    // 8. Calculate working hours & sequence verification
    const workingHours = calculateWorkingHours(todayRecord.punchInTime, timeNow);
    const early = isEarlyExit(timeNow, shopConfig.closingTime, 30);

    const updatedRecord: AttendanceRecord = {
      ...todayRecord,
      timestamp: new Date().toISOString(),
      punchOutTime: timeNow,
      punchOutCoords: {
        latitude: coords.latitude,
        longitude: coords.longitude,
        distanceMeters: distance,
        accuracyMeters: coords.accuracy,
        timestamp: new Date().toISOString(),
        isMocked: coords.isMocked,
      },
      totalHours: workingHours,
      isEarlyExit: early,
      status: workingHours < 4 ? 'half_day' : todayRecord.status,
      // Strictly preserve immutable punch-in biometric metadata so Firestore update affectedKeys() check succeeds
      verificationMethod: todayRecord.verificationMethod || 'face_recognition',
      faceVerificationScore: todayRecord.faceVerificationScore,
      faceLivenessScore: todayRecord.faceLivenessScore,
      faceVerificationTokenId: todayRecord.faceVerificationTokenId,
      punchOutFacePhotoPath: verificationToken?.facePhotoStoragePath,
      facePhotoReviewStatus: verificationToken?.facePhotoStoragePath ? 'pending' : todayRecord.facePhotoReviewStatus,
      deviceId: todayRecord.deviceId || deviceCheck.currentDeviceId,
      ...(todayRecord.branchId ? { branchId: todayRecord.branchId } : {}),
      ...(todayRecord.branchName ? { branchName: todayRecord.branchName } : {}),
    };

    const operationId = `op_out_${user.id}_${today}_${Date.now()}`;
    try {
      await StorageService.saveAttendanceRecord(updatedRecord);
      await StorageService.removePendingAttendanceOp(operationId).catch(() => {});
    } catch (syncErr: any) {
      const errCode = String(syncErr?.code || '');
      const errMsg = String(syncErr?.message || '');
      const isAuthOrPerm =
        errCode === 'permission-denied' ||
        errCode === 'unauthenticated' ||
        errCode.startsWith('auth/') ||
        /permission|unauthenticated/i.test(errMsg);
      if (!isAuthOrPerm) {
        await StorageService.enqueuePendingAttendanceOp({
          operationId,
          recordId: updatedRecord.id,
          action: 'punch_out',
          record: updatedRecord,
          lastErrorCode: errCode || 'network_or_write_error',
          lastErrorMessage: errMsg.slice(0, 200),
        }).catch(() => {});
      }
      return {
        success: false,
        message: syncErr?.message || 'Could not save Punch Out to server. Please retry.',
      };
    }

    await StorageService.addAttendanceAuditLog({
      userId: user.id,
      userName: user.name,
      action: 'punch_out',
      status: 'success',
      similarityScore: verificationToken?.similarityScore,
      livenessScore: verificationToken?.livenessScore,
      distanceMeters: distance,
      notes: `Punch Out Verified via Face Recognition at ${timeNow}. Hours: ${workingHours}`,
    });

    await StorageService.addNotification({
      userId: user.id,
      title: 'Punch Out Recorded',
      body: `Punched out with Face Recognition at ${timeNow}. Total working time: ${workingHours} hrs.`,
      type: 'attendance',
      relatedId: updatedRecord.id,
    });

    return {
      success: true,
      message: `Punch Out recorded successfully! Worked: ${workingHours} hours.`,
      record: updatedRecord,
      currentDistanceMeters: distance,
      userCoords: coords,
    };
  }

  private static pendingSyncPromise: Promise<{ synced: number; failed: number }> | null = null;

  /**
   * Idempotently retries any locally queued attendance operations after network recovery.
   * Concurrent calls share one active sync pass so operations are never double-processed.
   */
  static async syncPendingAttendanceOperations(): Promise<{ synced: number; failed: number }> {
    if (this.pendingSyncPromise) {
      return this.pendingSyncPromise;
    }
    this.pendingSyncPromise = (async () => {
      const ops = await StorageService.getPendingAttendanceOps();
      if (ops.length === 0) return { synced: 0, failed: 0 };
      let synced = 0;
      let failed = 0;
      for (const op of ops) {
        try {
          await StorageService.saveAttendanceRecord(op.record);
          await StorageService.removePendingAttendanceOp(op.operationId);
          synced += 1;
        } catch (err: any) {
          failed += 1;
          await StorageService.enqueuePendingAttendanceOp({
            operationId: op.operationId,
            recordId: op.recordId,
            action: op.action,
            record: op.record,
            lastErrorCode: String(err?.code || 'sync_retry_failed'),
            lastErrorMessage: String(err?.message || '').slice(0, 200),
          }).catch(() => {});
        }
      }
      return { synced, failed };
    })();
    try {
      return await this.pendingSyncPromise;
    } finally {
      this.pendingSyncPromise = null;
    }
  }

  /**
   * Get attendance statistics for a given user or all users
   */
  static async getAttendanceStats(
    userId?: string,
    monthKey: string = getTodayDateString().substring(0, 7)
  ) {
    const records = await StorageService.getAttendanceRecords(userId);
    const monthRecords = records.filter(r => r.date.startsWith(monthKey));

    const totalDays = monthRecords.length;
    const presentCount = monthRecords.filter(r => r.status === 'present').length;
    const lateCount = monthRecords.filter(r => r.isLate).length;
    const halfDayCount = monthRecords.filter(r => r.status === 'half_day').length;
    const earlyExitCount = monthRecords.filter(r => r.isEarlyExit).length;
    const totalWorkingHours = monthRecords.reduce((acc, r) => acc + (r.totalHours || 0), 0);

    return {
      monthKey,
      totalDays,
      presentCount,
      lateCount,
      halfDayCount,
      earlyExitCount,
      totalWorkingHours: Math.round(totalWorkingHours * 10) / 10,
      records: monthRecords,
    };
  }
}
