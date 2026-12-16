jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: { auth: {}, db: {}, storage: {} },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { StorageService } from '../src/services/storageService';
import { FIRESTORE_COLLECTIONS, FirestoreSyncService } from '../src/services/firestoreSync';

describe('Staff Mobile App Price Catalog Security & MOP-Only Visibility', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    (StorageService as any).memoryCache?.clear?.();
  });

  it('strips nlcOldPrice and purchasePrice from getPriceList() when user is Staff', async () => {
    const userSpy = jest.spyOn(StorageService, 'getCurrentUser').mockResolvedValue({
      id: 'staff_1',
      name: 'Staff Member',
      email: 'staff@example.com',
      phone: '9876543210',
      role: 'staff',
      isActive: true,
      joinedDate: '2026-01-01',
    } as any);

    await AsyncStorage.setItem(
      '@pmc_price_list',
      JSON.stringify([
        {
          id: 'price_iphone_13',
          itemModel: 'APPLE:IPHONE 13 128 BLUE:MOBILES',
          mopOldPrice: 46400,
          nlcOldPrice: 45144,
          purchasePrice: 45144,
          sellingPrice: 46400,
          updatedAt: '2026-12-16T00:00:00.000Z',
        },
      ])
    );
    (StorageService as any).memoryCache?.clear?.();

    const list = await StorageService.getPriceList();
    expect(list).toHaveLength(1);
    expect(list[0].itemModel).toBe('APPLE:IPHONE 13 128 BLUE:MOBILES');
    expect(list[0].mopOldPrice).toBe(46400);
    expect((list[0] as any).nlcOldPrice).toBeUndefined();
    expect((list[0] as any).purchasePrice).toBeUndefined();

    userSpy.mockRestore();
  });

  it('pulls mobile_prices_public (never mobile_prices) for Staff users', async () => {
    const spyPull = jest
      .spyOn(FirestoreSyncService, 'pullCollectionAndMerge')
      .mockResolvedValue(1);
    const spyQuery = jest
      .spyOn(FirestoreSyncService, 'fetchCollectionWithQuery')
      .mockResolvedValue([]);

    await (FirestoreSyncService as any)._executePullAllCloudToLocal({
      id: 'staff_1',
      role: 'staff',
    });

    const pulledCollections = spyPull.mock.calls.map((c: any[]) => c[0]);
    expect(pulledCollections).toContain(FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC);
    expect(pulledCollections).not.toContain(FIRESTORE_COLLECTIONS.MOBILE_PRICES);

    spyPull.mockRestore();
    spyQuery.mockRestore();
  });
});
