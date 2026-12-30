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
import { computeAssignmentCost, createRateMap } from '@/engine/currency';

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

/** Duration card numbers: Original, Actual, Remaining, At Complete (`Actual + Remaining`). */
export function computeActivityDurationSummary(
  activity: Pick<
    Activity,
    'nodeType' | 'durationDays' | 'remainingDurationDays' | 'durationPercentComplete' | 'actualStart' | 'actualFinish'
  >,
): ActivityDurationSummary {
  const isMilestone = activity.nodeType === 'milestone';
  const original = isMilestone ? 0 : Math.max(0, Math.round(fin(activity.durationDays)));
  if (isMilestone) {
    return { original: 0, actual: 0, remaining: 0, atComplete: 0 };
  }
  if (activity.actualFinish) {
    return { original, actual: original, remaining: 0, atComplete: original };
  }
  const pct = Math.min(100, Math.max(0, fin(activity.durationPercentComplete)));
  const remaining =
    activity.remainingDurationDays !== undefined
      ? Math.max(0, Math.round(fin(activity.remainingDurationDays)))
      : Math.max(0, Math.round(original * (1 - pct / 100)));
  const actual = activity.actualStart
    ? Math.max(0, Math.round(original * (pct / 100)))
    : 0;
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
