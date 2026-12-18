import { SalarySlip, SalesTarget, User } from '../types';
import { StorageService } from './storageService';
import { FirestoreSyncService } from './firestoreSync';
import { getTodayDateString } from '../utils/format';
import { calculateNetPayable, resolvePayableIncentive } from '../utils/payrollUtils';
import {
  computeMonthlyLeadsPerformance,
  computeMonthlySalesPerformance,
  evaluateTargetIncentive,
  formatMonthLabel,
  getRecentMonthKeys,
  type EvaluatedTargetIncentive,
  type MonthlyLeadsPerformance,
  type MonthlySalesPerformance,
} from '../utils/targetPerformance';

export type StaffTargetOverviewStatus =
  | 'assigned'
  | 'unassigned'
  | 'permission_denied'
  | 'network_error';

export interface StaffTargetOverview {
  status: StaffTargetOverviewStatus;
  target: SalesTarget | null;
  monthKey: string;
  errorMessage?: string;
}

export interface SalesValueOverview {
  status: 'ready' | 'permission_denied' | 'network_error';
  totalValue: number;
}

export interface MonthlyPerformanceHistoryItem {
  monthKey: string;
  monthLabel: string;
  target: SalesTarget | null;
  sales: MonthlySalesPerformance;
  leads: MonthlyLeadsPerformance;
  incentive: EvaluatedTargetIncentive;
}

export interface StaffMonthlyPerformanceReport {
  status: StaffTargetOverviewStatus;
  monthKey: string;
  target: SalesTarget | null;
  sales: MonthlySalesPerformance;
  leads: MonthlyLeadsPerformance;
  incentive: EvaluatedTargetIncentive;
  history: MonthlyPerformanceHistoryItem[];
  errorMessage?: string;
}

const EXCLUDED_SALE_STATUSES = new Set([
  'pending',
  'cancelled',
  'canceled',
  'rejected',
  'draft',
  'void',
  'voided',
  'refunded',
  'reversed',
]);

/**
 * Filters second-hand sales to only eligible completed sales, excluding
 * pending/cancelled/rejected/draft/voided/refunded/reversed and duplicate records.
 * Single source of truth shared by Home Dashboard Sales Value and Buy & Sell → Sales.
 */
export function filterEligibleCompletedSales<T extends Record<string, any>>(
  sales: T[],
  options?: { staffId?: string; isAdmin?: boolean }
): T[] {
  if (!Array.isArray(sales) || sales.length === 0) return [];

  const seenKeys = new Set<string>();
  const eligible: T[] = [];

  for (const sale of sales) {
    if (!sale) continue;
    if (!options?.isAdmin && options?.staffId && sale.soldByStaffId !== options.staffId) {
      continue;
    }

    const status = String(sale.status || '').trim().toLowerCase();
    if (
      sale.isReversed === true ||
      sale.isCancelled === true ||
      sale.isRefunded === true ||
      sale.isVoided === true ||
      (status && EXCLUDED_SALE_STATUSES.has(status))
    ) {
      continue;
    }

    if ((sale.id && seenKeys.has(`id:${sale.id}`)) || (sale.invoiceNumber && seenKeys.has(`inv:${sale.invoiceNumber}`))) {
      continue;
    }
    if (sale.id) seenKeys.add(`id:${sale.id}`);
    if (sale.invoiceNumber) seenKeys.add(`inv:${sale.invoiceNumber}`);

    const amount = Number(sale.sellingAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      continue;
    }

    eligible.push(sale);
  }

  return eligible;
}

/**
 * Computes total monetary value of eligible completed second-hand sales.
 * Excludes cancelled, rejected, draft, voided, refunded, reversed, and duplicate records.
 */
export function calculateSalesValue(
  sales: any[],
  options?: { staffId?: string; isAdmin?: boolean }
): number {
  const eligible = filterEligibleCompletedSales(sales, options);
  const total = eligible.reduce((sum, sale) => sum + Number(sale.sellingAmount || 0), 0);
  return Math.round(total);
}

export class StaffPerformanceService {
  /**
   * Fetch and compute eligible Sales Value for the Home Screen Performance Overview.
   */
  static async getStaffSalesValueOverview(
    staffId: string,
    isAdmin: boolean = false
  ): Promise<SalesValueOverview> {
    if (!staffId) {
      return { status: 'ready', totalValue: 0 };
    }

    try {
      const remoteSales = isAdmin
        ? await FirestoreSyncService.fetchAllSecondHandSalesAdmin({ throwOnError: true })
        : await FirestoreSyncService.fetchMySecondHandSales(staffId, { throwOnError: true });
      if (remoteSales.length > 0) {
        return {
          status: 'ready',
          totalValue: calculateSalesValue(remoteSales, { staffId, isAdmin }),
        };
      }

      const localSales = await StorageService.getSales().catch(() => []);
      return {
        status: 'ready',
        totalValue: calculateSalesValue(localSales, { staffId, isAdmin }),
      };
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      const message = String(err?.message || '').toLowerCase();
      if (
        code === 'permission-denied' ||
        code.includes('permission-denied') ||
        message.includes('insufficient permissions')
      ) {
        return { status: 'permission_denied', totalValue: 0 };
      }

      const localSales = await StorageService.getSales().catch(() => []);
      if (localSales.length > 0) {
        return {
          status: 'ready',
          totalValue: calculateSalesValue(localSales, { staffId, isAdmin }),
        };
      }

      return { status: 'network_error', totalValue: 0 };
    }
  }
  /**
   * Owner-scoped monthly target retrieval for Home Screen display.
   * Uses Admin-configured `sales_targets` as the source of truth without inventing targets or achievements.
   */
  static async getStaffTargetOverview(
    staffId: string,
    monthKey: string = getTodayDateString().substring(0, 7)
  ): Promise<StaffTargetOverview> {
    if (!staffId) {
      return { status: 'unassigned', target: null, monthKey };
    }

    try {
      const remoteTargets = await FirestoreSyncService.fetchMySalesTargets(staffId, monthKey, {
        throwOnError: true,
      });
      const remoteTarget = (remoteTargets as SalesTarget[]).find(
        t => t && t.staffId === staffId && t.month === monthKey
      );

      if (remoteTarget) {
        await StorageService.saveSalesTarget(remoteTarget).catch(() => {});
        const hasAssigned =
          typeof remoteTarget.targetAmount === 'number' &&
          Number.isFinite(remoteTarget.targetAmount) &&
          remoteTarget.targetAmount > 0;
        return {
          status: hasAssigned ? 'assigned' : 'unassigned',
          target: remoteTarget,
          monthKey,
        };
      }

      const cachedTargets = await StorageService.getSalesTargets(monthKey).catch(() => []);
      const cachedTarget = cachedTargets.find(
        t => t && t.staffId === staffId && t.month === monthKey
      );

      if (cachedTarget && typeof cachedTarget.targetAmount === 'number' && cachedTarget.targetAmount > 0) {
        return {
          status: 'assigned',
          target: cachedTarget,
          monthKey,
        };
      }

      return {
        status: 'unassigned',
        target: cachedTarget || null,
        monthKey,
      };
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      const message = String(err?.message || '').toLowerCase();
      if (code === 'permission-denied' || code.includes('permission-denied') || message.includes('insufficient permissions')) {
        return {
          status: 'permission_denied',
          target: null,
          monthKey,
          errorMessage: 'You do not have permission to view target records.',
        };
      }

      const cachedTargets = await StorageService.getSalesTargets(monthKey).catch(() => []);
      const cachedTarget = cachedTargets.find(
        t => t && t.staffId === staffId && t.month === monthKey
      );
      if (cachedTarget && typeof cachedTarget.targetAmount === 'number' && cachedTarget.targetAmount > 0) {
        return {
          status: 'assigned',
          target: cachedTarget,
          monthKey,
        };
      }

      return {
        status: 'network_error',
        target: null,
        monthKey,
        errorMessage: 'Unable to load monthly target. Pull down to refresh.',
      };
    }
  }

  /**
   * Owner-scoped monthly Sales Performance (automatically calculated from verified eligible sales),
   * separate Leads Performance, Incentive evaluation, and previous-month history.
   */
  static async getStaffMonthlyPerformance(
    staffId: string,
    monthKey: string = getTodayDateString().substring(0, 7),
    historyCount: number = 6
  ): Promise<StaffMonthlyPerformanceReport> {
    const emptySales = computeMonthlySalesPerformance({ sales: [], target: null, staffId, monthKey });
    const emptyLeads = computeMonthlyLeadsPerformance({ leads: [], staffId, monthKey });
    const emptyIncentive = evaluateTargetIncentive({ target: null, salesPerformance: emptySales });

    if (!staffId) {
      return {
        status: 'unassigned',
        monthKey,
        target: null,
        sales: emptySales,
        leads: emptyLeads,
        incentive: emptyIncentive,
        history: [],
      };
    }

    try {
      const [remoteTargets, remoteSecondHandSales, localLeads] = await Promise.all([
        FirestoreSyncService.fetchMySalesTargets(staffId, undefined, { throwOnError: true }),
        FirestoreSyncService.fetchMySecondHandSales(staffId, { throwOnError: false }).catch(() => []),
        StorageService.getLeads().catch(() => []),
      ]);

      const cachedTargets = await StorageService.getSalesTargets().catch(() => []);
      const allTargets: SalesTarget[] =
        Array.isArray(remoteTargets) && remoteTargets.length > 0
          ? (remoteTargets as SalesTarget[])
          : cachedTargets.filter(t => t && t.staffId === staffId);

      const localSales = await StorageService.getSales().catch(() => []);
      const mergedSecondHandMap = new Map<string, any>();
      for (const s of [...localSales, ...remoteSecondHandSales]) {
        if (s && s.id) mergedSecondHandMap.set(s.id, s);
      }
      const allSales = Array.from(mergedSecondHandMap.values());

      const monthKeys = getRecentMonthKeys(monthKey, Math.max(1, historyCount));
      const buildForMonth = (mk: string): MonthlyPerformanceHistoryItem => {
        const tgt = allTargets.find(t => t && t.staffId === staffId && t.month === mk) || null;
        const sPerf = computeMonthlySalesPerformance({ sales: allSales, target: tgt, staffId, monthKey: mk });
        const lPerf = computeMonthlyLeadsPerformance({ leads: localLeads, staffId, monthKey: mk });
        const inc = evaluateTargetIncentive({ target: tgt, salesPerformance: sPerf });
        return {
          monthKey: mk,
          monthLabel: formatMonthLabel(mk),
          target: tgt,
          sales: sPerf,
          leads: lPerf,
          incentive: inc,
        };
      };

      const current = buildForMonth(monthKey);
      const history = monthKeys.slice(1).map(buildForMonth);

      return {
        status: current.sales.hasAssignedTarget ? 'assigned' : 'unassigned',
        monthKey,
        target: current.target,
        sales: current.sales,
        leads: current.leads,
        incentive: current.incentive,
        history,
      };
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      const message = String(err?.message || '').toLowerCase();
      if (code === 'permission-denied' || code.includes('permission-denied') || message.includes('insufficient permissions')) {
        return {
          status: 'permission_denied',
          monthKey,
          target: null,
          sales: emptySales,
          leads: emptyLeads,
          incentive: emptyIncentive,
          history: [],
          errorMessage: 'You do not have permission to view target records.',
        };
      }
      return {
        status: 'network_error',
        monthKey,
        target: null,
        sales: emptySales,
        leads: emptyLeads,
        incentive: emptyIncentive,
        history: [],
        errorMessage: 'Unable to load monthly target. Pull down to refresh.',
      };
    }
  }
  /**
   * Get monthly sales target for staff (read-only from Firestore/local cache; never writes from staff client).
   */
  static async getStaffTarget(staffId: string, monthKey: string = getTodayDateString().substring(0, 7)): Promise<SalesTarget> {
    const remoteTargets = await FirestoreSyncService.fetchMySalesTargets(staffId, monthKey).catch(() => []);
    let target = (remoteTargets as SalesTarget[]).find(t => t.staffId === staffId && t.month === monthKey);

    if (!target) {
      const targets = await StorageService.getSalesTargets(monthKey);
      target = targets.find(t => t.staffId === staffId);
    }

    if (!target) {
      const users = await StorageService.getAllUsers();
      const staffUser = users.find(u => u.id === staffId);
      const sales = await StorageService.getSales();
      const seenIds = new Set<string>();
      const monthSales = sales.filter(s => {
        if (!s || s.soldByStaffId !== staffId || !String(s.saleDate || '').startsWith(monthKey)) {
          return false;
        }
        const status = String((s as any).status || '').toLowerCase();
        if (
          (s as any).isReversed === true ||
          (s as any).isCancelled === true ||
          ['cancelled', 'canceled', 'refunded', 'rejected', 'reversed'].includes(status)
        ) {
          return false;
        }
        const dedupeKey = s.id || s.invoiceNumber;
        if (dedupeKey) {
          if (seenIds.has(dedupeKey)) return false;
          seenIds.add(dedupeKey);
        }
        return true;
      });
      const achievedAmount = monthSales.reduce((sum, s) => sum + (Number(s.sellingAmount) || 0), 0);

      return {
        id: `target_${staffId}_${monthKey}`,
        staffId,
        staffName: staffUser?.name || 'Staff Member',
        month: monthKey,
        targetAmount: staffUser?.monthlyTarget || 0,
        achievedAmount,
        targetUnits: 0,
        achievedUnits: monthSales.length,
        incentivePercent: 0,
        calculatedIncentive: 0,
        incentiveRuleType: 'unconfigured',
        incentiveStatus: 'pending',
      };
    }

    return target;
  }

  /**
   * Update staff target configuration (Admin/Manager action)
   */
  static async updateStaffTarget(target: SalesTarget): Promise<void> {
    await StorageService.saveSalesTarget(target);
  }

  /**
   * Generate local preview Salary Slip for ongoing month when no Admin-issued slip exists yet.
   * Uses actual configured salary and Admin-configured incentive rate without inventing arbitrary bonuses or deductions.
   */
  static async generateSalarySlip(
    staff: User,
    monthKey: string = getTodayDateString().substring(0, 7)
  ): Promise<SalarySlip> {
    const target = await this.getStaffTarget(staff.id, monthKey);
    const attendanceRecords = await StorageService.getAttendanceRecords(staff.id);
    const monthAttendance = attendanceRecords.filter(r => r.date.startsWith(monthKey));

    const totalWorkingDays = 26;
    const presentDays = monthAttendance.filter(r => r.status === 'present' || r.status === 'late' || r.status === 'half_day').length;
    const lateDays = monthAttendance.filter(r => r.isLate).length;

    const incCalc = resolvePayableIncentive(target);

    const basicSalary = Number(staff.basicSalary ?? 0);
    const salesIncentive = incCalc.amount;
    const attendanceBonus = 0;
    const deductions = 0;
    const netSalary = calculateNetPayable({
      basicSalary,
      salesIncentive,
      attendanceBonus,
      additions: 0,
      deductions,
    });

    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];
    const [year, monthNum] = monthKey.split('-');
    const monthName = `${monthNames[parseInt(monthNum, 10) - 1]} ${year}`;

    return {
      id: `slip_${staff.id}_${monthKey}`,
      staffId: staff.id,
      staffName: staff.name,
      designation: staff.designation || 'Staff',
      ...(staff.branchId ? { branchId: staff.branchId } : {}),
      month: monthName,
      monthKey,
      basicSalary,
      salesIncentive,
      incentivePercent: target.incentivePercent,
      incentiveBreakdown: incCalc.breakdown,
      attendanceBonus,
      additions: 0,
      deductions,
      netSalary,
      totalWorkingDays,
      presentDays,
      lateDays,
      salesAchieved: target.achievedAmount,
      generatedDate: getTodayDateString(),
      status: 'draft',
      isPaid: false,
    };
  }

  /**
   * Fetch all salary slips for a staff member (Firestore owner-scoped first, local cache fallback).
   */
  static async getSalaryHistory(staffId: string): Promise<SalarySlip[]> {
    const remoteSlips = await FirestoreSyncService.fetchMySalarySlips(staffId).catch(() => []);
    if (Array.isArray(remoteSlips) && remoteSlips.length > 0) {
      return (remoteSlips as SalarySlip[]).sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    }
    const localSlips = await StorageService.getSalarySlips();
    return localSlips
      .filter(s => s.staffId === staffId)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }

  /**
   * Fetch official salary slip for a staff member and month
   * Returns null if no record exists for that period or prior to joinedDate
   */
  static async getSalarySlip(
    staff: User,
    monthKey: string = getTodayDateString().substring(0, 7)
  ): Promise<SalarySlip | null> {
    const currentMonthKey = getTodayDateString().substring(0, 7);

    // If month is prior to employee's joining date or in the future
    if (staff.joinedDate && monthKey < staff.joinedDate.substring(0, 7)) {
      return null;
    }
    if (monthKey > currentMonthKey) {
      return null;
    }

    // 1. Check Firestore owner-scoped salary slips for Admin-issued/approved/paid slip
    const history = await this.getSalaryHistory(staff.id);
    const storedSlip = history.find(s => s.monthKey === monthKey);
    if (storedSlip) {
      return storedSlip;
    }

    // 2. If it's the current ongoing month, dynamically compute read-only preview
    if (monthKey === currentMonthKey) {
      return this.generateSalarySlip(staff, monthKey);
    }

    // Past month with no official record issued
    return null;
  }
}
