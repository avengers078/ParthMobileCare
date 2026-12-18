import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  computeMonthlyLeadsPerformance,
  computeMonthlySalesPerformance,
  evaluateTargetIncentive,
  getMonthKeyIST,
  getRecentMonthKeys,
} from '../src/utils/targetPerformance';
import { StaffPerformanceService } from '../src/services/staffPerformanceService';
import { FirestoreSyncService } from '../src/services/firestoreSync';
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

describe('Monthly Sales & Leads Target & Achievement System (RN)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    StorageService.clearMemoryCache();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('computes IST month boundaries accurately without timezone shifts', () => {
    // 2026-11-30T19:00:00Z is 2026-12-01T00:30:00+05:30 (December in IST)
    expect(getMonthKeyIST('2026-11-30T19:00:00.000Z')).toBe('2026-12');
    expect(getMonthKeyIST('2026-12-01')).toBe('2026-12');
    expect(getRecentMonthKeys('2026-02', 3)).toEqual(['2026-02', '2026-01', '2025-12']);
  });

  it('calculates sales achievement only from eligible completed sales for the staff member and month, excluding duplicates & invalid statuses', () => {
    const sales = [
      { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 80000, saleDate: '2026-12-05', status: 'completed' },
      // Duplicate invoice number
      { id: 's1_dup', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', sellingAmount: 80000, saleDate: '2026-12-05', status: 'completed' },
      // Another eligible sale in Dec
      { id: 's2', invoiceNumber: 'INV-2', soldByStaffId: 'staff_1', sellingAmount: 40000, saleDate: '2026-12-10', status: 'completed' },
      // Excluded statuses
      { id: 's3', invoiceNumber: 'INV-3', soldByStaffId: 'staff_1', sellingAmount: 50000, saleDate: '2026-12-11', status: 'cancelled' },
      { id: 's4', invoiceNumber: 'INV-4', soldByStaffId: 'staff_1', sellingAmount: 50000, saleDate: '2026-12-11', status: 'refunded' },
      { id: 's5', invoiceNumber: 'INV-5', soldByStaffId: 'staff_1', sellingAmount: 50000, saleDate: '2026-12-11', status: 'pending' },
      { id: 's6', invoiceNumber: 'INV-6', soldByStaffId: 'staff_1', sellingAmount: 50000, saleDate: '2026-12-11', isReversed: true },
      // Different staff
      { id: 's7', invoiceNumber: 'INV-7', soldByStaffId: 'staff_2', sellingAmount: 90000, saleDate: '2026-12-12', status: 'completed' },
      // Previous month
      { id: 's8', invoiceNumber: 'INV-8', soldByStaffId: 'staff_1', sellingAmount: 30000, saleDate: '2026-11-20', status: 'completed' },
    ];

    // Ignores stale manual achievedAmount (999999) on target doc
    const perf = computeMonthlySalesPerformance({
      sales,
      target: { staffId: 'staff_1', month: '2026-12', targetAmount: 200000, achievedAmount: 999999 },
      staffId: 'staff_1',
      monthKey: '2026-12',
    });

    expect(perf.hasAssignedTarget).toBe(true);
    expect(perf.targetAmount).toBe(200000);
    expect(perf.achievedAmount).toBe(120000);
    expect(perf.achievedUnits).toBe(2);
    expect(perf.remainingAmount).toBe(80000);
    expect(perf.progressPercent).toBe(60);
    expect(perf.isTargetCompleted).toBe(false);
    expect(perf.completionStatus).toBe('in_progress');
  });

  it('tracks monthly leads generated, converted, and same-month cohort conversion percentage without inflation from prior-month conversions', () => {
    const leads = [
      { id: 'l1', createdBy: 'staff_1', status: 'new', createdAt: '2026-12-02T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z' },
      { id: 'l2', createdBy: 'staff_1', status: 'purchased', createdAt: '2026-12-04T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z' },
      { id: 'l3', createdBy: 'staff_1', status: 'lost', createdAt: '2026-12-05T10:00:00.000Z', updatedAt: '2026-12-06T10:00:00.000Z' },
      // Previous-month (Nov) lead converted in Dec -> increments convertedCount, NOT Dec cohort conversion rate
      { id: 'l_prev', createdBy: 'staff_1', status: 'purchased', createdAt: '2026-11-20T10:00:00.000Z', convertedAt: '2026-12-07T10:00:00.000Z' },
      { id: 'l4', createdBy: 'staff_1', status: 'purchased', createdAt: '2026-12-08T10:00:00.000Z', isDeleted: true },
      { id: 'l5', createdBy: 'staff_2', status: 'purchased', createdAt: '2026-12-08T10:00:00.000Z' },
    ];

    const leadsPerf = computeMonthlyLeadsPerformance({ leads, staffId: 'staff_1', monthKey: '2026-12' });
    expect(leadsPerf.generatedCount).toBe(3);
    expect(leadsPerf.convertedCount).toBe(2);
    expect(leadsPerf.cohortConvertedCount).toBe(1);
    expect(leadsPerf.conversionPercent).toBe(33.3);
  });

  it('evaluates incentive eligibility threshold and avoids calculating when unconfigured', () => {
    const perf60 = computeMonthlySalesPerformance({
      sales: [{ id: 's1', soldByStaffId: 'staff_1', sellingAmount: 120000, saleDate: '2026-12-05', status: 'completed' }],
      target: { staffId: 'staff_1', month: '2026-12', targetAmount: 200000 },
      staffId: 'staff_1',
      monthKey: '2026-12',
    });

    // Unconfigured
    const unconf = evaluateTargetIncentive({ target: { staffId: 'staff_1', month: '2026-12', targetAmount: 200000, incentivePercent: 0, incentiveRuleType: 'unconfigured' }, salesPerformance: perf60 });
    expect(unconf.isConfigured).toBe(false);
    expect(unconf.amount).toBe(0);

    // Requires 100% target completion -> not earned at 60%
    const notMet = evaluateTargetIncentive({
      target: { staffId: 'staff_1', month: '2026-12', targetAmount: 200000, incentivePercent: 2, incentiveRuleType: 'percentage_of_sales', incentiveThresholdPercent: 100 },
      salesPerformance: perf60,
    });
    expect(notMet.isConfigured).toBe(true);
    expect(notMet.isEligible).toBe(false);
    expect(notMet.isEarned).toBe(false);
    expect(notMet.amount).toBe(0);

    // Threshold 50% -> earned at 60%
    const met = evaluateTargetIncentive({
      target: { staffId: 'staff_1', month: '2026-12', targetAmount: 200000, incentivePercent: 2, incentiveRuleType: 'percentage_of_sales', incentiveThresholdPercent: 50, incentiveStatus: 'approved' },
      salesPerformance: perf60,
    });
    expect(met.isEligible).toBe(true);
    expect(met.isEarned).toBe(true);
    expect(met.amount).toBe(2400);
  });

  it('builds owner-scoped monthly performance and previous-month history cleanly', async () => {
    jest.spyOn(FirestoreSyncService, 'fetchMySalesTargets').mockResolvedValue([
      { id: 'target_staff_1_2026-12', staffId: 'staff_1', staffName: 'Ramesh', month: '2026-12', targetAmount: 100000, achievedAmount: 0, targetUnits: 0, achievedUnits: 0, incentivePercent: 2, calculatedIncentive: 0, incentiveRuleType: 'percentage_of_sales', incentiveThresholdPercent: 100, incentiveStatus: 'approved' },
      { id: 'target_staff_1_2026-11', staffId: 'staff_1', staffName: 'Ramesh', month: '2026-11', targetAmount: 150000, achievedAmount: 0, targetUnits: 0, achievedUnits: 0, incentivePercent: 2, calculatedIncentive: 0, incentiveRuleType: 'percentage_of_sales', incentiveThresholdPercent: 100, incentiveStatus: 'approved' },
    ]);
    jest.spyOn(FirestoreSyncService, 'fetchMySecondHandSales').mockResolvedValue([
      { id: 'sale_dec', soldByStaffId: 'staff_1', sellingAmount: 110000, saleDate: '2026-12-10', status: 'completed' },
      { id: 'sale_nov', soldByStaffId: 'staff_1', sellingAmount: 90000, saleDate: '2026-11-15', status: 'completed' },
    ]);
    jest.spyOn(StorageService, 'getLeads').mockResolvedValue([
      { id: 'lead_dec', createdBy: 'staff_1', status: 'purchased', createdAt: '2026-12-03', updatedAt: '2026-12-09' } as any,
      { id: 'lead_nov', createdBy: 'staff_1', status: 'new', createdAt: '2026-11-05', updatedAt: '2026-11-05' } as any,
    ]);

    const report = await StaffPerformanceService.getStaffMonthlyPerformance('staff_1', '2026-12', 3);
    expect(report.status).toBe('assigned');
    expect(report.sales.achievedAmount).toBe(110000);
    expect(report.sales.isExceeded).toBe(true);
    expect(report.leads.generatedCount).toBe(1);
    expect(report.leads.convertedCount).toBe(1);
    expect(report.incentive.amount).toBe(2200);
    expect(report.history).toHaveLength(2);
    expect(report.history[0].monthKey).toBe('2026-11');
    expect(report.history[0].sales.achievedAmount).toBe(90000);
    expect(report.history[0].leads.generatedCount).toBe(1);
    expect(report.history[0].leads.convertedCount).toBe(0);
  });
});
