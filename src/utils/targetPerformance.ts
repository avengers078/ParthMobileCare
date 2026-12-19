export type SaleCategory = 'normal_mobile' | 'second_hand' | 'accessories';

export interface SalesTargetLike {
  id?: string;
  staffId: string;
  staffName?: string;
  month: string;
  targetAmount: number;
  achievedAmount?: number;
  targetUnits?: number;
  achievedUnits?: number;
  incentivePercent?: number;
  calculatedIncentive?: number;
  incentiveStatus?: 'pending' | 'approved' | 'rejected';
  incentiveRuleType?: 'percentage_of_sales' | 'unconfigured';
  incentiveThresholdPercent?: number;
}

export interface SalesCategoryBreakdown {
  secondHand: number;
  normalMobile: number;
  accessories: number;
}

export interface MonthlySalesPerformance {
  monthKey: string;
  hasAssignedTarget: boolean;
  targetAmount: number;
  achievedAmount: number;
  achievedUnits: number;
  remainingAmount: number;
  progressPercent: number;
  visualProgressPercent: number;
  isTargetCompleted: boolean;
  isExceeded: boolean;
  completionStatus: 'no_target' | 'in_progress' | 'target_met' | 'exceeded';
  categoryBreakdown: SalesCategoryBreakdown;
}

export interface MonthlyLeadsPerformance {
  monthKey: string;
  generatedCount: number;
  convertedCount: number;
  cohortConvertedCount: number;
  conversionPercent: number;
}

export interface EvaluatedTargetIncentive {
  isConfigured: boolean;
  isEligible: boolean;
  isEarned: boolean;
  incentivePercent: number;
  thresholdPercent: number;
  amount: number;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  breakdown: string;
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
 * Extracts YYYY-MM in IST (UTC+05:30) from YYYY-MM-DD, ISO timestamps, or Firestore Timestamps.
 */
export function getMonthKeyIST(raw: any): string {
  if (!raw) return '';
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed.slice(0, 7);
    }
    if (/^\d{4}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      const istMs = parsed.getTime() + 330 * 60 * 1000;
      return new Date(istMs).toISOString().slice(0, 7);
    }
    const match = trimmed.match(/^(\d{4}-\d{2})/);
    return match ? match[1] : '';
  }
  if (typeof raw?.toDate === 'function') {
    const d = raw.toDate();
    if (d instanceof Date && !Number.isNaN(d.getTime())) {
      const istMs = d.getTime() + 330 * 60 * 1000;
      return new Date(istMs).toISOString().slice(0, 7);
    }
  }
  if (typeof raw?.seconds === 'number') {
    const istMs = raw.seconds * 1000 + 330 * 60 * 1000;
    return new Date(istMs).toISOString().slice(0, 7);
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const istMs = raw.getTime() + 330 * 60 * 1000;
    return new Date(istMs).toISOString().slice(0, 7);
  }
  return '';
}

export function getRecentMonthKeys(baseMonthKey: string, count: number = 6): string[] {
  const match = String(baseMonthKey || '').match(/^(\d{4})-(\d{2})$/);
  if (!match) return [];
  const startYear = parseInt(match[1], 10);
  const startMonth = parseInt(match[2], 10) - 1;
  const keys: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(startYear, startMonth - i, 1));
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    keys.push(`${y}-${m}`);
  }
  return keys;
}

export function formatMonthLabel(monthKey: string): string {
  const match = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
  if (!match) return monthKey;
  const names = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const idx = parseInt(match[2], 10) - 1;
  return names[idx] ? `${names[idx]} ${match[1]}` : monthKey;
}

/**
 * Filters sales transactions to eligible completed sales, deduplicated across IDs and invoices.
 * Excludes pending, cancelled, rejected, draft, voided, refunded, and reversed records.
 */
export function filterEligibleSalesForTarget<T extends Record<string, any>>(
  sales: T[],
  options?: { staffId?: string; monthKey?: string }
): T[] {
  if (!Array.isArray(sales) || sales.length === 0) return [];

  const seenKeys = new Set<string>();
  const eligible: T[] = [];

  for (const sale of sales) {
    if (!sale || sale.isDeleted === true) continue;

    if (options?.staffId && sale.soldByStaffId !== options.staffId) {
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

    if (
      (sale.id && seenKeys.has(`id:${sale.id}`)) ||
      (sale.invoiceNumber && seenKeys.has(`inv:${String(sale.invoiceNumber).trim().toUpperCase()}`))
    ) {
      continue;
    }
    if (sale.id) seenKeys.add(`id:${sale.id}`);
    if (sale.invoiceNumber) {
      seenKeys.add(`inv:${String(sale.invoiceNumber).trim().toUpperCase()}`);
    }

    const amount = Number(
      sale.netSellingAmount ?? sale.sellingAmount ?? sale.saleAmount ?? sale.totalAmount
    );
    if (!Number.isFinite(amount) || amount <= 0) {
      continue;
    }

    if (options?.monthKey) {
      const saleMonth = getMonthKeyIST(sale.completedAt || sale.saleDate || sale.createdAt);
      if (saleMonth !== options.monthKey) {
        continue;
      }
    }

    eligible.push(sale);
  }

  return eligible;
}

export function computeMonthlySalesPerformance(params: {
  sales: Array<Record<string, any>>;
  target?: SalesTargetLike | null;
  staffId: string;
  monthKey: string;
}): MonthlySalesPerformance {
  const { sales, target, staffId, monthKey } = params;
  const eligible = filterEligibleSalesForTarget(sales, { staffId, monthKey });

  let secondHandTotal = 0;
  let normalMobileTotal = 0;
  let accessoriesTotal = 0;

  for (const s of eligible) {
    const amt = Number(s.netSellingAmount ?? s.sellingAmount ?? s.saleAmount ?? s.totalAmount ?? 0);
    if (s.category === 'normal_mobile') {
      normalMobileTotal += amt;
    } else if (s.category === 'accessories') {
      accessoriesTotal += amt;
    } else {
      secondHandTotal += amt;
    }
  }

  const achievedAmount = Math.round(secondHandTotal + normalMobileTotal + accessoriesTotal);
  const achievedUnits = eligible.length;

  const rawTarget = Number(target?.targetAmount);
  const hasAssignedTarget = Boolean(target) && Number.isFinite(rawTarget) && rawTarget > 0;
  const targetAmount = hasAssignedTarget ? Math.round(rawTarget) : 0;

  const remainingAmount = hasAssignedTarget ? Math.max(targetAmount - achievedAmount, 0) : 0;
  const rawProgress = hasAssignedTarget ? (achievedAmount / targetAmount) * 100 : 0;
  const progressPercent = Math.round(rawProgress * 10) / 10;
  const visualProgressPercent = Math.min(100, Math.max(0, progressPercent));
  const isTargetCompleted = hasAssignedTarget && achievedAmount >= targetAmount;
  const isExceeded = hasAssignedTarget && achievedAmount > targetAmount;

  const completionStatus: MonthlySalesPerformance['completionStatus'] = !hasAssignedTarget
    ? 'no_target'
    : isExceeded
    ? 'exceeded'
    : isTargetCompleted
    ? 'target_met'
    : 'in_progress';

  return {
    monthKey,
    hasAssignedTarget,
    targetAmount,
    achievedAmount,
    achievedUnits,
    remainingAmount,
    progressPercent,
    visualProgressPercent,
    isTargetCompleted,
    isExceeded,
    completionStatus,
    categoryBreakdown: {
      secondHand: Math.round(secondHandTotal),
      normalMobile: Math.round(normalMobileTotal),
      accessories: Math.round(accessoriesTotal),
    },
  };
}

function getLeadConversionDateSource(lead: Record<string, any>): any {
  if (lead.convertedAt) return lead.convertedAt;
  if (Array.isArray(lead.history)) {
    for (let i = lead.history.length - 1; i >= 0; i--) {
      if (lead.history[i]?.status === 'purchased' && lead.history[i]?.timestamp) {
        return lead.history[i].timestamp;
      }
    }
  }
  return lead.updatedAt || lead.createdAt;
}

export function computeMonthlyLeadsPerformance(params: {
  leads: Array<Record<string, any>>;
  staffId: string;
  monthKey: string;
}): MonthlyLeadsPerformance {
  const { leads, staffId, monthKey } = params;
  if (!Array.isArray(leads) || !staffId || !monthKey) {
    return { monthKey, generatedCount: 0, convertedCount: 0, cohortConvertedCount: 0, conversionPercent: 0 };
  }

  const seenIds = new Set<string>();
  let generatedCount = 0;
  let convertedCount = 0;
  let cohortConvertedCount = 0;

  for (const lead of leads) {
    if (!lead || lead.isDeleted === true || lead.status === 'deleted') continue;
    if (lead.id) {
      if (seenIds.has(lead.id)) continue;
      seenIds.add(lead.id);
    }

    const ownerId = lead.createdBy || lead.assignedTo;
    if (ownerId !== staffId) continue;

    const createdMonth = getMonthKeyIST(lead.createdAt);
    const isGeneratedInMonth = createdMonth === monthKey;
    if (isGeneratedInMonth) {
      generatedCount += 1;
    }

    if (lead.status === 'purchased') {
      const convertedMonth = getMonthKeyIST(getLeadConversionDateSource(lead));
      if (convertedMonth === monthKey) {
        convertedCount += 1;
      }
      if (isGeneratedInMonth && convertedMonth === monthKey) {
        cohortConvertedCount += 1;
      }
    }
  }

  // Same-month cohort conversion rate prevents previous-month conversions from inflating current-month rate
  const conversionPercent =
    generatedCount > 0 ? Math.round((cohortConvertedCount / generatedCount) * 1000) / 10 : 0;

  return {
    monthKey,
    generatedCount,
    convertedCount,
    cohortConvertedCount,
    conversionPercent,
  };
}

export function evaluateTargetIncentive(params: {
  target?: SalesTargetLike | null;
  salesPerformance: MonthlySalesPerformance;
}): EvaluatedTargetIncentive {
  const { target, salesPerformance } = params;
  const pct = Number(target?.incentivePercent);
  const safePct = Number.isFinite(pct) && pct > 0 ? pct : 0;
  const ruleType = target?.incentiveRuleType;
  const approvalStatus: 'pending' | 'approved' | 'rejected' =
    target?.incentiveStatus === 'approved'
      ? 'approved'
      : target?.incentiveStatus === 'rejected'
      ? 'rejected'
      : 'pending';

  if (!target || ruleType === 'unconfigured' || safePct <= 0) {
    return {
      isConfigured: false,
      isEligible: false,
      isEarned: false,
      incentivePercent: 0,
      thresholdPercent: 100,
      amount: 0,
      approvalStatus,
      breakdown: 'Unconfigured',
    };
  }

  const rawThreshold = Number(target.incentiveThresholdPercent);
  const thresholdPercent =
    Number.isFinite(rawThreshold) && rawThreshold >= 0 && rawThreshold <= 200
      ? rawThreshold
      : 100;

  const isEligible = salesPerformance.hasAssignedTarget
    ? salesPerformance.progressPercent >= thresholdPercent
    : thresholdPercent === 0 && salesPerformance.achievedAmount > 0;

  const amount = isEligible
    ? Math.round((salesPerformance.achievedAmount * safePct) / 100)
    : 0;
  const isEarned = isEligible && amount > 0;

  const breakdown = !isEligible
    ? `Requires ${thresholdPercent}% of target (currently ${salesPerformance.progressPercent}%)`
    : `${safePct}% of ₹${salesPerformance.achievedAmount.toLocaleString('en-IN')} eligible sales`;

  return {
    isConfigured: true,
    isEligible,
    isEarned,
    incentivePercent: safePct,
    thresholdPercent,
    amount,
    approvalStatus,
    breakdown,
  };
}
