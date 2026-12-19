import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  enrichPurchasesWithKycAndSales,
  filterEnrichedPurchases,
  matchesAssigneeFilter,
  resolveTransactionAttribution,
  validateAdminPurchaseInput,
  validateAdminSaleInput,
} from '../utils/secondHandModule';
import { SecondHandPurchase, SecondHandSale } from '../types';

describe('Admin Second-Hand Devices: All Assignees Filter & Admin Buy/Sell', () => {
  const adminIds = new Set(['admin_uid_1']);

  const adminPurchase: SecondHandPurchase = {
    id: 'pur_admin_1',
    brand: 'Apple',
    model: 'iPhone 15',
    imei: '111111111111111',
    condition: 'Good',
    purchaseAmount: 55000,
    purchaseDate: '2026-12-15',
    purchaseTime: '10:00:00',
    purchasedByStaffId: 'admin_uid_1',
    purchasedByStaffName: 'Parth Patel',
    status: 'in_stock',
    customerName: 'Seller One',
    phone: '9876543210',
    address: 'Surat',
    aadhaarNumber: 'XXXX-XXXX-1234',
    digitalSignatureUri: 'sig',
  };

  const staffPurchase: SecondHandPurchase = {
    ...adminPurchase,
    id: 'pur_staff_1',
    brand: 'Vivo',
    model: 'X300',
    imei: '222222222222222',
    purchaseAmount: 80000,
    purchasedByStaffId: 'staff_1',
    purchasedByStaffName: 'Chetan Luhar',
    status: 'sold',
  };

  const legacyPurchase: SecondHandPurchase = {
    ...adminPurchase,
    id: 'pur_legacy_1',
    brand: 'Samsung',
    model: 'S23',
    imei: '333333333333333',
    purchasedByStaffId: '',
    purchasedByStaffName: '',
    status: 'in_stock',
  };

  const adminSale: SecondHandSale = {
    id: 'sale_admin_1',
    purchaseRecordId: 'pur_staff_1',
    buyerName: 'Buyer A',
    phone: '9999999999',
    address: 'Surat',
    brand: 'Vivo',
    model: 'X300',
    imei: '222222222222222',
    sellingAmount: 96000,
    purchaseAmount: 80000,
    profitAmount: 16000,
    marginPercent: 20,
    invoiceNumber: 'INV-101',
    digitalSignatureUri: 'sig',
    saleDate: '2026-12-16',
    saleTime: '12:00:00',
    soldByStaffId: 'admin_uid_1',
    soldByStaffName: 'Parth Patel',
    paymentMethod: 'UPI',
    warrantyMonths: 3,
  };

  const staffSale: SecondHandSale = {
    ...adminSale,
    id: 'sale_staff_1',
    purchaseRecordId: 'pur_other',
    buyerName: 'Buyer B',
    invoiceNumber: 'INV-102',
    soldByStaffId: 'staff_1',
    soldByStaffName: 'Chetan Luhar',
  };

  const legacySale: SecondHandSale = {
    ...adminSale,
    id: 'sale_legacy_1',
    purchaseRecordId: 'pur_legacy_other',
    buyerName: 'Buyer C',
    invoiceNumber: 'INV-103',
    soldByStaffId: '',
    soldByStaffName: '',
  };

  it('resolves Admin, Staff, and missing Legacy attribution without assigning missing attribution to Admin', () => {
    expect(resolveTransactionAttribution('admin_uid_1', 'Parth Patel', adminIds)).toEqual({
      id: 'admin_uid_1',
      label: 'Parth Patel',
      isAdmin: true,
      isLegacyUnknown: false,
    });
    expect(resolveTransactionAttribution('staff_1', 'Chetan Luhar', adminIds)).toEqual({
      id: 'staff_1',
      label: 'Chetan Luhar',
      isAdmin: false,
      isLegacyUnknown: false,
    });
    expect(resolveTransactionAttribution('', '', adminIds)).toEqual({
      id: '',
      label: 'Unknown / Legacy',
      isAdmin: false,
      isLegacyUnknown: true,
    });
  });

  it('filters purchases by All Assignees, Admin, specific Staff, and combines with other filters', () => {
    const enriched = enrichPurchasesWithKycAndSales(
      [adminPurchase, staffPurchase, legacyPurchase],
      [adminSale],
      {}
    );

    expect(
      filterEnrichedPurchases(enriched, { assigneeFilter: 'all', adminUserIds: adminIds })
    ).toHaveLength(3);

    const adminOnly = filterEnrichedPurchases(enriched, {
      assigneeFilter: 'admin',
      adminUserIds: adminIds,
    });
    expect(adminOnly.map((p) => p.purchase.id)).toEqual(['pur_admin_1']);

    const staffOnly = filterEnrichedPurchases(enriched, {
      assigneeFilter: 'staff_1',
      adminUserIds: adminIds,
    });
    expect(staffOnly.map((p) => p.purchase.id)).toEqual(['pur_staff_1']);

    const combined = filterEnrichedPurchases(enriched, {
      assigneeFilter: 'admin',
      status: 'in_stock',
      search: 'iPhone',
      adminUserIds: adminIds,
    });
    expect(combined).toHaveLength(1);
  });

  it('filters sales by All Assignees, Admin, specific Staff, and excludes missing legacy attribution from Admin/Staff filters', () => {
    const allSales = [adminSale, staffSale, legacySale];
    expect(
      allSales.filter((s) => matchesAssigneeFilter(s.soldByStaffId, s.soldByStaffName, 'all', adminIds))
    ).toHaveLength(3);

    expect(
      allSales
        .filter((s) => matchesAssigneeFilter(s.soldByStaffId, s.soldByStaffName, 'admin', adminIds))
        .map((s) => s.id)
    ).toEqual(['sale_admin_1']);

    expect(
      allSales
        .filter((s) => matchesAssigneeFilter(s.soldByStaffId, s.soldByStaffName, 'staff_1', adminIds))
        .map((s) => s.id)
    ).toEqual(['sale_staff_1']);
  });

  it('validates Admin Buy Device input and prevents duplicate in-stock IMEI', () => {
    expect(
      validateAdminPurchaseInput(
        {
          customerName: 'New Seller',
          model: 'iPhone 14',
          imei: '999999999999999',
          purchaseAmount: 40000,
        },
        [adminPurchase]
      )
    ).toBeNull();

    expect(
      validateAdminPurchaseInput(
        {
          customerName: 'New Seller',
          model: 'iPhone 15',
          imei: '111111111111111',
          purchaseAmount: 40000,
        },
        [adminPurchase]
      )
    ).toContain('Duplicate in-stock purchases are prevented');
  });

  it('validates Admin Sell Device input and prevents selling an already-sold device twice', () => {
    expect(
      validateAdminSaleInput(
        {
          purchaseRecordId: 'pur_admin_1',
          buyerName: 'Buyer X',
          model: 'iPhone 15',
          imei: '111111111111111',
          purchaseAmount: 55000,
          sellingAmount: 65000,
        },
        [adminPurchase, staffPurchase],
        [adminSale]
      )
    ).toBeNull();

    expect(
      validateAdminSaleInput(
        {
          purchaseRecordId: 'pur_staff_1',
          buyerName: 'Buyer Y',
          model: 'X300',
          imei: '222222222222222',
          purchaseAmount: 80000,
          sellingAmount: 96000,
        },
        [adminPurchase, staffPurchase],
        [adminSale]
      )
    ).toContain('cannot be sold twice');
  });

  it('wires All Assignees dropdown and role-checked Admin Buy/Sell into SecondHandPage', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../pages/SecondHandPage.tsx'),
      'utf8'
    );
    expect(src).toContain('All Assignees');
    expect(src).toContain('ApiService.getUsers');
    expect(src).toContain("currentUser?.role !== 'admin'");
    expect(src).toContain('validateAdminPurchaseInput');
    expect(src).toContain('validateAdminSaleInput');
    expect(src).toContain('resolveTransactionAttribution');
  });
});
