/**
 * Pure Financial Periods & Store Period Performance Engine (Primavera P6 parity).
 *
 * Implements:
 * - Period generators: calendar_monthly, monthly_cutoff (day 1..28), weekly, custom (overlap-checked)
 * - Store Period Performance (exact P6 delta math: This Period = Live Cum − Earlier Closed Sum)
 * - Reconciliation warning detection (live cumulative < stored closed cumulative)
 * - Spliced S-Curve / Cash Flow series locking historical closed period actuals
 *
 * Zero React/Dexie/DOM imports.
 */

import type { ProjectBundle } from '@/types/io';
import type { EvmReport, EvmTimeBucket } from '@/types/evm';
import type {
  FinancialPeriod,
  PeriodActivitySnapshot,
  PeriodCadence,
  PeriodPerformanceSnapshot,
  PeriodResourceSnapshot,
  ReconciliationWarning,
} from '@/types/financialPeriods';
import { computeAssignmentCost, createRateMap } from './currency';
import { formatISODate, parseISODate } from './dateUtils';

const MONTH_NAMES_EN = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function safeDiv(num: number, den: number): number | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || Math.abs(den) < 1e-9) return null;
  const r = num / den;
  return Number.isFinite(r) ? r : null;
}

function roundMoney(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function daysInUtcMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

function makeIsoUtc(year: number, monthIndex0: number, day: number): string {
  const epoch = Math.floor(Date.UTC(year, monthIndex0, day) / 86_400_000);
  return formatISODate(epoch);
}

function addDaysIso(iso: string, deltaDays: number): string {
  return formatISODate(parseISODate(iso) + deltaDays);
}

function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export interface GeneratePeriodsInput {
  projectId: string;
  startDate: string;
  endDate: string;
  cadence: PeriodCadence;
  /** Cut-off day of month (1..28) for monthly_cutoff cadence (default 25) */
  cutoffDay?: number;
  /** Optional custom period specification when cadence === 'custom' */
  customPeriod?: {
    name: string;
    startDate: string;
    endDate: string;
    notes?: string;
  };
  /** Existing periods used to validate custom overlaps */
  existingPeriods?: FinancialPeriod[];
}

export type GeneratePeriodsResult =
  | { ok: true; periods: FinancialPeriod[] }
  | { ok: false; errorEn: string; errorAr: string };

/**
 * Generates Financial Periods covering [startDate, endDate] or validates a custom period.
 */
export function generateFinancialPeriods(input: GeneratePeriodsInput): GeneratePeriodsResult {
  const { projectId, startDate, endDate, cadence } = input;
  const existing = input.existingPeriods ?? [];

  if (cadence === 'custom') {
    const custom = input.customPeriod;
    if (!custom || !custom.startDate || !custom.endDate) {
      return {
        ok: false,
        errorEn: 'Custom period requires start and end dates.',
        errorAr: 'الفترة المخصصة تتطلب تاريخي البداية والنهاية.',
      };
    }
    if (custom.endDate < custom.startDate) {
      return {
        ok: false,
        errorEn: 'End date must be on or after start date.',
        errorAr: 'يجب أن يكون تاريخ النهاية في أو بعد تاريخ البداية.',
      };
    }
    const conflict = existing.find((p) =>
      rangesOverlap(custom.startDate, custom.endDate, p.startDate, p.endDate),
    );
    if (conflict) {
      return {
        ok: false,
        errorEn: `Period overlaps with "${conflict.name}" (${conflict.startDate} – ${conflict.endDate}).`,
        errorAr: `تتداخل الفترة مع "${conflict.name}" (${conflict.startDate} – ${conflict.endDate}).`,
      };
    }
    const id = `fp-custom-${custom.startDate}-${custom.endDate}-${existing.length + 1}`;
    return {
      ok: true,
      periods: [
        {
          id,
          projectId,
          name: custom.name.trim() || `${custom.startDate} – ${custom.endDate}`,
          startDate: custom.startDate,
          endDate: custom.endDate,
          cadence: 'custom',
          status: 'open',
          notes: custom.notes?.trim() || undefined,
        },
      ],
    };
  }

  const startEpoch = parseISODate(startDate);
  const endEpoch = parseISODate(endDate);
  if (endEpoch < startEpoch) {
    return {
      ok: false,
      errorEn: 'Project end date precedes start date.',
      errorAr: 'تاريخ نهاية المشروع يسبق تاريخ البداية.',
    };
  }

  const periods: FinancialPeriod[] = [];

  if (cadence === 'calendar_monthly') {
    const startD = new Date(startEpoch * 86_400_000);
    let y = startD.getUTCFullYear();
    let m = startD.getUTCMonth();

    while (true) {
      const pStart = makeIsoUtc(y, m, 1);
      const lastDay = daysInUtcMonth(y, m);
      const pEnd = makeIsoUtc(y, m, lastDay);
      if (pStart > endDate) break;

      periods.push({
        id: `fp-cm-${y}-${String(m + 1).padStart(2, '0')}`,
        projectId,
        name: `${MONTH_NAMES_EN[m]} ${y}`,
        startDate: pStart,
        endDate: pEnd,
        cadence: 'calendar_monthly',
        status: 'open',
      });

      m += 1;
      if (m >= 12) {
        m = 0;
        y += 1;
      }
      if (periods.length > 240) break;
    }
    return { ok: true, periods };
  }

  if (cadence === 'monthly_cutoff') {
    const cutoff = Math.max(1, Math.min(28, Math.round(input.cutoffDay ?? 25)));
    const startD = new Date(startEpoch * 86_400_000);
    let y = startD.getUTCFullYear();
    let m = startD.getUTCMonth();
    const d = startD.getUTCDate();

    // Determine first period end month: if project starts after cutoff day, first period ends next month on cutoff
    let endY = y;
    let endM = m;
    if (d > cutoff) {
      endM += 1;
      if (endM >= 12) {
        endM = 0;
        endY += 1;
      }
    }

    let idx = 1;
    while (true) {
      const pEnd = makeIsoUtc(endY, endM, cutoff);
      const prevM = endM === 0 ? 11 : endM - 1;
      const prevY = endM === 0 ? endY - 1 : endY;
      const prevCutoffIso = makeIsoUtc(prevY, prevM, cutoff);
      const pStart = addDaysIso(prevCutoffIso, 1);

      if (pStart > endDate) break;

      const sD = new Date(parseISODate(pStart) * 86_400_000);
      const eD = new Date(parseISODate(pEnd) * 86_400_000);
      const rangeLabel = `${sD.getUTCDate()} ${MONTH_NAMES_EN[sD.getUTCMonth()]} – ${eD.getUTCDate()} ${MONTH_NAMES_EN[eD.getUTCMonth()]} ${eD.getUTCFullYear()}`;
      periods.push({
        id: `fp-mc-${cutoff}-${endY}-${String(endM + 1).padStart(2, '0')}`,
        projectId,
        name: `IPC-${String(idx).padStart(2, '0')} (${rangeLabel})`,
        startDate: pStart,
        endDate: pEnd,
        cadence: 'monthly_cutoff',
        status: 'open',
      });

      idx += 1;
      endM += 1;
      if (endM >= 12) {
        endM = 0;
        endY += 1;
      }
      if (periods.length > 240) break;
    }
    return { ok: true, periods };
  }

  // cadence === 'weekly'
  let cur = startEpoch;
  let wk = 1;
  while (cur <= endEpoch) {
    const pStart = formatISODate(cur);
    const pEnd = formatISODate(cur + 6);
    periods.push({
      id: `fp-wk-${pStart}`,
      projectId,
      name: `W${String(wk).padStart(2, '0')} (${pStart.slice(5)} – ${pEnd.slice(5)})`,
      startDate: pStart,
      endDate: pEnd,
      cadence: 'weekly',
      status: 'open',
    });
    cur += 7;
    wk += 1;
    if (periods.length > 520) break;
  }

  return { ok: true, periods };
}

export interface StorePeriodInput {
  period: FinancialPeriod;
  bundle: ProjectBundle;
  evmReport: EvmReport;
  existingPeriods: FinancialPeriod[];
  existingSnapshots: PeriodPerformanceSnapshot[];
  notes?: string;
  allowOutOfOrder?: boolean;
  storedAtIso?: string;
}

export type StorePeriodResult =
  | {
      ok: true;
      updatedPeriod: FinancialPeriod;
      snapshot: PeriodPerformanceSnapshot;
      outOfOrderWarning: boolean;
    }
  | {
      ok: false;
      reason: 'already_closed' | 'earlier_open';
      errorEn: string;
      errorAr: string;
      openEarlierPeriodName?: string;
    };

function sortPeriodsChronologically(periods: FinancialPeriod[]): FinancialPeriod[] {
  return [...periods].sort((a, b) =>
    a.endDate !== b.endDate
      ? a.endDate.localeCompare(b.endDate)
      : a.startDate.localeCompare(b.startDate),
  );
}

/**
 * Computes live delta preview without mutating any state.
 */
export function computePeriodDeltaPreview(params: {
  period: FinancialPeriod;
  bundle: ProjectBundle;
  evmReport: EvmReport;
  existingPeriods: FinancialPeriod[];
  existingSnapshots: PeriodPerformanceSnapshot[];
}): PeriodPerformanceSnapshot {
  const { period, bundle, evmReport, existingPeriods, existingSnapshots } = params;
  const sorted = sortPeriodsChronologically(existingPeriods);
  const earlierClosedIds = new Set(
    sorted
      .filter((p) => p.id !== period.id && p.status === 'closed' && p.endDate <= period.endDate)
      .map((p) => p.id),
  );

  const earlierSnapshots = existingSnapshots.filter((s) => earlierClosedIds.has(s.periodId));

  const prevPvSum = earlierSnapshots.reduce((s, snap) => s + snap.pvPeriod, 0);
  const prevEvSum = earlierSnapshots.reduce((s, snap) => s + snap.evPeriod, 0);
  const prevAcSum = earlierSnapshots.reduce((s, snap) => s + snap.acPeriod, 0);

  const prevActEvMap = new Map<string, number>();
  const prevActAcMap = new Map<string, number>();
  const prevResUnitsMap = new Map<string, number>();
  const prevResCostMap = new Map<string, number>();

  for (const snap of earlierSnapshots) {
    for (const a of snap.activitySnapshots) {
      prevActEvMap.set(a.activityId, (prevActEvMap.get(a.activityId) ?? 0) + a.evThisPeriod);
      prevActAcMap.set(a.activityId, (prevActAcMap.get(a.activityId) ?? 0) + a.acThisPeriod);
    }
    for (const r of snap.resourceSnapshots) {
      prevResUnitsMap.set(
        r.resourceId,
        (prevResUnitsMap.get(r.resourceId) ?? 0) + r.actualUnitsThisPeriod,
      );
      prevResCostMap.set(
        r.resourceId,
        (prevResCostMap.get(r.resourceId) ?? 0) + r.actualCostThisPeriod,
      );
    }
  }

  const activitySnapshots: PeriodActivitySnapshot[] = evmReport.activities.map((row) => {
    const prevEv = prevActEvMap.get(row.activityId) ?? 0;
    const prevAc = prevActAcMap.get(row.activityId) ?? 0;
    return {
      activityId: row.activityId,
      activityCode: row.activityCode,
      name: row.name,
      nameAr: row.nameAr,
      evThisPeriod: roundMoney(row.ev - prevEv),
      acThisPeriod: roundMoney(row.ac - prevAc),
      evCum: roundMoney(row.ev),
      acCum: roundMoney(row.ac),
      physicalPercentAtClose: row.percentComplete,
      actualCostAtClose: roundMoney(row.ac),
    };
  });

  // Resource-level actual units & base-currency cost breakdown
  const baseCurrency = bundle.project.baseCurrency;
  const rateMap = createRateMap(baseCurrency, bundle.exchangeRates);
  const resMap = new Map(bundle.resources.map((r) => [r.id, r]));
  const resUnitsCum = new Map<string, number>();
  const resCostCum = new Map<string, number>();

  for (const asg of bundle.assignments) {
    const resource = resMap.get(asg.resourceId);
    if (!resource) continue;
    resUnitsCum.set(asg.resourceId, (resUnitsCum.get(asg.resourceId) ?? 0) + asg.actualUnits);
    const cost = computeAssignmentCost(asg, resource, baseCurrency, rateMap);
    resCostCum.set(
      asg.resourceId,
      (resCostCum.get(asg.resourceId) ?? 0) + cost.actualCostBase,
    );
  }

  const resourceSnapshots: PeriodResourceSnapshot[] = bundle.resources.map((res) => {
    const unitsCum = resUnitsCum.get(res.id) ?? 0;
    const costCum = resCostCum.get(res.id) ?? 0;
    const prevUnits = prevResUnitsMap.get(res.id) ?? 0;
    const prevCost = prevResCostMap.get(res.id) ?? 0;
    return {
      resourceId: res.id,
      resourceCode: res.code,
      name: res.name,
      nameAr: res.nameAr,
      actualUnitsThisPeriod: roundMoney(unitsCum - prevUnits),
      actualCostThisPeriod: roundMoney(costCum - prevCost),
      actualCostCum: roundMoney(costCum),
    };
  });

  const pvCum = roundMoney(evmReport.kpis.pv);
  const evCum = roundMoney(evmReport.kpis.ev);
  const acCum = roundMoney(evmReport.kpis.ac);

  return {
    periodId: period.id,
    projectId: bundle.project.id,
    dataDateAtClose: bundle.project.dataDate,
    baseCurrency,
    pvPeriod: roundMoney(pvCum - prevPvSum),
    evPeriod: roundMoney(evCum - prevEvSum),
    acPeriod: roundMoney(acCum - prevAcSum),
    pvCum,
    evCum,
    acCum,
    spiCum: safeDiv(evCum, pvCum),
    cpiCum: safeDiv(evCum, acCum),
    activitySnapshots,
    resourceSnapshots,
  };
}

/**
 * Primavera P6 "Store Period Performance".
 * Computes This Period = Live Cumulative − Sum of Earlier Closed Periods,
 * freezes an immutable snapshot, and marks the period closed.
 */
export function storePeriodPerformance(input: StorePeriodInput): StorePeriodResult {
  const { period, existingPeriods, allowOutOfOrder = false } = input;
  if (period.status === 'closed') {
    return {
      ok: false,
      reason: 'already_closed',
      errorEn: 'This period is already closed. Re-open it first to overwrite.',
      errorAr: 'هذه الفترة مغلقة بالفعل. أعد فتحها أولاً للتعديل.',
    };
  }

  const sorted = sortPeriodsChronologically(existingPeriods);
  const earlierOpen = sorted.find(
    (p) => p.id !== period.id && p.endDate < period.endDate && p.status === 'open',
  );
  if (earlierOpen && !allowOutOfOrder) {
    return {
      ok: false,
      reason: 'earlier_open',
      openEarlierPeriodName: earlierOpen.name,
      errorEn: `Earlier period "${earlierOpen.name}" is still open. Close it first or confirm out-of-order storage.`,
      errorAr: `الفترة السابقة "${earlierOpen.name}" ما زالت مفتوحة. أغلقها أولاً أو أكّد الإغلاق غير المتسلسل.`,
    };
  }

  const snapshot = computePeriodDeltaPreview({
    period,
    bundle: input.bundle,
    evmReport: input.evmReport,
    existingPeriods,
    existingSnapshots: input.existingSnapshots,
  });

  const updatedPeriod: FinancialPeriod = {
    ...period,
    status: 'closed',
    storedAt: input.storedAtIso ?? new Date().toISOString(),
    notes: input.notes !== undefined ? input.notes.trim() || undefined : period.notes,
  };

  return {
    ok: true,
    updatedPeriod,
    snapshot,
    outOfOrderWarning: Boolean(earlierOpen),
  };
}

/**
 * Detects reconciliation conflicts where live cumulative AC or EV dropped below
 * the sum already locked in closed financial periods.
 */
export function detectPeriodReconciliationWarnings(params: {
  evmReport: EvmReport;
  closedPeriods: FinancialPeriod[];
  snapshots: PeriodPerformanceSnapshot[];
}): ReconciliationWarning[] {
  const { evmReport, closedPeriods, snapshots } = params;
  const closedIds = new Set(closedPeriods.filter((p) => p.status === 'closed').map((p) => p.id));
  const activeSnaps = snapshots.filter((s) => closedIds.has(s.periodId));
  if (activeSnaps.length === 0) return [];

  const warnings: ReconciliationWarning[] = [];
  const storedProjAc = roundMoney(activeSnaps.reduce((s, x) => s + x.acPeriod, 0));
  const storedProjEv = roundMoney(activeSnaps.reduce((s, x) => s + x.evPeriod, 0));
  const liveProjAc = roundMoney(evmReport.kpis.ac);
  const liveProjEv = roundMoney(evmReport.kpis.ev);
  const eps = 0.5;

  if (liveProjAc + eps < storedProjAc) {
    warnings.push({
      scope: 'project',
      metric: 'ac',
      liveCumulative: liveProjAc,
      storedCumulative: storedProjAc,
      messageEn: `Live cumulative AC (${liveProjAc.toLocaleString('en-US')}) is lower than stored closed periods total (${storedProjAc.toLocaleString('en-US')}).`,
      messageAr: `التكلفة الفعلية التراكمية الحالية (${liveProjAc.toLocaleString('en-US')}) أقل من مجموع الفترات المغلقة (${storedProjAc.toLocaleString('en-US')}).`,
    });
  }
  if (liveProjEv + eps < storedProjEv) {
    warnings.push({
      scope: 'project',
      metric: 'ev',
      liveCumulative: liveProjEv,
      storedCumulative: storedProjEv,
      messageEn: `Live cumulative EV (${liveProjEv.toLocaleString('en-US')}) is lower than stored closed periods total (${storedProjEv.toLocaleString('en-US')}).`,
      messageAr: `القيمة المكتسبة التراكمية الحالية (${liveProjEv.toLocaleString('en-US')}) أقل من مجموع الفترات المغلقة (${storedProjEv.toLocaleString('en-US')}).`,
    });
  }

  // Activity-level reconciliation
  const storedActAc = new Map<string, { code: string; sum: number }>();
  const storedActEv = new Map<string, { code: string; sum: number }>();
  for (const snap of activeSnaps) {
    for (const a of snap.activitySnapshots) {
      const prevA = storedActAc.get(a.activityId);
      storedActAc.set(a.activityId, { code: a.activityCode, sum: (prevA?.sum ?? 0) + a.acThisPeriod });
      const prevE = storedActEv.get(a.activityId);
      storedActEv.set(a.activityId, { code: a.activityCode, sum: (prevE?.sum ?? 0) + a.evThisPeriod });
    }
  }

  const liveMap = new Map(evmReport.activities.map((a) => [a.activityId, a]));
  for (const [actId, { code, sum }] of storedActAc.entries()) {
    const liveVal = liveMap.get(actId)?.ac ?? 0;
    if (liveVal + eps < sum) {
      warnings.push({
        scope: 'activity',
        activityId: actId,
        activityCode: code,
        metric: 'ac',
        liveCumulative: roundMoney(liveVal),
        storedCumulative: roundMoney(sum),
        messageEn: `Activity ${code}: live AC (${roundMoney(liveVal).toLocaleString('en-US')}) < stored AC (${roundMoney(sum).toLocaleString('en-US')}).`,
        messageAr: `النشاط ${code}: التكلفة الفعلية الحالية (${roundMoney(liveVal).toLocaleString('en-US')}) أقل من المخزنة (${roundMoney(sum).toLocaleString('en-US')}).`,
      });
    }
  }
  for (const [actId, { code, sum }] of storedActEv.entries()) {
    const liveVal = liveMap.get(actId)?.ev ?? 0;
    if (liveVal + eps < sum) {
      warnings.push({
        scope: 'activity',
        activityId: actId,
        activityCode: code,
        metric: 'ev',
        liveCumulative: roundMoney(liveVal),
        storedCumulative: roundMoney(sum),
        messageEn: `Activity ${code}: live EV (${roundMoney(liveVal).toLocaleString('en-US')}) < stored EV (${roundMoney(sum).toLocaleString('en-US')}).`,
        messageAr: `النشاط ${code}: القيمة المكتسبة الحالية (${roundMoney(liveVal).toLocaleString('en-US')}) أقل من المخزنة (${roundMoney(sum).toLocaleString('en-US')}).`,
      });
    }
  }

  return warnings;
}

/**
 * Splices locked closed-period actuals (EV, AC) into the EVM S-Curve & Cash Flow series
 * so modifying future schedules or costs never mutates historical closed buckets.
 */
export function buildSplicedEvmSeries(params: {
  liveSeries: EvmTimeBucket[];
  closedPeriods: FinancialPeriod[];
  snapshots: PeriodPerformanceSnapshot[];
}): EvmTimeBucket[] {
  const { liveSeries, closedPeriods, snapshots } = params;
  const closedSorted = sortPeriodsChronologically(
    closedPeriods.filter((p) => p.status === 'closed'),
  );
  if (closedSorted.length === 0 || liveSeries.length === 0) return liveSeries;

  const snapMap = new Map(snapshots.map((s) => [s.periodId, s]));
  const activeClosed = closedSorted
    .map((p) => ({ period: p, snap: snapMap.get(p.id) }))
    .filter((x): x is { period: FinancialPeriod; snap: PeriodPerformanceSnapshot } => Boolean(x.snap));

  if (activeClosed.length === 0) return liveSeries;

  const cutoffDate = activeClosed[activeClosed.length - 1]!.period.endDate;

  // Map each closed period to the series bucket containing its endDate (or nearest matching bucket)
  const lockedPeriodicEv = new Array<number>(liveSeries.length).fill(0);
  const lockedPeriodicAc = new Array<number>(liveSeries.length).fill(0);

  for (const { period, snap } of activeClosed) {
    let targetIdx = liveSeries.findIndex(
      (b) => period.endDate >= b.startDate && period.endDate <= b.endDate,
    );
    if (targetIdx < 0) {
      if (period.endDate < liveSeries[0]!.startDate) {
        targetIdx = 0;
      } else {
        targetIdx = liveSeries.length - 1;
      }
    }
    lockedPeriodicEv[targetIdx] = (lockedPeriodicEv[targetIdx] ?? 0) + snap.evPeriod;
    lockedPeriodicAc[targetIdx] = (lockedPeriodicAc[targetIdx] ?? 0) + snap.acPeriod;
  }

  let runningLockedEv = 0;
  let runningLockedAc = 0;
  let lastLockedIdx = -1;

  for (let i = 0; i < liveSeries.length; i++) {
    if (liveSeries[i]!.startDate <= cutoffDate) {
      lastLockedIdx = i;
    }
  }

  return liveSeries.map((bucket, idx) => {
    if (idx <= lastLockedIdx) {
      runningLockedEv += lockedPeriodicEv[idx] ?? 0;
      runningLockedAc += lockedPeriodicAc[idx] ?? 0;
      return {
        ...bucket,
        periodicEv: roundMoney(lockedPeriodicEv[idx] ?? 0),
        periodicAc: roundMoney(lockedPeriodicAc[idx] ?? 0),
        cumulativeEv: roundMoney(runningLockedEv),
        cumulativeAc: roundMoney(runningLockedAc),
        isFuture: false,
      };
    }

    // After latest closed period: keep live progress flowing cleanly if not future
    if (!bucket.isFuture) {
      return bucket;
    }
    return bucket;
  });
}
