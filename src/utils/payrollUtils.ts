export interface IncentiveCalculationResult {
  amount: number;
  breakdown: string;
  isConfigured: boolean;
}

export function calculateSalesIncentive(
  achievedAmount: number,
  incentivePercent: number,
  ruleType?: 'percentage_of_sales' | 'unconfigured'
): IncentiveCalculationResult {
  const safeAchieved = Number.isFinite(achievedAmount) ? Math.max(0, achievedAmount) : 0;
  const safePercent = Number.isFinite(incentivePercent) ? Math.max(0, incentivePercent) : 0;

  if (ruleType === 'unconfigured' || safePercent <= 0) {
    return {
      amount: 0,
      breakdown: 'Unconfigured (no active incentive rate)',
      isConfigured: false,
    };
  }

  const amount = Math.round((safeAchieved * safePercent) / 100);
  return {
    amount,
    breakdown: `${safePercent}% of ₹${safeAchieved.toLocaleString('en-IN')} sales`,
    isConfigured: true,
  };
}

export function calculateNetPayable(params: {
  basicSalary: number;
  salesIncentive?: number;
  attendanceBonus?: number;
  additions?: number;
  deductions?: number;
}): number {
  const basic = Number.isFinite(params.basicSalary) ? Math.max(0, params.basicSalary) : 0;
  const incentive = Number.isFinite(params.salesIncentive) ? Math.max(0, params.salesIncentive!) : 0;
  const bonus = Number.isFinite(params.attendanceBonus) ? Math.max(0, params.attendanceBonus!) : 0;
  const additions = Number.isFinite(params.additions) ? Math.max(0, params.additions!) : 0;
  const deductions = Number.isFinite(params.deductions) ? Math.max(0, params.deductions!) : 0;

  return Math.max(0, Math.round(basic + incentive + bonus + additions - deductions));
}

export function getEffectiveSlipStatus(slip: { status?: string; isPaid?: boolean } | null | undefined): 'draft' | 'approved' | 'paid' | 'unissued' {
  if (!slip) return 'unissued';
  if (slip.isPaid || slip.status === 'paid') return 'paid';
  if (slip.status === 'approved') return 'approved';
  return 'draft';
}

export function resolvePayableIncentive(
  target: {
    achievedAmount?: number;
    incentivePercent?: number;
    incentiveRuleType?: 'percentage_of_sales' | 'unconfigured';
    incentiveStatus?: 'pending' | 'approved' | 'rejected';
  } | null | undefined
): IncentiveCalculationResult {
  if (!target) {
    return {
      amount: 0,
      breakdown: 'Unconfigured',
      isConfigured: false,
    };
  }
  if (target.incentiveStatus === 'rejected') {
    return {
      amount: 0,
      breakdown: 'Incentive rejected by Admin',
      isConfigured: false,
    };
  }
  if (target.incentiveStatus !== 'approved') {
    return {
      amount: 0,
      breakdown: 'Incentive pending Admin approval',
      isConfigured: false,
    };
  }
  return calculateSalesIncentive(
    target.achievedAmount ?? 0,
    target.incentivePercent ?? 0,
    target.incentiveRuleType
  );
}

export interface TargetProgressResult {
  hasAssignedTarget: boolean;
  hasConfiguredAchievement: boolean;
  targetAmount: number;
  achievedAmount: number;
  remainingTarget: number;
  exceededAmount: number;
  progressPercent: number;
  visualProgressPercent: number;
  isTargetMet: boolean;
  isExceeded: boolean;
}

/**
 * Compute monthly target progress metrics safely without dividing by zero
 * or inventing target/achievement values.
 */
export function calculateTargetProgress(
  target: { targetAmount?: number | null; achievedAmount?: number | null } | null | undefined
): TargetProgressResult {
  const rawTarget = target?.targetAmount;
  const targetAmount =
    typeof rawTarget === 'number' && Number.isFinite(rawTarget) && rawTarget > 0
      ? rawTarget
      : 0;
  const hasAssignedTarget = targetAmount > 0;

  const rawAchieved = target?.achievedAmount;
  const hasConfiguredAchievement =
    typeof rawAchieved === 'number' && Number.isFinite(rawAchieved) && rawAchieved >= 0;
  const achievedAmount = hasConfiguredAchievement ? rawAchieved! : 0;

  if (!hasAssignedTarget) {
    return {
      hasAssignedTarget: false,
      hasConfiguredAchievement,
      targetAmount: 0,
      achievedAmount,
      remainingTarget: 0,
      exceededAmount: 0,
      progressPercent: 0,
      visualProgressPercent: 0,
      isTargetMet: false,
      isExceeded: false,
    };
  }

  const remainingTarget = hasConfiguredAchievement ? Math.max(0, targetAmount - achievedAmount) : targetAmount;
  const exceededAmount = hasConfiguredAchievement ? Math.max(0, achievedAmount - targetAmount) : 0;
  const rawPercent = hasConfiguredAchievement ? (achievedAmount / targetAmount) * 100 : 0;
  const progressPercent = Math.round(rawPercent);
  const visualProgressPercent = Math.min(100, Math.max(0, rawPercent));

  return {
    hasAssignedTarget: true,
    hasConfiguredAchievement,
    targetAmount,
    achievedAmount,
    remainingTarget,
    exceededAmount,
    progressPercent,
    visualProgressPercent,
    isTargetMet: hasConfiguredAchievement && achievedAmount >= targetAmount,
    isExceeded: hasConfiguredAchievement && achievedAmount > targetAmount,
  };
}
