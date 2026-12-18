import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  calculateSecondHandFinancials,
  filterEligibleCompletedSales,
  formatUnverifiedCostNotice,
} from '../utils/secondHandModule';
import { SecondHandSale } from '../types';

describe('Admin Dashboard Second-Hand Financial Integrity', () => {
  const vivoX300Sale: SecondHandSale = {
    id: 'sale_vivo_x300',
    purchaseRecordId: 'pur_vivo_x300',
    buyerName: 'Rohan Mehta',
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
    saleTime: '14:30',
    soldByStaffId: 'staff_1',
    soldByStaffName: 'Chetan Luhar',
    paymentMethod: 'UPI',
    warrantyMonths: 3,
  };

  it('computes exact Revenue, Purchase Cost, Gross Profit, and Margin for Vivo X300', () => {
    const result = calculateSecondHandFinancials([vivoX300Sale]);
    expect(result).toEqual({
      totalRevenue: 96000,
      totalCost: 80000,
      grossProfit: 16000,
      avgMarginPercent: 20,
      eligibleCount: 1,
      unverifiedCostCount: 0,
    });
  });

  it('excludes pending, cancelled, rejected, refunded, reversed, draft, voided, and duplicate sales', () => {
    const sales = [
      vivoX300Sale,
      { ...vivoX300Sale }, // duplicate id/invoice
      { ...vivoX300Sale, id: 'sale_pending', invoiceNumber: 'INV-P', status: 'pending' },
      { ...vivoX300Sale, id: 'sale_cancel', invoiceNumber: 'INV-C', status: 'cancelled' },
      { ...vivoX300Sale, id: 'sale_reject', invoiceNumber: 'INV-R', status: 'rejected' },
      { ...vivoX300Sale, id: 'sale_refund', invoiceNumber: 'INV-RF', isRefunded: true },
      { ...vivoX300Sale, id: 'sale_rev', invoiceNumber: 'INV-RV', isReversed: true },
      { ...vivoX300Sale, id: 'sale_draft', invoiceNumber: 'INV-D', status: 'draft' },
      { ...vivoX300Sale, id: 'sale_void', invoiceNumber: 'INV-V', status: 'voided' },
    ] as SecondHandSale[];

    const eligible = filterEligibleCompletedSales(sales);
    expect(eligible).toHaveLength(1);
    expect(eligible[0].id).toBe('sale_vivo_x300');

    const financials = calculateSecondHandFinancials(sales);
    expect(financials.totalRevenue).toBe(96000);
    expect(financials.grossProfit).toBe(16000);
  });

  it('shares filterEligibleCompletedSales across SecondHandPage, OverviewPage, and ReportsPage', () => {
    const secondHandSrc = fs.readFileSync(
      path.join(__dirname, '../pages/SecondHandPage.tsx'),
      'utf8'
    );
    const overviewSrc = fs.readFileSync(
      path.join(__dirname, '../pages/OverviewPage.tsx'),
      'utf8'
    );
    const reportsSrc = fs.readFileSync(
      path.join(__dirname, '../pages/ReportsPage.tsx'),
      'utf8'
    );

    expect(secondHandSrc).toContain('filterEligibleCompletedSales');
    expect(secondHandSrc).toContain('soldByStaffName');
    expect(overviewSrc).toContain('filterEligibleCompletedSales');
    expect(overviewSrc).toContain('calculateSecondHandFinancials');
    expect(reportsSrc).toContain('filterEligibleCompletedSales');
    expect(reportsSrc).toContain('calculateSecondHandFinancials');
    expect(overviewSrc).toContain('formatUnverifiedCostNotice');
    expect(reportsSrc).toContain('formatUnverifiedCostNotice');
  });

  it('tracks unverifiedCostCount accurately without double-counting or flagging standalone sales', () => {
    const standaloneSale: SecondHandSale = {
      ...vivoX300Sale,
      id: 'sale_standalone',
      purchaseRecordId: undefined,
      invoiceNumber: 'INV-STD',
      sellingAmount: 25000,
      purchaseAmount: 20000,
      profitAmount: 5000,
      marginPercent: 25,
    };
    const missingCostSale: SecondHandSale = {
      ...vivoX300Sale,
      id: 'sale_missing_cost',
      purchaseRecordId: 'pur_missing',
      invoiceNumber: 'INV-MISS',
      sellingAmount: 50000,
      purchaseAmount: undefined as unknown as number,
      profitAmount: undefined as unknown as number,
      marginPercent: undefined as unknown as number,
    };
    const malformedCostSale: SecondHandSale = {
      ...vivoX300Sale,
      id: 'sale_malformed_cost',
      purchaseRecordId: 'pur_bad',
      invoiceNumber: 'INV-BAD',
      sellingAmount: 40000,
      purchaseAmount: -100,
      profitAmount: undefined as unknown as number,
      marginPercent: undefined as unknown as number,
    };

    const res = calculateSecondHandFinancials([
      vivoX300Sale,
      standaloneSale,
      missingCostSale,
      missingCostSale, // duplicate must not double-count
      malformedCostSale,
    ]);

    expect(res.eligibleCount).toBe(4);
    expect(res.unverifiedCostCount).toBe(2);
    expect(res.totalRevenue).toBe(96000 + 25000 + 50000 + 40000);
    expect(res.grossProfit).toBe(16000 + 5000);
    expect(formatUnverifiedCostNotice(res.unverifiedCostCount)).toBe(
      '2 sales have unverified purchase costs'
    );
    expect(formatUnverifiedCostNotice(1)).toBe('1 sale has unverified purchase cost');
    expect(formatUnverifiedCostNotice(0)).toBeNull();
  });
});
