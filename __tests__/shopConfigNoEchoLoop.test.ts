import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn(async () => true),
    getFirestore: jest.fn(() => null),
    getAuth: jest.fn(() => null),
  },
}));

import { StorageService } from '../src/services/storageService';
import { FirestoreSyncService } from '../src/services/firestoreSync';
import { DEFAULT_SHOP_CONFIG } from '../src/constants';

describe('ShopConfig local caching vs cloud sync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    StorageService.clearMemoryCache();
  });

  it('cacheShopConfigLocally updates local cache without echoing setDoc back to Firestore', async () => {
    const syncSpy = jest.spyOn(FirestoreSyncService, 'syncDocument').mockResolvedValue(true);

    await StorageService.cacheShopConfigLocally({
      ...DEFAULT_SHOP_CONFIG,
      shopName: 'Parth Mobile Care Updated',
    });

    expect(syncSpy).not.toHaveBeenCalled();
    expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
    const cached = await StorageService.getShopConfig();
    expect(cached.shopName).toBe('Parth Mobile Care Updated');

    syncSpy.mockRestore();
  });

  it('mergeCloudCollection for shop_config updates memoryCache without echoing to Firestore', async () => {
    const syncSpy = jest.spyOn(FirestoreSyncService, 'syncDocument').mockResolvedValue(true);

    await StorageService.mergeCloudCollection('shop_config', [
      {
        ...DEFAULT_SHOP_CONFIG,
        id: 'main_store',
        shopName: 'Parth Cloud Store',
      },
    ]);

    expect(syncSpy).not.toHaveBeenCalled();
    const cached = await StorageService.getShopConfig();
    expect(cached.shopName).toBe('Parth Cloud Store');

    syncSpy.mockRestore();
  });
});
