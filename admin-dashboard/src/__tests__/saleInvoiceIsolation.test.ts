import { describe, it, expect } from 'vitest';
import { buildSafeSaleInvoiceData } from '../utils/saleInvoice';
import { buildSaleInvoicePdfDoc } from '../utils/exportUtils';
import { SecondHandSale, SecondHandSaleKycRecord, ShopConfig } from '../types';

const mockShop: ShopConfig = {
  shopName: 'Parth Mobile Care',
  shopAddress: '4, Jay Jagnath Complex, Ahmedabad',
  phone: '+91 98765 43210',
  email: 'parthmobilecare07@gmail.com',
  gstNumber: '24AAACP1234A1Z5',
} as any;

const makeSale = (overrides: Partial<SecondHandSale> = {}): SecondHandSale => ({
  id: 'sale_1',
  purchaseRecordId: 'pur_1',
  invoiceNumber: 'PMC-INV-202612-0001',
  buyerName: 'Karan Malhotra',
  phone: '9876543210',
  address: 'Vesu, Surat',
  aadhaarNumber: 'XXXX-XXXX-8832',
  rawAadhaarNumber: '123456788832',
  aadhaarPhotoUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/secret_aadhaar.jpg',
  aadhaarFrontUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/secret_front.jpg',
  aadhaarBackUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/secret_back.jpg',
  buyerPhotoUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/secret_buyer.jpg',
  brand: 'Apple',
  model: 'iPhone 15 Pro',
  ram: '8GB',
  storage: '128GB',
  imei: '359876543210985',
  purchaseAmount: 52000,
  sellingAmount: 61000,
  profitAmount: 9000,
  marginPercent: 17.3,
  paymentMethod: 'UPI',
  warrantyMonths: 6,
  digitalSignatureUri: 'M 10 20 L 50 60',
  soldByStaffId: 'staff_uid_1234567890123456',
  soldByStaffName: 'Parth Patel',
  saleDate: '2026-12-01',
  saleTime: '14:30:00',
  ...overrides,
});

describe('P0 Invoice Consistency & KYC Privacy Isolation', () => {
  it('excludes all Aadhaar numbers, Buyer/Seller photos, KYC URLs, and signatures from SafeSaleInvoiceData', () => {
    const sale = makeSale();
    const buyerKyc: SecondHandSaleKycRecord = {
      id: 'record',
      saleId: 'sale_1',
      buyerName: 'Karan Malhotra',
      phone: '9876543210',
      address: 'Vesu, Surat',
      aadhaarNumber: 'XXXX-XXXX-8832',
      rawAadhaarNumber: '123456788832',
      buyerPhotoUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/secret_buyer.jpg',
      aadhaarFrontUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/secret_front.jpg',
      aadhaarBackUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/secret_back.jpg',
      recordedByStaffId: 'staff_1',
      recordedByStaffName: 'Parth Patel',
    };

    const safe = buildSafeSaleInvoiceData(sale, mockShop, buyerKyc);
    const serialized = JSON.stringify(safe);

    expect(safe.invoiceNumber).toBe('PMC-INV-202612-0001');
    expect(safe.buyerName).toBe('Karan Malhotra');
    expect(safe.buyerPhone).toBe('9876543210');
    expect(safe.buyerAddress).toBe('Vesu, Surat');
    expect(safe.totalAmount).toBe(61000);

    expect(serialized).not.toContain('123456788832');
    expect(serialized).not.toContain('XXXX-XXXX-8832');
    expect(serialized).not.toContain('secret_aadhaar.jpg');
    expect(serialized).not.toContain('secret_front.jpg');
    expect(serialized).not.toContain('secret_back.jpg');
    expect(serialized).not.toContain('secret_buyer.jpg');
    expect(serialized).not.toContain('M 10 20 L 50 60');
  });

  it('produces identical invoice metadata across View/Print data and PDF export without leaking KYC or photos', () => {
    const sale = makeSale();
    const viewAndPrintData = buildSafeSaleInvoiceData(sale, mockShop);
    const pdfDoc = buildSaleInvoicePdfDoc(sale, mockShop);
    const pdfOutput = pdfDoc.output('datauristring');

    expect(viewAndPrintData.saleId).toBe(sale.id);
    expect(viewAndPrintData.invoiceNumber).toBe(sale.invoiceNumber);
    expect(viewAndPrintData.items[0].imei).toBe(sale.imei);
    expect(viewAndPrintData.items[0].amount).toBe(sale.sellingAmount);
    expect(pdfOutput.startsWith('data:application/pdf')).toBe(true);

    // Verify raw PDF bytes/text never contain the Admin Dashboard browser title or KYC data
    const pdfRaw = pdfDoc.output();
    expect(pdfRaw).not.toContain('Admin Web Dashboard');
    expect(pdfRaw).not.toContain('123456788832');
    expect(pdfRaw).not.toContain('secret_aadhaar');
  });

  it('keeps distinct sale records isolated with no cross-record contamination', () => {
    const saleA = makeSale({ id: 'sale_A', invoiceNumber: 'INV-A', buyerName: 'Buyer A', sellingAmount: 30000 });
    const saleB = makeSale({ id: 'sale_B', invoiceNumber: 'INV-B', buyerName: 'Buyer B', sellingAmount: 45000 });

    const invA = buildSafeSaleInvoiceData(saleA, mockShop);
    const invB = buildSafeSaleInvoiceData(saleB, mockShop);

    expect(invA.invoiceNumber).toBe('INV-A');
    expect(invA.buyerName).toBe('Buyer A');
    expect(invA.totalAmount).toBe(30000);

    expect(invB.invoiceNumber).toBe('INV-B');
    expect(invB.buyerName).toBe('Buyer B');
    expect(invB.totalAmount).toBe(45000);
  });
});
