/**
 * Pure TypeScript Resource Leveling & Daily Over-Allocation Engine.
 *
 * Supports ALL three resource types: Labor, Equipment, and Material.
 * Zero React/Dexie/DOM imports.
 */

import type {
  Activity,
  Resource,
  ResourceAssignment,
  ResourceType,
} from '@/types/domain';
import type {
  DailyResourcePoint,
  LevelingOptions,
  LevelingPreview,
  OverAllocation,
  ShiftedActivity,
} from '@/types/analysis';
import type { ProjectBundle } from '@/types/io';
import type { ScheduleResult } from '@/types/schedule';
import { CalendarEngine, buildCalendarMap } from './calendar';
import { computeSchedule } from './cpm';
import { formatISODate } from './dateUtils';
import { distributeUnitsByCurve } from './resourceCurves';

/** Sensible default daily capacity ceiling for Labor, Equipment, and Material. */
export function defaultMaxUnitsPerDay(resource: Pick<Resource, 'type' | 'rateUnit' | 'unitLabel'>): number {
  if (resource.type === 'equipment') return 1;
  if (resource.type === 'labor') {
    return resource.rateUnit === 'hour' ? 32 : 16;
  }
  if (resource.type === 'material') {
    const unit = resource.unitLabel.toLowerCase();
    if (unit.includes('ton') || unit === 't') return 20;
    if (unit.includes('m³') || unit.includes('m3')) return 250;
    if (unit.includes('m²') || unit.includes('m2')) return 200;
    return 200;
  }
  return Number.POSITIVE_INFINITY;
}

export function getResourceCapacity(resource: Resource): number {
  if (resource.type === 'fixed') return Number.POSITIVE_INFINITY;
  if (resource.maxUnitsPerDay !== undefined && resource.maxUnitsPerDay > 0) {
    return resource.maxUnitsPerDay;
  }
  return defaultMaxUnitsPerDay(resource);
}

interface DailyCell {
  demand: number;
  activityIds: Set<string>;
}

function buildDailyUsage(
  bundle: ProjectBundle,
  schedule: ScheduleResult,
  includeTypes: Set<ResourceType>,
): {
  daily: Record<string, DailyResourcePoint[]>;
  overAllocations: OverAllocation[];
  demandMap: Map<string, Map<number, DailyCell>>;
} {
  const calMap = buildCalendarMap(bundle.calendars);
  const projCal = calMap.get(bundle.project.defaultCalendarId) ?? calMap.values().next().value;
  if (!projCal) throw new Error('At least one WorkCalendar is required.');

  const getActCal = (act: Activity): CalendarEngine =>
    (act.calendarId ? calMap.get(act.calendarId) : undefined) ?? projCal;

  // Per-resource calendar override takes precedence over activity/project calendar
  const getResCal = (res: Resource, act: Activity): CalendarEngine =>
    (res.calendarId ? calMap.get(res.calendarId) : undefined) ?? getActCal(act);

  const resMap = new Map(bundle.resources.map((r) => [r.id, r]));
  const actMap = new Map(bundle.activities.map((a) => [a.id, a]));
  const demandMap = new Map<string, Map<number, DailyCell>>();

  for (const r of bundle.resources) {
    if (includeTypes.has(r.type)) {
      demandMap.set(r.id, new Map());
    }
  }

  for (const asg of bundle.assignments) {
    const res = resMap.get(asg.resourceId);
    const act = actMap.get(asg.activityId);
    const sched = schedule.activities[asg.activityId];
    if (!res || !act || !sched || !includeTypes.has(res.type)) continue;
    if (act.nodeType === 'milestone' || act.durationDays <= 0) continue;
    // Completed activities do not consume remaining daily capacity
    if (act.actualFinish) continue;

    const inProgress = Boolean(act.actualStart) && act.physicalPercentComplete > 0;
    const totalUnits = inProgress ? Math.max(0, asg.remainingUnits) : Math.max(0, asg.plannedUnits);
    if (totalUnits <= 0) continue;

    const cal = getResCal(res, act);
    const workDays = cal.workingDaysDelta(sched.esEpoch, sched.efEpoch);
    if (workDays <= 0) continue;
    const dist = distributeUnitsByCurve(totalUnits, workDays, asg.curveId ?? 'linear');

    const resDays = demandMap.get(res.id)!;
    let cur = cal.snapForward(sched.esEpoch);
    let idx = 0;
    while (cur < sched.efEpoch && idx < dist.length) {
      if (cal.isWorkingDay(cur)) {
        let cell = resDays.get(cur);
        if (!cell) {
          cell = { demand: 0, activityIds: new Set() };
          resDays.set(cur, cell);
        }
        cell.demand += dist[idx]!;
        cell.activityIds.add(act.id);
        idx++;
      }
      cur++;
    }
  }

  const daily: Record<string, DailyResourcePoint[]> = {};
  const overAllocations: OverAllocation[] = [];

  for (const res of bundle.resources) {
    if (!includeTypes.has(res.type)) continue;
    const capacity = getResourceCapacity(res);
    const cells = demandMap.get(res.id);
    if (!cells) continue;

    const points: DailyResourcePoint[] = [];
    const sortedDays = Array.from(cells.keys()).sort((a, b) => a - b);

    for (const epochDay of sortedDays) {
      const cell = cells.get(epochDay)!;
      const demand = Math.round(cell.demand * 100) / 100;
      const excess = demand > capacity + 1e-6 ? Math.round((demand - capacity) * 100) / 100 : 0;
      const date = formatISODate(epochDay);
      const activityIds = Array.from(cell.activityIds);
      points.push({ date, epochDay, demand, capacity, excess, activityIds });

      if (excess > 0) {
        overAllocations.push({
          resourceId: res.id,
          resourceCode: res.code,
          resourceName: res.name,
          resourceType: res.type,
          date,
          demand,
          capacity,
          excess,
          activityIds,
        });
      }
    }
    daily[res.id] = points;
  }

  return { daily, overAllocations, demandMap };
}

/**
 * Computes daily resource profiles and over-allocations without shifting anything.
 */
export function analyzeResourceDemand(
  bundle: ProjectBundle,
  schedule: ScheduleResult,
  includeTypes: ResourceType[] = ['labor', 'equipment', 'material'],
): { daily: Record<string, DailyResourcePoint[]>; overAllocations: OverAllocation[] } {
  const { daily, overAllocations } = buildDailyUsage(bundle, schedule, new Set(includeTypes));
  return { daily, overAllocations };
}

/**
 * Runs deterministic serial resource leveling and returns a non-destructive preview.
 * Does NOT mutate the input bundle or IndexedDB.
 */
export function levelResources(
  bundle: ProjectBundle,
  beforeSchedule: ScheduleResult,
  options: LevelingOptions,
): LevelingPreview {
  const includeSet = new Set<ResourceType>(options.includeTypes);
  const calMap = buildCalendarMap(bundle.calendars);
  const projCal = calMap.get(bundle.project.defaultCalendarId) ?? calMap.values().next().value;
  if (!projCal) throw new Error('At least one WorkCalendar is required.');

  const getActCal = (act: Activity): CalendarEngine =>
    (act.calendarId ? calMap.get(act.calendarId) : undefined) ?? projCal;

  // Per-resource calendar override takes precedence over activity/project calendar
  const getResCal = (res: Resource, act: Activity): CalendarEngine =>
    (res.calendarId ? calMap.get(res.calendarId) : undefined) ?? getActCal(act);

  const beforeUsage = buildDailyUsage(bundle, beforeSchedule, includeSet);
  const resMap = new Map(bundle.resources.map((r) => [r.id, r]));

  // Group assignments by activity for fast lookup
  const asgByAct = new Map<string, ResourceAssignment[]>();
  for (const asg of bundle.assignments) {
    const res = resMap.get(asg.resourceId);
    if (!res || !includeSet.has(res.type)) continue;
    const list = asgByAct.get(asg.activityId) ?? [];
    list.push(asg);
    asgByAct.set(asg.activityId, list);
  }

  // Deterministic serial priority queue:
  // (1) lowest Total Float, (2) highest manual priority, (3) earliest Early Start, (4) Activity ID
  const sortedTasks = [...bundle.activities]
    .filter((a) => a.nodeType === 'task' && a.durationDays > 0 && !a.actualFinish)
    .sort((a, b) => {
      const sa = beforeSchedule.activities[a.id]!;
      const sb = beforeSchedule.activities[b.id]!;
      if (sa.totalFloat !== sb.totalFloat) return sa.totalFloat - sb.totalFloat;
      const pa = a.priority ?? 0;
      const pb = b.priority ?? 0;
      if (pa !== pb) return pb - pa;
      if (sa.esEpoch !== sb.esEpoch) return sa.esEpoch - sb.esEpoch;
      return a.activityCode.localeCompare(b.activityCode);
    });

  // Track already-allocated daily demand for scheduled tasks in priority order
  const allocated = new Map<string, Map<number, number>>();
  for (const r of bundle.resources) {
    if (includeSet.has(r.type)) allocated.set(r.id, new Map());
  }

  const workingActivities = bundle.activities.map((a) => ({ ...a }));
  const workingById = new Map(workingActivities.map((a) => [a.id, a]));
  const bottlenecksByAct = new Map<string, Set<string>>();

  const getTaskDailyDemands = (
    act: Activity,
  ): Array<{ res: Resource; total: number; curveId: ResourceAssignment['curveId']; capacity: number }> => {
    const list = asgByAct.get(act.id) ?? [];
    const inProgress = Boolean(act.actualStart) && act.physicalPercentComplete > 0;
    const out: Array<{
      res: Resource;
      total: number;
      curveId: ResourceAssignment['curveId'];
      capacity: number;
    }> = [];
    for (const asg of list) {
      const res = resMap.get(asg.resourceId);
      if (!res || !includeSet.has(res.type)) continue;
      const total = inProgress ? Math.max(0, asg.remainingUnits) : Math.max(0, asg.plannedUnits);
      if (total <= 0) continue;
      out.push({ res, total, curveId: asg.curveId ?? 'linear', capacity: getResourceCapacity(res) });
    }
    return out;
  };

  const expandDemand = (
    act: Activity,
    esEpoch: number,
    efEpoch: number,
    d: { res: Resource; total: number; curveId: ResourceAssignment['curveId'] },
  ): Array<{ epochDay: number; qty: number }> => {
    const rCal = getResCal(d.res, act);
    const workDays = rCal.workingDaysDelta(esEpoch, efEpoch);
    if (workDays <= 0) return [];
    const dist = distributeUnitsByCurve(d.total, workDays, d.curveId ?? 'linear');
    const items: Array<{ epochDay: number; qty: number }> = [];
    let cur = rCal.snapForward(esEpoch);
    let idx = 0;
    while (cur < efEpoch && idx < dist.length) {
      if (rCal.isWorkingDay(cur)) {
        items.push({ epochDay: cur, qty: dist[idx]! });
        idx++;
      }
      cur++;
    }
    return items;
  };

  const reserveTask = (
    act: Activity,
    esEpoch: number,
    efEpoch: number,
    demands: Array<{ res: Resource; total: number; curveId: ResourceAssignment['curveId'] }>,
  ) => {
    for (const d of demands) {
      const map = allocated.get(d.res.id)!;
      for (const item of expandDemand(act, esEpoch, efEpoch, d)) {
        map.set(item.epochDay, (map.get(item.epochDay) ?? 0) + item.qty);
      }
    }
  };

  const MAX_SEARCH_DAYS = 500;

  // Pre-reserve immutable active (in_progress) tasks on their exact scheduled [esEpoch, efEpoch)
  // window so shiftable tasks NEVER stack onto active remaining work!
  for (const act of bundle.activities) {
    if (act.nodeType !== 'task' || act.durationDays <= 0 || act.actualFinish) continue;
    if (!act.actualStart) continue;
    const s = beforeSchedule.activities[act.id];
    if (!s) continue;
    const demands = getTaskDailyDemands(act);
    if (demands.length > 0) {
      reserveTask(act, s.esEpoch, s.efEpoch, demands);
    }
  }

  // Only unstarted tasks may be shifted by CS_MSOA start constraints in P6 leveling
  const shiftableTasks = sortedTasks.filter((a) => !a.actualStart);

  // Iterate unstarted tasks in deterministic priority order, recomputing current feasible ES from network
  for (const origTask of shiftableTasks) {
    const currentSched = computeSchedule({
      ...bundle,
      activities: workingActivities,
    });
    if (!currentSched.ok) break;

    const s = currentSched.activities[origTask.id];
    const workAct = workingById.get(origTask.id);
    if (!s || !workAct) continue;

    const cal = getActCal(workAct);
    const demands = getTaskDailyDemands(workAct);

    // If task consumes no included resources, nothing to level for it
    if (demands.length === 0) continue;

    const baseStart = cal.snapForward(s.esEpoch);
    const floatDays = Math.max(0, s.totalFloat);
    const maxShift = options.mode === 'within_float' ? floatDays : MAX_SEARCH_DAYS;

    // Detect if task itself exceeds capacity alone (unresolvable peak guard)
    const baseEnd = Math.max(cal.addWorkingDays(baseStart, workAct.durationDays), s.efEpoch);
    const singleTaskExceeds = demands.some((d) =>
      expandDemand(workAct, baseStart, baseEnd, d).some((it) => it.qty > d.capacity + 1e-6),
    );

    let chosenStart = baseStart;
    const hitBottlenecks = new Set<string>();

    if (!singleTaskExceeds) {
      for (let shift = 0; shift <= maxShift; shift++) {
        const candidateStart = cal.addWorkingDays(baseStart, shift);
        const candidateEnd = cal.addWorkingDays(candidateStart, workAct.durationDays);

        let conflict = false;
        for (const d of demands) {
          const map = allocated.get(d.res.id);
          for (const item of expandDemand(workAct, candidateStart, candidateEnd, d)) {
            const existing = map?.get(item.epochDay) ?? 0;
            if (existing + item.qty > d.capacity + 1e-6) {
              conflict = true;
              hitBottlenecks.add(d.res.id);
              break;
            }
          }
          if (conflict) break;
        }

        if (!conflict) {
          chosenStart = candidateStart;
          break;
        }
      }
    }

    const chosenEnd = cal.addWorkingDays(chosenStart, workAct.durationDays);

    if (chosenStart > baseStart) {
      workAct.constraintType = 'CS_MSOA';
      workAct.constraintDate = formatISODate(chosenStart);
      bottlenecksByAct.set(workAct.id, hitBottlenecks);
    }

    reserveTask(workAct, chosenStart, chosenEnd, demands);
  }

  // Final recompute to reflect all cascading dependency pushes
  const afterScheduleRes = computeSchedule({
    ...bundle,
    activities: workingActivities,
  });
  const afterSchedule = afterScheduleRes.ok ? afterScheduleRes : beforeSchedule;
  const afterUsage = buildDailyUsage(bundle, afterSchedule, includeSet);

  const shiftedActivities: ShiftedActivity[] = [];
  for (const act of workingActivities) {
    const b = beforeSchedule.activities[act.id];
    const a = afterSchedule.activities[act.id];
    if (!b || !a) continue;
    const cal = getActCal(act);
    const shiftDays = cal.workingDaysDelta(b.esEpoch, a.esEpoch);
    if (shiftDays !== 0) {
      const bIds = Array.from(bottlenecksByAct.get(act.id) ?? []);
      shiftedActivities.push({
        activityId: act.id,
        activityCode: act.activityCode,
        name: act.name,
        nameAr: act.nameAr,
        oldStart: b.earlyStart,
        oldFinish: b.earlyFinish,
        newStart: a.earlyStart,
        newFinish: a.earlyFinish,
        shiftDays,
        bottleneckResourceIds: bIds,
        bottleneckResourceCodes: bIds.map((id) => resMap.get(id)?.code ?? id),
      });
    }
  }

  const projectFinishSlipDays = projCal.workingDaysDelta(
    beforeSchedule.projectFinishEpoch,
    afterSchedule.projectFinishEpoch,
  );

  return {
    mode: options.mode,
    includeTypes: options.includeTypes,
    beforeSchedule,
    afterSchedule,
    beforeFinish: beforeSchedule.projectFinish,
    afterFinish: afterSchedule.projectFinish,
    projectFinishSlipDays,
    dailyBefore: beforeUsage.daily,
    dailyAfter: afterUsage.daily,
    overAllocationsBefore: beforeUsage.overAllocations,
    overAllocationsAfter: afterUsage.overAllocations,
    unresolvedConflicts: afterUsage.overAllocations,
    shiftedActivities,
    proposedActivities: workingActivities,
  };
}
