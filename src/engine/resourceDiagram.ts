/**
 * Pure Resource Diagram Aggregation Engine (Labor, Equipment, Material, or Single Resource).
 *
 * Honors:
 * - Per-resource calendar override (`resource.calendarId`)
 * - All 9 standard Primavera P6 21-point Resource Curves (`asg.curveId`)
 * - Daily / Weekly / Monthly buckets
 * - Units vs Base-Currency Cost metric
 * - Cumulative Planned / Actual / Forecast curves + Bucket Capacity Limit
 *
 * Zero React/Dexie/DOM imports.
 */

import type {
  Activity,
  Resource,
  ResourceType,
} from '@/types/domain';
import type { ProjectBundle } from '@/types/io';
import type { ScheduleResult } from '@/types/schedule';
import { CalendarEngine, buildCalendarMap } from './calendar';
import { createRateMap, getRateToBase } from './currency';
import { formatISODate, parseISODate } from './dateUtils';
import { distributeUnitsByCurve } from './resourceCurves';
import { getResourceCapacity } from './resourceLeveling';

export type ResourceDiagramScope =
  | 'all_labor'
  | 'all_equipment'
  | 'all_material'
  | 'single_resource';

export type ResourceDiagramMetric = 'units' | 'cost';

export type ResourceDiagramGranularity = 'day' | 'week' | 'month';

export interface ResourceDiagramBucket {
  periodKey: string;
  label: string;
  startDate: string;
  endDate: string;
  planned: number;
  actual: number;
  remaining: number;
  totalForecast: number;
  limit: number;
  overAllocated: boolean;
  plannedCum: number;
  actualCum: number;
  forecastCum: number;
}

export interface ResourceDiagramReport {
  scope: ResourceDiagramScope;
  metric: ResourceDiagramMetric;
  granularity: ResourceDiagramGranularity;
  unitLabel: string;
  buckets: ResourceDiagramBucket[];
  peakDemand: number;
  totalPlanned: number;
  totalActual: number;
  totalRemaining: number;
  totalForecast: number;
  overAllocatedPeriods: number;
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function makeBuckets(
  minEpoch: number,
  maxEpoch: number,
  granularity: ResourceDiagramGranularity,
): Array<{ periodKey: string; label: string; startEpoch: number; endEpoch: number }> {
  const out: Array<{ periodKey: string; label: string; startEpoch: number; endEpoch: number }> = [];
  if (granularity === 'day') {
    for (let e = minEpoch; e <= maxEpoch; e++) {
      const iso = formatISODate(e);
      out.push({ periodKey: iso, label: iso.slice(5), startEpoch: e, endEpoch: e });
    }
    return out;
  }
  if (granularity === 'week') {
    let cur = minEpoch;
    let wk = 1;
    while (cur <= maxEpoch) {
      const bEnd = Math.min(maxEpoch, cur + 6);
      const iso = formatISODate(cur);
      out.push({ periodKey: `W-${iso}`, label: `W${wk} (${iso.slice(5)})`, startEpoch: cur, endEpoch: bEnd });
      cur += 7;
      wk++;
    }
    return out;
  }
  const sd = new Date(minEpoch * 86_400_000);
  let y = sd.getUTCFullYear();
  let m = sd.getUTCMonth();
  while (true) {
    const bStart = Math.floor(Date.UTC(y, m, 1) / 86_400_000);
    if (bStart > maxEpoch) break;
    const ny = m === 11 ? y + 1 : y;
    const nm = (m + 1) % 12;
    const bEnd = Math.floor(Date.UTC(ny, nm, 1) / 86_400_000) - 1;
    out.push({
      periodKey: `${y}-${String(m + 1).padStart(2, '0')}`,
      label: `${MONTH_ABBR[m]} ${String(y).slice(2)}`,
      startEpoch: bStart,
      endEpoch: bEnd,
    });
    y = ny;
    m = nm;
  }
  return out;
}

export function buildResourceDiagram(params: {
  bundle: ProjectBundle;
  schedule: ScheduleResult;
  scope: ResourceDiagramScope;
  resourceId?: string;
  metric: ResourceDiagramMetric;
  granularity: ResourceDiagramGranularity;
}): ResourceDiagramReport {
  const { bundle, schedule, scope, resourceId, metric, granularity } = params;
  const baseCurrency = bundle.project.baseCurrency;
  const rateMap = createRateMap(baseCurrency, bundle.exchangeRates);
  const calMap = buildCalendarMap(bundle.calendars);
  const projCal = calMap.get(bundle.project.defaultCalendarId) ?? calMap.values().next().value;
  if (!projCal) throw new Error('At least one WorkCalendar is required.');

  const getActCal = (act: Activity): CalendarEngine =>
    (act.calendarId ? calMap.get(act.calendarId) : undefined) ?? projCal;
  const getResCal = (res: Resource, act: Activity): CalendarEngine =>
    (res.calendarId ? calMap.get(res.calendarId) : undefined) ?? getActCal(act);

  const selectedResources = bundle.resources.filter((r) => {
    if (scope === 'single_resource') return r.id === resourceId;
    const typeFilter: ResourceType =
      scope === 'all_labor' ? 'labor' : scope === 'all_equipment' ? 'equipment' : 'material';
    return r.type === typeFilter;
  });
  const resMap = new Map(selectedResources.map((r) => [r.id, r]));
  const actMap = new Map(bundle.activities.map((a) => [a.id, a]));
  const ddEpoch = parseISODate(bundle.project.dataDate);

  const unitLabel =
    metric === 'cost'
      ? baseCurrency
      : scope === 'single_resource'
        ? (selectedResources[0]?.unitLabel ?? 'units')
        : 'units';

  const plannedDaily = new Map<number, number>();
  const actualDaily = new Map<number, number>();
  const remainingDaily = new Map<number, number>();

  let minEpoch = schedule.projectStartEpoch;
  let maxEpoch = schedule.projectFinishEpoch;

  const spreadOnto = (
    target: Map<number, number>,
    cal: CalendarEngine,
    sEpoch: number,
    eEpoch: number,
    amount: number,
    curveId: 'linear' | Parameters<typeof distributeUnitsByCurve>[2],
  ) => {
    if (amount <= 0) return;
    const workDays = cal.workingDaysDelta(sEpoch, eEpoch);
    if (workDays <= 0) {
      target.set(sEpoch, (target.get(sEpoch) ?? 0) + amount);
      return;
    }
    const dist = distributeUnitsByCurve(amount, workDays, curveId);
    let cur = cal.snapForward(sEpoch);
    let i = 0;
    while (cur < eEpoch && i < dist.length) {
      if (cal.isWorkingDay(cur)) {
        target.set(cur, (target.get(cur) ?? 0) + dist[i]!);
        if (cur < minEpoch) minEpoch = cur;
        if (cur > maxEpoch) maxEpoch = cur;
        i++;
      }
      cur++;
    }
  };

  for (const asg of bundle.assignments) {
    const res = resMap.get(asg.resourceId);
    const act = actMap.get(asg.activityId);
    const sched = schedule.activities[asg.activityId];
    if (!res || !act || !sched) continue;

    const cal = getResCal(res, act);
    const fx = getRateToBase(asg.currencyOverride ?? res.currency, baseCurrency, rateMap);
    const toMetric = (units: number, override?: number): number =>
      metric === 'cost' ? (override ?? units * res.standardRate) * fx : units;

    const plannedVal = toMetric(asg.plannedUnits, asg.plannedCostOverride);
    const actualVal = toMetric(asg.actualUnits, asg.actualCostOverride);
    const remVal = toMetric(asg.remainingUnits, asg.remainingCostOverride);

    spreadOnto(plannedDaily, cal, sched.esEpoch, sched.efEpoch, plannedVal, asg.curveId ?? 'linear');

    if (actualVal > 0) {
      const aStart = act.actualStart ? parseISODate(act.actualStart) : sched.esEpoch;
      const aEndDisplay = act.actualFinish
        ? parseISODate(act.actualFinish)
        : Math.max(aStart, ddEpoch);
      const aEnd = Math.max(aStart + 1, aEndDisplay + 1);
      spreadOnto(actualDaily, cal, aStart, aEnd, actualVal, 'linear');
    }

    if (remVal > 0 && !act.actualFinish) {
      const rStart = Math.max(sched.esEpoch, ddEpoch);
      const rEnd = Math.max(rStart + 1, sched.efEpoch);
      spreadOnto(remainingDaily, cal, rStart, rEnd, remVal, asg.curveId ?? 'linear');
    }
  }

  const rawBuckets = makeBuckets(minEpoch, maxEpoch, granularity);
  const buckets: ResourceDiagramBucket[] = [];

  let plannedCum = 0;
  let actualCum = 0;
  let forecastCum = 0;
  let peakDemand = 0;
  let overAllocatedPeriods = 0;

  for (const b of rawBuckets) {
    let planned = 0;
    let actual = 0;
    let remaining = 0;
    for (let e = b.startEpoch; e <= b.endEpoch; e++) {
      planned += plannedDaily.get(e) ?? 0;
      actual += actualDaily.get(e) ?? 0;
      remaining += remainingDaily.get(e) ?? 0;
    }

    // Compute bucket limit across selected resources using each resource's calendar
    let limit = 0;
    for (const r of selectedResources) {
      const cap = getResourceCapacity(r);
      if (!Number.isFinite(cap)) continue;
      const fx = getRateToBase(r.currency, baseCurrency, rateMap);
      const perDayLimit = metric === 'cost' ? cap * r.standardRate * fx : cap;
      const rCal = (r.calendarId ? calMap.get(r.calendarId) : undefined) ?? projCal;
      const workDays = rCal.workingDaysBetweenInclusive(b.startEpoch, b.endEpoch);
      limit += perDayLimit * workDays;
    }

    const totalForecast = actual + remaining;
    plannedCum += planned;
    actualCum += actual;
    forecastCum += totalForecast;
    const peakCandidate = Math.max(planned, totalForecast);
    if (peakCandidate > peakDemand) peakDemand = peakCandidate;
    const overAllocated = limit > 0 && totalForecast > limit + 1e-6;
    if (overAllocated) overAllocatedPeriods++;

    buckets.push({
      periodKey: b.periodKey,
      label: b.label,
      startDate: formatISODate(b.startEpoch),
      endDate: formatISODate(b.endEpoch),
      planned: round2(planned),
      actual: round2(actual),
      remaining: round2(remaining),
      totalForecast: round2(totalForecast),
      limit: round2(limit),
      overAllocated,
      plannedCum: round2(plannedCum),
      actualCum: round2(actualCum),
      forecastCum: round2(forecastCum),
    });
  }

  return {
    scope,
    metric,
    granularity,
    unitLabel,
    buckets,
    peakDemand: round2(peakDemand),
    totalPlanned: round2(plannedCum),
    totalActual: round2(actualCum),
    totalRemaining: round2(forecastCum - actualCum),
    totalForecast: round2(forecastCum),
    overAllocatedPeriods,
  };
}
