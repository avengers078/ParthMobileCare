import AsyncStorage from '@react-native-async-storage/async-storage';
import * as fs from 'fs';
import * as path from 'path';

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn().mockResolvedValue(true),
    getAuth: jest.fn(() => ({ currentUser: null })),
    getFirestore: jest.fn(() => ({})),
    getStorage: jest.fn(() => ({})),
  },
}));

import { StorageService } from '../src/services/storageService';
import { User } from '../src/types';

describe('Authentication & Seed Security Verification (BUG-02 & BUG-05)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    StorageService.clearMemoryCache();
    await AsyncStorage.clear();
  });

  it('does not expose seedInitialDataIfNeeded auto-login or hardcoded admin user', () => {
    expect((StorageService as any).seedInitialDataIfNeeded).toBeUndefined();
  });

  it('returns null for getCurrentUser on fresh app storage (no auto-login)', async () => {
    const user = await StorageService.getCurrentUser();
    expect(user).toBeNull();
  });

  it('restores and clears legitimate authenticated user sessions properly', async () => {
    const validUser: User = {
      id: 'usr_real_1',
      name: 'Verified Staff',
      email: 'verified@parthmobile.com',
      phone: '9876543210',
      role: 'staff',
      designation: 'Sales Executive',
      joinedDate: '2026-11-01',
      basicSalary: 20000,
      monthlyTarget: 150000,
      isActive: true,
    };

    await StorageService.setCurrentUser(validUser);
    StorageService.clearMemoryCache();

    const restored = await StorageService.getCurrentUser();
    expect(restored?.id).toBe('usr_real_1');
    expect(restored?.role).toBe('staff');

    await StorageService.setCurrentUser(null);
    await StorageService.clearSensitiveUserData();
    const afterLogout = await StorageService.getCurrentUser();
    expect(afterLogout).toBeNull();
  });

  it('verifies android/app/build.gradle release build does not use signingConfigs.debug', () => {
    const gradlePath = path.resolve(__dirname, '../android/app/build.gradle');
    const gradleContent = fs.readFileSync(gradlePath, 'utf8');
    const releaseSection = gradleContent.match(/buildTypes\s*\{[\s\S]*?release\s*\{([\s\S]*?)\}/)?.[1] || '';
    expect(releaseSection).toContain('signingConfig signingConfigs.release');
    expect(releaseSection).not.toContain('signingConfigs.debug');
    expect(gradleContent).toContain('PMC_UPLOAD_STORE_FILE');
  });
});
