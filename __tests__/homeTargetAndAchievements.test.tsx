import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { calculateTargetProgress } from '../src/utils/payrollUtils';
import { StaffPerformanceService } from '../src/services/staffPerformanceService';
import { FirestoreSyncService } from '../src/services/firestoreSync';
import { StorageService } from '../src/services/storageService';
import { HomeScreen } from '../src/screens/HomeScreen';
import { getTodayDateString } from '../src/utils/format';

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

describe('Home Screen — Target & Achievements', () => {
  const currentMonthKey = getTodayDateString().substring(0, 7);

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    jest.spyOn(StorageService, 'getLeads').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getSales').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getPurchases').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getAttendanceRecords').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getSalesTargets').mockResolvedValue([]);
    jest.spyOn(StorageService, 'saveSalesTarget').mockResolvedValue(undefined);
    jest.spyOn(StaffPerformanceService, 'getStaffMonthlyPerformance').mockResolvedValue(null as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('calculateTargetProgress', () => {
    it('computes remaining target and progress percentage accurately', () => {
      const res = calculateTargetProgress({ targetAmount: 100000, achievedAmount: 45000 });
      expect(res.hasAssignedTarget).toBe(true);
      expect(res.hasConfiguredAchievement).toBe(true);
      expect(res.remainingTarget).toBe(55000);
      expect(res.exceededAmount).toBe(0);
      expect(res.progressPercent).toBe(45);
      expect(res.visualProgressPercent).toBe(45);
      expect(res.isTargetMet).toBe(false);
      expect(res.isExceeded).toBe(false);
    });

    it('caps visual progress at 100% when achievement exceeds target', () => {
      const res = calculateTargetProgress({ targetAmount: 100000, achievedAmount: 125000 });
      expect(res.remainingTarget).toBe(0);
      expect(res.exceededAmount).toBe(25000);
      expect(res.progressPercent).toBe(125);
      expect(res.visualProgressPercent).toBe(100);
      expect(res.isTargetMet).toBe(true);
      expect(res.isExceeded).toBe(true);
    });

    it('handles zero or unconfigured target without dividing by zero', () => {
      const zeroRes = calculateTargetProgress({ targetAmount: 0, achievedAmount: 15000 });
      expect(zeroRes.hasAssignedTarget).toBe(false);
      expect(zeroRes.progressPercent).toBe(0);
      expect(zeroRes.visualProgressPercent).toBe(0);

      const nullRes = calculateTargetProgress(null);
      expect(nullRes.hasAssignedTarget).toBe(false);
      expect(nullRes.progressPercent).toBe(0);
    });

    it('flags missing achievement as unconfigured rather than misleading zero progress', () => {
      const res = calculateTargetProgress({ targetAmount: 80000, achievedAmount: undefined });
      expect(res.hasAssignedTarget).toBe(true);
      expect(res.hasConfiguredAchievement).toBe(false);
      expect(res.progressPercent).toBe(0);
    });
  });

  describe('StaffPerformanceService.getStaffTargetOverview', () => {
    it('retrieves only the logged-in staff target and excludes other staff records', async () => {
      jest.spyOn(FirestoreSyncService, 'fetchMySalesTargets').mockResolvedValue([
        {
          id: `target_staff_other_${currentMonthKey}`,
          staffId: 'staff_other',
          staffName: 'Other Staff',
          month: currentMonthKey,
          targetAmount: 999999,
          achievedAmount: 500000,
          targetUnits: 10,
          achievedUnits: 5,
          incentivePercent: 2,
          calculatedIncentive: 10000,
        },
        {
          id: `target_staff_1_${currentMonthKey}`,
          staffId: 'staff_1',
          staffName: 'Ramesh Patel',
          month: currentMonthKey,
          targetAmount: 120000,
          achievedAmount: 60000,
          targetUnits: 10,
          achievedUnits: 5,
          incentivePercent: 2,
          calculatedIncentive: 1200,
        },
      ]);

      const overview = await StaffPerformanceService.getStaffTargetOverview('staff_1', currentMonthKey);
      expect(FirestoreSyncService.fetchMySalesTargets).toHaveBeenCalledWith('staff_1', currentMonthKey, {
        throwOnError: true,
      });
      expect(overview.status).toBe('assigned');
      expect(overview.target?.staffId).toBe('staff_1');
      expect(overview.target?.targetAmount).toBe(120000);
    });

    it('returns unassigned when no Admin-configured target exists', async () => {
      jest.spyOn(FirestoreSyncService, 'fetchMySalesTargets').mockResolvedValue([]);
      const overview = await StaffPerformanceService.getStaffTargetOverview('staff_1', currentMonthKey);
      expect(overview.status).toBe('unassigned');
      expect(overview.target).toBeNull();
    });

    it('returns permission_denied when Firestore rejects access', async () => {
      jest
        .spyOn(FirestoreSyncService, 'fetchMySalesTargets')
        .mockRejectedValue({ code: 'permission-denied', message: 'Missing or insufficient permissions.' });

      const overview = await StaffPerformanceService.getStaffTargetOverview('staff_1', currentMonthKey);
      expect(overview.status).toBe('permission_denied');
      expect(overview.target).toBeNull();
    });

    it('returns network_error when Firestore fails and no local cache exists', async () => {
      jest
        .spyOn(FirestoreSyncService, 'fetchMySalesTargets')
        .mockRejectedValue(new Error('Network request failed'));

      const overview = await StaffPerformanceService.getStaffTargetOverview('staff_1', currentMonthKey);
      expect(overview.status).toBe('network_error');
      expect(overview.target).toBeNull();
    });
  });

  describe('HomeScreen rendering states', () => {
    const mockNavigation = { navigate: jest.fn(), addListener: jest.fn(() => jest.fn()) };

    it('renders Target & Achievements with assigned target, achievement, remaining, and progress', async () => {
      jest.spyOn(StaffPerformanceService, 'getStaffTargetOverview').mockResolvedValue({
        status: 'assigned',
        monthKey: currentMonthKey,
        target: {
          id: `target_staff_1_${currentMonthKey}`,
          staffId: 'staff_1',
          staffName: 'Ramesh Patel',
          month: currentMonthKey,
          targetAmount: 100000,
          achievedAmount: 75000,
          targetUnits: 10,
          achievedUnits: 7,
          incentivePercent: 2,
          calculatedIncentive: 1500,
        },
      });

      let tree!: ReactTestRenderer.ReactTestRenderer;
      await act(async () => {
        tree = ReactTestRenderer.create(<HomeScreen navigation={mockNavigation} />);
      });

      const text = collectText(tree.toJSON());
      expect(text).toContain('Target & Achievements');
      expect(text).toContain('Monthly Target');
      expect(text).toContain('1,00,000');
      expect(text).toContain('75,000');
      expect(text).toContain('25,000');
      expect(text).toContain('75%');
      const fillBar = tree.root.findByProps({ testID: 'target-progress-fill' });
      expect(fillBar.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ width: '75%' })]));
    });

    it('caps visual progress bar at 100% and shows exceeded amount when target is exceeded', async () => {
      jest.spyOn(StaffPerformanceService, 'getStaffTargetOverview').mockResolvedValue({
        status: 'assigned',
        monthKey: currentMonthKey,
        target: {
          id: `target_staff_1_${currentMonthKey}`,
          staffId: 'staff_1',
          staffName: 'Ramesh Patel',
          month: currentMonthKey,
          targetAmount: 100000,
          achievedAmount: 130000,
          targetUnits: 10,
          achievedUnits: 13,
          incentivePercent: 2,
          calculatedIncentive: 2600,
        },
      });

      let tree!: ReactTestRenderer.ReactTestRenderer;
      await act(async () => {
        tree = ReactTestRenderer.create(<HomeScreen navigation={mockNavigation} />);
      });

      const text = collectText(tree.toJSON());
      expect(text).toContain('130%');
      expect(text).toContain('Exceeded by');
      expect(text).toContain('30,000');
      const fillBar = tree.root.findByProps({ testID: 'target-progress-fill' });
      expect(fillBar.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ width: '100%' })]));
    });

    it('renders unassigned message when no monthly target is assigned', async () => {
      jest.spyOn(StaffPerformanceService, 'getStaffTargetOverview').mockResolvedValue({
        status: 'unassigned',
        monthKey: currentMonthKey,
        target: null,
      });

      let tree!: ReactTestRenderer.ReactTestRenderer;
      await act(async () => {
        tree = ReactTestRenderer.create(<HomeScreen navigation={mockNavigation} />);
      });

      const text = collectText(tree.toJSON());
      expect(text).toContain('No monthly target assigned yet.');
    });

    it('renders unconfigured achievement message when achievedAmount is missing', async () => {
      jest.spyOn(StaffPerformanceService, 'getStaffTargetOverview').mockResolvedValue({
        status: 'assigned',
        monthKey: currentMonthKey,
        target: {
          id: `target_staff_1_${currentMonthKey}`,
          staffId: 'staff_1',
          staffName: 'Ramesh Patel',
          month: currentMonthKey,
          targetAmount: 100000,
          achievedAmount: undefined as any,
          targetUnits: 10,
          achievedUnits: 0,
          incentivePercent: 2,
          calculatedIncentive: 0,
        },
      });

      let tree!: ReactTestRenderer.ReactTestRenderer;
      await act(async () => {
        tree = ReactTestRenderer.create(<HomeScreen navigation={mockNavigation} />);
      });

      const text = collectText(tree.toJSON());
      expect(text).toContain('Achievement data is not configured yet.');
    });

    it('renders permission-denied and network error states without failing the Home Screen', async () => {
      jest.spyOn(StaffPerformanceService, 'getStaffTargetOverview').mockResolvedValueOnce({
        status: 'permission_denied',
        monthKey: currentMonthKey,
        target: null,
        errorMessage: 'You do not have permission to view target records.',
      });

      let tree!: ReactTestRenderer.ReactTestRenderer;
      await act(async () => {
        tree = ReactTestRenderer.create(<HomeScreen navigation={mockNavigation} />);
      });

      expect(collectText(tree.toJSON())).toContain('You do not have permission to view target records.');
      expect(collectText(tree.toJSON())).toContain('Quick Actions');

      jest.spyOn(StaffPerformanceService, 'getStaffTargetOverview').mockResolvedValueOnce({
        status: 'network_error',
        monthKey: currentMonthKey,
        target: null,
        errorMessage: 'Unable to load monthly target. Pull down to refresh.',
      });

      await act(async () => {
        tree.update(<HomeScreen navigation={mockNavigation} />);
      });
      // Trigger Retry button on network error after re-mounting
      let netTree!: ReactTestRenderer.ReactTestRenderer;
      await act(async () => {
        netTree = ReactTestRenderer.create(<HomeScreen navigation={mockNavigation} />);
      });
      expect(collectText(netTree.toJSON())).toContain('Unable to load monthly target. Pull down to refresh.');
      expect(collectText(netTree.toJSON())).toContain('Quick Actions');
    });
  });
});
