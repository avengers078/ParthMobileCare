import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  calculateSalesValue,
  StaffPerformanceService,
} from '../src/services/staffPerformanceService';
import { FirestoreSyncService } from '../src/services/firestoreSync';
import { StorageService } from '../src/services/storageService';
import { HomeScreen } from '../src/screens/HomeScreen';
import { formatCurrency } from '../src/utils/format';

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn(),
    getAuth: jest.fn(),
    getFirestore: jest.fn(),
    getStorage: jest.fn(),
  },
}));

jest.mock('../src/context/AuthContext', () => ({
  useAuth: jest.fn(() => ({
    currentUser: {
      id: 'staff_1',
      name: 'Ramesh Patel',
      email: 'ramesh@parthmobile.com',
      role: 'staff',
      isActive: true,
    },
  })),
}));

jest.mock('../src/context/ThemeContext', () => ({
  useTheme: jest.fn(() => ({
    colors: require('../src/constants').THEME_COLORS.light,
    isDark: false,
  })),
}));

jest.mock('../src/context/ShopConfigContext', () => ({
  useShopConfig: jest.fn(() => ({
    config: { shopName: 'Parth Mobile Care' },
  })),
}));

jest.mock('../src/services/notificationService', () => ({
  NotificationService: {
    requestNotificationPermission: jest.fn().mockResolvedValue(undefined),
    checkAndTriggerLeadReminders: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../src/services/leadService', () => ({
  LeadService: {
    getDueFollowUps: jest.fn().mockResolvedValue([]),
  },
}));

const collectText = (node: any): string => {
  if (!node) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (node.children) return node.children.map(collectText).join(' ');
  return '';
};

describe('Home Screen — Performance Overview Sales Value', () => {
  const mockNavigation = { navigate: jest.fn(), addListener: jest.fn(() => jest.fn()) };

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    jest.spyOn(StorageService, 'getLeads').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getSales').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getPurchases').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getAttendanceRecords').mockResolvedValue([]);
    jest.spyOn(StaffPerformanceService, 'getStaffTargetOverview').mockResolvedValue({
      status: 'unassigned',
      target: null,
      monthKey: '2026-12',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('calculateSalesValue', () => {
    it('1. returns 0 when there are no finalized sales', () => {
      expect(calculateSalesValue([], { staffId: 'staff_1' })).toBe(0);
    });

    it('2. calculates exact value for one finalized sale', () => {
      const sales = [
        { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 12500 },
      ];
      expect(calculateSalesValue(sales, { staffId: 'staff_1' })).toBe(12500);
    });

    it('3. sums multiple finalized sales accurately', () => {
      const sales = [
        { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 45000 },
        { id: 's2', invoiceNumber: 'INV-2', soldByStaffId: 'staff_1', sellingAmount: 80000 },
      ];
      expect(calculateSalesValue(sales, { staffId: 'staff_1' })).toBe(125000);
    });

    it('4 & 5. excludes pending, cancelled, rejected, draft, voided, refunded, and reversed sales', () => {
      const sales = [
        { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 30000 },
        { id: 's2', invoiceNumber: 'INV-2', soldByStaffId: 'staff_1', sellingAmount: 15000, status: 'cancelled' },
        { id: 's3', invoiceNumber: 'INV-3', soldByStaffId: 'staff_1', sellingAmount: 20000, status: 'rejected' },
        { id: 's4', invoiceNumber: 'INV-4', soldByStaffId: 'staff_1', sellingAmount: 25000, status: 'draft' },
        { id: 's5', invoiceNumber: 'INV-5', soldByStaffId: 'staff_1', sellingAmount: 18000, status: 'voided' },
        { id: 's6', invoiceNumber: 'INV-6', soldByStaffId: 'staff_1', sellingAmount: 10000, status: 'refunded' },
        { id: 's7', invoiceNumber: 'INV-7', soldByStaffId: 'staff_1', sellingAmount: 12000, isReversed: true },
        { id: 's8', invoiceNumber: 'INV-8', soldByStaffId: 'staff_1', sellingAmount: 9000, isCancelled: true },
        { id: 's9', invoiceNumber: 'INV-9', soldByStaffId: 'staff_1', sellingAmount: 8000, isRefunded: true },
        { id: 's10', invoiceNumber: 'INV-10', soldByStaffId: 'staff_1', sellingAmount: 14000, status: 'pending' },
      ];
      expect(calculateSalesValue(sales, { staffId: 'staff_1' })).toBe(30000);
    });

    it('6. deduplicates duplicate records by id or invoiceNumber', () => {
      const sales = [
        { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 25000 },
        { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 25000 },
        { id: 's1_dup', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 25000 },
      ];
      expect(calculateSalesValue(sales, { staffId: 'staff_1' })).toBe(25000);
    });

    it('7. excludes other staff sales for non-admin staff', () => {
      const sales = [
        { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 22000 },
        { id: 's2', invoiceNumber: 'INV-2', soldByStaffId: 'staff_2', sellingAmount: 95000 },
      ];
      expect(calculateSalesValue(sales, { staffId: 'staff_1', isAdmin: false })).toBe(22000);
    });

    it('8. formats Indian Rupee amounts correctly', () => {
      expect(formatCurrency(0)).toBe('₹0');
      expect(formatCurrency(12500)).toBe('₹12,500');
      expect(formatCurrency(125000)).toBe('₹1,25,000');
      expect(formatCurrency(1050000)).toBe('₹10,50,000');
    });
  });

  describe('StaffPerformanceService.getStaffSalesValueOverview & HomeScreen rendering', () => {
    it('queries owner-scoped second_hand_sales and renders Sales Value instead of Sales Volume', async () => {
      jest.spyOn(FirestoreSyncService, 'fetchMySecondHandSales').mockResolvedValue([
        { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 125000 },
        { id: 's2', invoiceNumber: 'INV-2', soldByStaffId: 'staff_2', sellingAmount: 500000 },
      ]);

      let tree!: ReactTestRenderer.ReactTestRenderer;
      await act(async () => {
        tree = ReactTestRenderer.create(<HomeScreen navigation={mockNavigation} />);
      });

      expect(FirestoreSyncService.fetchMySecondHandSales).toHaveBeenCalledWith('staff_1', {
        throwOnError: true,
      });

      const text = collectText(tree.toJSON());
      expect(text).toContain('Sales Value');
      expect(text).not.toContain('Sales Volume');
      expect(text).toContain('₹1,25,000');
    });

    it('9. handles permission-denied and network-error states without showing misleading ₹0', async () => {
      jest
        .spyOn(FirestoreSyncService, 'fetchMySecondHandSales')
        .mockRejectedValueOnce({ code: 'permission-denied', message: 'Missing or insufficient permissions.' });

      let permTree!: ReactTestRenderer.ReactTestRenderer;
      await act(async () => {
        permTree = ReactTestRenderer.create(<HomeScreen navigation={mockNavigation} />);
      });

      const permText = collectText(permTree.toJSON());
      expect(permText).toContain('Sales Value');
      expect(permText).toContain('Restricted');
      expect(permText).toContain('RESTRICTED');

      jest
        .spyOn(FirestoreSyncService, 'fetchMySecondHandSales')
        .mockRejectedValueOnce(new Error('Network request failed'));

      let netTree!: ReactTestRenderer.ReactTestRenderer;
      await act(async () => {
        netTree = ReactTestRenderer.create(<HomeScreen navigation={mockNavigation} />);
      });

      const netText = collectText(netTree.toJSON());
      expect(netText).toContain('Sales Value');
      expect(netText).toContain('Offline');
      expect(netText).toContain('OFFLINE');
    });

    it('10. Admin sees sales from all staff via fetchAllSecondHandSalesAdmin, while Staff is blocked from Admin query', async () => {
      const adminSpy = jest
        .spyOn(FirestoreSyncService, 'fetchAllSecondHandSalesAdmin')
        .mockResolvedValue([
          { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 45000 },
          { id: 's2', invoiceNumber: 'INV-2', soldByStaffId: 'staff_2', sellingAmount: 80000 },
          { id: 's3', invoiceNumber: 'INV-3', soldByStaffId: 'staff_3', sellingAmount: 15000, status: 'pending' },
        ]);
      const staffSpy = jest.spyOn(FirestoreSyncService, 'fetchMySecondHandSales');

      const adminOverview = await StaffPerformanceService.getStaffSalesValueOverview('admin_1', true);
      expect(adminSpy).toHaveBeenCalledTimes(1);
      expect(staffSpy).not.toHaveBeenCalled();
      expect(adminOverview).toEqual({ status: 'ready', totalValue: 125000 });

      // Staff cannot call fetchAllSecondHandSalesAdmin directly
      adminSpy.mockRestore();
      jest.spyOn(StorageService, 'getCurrentUser').mockResolvedValue({
        id: 'staff_1',
        name: 'Ramesh Patel',
        email: 'ramesh@parthmobile.com',
        role: 'staff',
        isActive: true,
      } as any);

      await expect(
        FirestoreSyncService.fetchAllSecondHandSalesAdmin({ throwOnError: true })
      ).rejects.toMatchObject({ code: 'permission-denied' });
    });

    it('11. Offline cache fallback does not leak other staff members sales to non-admin staff', async () => {
      jest
        .spyOn(FirestoreSyncService, 'fetchMySecondHandSales')
        .mockRejectedValue(new Error('Network request failed'));
      jest.spyOn(StorageService, 'getSales').mockResolvedValue([
        { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 30000 } as any,
        { id: 's2', invoiceNumber: 'INV-2', soldByStaffId: 'staff_2', sellingAmount: 90000 } as any,
      ]);

      const staffOffline = await StaffPerformanceService.getStaffSalesValueOverview('staff_1', false);
      expect(staffOffline).toEqual({ status: 'ready', totalValue: 30000 });
    });
  });
});
