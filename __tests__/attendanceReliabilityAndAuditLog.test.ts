import AsyncStorage from '@react-native-async-storage/async-storage';
import { PermissionsAndroid, Platform } from 'react-native';

const mockSyncDoc = jest.fn().mockResolvedValue(true);

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    getFirestore: jest.fn(() => ({ _mockDb: true })),
  },
}));

jest.mock('../src/services/firestoreSync', () => ({
  FIRESTORE_COLLECTIONS: {
    ATTENDANCE: 'attendance',
    USERS: 'users',
    SHOP_CONFIG: 'shop_config',
    LEADS: 'leads',
    MOBILE_PRICES: 'mobile_prices',
    SECOND_HAND_PURCHASES: 'second_hand_purchases',
    SECOND_HAND_SALES: 'second_hand_sales',
    SALES_TARGETS: 'sales_targets',
    SALARY_SLIPS: 'salary_slips',
    NOTIFICATIONS: 'notifications',
    BRANCHES: 'branches',
  },
  FirestoreSyncService: {
    syncDocument: (...args: any[]) => mockSyncDoc(...args),
    fetchBranches: jest.fn(),
  },
}));

jest.mock('../src/services/deviceBindingService', () => ({
  DeviceBindingService: {
    checkDeviceStatus: jest.fn().mockResolvedValue({
      canPunch: true,
      status: 'APPROVED',
      currentDeviceId: 'dev_test_1',
    }),
  },
}));

jest.mock('../src/services/faceRecognitionService', () => ({
  FaceRecognitionService: {
    getBiometricEnrollmentStatus: jest.fn().mockResolvedValue({
      canVerify: true,
      state: 'ENROLLED_AND_READY',
    }),
    validateVerificationToken: jest.fn().mockResolvedValue({ valid: true }),
    consumeVerificationToken: jest.fn().mockResolvedValue({
      valid: true,
      token: {
        tokenId: 'tok_1',
        userId: 'staff_1',
        action: 'punch_in',
        similarityScore: 0.92,
        livenessScore: 0.95,
      },
    }),
  },
}));

import { AttendanceService } from '../src/services/attendanceService';
import { LocationService } from '../src/services/locationService';
import { StorageService } from '../src/services/storageService';
import { DEFAULT_SHOP_CONFIG } from '../src/constants';
import { User } from '../src/types';
import { FirestoreSyncService } from '../src/services/firestoreSync';
import { SecureKV } from '../node_modules/react-native-offline-face-auth/src/secure/secureKv';

describe('Permanent Attendance Reliability & Offline Audit Log Hardening', () => {
  const mockUser: User = {
    id: 'staff_1',
    name: 'Iron Man',
    email: 'ironman@parthmobile.com',
    phone: '9876543210',
    role: 'staff',
    designation: 'Sales Exec',
    joinedDate: '2026-11-29',
    branchId: 'branch_1',
    basicSalary: 20000,
    monthlyTarget: 200000,
    isActive: true,
    deviceId: 'dev_test_1',
    deviceBindingStatus: 'approved',
    faceEnrollmentStatus: 'approved',
    hasFaceRegistered: true,
  };

  const validCoords = {
    latitude: DEFAULT_SHOP_CONFIG.latitude,
    longitude: DEFAULT_SHOP_CONFIG.longitude,
    accuracy: 10,
    timestamp: Date.now(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    StorageService.clearMemoryCache();
    await AsyncStorage.clear();
    mockSyncDoc.mockResolvedValue(true);
    jest.spyOn(FirestoreSyncService, 'fetchBranches').mockResolvedValue([
      {
        id: 'branch_1',
        branchName: 'Main Branch',
        completeAddress: 'Shop 1',
        city: 'Ahmedabad',
        state: 'Gujarat',
        pinCode: '380001',
        latitude: DEFAULT_SHOP_CONFIG.latitude,
        longitude: DEFAULT_SHOP_CONFIG.longitude,
        allowedRadiusMeters: DEFAULT_SHOP_CONFIG.allowedRadiusMeters,
        isActive: true,
      },
    ]);
  });

  it('does NOT return success and rolls back local state when Firestore rejects Punch In with permission-denied', async () => {
    mockSyncDoc.mockRejectedValueOnce({
      code: 'permission-denied',
      message: 'Missing or insufficient permissions.',
    });

    const res = await AttendanceService.punchIn(
      mockUser,
      { ...DEFAULT_SHOP_CONFIG, openingTime: '00:00', closingTime: '23:59' },
      validCoords,
      {
        tokenId: 'tok_1',
        userId: 'staff_1',
        action: 'punch_in',
        verified: true,
        similarityScore: 0.92,
        livenessScore: 0.95,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        signature: 'sig',
        facePhotoStoragePath: 'attendance_face_photos/staff_1/test_photo.jpg',
      } as any
    );

    expect(res.success).toBe(false);
    expect(res.message).toContain('permission-denied');
    const localRecords = await StorageService.getAttendanceRecords('staff_1');
    expect(localRecords).toHaveLength(0);
    const pendingOps = await StorageService.getPendingAttendanceOps();
    expect(pendingOps).toHaveLength(0);
  });

  it('queues Punch In for idempotent retry on network failure and syncs cleanly on reconnect', async () => {
    mockSyncDoc.mockRejectedValueOnce({
      code: 'unavailable',
      message: 'Network unavailable',
    });

    const res = await AttendanceService.punchIn(
      mockUser,
      { ...DEFAULT_SHOP_CONFIG, openingTime: '00:00', closingTime: '23:59' },
      validCoords,
      {
        tokenId: 'tok_1',
        userId: 'staff_1',
        action: 'punch_in',
        verified: true,
        similarityScore: 0.92,
        livenessScore: 0.95,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        signature: 'sig',
        facePhotoStoragePath: 'attendance_face_photos/staff_1/test_photo.jpg',
      } as any
    );

    expect(res.success).toBe(false);
    const pendingOps = await StorageService.getPendingAttendanceOps();
    expect(pendingOps).toHaveLength(1);
    expect(pendingOps[0].action).toBe('punch_in');

    // Reconnect: Firestore succeeds
    mockSyncDoc.mockResolvedValueOnce(true);
    const syncRes = await AttendanceService.syncPendingAttendanceOperations();
    expect(syncRes).toEqual({ synced: 1, failed: 0 });
    expect(await StorageService.getPendingAttendanceOps()).toHaveLength(0);
  });

  it('prevents Punch Out without an open Punch In session', async () => {
    const res = await AttendanceService.punchOut(
      mockUser,
      { ...DEFAULT_SHOP_CONFIG, openingTime: '00:00', closingTime: '23:59' },
      validCoords,
      {
        tokenId: 'tok_2',
        userId: 'staff_1',
        action: 'punch_out',
        verified: true,
        similarityScore: 0.92,
        livenessScore: 0.95,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        signature: 'sig',
        facePhotoStoragePath: 'attendance_face_photos/staff_1/test_photo.jpg',
      } as any
    );

    expect(res.success).toBe(false);
    expect(res.message).toMatch(/No Punch In record/i);
  });

  it('handles Android location permission permanently denied state cleanly', async () => {
    const origOs = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
    jest.spyOn(PermissionsAndroid, 'requestMultiple').mockResolvedValue({
      'android.permission.ACCESS_FINE_LOCATION': PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN,
      'android.permission.ACCESS_COARSE_LOCATION': PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN,
    } as any);

    const perm = await LocationService.requestLocationPermissions();
    expect(perm.granted).toBe(false);
    expect(perm.canAskAgain).toBe(false);
    expect(perm.message).toContain('Settings');

    Object.defineProperty(Platform, 'OS', { value: origOs, configurable: true });
  });

  it('SecureKV.open() hydrates encrypted entries using AsyncStorage v3 getMany() when multiGet is undefined', async () => {
    const origCrypto = (globalThis as any).crypto;
    (globalThis as any).crypto = {
      getRandomValues: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i++) arr[i] = (i * 17 + 5) & 0xff;
        return arr;
      },
    };
    const kvWriter = new SecureKV('audit', 'dGVzdC1rZXktMzItYnl0ZXMtdGVzdC1rZXk=');
    kvWriter.set('__head__', 'GENESIS');
    await new Promise<void>(resolve => setTimeout(resolve, 20));

    const origGetMany = (AsyncStorage as any).getMany;
    (AsyncStorage as any).getMany = jest.fn(async (keys: string[]) => {
      const entries = await Promise.all(keys.map(async k => [k, await AsyncStorage.getItem(k)] as const));
      return Object.fromEntries(entries);
    });

    try {
      // Confirm multiGet is absent on AsyncStorage v3 mock, only getMany exists
      expect((AsyncStorage as any).multiGet).toBeUndefined();
      expect(typeof (AsyncStorage as any).getMany).toBe('function');

      const kvReader = new SecureKV('audit', 'dGVzdC1rZXktMzItYnl0ZXMtdGVzdC1rZXk=');
      await expect(kvReader.open()).resolves.toBeUndefined();
      expect(kvReader.getString('__head__')).toBe('GENESIS');
      expect((AsyncStorage as any).getMany).toHaveBeenCalled();
    } finally {
      (AsyncStorage as any).getMany = origGetMany;
      (globalThis as any).crypto = origCrypto;
    }
  });
});
