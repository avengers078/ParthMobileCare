import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MobilePriceItem } from '../types';

describe('Mobile Price Catalog Primary + Staff Projection Synchronization', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  const sampleItem: MobilePriceItem = {
    id: 'price_iphone_15_128',
    itemModel: 'APPLE:IPHONE 15 128 BLACK:MOBILES',
    mopOldPrice: 74900,
    nlcOldPrice: 72739,
    brand: 'Apple',
    model: 'APPLE:IPHONE 15 128 BLACK:MOBILES',
    purchasePrice: 72739,
    sellingPrice: 74900,
    inStock: true,
    updatedAt: '2026-12-16T10:00:00.000Z',
    priceHistory: [],
  };

  it('saveMobilePrice returns publicSyncStatus="synced" when atomic batch succeeds', async () => {
    const commitMock = vi.fn().mockResolvedValue(undefined);
    const setMock = vi.fn();

    vi.doMock('firebase/firestore', async () => {
      const actual = await vi.importActual<any>('firebase/firestore');
      return {
        ...actual,
        doc: vi.fn((_db: any, col: string, id: string) => ({ path: `${col}/${id}` })),
        writeBatch: vi.fn(() => ({
          set: setMock,
          delete: vi.fn(),
          commit: commitMock,
        })),
      };
    });

    const { ApiService } = await import('../services/api');
    const res = await ApiService.saveMobilePrice(sampleItem);

    expect(res.primaryCount).toBe(1);
    expect(res.publicSyncStatus).toBe('synced');
    expect(res.publicSyncedCount).toBe(1);
    expect(res.publicFailedIds).toEqual([]);
    expect(setMock).toHaveBeenCalledTimes(2);
    // Ensure NLC is NOT in the mobile_prices_public payload
    const publicCallPayload = setMock.mock.calls[1][1];
    expect(publicCallPayload).not.toHaveProperty('nlcOldPrice');
    expect(publicCallPayload).not.toHaveProperty('purchasePrice');
    expect(publicCallPayload.mopOldPrice).toBe(74900);
  });

  it('saveMobilePrice preserves primary write and reports publicSyncStatus="failed" when projection fails', async () => {
    const permErr = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });

    vi.doMock('firebase/firestore', async () => {
      const actual = await vi.importActual<any>('firebase/firestore');
      return {
        ...actual,
        doc: vi.fn((_db: any, col: string, id: string) => ({ col, id })),
        writeBatch: vi.fn(() => ({
          set: vi.fn(),
          delete: vi.fn(),
          commit: vi.fn().mockRejectedValue(permErr),
        })),
        setDoc: vi.fn((ref: { col: string }) => {
          if (ref.col === 'mobile_prices_public') return Promise.reject(permErr);
          return Promise.resolve();
        }),
      };
    });

    const { ApiService } = await import('../services/api');
    const res = await ApiService.saveMobilePrice(sampleItem);

    expect(res.primaryCount).toBe(1);
    expect(res.publicSyncStatus).toBe('failed');
    expect(res.publicSyncedCount).toBe(0);
    expect(res.publicFailedIds).toEqual([sampleItem.id]);
    expect(res.publicSyncErrorCode).toBe('permission-denied');
  });

  it('deleteMobilePrice preserves primary delete and reports publicSyncStatus="failed" when projection delete fails', async () => {
    const permErr = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });

    vi.doMock('firebase/firestore', async () => {
      const actual = await vi.importActual<any>('firebase/firestore');
      return {
        ...actual,
        doc: vi.fn((_db: any, col: string, id: string) => ({ col, id })),
        writeBatch: vi.fn(() => ({
          set: vi.fn(),
          delete: vi.fn(),
          commit: vi.fn().mockRejectedValue(permErr),
        })),
        deleteDoc: vi.fn((ref: { col: string }) => {
          if (ref.col === 'mobile_prices_public') return Promise.reject(permErr);
          return Promise.resolve();
        }),
      };
    });

    const { ApiService } = await import('../services/api');
    const res = await ApiService.deleteMobilePrice(sampleItem.id);

    expect(res.primaryCount).toBe(1);
    expect(res.publicSyncStatus).toBe('failed');
    expect(res.publicFailedIds).toEqual([sampleItem.id]);
    expect(res.publicSyncErrorCode).toBe('permission-denied');
  });

  it('reconcilePublicPriceCatalog retries failed upserts and deletes idempotently by deterministic ID', async () => {
    const setDocMock = vi.fn().mockResolvedValue(undefined);
    const deleteDocMock = vi.fn().mockResolvedValue(undefined);

    vi.doMock('firebase/firestore', async () => {
      const actual = await vi.importActual<any>('firebase/firestore');
      return {
        ...actual,
        doc: vi.fn((_db: any, col: string, id: string) => ({ col, id })),
        setDoc: setDocMock,
        deleteDoc: deleteDocMock,
      };
    });

    const { ApiService } = await import('../services/api');
    const res = await ApiService.reconcilePublicPriceCatalog([sampleItem], ['deleted_old_id']);

    expect(res.publicFailedIds).toEqual([]);
    expect(res.publicSyncedCount).toBe(2);
    expect(setDocMock).toHaveBeenCalledTimes(1);
    expect(setDocMock.mock.calls[0][2]).toEqual({ merge: true });
    expect(deleteDocMock).toHaveBeenCalledTimes(1);
  });

  it('getPublicPriceCatalogDiff detects missing, outdated, and orphaned projections cleanly', async () => {
    const secondItem: MobilePriceItem = {
      ...sampleItem,
      id: 'price_missing',
      itemModel: 'APPLE:IPHONE 13 128 BLUE:MOBILES',
      mopOldPrice: 46400,
    };

    vi.doMock('firebase/firestore', async () => {
      const actual = await vi.importActual<any>('firebase/firestore');
      return {
        ...actual,
        collection: vi.fn((_db: any, col: string) => ({ col })),
        query: vi.fn((ref: any) => ref),
        orderBy: vi.fn(),
        limit: vi.fn(),
        documentId: vi.fn(),
        getDocs: vi.fn().mockResolvedValue({
          docs: [
            {
              id: sampleItem.id,
              data: () => ({
                id: sampleItem.id,
                itemModel: sampleItem.itemModel,
                mopOldPrice: 70000, // outdated vs 74900
                inStock: true,
                updatedAt: '2026-12-01T00:00:00.000Z',
              }),
            },
            {
              id: 'orphaned_deleted_id',
              data: () => ({
                id: 'orphaned_deleted_id',
                itemModel: 'OLD DELETED MODEL',
                mopOldPrice: 10000,
                updatedAt: '2026-12-01T00:00:00.000Z',
              }),
            },
          ],
        }),
      };
    });

    const { ApiService } = await import('../services/api');
    const diff = await ApiService.getPublicPriceCatalogDiff([sampleItem, secondItem]);

    expect(diff.accessible).toBe(true);
    expect(diff.primaryCount).toBe(2);
    expect(diff.publicCount).toBe(2);
    expect(diff.missingPublicItems.map(i => i.id)).toEqual(['price_missing']);
    expect(diff.outdatedPublicItems.map(i => i.id)).toEqual([sampleItem.id]);
    expect(diff.orphanedPublicIds).toEqual(['orphaned_deleted_id']);
  });
});
