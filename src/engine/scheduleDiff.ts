/**
 * Pure TypeScript Schedule Comparison & Primavera P6 Update Audit Engine.
 *
 * Compares any two schedule snapshots without mutating IndexedDB:
 * - Current ProjectBundle vs Active Baseline snapshots
 * - Any two ProjectBundles (e.g., two parsed .xer files) side-by-side
 *
 * Zero React/Dexie/DOM imports.
 */

import type { ProjectBundle } from '@/types/io';
import type { ScheduleResult } from '@/types/schedule';
import type {
  ActivityDiff,
  CriticalFlip,
  DependencyDiff,
  DiffStatus,
  ScheduleDiffReport,
} from '@/types/analysis';
import { CalendarEngine } from './calendar';
import { computeSchedule } from './cpm';
import { parseISODate } from './dateUtils';

export interface CompareOptions {
  baselineLabel?: string;
  updateLabel?: string;
  baselineSchedule?: ScheduleResult | null;
  updateSchedule?: ScheduleResult | null;
}

function getDefaultCalendar(bundle: ProjectBundle): CalendarEngine {
  const cal =
    bundle.calendars.find((c) => c.id === bundle.project.defaultCalendarId) ??
    bundle.calendars[0];
  if (!cal) {
    throw new Error(`Project "${bundle.project.code}" has no WorkCalendar.`);
  }
  return new CalendarEngine(cal);
}

/**
 * Compare two full ProjectBundles side-by-side (matched strictly by `activityCode`).
 */
export function compareSchedules(
  baseline: ProjectBundle,
  update: ProjectBundle,
  options: CompareOptions = {},
): ScheduleDiffReport {
  const baseSched = options.baselineSchedule ?? computeSchedule(baseline);
  if (!baseSched.ok) {
    throw new Error(`Baseline schedule contains a cycle: ${baseSched.error.message}`);
  }
  const updSched = options.updateSchedule ?? computeSchedule(update);
  if (!updSched.ok) {
    throw new Error(`Update schedule contains a cycle: ${updSched.error.message}`);
  }

  const cal = getDefaultCalendar(update);
  const baseCurrency = update.project.baseCurrency;

  // Map dependencies by `${predCode}→${succCode}`
  const baseCodeById = new Map(baseline.activities.map((a) => [a.id, a.activityCode.trim()]));
  const updCodeById = new Map(update.activities.map((a) => [a.id, a.activityCode.trim()]));

  const baseDeps = new Map<string, { predCode: string; succCode: string; type: typeof baseline.dependencies[number]['type']; lagDays: number }>();
  for (const d of baseline.dependencies) {
    const p = baseCodeById.get(d.predecessorId);
    const s = baseCodeById.get(d.successorId);
    if (!p || !s) continue;
    const key = `${p}→${s}`;
    baseDeps.set(key, { predCode: p, succCode: s, type: d.type, lagDays: d.lagDays });
  }

  const updDeps = new Map<string, { predCode: string; succCode: string; type: typeof update.dependencies[number]['type']; lagDays: number }>();
  for (const d of update.dependencies) {
    const p = updCodeById.get(d.predecessorId);
    const s = updCodeById.get(d.successorId);
    if (!p || !s) continue;
    const key = `${p}→${s}`;
    updDeps.set(key, { predCode: p, succCode: s, type: d.type, lagDays: d.lagDays });
  }

  const dependencyDiffs: DependencyDiff[] = [];
  const logicChangedCodes = new Set<string>();

  for (const [key, bd] of baseDeps.entries()) {
    const ud = updDeps.get(key);
    if (!ud) {
      dependencyDiffs.push({
        key,
        predCode: bd.predCode,
        succCode: bd.succCode,
        status: 'deleted',
        baseType: bd.type,
        updateType: null,
        baseLagDays: bd.lagDays,
        updateLagDays: null,
        deltaLagDays: null,
      });
      logicChangedCodes.add(bd.predCode);
      logicChangedCodes.add(bd.succCode);
    } else if (ud.type !== bd.type || ud.lagDays !== bd.lagDays) {
      dependencyDiffs.push({
        key,
        predCode: bd.predCode,
        succCode: bd.succCode,
        status: 'modified',
        baseType: bd.type,
        updateType: ud.type,
        baseLagDays: bd.lagDays,
        updateLagDays: ud.lagDays,
        deltaLagDays: ud.lagDays - bd.lagDays,
      });
      logicChangedCodes.add(bd.predCode);
      logicChangedCodes.add(bd.succCode);
    }
  }

  for (const [key, ud] of updDeps.entries()) {
    if (!baseDeps.has(key)) {
      dependencyDiffs.push({
        key,
        predCode: ud.predCode,
        succCode: ud.succCode,
        status: 'added',
        baseType: null,
        updateType: ud.type,
        baseLagDays: null,
        updateLagDays: ud.lagDays,
        deltaLagDays: null,
      });
      logicChangedCodes.add(ud.predCode);
      logicChangedCodes.add(ud.succCode);
    }
  }

  // Match activities by activityCode
  const baseByCode = new Map(baseline.activities.map((a) => [a.activityCode.trim(), a]));
  const updByCode = new Map(update.activities.map((a) => [a.activityCode.trim(), a]));
  const allCodes = Array.from(new Set([...baseByCode.keys(), ...updByCode.keys()])).sort();

  const activityDiffs: ActivityDiff[] = [];
  let addedCount = 0;
  let deletedCount = 0;
  let modifiedCount = 0;
  let unchangedCount = 0;
  let delayedCount = 0;
  let improvedCount = 0;
  let becameCriticalCount = 0;
  let exitedCriticalCount = 0;
  let baseTotalCost = 0;
  let updateTotalCost = 0;

  for (const code of allCodes) {
    const ba = baseByCode.get(code);
    const ua = updByCode.get(code);
    const bs = ba ? baseSched.activities[ba.id] : undefined;
    const us = ua ? updSched.activities[ua.id] : undefined;
    const hasLogicChange = logicChangedCodes.has(code);

    const bCost = bs?.plannedCostBase ?? 0;
    const uCost = us?.plannedCostBase ?? 0;
    baseTotalCost += bCost;
    updateTotalCost += uCost;

    if (!ba && ua && us) {
      addedCount++;
      activityDiffs.push({
        activityCode: code,
        name: ua.name,
        nameAr: ua.nameAr,
        status: 'added',
        baseStart: null,
        updateStart: us.earlyStart,
        baseFinish: null,
        updateFinish: us.earlyFinish,
        deltaStartDays: null,
        deltaFinishDays: null,
        baseDurationDays: null,
        updateDurationDays: ua.durationDays,
        deltaDurationDays: null,
        basePhysicalPct: null,
        updatePhysicalPct: ua.physicalPercentComplete,
        deltaPhysicalPct: null,
        baseCritical: null,
        updateCritical: us.isCritical,
        criticalFlip: 'unchanged',
        baseCostBase: null,
        updateCostBase: uCost,
        deltaCostBase: uCost,
        hasLogicChange,
      });
      continue;
    }

    if (ba && bs && !ua) {
      deletedCount++;
      activityDiffs.push({
        activityCode: code,
        name: ba.name,
        nameAr: ba.nameAr,
        status: 'deleted',
        baseStart: bs.earlyStart,
        updateStart: null,
        baseFinish: bs.earlyFinish,
        updateFinish: null,
        deltaStartDays: null,
        deltaFinishDays: null,
        baseDurationDays: ba.durationDays,
        updateDurationDays: null,
        deltaDurationDays: null,
        basePhysicalPct: ba.physicalPercentComplete,
        updatePhysicalPct: null,
        deltaPhysicalPct: null,
        baseCritical: bs.isCritical,
        updateCritical: null,
        criticalFlip: 'unchanged',
        baseCostBase: bCost,
        updateCostBase: null,
        deltaCostBase: -bCost,
        hasLogicChange,
      });
      continue;
    }

    if (ba && bs && ua && us) {
      const deltaStartDays = cal.workingDaysDelta(
        parseISODate(bs.earlyStart),
        parseISODate(us.earlyStart),
      );
      const deltaFinishDays = cal.workingDaysDelta(
        parseISODate(bs.earlyFinish),
        parseISODate(us.earlyFinish),
      );
      const deltaDurationDays = ua.durationDays - ba.durationDays;
      const deltaPhysicalPct = ua.physicalPercentComplete - ba.physicalPercentComplete;
      const deltaCostBase = uCost - bCost;

      let criticalFlip: CriticalFlip = 'unchanged';
      if (!bs.isCritical && us.isCritical) {
        criticalFlip = 'became_critical';
        becameCriticalCount++;
      } else if (bs.isCritical && !us.isCritical) {
        criticalFlip = 'exited_critical';
        exitedCriticalCount++;
      }

      if (deltaFinishDays > 0) delayedCount++;
      else if (deltaFinishDays < 0) improvedCount++;

      const changed =
        deltaStartDays !== 0 ||
        deltaFinishDays !== 0 ||
        deltaDurationDays !== 0 ||
        deltaPhysicalPct !== 0 ||
        criticalFlip !== 'unchanged' ||
        Math.abs(deltaCostBase) > 0.01 ||
        hasLogicChange;

      const status: DiffStatus = changed ? 'modified' : 'unchanged';
      if (changed) modifiedCount++;
      else unchangedCount++;

      activityDiffs.push({
        activityCode: code,
        name: ua.name,
        nameAr: ua.nameAr,
        status,
        baseStart: bs.earlyStart,
        updateStart: us.earlyStart,
        baseFinish: bs.earlyFinish,
        updateFinish: us.earlyFinish,
        deltaStartDays,
        deltaFinishDays,
        baseDurationDays: ba.durationDays,
        updateDurationDays: ua.durationDays,
        deltaDurationDays,
        basePhysicalPct: ba.physicalPercentComplete,
        updatePhysicalPct: ua.physicalPercentComplete,
        deltaPhysicalPct,
        baseCritical: bs.isCritical,
        updateCritical: us.isCritical,
        criticalFlip,
        baseCostBase: bCost,
        updateCostBase: uCost,
        deltaCostBase,
        hasLogicChange,
      });
    }
  }

  const projectFinishSlipDays = cal.workingDaysDelta(
    parseISODate(baseSched.projectFinish),
    parseISODate(updSched.projectFinish),
  );
  const dataDateShiftDays = cal.workingDaysDelta(
    parseISODate(baseline.project.dataDate),
    parseISODate(update.project.dataDate),
  );

  return {
    summary: {
      baselineLabel: options.baselineLabel ?? baseline.project.name,
      updateLabel: options.updateLabel ?? update.project.name,
      baseCurrency,
      baseDataDate: baseline.project.dataDate,
      updateDataDate: update.project.dataDate,
      dataDateShiftDays,
      baseFinishDate: baseSched.projectFinish,
      updateFinishDate: updSched.projectFinish,
      projectFinishSlipDays,
      addedCount,
      deletedCount,
      modifiedCount,
      unchangedCount,
      delayedCount,
      improvedCount,
      criticalFlipsCount: becameCriticalCount + exitedCriticalCount,
      becameCriticalCount,
      exitedCriticalCount,
      logicChangesCount: dependencyDiffs.length,
      baseTotalCost,
      updateTotalCost,
      totalCostDelta: updateTotalCost - baseTotalCost,
    },
    activities: activityDiffs,
    dependencies: dependencyDiffs,
  };
}

/**
 * Compare the current ProjectBundle against its Active Baseline snapshots
 * (using exact baseline ES/EF/duration/plannedCostBase stored in `baselineActivities`).
 */
export function compareAgainstActiveBaseline(
  bundle: ProjectBundle,
  currentSchedule?: ScheduleResult | null,
): ScheduleDiffReport {
  const activeId = bundle.project.activeBaselineId;
  const activeBl = bundle.baselines.find((b) => b.id === activeId);
  if (!activeId || !activeBl) {
    throw new Error('No Active Baseline is selected for comparison.');
  }

  const updSched = currentSchedule ?? computeSchedule(bundle);
  if (!updSched.ok) {
    throw new Error(`Current schedule contains a cycle: ${updSched.error.message}`);
  }

  const snaps = new Map(
    bundle.baselineActivities
      .filter((s) => s.baselineId === activeId)
      .map((s) => [s.activityId, s]),
  );

  const cal = getDefaultCalendar(bundle);
  const baseCurrency = bundle.project.baseCurrency;

  // Build baseline-duration-adjusted copy for baseline CPM comparison (critical flag & project finish)
  const blActs = bundle.activities
    .filter((a) => snaps.has(a.id))
    .map((a) => {
      const snap = snaps.get(a.id)!;
      return {
        ...a,
        durationDays: snap.durationDays,
        durationPercentComplete: 0,
        physicalPercentComplete: 0,
      };
    });

  const blBundle: ProjectBundle = {
    ...bundle,
    project: {
      ...bundle.project,
      dataDate: activeBl.dataDate,
    },
    activities: blActs,
  };

  const blSched = computeSchedule(blBundle);
  if (!blSched.ok) {
    throw new Error(`Baseline snapshot contains a cycle: ${blSched.error.message}`);
  }

  const report = compareSchedules(blBundle, bundle, {
    baselineLabel: activeBl.name,
    updateLabel: `${bundle.project.name} (Current)`,
    baselineSchedule: blSched,
    updateSchedule: updSched,
  });

  // Override exact snapshot dates & costs where present so EVM/Baseline comparisons stay 100% aligned
  let baseTotalCost = 0;
  let updateTotalCost = 0;
  let delayedCount = 0;
  let improvedCount = 0;

  const actByCode = new Map(bundle.activities.map((a) => [a.activityCode.trim(), a]));
  const updatedActivities = report.activities.map((row) => {
    const act = actByCode.get(row.activityCode);
    const snap = act ? snaps.get(act.id) : undefined;
    if (!snap) {
      updateTotalCost += row.updateCostBase ?? 0;
      return row;
    }
    const deltaStartDays =
      row.updateStart !== null
        ? cal.workingDaysDelta(parseISODate(snap.startDate), parseISODate(row.updateStart))
        : null;
    const deltaFinishDays =
      row.updateFinish !== null
        ? cal.workingDaysDelta(parseISODate(snap.finishDate), parseISODate(row.updateFinish))
        : null;
    const deltaCostBase = (row.updateCostBase ?? 0) - snap.plannedCostBase;
    baseTotalCost += snap.plannedCostBase;
    updateTotalCost += row.updateCostBase ?? 0;
    if (deltaFinishDays !== null && deltaFinishDays > 0) delayedCount++;
    else if (deltaFinishDays !== null && deltaFinishDays < 0) improvedCount++;

    return {
      ...row,
      baseStart: snap.startDate,
      baseFinish: snap.finishDate,
      deltaStartDays,
      deltaFinishDays,
      baseDurationDays: snap.durationDays,
      deltaDurationDays:
        row.updateDurationDays !== null ? row.updateDurationDays - snap.durationDays : null,
      baseCostBase: snap.plannedCostBase,
      deltaCostBase,
    };
  });

  return {
    summary: {
      ...report.summary,
      baseCurrency,
      baseTotalCost,
      updateTotalCost,
      totalCostDelta: updateTotalCost - baseTotalCost,
      delayedCount,
      improvedCount,
    },
    activities: updatedActivities,
    dependencies: report.dependencies,
  };
}
