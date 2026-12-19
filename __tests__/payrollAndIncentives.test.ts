jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn().mockResolvedValue(true),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'staff_1' } })),
    getFirestore: jest.fn(() => ({})),
    getStorage: jest.fn(() => ({})),
  },
}));

import {
  calculateSalesIncentive,
  calculateNetPayable,
  getEffectiveSlipStatus,
} from '../src/utils/payrollUtils';
import { StaffPerformanceService } from '../src/services/staffPerformanceService';
import { PayrollService } from '../src/services/payrollService';
import { FirestoreSyncService } from '../src/services/firestoreSync';
import { StorageService } from '../src/services/storageService';
import { AuditService } from '../src/services/auditService';
import { SalarySlip, User } from '../src/types';

describe('Mobile Payroll, Salary & Incentives Module', () => {
  const staffUser: User = {
    id: 'staff_1',
    name: 'Ramesh Patel',
    email: 'ramesh@parthmobile.com',
    phone: '9876543210',
    role: 'staff',
    designation: 'Sales Executive',
    joinedDate: '2026-01-01',
    branchId: 'branch_1',
    basicSalary: 22000,
    monthlyTarget: 200000,
    isActive: true,
  };

  const adminUser: User = {
    ...staffUser,
    id: 'admin_1',
    name: 'Admin Owner',
    role: 'admin',
  };

  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('computes incentives and net payable identically to Admin Dashboard', () => {
    expect(calculateSalesIncentive(100000, 2.5, 'percentage_of_sales').amount).toBe(2500);
    expect(calculateSalesIncentive(100000, 0).isConfigured).toBe(false);
    expect(
      calculateNetPayable({
        basicSalary: 22000,
        salesIncentive: 2500,
        attendanceBonus: 0,
        additions: 500,
        deductions: 1000,
      })
    ).toBe(24000);
    expect(getEffectiveSlipStatus({ status: 'approved', isPaid: false })).toBe('approved');
  });

  it('returns unconfigured incentive state when no Admin target exists and does not write from staff client', async () => {
    jest.spyOn(FirestoreSyncService, 'fetchMySalesTargets').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getSalesTargets').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getAllUsers').mockResolvedValue([staffUser]);
    jest.spyOn(StorageService, 'getSales').mockResolvedValue([]);
    const saveTargetSpy = jest.spyOn(StorageService, 'saveSalesTarget');

    const target = await StaffPerformanceService.getStaffTarget('staff_1', '2026-12');
    expect(target.incentiveRuleType).toBe('unconfigured');
    expect(target.incentivePercent).toBe(0);
    expect(target.calculatedIncentive).toBe(0);
    expect(saveTargetSpy).not.toHaveBeenCalled();
  });

  it('fetches Admin-issued salary slip from Firestore and respects joinedDate bounds', async () => {
    const issuedSlip: SalarySlip = {
      id: 'slip_staff_1_2026-11',
      staffId: 'staff_1',
      staffName: 'Ramesh Patel',
      designation: 'Sales Executive',
      month: 'November 2026',
      monthKey: '2026-11',
      basicSalary: 22000,
      salesIncentive: 3000,
      attendanceBonus: 0,
      deductions: 500,
      netSalary: 24500,
      totalWorkingDays: 26,
      presentDays: 25,
      lateDays: 1,
      salesAchieved: 150000,
      generatedDate: '2026-12-01',
      status: 'paid',
      isPaid: true,
      paidDate: '2026-12-02',
    };

    jest.spyOn(FirestoreSyncService, 'fetchMySalarySlips').mockResolvedValue([issuedSlip]);

    const slip = await StaffPerformanceService.getSalarySlip(staffUser, '2026-11');
    expect(slip?.netSalary).toBe(24500);
    expect(slip?.isPaid).toBe(true);

    const preJoin = await StaffPerformanceService.getSalarySlip(staffUser, '2025-12');
    expect(preJoin).toBeNull();
  });

  it('blocks non-admin staff from confirming payroll payment and allows active Admin with audit log', async () => {
    const draftSlip: SalarySlip = {
      id: 'slip_staff_1_2026-12',
      staffId: 'staff_1',
      staffName: 'Ramesh Patel',
      designation: 'Sales Executive',
      month: 'December 2026',
      monthKey: '2026-12',
      basicSalary: 22000,
      salesIncentive: 0,
      attendanceBonus: 0,
      deductions: 0,
      netSalary: 22000,
      totalWorkingDays: 26,
      presentDays: 20,
      lateDays: 0,
      salesAchieved: 0,
      generatedDate: '2026-12-05',
      isPaid: false,
    };

    const staffAttempt = await PayrollService.confirmPayment(draftSlip.id, staffUser, {
      paymentDate: '2026-12-05',
      paymentMethod: 'UPI',
    });
    expect(staffAttempt.success).toBe(false);
    expect(staffAttempt.error).toContain('Unauthorized');

    jest.spyOn(StorageService, 'getSalarySlips').mockResolvedValue([draftSlip]);
    jest.spyOn(StorageService, 'saveSalarySlip').mockResolvedValue(undefined as any);
    const auditSpy = jest.spyOn(AuditService, 'logAction').mockResolvedValue(undefined as any);

    const adminAttempt = await PayrollService.confirmPayment(draftSlip.id, adminUser, {
      paymentDate: '2026-12-05',
      paymentMethod: 'Bank Transfer',
      paymentReference: 'UTR998877',
    });
    expect(adminAttempt.success).toBe(true);
    expect(adminAttempt.slip?.isPaid).toBe(true);
    expect(auditSpy).toHaveBeenCalledTimes(1);
  });

  it('excludes cancelled/refunded/reversed and duplicate sales from local achievedAmount preview', async () => {
    jest.spyOn(FirestoreSyncService, 'fetchMySalesTargets').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getSalesTargets').mockResolvedValue([]);
    jest.spyOn(StorageService, 'getAllUsers').mockResolvedValue([staffUser]);
    jest.spyOn(StorageService, 'getSales').mockResolvedValue([
      { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', saleDate: '2026-12-01', sellingAmount: 25000 } as any,
      { id: 's1', invoiceNumber: 'INV-1', soldByStaffId: 'staff_1', saleDate: '2026-12-01', sellingAmount: 25000 } as any,
      { id: 's2', invoiceNumber: 'INV-2', soldByStaffId: 'staff_1', saleDate: '2026-12-02', sellingAmount: 15000, status: 'cancelled' } as any,
      { id: 's3', invoiceNumber: 'INV-3', soldByStaffId: 'staff_1', saleDate: '2026-12-03', sellingAmount: 12000, isReversed: true } as any,
    ]);

    const target = await StaffPerformanceService.getStaffTarget('staff_1', '2026-12');
    expect(target.achievedAmount).toBe(25000);
    expect(target.achievedUnits).toBe(1);
    expect(target.incentivePercent).toBe(0);
    expect(target.calculatedIncentive).toBe(0);
  });

  it('includes sales incentive in generated slip ONLY when incentiveStatus is approved (excludes pending and rejected)', async () => {
    jest.spyOn(StorageService, 'getAttendanceRecords').mockResolvedValue([]);

    jest.spyOn(StaffPerformanceService, 'getStaffTarget').mockResolvedValueOnce({
      id: 'target_staff_1_2026-12',
      staffId: 'staff_1',
      staffName: 'Ramesh Patel',
      month: '2026-12',
      targetAmount: 100000,
      achievedAmount: 100000,
      targetUnits: 10,
      achievedUnits: 10,
      incentivePercent: 2,
      calculatedIncentive: 2000,
      incentiveRuleType: 'percentage_of_sales',
      incentiveStatus: 'approved',
    });
    const approvedSlip = await StaffPerformanceService.generateSalarySlip(staffUser, '2026-12');
    expect(approvedSlip.salesIncentive).toBe(2000);
    expect(approvedSlip.netSalary).toBe(24000);

    jest.spyOn(StaffPerformanceService, 'getStaffTarget').mockResolvedValueOnce({
      id: 'target_staff_1_2026-12',
      staffId: 'staff_1',
      staffName: 'Ramesh Patel',
      month: '2026-12',
      targetAmount: 100000,
      achievedAmount: 100000,
      targetUnits: 10,
      achievedUnits: 10,
      incentivePercent: 2,
      calculatedIncentive: 2000,
      incentiveRuleType: 'percentage_of_sales',
      incentiveStatus: 'pending',
    });
    const pendingSlip = await StaffPerformanceService.generateSalarySlip(staffUser, '2026-12');
    expect(pendingSlip.salesIncentive).toBe(0);
    expect(pendingSlip.netSalary).toBe(22000);

    jest.spyOn(StaffPerformanceService, 'getStaffTarget').mockResolvedValueOnce({
      id: 'target_staff_1_2026-12',
      staffId: 'staff_1',
      staffName: 'Ramesh Patel',
      month: '2026-12',
      targetAmount: 100000,
      achievedAmount: 100000,
      targetUnits: 10,
      achievedUnits: 10,
      incentivePercent: 2,
      calculatedIncentive: 2000,
      incentiveRuleType: 'percentage_of_sales',
      incentiveStatus: 'rejected',
    });
    const rejectedSlip = await StaffPerformanceService.generateSalarySlip(staffUser, '2026-12');
    expect(rejectedSlip.salesIncentive).toBe(0);
    expect(rejectedSlip.netSalary).toBe(22000);
  });
});
