import { describe, it, expect } from 'vitest';
import {
  classifyImageUri,
  maskPhoneNumber,
  maskImeiNumber,
  isRealCustomerName,
} from '../utils/purchasePhotos';
import {
  resolvePurchaseCustomer,
  enrichPurchasesWithKycAndSales,
  computeSecondHandStats,
  filterEnrichedPurchases,
  linkSaleToPurchase,
} from '../utils/secondHandModule';
import { SecondHandKycRecord, SecondHandPurchase, SecondHandSale } from '../types';

const makePurchase = (overrides: Partial<SecondHandPurchase> = {}): SecondHandPurchase => ({
  id: 'pur_1',
  customerName: 'Verified Seller (KYC)',
  phone: '—',
  address: '',
  aadhaarNumber: 'XXXX-XXXX-1234',
  brand: 'Apple',
  model: 'iPhone 14',
  imei: '123456789012345',
  condition: 'Good condition',
  purchaseAmount: 35000,
  status: 'in_stock',
  purchasedByStaffId: 'staff_1',
  purchasedByStaffName: 'Ankit',
  purchaseDate: '2026-12-01',
  purchaseTime: '10:00',
  hasSensitiveKyc: true,
  ...overrides,
});

const makeKyc = (overrides: Partial<SecondHandKycRecord> = {}): SecondHandKycRecord => ({
  id: 'record',
  purchaseId: 'pur_1',
  customerName: 'Vivek Kumar',
  phone: '9876544916',
  address: 'Surat',
  aadhaarNumber: '123456784916',
  aadhaarFrontUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/front.jpg',
  aadhaarBackUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/back.jpg',
  digitalSignatureUri: 'M 10 20 L 40 50',
  recordedByStaffId: 'staff_1',
  recordedByStaffName: 'Ankit',
  createdAt: '2026-12-01T10:00:00.000Z',
  ...overrides,
});

const makeSale = (overrides: Partial<SecondHandSale> = {}): SecondHandSale => ({
  id: 'sale_1',
  purchaseRecordId: 'pur_1',
  invoiceNumber: 'INV-2026-001',
  buyerName: 'Rahul Mehta',
  phone: '9988776655',
  address: 'Surat',
  aadhaarNumber: 'XXXX-XXXX-6655',
  brand: 'Apple',
  model: 'iPhone 14',
  imei: '123456789012345',
  purchaseAmount: 35000,
  sellingAmount: 42000,
  profitAmount: 7000,
  marginPercent: 16.7,
  paymentMethod: 'UPI',
  warrantyMonths: 3,
  digitalSignatureUri: 'M 10 10 L 30 30',
  soldByStaffId: 'staff_1',
  soldByStaffName: 'Ankit',
  saleDate: '2026-12-01',
  saleTime: '12:00',
  ...overrides,
});

describe('Buy & Sell + Second Hand Device Admin Audit & Module Logic', () => {
  it('classifies valid, missing, local file://, and invalid image URIs accurately', () => {
    expect(classifyImageUri('https://res.cloudinary.com/demo/image/upload/v1/a.jpg')).toBe('valid');
    expect(classifyImageUri('file:///data/user/0/com.app/cache/photo.jpg')).toBe('local_file_uri');
    expect(classifyImageUri('content://media/external/images/media/1')).toBe('local_file_uri');
    expect(classifyImageUri('')).toBe('missing');
    expect(classifyImageUri(null)).toBe('missing');
    expect(classifyImageUri('not-a-valid-url')).toBe('invalid_uri');
  });

  it('masks phone numbers and IMEIs by default and detects placeholder names', () => {
    expect(maskPhoneNumber('9876544916')).toBe('XXXXXX4916');
    expect(maskPhoneNumber('—')).toBe('—');
    expect(maskImeiNumber('123456789012345')).toBe('•••••••••••2345');
    expect(isRealCustomerName('Verified Seller (KYC)')).toBe(false);
    expect(isRealCustomerName('Vivek Kumar')).toBe(true);
  });

  it('resolves customer identity from KYC record instead of showing Verified Seller (KYC)', () => {
    const purchase = makePurchase();
    const kyc = makeKyc();

    const resolved = resolvePurchaseCustomer(purchase, kyc);
    expect(resolved.customerName).toBe('Vivek Kumar');
    expect(resolved.hasCustomerInfo).toBe(true);
    expect(resolved.maskedPhone).toBe('XXXXXX4916');

    const missing = resolvePurchaseCustomer(makePurchase({ customerName: '' }), null);
    expect(missing.customerName).toBe('Customer information unavailable');
    expect(missing.hasCustomerInfo).toBe(false);
  });

  it('computes accurate unique customer, device entry, and incomplete record counts', () => {
    const purchases = [
      makePurchase({
        id: 'pur_1',
        status: 'sold',
        purchaseDate: '2026-12-01',
        deviceInspectionPhotos: [
          'https://res.cloudinary.com/demo/image/upload/v1/d/1.jpg',
          'https://res.cloudinary.com/demo/image/upload/v1/d/2.jpg',
          'https://res.cloudinary.com/demo/image/upload/v1/d/3.jpg',
          'https://res.cloudinary.com/demo/image/upload/v1/d/4.jpg',
        ],
      }),
      makePurchase({
        id: 'pur_2',
        imei: '999999999999999',
        status: 'in_stock',
        purchaseDate: '2026-11-30',
        deviceInspectionPhotos: [],
      }),
      makePurchase({
        id: 'pur_3',
        imei: '888888888888888',
        status: 'in_stock',
        purchaseDate: '2026-11-29',
        deviceInspectionPhotos: [],
      }),
    ];

    const kycMap: Record<string, SecondHandKycRecord | null> = {
      pur_1: makeKyc({ purchaseId: 'pur_1', customerName: 'Vivek Kumar', phone: '9876544916' }),
      // Same seller phone as pur_1 (should count as 1 unique seller for pur_1+pur_2), but local file:// Aadhaar
      pur_2: makeKyc({
        purchaseId: 'pur_2',
        customerName: 'Vivek Kumar',
        phone: '9876544916',
        aadhaarFrontUri: 'file:///local/front.jpg',
      }),
      pur_3: makeKyc({
        purchaseId: 'pur_3',
        customerName: 'Chetan Luhar',
        phone: '9123455247',
      }),
    };

    const sales = [makeSale({ purchaseRecordId: 'pur_1' })];
    const enriched = enrichPurchasesWithKycAndSales(purchases, sales, kycMap);
    const stats = computeSecondHandStats(enriched, sales);

    expect(stats.totalDeviceEntries).toBe(3);
    expect(stats.inStockCount).toBe(2);
    expect(stats.soldCount).toBe(1);
    expect(stats.uniqueSellerCustomers).toBe(2);
    expect(stats.totalSalesCount).toBe(1);
    expect(stats.uniqueBuyerCustomers).toBe(1);
    expect(stats.incompleteRecordsCount).toBe(2); // pur_2 (file:// + 0 photos) and pur_3 (0 photos)
  });

  it('filters by customer name, mobile, brand/model, Purchase ID, KYC status, inspection, and date, and links sales', () => {
    const purchases = [
      makePurchase({
        id: 'pur_vivek',
        brand: 'Vivo',
        model: 'V20',
        purchaseDate: '2026-12-01',
        deviceInspectionPhotos: [
          'https://res.cloudinary.com/demo/image/upload/v1/d/1.jpg',
          'https://res.cloudinary.com/demo/image/upload/v1/d/2.jpg',
          'https://res.cloudinary.com/demo/image/upload/v1/d/3.jpg',
          'https://res.cloudinary.com/demo/image/upload/v1/d/4.jpg',
        ],
      }),
      makePurchase({
        id: 'pur_sonam',
        brand: 'Vivo',
        model: 'X100',
        imei: '555555555555555',
        purchaseDate: '2026-10-01',
        deviceInspectionPhotos: [],
      }),
    ];
    const kycMap: Record<string, SecondHandKycRecord | null> = {
      pur_vivek: makeKyc({ purchaseId: 'pur_vivek', customerName: 'Vivek Kumar', phone: '9876544916' }),
      pur_sonam: makeKyc({
        purchaseId: 'pur_sonam',
        customerName: 'Sonam',
        phone: '7567101410',
        aadhaarFrontUri: 'file:///local/front.jpg',
      }),
    };
    const sales = [makeSale({ purchaseRecordId: 'pur_vivek' })];
    const enriched = enrichPurchasesWithKycAndSales(purchases, sales, kycMap);

    expect(filterEnrichedPurchases(enriched, { search: 'Vivek' })).toHaveLength(1);
    expect(filterEnrichedPurchases(enriched, { search: '7567101410' })).toHaveLength(1);
    expect(filterEnrichedPurchases(enriched, { search: 'pur_sonam' })).toHaveLength(1);
    expect(filterEnrichedPurchases(enriched, { kycStatus: 'complete' }).map((i) => i.purchase.id)).toEqual(['pur_vivek']);
    expect(filterEnrichedPurchases(enriched, { inspectionStatus: 'incomplete' }).map((i) => i.purchase.id)).toEqual(['pur_sonam']);
    expect(filterEnrichedPurchases(enriched, { dateFilter: '7d', todayIso: '2026-12-01' }).map((i) => i.purchase.id)).toEqual(['pur_vivek']);

    const linked = linkSaleToPurchase(sales[0], enriched);
    expect(linked?.customerName).toBe('Vivek Kumar');
  });
});
