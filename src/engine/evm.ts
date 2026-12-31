/**
 * Pure Earned Value Management (EVM) & Time-Phased Cash Flow Engine.
 *
 * Computes:
 * - BAC, PV (BCWS), EV (BCWP), AC (ACWP)
 * - SV, CV, SV%, CV%
 * - SPI, CPI (safe null division when denominator <= 0)
 * - EAC (formulas: 'cpi' = BAC/CPI, 'atypical' = AC+(BAC-EV), 'combined' = AC+(BAC-EV)/(CPI*SPI))
 * - ETC = EAC - AC, VAC = BAC - EAC
 * - TCPI (to BAC and to EAC)
 * - Time-phased S-Curve & Cash Flow buckets ('week' | 'month' | 'quarter')
 *
 * Zero React/Dexie/DOM imports.
 */

import type {
  Activity,
  BaselineActivitySnapshot,
  EACFormula,
  EVBasis,
  ExchangeRate,
  Project,
  Resource,
  ResourceAssignment,
  WorkCalendar,
} from '@/types/domain';
import type {
  CashFlowGranularity,
  EvmActivityBreakdown,
  EvmKpis,
  EvmReport,
  EvmTimeBucket,
  TcpiBasis,
} from '@/types/evm';
import type { ScheduleResult } from '@/types/schedule';
import { CalendarEngine, buildCalendarMap } from './calendar';
import { computeAssignmentCost, createRateMap, toBaseCurrency } from './currency';
import { formatISODate, parseISODate } from './dateUtils';
import { distributeUnitsByCurve } from './resourceCurves';
import { computeActivityPercentCompletes } from '@/utils/activityDetails';
import type { ActivityStep } from '@/types/steps';

export interface ComputeEvmInput {
  project: Project;
  calendars: WorkCalendar[];
  activities: Activity[];
  schedule: ScheduleResult;
  baselineActivities: BaselineActivitySnapshot[];
  /** Optional resource/assignment data enabling P6 non-linear resource curve PV distribution */
  resources?: Resource[];
  assignments?: ResourceAssignment[];
  /** Optional Activity Steps for step-driven Physical % calculation */
  activitySteps?: ActivityStep[];
  exchangeRates?: ExchangeRate[];
  dataDate?: string;
  evBasis?: EVBasis;
  eacFormula?: EACFormula;
  tcpiBasis?: TcpiBasis;
  granularity?: CashFlowGranularity;
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function safeDiv(num: number, den: number): number | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || Math.abs(den) < 1e-9) return null;
  const result = num / den;
  return Number.isFinite(result) ? result : null;
}

function computeTcpi(remainingWork: number, remainingFunds: number | null): number | null {
  if (remainingFunds === null || remainingWork <= 1e-9 || remainingFunds <= 1e-9) return null;
  return safeDiv(remainingWork, remainingFunds);
}

function computeForecastMetrics(params: {
  bac: number;
  ev: number;
  ac: number;
  spi: number | null;
  cpi: number | null;
  eacFormula: EACFormula;
  isCompleted: boolean;
}): {
  eac: number | null;
  etc: number | null;
  vac: number | null;
  tcpiBac: number | null;
  tcpiEac: number | null;
} {
  const { bac, ev, ac, spi, cpi, eacFormula, isCompleted } = params;
  let eac: number | null = null;

  if (isCompleted) {
    // Completed activities have no remaining work: EAC equals actual cost incurred
    eac = ac;
  } else if (eacFormula === 'cpi') {
    eac = cpi !== null && cpi > 0 ? safeDiv(bac, cpi) : null;
  } else if (eacFormula === 'atypical') {
    eac = ac + (bac - ev);
  } else {
    // Combined CPI * SPI
    if (cpi !== null && spi !== null && cpi * spi > 0) {
      const rem = safeDiv(bac - ev, cpi * spi);
      eac = rem !== null ? ac + rem : null;
    } else {
      eac = ac + (bac - ev);
    }
  }

  const etc = eac !== null ? Math.max(0, eac - ac) : null;
  const vac = eac !== null ? bac - eac : null;
  const remainingWork = bac - ev;
  const tcpiBac = isCompleted ? null : computeTcpi(remainingWork, bac - ac);
  const tcpiEac = isCompleted ? null : computeTcpi(remainingWork, eac !== null ? eac - ac : null);

  return { eac, etc, vac, tcpiBac, tcpiEac };
}

function getBucketRange(
  startEpoch: number,
  endEpoch: number,
  granularity: CashFlowGranularity,
): Array<{ periodKey: string; label: string; startEpoch: number; endEpoch: number }> {
  const buckets: Array<{ periodKey: string; label: string; startEpoch: number; endEpoch: number }> = [];
  if (!Number.isFinite(startEpoch) || !Number.isFinite(endEpoch) || endEpoch < startEpoch) {
    return buckets;
  }

  if (granularity === 'week') {
    let cur = startEpoch;
    let wkIdx = 1;
    while (cur <= endEpoch) {
      const bEnd = Math.min(endEpoch, cur + 6);
      const iso = formatISODate(cur);
      buckets.push({
        periodKey: `W-${iso}`,
        label: `W${wkIdx} (${iso.slice(5)})`,
        startEpoch: cur,
        endEpoch: bEnd,
      });
      cur += 7;
      wkIdx++;
    }
    return buckets;
  }

  const startD = new Date(startEpoch * 86_400_000);
  let y = startD.getUTCFullYear();
  let m = granularity === 'quarter' ? Math.floor(startD.getUTCMonth() / 3) * 3 : startD.getUTCMonth();

  while (true) {
    const bStart = Math.floor(Date.UTC(y, m, 1) / 86_400_000);
    const monthsInBucket = granularity === 'quarter' ? 3 : 1;
    const nextY = m + monthsInBucket >= 12 ? y + Math.floor((m + monthsInBucket) / 12) : y;
    const nextM = (m + monthsInBucket) % 12;
    const bEnd = Math.floor(Date.UTC(nextY, nextM, 1) / 86_400_000) - 1;

    if (bStart > endEpoch) break;

    if (granularity === 'quarter') {
      const q = Math.floor(m / 3) + 1;
      buckets.push({
        periodKey: `${y}-Q${q}`,
        label: `Q${q} ${y}`,
        startEpoch: bStart,
        endEpoch: bEnd,
      });
    } else {
      buckets.push({
        periodKey: `${y}-${String(m + 1).padStart(2, '0')}`,
        label: `${MONTH_ABBR[m]} ${String(y).slice(2)}`,
        startEpoch: bStart,
        endEpoch: bEnd,
      });
    }

    y = nextY;
    m = nextM;
  }

  return buckets;
}

/**
 * Working-day fraction of a half-open task interval [taskStart, taskEnd)
 * that falls inside [rangeStart, rangeEnd] (inclusive rangeEnd).
 */
function prorationFactor(
  cal: CalendarEngine,
  taskStartEpoch: number,
  taskEndEpoch: number,
  rangeStartEpoch: number,
  rangeEndEpochInclusive: number,
): number {
  const totalWork = cal.workingDaysDelta(taskStartEpoch, taskEndEpoch);
  if (totalWork <= 0) {
    // Milestone: 100% recognized on its start day
    return taskStartEpoch >= rangeStartEpoch && taskStartEpoch <= rangeEndEpochInclusive ? 1 : 0;
  }
  const overlapStart = Math.max(taskStartEpoch, rangeStartEpoch);
  const overlapEndExclusive = Math.min(taskEndEpoch, rangeEndEpochInclusive + 1);
  if (overlapEndExclusive <= overlapStart) return 0;
  const overlapWork = cal.workingDaysDelta(overlapStart, overlapEndExclusive);
  return Math.min(1, Math.max(0, overlapWork / totalWork));
}

export function computeEvm(input: ComputeEvmInput): EvmReport {
  const { project, calendars, activities, schedule, baselineActivities } = input;
  const dataDate = input.dataDate ?? project.dataDate;
  const hasExplicitEvBasisOverride = input.evBasis !== undefined;
  const evBasis = input.evBasis ?? project.evBasis;
  const eacFormula = input.eacFormula ?? project.eacFormula;
  const tcpiBasis: TcpiBasis = input.tcpiBasis ?? 'bac';
  const granularity = input.granularity ?? 'month';

  const ddEpoch = parseISODate(dataDate);
  const calMap = buildCalendarMap(calendars);
  const projectCal = calMap.get(project.defaultCalendarId) ?? calMap.values().next().value;
  if (!projectCal) {
    throw new Error('At least one valid WorkCalendar is required to compute EVM.');
  }

  const getActCal = (act: Activity): CalendarEngine =>
    (act.calendarId ? calMap.get(act.calendarId) : undefined) ?? projectCal;

  // Map active baseline snapshots if available
  const activeBaselineId = project.activeBaselineId;
  const baselineMap = new Map<string, BaselineActivitySnapshot>();
  if (activeBaselineId) {
    for (const snap of baselineActivities) {
      if (snap.baselineId === activeBaselineId) {
        baselineMap.set(snap.activityId, snap);
      }
    }
  }
  const baselineActive = baselineMap.size > 0;

  let bac = 0;
  let pv = 0;
  let ev = 0;
  let ac = 0;

  let minEpoch = schedule.projectStartEpoch;
  let maxEpoch = Math.max(schedule.projectFinishEpoch, ddEpoch);

  interface TaskEvmMeta {
    act: Activity;
    cal: CalendarEngine;
    blStart: number;
    blEnd: number;
    taskBac: number;
    taskEv: number;
    taskAc: number;
    acStart: number;
    acEnd: number;
  }

  const taskMetas: TaskEvmMeta[] = [];
  const activityBreakdowns: EvmActivityBreakdown[] = [];

  // Optional non-linear P6 curve distribution setup (falls back to linear proration when absent)
  const hasCurveData =
    Boolean(input.resources?.length) &&
    Boolean(input.assignments?.length) &&
    Boolean(input.assignments?.some((a) => a.curveId && a.curveId !== 'linear'));
  const resMap = hasCurveData ? new Map(input.resources!.map((r) => [r.id, r])) : null;
  const rateMap = hasCurveData
    ? createRateMap(project.baseCurrency, input.exchangeRates ?? [])
    : null;
  const asgsByAct = new Map<string, ResourceAssignment[]>();
  if (input.assignments?.length) {
    for (const asg of input.assignments) {
      const list = asgsByAct.get(asg.activityId) ?? [];
      list.push(asg);
      asgsByAct.set(asg.activityId, list);
    }
  }
  const stepsByAct = new Map<string, ActivityStep[]>();
  if (input.activitySteps?.length) {
    for (const st of input.activitySteps) {
      const list = stepsByAct.get(st.activityId) ?? [];
      list.push(st);
      stepsByAct.set(st.activityId, list);
    }
  }

  /**
   * Computes exact planned cost fraction for a task inside [rangeStart, rangeEndInclusive]
   * honoring each resource assignment's P6 distribution curve when non-linear curves are present.
   */
  const computeTaskPvInRange = (
    m: TaskEvmMeta,
    rangeStart: number,
    rangeEndInclusive: number,
  ): number => {
    const actAsgs = hasCurveData ? asgsByAct.get(m.act.id) : undefined;
    if (!actAsgs || actAsgs.length === 0 || !resMap || !rateMap) {
      return m.taskBac * prorationFactor(m.cal, m.blStart, m.blEnd, rangeStart, rangeEndInclusive);
    }
    const hasNonLinear = actAsgs.some((a) => a.curveId && a.curveId !== 'linear');
    if (!hasNonLinear) {
      return m.taskBac * prorationFactor(m.cal, m.blStart, m.blEnd, rangeStart, rangeEndInclusive);
    }
    const totalWorkDays = m.cal.workingDaysDelta(m.blStart, m.blEnd);
    if (totalWorkDays <= 0) {
      return m.taskBac * prorationFactor(m.cal, m.blStart, m.blEnd, rangeStart, rangeEndInclusive);
    }
    if (rangeEndInclusive < m.blStart || rangeStart >= m.blEnd) return 0;

    // Build daily cost array across the task's working days
    const dailyCosts = new Array<number>(totalWorkDays).fill(0);
    let rawPlannedSum = 0;

    const fixedBase = toBaseCurrency(
      m.act.fixedCost,
      m.act.fixedCostCurrency || project.baseCurrency,
      project.baseCurrency,
      rateMap,
    );
    if (fixedBase > 0) {
      const fDist = distributeUnitsByCurve(fixedBase, totalWorkDays, 'linear');
      for (let i = 0; i < totalWorkDays; i++) dailyCosts[i] = dailyCosts[i]! + fDist[i]!;
      rawPlannedSum += fixedBase;
    }

    for (const asg of actAsgs) {
      const r = resMap.get(asg.resourceId);
      if (!r) continue;
      const cost = computeAssignmentCost(asg, r, project.baseCurrency, rateMap);
      if (cost.plannedCostBase <= 0) continue;
      const dist = distributeUnitsByCurve(
        cost.plannedCostBase,
        totalWorkDays,
        asg.curveId ?? 'linear',
      );
      for (let i = 0; i < totalWorkDays; i++) dailyCosts[i] = dailyCosts[i]! + dist[i]!;
      rawPlannedSum += cost.plannedCostBase;
    }

    if (rawPlannedSum <= 0) return 0;
    const scale = m.taskBac / rawPlannedSum;
    let sumInRange = 0;
    let workIdx = 0;
    let cur = m.cal.snapForward(m.blStart);
    while (cur < m.blEnd && workIdx < totalWorkDays) {
      if (m.cal.isWorkingDay(cur)) {
        if (cur >= rangeStart && cur <= rangeEndInclusive) {
          sumInRange += dailyCosts[workIdx]!;
        }
        workIdx++;
      }
      cur++;
    }
    return sumInRange * scale;
  };

  for (const act of activities) {
    const sched = schedule.activities[act.id];
    if (!sched) continue;
    const cal = getActCal(act);
    const bl = baselineMap.get(act.id);

    const taskBac = bl ? bl.plannedCostBase : sched.plannedCostBase;
    const blStart = bl ? bl.startEpochDay : sched.esEpoch;
    const blEnd = bl ? bl.endEpochDay : sched.efEpoch;

    if (blStart < minEpoch) minEpoch = blStart;
    if (blEnd > maxEpoch) maxEpoch = blEnd;

    const pcts = computeActivityPercentCompletes(act, {
      assignments: asgsByAct.get(act.id),
      steps: stepsByAct.get(act.id),
    });
    const pctRaw = hasExplicitEvBasisOverride
      ? evBasis === 'physical'
        ? pcts.physicalPct
        : pcts.durationPct
      : act.percentCompleteType
        ? pcts.activityPct
        : evBasis === 'physical'
          ? pcts.physicalPct
          : pcts.durationPct;
    const pctSafe = Number.isFinite(pctRaw) ? pctRaw : 0;
    const pct = Math.min(100, Math.max(0, pctSafe));

    const taskEv = Number.isFinite(taskBac) ? taskBac * (pct / 100) : 0;
    const taskAc = Number.isFinite(sched.actualCostBase) ? sched.actualCostBase : 0;

    // Actual spend window for periodic cash flow distribution
    const acStart = act.actualStart ? parseISODate(act.actualStart) : sched.esEpoch;
    const acEndDisplay = act.actualFinish
      ? parseISODate(act.actualFinish)
      : Math.min(ddEpoch, Math.max(acStart, ddEpoch));
    const acEnd = Math.max(acStart + 1, acEndDisplay + 1);

    if (taskAc > 0 && acStart < minEpoch) minEpoch = acStart;

    const meta: TaskEvmMeta = { act, cal, blStart, blEnd, taskBac, taskEv, taskAc, acStart, acEnd };
    // Planned Value up to Data Date (inclusive of ddEpoch), honoring assignment curves!
    const taskPv = computeTaskPvInRange(meta, blStart, ddEpoch);

    bac += taskBac;
    pv += taskPv;
    ev += taskEv;
    ac += taskAc;

    taskMetas.push(meta);

    const actSpi = safeDiv(taskEv, taskPv);
    const actCpi = safeDiv(taskEv, taskAc);
    const isCompleted = pct >= 100 || (taskBac > 0 && taskEv >= taskBac - 1e-6);
    const actForecast = computeForecastMetrics({
      bac: taskBac,
      ev: taskEv,
      ac: taskAc,
      spi: actSpi,
      cpi: actCpi,
      eacFormula,
      isCompleted,
    });

    activityBreakdowns.push({
      activityId: act.id,
      activityCode: act.activityCode,
      name: act.name,
      nameAr: act.nameAr,
      bac: taskBac,
      pv: taskPv,
      ev: taskEv,
      ac: taskAc,
      sv: taskEv - taskPv,
      cv: taskEv - taskAc,
      spi: actSpi,
      cpi: actCpi,
      eac: actForecast.eac,
      etc: actForecast.etc,
      vac: actForecast.vac,
      tcpiBac: actForecast.tcpiBac,
      tcpiEac: actForecast.tcpiEac,
      tcpi: tcpiBasis === 'eac' ? actForecast.tcpiEac : actForecast.tcpiBac,
      isCompleted,
      percentComplete: pct,
    });
  }

  const sv = ev - pv;
  const cv = ev - ac;
  const svPercent = safeDiv(sv, pv) !== null ? (sv / pv) * 100 : null;
  const cvPercent = safeDiv(cv, ac) !== null ? (cv / ac) * 100 : null;
  const spi = safeDiv(ev, pv);
  const cpi = safeDiv(ev, ac);
  const projectCompleted = bac > 0 && ev >= bac - 1e-6;

  const { eac, etc, vac, tcpiBac, tcpiEac } = computeForecastMetrics({
    bac,
    ev,
    ac,
    spi,
    cpi,
    eacFormula,
    isCompleted: projectCompleted,
  });
  const tcpi = tcpiBasis === 'eac' ? tcpiEac : tcpiBac;

  const kpis: EvmKpis = {
    dataDate,
    evBasis,
    eacFormula,
    tcpiBasis,
    baselineActive,
    bac,
    pv,
    ev,
    ac,
    sv,
    cv,
    svPercent,
    cvPercent,
    spi,
    cpi,
    eac,
    etc,
    vac,
    tcpiBac,
    tcpiEac,
    tcpi,
    percentScheduled: bac > 0 ? (pv / bac) * 100 : null,
    percentComplete: bac > 0 ? (ev / bac) * 100 : null,
    percentSpent: bac > 0 ? (ac / bac) * 100 : null,
  };

  // Build Time-Phased S-Curve & Cash Flow Series
  const buckets = getBucketRange(minEpoch, maxEpoch, granularity);
  const series: EvmTimeBucket[] = [];

  let cumPv = 0;
  let cumAc = 0;
  let futureBucketCount = 0;
  for (const b of buckets) {
    if (b.startEpoch > ddEpoch) futureBucketCount++;
  }

  const totalPastOrCurrentPv = buckets
    .filter((b) => b.startEpoch <= ddEpoch)
    .reduce((acc, b) => {
      let pPv = 0;
      for (const m of taskMetas) {
        pPv += computeTaskPvInRange(m, b.startEpoch, b.endEpoch);
      }
      return acc + pPv;
    }, 0);

  let runningPastPv = 0;
  let futureIdx = 0;

  for (const b of buckets) {
    let periodicPv = 0;
    let periodicAc = 0;

    for (const m of taskMetas) {
      periodicPv += computeTaskPvInRange(m, b.startEpoch, b.endEpoch);
      if (m.taskAc > 0 && b.startEpoch <= ddEpoch) {
        const cappedEnd = Math.min(b.endEpoch, ddEpoch);
        periodicAc +=
          m.taskAc * prorationFactor(m.cal, m.acStart, m.acEnd, b.startEpoch, cappedEnd);
      }
    }

    cumPv += periodicPv;
    const isFuture = b.startEpoch > ddEpoch;

    if (!isFuture) {
      runningPastPv += periodicPv;
      cumAc += periodicAc;
      // Distribute cumulative EV smoothly proportional to cumulative PV curve up to Data Date
      const evRatio =
        totalPastOrCurrentPv > 0 ? Math.min(1, runningPastPv / totalPastOrCurrentPv) : 0;
      const isLastPastBucket = b.endEpoch >= ddEpoch;
      const cumulativeEv = isLastPastBucket ? ev : ev * evRatio;
      const cumulativeAcVal = isLastPastBucket ? ac : cumAc;
      const prevEv = series.length > 0 ? (series[series.length - 1]?.cumulativeEv ?? 0) : 0;

      series.push({
        periodKey: b.periodKey,
        label: b.label,
        startDate: formatISODate(b.startEpoch),
        endDate: formatISODate(b.endEpoch),
        periodicPv,
        periodicEv: cumulativeEv - prevEv,
        periodicAc,
        cumulativePv: cumPv,
        cumulativeEv,
        cumulativeAc: cumulativeAcVal,
        projectedEac: isLastPastBucket && eac !== null ? cumulativeAcVal : null,
        isFuture: false,
      });
    } else {
      futureIdx++;
      const frac = futureBucketCount > 0 ? futureIdx / futureBucketCount : 1;
      const projectedEac = eac !== null ? ac + (eac - ac) * frac : null;
      series.push({
        periodKey: b.periodKey,
        label: b.label,
        startDate: formatISODate(b.startEpoch),
        endDate: formatISODate(b.endEpoch),
        periodicPv,
        periodicEv: 0,
        periodicAc: 0,
        cumulativePv: cumPv,
        cumulativeEv: null,
        cumulativeAc: null,
        projectedEac,
        isFuture: true,
      });
    }
  }

  return { kpis, series, activities: activityBreakdowns };
}
