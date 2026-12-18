import fs from 'fs';
import path from 'path';
import { FirestoreSyncService } from '../src/services/firestoreSync';
import { SecondHandService } from '../src/services/secondHandService';
import { StorageService } from '../src/services/storageService';

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn(),
    getAuth: jest.fn(),
    getFirestore: jest.fn(),
    getStorage: jest.fn(),
  },
}));

describe('Second-Hand Staff Financial Privacy & Role Isolation', () => {
  it('strips purchaseAmount, profitAmount, marginPercent, and rawAadhaarNumber for staff sales', () => {
    const vivoSale = {
      id: 'sale_vivo_x300',
      invoiceNumber: 'PMC-INV-300',
      brand: 'Vivo',
      model: 'X300',
      imei: '861234567890123',
      buyerName: 'Rohan Mehta',
      phone: '9876543210',
      sellingAmount: 96000,
      purchaseAmount: 80000,
      profitAmount: 16000,
      marginPercent: 20,
      rawAadhaarNumber: '123456789012',
      aadhaarNumber: 'XXXX-XXXX-9012',
      saleDate: '2026-12-16',
      soldByStaffId: 'staff_1',
      soldByStaffName: 'Chetan Luhar',
    };

    const stripped = FirestoreSyncService.stripConfidentialSaleFieldsForStaff(vivoSale);

    expect(stripped.sellingAmount).toBe(96000);
    expect(stripped.buyerName).toBe('Rohan Mehta');
    expect(stripped.imei).toBe('861234567890123');
    expect(stripped.aadhaarNumber).toBe('XXXX-XXXX-9012');
    expect(stripped.purchaseAmount).toBeUndefined();
    expect(stripped.profitAmount).toBeUndefined();
    expect(stripped.marginPercent).toBeUndefined();
    expect(stripped.rawAadhaarNumber).toBeUndefined();
  });

  it('rejects fetchAllSecondHandSalesAdmin when current user is not admin', async () => {
    jest.spyOn(StorageService, 'getCurrentUser').mockResolvedValue({
      id: 'staff_1',
      name: 'Chetan',
      role: 'staff',
    } as any);

    await expect(
      FirestoreSyncService.fetchAllSecondHandSalesAdmin({ throwOnError: true })
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('blocks purchase cost and profit totals in SecondHandService.getBuySellStats for non-admin based on authenticated user role', async () => {
    jest.spyOn(StorageService, 'getPurchases').mockResolvedValue([
      { id: 'p1', purchaseAmount: 80000, status: 'sold' } as any,
    ]);
    jest.spyOn(StorageService, 'getSales').mockResolvedValue([
      { id: 's1', sellingAmount: 96000, purchaseAmount: 80000, profitAmount: 16000 } as any,
    ]);

    jest.spyOn(StorageService, 'getCurrentUser').mockResolvedValue({
      id: 'staff_1',
      name: 'Chetan',
      role: 'staff',
      isActive: true,
    } as any);
    const staffStats = await SecondHandService.getBuySellStats();
    expect(staffStats.totalPurchasedAmount).toBeNull();
    expect(staffStats.totalProfit).toBeNull();
    expect(staffStats.totalSalesAmount).toBe(96000);

    jest.spyOn(StorageService, 'getCurrentUser').mockResolvedValue({
      id: 'admin_1',
      name: 'Parth',
      role: 'admin',
      isActive: true,
    } as any);
    const adminStats = await SecondHandService.getBuySellStats();
    expect(adminStats.totalPurchasedAmount).toBe(80000);
    expect(adminStats.totalProfit).toBe(16000);
    expect(adminStats.totalSalesAmount).toBe(96000);
  });

  it('omits confidential financial fields from parent payloads in sanitizePurchaseForParent and sanitizeSaleForParent', () => {
    const parentPurchase = FirestoreSyncService.sanitizePurchaseForParent({
      id: 'pur_1',
      brand: 'Vivo',
      model: 'X300',
      imei: '861234567890123',
      condition: 'Good',
      purchaseAmount: 80000,
      purchaseDate: '2026-12-16',
      purchaseTime: '10:00',
      purchasedByStaffId: 'staff_1',
      purchasedByStaffName: 'Chetan',
      status: 'in_stock',
    });
    expect(parentPurchase.purchaseAmount).toBeUndefined();

    const parentSale = FirestoreSyncService.sanitizeSaleForParent({
      id: 'sale_1',
      buyerName: 'Rohan',
      phone: '9876543210',
      address: 'Surat',
      brand: 'Vivo',
      model: 'X300',
      imei: '861234567890123',
      sellingAmount: 96000,
      purchaseAmount: 80000,
      profitAmount: 16000,
      marginPercent: 20,
      invoiceNumber: 'PMC-INV-300',
      digitalSignatureUri: 'sig',
      saleDate: '2026-12-16',
      saleTime: '14:00',
      soldByStaffId: 'staff_1',
      soldByStaffName: 'Chetan',
      paymentMethod: 'UPI',
    });
    expect(parentSale.sellingAmount).toBe(96000);
    expect(parentSale.purchaseAmount).toBeUndefined();
    expect(parentSale.profitAmount).toBeUndefined();
    expect(parentSale.marginPercent).toBeUndefined();
  });

  it('does not include purchase cost or profit in local notifications', async () => {
    const addNotifSpy = jest.spyOn(StorageService, 'addNotification').mockResolvedValue(undefined as any);
    jest.spyOn(StorageService, 'getPurchases').mockResolvedValue([]);
    jest.spyOn(StorageService, 'savePurchase').mockResolvedValue(undefined as any);
    jest.spyOn(StorageService, 'saveSale').mockResolvedValue(undefined as any);

    const staffUser = { id: 'staff_1', name: 'Chetan', role: 'staff' } as any;

    await SecondHandService.recordPurchase(
      {
        customerName: 'Seller A',
        phone: '9876543210',
        address: 'Surat',
        aadhaarNumber: '123456789012',
        brand: 'Vivo',
        model: 'X300',
        imei: '861234567890123',
        condition: 'Good',
        purchaseAmount: 80000,
        digitalSignatureUri: 'sig',
      },
      staffUser
    );

    await SecondHandService.recordSale(
      {
        purchaseRecordId: 'pur_1',
        buyerName: 'Buyer B',
        phone: '9876543211',
        address: 'Surat',
        aadhaarNumber: '123456789012',
        brand: 'Vivo',
        model: 'X300',
        imei: '861234567890123',
        purchaseAmount: 80000,
        sellingAmount: 96000,
        paymentMethod: 'UPI',
        digitalSignatureUri: 'sig',
        warrantyMonths: 3,
      },
      staffUser
    );

    const notifBodies = addNotifSpy.mock.calls.map((c) => c[0].body);
    expect(notifBodies.join(' ')).not.toContain('80000');
    expect(notifBodies.join(' ')).not.toContain('Profit');
    expect(notifBodies.join(' ')).not.toContain('16000');
  });

  it('enforces isAdmin-only financial rendering and excludes Manager elevation in SecondHandScreen', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../src/screens/SecondHandScreen.tsx'),
      'utf8'
    );

    expect(source).not.toContain('isAdmin || isManager');
    expect(source).toContain('visiblePurchases');
    expect(source).toContain('{isAdmin && selectedStockItem && saleAmount');
  });
});
