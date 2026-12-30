/**
 * Pure multi-currency normalization engine.
 * Converts foreign-currency rates and costs into the project Base Currency.
 */

import type { Activity, ExchangeRate, Resource, ResourceAssignment } from '@/types/domain';

export type RateLookup = ReadonlyMap<string, number>;

export function createRateMap(baseCurrency: string, exchangeRates: ExchangeRate[]): RateLookup {
  const map = new Map<string, number>();
  for (const fx of exchangeRates) {
    if (Number.isFinite(fx.rateToBase) && fx.rateToBase > 0) {
      map.set(fx.currencyCode.toUpperCase(), fx.rateToBase);
    }
  }
  // Base currency is always strictly 1.0
  map.set(baseCurrency.toUpperCase(), 1.0);
  return map;
}

export function getRateToBase(
  currencyCode: string,
  baseCurrency: string,
  rateMap: RateLookup,
): number {
  const code = currencyCode.toUpperCase();
  if (code === baseCurrency.toUpperCase()) return 1.0;
  const rate = rateMap.get(code);
  if (rate === undefined) {
    throw new Error(`Missing exchange rate for currency "${code}" to base "${baseCurrency}"`);
  }
  return rate;
}

function finiteOrZero(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

export function toBaseCurrency(
  amount: number,
  currencyCode: string,
  baseCurrency: string,
  rateMap: RateLookup,
): number {
  const safeAmount = finiteOrZero(amount);
  if (safeAmount === 0) return 0;
  return safeAmount * getRateToBase(currencyCode, baseCurrency, rateMap);
}

export interface AssignmentCostBreakdown {
  currency: string;
  plannedCostOriginal: number;
  actualCostOriginal: number;
  remainingCostOriginal: number;
  plannedCostBase: number;
  actualCostBase: number;
  remainingCostBase: number;
}

export function computeAssignmentCost(
  assignment: ResourceAssignment,
  resource: Resource,
  baseCurrency: string,
  rateMap: RateLookup,
): AssignmentCostBreakdown {
  const currency = (assignment.currencyOverride ?? resource.currency).toUpperCase();
  const stdRate = finiteOrZero(resource.standardRate);
  const plannedCostOriginal = finiteOrZero(
    assignment.plannedCostOverride ?? finiteOrZero(assignment.plannedUnits) * stdRate,
  );
  const actualCostOriginal = finiteOrZero(
    assignment.actualCostOverride ?? finiteOrZero(assignment.actualUnits) * stdRate,
  );
  const remainingCostOriginal = finiteOrZero(
    assignment.remainingCostOverride ?? finiteOrZero(assignment.remainingUnits) * stdRate,
  );

  const rate = getRateToBase(currency, baseCurrency, rateMap);
  return {
    currency,
    plannedCostOriginal,
    actualCostOriginal,
    remainingCostOriginal,
    plannedCostBase: plannedCostOriginal * rate,
    actualCostBase: actualCostOriginal * rate,
    remainingCostBase: remainingCostOriginal * rate,
  };
}

export interface ActivityCostSummary {
  plannedCostBase: number;
  actualCostBase: number;
  remainingCostBase: number;
}

export function computeActivityCostSummary(
  activity: Activity,
  activityAssignments: ResourceAssignment[],
  resourceMap: ReadonlyMap<string, Resource>,
  baseCurrency: string,
  rateMap: RateLookup,
): ActivityCostSummary {
  let plannedCostBase = toBaseCurrency(
    activity.fixedCost,
    activity.fixedCostCurrency || baseCurrency,
    baseCurrency,
    rateMap,
  );
  let actualCostBase = toBaseCurrency(
    activity.actualFixedCost,
    activity.fixedCostCurrency || baseCurrency,
    baseCurrency,
    rateMap,
  );
  const remainingFixedOriginal = Math.max(
    0,
    finiteOrZero(activity.fixedCost) - finiteOrZero(activity.actualFixedCost),
  );
  let remainingCostBase = toBaseCurrency(
    remainingFixedOriginal,
    activity.fixedCostCurrency || baseCurrency,
    baseCurrency,
    rateMap,
  );

  for (const asg of activityAssignments) {
    const resource = resourceMap.get(asg.resourceId);
    if (!resource) continue;
    const cost = computeAssignmentCost(asg, resource, baseCurrency, rateMap);
    plannedCostBase += cost.plannedCostBase;
    actualCostBase += cost.actualCostBase;
    remainingCostBase += cost.remainingCostBase;
  }

  // Include non-labor activity Expenses (v4.0) so CPM rollups, EVM, and Cash Flow stay consistent
  if (activity.expenses && activity.expenses.length > 0) {
    for (const exp of activity.expenses) {
      plannedCostBase += Math.max(0, finiteOrZero(exp.budgetedCost));
      actualCostBase += Math.max(0, finiteOrZero(exp.actualCost));
      remainingCostBase += Math.max(0, finiteOrZero(exp.remainingCost));
    }
  }

  return { plannedCostBase, actualCostBase, remainingCostBase };
}
