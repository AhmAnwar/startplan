/**
 * Pure aggregation & rollup helpers for Primavera P6 Activity Details (StartPlan v4.0):
 * - Duration summary (Original, Actual, Remaining, At Complete)
 * - Labor Units rollup (Budgeted, Actual, Remaining, At Complete)
 * - Expenses summary (Budgeted, Actual, Remaining, Count)
 * - Activity Cost Breakdown (Labor, Equipment, Material, Expenses)
 *
 * Zero React / Dexie / DOM imports.
 */

import type {
  Activity,
  ActivityExpense,
  ActivityExpenseCategory,
  ExchangeRate,
  NotebookTopic,
  PercentCompleteType,
  Resource,
  ResourceAssignment,
} from '@/types/domain';
import type { CalendarEngine } from '@/engine/calendar';
import { computeAssignmentCost, createRateMap } from '@/engine/currency';
import { extractDateOnly, parseISODate } from '@/engine/dateUtils';
import { computePhysicalPercentFromSteps } from '@/engine/steps';
import type { ActivityStep } from '@/types/steps';
import { getActivityP6Type, getMilestoneEffectiveDate, isMilestoneType } from './activityTypes';

export interface ActivityDurationSummary {
  original: number;
  actual: number;
  remaining: number;
  atComplete: number;
}

export interface ActivityLaborUnitsSummary {
  budgeted: number;
  actual: number;
  remaining: number;
  atComplete: number;
}

export interface ActivityExpensesSummary {
  budgetedCost: number;
  actualCost: number;
  remainingCost: number;
  count: number;
}

export interface ActivityCostBreakdown {
  labor: { budgeted: number; actual: number; remaining: number };
  equipment: { budgeted: number; actual: number; remaining: number };
  material: { budgeted: number; actual: number; remaining: number };
  expenses: { budgeted: number; actual: number; remaining: number };
  total: { budgeted: number; actual: number; remaining: number };
}

export const EXPENSE_CATEGORIES: readonly {
  code: ActivityExpenseCategory;
  labelEn: string;
  labelAr: string;
}[] = [
  { code: 'subcontract', labelEn: 'Subcontract', labelAr: 'مقاول باطن' },
  { code: 'permits', labelEn: 'Permits & Fees', labelAr: 'تصاريح ورسوم' },
  { code: 'testing', labelEn: 'Testing & QC', labelAr: 'اختبارات وجودة' },
  { code: 'transport', labelEn: 'Transport & Logistics', labelAr: 'نقل ولوجستيات' },
  { code: 'other', labelEn: 'Other', labelAr: 'أخرى' },
] as const;

export const NOTEBOOK_TOPICS: readonly {
  code: NotebookTopic;
  labelEn: string;
  labelAr: string;
}[] = [
  { code: 'general', labelEn: 'General', labelAr: 'عام' },
  { code: 'delay_claim', labelEn: 'Delay / Claim', labelAr: 'تأخير / مطالبة' },
  { code: 'progress', labelEn: 'Progress Notes', labelAr: 'ملاحظات التقدم' },
  { code: 'procurement', labelEn: 'Procurement', labelAr: 'المشتريات والتوريد' },
  { code: 'risk', labelEn: 'Risk', labelAr: 'المخاطر' },
] as const;

export const PERCENT_COMPLETE_TYPES: readonly {
  code: PercentCompleteType;
  labelEn: string;
  labelAr: string;
}[] = [
  { code: 'CP_Phys', labelEn: 'Physical', labelAr: 'الإنجاز الفعلي (Physical)' },
  { code: 'CP_Drtn', labelEn: 'Duration', labelAr: 'المدة الزمنية (Duration)' },
  { code: 'CP_Units', labelEn: 'Units', labelAr: 'الوحدات (Units)' },
] as const;

function fin(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

/** Normalize P6 `complete_pct_type` string safely. */
export function normalizePercentCompleteType(raw: string | undefined | null): PercentCompleteType {
  if (raw === 'CP_Drtn' || raw === 'CP_Phys' || raw === 'CP_Units') return raw;
  return 'CP_Phys';
}

export interface ActivityPercentCompletes {
  /** Canonical P6 `% Complete Type` (`CP_Phys` | `CP_Drtn` | `CP_Units`) */
  type: PercentCompleteType;
  /** Independent Physical % Complete (0..100). Derived from weighted Steps when `drivePhysicalFromSteps` is true. */
  physicalPct: number;
  /** Duration % Complete = not_started ? 0 : completed ? 100 : clamp(((Original - Remaining) / Original) * 100, 0, 100) */
  durationPct: number;
  /** Units % Complete = not_started ? 0 : completed ? 100 : clamp((actualUnits / (actualUnits + remainingUnits)) * 100, 0, 100) */
  unitsPct: number;
  /** Activity % Complete (= P6 Performance % Complete), strictly driven by `type`. */
  activityPct: number;
  /** True when the activity has any assigned resource units (> 0). */
  hasUnits: boolean;
  /** Weighted percentage derived from Activity Steps, or `null` when no weighted steps exist. */
  stepsPct: number | null;
  isNotStarted: boolean;
  isCompleted: boolean;
}

function clampPct100(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, Math.round(val * 100) / 100));
}

/**
 * Pure single source of truth for all 4 Primavera P6 percentage metrics:
 * - `Duration % Complete`
 * - `Physical % Complete`
 * - `Units % Complete`
 * - `Activity % Complete` (= Performance % Complete, driven by `percentCompleteType`)
 *
 * Strictly decouples Physical % from Remaining Duration / Duration %.
 */
export function computeActivityPercentCompletes(
  activity: Pick<
    Activity,
    | 'id'
    | 'nodeType'
    | 'p6ActivityType'
    | 'milestoneType'
    | 'durationDays'
    | 'remainingDurationDays'
    | 'durationPercentComplete'
    | 'physicalPercentComplete'
    | 'actualStart'
    | 'actualFinish'
    | 'percentCompleteType'
    | 'drivePhysicalFromSteps'
  > & { percentComplete?: number },
  opts: {
    assignments?: readonly ResourceAssignment[];
    steps?: readonly ActivityStep[];
    /** When true (e.g. Status tab UI), strictly forces 0% whenever actualStart/actualFinish are absent. */
    strictNotStartedZero?: boolean;
  } = {},
): ActivityPercentCompletes {
  const type = normalizePercentCompleteType(activity.percentCompleteType);
  const p6Type = getActivityP6Type(activity);
  const isMile = isMilestoneType(p6Type);

  const isCompleted = isMile
    ? Boolean(extractDateOnly(getMilestoneEffectiveDate(activity)))
    : Boolean(extractDateOnly(activity.actualFinish));
  const isStarted = isCompleted || Boolean(extractDateOnly(activity.actualStart));
  const isNotStarted = !isStarted;

  // Steps-derived percentage (if weighted steps exist)
  let stepsPct: number | null = null;
  if (opts.steps && opts.steps.length > 0) {
    const actSteps = opts.steps.filter((s) => s.activityId === activity.id);
    const hasPositiveWeight = actSteps.some((s) => Number.isFinite(s.weight) && s.weight > 0);
    if (hasPositiveWeight) {
      stepsPct = clampPct100(computePhysicalPercentFromSteps(actSteps));
    }
  }

  // Units rollup across ALL assigned resources (Labor + Equipment + Material)
  let totalPlannedUnits = 0;
  let totalActualUnits = 0;
  let totalRemainingUnits = 0;
  if (opts.assignments && opts.assignments.length > 0) {
    for (const asg of opts.assignments) {
      if (asg.activityId !== activity.id) continue;
      totalPlannedUnits += Math.max(0, fin(asg.plannedUnits));
      totalActualUnits += Math.max(0, fin(asg.actualUnits));
      totalRemainingUnits += Math.max(0, fin(asg.remainingUnits));
    }
  }
  const atCompleteUnits = totalActualUnits + totalRemainingUnits;
  const hasUnits = totalPlannedUnits > 0 || atCompleteUnits > 0;

  // 1. Duration % Complete
  let durationPct = 0;
  if (isCompleted) {
    durationPct = 100;
  } else if (isNotStarted && opts.strictNotStartedZero) {
    durationPct = 0;
  } else {
    const orig = Math.max(0, fin(activity.durationDays));
    if (orig > 0) {
      if (activity.remainingDurationDays !== undefined && Number.isFinite(activity.remainingDurationDays)) {
        const rem = Math.max(0, fin(activity.remainingDurationDays));
        durationPct = clampPct100(((orig - rem) / orig) * 100);
      } else {
        durationPct = clampPct100(fin(activity.durationPercentComplete));
      }
    } else {
      durationPct = 0;
    }
  }

  // 2. Physical % Complete (strictly independent of Duration % / Remaining Duration)
  let physicalPct = 0;
  if (isCompleted) {
    physicalPct = 100;
  } else if (isNotStarted && opts.strictNotStartedZero) {
    physicalPct = 0;
  } else if (activity.drivePhysicalFromSteps && stepsPct !== null) {
    physicalPct = stepsPct;
  } else {
    const rawLegacy =
      typeof activity.physicalPercentComplete === 'number' && Number.isFinite(activity.physicalPercentComplete)
        ? activity.physicalPercentComplete
        : typeof activity.percentComplete === 'number' && Number.isFinite(activity.percentComplete)
          ? activity.percentComplete
          : 0;
    physicalPct = clampPct100(rawLegacy);
  }

  // 3. Units % Complete
  let unitsPct = 0;
  if (isCompleted) {
    unitsPct = 100;
  } else if (isNotStarted && opts.strictNotStartedZero) {
    unitsPct = 0;
  } else if (atCompleteUnits > 0) {
    unitsPct = clampPct100((totalActualUnits / atCompleteUnits) * 100);
  } else if (totalPlannedUnits > 0) {
    unitsPct = clampPct100((totalActualUnits / totalPlannedUnits) * 100);
  } else {
    unitsPct = 0;
  }

  // 4. Activity % Complete (= P6 Performance % Complete)
  const activityPct =
    type === 'CP_Drtn'
      ? durationPct
      : type === 'CP_Units'
        ? unitsPct
        : physicalPct;

  return {
    type,
    physicalPct,
    durationPct,
    unitsPct,
    activityPct,
    hasUnits,
    stepsPct,
    isNotStarted,
    isCompleted,
  };
}

export interface ActualDurationOptions {
  calendarEngine?: CalendarEngine;
  dataDate?: string;
}

/**
 * Single source of truth for Primavera P6 Actual Duration (working days):
 * - Milestones (`TT_Mile` / `TT_FinMile`): always `0`.
 * - Completed tasks (`actualFinish` set) with valid `actualStart` & `actualFinish`:
 *   inclusive working days between `AS` and `AF` on the resolved calendar.
 * - In-progress tasks (`actualStart` set, no `actualFinish`) with valid `dataDate`:
 *   elapsed working days from `AS` to `dataDate` (minus any valid `suspendDate..resumeDate` gap).
 * - Not-started tasks: always `0`.
 */
export function computeActualDurationDays(
  activity: Pick<
    Activity,
    | 'nodeType'
    | 'p6ActivityType'
    | 'milestoneType'
    | 'durationDays'
    | 'durationPercentComplete'
    | 'actualStart'
    | 'actualFinish'
    | 'suspendDate'
    | 'resumeDate'
  >,
  opts: ActualDurationOptions = {},
): number {
  const p6Type = getActivityP6Type(activity);
  if (isMilestoneType(p6Type)) return 0;

  const original = Math.max(0, Math.round(fin(activity.durationDays)));
  const asIso = extractDateOnly(activity.actualStart);
  const afIso = extractDateOnly(activity.actualFinish);
  const ddIso = extractDateOnly(opts.dataDate);
  const cal = opts.calendarEngine;

  if (afIso) {
    if (asIso) {
      if (afIso < asIso) return 0;
      if (cal) {
        return Math.max(1, cal.durationFromISODates(asIso, afIso));
      }
      return Math.max(1, parseISODate(afIso) - parseISODate(asIso) + 1);
    }
    return original;
  }

  if (!asIso) return 0;

  if (ddIso && cal) {
    if (ddIso < asIso) return 0;
    let elapsed = Math.max(0, cal.durationFromISODates(asIso, ddIso));
    const suspIso = extractDateOnly(activity.suspendDate);
    const resIso = extractDateOnly(activity.resumeDate);
    if (suspIso && resIso && resIso > suspIso && suspIso >= asIso && suspIso <= ddIso) {
      const gapEnd = resIso <= ddIso ? resIso : ddIso;
      if (gapEnd > suspIso) {
        const suspendedDays = Math.max(0, cal.durationFromISODates(suspIso, gapEnd) - 1);
        elapsed = Math.max(0, elapsed - suspendedDays);
      }
    }
    return elapsed;
  }

  const pct = Math.min(100, Math.max(0, fin(activity.durationPercentComplete)));
  return Math.max(0, Math.round(original * (pct / 100)));
}

/** Duration card numbers: Original, Actual, Remaining, At Complete (`Actual + Remaining`). */
export function computeActivityDurationSummary(
  activity: Pick<
    Activity,
    | 'nodeType'
    | 'p6ActivityType'
    | 'milestoneType'
    | 'durationDays'
    | 'remainingDurationDays'
    | 'durationPercentComplete'
    | 'actualStart'
    | 'actualFinish'
    | 'suspendDate'
    | 'resumeDate'
  >,
  opts: ActualDurationOptions = {},
): ActivityDurationSummary {
  const isMilestone = isMilestoneType(getActivityP6Type(activity));
  if (isMilestone) {
    return { original: 0, actual: 0, remaining: 0, atComplete: 0 };
  }
  const original = Math.max(0, Math.round(fin(activity.durationDays)));
  const actual = computeActualDurationDays(activity, opts);
  if (extractDateOnly(activity.actualFinish)) {
    return { original, actual, remaining: 0, atComplete: actual };
  }
  const pct = Math.min(100, Math.max(0, fin(activity.durationPercentComplete)));
  const remaining =
    activity.remainingDurationDays !== undefined
      ? Math.max(0, Math.round(fin(activity.remainingDurationDays)))
      : Math.max(0, Math.round(original * (1 - pct / 100)));
  return {
    original,
    actual,
    remaining,
    atComplete: actual + remaining,
  };
}

/** Sums live Labor Units (`budgeted`, `actual`, `remaining`, `atComplete`) for an activity. */
export function computeActivityLaborUnits(
  activityId: string,
  assignments: readonly ResourceAssignment[],
  resources: readonly Resource[],
): ActivityLaborUnitsSummary {
  const resMap = new Map(resources.map((r) => [r.id, r]));
  let budgeted = 0;
  let actual = 0;
  let remaining = 0;

  for (const asg of assignments) {
    if (asg.activityId !== activityId) continue;
    const res = resMap.get(asg.resourceId);
    if (!res || res.type !== 'labor') continue;
    budgeted += Math.max(0, fin(asg.plannedUnits));
    actual += Math.max(0, fin(asg.actualUnits));
    remaining += Math.max(0, fin(asg.remainingUnits));
  }

  return {
    budgeted: Number(budgeted.toFixed(2)),
    actual: Number(actual.toFixed(2)),
    remaining: Number(remaining.toFixed(2)),
    atComplete: Number((actual + remaining).toFixed(2)),
  };
}

/** Sums non-labor activity expenses. */
export function computeActivityExpensesSummary(
  expenses: readonly ActivityExpense[] | undefined,
): ActivityExpensesSummary {
  if (!expenses || expenses.length === 0) {
    return { budgetedCost: 0, actualCost: 0, remainingCost: 0, count: 0 };
  }
  let budgetedCost = 0;
  let actualCost = 0;
  let remainingCost = 0;
  for (const e of expenses) {
    budgetedCost += Math.max(0, fin(e.budgetedCost));
    actualCost += Math.max(0, fin(e.actualCost));
    remainingCost += Math.max(0, fin(e.remainingCost));
  }
  return {
    budgetedCost: Number(budgetedCost.toFixed(2)),
    actualCost: Number(actualCost.toFixed(2)),
    remainingCost: Number(remainingCost.toFixed(2)),
    count: expenses.length,
  };
}

/** Full cost breakdown across Labor, Equipment, Material, and Expenses for the Summary tab. */
export function computeActivityCostBreakdown(
  activity: Activity,
  assignments: readonly ResourceAssignment[],
  resources: readonly Resource[],
  baseCurrency: string,
  exchangeRates: readonly ExchangeRate[],
): ActivityCostBreakdown {
  const resMap = new Map(resources.map((r) => [r.id, r]));
  const rateMap = createRateMap(baseCurrency, [...exchangeRates]);

  const acc = {
    labor: { budgeted: 0, actual: 0, remaining: 0 },
    equipment: { budgeted: 0, actual: 0, remaining: 0 },
    material: { budgeted: 0, actual: 0, remaining: 0 },
    expenses: { budgeted: 0, actual: 0, remaining: 0 },
  };

  for (const asg of assignments) {
    if (asg.activityId !== activity.id) continue;
    const res = resMap.get(asg.resourceId);
    if (!res) continue;
    let planned = 0;
    let actual = 0;
    let remaining = 0;
    try {
      const c = computeAssignmentCost(asg, res, baseCurrency, rateMap);
      planned = fin(c.plannedCostBase);
      actual = fin(c.actualCostBase);
      remaining = fin(c.remainingCostBase);
    } catch {
      planned = 0;
      actual = 0;
      remaining = 0;
    }
    const bucket = res.type === 'fixed' ? 'expenses' : res.type;
    acc[bucket].budgeted += planned;
    acc[bucket].actual += actual;
    acc[bucket].remaining += remaining;
  }

  const exp = computeActivityExpensesSummary(activity.expenses);
  acc.expenses.budgeted = exp.budgetedCost;
  acc.expenses.actual = exp.actualCost;
  acc.expenses.remaining = exp.remainingCost;

  const total = {
    budgeted: acc.labor.budgeted + acc.equipment.budgeted + acc.material.budgeted + acc.expenses.budgeted,
    actual: acc.labor.actual + acc.equipment.actual + acc.material.actual + acc.expenses.actual,
    remaining: acc.labor.remaining + acc.equipment.remaining + acc.material.remaining + acc.expenses.remaining,
  };

  return { ...acc, total };
}
