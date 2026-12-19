import { describe, it, expect } from 'vitest';
import {
  computeMonthlyLeadsPerformance,
  computeMonthlySalesPerformance,
  evaluateTargetIncentive,
  getMonthKeyIST,
} from '../utils/targetPerformance';

describe('Admin Dashboard Monthly Sales & Leads Target Performance', () => {
  it('excludes invalid statuses and attributes sales only to the selling staff member in the IST month', () => {
    const sales = [
      { id: 's1', invoiceNumber: 'INV-10', soldByStaffId: 'staff_a', sellingAmount: 100000, saleDate: '2026-12-05', status: 'completed' },
      { id: 's2', invoiceNumber: 'INV-11', soldByStaffId: 'staff_a', sellingAmount: 50000, saleDate: '2026-12-12', status: 'cancelled' },
      { id: 's3', invoiceNumber: 'INV-12', soldByStaffId: 'staff_b', sellingAmount: 75000, saleDate: '2026-12-12', status: 'completed' },
    ];

    const perf = computeMonthlySalesPerformance({
      sales,
      target: { staffId: 'staff_a', month: '2026-12', targetAmount: 200000, achievedAmount: 0 },
      staffId: 'staff_a',
      monthKey: '2026-12',
    });

    expect(perf.achievedAmount).toBe(100000);
    expect(perf.remainingAmount).toBe(100000);
    expect(perf.progressPercent).toBe(50);
    expect(perf.isTargetCompleted).toBe(false);
  });

  it('keeps leads metrics independent of sales revenue and separates same-month cohort conversions from prior-month conversions', () => {
    const leads = [
      { id: 'l1', createdBy: 'staff_a', status: 'purchased', createdAt: '2026-12-01', convertedAt: '2026-12-15' },
      { id: 'l2', createdBy: 'staff_a', status: 'follow_up', createdAt: '2026-12-03' },
      { id: 'l_prev', createdBy: 'staff_a', status: 'purchased', createdAt: '2026-11-25', convertedAt: '2026-12-04' },
    ];

    const lPerf = computeMonthlyLeadsPerformance({ leads, staffId: 'staff_a', monthKey: '2026-12' });
    expect(lPerf.generatedCount).toBe(2);
    expect(lPerf.convertedCount).toBe(2);
    expect(lPerf.cohortConvertedCount).toBe(1);
    expect(lPerf.conversionPercent).toBe(50);
    expect(getMonthKeyIST('2026-11-30T19:00:00.000Z')).toBe('2026-12');
  });

  it('evaluates incentive eligibility threshold accurately without fabricating unconfigured rules', () => {
    const salesPerf = computeMonthlySalesPerformance({
      sales: [{ id: 's1', soldByStaffId: 'staff_a', sellingAmount: 200000, saleDate: '2026-12-10', status: 'completed' }],
      target: { staffId: 'staff_a', month: '2026-12', targetAmount: 200000 },
      staffId: 'staff_a',
      monthKey: '2026-12',
    });

    const earned = evaluateTargetIncentive({
      target: {
        staffId: 'staff_a',
        month: '2026-12',
        targetAmount: 200000,
        incentivePercent: 3,
        incentiveRuleType: 'percentage_of_sales',
        incentiveThresholdPercent: 100,
        incentiveStatus: 'approved',
      },
      salesPerformance: salesPerf,
    });
    expect(earned.isConfigured).toBe(true);
    expect(earned.isEarned).toBe(true);
    expect(earned.amount).toBe(6000);

    const unconfigured = evaluateTargetIncentive({
      target: {
        staffId: 'staff_a',
        month: '2026-12',
        targetAmount: 200000,
        incentivePercent: 0,
        incentiveRuleType: 'unconfigured',
      },
      salesPerformance: salesPerf,
    });
    expect(unconfigured.isConfigured).toBe(false);
    expect(unconfigured.amount).toBe(0);
  });
});
