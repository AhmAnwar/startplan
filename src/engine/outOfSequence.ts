/**
 * Pure Out-of-Sequence (OOS) Progress Detector & 3-Mode CPM Comparison Engine.
 * Supports Primavera P6 scheduling modes:
 * - retained_logic
 * - progress_override
 * - actual_dates
 *
 * Zero React/Dexie/DOM imports. Non-destructive (clones bundle inputs in memory).
 */

import type {
  Activity,
  Dependency,
  DependencyType,
  ScheduleLogicMode,
} from '@/types/domain';
import type { ProjectBundle } from '@/types/io';
import type { ScheduleResult } from '@/types/schedule';
import { getActivityP6Type, getMilestoneEffectiveDate, isMilestoneType } from '@/utils/activityTypes';
import { CalendarEngine } from './calendar';
import { computeSchedule } from './cpm';
import { parseISODate } from './dateUtils';

export type ActivityProgressStatus = 'completed' | 'in_progress' | 'not_started';

export interface OutOfSequenceItem {
  dependencyId: string;
  predecessorId: string;
  predecessorCode: string;
  predecessorName: string;
  predecessorNameAr: string;
  successorId: string;
  successorCode: string;
  successorName: string;
  successorNameAr: string;
  type: DependencyType;
  lagDays: number;
  predecessorStatus: ActivityProgressStatus;
  successorStatus: ActivityProgressStatus;
  violationReasonEn: string;
  violationReasonAr: string;
  overlapDays: number;
  severity: 'high' | 'warning';
  /** True when both predecessor and successor are already completed (historical/read-only in OOS Resolver). */
  isHistorical: boolean;
}

export interface OosActivitySummary {
  totalActivities: number;
  activeActivities: number;
  historicalActivities: number;
  totalLinks: number;
  activeLinks: number;
  historicalLinks: number;
}

/**
 * Counts unique Out-of-Sequence successor activities (matching Primavera P6 F9 Log)
 * alongside relationship link counts, separating Active vs Historical (completed-only).
 */
export function summarizeOosCounts(items: OutOfSequenceItem[]): OosActivitySummary {
  const totalActs = new Set<string>();
  const activeActs = new Set<string>();
  const histActs = new Set<string>();
  let activeLinks = 0;
  let historicalLinks = 0;

  for (const item of items) {
    totalActs.add(item.successorId);
    if (item.isHistorical) {
      histActs.add(item.successorId);
      historicalLinks++;
    } else {
      activeActs.add(item.successorId);
      activeLinks++;
    }
  }
  // If an activity has BOTH an active and a historical OOS link, count it under active only in breakdown
  for (const id of activeActs) histActs.delete(id);

  return {
    totalActivities: totalActs.size,
    activeActivities: activeActs.size,
    historicalActivities: histActs.size,
    totalLinks: items.length,
    activeLinks,
    historicalLinks,
  };
}

export interface LogicModeSummary {
  mode: ScheduleLogicMode;
  projectFinishDate: string;
  workingDurationDays: number;
  criticalCount: number;
  negativeFloatCount: number;
  deltaFinishDays: number; // relative to retained_logic
}

export interface LogicModeShiftedActivity {
  activityId: string;
  activityCode: string;
  name: string;
  nameAr: string;
  retainedStart: string;
  retainedFinish: string;
  retainedCritical: boolean;
  overrideStart: string;
  overrideFinish: string;
  overrideCritical: boolean;
  actualDatesStart: string;
  actualDatesFinish: string;
  deltaFinishOverrideDays: number;
}

export interface LogicModeComparisonReport {
  projectCode: string;
  projectName: string;
  projectNameAr: string;
  dataDate: string;
  modes: [LogicModeSummary, LogicModeSummary, LogicModeSummary];
  oosItems: OutOfSequenceItem[];
  shiftedActivities: LogicModeShiftedActivity[];
}

function getStatus(act: Activity): ActivityProgressStatus {
  const p6Type = getActivityP6Type(act);
  if (isMilestoneType(p6Type)) {
    return getMilestoneEffectiveDate(act) || act.physicalPercentComplete >= 100
      ? 'completed'
      : 'not_started';
  }
  if (act.actualFinish || act.physicalPercentComplete >= 100) return 'completed';
  if (act.actualStart || act.physicalPercentComplete > 0) return 'in_progress';
  return 'not_started';
}

function getEffectiveStart(act: Activity): string | undefined {
  return isMilestoneType(getActivityP6Type(act))
    ? getMilestoneEffectiveDate(act)
    : act.actualStart;
}

function getEffectiveFinish(act: Activity): string | undefined {
  return isMilestoneType(getActivityP6Type(act))
    ? getMilestoneEffectiveDate(act)
    : act.actualFinish;
}

/**
 * Detects every relationship where recorded actual progress violated sequence logic
 * across FS, SS, FF, and SF relationships.
 */
export function detectOutOfSequence(
  activities: Activity[],
  dependencies: Dependency[],
  calendarEngine: CalendarEngine,
  dataDate: string,
  criticalActivityIds?: Set<string>,
): OutOfSequenceItem[] {
  const actMap = new Map(activities.map((a) => [a.id, a]));
  const ddEpoch = parseISODate(dataDate);
  const items: OutOfSequenceItem[] = [];

  for (const dep of dependencies) {
    const pred = actMap.get(dep.predecessorId);
    const succ = actMap.get(dep.successorId);
    if (!pred || !succ) continue;

    const pStatus = getStatus(pred);
    const sStatus = getStatus(succ);
    if (sStatus === 'not_started') continue;

    const lag = Math.round(dep.lagDays);
    let violated = false;
    let reasonEn = '';
    let reasonAr = '';
    let overlapDays = 0;

    const pActualStart = getEffectiveStart(pred);
    const pActualFinish = getEffectiveFinish(pred);
    const sActualStart = getEffectiveStart(succ);
    const sActualFinish = getEffectiveFinish(succ);

    if (dep.type === 'FS') {
      if (pStatus !== 'completed') {
        violated = true;
        const sActual = sActualStart ? parseISODate(sActualStart) : ddEpoch;
        overlapDays = Math.max(0, calendarEngine.workingDaysDelta(sActual, ddEpoch));
        reasonEn = `FS violation: Successor started (${sActualStart ?? 'in progress'}) while Predecessor is ${pStatus.replace('_', ' ')}`;
        reasonAr = `تعارض FS: بدأ النشاط اللاحق (${sActualStart ?? 'قيد التنفيذ'}) قبل اكتمال النشاط السابق`;
      } else if (pActualFinish && sActualStart) {
        const pFin = parseISODate(pActualFinish);
        const sStart = parseISODate(sActualStart);
        // Zero-duration milestones occupy no working day (CPM pins EF = snapForward(AF)),
        // so an FS+0d successor starting on the same date as a milestone AF is NOT out-of-sequence.
        const isMilestonePred = isMilestoneType(getActivityP6Type(pred)) || pred.durationDays === 0;
        const baseStart = isMilestonePred ? pFin : pFin + 1;
        const reqStart = lag !== 0 ? calendarEngine.addWorkingDays(baseStart, lag) : baseStart;
        const isFsOverlap = sStart < reqStart;
        if (isFsOverlap) {
          violated = true;
          overlapDays = Math.max(1, calendarEngine.workingDaysDelta(sStart, reqStart));
          const lagSuffix = lag !== 0 ? ` + ${lag}d` : '';
          reasonEn = isMilestonePred
            ? `FS overlap: Successor started ${sActualStart} before Milestone ${pActualFinish}${lagSuffix}`
            : `FS overlap: Successor started ${sActualStart} before Predecessor finish ${pActualFinish}${lagSuffix}`;
          reasonAr = isMilestonePred
            ? `تداخل FS: بدأ اللاحق ${sActualStart} قبل تاريخ المعلم ${pActualFinish}${lag !== 0 ? ` + ${lag}ي` : ''}`
            : `تداخل FS: بدأ اللاحق ${sActualStart} قبل نهاية السابق ${pActualFinish}${lag !== 0 ? ` + ${lag}ي` : ''}`;
        }
      }
    } else if (dep.type === 'SS') {
      if (pStatus === 'not_started') {
        violated = true;
        const sActual = sActualStart ? parseISODate(sActualStart) : ddEpoch;
        overlapDays = Math.max(0, calendarEngine.workingDaysDelta(sActual, ddEpoch));
        reasonEn = `SS violation: Successor started before Predecessor started`;
        reasonAr = `تعارض SS: بدأ اللاحق قبل بدء السابق`;
      } else if (pActualStart && sActualStart) {
        const pReq = calendarEngine.addWorkingDays(parseISODate(pActualStart), lag);
        const sStart = parseISODate(sActualStart);
        if (sStart < pReq) {
          violated = true;
          overlapDays = Math.max(1, calendarEngine.workingDaysDelta(sStart, pReq));
          reasonEn = `SS violation: Successor started ${sActualStart} before Predecessor actual start + ${lag}d`;
          reasonAr = `تعارض SS: بدأ اللاحق ${sActualStart} قبل بداية السابق الفعلية + ${lag}ي`;
        }
      }
    } else if (dep.type === 'FF') {
      if (sStatus === 'completed' && pStatus !== 'completed') {
        violated = true;
        const sFin = sActualFinish ? parseISODate(sActualFinish) : ddEpoch;
        overlapDays = Math.max(0, calendarEngine.workingDaysDelta(sFin, ddEpoch));
        reasonEn = `FF violation: Successor finished (${sActualFinish ?? '100%'}) while Predecessor is ${pStatus.replace('_', ' ')}`;
        reasonAr = `تعارض FF: اكتمل اللاحق (${sActualFinish ?? '100%'}) قبل اكتمال السابق`;
      } else if (pActualFinish && sActualFinish) {
        const pReq = calendarEngine.addWorkingDays(parseISODate(pActualFinish), lag);
        const sFin = parseISODate(sActualFinish);
        if (sFin < pReq) {
          violated = true;
          overlapDays = Math.max(1, calendarEngine.workingDaysDelta(sFin, pReq));
          reasonEn = `FF violation: Successor finished ${sActualFinish} before Predecessor finish + ${lag}d`;
          reasonAr = `تعارض FF: انتهى اللاحق ${sActualFinish} قبل نهاية السابق + ${lag}ي`;
        }
      }
    } else if (dep.type === 'SF') {
      if ((sStatus === 'completed' || Boolean(sActualFinish)) && pStatus === 'not_started') {
        violated = true;
        const sFin = sActualFinish ? parseISODate(sActualFinish) : ddEpoch;
        overlapDays = Math.max(0, calendarEngine.workingDaysDelta(sFin, ddEpoch));
        reasonEn = `SF violation: Successor finished before Predecessor started`;
        reasonAr = `تعارض SF: اكتمل اللاحق قبل بدء السابق`;
      } else if (pActualStart && sActualFinish) {
        const pReq = calendarEngine.addWorkingDays(parseISODate(pActualStart), lag);
        const sFin = parseISODate(sActualFinish);
        if (sFin < pReq) {
          violated = true;
          overlapDays = Math.max(1, calendarEngine.workingDaysDelta(sFin, pReq));
          reasonEn = `SF violation: Successor finished ${sActualFinish} before Predecessor start + ${lag}d`;
          reasonAr = `تعارض SF: انتهى اللاحق ${sActualFinish} قبل بداية السابق + ${lag}ي`;
        }
      }
    }

    if (violated) {
      const isCrit =
        Boolean(criticalActivityIds?.has(pred.id)) ||
        Boolean(criticalActivityIds?.has(succ.id));
      items.push({
        dependencyId: dep.id,
        predecessorId: pred.id,
        predecessorCode: pred.activityCode,
        predecessorName: pred.name,
        predecessorNameAr: pred.nameAr,
        successorId: succ.id,
        successorCode: succ.activityCode,
        successorName: succ.name,
        successorNameAr: succ.nameAr,
        type: dep.type,
        lagDays: lag,
        predecessorStatus: pStatus,
        successorStatus: sStatus,
        violationReasonEn: reasonEn,
        violationReasonAr: reasonAr,
        overlapDays,
        severity: isCrit || sStatus === 'completed' ? 'high' : 'warning',
        isHistorical: sStatus === 'completed' && pStatus === 'completed',
      });
    }
  }

  return items;
}

/**
 * Runs 3 non-destructive cloned CPM passes (Retained Logic, Progress Override, Actual Dates)
 * and reports finish-date deltas, critical/negative-float counts, and shifted activities.
 */
export function compareScheduleLogicModes(
  bundle: ProjectBundle,
): LogicModeComparisonReport {
  const defaultCal =
    bundle.calendars.find((c) => c.id === bundle.project.defaultCalendarId) ??
    bundle.calendars[0];
  if (!defaultCal) {
    throw new Error('At least one WorkCalendar is required to compare schedule logic modes.');
  }
  const calEngine = new CalendarEngine(defaultCal);

  const runMode = (mode: ScheduleLogicMode): ScheduleResult => {
    const res = computeSchedule({
      project: bundle.project,
      calendars: bundle.calendars,
      wbsNodes: bundle.wbsNodes,
      activities: bundle.activities,
      dependencies: bundle.dependencies,
      resources: bundle.resources,
      assignments: bundle.assignments,
      exchangeRates: bundle.exchangeRates,
      mode,
    });
    if (!res.ok) {
      throw new Error(`CPM failed under ${mode}: ${res.error.message}`);
    }
    return res;
  };

  const ret = runMode('retained_logic');
  const ovr = runMode('progress_override');
  const act = runMode('actual_dates');

  const toSummary = (mode: ScheduleLogicMode, s: ScheduleResult): LogicModeSummary => {
    const negFloat = Object.values(s.activities).filter((a) => a.totalFloat < 0).length;
    return {
      mode,
      projectFinishDate: s.projectFinish,
      workingDurationDays: s.projectDurationDays,
      criticalCount: s.criticalActivityIds.length,
      negativeFloatCount: negFloat,
      deltaFinishDays: calEngine.workingDaysDelta(ret.projectFinishEpoch, s.projectFinishEpoch),
    };
  };

  const oosItems = detectOutOfSequence(
    bundle.activities,
    bundle.dependencies,
    calEngine,
    bundle.project.dataDate,
    new Set(ret.criticalActivityIds),
  );

  const shiftedActivities: LogicModeShiftedActivity[] = [];
  for (const a of bundle.activities) {
    const sr = ret.activities[a.id];
    const so = ovr.activities[a.id];
    const sa = act.activities[a.id];
    if (!sr || !so || !sa) continue;

    const changed =
      sr.earlyStart !== so.earlyStart ||
      sr.earlyFinish !== so.earlyFinish ||
      sr.isCritical !== so.isCritical ||
      sr.earlyStart !== sa.earlyStart ||
      sr.earlyFinish !== sa.earlyFinish;
    if (!changed) continue;

    shiftedActivities.push({
      activityId: a.id,
      activityCode: a.activityCode,
      name: a.name,
      nameAr: a.nameAr,
      retainedStart: sr.earlyStart,
      retainedFinish: sr.earlyFinish,
      retainedCritical: sr.isCritical,
      overrideStart: so.earlyStart,
      overrideFinish: so.earlyFinish,
      overrideCritical: so.isCritical,
      actualDatesStart: sa.earlyStart,
      actualDatesFinish: sa.earlyFinish,
      deltaFinishOverrideDays: calEngine.workingDaysDelta(sr.efEpoch, so.efEpoch),
    });
  }

  return {
    projectCode: bundle.project.code,
    projectName: bundle.project.name,
    projectNameAr: bundle.project.nameAr,
    dataDate: bundle.project.dataDate,
    modes: [
      toSummary('retained_logic', ret),
      toSummary('progress_override', ovr),
      toSummary('actual_dates', act),
    ],
    oosItems,
    shiftedActivities,
  };
}
