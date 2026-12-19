import { describe, it, expect, vi, beforeEach } from 'vitest';

const batchOps: Array<{ type: string; path: string; data: any }> = [];
const commitMock = vi.fn().mockResolvedValue(undefined);
const getDocMock = vi.fn();
const getDocsMock = vi.fn();
const onSnapshotMock = vi.fn();
const collectionGroupMock = vi.fn((_db: any, name: string) => ({ __collectionGroup: name }));

vi.mock('../services/firebase', () => ({
  db: {},
  auth: { currentUser: { uid: 'admin_1', email: 'admin@parthmobile.com' } },
  FIRESTORE_COLLECTIONS: {
    SECOND_HAND_PURCHASES: 'second_hand_purchases',
    SECOND_HAND_SALES: 'second_hand_sales',
    ADMIN_AUDIT_LOGS: 'admin_audit_logs',
  },
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, name) => ({ path: name })),
  collectionGroup: (...args: any[]) => (collectionGroupMock as any)(...args),
  doc: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  getDoc: (...args: any[]) => getDocMock(...args),
  getDocs: (...args: any[]) => getDocsMock(...args),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  runTransaction: vi.fn(),
  query: vi.fn((q) => q),
  orderBy: vi.fn(),
  limit: vi.fn(),
  startAfter: vi.fn(),
  documentId: vi.fn(),
  where: vi.fn(),
  Timestamp: { now: vi.fn() },
  writeBatch: vi.fn(() => ({
    set: vi.fn((ref: any, data: any) => batchOps.push({ type: 'set', path: ref.path, data })),
    update: vi.fn((ref: any, data: any) => batchOps.push({ type: 'update', path: ref.path, data })),
    commit: commitMock,
  })),
  deleteField: vi.fn(),
  onSnapshot: (...args: any[]) => onSnapshotMock(...args),
}));

import { ApiService } from '../services/api';
import { calculateSecondHandFinancials } from '../utils/secondHandModule';

describe('Admin Second-Hand Atomic Batches & collectionGroup Hydration', () => {
  beforeEach(() => {
    batchOps.length = 0;
    commitMock.mockClear();
    getDocMock.mockReset();
    getDocsMock.mockReset();
    collectionGroupMock.mockClear();
    ApiService.invalidateCache('purchases');
    ApiService.invalidateCache('sales');
    ApiService.invalidateCache('financial_sensitive');
  });

  it('saveSecondHandPurchase writes parent, financial_sensitive/record, and kyc_sensitive/record in a single atomic batch', async () => {
    await ApiService.saveSecondHandPurchase(
      {
        id: 'pur_batch_1',
        brand: 'Vivo',
        model: 'X300',
        imei: '861234567890123',
        condition: 'Good',
        purchaseAmount: 80000,
        purchaseDate: '2026-12-16',
        purchaseTime: '10:00:00',
        purchasedByStaffId: 'admin_1',
        purchasedByStaffName: 'Parth Patel',
        status: 'in_stock',
        customerName: 'Seller One',
        phone: '9876543210',
        address: 'Surat',
        aadhaarNumber: '123456789012',
        digitalSignatureUri: 'sig',
      },
      { id: 'admin_1', name: 'Parth Patel' }
    );

    expect(commitMock).toHaveBeenCalledTimes(1);
    const paths = batchOps.map((op) => op.path);
    expect(paths).toContain('second_hand_purchases/pur_batch_1');
    expect(paths).toContain('second_hand_purchases/pur_batch_1/financial_sensitive/record');
    expect(paths).toContain('second_hand_purchases/pur_batch_1/kyc_sensitive/record');

    const parentOp = batchOps.find((op) => op.path === 'second_hand_purchases/pur_batch_1');
    expect(parentOp?.data.purchaseAmount).toBeUndefined();

    const finOp = batchOps.find(
      (op) => op.path === 'second_hand_purchases/pur_batch_1/financial_sensitive/record'
    );
    expect(finOp?.data.purchaseAmount).toBe(80000);
  });

  it('saveSecondHandSale writes sale parent, purchase sold status, financial_sensitive/record, and kyc_sensitive/record in one atomic batch', async () => {
    await ApiService.saveSecondHandSale(
      {
        id: 'sale_batch_1',
        purchaseRecordId: 'pur_batch_1',
        buyerName: 'Buyer One',
        phone: '9988776655',
        address: 'Surat',
        aadhaarNumber: '123456789012',
        brand: 'Vivo',
        model: 'X300',
        imei: '861234567890123',
        purchaseAmount: 80000,
        sellingAmount: 96000,
        profitAmount: 16000,
        marginPercent: 20,
        invoiceNumber: 'INV-9001',
        digitalSignatureUri: 'sig',
        saleDate: '2026-12-16',
        saleTime: '14:00:00',
        soldByStaffId: 'admin_1',
        soldByStaffName: 'Parth Patel',
        paymentMethod: 'UPI',
        warrantyMonths: 3,
      },
      { id: 'admin_1', name: 'Parth Patel' }
    );

    expect(commitMock).toHaveBeenCalledTimes(1);
    expect(batchOps.map((op) => `${op.type}:${op.path}`)).toEqual(
      expect.arrayContaining([
        'set:second_hand_sales/sale_batch_1',
        'update:second_hand_purchases/pur_batch_1',
        'set:second_hand_sales/sale_batch_1/financial_sensitive/record',
        'set:second_hand_sales/sale_batch_1/kyc_sensitive/record',
      ])
    );

    const saleParentOp = batchOps.find((op) => op.path === 'second_hand_sales/sale_batch_1');
    expect(saleParentOp?.data.purchaseAmount).toBeUndefined();
    expect(saleParentOp?.data.profitAmount).toBeUndefined();
    expect(saleParentOp?.data.marginPercent).toBeUndefined();

    const saleFinOp = batchOps.find(
      (op) => op.path === 'second_hand_sales/sale_batch_1/financial_sensitive/record'
    );
    expect(saleFinOp?.data.purchaseAmount).toBe(80000);
    expect(saleFinOp?.data.profitAmount).toBe(16000);
    expect(saleFinOp?.data.marginPercent).toBe(20);
  });

  it('hydrates purchase and sale financials via single collectionGroup query with zero N+1 getDoc calls', async () => {
    getDocsMock.mockImplementation((q: any) => {
      if (q?.__collectionGroup === 'financial_sensitive') {
        const docs = [
          {
            id: 'record',
            ref: { parent: { parent: { id: 'pur_new', parent: { id: 'second_hand_purchases' } } } },
            data: () => ({ id: 'record', purchaseId: 'pur_new', purchaseAmount: 80000 }),
          },
          {
            id: 'record',
            ref: { parent: { parent: { id: 'sale_new', parent: { id: 'second_hand_sales' } } } },
            data: () => ({
              id: 'record',
              saleId: 'sale_new',
              purchaseAmount: 80000,
              profitAmount: 16000,
              marginPercent: 20,
            }),
          },
        ];
        return Promise.resolve({ docs, forEach: (cb: any) => docs.forEach(cb) });
      }
      if (q?.path === 'second_hand_purchases') {
        const docs = [
          { id: 'pur_new', data: () => ({ brand: 'Vivo', model: 'X300', status: 'in_stock' }) },
          { id: 'pur_missing', data: () => ({ brand: 'Apple', model: 'iPhone 13', status: 'in_stock' }) },
        ];
        return Promise.resolve({ docs, forEach: (cb: any) => docs.forEach(cb) });
      }
      if (q?.path === 'second_hand_sales') {
        const docs = [
          { id: 'sale_new', data: () => ({ brand: 'Vivo', model: 'X300', sellingAmount: 96000 }) },
          { id: 'sale_missing', data: () => ({ brand: 'Apple', model: 'iPhone 13', sellingAmount: 45000 }) },
        ];
        return Promise.resolve({ docs, forEach: (cb: any) => docs.forEach(cb) });
      }
      return Promise.resolve({ docs: [], forEach: () => {} });
    });

    const purchases = await ApiService.getSecondHandPurchases(true);
    const sales = await ApiService.getSecondHandSales(true);

    expect(getDocMock).not.toHaveBeenCalled();
    expect(collectionGroupMock).toHaveBeenCalledWith(expect.anything(), 'financial_sensitive');

    expect(purchases.find((p) => p.id === 'pur_new')?.purchaseAmount).toBe(80000);
    expect(purchases.find((p) => p.id === 'pur_missing')?.purchaseAmount).toBeUndefined();

    expect(sales.find((s) => s.id === 'sale_new')?.profitAmount).toBe(16000);
    expect(sales.find((s) => s.id === 'sale_missing')?.profitAmount).toBeUndefined();
  });

  it('overrides forged Staff sale financial values using canonical purchase cost across getSecondHandSales, subscribeToSecondHandSales, and calculateSecondHandFinancials', async () => {
    getDocsMock.mockImplementation((q: any) => {
      if (q?.__collectionGroup === 'financial_sensitive') {
        const docs = [
          // Canonical purchase record for pur_vivo (₹80,000) + an extra duplicate doc that must be ignored
          {
            id: 'extra_dup',
            ref: { parent: { parent: { id: 'pur_vivo', parent: { id: 'second_hand_purchases' } } } },
            data: () => ({ id: 'extra_dup', purchaseId: 'pur_vivo', purchaseAmount: 10000 }),
          },
          {
            id: 'record',
            ref: { parent: { parent: { id: 'pur_vivo', parent: { id: 'second_hand_purchases' } } } },
            data: () => ({ id: 'record', purchaseId: 'pur_vivo', purchaseAmount: 80000 }),
          },
          // Forged Staff sale financial doc for sale_forged (claims purchaseAmount: 0, profitAmount: 96000)
          {
            id: 'record',
            ref: { parent: { parent: { id: 'sale_forged', parent: { id: 'second_hand_sales' } } } },
            data: () => ({
              id: 'record',
              saleId: 'sale_forged',
              purchaseAmount: 0,
              profitAmount: 96000,
              marginPercent: 100,
            }),
          },
          // Forged sale financial doc for sale_missing_pur (linked purchase has NO financial_sensitive)
          {
            id: 'record',
            ref: { parent: { parent: { id: 'sale_missing_pur', parent: { id: 'second_hand_sales' } } } },
            data: () => ({
              id: 'record',
              saleId: 'sale_missing_pur',
              purchaseAmount: 0,
              profitAmount: 50000,
              marginPercent: 100,
            }),
          },
          // Malformed canonical purchase record + another duplicate (must NOT fall back to duplicate or sale)
          {
            id: 'record',
            ref: { parent: { parent: { id: 'pur_malformed', parent: { id: 'second_hand_purchases' } } } },
            data: () => ({ id: 'record', purchaseId: 'pur_malformed', purchaseAmount: -500 }),
          },
          {
            id: 'alt_dup',
            ref: { parent: { parent: { id: 'pur_malformed', parent: { id: 'second_hand_purchases' } } } },
            data: () => ({ id: 'alt_dup', purchaseId: 'pur_malformed', purchaseAmount: 40000 }),
          },
          {
            id: 'record',
            ref: { parent: { parent: { id: 'sale_malformed_pur', parent: { id: 'second_hand_sales' } } } },
            data: () => ({
              id: 'record',
              saleId: 'sale_malformed_pur',
              purchaseAmount: 1000,
              profitAmount: 49000,
              marginPercent: 4900,
            }),
          },
          // Valid standalone sale (no purchaseRecordId)
          {
            id: 'record',
            ref: { parent: { parent: { id: 'sale_standalone', parent: { id: 'second_hand_sales' } } } },
            data: () => ({
              id: 'record',
              saleId: 'sale_standalone',
              purchaseAmount: 20000,
              profitAmount: 5000,
              marginPercent: 25,
            }),
          },
        ];
        return Promise.resolve({ docs, forEach: (cb: any) => docs.forEach(cb) });
      }
      if (q?.path === 'second_hand_sales') {
        const docs = [
          {
            id: 'sale_forged',
            data: () => ({
              purchaseRecordId: 'pur_vivo',
              brand: 'Vivo',
              model: 'X300',
              sellingAmount: 96000,
              invoiceNumber: 'INV-300',
            }),
          },
          {
            id: 'sale_missing_pur',
            data: () => ({
              purchaseRecordId: 'pur_no_fin',
              brand: 'Apple',
              model: 'iPhone 14',
              sellingAmount: 50000,
              invoiceNumber: 'INV-301',
            }),
          },
          {
            id: 'sale_malformed_pur',
            data: () => ({
              purchaseRecordId: 'pur_malformed',
              brand: 'Samsung',
              model: 'S23',
              sellingAmount: 50000,
              invoiceNumber: 'INV-302',
            }),
          },
          {
            id: 'sale_standalone',
            data: () => ({
              brand: 'OnePlus',
              model: '11R',
              sellingAmount: 25000,
              invoiceNumber: 'INV-303',
            }),
          },
        ];
        return Promise.resolve({ docs, forEach: (cb: any) => docs.forEach(cb) });
      }
      return Promise.resolve({ docs: [], forEach: () => {} });
    });

    const sales = await ApiService.getSecondHandSales(true);

    // 1. Forged sale financial values overridden by canonical purchase cost (80k -> profit 16k, margin 20%)
    const forged = sales.find((s) => s.id === 'sale_forged')!;
    expect(forged.sellingAmount).toBe(96000);
    expect(forged.purchaseAmount).toBe(80000);
    expect(forged.profitAmount).toBe(16000);
    expect(forged.marginPercent).toBe(20);

    // 2. Missing canonical purchase record -> undefined (never shows forged 50,000)
    const missingPur = sales.find((s) => s.id === 'sale_missing_pur')!;
    expect(missingPur.purchaseAmount).toBeUndefined();
    expect(missingPur.profitAmount).toBeUndefined();
    expect(missingPur.marginPercent).toBeUndefined();

    // 3. Malformed canonical purchase record -> undefined (never falls back to alt_dup or forged sale)
    const malformedPur = sales.find((s) => s.id === 'sale_malformed_pur')!;
    expect(malformedPur.purchaseAmount).toBeUndefined();
    expect(malformedPur.profitAmount).toBeUndefined();
    expect(malformedPur.marginPercent).toBeUndefined();

    // 4. Standalone sale continues working
    const standalone = sales.find((s) => s.id === 'sale_standalone')!;
    expect(standalone.purchaseAmount).toBe(20000);
    expect(standalone.profitAmount).toBe(5000);
    expect(standalone.marginPercent).toBe(25);

    // 5. Overview / Reports / Export aggregation ignores forged values
    const totals = calculateSecondHandFinancials(sales);
    expect(totals.totalRevenue).toBe(221000);
    expect(totals.totalCost).toBe(100000);
    expect(totals.grossProfit).toBe(21000);

    // 6. subscribeToSecondHandSales reconciles identically using cached or fetched finMap
    let latestLiveSales: any[] = [];
    onSnapshotMock.mockImplementation((_q: any, onNext: any) => {
      onNext({
        docs: [
          {
            id: 'sale_forged',
            data: () => ({ purchaseRecordId: 'pur_vivo', sellingAmount: 96000 }),
          },
          {
            id: 'sale_missing_pur',
            data: () => ({ purchaseRecordId: 'pur_no_fin', sellingAmount: 50000 }),
          },
        ],
      });
      return vi.fn();
    });

    ApiService.subscribeToSecondHandSales((live) => {
      latestLiveSales = live;
    });
    expect(latestLiveSales.find((s) => s.id === 'sale_forged')?.profitAmount).toBe(16000);
    expect(latestLiveSales.find((s) => s.id === 'sale_missing_pur')?.profitAmount).toBeUndefined();
  });
});
