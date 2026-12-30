/**
 * Pure TypeScript Time Impact Analysis (TIA) & Delay Claims Engine.
 *
 * Non-destructively injects Delay Event fragnets into a cloned network,
 * verifies acyclicity, computes Before vs After EOT (working & calendar days),
 * runs chronological sequential window attribution, and summarizes responsibility.
 *
 * Zero React/Dexie/DOM imports.
 */

import type {
  Activity,
  DelayEvent,
  DelayEventCategory,
  Dependency,
} from '@/types/domain';
import type {
  ImpactedActivityRow,
  SequentialTiaStep,
  TiaCategoryBreakdown,
  TiaReport,
} from '@/types/analysis';
import type { ProjectBundle } from '@/types/io';
import { CalendarEngine } from './calendar';
import { computeSchedule } from './cpm';

const ALL_CATEGORIES: DelayEventCategory[] = [
  'excusable_compensable',
  'excusable_non_compensable',
  'non_excusable',
  'concurrent',
];

function injectFragnets(
  baseBundle: ProjectBundle,
  events: DelayEvent[],
): { activities: Activity[]; dependencies: Dependency[] } {
  const realActIds = new Set(baseBundle.activities.map((a) => a.id));
  const fallbackWbsId = baseBundle.wbsNodes[0]?.id ?? 'wbs-1';
  const clonedActs: Activity[] = baseBundle.activities.map((a) => ({ ...a }));
  const clonedDeps: Dependency[] = baseBundle.dependencies.map((d) => ({ ...d }));

  for (const ev of events) {
    const fragId = `tia-frag-${ev.id}`;
    const shortCode = `TIA-${ev.id.slice(-4).toUpperCase()}`;
    const dur = Math.max(0, Math.round(ev.durationDays));

    clonedActs.push({
      id: fragId,
      projectId: baseBundle.project.id,
      wbsId: fallbackWbsId,
      activityCode: shortCode,
      name: ev.title,
      nameAr: ev.titleAr || ev.title,
      nodeType: dur === 0 ? 'milestone' : 'task',
      milestoneType: dur === 0 ? 'finish' : undefined,
      durationDays: dur,
      calendarId: ev.calendarId,
      durationPercentComplete: 0,
      physicalPercentComplete: 0,
      fixedCost: 0,
      fixedCostCurrency: baseBundle.project.baseCurrency,
      actualFixedCost: 0,
      constraintType: 'CS_MSOA',
      constraintDate: ev.startDate,
      sortOrder: 9999,
    });

    for (const link of ev.links) {
      if (!realActIds.has(link.activityId)) continue;
      if (link.direction === 'predecessor') {
        clonedDeps.push({
          id: `tia-dep-${ev.id}-${link.id}`,
          projectId: baseBundle.project.id,
          predecessorId: link.activityId,
          successorId: fragId,
          type: link.type,
          lagDays: link.lagDays,
        });
      } else {
        clonedDeps.push({
          id: `tia-dep-${ev.id}-${link.id}`,
          projectId: baseBundle.project.id,
          predecessorId: fragId,
          successorId: link.activityId,
          type: link.type,
          lagDays: link.lagDays,
        });
      }
    }
  }

  return { activities: clonedActs, dependencies: clonedDeps };
}

/**
 * Run non-destructive Time Impact Analysis across the selected Delay Events.
 */
export function runTimeImpactAnalysis(
  bundle: ProjectBundle,
  selectedEvents: DelayEvent[],
): TiaReport {
  const calData =
    bundle.calendars.find((c) => c.id === bundle.project.defaultCalendarId) ??
    bundle.calendars[0];
  if (!calData) {
    return { ok: false, message: 'At least one WorkCalendar is required.', cycleActivityCodes: [] };
  }
  const projCal = new CalendarEngine(calData);

  const beforeSchedule = computeSchedule(bundle);
  if (!beforeSchedule.ok) {
    return {
      ok: false,
      message: beforeSchedule.error.message,
      cycleActivityCodes: beforeSchedule.error.cycleActivityCodes,
    };
  }

  // Chronological sort for deterministic sequential window analysis
  const ordered = [...selectedEvents].sort((a, b) => {
    const cmp = a.startDate.localeCompare(b.startDate);
    return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
  });

  if (ordered.length === 0) {
    return {
      ok: true,
      beforeFinish: beforeSchedule.projectFinish,
      afterFinish: beforeSchedule.projectFinish,
      beforeDurationDays: beforeSchedule.projectDurationDays,
      afterDurationDays: beforeSchedule.projectDurationDays,
      netEotWorkingDays: 0,
      netEotCalendarDays: 0,
      beforeSchedule,
      afterSchedule: beforeSchedule,
      impactedActivities: [],
      sequentialSteps: [],
      categoryBreakdown: ALL_CATEGORIES.map((category) => ({
        category,
        workingDays: 0,
        eventCount: 0,
      })),
    };
  }

  // Sequential Window Injection (cumulative)
  const cumulativeEvents: DelayEvent[] = [];
  const sequentialSteps: SequentialTiaStep[] = [];
  const catDays = new Map<DelayEventCategory, number>();
  const catCount = new Map<DelayEventCategory, number>();
  for (const c of ALL_CATEGORIES) {
    catDays.set(c, 0);
    catCount.set(c, 0);
  }

  let prevFinishEpoch = beforeSchedule.projectFinishEpoch;
  let prevFinishDate = beforeSchedule.projectFinish;
  let lastSchedule = beforeSchedule;

  for (const ev of ordered) {
    cumulativeEvents.push(ev);
    const injected = injectFragnets(bundle, cumulativeEvents);
    const stepSched = computeSchedule({
      ...bundle,
      activities: injected.activities,
      dependencies: injected.dependencies,
    });
    if (!stepSched.ok) {
      return {
        ok: false,
        message: `Delay event "${ev.title}" introduces a cycle: ${stepSched.error.message}`,
        cycleActivityCodes: stepSched.error.cycleActivityCodes,
      };
    }

    const incWorking = projCal.workingDaysDelta(prevFinishEpoch, stepSched.projectFinishEpoch);
    const incCalendar = stepSched.projectFinishEpoch - prevFinishEpoch;
    const cumWorking = projCal.workingDaysDelta(
      beforeSchedule.projectFinishEpoch,
      stepSched.projectFinishEpoch,
    );

    sequentialSteps.push({
      eventId: ev.id,
      title: ev.title,
      titleAr: ev.titleAr || ev.title,
      category: ev.category,
      startDate: ev.startDate,
      durationDays: ev.durationDays,
      finishBefore: prevFinishDate,
      finishAfter: stepSched.projectFinish,
      incrementalEotWorkingDays: incWorking,
      incrementalEotCalendarDays: incCalendar,
      cumulativeEotWorkingDays: cumWorking,
    });

    catDays.set(ev.category, (catDays.get(ev.category) ?? 0) + Math.max(0, incWorking));
    catCount.set(ev.category, (catCount.get(ev.category) ?? 0) + 1);

    prevFinishEpoch = stepSched.projectFinishEpoch;
    prevFinishDate = stepSched.projectFinish;
    lastSchedule = stepSched;
  }

  // Impacted real activities (excluding synthetic TIA fragnet nodes)
  const impactedActivities: ImpactedActivityRow[] = [];
  for (const act of bundle.activities) {
    const b = beforeSchedule.activities[act.id];
    const a = lastSchedule.activities[act.id];
    if (!b || !a) continue;
    const deltaStartDays = projCal.workingDaysDelta(b.esEpoch, a.esEpoch);
    const deltaFinishDays = projCal.workingDaysDelta(b.efEpoch, a.efEpoch);
    const becameCritical = !b.isCritical && a.isCritical;
    if (deltaStartDays !== 0 || deltaFinishDays !== 0 || becameCritical) {
      impactedActivities.push({
        activityId: act.id,
        activityCode: act.activityCode,
        name: act.name,
        nameAr: act.nameAr,
        oldStart: b.earlyStart,
        oldFinish: b.earlyFinish,
        newStart: a.earlyStart,
        newFinish: a.earlyFinish,
        deltaStartDays,
        deltaFinishDays,
        becameCritical,
        isCriticalAfter: a.isCritical,
      });
    }
  }

  const categoryBreakdown: TiaCategoryBreakdown[] = ALL_CATEGORIES.map((category) => ({
    category,
    workingDays: catDays.get(category) ?? 0,
    eventCount: catCount.get(category) ?? 0,
  }));

  return {
    ok: true,
    beforeFinish: beforeSchedule.projectFinish,
    afterFinish: lastSchedule.projectFinish,
    beforeDurationDays: beforeSchedule.projectDurationDays,
    afterDurationDays: lastSchedule.projectDurationDays,
    netEotWorkingDays: projCal.workingDaysDelta(
      beforeSchedule.projectFinishEpoch,
      lastSchedule.projectFinishEpoch,
    ),
    netEotCalendarDays: lastSchedule.projectFinishEpoch - beforeSchedule.projectFinishEpoch,
    beforeSchedule,
    afterSchedule: lastSchedule,
    impactedActivities,
    sequentialSteps,
    categoryBreakdown,
  };
}
