import AsyncStorage from '@react-native-async-storage/async-storage';
import { StorageService } from '../src/services/storageService';
import { FirestoreSyncService } from '../src/services/firestoreSync';
import { calculateSalesValue, filterEligibleCompletedSales } from '../src/services/staffPerformanceService';
import { SecondHandPurchase, SecondHandSale } from '../src/types';

// Stateful in-memory Firestore mock supporting runTransaction concurrency
const mockStore = new Map<string, Record<string, any>>();
let mockTxQueue: Promise<any> = Promise.resolve();

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    getFirestore: jest.fn(() => ({ _mockDb: true })),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'staff_1' } })),
  },
}));

jest.mock('firebase/firestore', () => ({
  doc: jest.fn((_db: any, ...segments: string[]) => ({
    path: segments.join('/'),
    id: segments[segments.length - 1],
  })),
  getDoc: jest.fn(async (ref: any) => {
    const data = mockStore.get(ref.path);
    return {
      exists: () => data !== undefined,
      data: () => (data ? { ...data } : undefined),
    };
  }),
  setDoc: jest.fn(async (ref: any, data: any) => {
    mockStore.set(ref.path, { ...data });
  }),
  serverTimestamp: jest.fn(() => ({ _serverTimestamp: true })),
  writeBatch: jest.fn(() => {
    const ops: Array<{ ref: any; data: any }> = [];
    return {
      set: (ref: any, data: any) => {
        ops.push({ ref, data });
      },
      commit: async () => {
        for (const op of ops) {
          mockStore.set(op.ref.path, { ...op.data });
        }
      },
    };
  }),
  runTransaction: async (_db: any, fn: (tx: any) => Promise<any>) => {
    // Serialize transaction execution like optimistic locking on contended docs
    const run = mockTxQueue.then(async () => {
      const staged = new Map<string, Record<string, any>>();
      const tx = {
        get: async (ref: any) => {
          const data = staged.has(ref.path) ? staged.get(ref.path) : mockStore.get(ref.path);
          return {
            exists: () => data !== undefined,
            data: () => (data ? { ...data } : undefined),
          };
        },
        set: (ref: any, data: any) => {
          staged.set(ref.path, { ...data });
        },
        update: (ref: any, partial: Record<string, any>) => {
          const existing = staged.get(ref.path) ?? mockStore.get(ref.path) ?? {};
          staged.set(ref.path, { ...existing, ...partial });
        },
      };
      const result = await fn(tx);
      for (const [k, v] of staged.entries()) {
        mockStore.set(k, v);
      }
      return result;
    });
    mockTxQueue = run.catch(() => {});
    return run;
  },
}));

const makePurchase = (overrides: Partial<SecondHandPurchase> = {}): SecondHandPurchase => ({
  id: 'pur_tx_1',
  customerName: 'Seller One',
  phone: '9876543210',
  address: 'Surat',
  aadhaarNumber: 'XXXX-XXXX-1111',
  rawAadhaarNumber: '111122223333',
  brand: 'Apple',
  model: 'iPhone 15',
  imei: '111111111111111',
  condition: 'Good',
  purchaseAmount: 50000,
  purchaseDate: '2026-12-16',
  purchaseTime: '10:00:00',
  purchasedByStaffId: 'staff_1',
  purchasedByStaffName: 'Ankit',
  status: 'in_stock',
  deviceInspectionPhotos: ['https://res.cloudinary.com/demo/image/upload/v1/dev.jpg'],
  customerPhotoUri: 'https://res.cloudinary.com/demo/image/upload/v1/cust.jpg',
  digitalSignatureUri: 'data:image/png;base64,sig',
  ...overrides,
});

const makeSale = (overrides: Partial<SecondHandSale> = {}): SecondHandSale => ({
  id: 'sale_tx_1',
  purchaseRecordId: 'pur_tx_1',
  buyerName: 'Buyer One',
  phone: '9988776655',
  address: 'Surat',
  aadhaarNumber: 'XXXX-XXXX-2222',
  brand: 'Apple',
  model: 'iPhone 15',
  imei: '111111111111111',
  purchaseAmount: 50000,
  sellingAmount: 62000,
  profitAmount: 12000,
  marginPercent: 24,
  saleDate: '2026-12-16',
  saleTime: '12:00:00',
  soldByStaffId: 'staff_1',
  soldByStaffName: 'Ankit',
  paymentMethod: 'UPI',
  invoiceNumber: 'PMC-INV-202612-1001',
  warrantyMonths: 3,
  digitalSignatureUri: 'data:image/png;base64,sig2',
  ...overrides,
});

describe('Buy & Sell Inventory & Transaction Integrity', () => {
  beforeEach(async () => {
    mockStore.clear();
    mockTxQueue = Promise.resolve();
    jest.clearAllMocks();
    await AsyncStorage.clear();
    StorageService.clearMemoryCache();
    jest.spyOn(FirestoreSyncService, 'syncDocument').mockImplementation(async (col, id, payload) => {
      mockStore.set(`${col}/${id}`, { ...payload });
      return true;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('registers purchase, executes atomic sale, transitions purchase to sold, and updates Sales Value', async () => {
    const purchase = makePurchase();
    await StorageService.savePurchase(purchase);

    expect(mockStore.get('second_hand_purchases/pur_tx_1')?.status).toBe('in_stock');
    expect(mockStore.get('second_hand_purchases/pur_tx_1')?.purchaseAmount).toBeUndefined();
    expect(mockStore.get('second_hand_purchases/pur_tx_1/financial_sensitive/record')?.purchaseAmount).toBe(50000);

    const sale = makeSale();
    await StorageService.saveSale(sale);

    expect(mockStore.get('second_hand_purchases/pur_tx_1')?.status).toBe('sold');
    expect(mockStore.get('second_hand_purchases/pur_tx_1')?.soldSaleId).toBe('sale_tx_1');
    expect(mockStore.get('second_hand_sales/sale_tx_1')?.sellingAmount).toBe(62000);
    expect(mockStore.get('second_hand_sales/sale_tx_1')?.purchaseAmount).toBeUndefined();
    expect(mockStore.get('second_hand_sales/sale_tx_1')?.profitAmount).toBeUndefined();
    expect(mockStore.get('second_hand_sales/sale_tx_1/financial_sensitive/record')?.purchaseAmount).toBe(50000);
    expect(mockStore.get('second_hand_sales/sale_tx_1/financial_sensitive/record')?.profitAmount).toBe(12000);

    const localSales = await StorageService.getSales();
    expect(calculateSalesValue(localSales, { staffId: 'staff_1', isAdmin: false })).toBe(62000);
  });

  it('rejects duplicate sale of an already-sold device and rolls back local cache', async () => {
    await StorageService.savePurchase(makePurchase());
    await StorageService.saveSale(makeSale());

    const duplicateSale = makeSale({
      id: 'sale_tx_dup',
      invoiceNumber: 'PMC-INV-202612-1002',
      sellingAmount: 65000,
    });

    await expect(StorageService.saveSale(duplicateSale)).rejects.toThrow(
      /already been sold and cannot be sold twice/i
    );

    const localSales = await StorageService.getSales();
    expect(localSales).toHaveLength(1);
    expect(localSales[0].id).toBe('sale_tx_1');
    expect(calculateSalesValue(localSales, { staffId: 'staff_1', isAdmin: false })).toBe(62000);
  });

  it('allows only one winner when two concurrent sale attempts target the same in-stock purchase', async () => {
    await StorageService.savePurchase(makePurchase());

    const saleA = makeSale({ id: 'sale_concurrent_a', invoiceNumber: 'PMC-INV-202612-2001', sellingAmount: 61000 });
    const saleB = makeSale({ id: 'sale_concurrent_b', invoiceNumber: 'PMC-INV-202612-2002', sellingAmount: 63000 });

    const results = await Promise.allSettled([
      StorageService.saveSale(saleA),
      StorageService.saveSale(saleB),
    ]);

    const fulfilled = results.filter(r => r.status === 'fulfilled');
    const rejected = results.filter(r => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(mockStore.get('second_hand_purchases/pur_tx_1')?.soldSaleId).toBe('sale_concurrent_a');
    expect(mockStore.get('second_hand_sales/sale_concurrent_b')).toBeUndefined();

    const localSales = await StorageService.getSales();
    expect(filterEligibleCompletedSales(localSales, { staffId: 'staff_1' })).toHaveLength(1);
    expect(calculateSalesValue(localSales, { staffId: 'staff_1' })).toBe(61000);
  });

  it('supports idempotent retry of an already-completed sale without creating duplicate Sales Value', async () => {
    await StorageService.savePurchase(makePurchase());
    const sale = makeSale();
    await StorageService.saveSale(sale);

    await expect(StorageService.saveSale(sale)).resolves.toBeUndefined();

    const localSales = await StorageService.getSales();
    expect(localSales).toHaveLength(1);
    expect(calculateSalesValue(localSales, { staffId: 'staff_1' })).toBe(62000);
  });

  it('rejects missing linked purchase record and mismatched IMEI and rolls back local sale', async () => {
    await expect(
      StorageService.saveSale(makeSale({ id: 'sale_missing_pur', purchaseRecordId: 'pur_missing' }))
    ).rejects.toThrow(/could not be found/i);

    await StorageService.savePurchase(makePurchase());
    await expect(
      StorageService.saveSale(makeSale({ id: 'sale_bad_imei', imei: '999999999999999' }))
    ).rejects.toThrow(/IMEI does not match/i);

    const localSales = await StorageService.getSales();
    expect(localSales).toHaveLength(0);
    expect(calculateSalesValue(localSales, { staffId: 'staff_1' })).toBe(0);
  });
});
