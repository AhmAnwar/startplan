/**
 * Pure Critical Path Method (CPM) Scheduling Engine.
 *
 * Features:
 * - Full support for FS, SS, FF, SF dependencies with positive Lag and negative Lead
 * - Multi-calendar scheduling (per-activity calendar overrides + lag calendar mode)
 * - Cycle detection via Kahn's algorithm + 3-color DFS exact cycle-path extraction
 * - Forward Pass (ES, EF), Backward Pass (LS, LF), Total Float (TF), Free Float (FF)
 * - Critical Path flag (TF <= criticalThreshold, default 0) & driving link detection
 * - Activity constraints (ASAP, SNET, FNLT, MSO, MFO)
 * - Bottom-up WBS Summary Rollups (dates, duration, % complete, multi-currency costs, critical flag)
 *
 * Zero React/Dexie/DOM imports.
 */

import type {
  Activity,
  Dependency,
  ExchangeRate,
  LagCalendarMode,
  Project,
  Resource,
  ResourceAssignment,
  ScheduleLogicMode,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type {
  CycleError,
  ScheduleComputation,
  ScheduledActivity,
  ScheduledDependency,
  WBSRollup,
} from '@/types/schedule';
import { CalendarEngine, buildCalendarMap } from './calendar';
import { computeActivityCostSummary, createRateMap } from './currency';
import { formatISODate, parseISODate } from './dateUtils';
import {
  getActivityConstraintPair,
  isMandatoryConstraint,
} from '@/utils/constraints';
import {
  getActivityP6Type,
  getMilestoneEffectiveDate,
  isMilestoneType,
  isSummaryOrEffortActivity,
} from '@/utils/activityTypes';

export interface ComputeScheduleInput {
  project: Project;
  calendars: WorkCalendar[];
  wbsNodes: WBSNode[];
  activities: Activity[];
  dependencies: Dependency[];
  resources: Resource[];
  assignments: ResourceAssignment[];
  exchangeRates: ExchangeRate[];
  criticalFloatThreshold?: number;
  /** P6 progress logic mode (defaults to project.scheduleLogicMode ?? 'retained_logic') */
  mode?: ScheduleLogicMode;
}

/**
 * Validate whether adding/updating dependencies creates any cycle.
 * Returns null if acyclic, or a CycleError containing the exact loop path.
 */
export function detectCycle(
  activities: Pick<Activity, 'id' | 'activityCode'>[],
  dependencies: Pick<Dependency, 'predecessorId' | 'successorId'>[],
): CycleError | null {
  const activitySet = new Set(activities.map((a) => a.id));
  const codeMap = new Map(activities.map((a) => [a.id, a.activityCode]));
  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const a of activities) {
    adj.set(a.id, []);
    inDegree.set(a.id, 0);
  }

  for (const d of dependencies) {
    if (!activitySet.has(d.predecessorId) || !activitySet.has(d.successorId)) continue;
    if (d.predecessorId === d.successorId) {
      const code = codeMap.get(d.predecessorId) ?? d.predecessorId;
      return {
        message: `Circular dependency detected: ${code} → ${code}`,
        cycleActivityIds: [d.predecessorId, d.successorId],
        cycleActivityCodes: [code, code],
      };
    }
    adj.get(d.predecessorId)!.push(d.successorId);
    inDegree.set(d.successorId, (inDegree.get(d.successorId) ?? 0) + 1);
  }

  // Kahn's topological sort
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visitedCount = 0;
  while (queue.length > 0) {
    const u = queue.shift()!;
    visitedCount++;
    for (const v of adj.get(u) ?? []) {
      const nextDeg = (inDegree.get(v) ?? 0) - 1;
      inDegree.set(v, nextDeg);
      if (nextDeg === 0) queue.push(v);
    }
  }

  if (visitedCount === activities.length) return null;

  // Extract exact cycle chain using 3-color DFS (0=unvisited, 1=visiting, 2=done)
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];

  const dfs = (u: string): string[] | null => {
    color.set(u, 1);
    stack.push(u);
    for (const v of adj.get(u) ?? []) {
      const state = color.get(v) ?? 0;
      if (state === 1) {
        const startIdx = stack.indexOf(v);
        return [...stack.slice(startIdx), v];
      }
      if (state === 0) {
        const found = dfs(v);
        if (found) return found;
      }
    }
    stack.pop();
    color.set(u, 2);
    return null;
  };

  for (const a of activities) {
    if ((color.get(a.id) ?? 0) === 0) {
      const cycleIds = dfs(a.id);
      if (cycleIds) {
        const cycleCodes = cycleIds.map((id) => codeMap.get(id) ?? id);
        return {
          message: `Circular dependency detected: ${cycleCodes.join(' → ')}`,
          cycleActivityIds: cycleIds,
          cycleActivityCodes: cycleCodes,
        };
      }
    }
  }

  return {
    message: 'Circular dependency detected in schedule network.',
    cycleActivityIds: [],
    cycleActivityCodes: [],
  };
}

/** Pre-save validator for adding a single new dependency. */
export function validateNewDependency(
  activities: Pick<Activity, 'id' | 'activityCode'>[],
  existingDependencies: Pick<Dependency, 'predecessorId' | 'successorId'>[],
  candidate: Pick<Dependency, 'predecessorId' | 'successorId'>,
): CycleError | null {
  return detectCycle(activities, [...existingDependencies, candidate]);
}

function toIntLag(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

const CAL_24H_ENGINE = new CalendarEngine({
  id: '__24h_lag__',
  projectId: '__sys__',
  name: '24 Hour Calendar',
  nameAr: 'تقويم 24 ساعة',
  workingDays: [true, true, true, true, true, true, true],
  hoursPerDay: 24,
  holidays: [],
  isDefault: false,
});

function resolveLagCalendar(
  mode: LagCalendarMode,
  predCal: CalendarEngine,
  succCal: CalendarEngine,
  projCal: CalendarEngine,
): CalendarEngine {
  if (mode === 'predecessor') return predCal;
  if (mode === 'successor') return succCal;
  if (mode === '24h') return CAL_24H_ENGINE;
  return projCal;
}

/**
 * Computes full CPM schedule and bottom-up WBS rollups.
 */
export function computeSchedule(input: ComputeScheduleInput): ScheduleComputation {
  const {
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    resources,
    assignments,
    exchangeRates,
    criticalFloatThreshold,
  } = input;

  const schedOpts = {
    useExpectedFinish: project.scheduleOptions?.useExpectedFinish ?? true,
    openEndCritical: project.scheduleOptions?.openEndCritical ?? false,
    ssLagFrom: project.scheduleOptions?.ssLagFrom ?? 'early_start',
    criticalDefinition: project.scheduleOptions?.criticalDefinition ?? 'total_float',
    criticalFloatThreshold:
      criticalFloatThreshold ?? project.scheduleOptions?.criticalFloatThreshold ?? 0,
    totalFloatType: project.scheduleOptions?.totalFloatType ?? 'finish_float',
  };
  const effectiveFloatThreshold = schedOpts.criticalFloatThreshold;

  const calMap = buildCalendarMap(calendars);
  const projectCal = calMap.get(project.defaultCalendarId) ?? calMap.values().next().value;
  if (!projectCal) {
    throw new Error('At least one valid WorkCalendar is required to compute a schedule.');
  }

  const projStartRaw = parseISODate(project.startDate);
  const projStartEpoch = projectCal.snapForward(projStartRaw);

  // Empty schedule fast path
  if (activities.length === 0) {
    const emptyRollups: Record<string, WBSRollup> = {};
    const startISO = formatISODate(projStartEpoch);
    for (const w of wbsNodes) {
      emptyRollups[w.id] = {
        wbsId: w.id,
        esEpoch: projStartEpoch,
        efEpoch: projStartEpoch,
        lsEpoch: projStartEpoch,
        lfEpoch: projStartEpoch,
        earlyStart: startISO,
        earlyFinish: startISO,
        lateStart: startISO,
        lateFinish: startISO,
        durationDays: 0,
        durationPercentComplete: 0,
        physicalPercentComplete: 0,
        plannedCostBase: 0,
        actualCostBase: 0,
        remainingCostBase: 0,
        totalFloat: 0,
        isCritical: false,
        activityCount: 0,
      };
    }
    return {
      ok: true,
      projectStart: startISO,
      projectFinish: startISO,
      projectStartEpoch: projStartEpoch,
      projectFinishEpoch: projStartEpoch,
      projectDurationDays: 0,
      activities: {},
      wbsRollups: emptyRollups,
      dependencies: {},
      drivingDependencyIds: new Set(),
      criticalActivityIds: [],
      topologicalOrder: [],
    };
  }

  const actMap = new Map<string, Activity>(activities.map((a) => [a.id, a]));
  const loeActivities = activities.filter(
    (a) => getActivityP6Type(a) === 'TT_LOE',
  );
  const wbsSummaryActivities = activities.filter(
    (a) => getActivityP6Type(a) === 'TT_WBS',
  );
  const summaryOrLoeIdSet = new Set(
    activities.filter((a) => isSummaryOrEffortActivity(a)).map((a) => a.id),
  );
  const coreActivities = activities.filter((a) => !summaryOrLoeIdSet.has(a.id));
  const coreDeps = dependencies.filter(
    (d) =>
      actMap.has(d.predecessorId) &&
      actMap.has(d.successorId) &&
      !summaryOrLoeIdSet.has(d.predecessorId) &&
      !summaryOrLoeIdSet.has(d.successorId),
  );

  // 1. Cycle detection on core (non-LOE) network so LOE links never cause false cycles
  const coreCycleErr = detectCycle(coreActivities, coreDeps);
  if (coreCycleErr) {
    return { ok: false, error: coreCycleErr };
  }

  const incoming = new Map<string, Dependency[]>();
  const outgoing = new Map<string, Dependency[]>();
  const inDegree = new Map<string, number>();

  for (const a of coreActivities) {
    incoming.set(a.id, []);
    outgoing.set(a.id, []);
    inDegree.set(a.id, 0);
  }

  for (const d of coreDeps) {
    incoming.get(d.successorId)!.push(d);
    outgoing.get(d.predecessorId)!.push(d);
    inDegree.set(d.successorId, (inDegree.get(d.successorId) ?? 0) + 1);
  }

  // Topological order (stable by sortOrder for deterministic results)
  const queue: string[] = coreActivities
    .filter((a) => (inDegree.get(a.id) ?? 0) === 0)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((a) => a.id);

  const topoOrder: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    topoOrder.push(u);
    for (const edge of outgoing.get(u) ?? []) {
      const nextDeg = (inDegree.get(edge.successorId) ?? 0) - 1;
      inDegree.set(edge.successorId, nextDeg);
      if (nextDeg === 0) queue.push(edge.successorId);
    }
  }

  // Pre-index resources & assignments so TT_Rsrc can resolve primary resource calendar
  const resourceMap = new Map<string, Resource>(resources.map((r) => [r.id, r]));
  const assignmentsByAct = new Map<string, ResourceAssignment[]>();
  for (const asg of assignments) {
    const list = assignmentsByAct.get(asg.activityId);
    if (list) list.push(asg);
    else assignmentsByAct.set(asg.activityId, [asg]);
  }

  /**
   * Resolve effective WorkCalendar for an activity:
   * - For TT_Rsrc (Resource Dependent): primary assigned resource's calendar (if set & exists)
   *   → activity.calendarId → project default calendar.
   * - For all other types: activity.calendarId → project default calendar.
   */
  const getActCal = (act: Activity): CalendarEngine => {
    if (getActivityP6Type(act) === 'TT_Rsrc') {
      // 1. Prefer explicit Primary Resource calendar when valid
      if (act.primaryResourceId) {
        const explicitPrimary = resourceMap.get(act.primaryResourceId);
        if (explicitPrimary?.calendarId && calMap.has(explicitPrimary.calendarId)) {
          return calMap.get(explicitPrimary.calendarId)!;
        }
      }
      // 2. Fallback to first assigned resource's calendar
      const actAsgs = assignmentsByAct.get(act.id);
      if (actAsgs && actAsgs.length > 0) {
        const firstRes = resourceMap.get(actAsgs[0]!.resourceId);
        if (firstRes?.calendarId && calMap.has(firstRes.calendarId)) {
          return calMap.get(firstRes.calendarId)!;
        }
      }
    }
    return (act.calendarId ? calMap.get(act.calendarId) : undefined) ?? projectCal;
  };

  // 2. Forward Pass (half-open epoch intervals [es, ef))
  // Supports all 3 P6 Schedule Logic Modes: retained_logic, progress_override, actual_dates
  const logicMode: ScheduleLogicMode = input.mode ?? project.scheduleLogicMode ?? 'retained_logic';
  const ddEpoch = project.dataDate ? parseISODate(project.dataDate) : projStartRaw;
  const esMap = new Map<string, number>();
  const efMap = new Map<string, number>();
  const waitingOnPredMap = new Map<string, boolean>();

  const computeRemainingDur = (act: Activity, origDur: number): number => {
    if (isMilestoneType(getActivityP6Type(act))) return 0;
    if (act.actualFinish) return 0;
    if (act.remainingDurationDays !== undefined) {
      return Math.max(0, Math.round(act.remainingDurationDays));
    }
    return Math.max(0, Math.round(origDur * (1 - Math.min(100, Math.max(0, act.durationPercentComplete)) / 100)));
  };

  for (const id of topoOrder) {
    const v = actMap.get(id)!;
    const vCal = getActCal(v);
    const vP6Type = getActivityP6Type(v);
    const vIsMile = isMilestoneType(vP6Type);
    const dur = vIsMile ? 0 : Math.max(0, Math.round(v.durationDays));
    const mileEffectiveDate = vIsMile ? getMilestoneEffectiveDate(v) : undefined;
    const isCompleted = vIsMile ? Boolean(mileEffectiveDate) : Boolean(v.actualFinish);
    const isInProgress = !vIsMile && Boolean(v.actualStart) && !isCompleted;

    // All 3 P6 modes honor recorded actual dates on completed activities
    // so completed work is never re-forecasted from Data Date or shifted by predecessors.
    if (isCompleted) {
      const afDisplay = parseISODate(vIsMile ? mileEffectiveDate! : v.actualFinish!);
      if (vIsMile && vP6Type === 'TT_FinMile') {
        // Half-open finish milestone sits at the end of `actualFinish`, so internal boundary is `afDisplay + 1`
        const boundary = vCal.snapForward(afDisplay + 1);
        esMap.set(id, boundary);
        efMap.set(id, boundary);
      } else {
        const asDisplay = vIsMile
          ? afDisplay
          : v.actualStart
            ? parseISODate(v.actualStart)
            : afDisplay;
        const esPinned = vCal.snapForward(asDisplay);
        const efPinned = dur > 0 ? vCal.snapForward(afDisplay + 1) : vCal.snapForward(afDisplay);
        esMap.set(id, esPinned);
        efMap.set(id, Math.max(esPinned, efPinned));
      }
      continue;
    }

    // In P6, incomplete work cannot start earlier than max(Project Start, Data Date)
    const ddStart = vCal.snapForward(ddEpoch);
    const floorStart = Math.max(vCal.snapForward(projStartRaw), ddStart);
    let es = floorStart;

    const { primaryType, primaryDate, secondaryType, secondaryDate } = getActivityConstraintPair(v);
    // Apply Secondary first, then Primary so Primary wins if both specify a hard/mandatory conflict.
    const orderedDatedConstraints = [
      { type: secondaryType, date: secondaryDate },
      { type: primaryType, date: primaryDate },
    ].filter((c): c is { type: typeof primaryType; date: string } => Boolean(c.date));

    const toStartEpoch = (iso: string) => vCal.snapForward(parseISODate(iso));
    const toFinishEpoch = (iso: string) => vCal.snapForward(parseISODate(iso) + 1);

    let maxPredReq = -Infinity;
    let hasUnsatisfiedPred = false;

    // Progress Override bypasses unsatisfied predecessor edges for in-progress tasks
    const shouldCheckPreds = !(logicMode === 'progress_override' && isInProgress);

    if (shouldCheckPreds) {
      for (const edge of incoming.get(id) ?? []) {
        const u = actMap.get(edge.predecessorId)!;
        const uCal = getActCal(u);
        const lagCal = resolveLagCalendar(project.lagCalendarMode, uCal, vCal, projectCal);
        const uES = esMap.get(u.id)!;
        const uEF = efMap.get(u.id)!;
        const lag = toIntLag(edge.lagDays);

        let requiredES = es;
        switch (edge.type) {
          case 'FS': {
            // Anchor FS lag to end of predecessor's last working day (e.g. Fri morning after Thu finish)
            // so 24h / 7-day curing lags properly consume the predecessor's weekend!
            const uIsMile = isMilestoneType(getActivityP6Type(u));
            const uDur = uIsMile ? 0 : Math.max(0, Math.round(u.durationDays));
            const uFinOrigin = uDur > 0 && uEF > uES ? uCal.snapBackward(uEF - 1) + 1 : uEF;
            const raw = lagCal.addWorkingDays(uFinOrigin, lag);
            requiredES = vCal.snapForward(raw);
            if (!u.actualFinish) hasUnsatisfiedPred = true;
            break;
          }
          case 'SS': {
            const ssBase =
              schedOpts.ssLagFrom === 'actual_start' && u.actualStart
                ? uCal.snapForward(parseISODate(u.actualStart))
                : uES;
            const raw = lagCal.addWorkingDays(ssBase, lag);
            requiredES = vCal.snapForward(raw);
            if (!u.actualStart) hasUnsatisfiedPred = true;
            break;
          }
          case 'FF': {
            const rawFinish = lagCal.addWorkingDays(uEF, lag);
            const alignedFinish = vCal.snapBoundary(rawFinish);
            requiredES = vCal.addWorkingDays(alignedFinish, -dur);
            if (!u.actualFinish) hasUnsatisfiedPred = true;
            break;
          }
          case 'SF': {
            const rawFinish = lagCal.addWorkingDays(uES, lag);
            const alignedFinish = vCal.snapBoundary(rawFinish);
            requiredES = vCal.addWorkingDays(alignedFinish, -dur);
            if (!u.actualStart) hasUnsatisfiedPred = true;
            break;
          }
        }

        if (requiredES > maxPredReq) maxPredReq = requiredES;
        if (requiredES > es) es = requiredES;
      }
    }

    // Handle in-progress activities distinctly per P6 mode
    if (isInProgress && v.actualStart) {
      const actualStartEpoch = vCal.snapForward(parseISODate(v.actualStart));
      const remDur = computeRemainingDur(v, dur);
      // Remaining work begins on the next working day after inclusive Data Date
      // (consistent with evm.ts treating Data Date as end-of-day cutoff).
      let remFloor = vCal.snapForward(ddEpoch + 1);
      // Respect active Suspend..Resume gap when resumeDate extends past Data Date
      if (v.resumeDate) {
        const resEpoch = vCal.snapForward(parseISODate(v.resumeDate));
        if (resEpoch > remFloor) remFloor = resEpoch;
      }

      let ef: number;
      if (logicMode === 'progress_override') {
        ef = vCal.addWorkingDays(remFloor, remDur);
      } else {
        const remStart = hasUnsatisfiedPred && maxPredReq > remFloor ? maxPredReq : remFloor;
        ef = vCal.addWorkingDays(remStart, remDur);
        if (hasUnsatisfiedPred && maxPredReq > remFloor) waitingOnPredMap.set(id, true);
      }

      // P6 Option: Use Expected Finish Dates on in-progress activities
      if (schedOpts.useExpectedFinish && v.expectedFinish) {
        ef = Math.max(actualStartEpoch, toFinishEpoch(v.expectedFinish));
      }

      // Apply finish-floor / mandatory-finish constraints to remaining work on in-progress tasks
      for (const c of orderedDatedConstraints) {
        if (c.type === 'CS_MEOA' || c.type === 'CS_MEO') {
          const cEnd = toFinishEpoch(c.date);
          if (cEnd > ef) ef = cEnd;
        } else if (c.type === 'CS_MF') {
          ef = toFinishEpoch(c.date);
        }
      }

      esMap.set(id, actualStartEpoch);
      efMap.set(id, Math.max(actualStartEpoch, ef));
      continue;
    }

    // Apply non-mandatory forward constraints (Primary + Secondary) for not-started tasks
    for (const c of orderedDatedConstraints) {
      if (c.type === 'CS_MSOA' || c.type === 'CS_MSO') {
        const cStart = toStartEpoch(c.date);
        if (cStart > es) es = cStart;
      } else if (c.type === 'CS_MEOA' || c.type === 'CS_MEO') {
        const cEnd = toFinishEpoch(c.date);
        const reqES = vCal.addWorkingDays(cEnd, -dur);
        if (reqES > es) es = reqES;
      }
    }

    let ef = vCal.addWorkingDays(es, dur);

    // Apply Mandatory constraints (CS_MS / CS_MF): hard-set ES/EF even if earlier than predecessors!
    for (const c of orderedDatedConstraints) {
      if (c.type === 'CS_MS') {
        es = toStartEpoch(c.date);
        ef = vCal.addWorkingDays(es, dur);
      } else if (c.type === 'CS_MF') {
        ef = toFinishEpoch(c.date);
        es = vCal.addWorkingDays(ef, -dur);
      }
    }

    esMap.set(id, es);
    efMap.set(id, ef);
  }

  let projectFinishEpoch = projStartEpoch;
  for (const ef of efMap.values()) {
    if (ef > projectFinishEpoch) projectFinishEpoch = ef;
  }

  // 3. Backward Pass (reverse topological order)
  const lsMap = new Map<string, number>();
  const lfMap = new Map<string, number>();

  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const id = topoOrder[i]!;
    const u = actMap.get(id)!;
    const uCal = getActCal(u);
    const uP6Type = getActivityP6Type(u);
    const uIsMile = isMilestoneType(uP6Type);
    const dur = uIsMile ? 0 : Math.max(0, Math.round(u.durationDays));
    const uIsCompleted = uIsMile ? Boolean(getMilestoneEffectiveDate(u)) : Boolean(u.actualFinish);

    // Actual Dates mode: hard-pin actualized activities in backward pass so recorded actuals never drift
    if (logicMode === 'actual_dates' && uIsCompleted) {
      lsMap.set(id, esMap.get(id)!);
      lfMap.set(id, efMap.get(id)!);
      continue;
    }

    let lf =
      schedOpts.openEndCritical && !uIsCompleted && (outgoing.get(id) ?? []).length === 0
        ? efMap.get(id)!
        : uCal.snapBoundary(projectFinishEpoch);

    const { primaryType, primaryDate, secondaryType, secondaryDate } = getActivityConstraintPair(u);
    const orderedDatedConstraints = [
      { type: secondaryType, date: secondaryDate },
      { type: primaryType, date: primaryDate },
    ].filter((c): c is { type: typeof primaryType; date: string } => Boolean(c.date));

    const toStartEpoch = (iso: string) => uCal.snapForward(parseISODate(iso));
    const toFinishEpoch = (iso: string) => uCal.snapForward(parseISODate(iso) + 1);

    for (const edge of outgoing.get(id) ?? []) {
      const v = actMap.get(edge.successorId)!;
      const vCal = getActCal(v);
      const lagCal = resolveLagCalendar(project.lagCalendarMode, uCal, vCal, projectCal);
      const vLS = lsMap.get(v.id)!;
      const vLF = lfMap.get(v.id)!;
      const lag = toIntLag(edge.lagDays);

      let maxLF = lf;
      switch (edge.type) {
        case 'FS': {
          const raw = lagCal.addWorkingDays(vLS, -lag);
          maxLF = uCal.snapBoundary(raw);
          break;
        }
        case 'SS': {
          const rawStart = lagCal.addWorkingDays(vLS, -lag);
          const maxLS = uCal.snapBoundary(rawStart);
          maxLF = uCal.addWorkingDays(maxLS, dur);
          break;
        }
        case 'FF': {
          const raw = lagCal.addWorkingDays(vLF, -lag);
          maxLF = uCal.snapBoundary(raw);
          break;
        }
        case 'SF': {
          const rawStart = lagCal.addWorkingDays(vLF, -lag);
          const maxLS = uCal.snapBoundary(rawStart);
          maxLF = uCal.addWorkingDays(maxLS, dur);
          break;
        }
      }

      if (maxLF < lf) lf = maxLF;
    }

    // Apply non-mandatory backward constraints (Primary + Secondary)
    for (const c of orderedDatedConstraints) {
      if (c.type === 'CS_MEOB' || c.type === 'CS_MEO') {
        const cEnd = toFinishEpoch(c.date);
        if (cEnd < lf) lf = cEnd;
      } else if (c.type === 'CS_MSOB' || c.type === 'CS_MSO') {
        const cStart = toStartEpoch(c.date);
        const maxLF = uCal.addWorkingDays(cStart, dur);
        if (maxLF < lf) lf = maxLF;
      }
    }

    let ls = uCal.addWorkingDays(lf, -dur);

    // Apply Mandatory constraints (CS_MS / CS_MF): hard-set LS/LF (propagating negative float upstream!)
    if (!u.actualFinish) {
      for (const c of orderedDatedConstraints) {
        if (c.type === 'CS_MS') {
          ls = toStartEpoch(c.date);
          lf = uCal.addWorkingDays(ls, dur);
        } else if (c.type === 'CS_MF') {
          lf = toFinishEpoch(c.date);
          ls = uCal.addWorkingDays(lf, -dur);
        }
      }
    }

    lsMap.set(id, ls);
    lfMap.set(id, lf);
  }

  // 3b. Primavera P6 CS_ALAP (As Late As Possible) post-pass:
  // Push incomplete non-mandatory ALAP tasks to their late window (ES = LS, EF = LF)
  // without delaying successors or project finish.
  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const id = topoOrder[i]!;
    const act = actMap.get(id)!;
    if (act.actualStart || act.actualFinish) continue;
    const { primaryType, secondaryType } = getActivityConstraintPair(act);
    const hasAlap = primaryType === 'CS_ALAP' || secondaryType === 'CS_ALAP';
    if (!hasAlap) continue;
    if (isMandatoryConstraint(primaryType) || isMandatoryConstraint(secondaryType)) continue;
    const ls = lsMap.get(id)!;
    const lf = lfMap.get(id)!;
    if (ls > esMap.get(id)!) {
      esMap.set(id, ls);
      efMap.set(id, lf);
    }
  }

  // 4. Cost normalization setup
  const rateMap = createRateMap(project.baseCurrency, exchangeRates);

  let projectStartEpochCore = Infinity;
  for (const es of esMap.values()) {
    if (es < projectStartEpochCore) projectStartEpochCore = es;
  }
  if (!Number.isFinite(projectStartEpochCore)) projectStartEpochCore = projStartEpoch;

  // 5. Total Float, Free Float, Driving Links & Display Dates for Core (Non-LOE) Activities
  const scheduledDependencies: Record<string, ScheduledDependency> = {};
  const drivingDependencyIds = new Set<string>();
  const scheduledActivities: Record<string, ScheduledActivity> = {};
  const criticalActivityIds: string[] = [];

  for (const act of coreActivities) {
    const uCal = getActCal(act);
    const actP6Type = getActivityP6Type(act);
    const dur = isMilestoneType(actP6Type) ? 0 : Math.max(0, Math.round(act.durationDays));
    const es = esMap.get(act.id)!;
    const ef = efMap.get(act.id)!;
    const ls = lsMap.get(act.id)!;
    const lf = lfMap.get(act.id)!;

    const finishFloat = uCal.workingDaysDelta(ef, lf);
    const startFloat = uCal.workingDaysDelta(es, ls);
    const totalFloat =
      schedOpts.totalFloatType === 'start_float'
        ? startFloat
        : schedOpts.totalFloatType === 'most_critical'
          ? Math.min(startFloat, finishFloat)
          : finishFloat;

    const outs = outgoing.get(act.id) ?? [];
    let freeFloat = uCal.workingDaysDelta(ef, projectFinishEpoch);
    if (outs.length > 0) {
      freeFloat = Infinity;
      for (const edge of outs) {
        const v = actMap.get(edge.successorId)!;
        const vCal = getActCal(v);
        const lagCal = resolveLagCalendar(project.lagCalendarMode, uCal, vCal, projectCal);
        const vES = esMap.get(v.id)!;
        const vEF = efMap.get(v.id)!;
        const lag = toIntLag(edge.lagDays);

        let slack: number;
        switch (edge.type) {
          case 'FS': {
            const uIsMile = isMilestoneType(getActivityP6Type(act));
            const uDur = uIsMile ? 0 : Math.max(0, Math.round(act.durationDays));
            const uFinOrigin = uDur > 0 && ef > es ? uCal.snapBackward(ef - 1) + 1 : ef;
            const target = lagCal.addWorkingDays(uFinOrigin, lag);
            slack = uCal.workingDaysDelta(target, vES);
            break;
          }
          case 'SS': {
            const target = lagCal.addWorkingDays(es, lag);
            slack = uCal.workingDaysDelta(target, vES);
            break;
          }
          case 'FF': {
            const target = lagCal.addWorkingDays(ef, lag);
            slack = uCal.workingDaysDelta(target, vEF);
            break;
          }
          case 'SF': {
            const target = lagCal.addWorkingDays(es, lag);
            slack = uCal.workingDaysDelta(target, vEF);
            break;
          }
        }

        const vIsMile = isMilestoneType(getActivityP6Type(v));
        const uIsMile = isMilestoneType(getActivityP6Type(act));
        const vCompleted = vIsMile ? Boolean(getMilestoneEffectiveDate(v)) : Boolean(v.actualFinish);
        const vInProgress = !vIsMile && Boolean(v.actualStart) && !vCompleted;
        const uSatisfied =
          uIsMile
            ? Boolean(getMilestoneEffectiveDate(act))
            : edge.type === 'FS' || edge.type === 'FF'
              ? Boolean(act.actualFinish)
              : Boolean(act.actualStart);

        let isDriving = false;
        if (vCompleted) {
          isDriving = false;
        } else if (logicMode === 'progress_override' && vInProgress) {
          isDriving = false;
        } else if (vInProgress && uSatisfied && !waitingOnPredMap.get(v.id)) {
          // Completed predecessor no longer actively drives remaining work of an in-progress successor
          isDriving = false;
        } else {
          isDriving = slack <= 0;
        }

        scheduledDependencies[edge.id] = {
          dependencyId: edge.id,
          slackDays: slack,
          isDriving,
        };
        if (isDriving) drivingDependencyIds.add(edge.id);
        if (slack < freeFloat) freeFloat = slack;
      }
      if (!Number.isFinite(freeFloat)) freeFloat = 0;
    }

    const isCritical =
      schedOpts.criticalDefinition === 'total_float'
        ? totalFloat <= effectiveFloatThreshold
        : false;
    if (isCritical) criticalActivityIds.push(act.id);

    const costs = computeActivityCostSummary(
      act,
      assignmentsByAct.get(act.id) ?? [],
      resourceMap,
      project.baseCurrency,
      rateMap,
    );

    const mType =
      actP6Type === 'TT_Mile'
        ? 'start'
        : actP6Type === 'TT_FinMile'
          ? 'finish'
          : (act.milestoneType ?? 'finish');
    const earlyStartDisplay =
      dur > 0 ? uCal.snapForward(es) : uCal.toDisplayFinishEpoch(es, ef, 0, mType);
    const earlyFinishDisplay = uCal.toDisplayFinishEpoch(es, ef, dur, mType);
    const lateStartDisplay =
      dur > 0 ? uCal.snapForward(ls) : uCal.toDisplayFinishEpoch(ls, lf, 0, mType);
    const lateFinishDisplay = uCal.toDisplayFinishEpoch(ls, lf, dur, mType);

    scheduledActivities[act.id] = {
      activityId: act.id,
      esEpoch: es,
      efEpoch: ef,
      lsEpoch: ls,
      lfEpoch: lf,
      earlyStart: formatISODate(earlyStartDisplay),
      earlyFinish: formatISODate(earlyFinishDisplay),
      lateStart: formatISODate(lateStartDisplay),
      lateFinish: formatISODate(lateFinishDisplay),
      totalFloat,
      freeFloat,
      isCritical,
      waitingOnPred: waitingOnPredMap.get(act.id) || undefined,
      plannedCostBase: costs.plannedCostBase,
      actualCostBase: costs.actualCostBase,
      remainingCostBase: costs.remainingCostBase,
    };
  }

  // 5a. Longest Path criticality pass (when schedOpts.criticalDefinition === 'longest_path')
  if (schedOpts.criticalDefinition === 'longest_path') {
    const longestSet = new Set<string>();
    const queue: string[] = [];
    for (const act of coreActivities) {
      const s = scheduledActivities[act.id];
      if (!s) continue;
      if (s.efEpoch >= projectFinishEpoch && !act.actualFinish) {
        longestSet.add(act.id);
        queue.push(act.id);
      }
    }
    while (queue.length > 0) {
      const curId = queue.shift()!;
      for (const edge of incoming.get(curId) ?? []) {
        const depRes = scheduledDependencies[edge.id];
        if (!depRes?.isDriving) continue;
        const predAct = actMap.get(edge.predecessorId);
        if (!predAct || predAct.actualFinish) continue;
        if (!longestSet.has(edge.predecessorId)) {
          longestSet.add(edge.predecessorId);
          queue.push(edge.predecessorId);
        }
      }
    }
    for (const act of coreActivities) {
      const s = scheduledActivities[act.id];
      if (!s) continue;
      const crit = longestSet.has(act.id);
      s.isCritical = crit;
      if (crit) criticalActivityIds.push(act.id);
    }
  }

  // 5b. Compute Primavera P6 TT_LOE (Level of Effort) spans AFTER main CPM pass.
  // LOE activities NEVER drive other tasks or become critical path bottlenecks.
  for (const act of loeActivities) {
    const uCal = getActCal(act);
    const loePreds = dependencies.filter(
      (d) => d.successorId === act.id && !summaryOrLoeIdSet.has(d.predecessorId) && esMap.has(d.predecessorId),
    );
    const loeSuccs = dependencies.filter(
      (d) => d.predecessorId === act.id && !summaryOrLoeIdSet.has(d.successorId) && esMap.has(d.successorId),
    );

    // Start anchor: earliest SS/FS predecessor anchor (falling back to project start)
    let loeES = projectStartEpochCore;
    const startAnchors: number[] = [];
    for (const d of loePreds) {
      const pred = actMap.get(d.predecessorId)!;
      const pCal = getActCal(pred);
      const lagCal = resolveLagCalendar(project.lagCalendarMode, pCal, uCal, projectCal);
      const pES = esMap.get(pred.id)!;
      const pEF = efMap.get(pred.id)!;
      if (d.type === 'SS') {
        startAnchors.push(uCal.snapForward(lagCal.addWorkingDays(pES, toIntLag(d.lagDays))));
      } else if (d.type === 'FS') {
        startAnchors.push(uCal.snapForward(lagCal.addWorkingDays(pEF, toIntLag(d.lagDays))));
      }
    }
    if (startAnchors.length > 0) {
      loeES = Math.min(...startAnchors);
    }

    // Finish anchor: latest FF/FS successor anchor (or FF predecessor anchor; falling back to project finish)
    let loeEF = projectFinishEpoch;
    const finishAnchors: number[] = [];
    for (const d of loeSuccs) {
      const succ = actMap.get(d.successorId)!;
      const sCal = getActCal(succ);
      const lagCal = resolveLagCalendar(project.lagCalendarMode, uCal, sCal, projectCal);
      const sES = esMap.get(succ.id)!;
      const sEF = efMap.get(succ.id)!;
      if (d.type === 'FF') {
        finishAnchors.push(uCal.snapBoundary(lagCal.addWorkingDays(sEF, -toIntLag(d.lagDays))));
      } else if (d.type === 'FS') {
        finishAnchors.push(uCal.snapBoundary(lagCal.addWorkingDays(sES, -toIntLag(d.lagDays))));
      }
    }
    for (const d of loePreds) {
      if (d.type !== 'FF') continue;
      const pred = actMap.get(d.predecessorId)!;
      const pCal = getActCal(pred);
      const lagCal = resolveLagCalendar(project.lagCalendarMode, pCal, uCal, projectCal);
      const pEF = efMap.get(pred.id)!;
      finishAnchors.push(uCal.snapBoundary(lagCal.addWorkingDays(pEF, toIntLag(d.lagDays))));
    }
    if (finishAnchors.length > 0) {
      loeEF = Math.max(...finishAnchors);
    }
    if (loeEF <= loeES) {
      loeEF = uCal.addWorkingDays(loeES, Math.max(1, Math.round(act.durationDays || 1)));
    }

    const derivedDur = Math.max(1, uCal.workingDaysDelta(loeES, loeEF));
    esMap.set(act.id, loeES);
    efMap.set(act.id, loeEF);
    lsMap.set(act.id, loeES);
    lfMap.set(act.id, loeEF);

    const costs = computeActivityCostSummary(
      act,
      assignmentsByAct.get(act.id) ?? [],
      resourceMap,
      project.baseCurrency,
      rateMap,
    );

    const earlyStartDisplay = uCal.snapForward(loeES);
    const earlyFinishDisplay = uCal.toDisplayFinishEpoch(loeES, loeEF, derivedDur, 'finish');

    scheduledActivities[act.id] = {
      activityId: act.id,
      esEpoch: loeES,
      efEpoch: loeEF,
      lsEpoch: loeES,
      lfEpoch: loeEF,
      earlyStart: formatISODate(earlyStartDisplay),
      earlyFinish: formatISODate(earlyFinishDisplay),
      lateStart: formatISODate(earlyStartDisplay),
      lateFinish: formatISODate(earlyFinishDisplay),
      totalFloat: 0,
      freeFloat: 0,
      isCritical: false,
      derivedDurationDays: derivedDur,
      plannedCostBase: costs.plannedCostBase,
      actualCostBase: costs.actualCostBase,
      remainingCostBase: costs.remainingCostBase,
    };

    for (const d of [...loePreds, ...loeSuccs]) {
      scheduledDependencies[d.id] = {
        dependencyId: d.id,
        slackDays: 0,
        isDriving: false,
      };
    }
  }

  // 5c. Compute Primavera P6 TT_WBS (WBS Summary) spans from sibling activities in the same WBS.
  // WBS Summary activities never drive other tasks or become critical path bottlenecks.
  for (const act of wbsSummaryActivities) {
    const uCal = getActCal(act);
    let minES = Infinity;
    let maxEF = -Infinity;
    for (const peer of activities) {
      if (peer.id === act.id || peer.wbsId !== act.wbsId) continue;
      if (getActivityP6Type(peer) === 'TT_WBS') continue;
      const ps = scheduledActivities[peer.id];
      if (!ps) continue;
      if (ps.esEpoch < minES) minES = ps.esEpoch;
      if (ps.efEpoch > maxEF) maxEF = ps.efEpoch;
    }
    const wbsES = Number.isFinite(minES) ? minES : projectStartEpochCore;
    let wbsEF = Number.isFinite(maxEF) ? maxEF : projectFinishEpoch;
    if (wbsEF <= wbsES) {
      wbsEF = uCal.addWorkingDays(wbsES, Math.max(1, Math.round(act.durationDays || 1)));
    }
    const derivedDur = Math.max(1, uCal.workingDaysDelta(wbsES, wbsEF));
    esMap.set(act.id, wbsES);
    efMap.set(act.id, wbsEF);
    lsMap.set(act.id, wbsES);
    lfMap.set(act.id, wbsEF);

    const costs = computeActivityCostSummary(
      act,
      assignmentsByAct.get(act.id) ?? [],
      resourceMap,
      project.baseCurrency,
      rateMap,
    );

    const earlyStartDisplay = uCal.snapForward(wbsES);
    const earlyFinishDisplay = uCal.toDisplayFinishEpoch(wbsES, wbsEF, derivedDur, 'finish');

    scheduledActivities[act.id] = {
      activityId: act.id,
      esEpoch: wbsES,
      efEpoch: wbsEF,
      lsEpoch: wbsES,
      lfEpoch: wbsEF,
      earlyStart: formatISODate(earlyStartDisplay),
      earlyFinish: formatISODate(earlyFinishDisplay),
      lateStart: formatISODate(earlyStartDisplay),
      lateFinish: formatISODate(earlyFinishDisplay),
      totalFloat: 0,
      freeFloat: 0,
      isCritical: false,
      derivedDurationDays: derivedDur,
      plannedCostBase: costs.plannedCostBase,
      actualCostBase: costs.actualCostBase,
      remainingCostBase: costs.remainingCostBase,
    };
  }

  // 6. WBS Bottom-Up Rollups (handles arbitrary multi-level WBS nesting)
  const wbsChildrenMap = new Map<string, string[]>();
  const actsByWbs = new Map<string, Activity[]>();
  for (const w of wbsNodes) {
    wbsChildrenMap.set(w.id, []);
    actsByWbs.set(w.id, []);
  }
  for (const w of wbsNodes) {
    if (w.parentId && wbsChildrenMap.has(w.parentId)) {
      wbsChildrenMap.get(w.parentId)!.push(w.id);
    }
  }
  for (const act of activities) {
    if (actsByWbs.has(act.wbsId)) {
      actsByWbs.get(act.wbsId)!.push(act);
    }
  }

  const wbsRollups: Record<string, WBSRollup> = {};
  const collectDescendantActivities = (
    wbsId: string,
    visited: Set<string> = new Set(),
  ): Activity[] => {
    if (visited.has(wbsId)) return [];
    visited.add(wbsId);
    const direct = [...(actsByWbs.get(wbsId) ?? [])];
    for (const childId of wbsChildrenMap.get(wbsId) ?? []) {
      if (!visited.has(childId)) {
        direct.push(...collectDescendantActivities(childId, visited));
      }
    }
    return direct;
  };

  for (const w of wbsNodes) {
    const descendants = collectDescendantActivities(w.id);
    if (descendants.length === 0) {
      const iso = formatISODate(projStartEpoch);
      wbsRollups[w.id] = {
        wbsId: w.id,
        esEpoch: projStartEpoch,
        efEpoch: projStartEpoch,
        lsEpoch: projStartEpoch,
        lfEpoch: projStartEpoch,
        earlyStart: iso,
        earlyFinish: iso,
        lateStart: iso,
        lateFinish: iso,
        durationDays: 0,
        durationPercentComplete: 0,
        physicalPercentComplete: 0,
        plannedCostBase: 0,
        actualCostBase: 0,
        remainingCostBase: 0,
        totalFloat: 0,
        isCritical: false,
        activityCount: 0,
      };
      continue;
    }

    let minES = Infinity;
    let maxEF = -Infinity;
    let minLS = Infinity;
    let maxLF = -Infinity;
    let plannedCostBase = 0;
    let actualCostBase = 0;
    let remainingCostBase = 0;
    let totalDurWeight = 0;
    let weightedDurPct = 0;
    let totalPhysCostWeight = 0;
    let weightedPhysCostPct = 0;
    let weightedPhysDurPct = 0;
    let anyIncompleteCritical = false;
    let minActualStart: string | null = null;
    let maxActualFinish: string | null = null;
    let allCompleted = descendants.length > 0;
    let anyStarted = false;
    let minTF = Infinity;
    let minFF = Infinity;

    for (const act of descendants) {
      const s = scheduledActivities[act.id]!;
      if (s.esEpoch < minES) minES = s.esEpoch;
      if (s.efEpoch > maxEF) maxEF = s.efEpoch;
      if (s.lsEpoch < minLS) minLS = s.lsEpoch;
      if (s.lfEpoch > maxLF) maxLF = s.lfEpoch;

      plannedCostBase += s.plannedCostBase;
      actualCostBase += s.actualCostBase;
      remainingCostBase += s.remainingCostBase;
      if (!act.actualFinish && act.nodeType !== 'loe') {
        if (s.isCritical) anyIncompleteCritical = true;
        if (s.totalFloat < minTF) minTF = s.totalFloat;
        if (s.freeFloat < minFF) minFF = s.freeFloat;
      }

      if (act.actualStart) {
        anyStarted = true;
        if (!minActualStart || act.actualStart < minActualStart) minActualStart = act.actualStart;
      } else if (act.physicalPercentComplete > 0 || act.durationPercentComplete > 0) {
        anyStarted = true;
      }
      if (act.actualFinish) {
        anyStarted = true;
        if (!maxActualFinish || act.actualFinish > maxActualFinish) maxActualFinish = act.actualFinish;
      } else {
        allCompleted = false;
      }

      const dur = act.nodeType === 'milestone' ? 0 : Math.max(0, act.durationDays);
      if (dur > 0) {
        totalDurWeight += dur;
        weightedDurPct += dur * act.durationPercentComplete;
        weightedPhysDurPct += dur * act.physicalPercentComplete;
      }
      if (s.plannedCostBase > 0) {
        totalPhysCostWeight += s.plannedCostBase;
        weightedPhysCostPct += s.plannedCostBase * act.physicalPercentComplete;
      }
    }

    const rolledActualFinish = allCompleted ? maxActualFinish : null;
    const rolledStatus: 'not_started' | 'in_progress' | 'completed' = allCompleted
      ? 'completed'
      : anyStarted
        ? 'in_progress'
        : 'not_started';

    const durDays = projectCal.workingDaysDelta(minES, maxEF);
    // Primavera P6 WBS Total Float rollup = minimum Total Float across non-completed, non-LOE descendants
    const totalFloat = Number.isFinite(minTF) ? minTF : 0;
    const actualDurationDays = minActualStart
      ? Math.max(
          0,
          projectCal.durationFromISODates(
            minActualStart,
            rolledActualFinish ?? project.dataDate,
          ),
        )
      : 0;
    const remStartEpoch = Math.max(minES, projectCal.snapForward(ddEpoch + 1));
    const remainingDurationDays = allCompleted
      ? 0
      : Math.max(0, projectCal.workingDaysDelta(remStartEpoch, maxEF));

    const durationPercentComplete =
      totalDurWeight > 0 ? weightedDurPct / totalDurWeight : 0;
    const physicalPercentComplete =
      totalPhysCostWeight > 0
        ? weightedPhysCostPct / totalPhysCostWeight
        : totalDurWeight > 0
          ? weightedPhysDurPct / totalDurWeight
          : 0;

    wbsRollups[w.id] = {
      wbsId: w.id,
      esEpoch: minES,
      efEpoch: maxEF,
      lsEpoch: minLS,
      lfEpoch: maxLF,
      earlyStart: formatISODate(projectCal.snapForward(minES)),
      earlyFinish: formatISODate(
        maxEF > minES ? projectCal.snapBackward(maxEF - 1) : projectCal.snapForward(minES),
      ),
      lateStart: formatISODate(projectCal.snapForward(minLS)),
      lateFinish: formatISODate(
        maxLF > minLS ? projectCal.snapBackward(maxLF - 1) : projectCal.snapForward(minLS),
      ),
      durationDays: durDays,
      durationPercentComplete,
      physicalPercentComplete,
      plannedCostBase,
      actualCostBase,
      remainingCostBase,
      totalFloat,
      freeFloat: Number.isFinite(minFF) ? minFF : 0,
      isCritical: anyIncompleteCritical,
      activityCount: descendants.length,
      actualStart: minActualStart,
      actualFinish: rolledActualFinish,
      status: rolledStatus,
      actualDurationDays,
      remainingDurationDays,
    };
  }

  let projectStartEpoch = Infinity;
  for (const es of esMap.values()) {
    if (es < projectStartEpoch) projectStartEpoch = es;
  }
  if (!Number.isFinite(projectStartEpoch)) projectStartEpoch = projStartEpoch;

  const projectFinishDisplay =
    projectFinishEpoch > projectStartEpoch
      ? projectCal.snapBackward(projectFinishEpoch - 1)
      : projectCal.snapForward(projectStartEpoch);

  return {
    ok: true,
    projectStart: formatISODate(projectCal.snapForward(projectStartEpoch)),
    projectFinish: formatISODate(projectFinishDisplay),
    projectStartEpoch,
    projectFinishEpoch,
    projectDurationDays: projectCal.workingDaysDelta(projectStartEpoch, projectFinishEpoch),
    activities: scheduledActivities,
    wbsRollups,
    dependencies: scheduledDependencies,
    drivingDependencyIds,
    criticalActivityIds,
    topologicalOrder: topoOrder,
  };
}
