import fs from 'fs';
import path from 'path';
import {
  calculateSalesValue,
  filterEligibleCompletedSales,
} from '../src/services/staffPerformanceService';
import { resolveSecondHandInitialTab } from '../src/screens/SecondHandScreen';

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn(),
    getAuth: jest.fn(),
    getFirestore: jest.fn(),
    getStorage: jest.fn(),
  },
}));

jest.mock('../src/services/pdfService', () => ({
  PdfService: {
    generateSecondHandPurchaseReceipt: jest.fn(),
    generateSecondHandSaleReceipt: jest.fn(),
  },
}));

describe('Sales Value navigation & Sales history', () => {
  describe('resolveSecondHandInitialTab', () => {
    it('returns "sales" when initialTab is "sales"', () => {
      expect(resolveSecondHandInitialTab('sales')).toBe('sales');
    });

    it('returns "imei_search" when initialTab is "imei_search"', () => {
      expect(resolveSecondHandInitialTab('imei_search')).toBe('imei_search');
    });

    it('defaults to "purchases" for undefined, "purchases", or invalid values', () => {
      expect(resolveSecondHandInitialTab(undefined)).toBe('purchases');
      expect(resolveSecondHandInitialTab('purchases')).toBe('purchases');
      expect(resolveSecondHandInitialTab('invalid')).toBe('purchases');
      expect(resolveSecondHandInitialTab(123)).toBe('purchases');
    });
  });

  describe('HomeScreen navigation wiring', () => {
    const homeScreenSource = fs.readFileSync(
      path.join(__dirname, '../src/screens/HomeScreen.tsx'),
      'utf8',
    );
    const secondHandScreenSource = fs.readFileSync(
      path.join(__dirname, '../src/screens/SecondHandScreen.tsx'),
      'utf8',
    );

    it('passes { initialTab: "sales" } only on the Sales Value StatCard', () => {
      const salesParamMatches = homeScreenSource.match(
        /navigation\.navigate\("BuySell",\s*\{\s*initialTab:\s*"sales"\s*\}\)/g,
      );
      expect(salesParamMatches).toHaveLength(1);

      const defaultBuySellMatches = homeScreenSource.match(
        /navigation\.navigate\("BuySell"\)/g,
      );
      expect(defaultBuySellMatches).toHaveLength(3);
    });

    it('syncs activeTab when route.params.initialTab changes and shows empty state text', () => {
      expect(secondHandScreenSource).toContain('route?.params?.initialTab');
      expect(secondHandScreenSource).toContain('resolveSecondHandInitialTab');
      expect(secondHandScreenSource).toContain('No sales recorded yet.');
    });
  });

  describe('filterEligibleCompletedSales & calculateSalesValue', () => {
    const sampleSales = [
      {
        id: 'sale_1',
        invoiceNumber: 'INV-001',
        deviceModel: 'iPhone 14',
        imei: '111111111111111',
        buyerName: 'Amit',
        sellingAmount: 42000,
        purchaseAmount: 35000,
        soldByStaffId: 'staff_1',
        saleDate: '2026-12-10',
        status: 'completed',
      },
      {
        id: 'sale_2',
        invoiceNumber: 'INV-002',
        deviceModel: 'Galaxy S23',
        imei: '222222222222222',
        buyerName: 'Neha',
        sellingAmount: 30000,
        purchaseAmount: 25000,
        soldByStaffId: 'staff_2',
        saleDate: '2026-12-11',
        status: 'finalized',
      },
      {
        id: 'sale_3',
        invoiceNumber: 'INV-003',
        deviceModel: 'OnePlus 12',
        sellingAmount: 28000,
        purchaseAmount: 22000,
        soldByStaffId: 'staff_1',
        saleDate: '2026-12-12',
        status: 'pending',
      },
      {
        id: 'sale_4',
        invoiceNumber: 'INV-004',
        deviceModel: 'Pixel 8',
        sellingAmount: 26000,
        purchaseAmount: 20000,
        soldByStaffId: 'staff_1',
        saleDate: '2026-12-12',
        status: 'cancelled',
      },
      {
        id: 'sale_5',
        invoiceNumber: 'INV-005',
        deviceModel: 'iPhone 13',
        sellingAmount: 32000,
        purchaseAmount: 26000,
        soldByStaffId: 'staff_1',
        saleDate: '2026-12-13',
        isReversed: true,
      },
      {
        id: 'sale_6',
        invoiceNumber: 'INV-006',
        deviceModel: 'Vivo V30',
        sellingAmount: 19000,
        purchaseAmount: 15000,
        soldByStaffId: 'staff_1',
        saleDate: '2026-12-14',
        isRefunded: true,
      },
      {
        id: 'sale_1',
        invoiceNumber: 'INV-001',
        deviceModel: 'iPhone 14',
        sellingAmount: 42000,
        purchaseAmount: 35000,
        soldByStaffId: 'staff_1',
        saleDate: '2026-12-10',
        status: 'completed',
      },
    ];

    it('filters to only eligible completed sales for staff scope and matches calculateSalesValue', () => {
      const filtered = filterEligibleCompletedSales(sampleSales, {
        staffId: 'staff_1',
        isAdmin: false,
      });

      expect(filtered).toHaveLength(1);
      expect(filtered[0].id).toBe('sale_1');
      expect(filtered[0].sellingAmount - filtered[0].purchaseAmount).toBe(7000);
      expect(
        calculateSalesValue(sampleSales, { staffId: 'staff_1', isAdmin: false }),
      ).toBe(42000);
    });

    it('includes all eligible completed sales across staff for admin scope', () => {
      const filtered = filterEligibleCompletedSales(sampleSales, {
        staffId: 'admin_1',
        isAdmin: true,
      });

      expect(filtered.map((s) => s.id)).toEqual(['sale_1', 'sale_2']);
      expect(
        calculateSalesValue(sampleSales, { staffId: 'admin_1', isAdmin: true }),
      ).toBe(72000);
    });

    it('returns empty array and 0 for empty sales', () => {
      expect(filterEligibleCompletedSales([], { staffId: 'staff_1', isAdmin: false })).toEqual([]);
      expect(calculateSalesValue([], { staffId: 'staff_1', isAdmin: false })).toBe(0);
    });
  });
});
