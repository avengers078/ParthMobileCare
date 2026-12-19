import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    getFirestore: jest.fn(() => null),
  },
}));

import { StorageService } from '../src/services/storageService';

describe('Orphan Lead Reconciliation (mergeCloudCollection with pruneDeleted)', () => {
  beforeEach(async () => {
    StorageService.clearMemoryCache();
    await AsyncStorage.clear();
  });

  it('prunes orphan leads deleted in Firestore while preserving _syncPending local leads', async () => {
    const orphanLead = {
      id: 'lead_1795951392261_l4fo1',
      customerName: 'Mukesh Sharma',
      phone: '9543451619',
      status: 'new',
      _syncedAt: '2026-11-29T11:23:12.273Z',
    };
    const pendingOfflineLead = {
      id: 'lead_offline_pending_1',
      customerName: 'Offline Customer',
      phone: '9999988888',
      status: 'new',
      _syncPending: true,
    };

    await AsyncStorage.setItem('@pmc_leads', JSON.stringify([orphanLead, pendingOfflineLead]));

    // Remote Firestore returns empty leads list for this staff member
    await StorageService.mergeCloudCollection('leads', [], true);

    const remaining = await StorageService.getLeads();
    expect(remaining.map(l => l.id)).toEqual(['lead_offline_pending_1']);
  });
});
