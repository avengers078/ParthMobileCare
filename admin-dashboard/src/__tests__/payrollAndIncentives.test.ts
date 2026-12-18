import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  calculateSalesIncentive,
  calculateNetPayable,
  getEffectiveSlipStatus,
  resolvePayableIncentive,
} from '../utils/payrollUtils';

describe('Admin Payroll & Incentives Calculations', () => {
  it('computes percentage-of-sales incentives and handles unconfigured rates safely', () => {
    expect(calculateSalesIncentive(150000, 2, 'percentage_of_sales')).toEqual({
      amount: 3000,
      breakdown: '2% of ₹1,50,000 sales',
      isConfigured: true,
    });

    expect(calculateSalesIncentive(150000, 0, 'unconfigured')).toEqual({
      amount: 0,
      breakdown: 'Unconfigured (no active incentive rate)',
      isConfigured: false,
    });

    expect(calculateSalesIncentive(150000, 0)).toEqual({
      amount: 0,
      breakdown: 'Unconfigured (no active incentive rate)',
      isConfigured: false,
    });
  });

  it('computes net payable consistently with additions and deductions and clamps at zero', () => {
    expect(
      calculateNetPayable({
        basicSalary: 25000,
        salesIncentive: 3000,
        attendanceBonus: 1000,
        additions: 500,
        deductions: 1500,
      })
    ).toBe(28000);

    expect(
      calculateNetPayable({
        basicSalary: 5000,
        deductions: 8000,
      })
    ).toBe(0);
  });

  it('resolves canonical slip lifecycle status consistently', () => {
    expect(getEffectiveSlipStatus(null)).toBe('unissued');
    expect(getEffectiveSlipStatus({ status: 'draft', isPaid: false })).toBe('draft');
    expect(getEffectiveSlipStatus({ status: 'approved', isPaid: false })).toBe('approved');
    expect(getEffectiveSlipStatus({ status: 'paid', isPaid: true })).toBe('paid');
    expect(getEffectiveSlipStatus({ isPaid: true })).toBe('paid');
  });

  it('keeps explicit 0% incentive rate as 0% and unconfigured without 2% fallback', () => {
    const zeroRate = calculateSalesIncentive(200000, 0, 'percentage_of_sales');
    expect(zeroRate.amount).toBe(0);
    expect(zeroRate.isConfigured).toBe(false);
  });

  it('calculates net salary with Additional Bonus for Good Work (0, positive, and invalid/negative)', () => {
    expect(
      calculateNetPayable({
        basicSalary: 20000,
        salesIncentive: 1500,
        attendanceBonus: 0,
        additions: 0,
        deductions: 0,
      })
    ).toBe(21500);

    expect(
      calculateNetPayable({
        basicSalary: 20000,
        salesIncentive: 1500,
        attendanceBonus: 0,
        additions: 2500,
        deductions: 0,
      })
    ).toBe(24000);

    expect(
      calculateNetPayable({
        basicSalary: 20000,
        salesIncentive: 1500,
        attendanceBonus: 0,
        additions: -500,
        deductions: 0,
      })
    ).toBe(21500);
  });

  it('PayrollPage Generate Monthly Salary Slip modal exposes only Additional Bonus for Good Work and removes obsolete fields', () => {
    const payrollPagePath = path.resolve(__dirname, '../pages/PayrollPage.tsx');
    const source = fs.readFileSync(payrollPagePath, 'utf8');

    expect(source).toContain('label="Additional Bonus for Good Work (₹)"');
    expect(source).toContain('label="Basic Salary (₹)"');
    expect(source).toContain('label="Sales Target Incentive (₹)"');
    expect(source).toContain('label="Working Days"');
    expect(source).toContain('label="Present Days"');
    expect(source).toContain('label="Late Arrivals"');

    expect(source).not.toContain('label="Attendance Bonus (₹)"');
    expect(source).not.toContain('label="Additional Adjustments (₹)"');
    expect(source).not.toContain('label="Deductions (₹)"');
    expect(source).not.toContain('label="Addition Reason (Optional)"');
    expect(source).not.toContain('label="Deduction Reason (Optional)"');
  });

  it('includes sales incentive ONLY when incentiveStatus is approved (excludes pending and rejected)', () => {
    const approved = resolvePayableIncentive({
      achievedAmount: 100000,
      incentivePercent: 3,
      incentiveRuleType: 'percentage_of_sales',
      incentiveStatus: 'approved',
    });
    expect(approved.amount).toBe(3000);
    expect(approved.isConfigured).toBe(true);

    const pending = resolvePayableIncentive({
      achievedAmount: 100000,
      incentivePercent: 3,
      incentiveRuleType: 'percentage_of_sales',
      incentiveStatus: 'pending',
    });
    expect(pending.amount).toBe(0);
    expect(pending.breakdown).toContain('pending');

    const rejected = resolvePayableIncentive({
      achievedAmount: 100000,
      incentivePercent: 3,
      incentiveRuleType: 'percentage_of_sales',
      incentiveStatus: 'rejected',
    });
    expect(rejected.amount).toBe(0);
    expect(rejected.breakdown).toContain('rejected');

    // Verify pending incentive does not inflate Net Payable
    expect(
      calculateNetPayable({
        basicSalary: 20000,
        salesIncentive: pending.amount,
        attendanceBonus: 0,
        additions: 500,
        deductions: 0,
      })
    ).toBe(20500);
  });
});
