/**
 * Pure Oracle Primavera P6 Professional 23 Schedule Log (F9) Diagnostic Engine.
 *
 * Clearly distinguishes P6 F9 ALL-activity diagnostics from DCMA 14-Point
 * (incomplete-only) rules so planners never confuse the two.
 *
 * Zero React / Dexie / DOM imports.
 */

import type { Activity, Dependency } from '@/types/domain';
import type { ProjectBundle } from '@/types/io';
import type { ScheduleResult } from '@/types/schedule';
import { getActivityP6Type, getMilestoneEffectiveDate, isMilestoneType } from '@/utils/activityTypes';
import { getActivityConstraintPair } from '@/utils/constraints';
import { CalendarEngine } from './calendar';
import { extractDateOnly, parseISODate } from './dateUtils';
import {
  detectOutOfSequence,
  summarizeOosCounts,
  type OosActivitySummary,
  type OutOfSequenceItem,
} from './outOfSequence';

export interface P6LogOffender {
  activityId: string;
  activityCode: string;
  name: string;
  nameAr: string;
  status: 'not_started' | 'in_progress' | 'completed';
  reasonEn: string;
  reasonAr: string;
}

export interface P6ScheduleLogReport {
  dataDate: string;
  statistics: {
    projects: number;
    totalActivities: number;
    notStarted: number;
    inProgress: number;
    completed: number;
    totalRelationships: number;
    constrainedActivities: number;
  };
  statusCounts: {
    total: number;
    notStarted: number;
    inProgress: number;
    completed: number;
  };
  withoutPredecessors: {
    all: P6LogOffender[];
    incomplete: P6LogOffender[];
  };
  withoutSuccessors: {
    all: P6LogOffender[];
    incomplete: P6LogOffender[];
  };
  outOfSequence: OosActivitySummary & {
    items: OutOfSequenceItem[];
    activities: P6LogOffender[];
  };
  invalidMilestoneLinks: P6LogOffender[];
  actualDatesAfterDataDate: P6LogOffender[];
  unsatisfiedConstraints: P6LogOffender[];
  unsatisfiedRelationships: P6LogOffender[];
  criticalActivities: P6LogOffender[];
}

function getActStatus(act: Activity): 'not_started' | 'in_progress' | 'completed' {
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

export function buildP6ScheduleLog(
  bundle: ProjectBundle,
  schedule: ScheduleResult,
): P6ScheduleLogReport {
  const { project, calendars, activities, dependencies } = bundle;
  const cal = calendars.find((c) => c.id === project.defaultCalendarId) ?? calendars[0];
  const calEngine = cal ? new CalendarEngine(cal) : null;
  const dataDateIso = extractDateOnly(project.dataDate) || project.dataDate;
  const ddEpoch = parseISODate(dataDateIso);

  const actById = new Map(activities.map((a) => [a.id, a]));
  const validDeps = dependencies.filter(
    (d) => actById.has(d.predecessorId) && actById.has(d.successorId),
  );
  const incoming = new Map<string, Dependency[]>();
  const outgoing = new Map<string, Dependency[]>();
  for (const d of validDeps) {
    const pList = incoming.get(d.successorId) ?? [];
    pList.push(d);
    incoming.set(d.successorId, pList);
    const sList = outgoing.get(d.predecessorId) ?? [];
    sList.push(d);
    outgoing.set(d.predecessorId, sList);
  }

  let notStarted = 0;
  let inProgress = 0;
  let completed = 0;

  const noPredAll: P6LogOffender[] = [];
  const noPredInc: P6LogOffender[] = [];
  const noSuccAll: P6LogOffender[] = [];
  const noSuccInc: P6LogOffender[] = [];
  const invalidMilestoneLinks: P6LogOffender[] = [];
  const actualDatesAfterDataDate: P6LogOffender[] = [];
  const unsatisfiedConstraints: P6LogOffender[] = [];
  const unsatisfiedRelationships: P6LogOffender[] = [];
  const criticalActivities: P6LogOffender[] = [];
  let constrainedActivities = 0;

  for (const act of activities) {
    const p6Type = getActivityP6Type(act);
    const st = getActStatus(act);
    if (st === 'completed') completed++;
    else if (st === 'in_progress') inProgress++;
    else notStarted++;

    if (p6Type === 'TT_WBS') continue;

    const preds = incoming.get(act.id) ?? [];
    const succs = outgoing.get(act.id) ?? [];
    const sched = schedule.ok ? schedule.activities[act.id] : undefined;

    // 1. Open ends (All P6 F9 vs Incomplete)
    if (preds.length === 0) {
      const off: P6LogOffender = {
        activityId: act.id,
        activityCode: act.activityCode,
        name: act.name,
        nameAr: act.nameAr,
        status: st,
        reasonEn: isMilestoneType(p6Type) ? 'Milestone without predecessor' : 'No predecessor linked',
        reasonAr: isMilestoneType(p6Type) ? 'معلم بدون نشاط سابق' : 'بدون نشاط سابق',
      };
      noPredAll.push(off);
      if (st !== 'completed') noPredInc.push(off);
    }
    if (succs.length === 0) {
      const off: P6LogOffender = {
        activityId: act.id,
        activityCode: act.activityCode,
        name: act.name,
        nameAr: act.nameAr,
        status: st,
        reasonEn: isMilestoneType(p6Type) ? 'Milestone without successor' : 'No successor linked',
        reasonAr: isMilestoneType(p6Type) ? 'معلم بدون نشاط لاحق' : 'بدون نشاط لاحق',
      };
      noSuccAll.push(off);
      if (st !== 'completed') noSuccInc.push(off);
    }

    // 2. Milestone Activities with invalid relationships (P6 F9 warning)
    if (p6Type === 'TT_Mile' || p6Type === 'TT_FinMile') {
      const reasonsEn: string[] = [];
      const reasonsAr: string[] = [];
      if (p6Type === 'TT_Mile') {
        for (const p of preds) {
          if (p.type === 'FF' || p.type === 'FS' || p.type === 'SF') {
            const predCode = actById.get(p.predecessorId)?.activityCode ?? p.predecessorId;
            reasonsEn.push(`Start Milestone has ${p.type} predecessor (${predCode})`);
            reasonsAr.push(`معلم بداية مرتبط بعلاقة ${p.type} من سابق (${predCode})`);
          }
        }
        for (const s of succs) {
          if (s.type === 'FF') {
            const succCode = actById.get(s.successorId)?.activityCode ?? s.successorId;
            reasonsEn.push(`Start Milestone has FF successor (${succCode})`);
            reasonsAr.push(`معلم بداية مرتبط بعلاقة FF إلى لاحق (${succCode})`);
          }
        }
      } else {
        for (const p of preds) {
          if (p.type === 'SS' || p.type === 'SF') {
            const predCode = actById.get(p.predecessorId)?.activityCode ?? p.predecessorId;
            reasonsEn.push(`Finish Milestone has ${p.type} predecessor (${predCode})`);
            reasonsAr.push(`معلم نهاية مرتبط بعلاقة ${p.type} من سابق (${predCode})`);
          }
        }
        for (const s of succs) {
          if (s.type === 'SS') {
            const succCode = actById.get(s.successorId)?.activityCode ?? s.successorId;
            reasonsEn.push(`Finish Milestone has SS successor (${succCode})`);
            reasonsAr.push(`معلم نهاية مرتبط بعلاقة SS إلى لاحق (${succCode})`);
          }
        }
      }
      if (reasonsEn.length > 0) {
        invalidMilestoneLinks.push({
          activityId: act.id,
          activityCode: act.activityCode,
          name: act.name,
          nameAr: act.nameAr,
          status: st,
          reasonEn: reasonsEn.join('; '),
          reasonAr: reasonsAr.join('؛ '),
        });
      }
    }

    // 3. Actual Dates > Data Date
    const asIso = extractDateOnly(act.actualStart);
    const afIso = extractDateOnly(act.actualFinish);
    const futureReasonsEn: string[] = [];
    const futureReasonsAr: string[] = [];
    if (asIso && parseISODate(asIso) > ddEpoch) {
      futureReasonsEn.push(`Actual Start ${asIso} > Data Date ${dataDateIso}`);
      futureReasonsAr.push(`البداية الفعلية ${asIso} بعد تاريخ البيانات ${dataDateIso}`);
    }
    if (afIso && parseISODate(afIso) > ddEpoch) {
      futureReasonsEn.push(`Actual Finish ${afIso} > Data Date ${dataDateIso}`);
      futureReasonsAr.push(`النهاية الفعلية ${afIso} بعد تاريخ البيانات ${dataDateIso}`);
    }
    if (futureReasonsEn.length > 0) {
      actualDatesAfterDataDate.push({
        activityId: act.id,
        activityCode: act.activityCode,
        name: act.name,
        nameAr: act.nameAr,
        status: st,
        reasonEn: futureReasonsEn.join('; '),
        reasonAr: futureReasonsAr.join('؛ '),
      });
    }

    // Count constrained activities
    const cPair = getActivityConstraintPair(act);
    if (cPair.primaryType !== 'NONE' || cPair.secondaryType !== 'NONE') {
      constrainedActivities++;
    }

    // 4. Unsatisfied constraints (incomplete activities whose schedule dates violate Primary/Secondary constraint or negative float from hard/finish-before constraint)
    if (st !== 'completed' && sched) {
      const pair = getActivityConstraintPair(act);
      const checks = [
        { type: pair.primaryType, date: extractDateOnly(pair.primaryDate) },
        { type: pair.secondaryType, date: extractDateOnly(pair.secondaryDate) },
      ].filter((c): c is { type: typeof pair.primaryType; date: string } => Boolean(c.date));
      const esE = parseISODate(sched.earlyStart);
      const efE = parseISODate(sched.earlyFinish);
      const cReasonsEn: string[] = [];
      const cReasonsAr: string[] = [];
      for (const c of checks) {
        const cE = parseISODate(c.date);
        if ((c.type === 'CS_MSOB' || c.type === 'CS_MS') && esE > cE) {
          cReasonsEn.push(`${c.type} (${c.date}): ES ${sched.earlyStart} is late`);
          cReasonsAr.push(`${c.type} (${c.date}): البداية ${sched.earlyStart} متأخرة`);
        } else if ((c.type === 'CS_MSOA' || c.type === 'CS_MSO') && esE < cE) {
          cReasonsEn.push(`${c.type} (${c.date}): ES ${sched.earlyStart} is early`);
          cReasonsAr.push(`${c.type} (${c.date}): البداية ${sched.earlyStart} مبكرة`);
        } else if ((c.type === 'CS_MEOB' || c.type === 'CS_MF') && efE > cE) {
          cReasonsEn.push(`${c.type} (${c.date}): EF ${sched.earlyFinish} is late`);
          cReasonsAr.push(`${c.type} (${c.date}): النهاية ${sched.earlyFinish} متأخرة`);
        } else if ((c.type === 'CS_MEOA' || c.type === 'CS_MEO') && efE < cE) {
          cReasonsEn.push(`${c.type} (${c.date}): EF ${sched.earlyFinish} is early`);
          cReasonsAr.push(`${c.type} (${c.date}): النهاية ${sched.earlyFinish} مبكرة`);
        } else if (
          (c.type === 'CS_MEOB' || c.type === 'CS_MSOB' || c.type === 'CS_MS' || c.type === 'CS_MF') &&
          sched.totalFloat < 0
        ) {
          cReasonsEn.push(`${c.type} (${c.date}) driving negative float (TF=${sched.totalFloat}d)`);
          cReasonsAr.push(`${c.type} (${c.date}) يسبب سماحاً سالباً (TF=${sched.totalFloat}ي)`);
        }
      }
      if (cReasonsEn.length > 0) {
        unsatisfiedConstraints.push({
          activityId: act.id,
          activityCode: act.activityCode,
          name: act.name,
          nameAr: act.nameAr,
          status: st,
          reasonEn: cReasonsEn.join('; '),
          reasonAr: cReasonsAr.join('؛ '),
        });
      }
    }

    // 4b. Unsatisfied relationships (incomplete activity whose scheduled dates violate a predecessor link slack < 0)
    if (st !== 'completed' && schedule.ok) {
      const unsatEn: string[] = [];
      const unsatAr: string[] = [];
      for (const p of preds) {
        const depRes = schedule.dependencies[p.id];
        if (depRes && depRes.slackDays < 0) {
          const predCode = actById.get(p.predecessorId)?.activityCode ?? p.predecessorId;
          unsatEn.push(`${predCode} -> ${act.activityCode} (${p.type}, slack=${depRes.slackDays}d)`);
          unsatAr.push(`${predCode} -> ${act.activityCode} (${p.type}، فرق=${depRes.slackDays}ي)`);
        }
      }
      if (unsatEn.length > 0) {
        unsatisfiedRelationships.push({
          activityId: act.id,
          activityCode: act.activityCode,
          name: act.name,
          nameAr: act.nameAr,
          status: st,
          reasonEn: unsatEn.join('; '),
          reasonAr: unsatAr.join('؛ '),
        });
      }
    }

    // 5. Critical Activities (isCritical honoring TF <= threshold or Longest Path)
    if (st !== 'completed' && sched && sched.isCritical) {
      criticalActivities.push({
        activityId: act.id,
        activityCode: act.activityCode,
        name: act.name,
        nameAr: act.nameAr,
        status: st,
        reasonEn: `TF = ${sched.totalFloat}d`,
        reasonAr: `السماح الكلي = ${sched.totalFloat}ي`,
      });
    }
  }

  // 6. Out-of-Sequence (Active + Historical, matching P6 F9 unique activity count)
  const oosItems = calEngine
    ? detectOutOfSequence(
        activities,
        validDeps,
        calEngine,
        dataDateIso,
        schedule.ok ? new Set(schedule.criticalActivityIds) : undefined,
      )
    : [];
  const oosSummary = summarizeOosCounts(oosItems);
  const oosActMap = new Map<string, P6LogOffender>();
  for (const item of oosItems) {
    const existing = oosActMap.get(item.successorId);
    if (!existing) {
      oosActMap.set(item.successorId, {
        activityId: item.successorId,
        activityCode: item.successorCode,
        name: item.successorName,
        nameAr: item.successorNameAr,
        status: item.successorStatus,
        reasonEn: `${item.isHistorical ? '[Historical] ' : ''}${item.predecessorCode} (${item.type}): ${item.violationReasonEn}`,
        reasonAr: `${item.isHistorical ? '[تاريخي] ' : ''}${item.predecessorCode} (${item.type}): ${item.violationReasonAr}`,
      });
    }
  }

  return {
    dataDate: dataDateIso,
    statistics: {
      projects: 1,
      totalActivities: activities.length,
      notStarted,
      inProgress,
      completed,
      totalRelationships: validDeps.length,
      constrainedActivities,
    },
    statusCounts: {
      total: activities.length,
      notStarted,
      inProgress,
      completed,
    },
    withoutPredecessors: { all: noPredAll, incomplete: noPredInc },
    withoutSuccessors: { all: noSuccAll, incomplete: noSuccInc },
    outOfSequence: {
      ...oosSummary,
      items: oosItems,
      activities: Array.from(oosActMap.values()),
    },
    invalidMilestoneLinks,
    actualDatesAfterDataDate,
    unsatisfiedConstraints,
    unsatisfiedRelationships,
    criticalActivities,
  };
}

/**
 * Single authoritative actionable issue count shared identically by the Sidebar badge,
 * Schedule Health tab header, and F9 Schedule Log summary.
 */
export function countP6HealthIssues(log: P6ScheduleLogReport): number {
  return (
    log.outOfSequence.activeActivities +
    log.invalidMilestoneLinks.length +
    log.actualDatesAfterDataDate.length +
    log.unsatisfiedConstraints.length +
    log.unsatisfiedRelationships.length
  );
}
