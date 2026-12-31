import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import { computeSchedule } from '@/engine/cpm';
import { DEFAULT_DCMA_THRESHOLDS, runDcmaAudit } from '@/engine/dcmaAudit';
import { detectOutOfSequence } from '@/engine/outOfSequence';
import { CALENDAR_PRESETS as CAL_P, CalendarEngine } from '@/engine/calendar';
import { exportXer, parseXer } from '@/engine/xerParser';
import {
  P6_ACTIVITY_TYPES,
  P6_DURATION_TYPES,
  activityTypeToPatch,
  getActivityDurationType,
  getActivityP6Type,
  isMilestoneType,
  normalizeActivityType,
  normalizeDurationType,
  normalizeMilestoneActuals,
  recalculateDurationUnits,
  suggestDefaultLinkType,
} from '@/utils/activityTypes';
import type {
  Activity,
  Dependency,
  Project,
  Resource,
  ResourceAssignment,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

const PROJECT_ID = 'proj-p6types';
const START = '2026-01-04'; // Sunday (working day on 5-day, 6-day, and 7-day calendars)

function makeCalendars(): WorkCalendar[] {
  return [
    {
      id: 'cal-6d',
      projectId: PROJECT_ID,
      name: '6-Day Workweek',
      nameAr: '6 أيام عمل',
      workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
      hoursPerDay: 8,
      holidays: [],
      isDefault: true,
    },
    {
      id: 'cal-5d',
      projectId: PROJECT_ID,
      name: '5-Day Workweek',
      nameAr: '5 أيام عمل',
      workingDays: [...CALENDAR_PRESETS.MENA_5DAY],
      hoursPerDay: 8,
      holidays: [],
      isDefault: false,
    },
    {
      id: 'cal-7d',
      projectId: PROJECT_ID,
      name: '7-Day Workweek',
      nameAr: '7 أيام عمل',
      workingDays: [...CALENDAR_PRESETS.CONTINUOUS_7DAY],
      hoursPerDay: 8,
      holidays: [],
      isDefault: false,
    },
  ];
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: PROJECT_ID,
    code: 'P6T-1',
    name: 'P6 Types & Calendars Test',
    nameAr: 'اختبار أنواع P6 والتقاويم',
    startDate: START,
    dataDate: START,
    defaultCalendarId: 'cal-6d',
    baseCurrency: 'EGP',
    activeBaselineId: null,
    eacFormula: 'cpi',
    evBasis: 'physical',
    lagCalendarMode: 'predecessor',
    scheduleLogicMode: 'retained_logic',
    createdAt: '2026-01-04T00:00:00.000Z',
    updatedAt: '2026-01-04T00:00:00.000Z',
    ...overrides,
  };
}

function makeAct(id: string, code: string, wbsId: string, extra: Partial<Activity> = {}): Activity {
  return {
    id,
    projectId: PROJECT_ID,
    wbsId,
    activityCode: code,
    name: `Activity ${code}`,
    nameAr: `نشاط ${code}`,
    nodeType: 'task',
    durationDays: 10,
    remainingDurationDays: 10,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'EGP',
    actualFixedCost: 0,
    constraintType: 'NONE',
    sortOrder: 0,
    ...extra,
  };
}

const ROOT_WBS: WBSNode[] = [
  { id: 'w-1', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 0, isCollapsed: false },
];

describe('Primavera P6 Activity Types (6), Duration Types (4) & Calendar Overrides (v3.7)', () => {
  it('defines all 6 P6 activity types & 4 duration types with legacy backward compatibility', () => {
    expect(P6_ACTIVITY_TYPES.map((t) => t.code)).toEqual([
      'TT_Task',
      'TT_Rsrc',
      'TT_Mile',
      'TT_FinMile',
      'TT_LOE',
      'TT_WBS',
    ]);
    expect(P6_DURATION_TYPES.map((t) => t.code)).toEqual([
      'DT_FixedDrtn',
      'DT_FixedDUR2',
      'DT_FixedQty',
      'DT_FixedRate',
    ]);

    expect(normalizeActivityType('task')).toBe('TT_Task');
    expect(normalizeActivityType('milestone', 'start')).toBe('TT_Mile');
    expect(normalizeActivityType('milestone', 'finish')).toBe('TT_FinMile');
    expect(normalizeActivityType('loe')).toBe('TT_LOE');
    expect(normalizeActivityType('TT_Rsrc')).toBe('TT_Rsrc');
    expect(normalizeActivityType('TT_WBS')).toBe('TT_WBS');
    expect(isMilestoneType('TT_Mile')).toBe(true);
    expect(isMilestoneType('TT_FinMile')).toBe(true);
    expect(isMilestoneType('TT_Task')).toBe(false);
    expect(normalizeDurationType('unknown')).toBe('DT_FixedDrtn');
    expect(normalizeDurationType('DT_FixedQty')).toBe('DT_FixedQty');

    const startPatch = activityTypeToPatch('TT_Mile', 12);
    expect(startPatch.durationDays).toBe(0);
    expect(startPatch.milestoneType).toBe('start');
    expect(startPatch.p6ActivityType).toBe('TT_Mile');

    const rsrcPatch = activityTypeToPatch('TT_Rsrc', 0);
    expect(rsrcPatch.durationDays).toBeGreaterThanOrEqual(1);
    expect(rsrcPatch.p6ActivityType).toBe('TT_Rsrc');
  });

  it('implements exact P6 Duration Type math (Units = Duration × Units/Time) and safe zero-division', () => {
    // 1. DT_FixedDrtn (default): changing dur/rate updates units; changing units updates rate
    expect(
      recalculateDurationUnits({ durationType: 'DT_FixedDrtn', changedField: 'duration', durationDays: 10, units: 40, unitsPerDay: 8 }),
    ).toEqual({ durationDays: 10, units: 80, unitsPerDay: 8 });
    expect(
      recalculateDurationUnits({ durationType: 'DT_FixedDrtn', changedField: 'units', durationDays: 10, units: 100, unitsPerDay: 8 }),
    ).toEqual({ durationDays: 10, units: 100, unitsPerDay: 10 });

    // 2. DT_FixedDUR2: changing dur/units updates rate; changing rate updates units
    expect(
      recalculateDurationUnits({ durationType: 'DT_FixedDUR2', changedField: 'duration', durationDays: 5, units: 80, unitsPerDay: 8 }),
    ).toEqual({ durationDays: 5, units: 80, unitsPerDay: 16 });
    expect(
      recalculateDurationUnits({ durationType: 'DT_FixedDUR2', changedField: 'unitsPerDay', durationDays: 5, units: 80, unitsPerDay: 10 }),
    ).toEqual({ durationDays: 5, units: 50, unitsPerDay: 10 });

    // 3. DT_FixedQty: changing rate updates duration; changing dur/units updates rate
    expect(
      recalculateDurationUnits({ durationType: 'DT_FixedQty', changedField: 'unitsPerDay', durationDays: 10, units: 80, unitsPerDay: 4 }),
    ).toEqual({ durationDays: 20, units: 80, unitsPerDay: 4 });
    expect(
      recalculateDurationUnits({ durationType: 'DT_FixedQty', changedField: 'duration', durationDays: 8, units: 80, unitsPerDay: 10 }),
    ).toEqual({ durationDays: 8, units: 80, unitsPerDay: 10 });

    // 4. DT_FixedRate: changing units updates duration; changing dur/rate updates units
    expect(
      recalculateDurationUnits({ durationType: 'DT_FixedRate', changedField: 'units', durationDays: 10, units: 120, unitsPerDay: 8 }),
    ).toEqual({ durationDays: 15, units: 120, unitsPerDay: 8 });
    expect(
      recalculateDurationUnits({ durationType: 'DT_FixedRate', changedField: 'duration', durationDays: 6, units: 80, unitsPerDay: 8 }),
    ).toEqual({ durationDays: 6, units: 48, unitsPerDay: 8 });

    // Zero / NaN safety
    const safe = recalculateDurationUnits({
      durationType: 'DT_FixedDUR2',
      changedField: 'duration',
      durationDays: 0,
      units: Number.NaN,
      unitsPerDay: Number.POSITIVE_INFINITY,
    });
    expect(Number.isFinite(safe.durationDays)).toBe(true);
    expect(Number.isFinite(safe.units)).toBe(true);
    expect(Number.isFinite(safe.unitsPerDay)).toBe(true);
  });

  it('schedules per-activity Calendar overrides accurately and cascades to successors', () => {
    const calendars = makeCalendars();
    // Same 10-day duration starting Sunday 2026-01-04:
    // - 7-day calendar: 10 consecutive days Jan 4..Jan 13 -> Finish = 2026-01-13
    // - 5-day (Sun-Thu) calendar: Jan 4-8 (5d) + Jan 11-15 (5d) -> Finish = 2026-01-15
    const acts: Activity[] = [
      makeAct('t7', 'T7', 'w-1', { durationDays: 10, calendarId: 'cal-7d', sortOrder: 1 }),
      makeAct('t5', 'T5', 'w-1', { durationDays: 10, calendarId: 'cal-5d', sortOrder: 2 }),
      makeAct('succ5', 'S5', 'w-1', { durationDays: 2, calendarId: 'cal-5d', sortOrder: 3 }),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: PROJECT_ID, predecessorId: 't5', successorId: 'succ5', type: 'FS', lagDays: 0 },
    ];
    const res = computeSchedule({
      project: makeProject(),
      calendars,
      wbsNodes: ROOT_WBS,
      activities: acts,
      dependencies: deps,
      resources: [],
      assignments: [],
      exchangeRates: [],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.activities['t7']!.earlyFinish).toBe('2026-01-13');
    expect(res.activities['t5']!.earlyFinish).toBe('2026-01-15');
    expect(res.activities['succ5']!.earlyStart).toBe('2026-01-18'); // Next working Sunday on 5-day calendar
    expect(res.activities['t7']!.earlyFinish).not.toBe(res.activities['t5']!.earlyFinish);
  });

  it('schedules TT_Rsrc (Resource Dependent) using the primary resource calendar', () => {
    const calendars = makeCalendars();
    const res7d: Resource = {
      id: 'res-7d',
      projectId: PROJECT_ID,
      code: 'R7',
      name: '24/7 Crew',
      nameAr: 'فريق 7 أيام',
      type: 'labor',
      rateUnit: 'day',
      unitLabel: 'day',
      standardRate: 100,
      currency: 'EGP',
      calendarId: 'cal-7d',
    };
    const asg: ResourceAssignment = {
      id: 'asg-1',
      projectId: PROJECT_ID,
      activityId: 'rsrc-act',
      resourceId: 'res-7d',
      plannedUnits: 10,
      actualUnits: 0,
      remainingUnits: 10,
    };
    const acts: Activity[] = [
      // Activity calendarId is null (would inherit 6-day project default) — MUST use primary resource's 7-day calendar!
      makeAct('rsrc-act', 'RD1', 'w-1', { p6ActivityType: 'TT_Rsrc', durationDays: 10, calendarId: null, sortOrder: 1 }),
      // Control TT_Task inheriting 6-day project default (Fri off: Jan 4..8,10..14 -> Finish = 2026-01-14)
      makeAct('task-act', 'TD1', 'w-1', { p6ActivityType: 'TT_Task', durationDays: 10, calendarId: null, sortOrder: 2 }),
    ];

    const res = computeSchedule({
      project: makeProject(),
      calendars,
      wbsNodes: ROOT_WBS,
      activities: acts,
      dependencies: [],
      resources: [res7d],
      assignments: [asg],
      exchangeRates: [],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.activities['rsrc-act']!.earlyFinish).toBe('2026-01-13'); // 7-day resource calendar
    expect(res.activities['task-act']!.earlyFinish).toBe('2026-01-14'); // 6-day project calendar
  });

  it('handles TT_Mile vs TT_FinMile zero-duration milestones and TT_WBS summary spans excluded from DCMA open ends', () => {
    const calendars = makeCalendars();
    const acts: Activity[] = [
      makeAct('ms', 'MS', 'w-1', { p6ActivityType: 'TT_Mile', nodeType: 'milestone', milestoneType: 'start', durationDays: 5, sortOrder: 1 }),
      makeAct('a1', 'A1', 'w-1', { p6ActivityType: 'TT_Task', durationDays: 5, sortOrder: 2 }),
      makeAct('a2', 'A2', 'w-1', { p6ActivityType: 'TT_Task', durationDays: 6, sortOrder: 3 }),
      makeAct('mf', 'MF', 'w-1', { p6ActivityType: 'TT_FinMile', nodeType: 'milestone', milestoneType: 'finish', durationDays: 3, sortOrder: 4 }),
      makeAct('ws', 'WS', 'w-1', { p6ActivityType: 'TT_WBS', nodeType: 'loe', durationDays: 1, sortOrder: 5 }),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: PROJECT_ID, predecessorId: 'ms', successorId: 'a1', type: 'FS', lagDays: 0 },
      { id: 'd2', projectId: PROJECT_ID, predecessorId: 'a1', successorId: 'a2', type: 'FS', lagDays: 0 },
      { id: 'd3', projectId: PROJECT_ID, predecessorId: 'a2', successorId: 'mf', type: 'FS', lagDays: 0 },
    ];
    const bundle: ProjectBundle = {
      project: makeProject(),
      calendars,
      wbsNodes: ROOT_WBS,
      activities: acts,
      dependencies: deps,
      resources: [],
      assignments: [],
      exchangeRates: [],
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
    };
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    // Milestones force 0 duration
    expect(sched.activities['ms']!.earlyStart).toBe('2026-01-04');
    expect(sched.activities['ms']!.earlyFinish).toBe('2026-01-04');
    expect(sched.activities['mf']!.esEpoch).toBe(sched.activities['mf']!.efEpoch);

    // TT_WBS spans earliest start (ms) to latest finish (a2/mf) and is non-critical
    expect(sched.activities['ws']!.esEpoch).toBe(sched.activities['ms']!.esEpoch);
    expect(sched.activities['ws']!.efEpoch).toBe(sched.activities['a2']!.efEpoch);
    expect(sched.activities['ws']!.isCritical).toBe(false);

    // DCMA #1 Logic check must NOT flag TT_WBS as an open end
    const dcma = runDcmaAudit({ bundle, schedule: sched, thresholds: DEFAULT_DCMA_THRESHOLDS });
    const logicCheck = dcma.checks.find((c) => c.id === 'logic' || c.index === 1);
    expect(logicCheck).toBeDefined();
    expect(logicCheck!.offendingItems.some((item) => item.activityId === 'ws')).toBe(false);
  });

  it('round-trips task_type, duration_type, and clndr_id cleanly through .xer export/import', () => {
    const calendars = makeCalendars();
    const acts: Activity[] = [
      makeAct('a1', 'P6-TASK', 'w-1', { p6ActivityType: 'TT_Task', durationType: 'DT_FixedDrtn', calendarId: 'cal-6d', durationDays: 5 }),
      makeAct('a2', 'P6-RSRC', 'w-1', { p6ActivityType: 'TT_Rsrc', durationType: 'DT_FixedDUR2', calendarId: 'cal-7d', durationDays: 8 }),
      makeAct('a3', 'P6-MILE', 'w-1', { p6ActivityType: 'TT_Mile', durationType: 'DT_FixedQty', nodeType: 'milestone', milestoneType: 'start', durationDays: 0 }),
      makeAct('a4', 'P6-FIN', 'w-1', { p6ActivityType: 'TT_FinMile', durationType: 'DT_FixedRate', nodeType: 'milestone', milestoneType: 'finish', durationDays: 0 }),
      makeAct('a5', 'P6-LOE', 'w-1', { p6ActivityType: 'TT_LOE', durationType: 'DT_FixedDrtn', nodeType: 'loe', durationDays: 10 }),
      makeAct('a6', 'P6-WBS', 'w-1', { p6ActivityType: 'TT_WBS', durationType: 'DT_FixedQty', nodeType: 'loe', durationDays: 1 }),
    ];
    const bundle: ProjectBundle = {
      project: makeProject(),
      calendars,
      wbsNodes: ROOT_WBS,
      activities: acts,
      dependencies: [],
      resources: [],
      assignments: [],
      exchangeRates: [],
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
    };
    const xer = exportXer(bundle);
    const parsed = parseXer(xer);
    const byCode = new Map(parsed.bundle.activities.map((a) => [a.activityCode, a]));

    expect(getActivityP6Type(byCode.get('P6-TASK')!)).toBe('TT_Task');
    expect(getActivityDurationType(byCode.get('P6-TASK')!)).toBe('DT_FixedDrtn');

    expect(getActivityP6Type(byCode.get('P6-RSRC')!)).toBe('TT_Rsrc');
    expect(getActivityDurationType(byCode.get('P6-RSRC')!)).toBe('DT_FixedDUR2');

    const rsrcCal = parsed.bundle.calendars.find((c) => c.id === byCode.get('P6-RSRC')!.calendarId);
    expect(rsrcCal?.name).toBe('7-Day Workweek');

    expect(getActivityP6Type(byCode.get('P6-MILE')!)).toBe('TT_Mile');
    expect(getActivityDurationType(byCode.get('P6-MILE')!)).toBe('DT_FixedQty');

    expect(getActivityP6Type(byCode.get('P6-FIN')!)).toBe('TT_FinMile');
    expect(getActivityDurationType(byCode.get('P6-FIN')!)).toBe('DT_FixedRate');

    expect(getActivityP6Type(byCode.get('P6-LOE')!)).toBe('TT_LOE');
    expect(getActivityP6Type(byCode.get('P6-WBS')!)).toBe('TT_WBS');
    expect(getActivityDurationType(byCode.get('P6-WBS')!)).toBe('DT_FixedQty');
  });

  it('v5.2: enforces P6 Start/Finish Milestone single actual dates, smart SS/FF links, CPM/OOS & XER round-trip', () => {
    const startMile = makeAct('ms', 'MS', 'w-1', {
      p6ActivityType: 'TT_Mile',
      nodeType: 'milestone',
      milestoneType: 'start',
      durationDays: 0,
      actualStart: '2026-01-04',
      actualFinish: undefined,
      physicalPercentComplete: 100,
      durationPercentComplete: 100,
      remainingDurationDays: 0,
    });
    const finishMile = makeAct('mf', 'MF', 'w-1', {
      p6ActivityType: 'TT_FinMile',
      nodeType: 'milestone',
      milestoneType: 'finish',
      durationDays: 0,
      actualStart: undefined,
      actualFinish: '2026-01-12',
      physicalPercentComplete: 100,
      durationPercentComplete: 100,
      remainingDurationDays: 0,
    });
    const taskA = makeAct('ta', 'TA', 'w-1', {
      p6ActivityType: 'TT_Task',
      durationDays: 6,
      actualStart: '2026-01-04',
      actualFinish: '2026-01-11',
      physicalPercentComplete: 100,
      durationPercentComplete: 100,
      remainingDurationDays: 0,
    });
    const taskB = makeAct('tb', 'TB', 'w-1', { p6ActivityType: 'TT_Task', durationDays: 5 });

    // 1. Smart default link types
    expect(suggestDefaultLinkType(startMile, taskA)).toBe('SS');
    expect(suggestDefaultLinkType(taskA, startMile)).toBe('SS');
    expect(suggestDefaultLinkType(taskA, finishMile)).toBe('FF');
    expect(suggestDefaultLinkType(finishMile, taskB)).toBe('FF');
    expect(suggestDefaultLinkType(taskA, taskB)).toBe('FS');

    // 2. normalizeMilestoneActuals enforces single-date completion & revert on clear
    const smDone = normalizeMilestoneActuals({ ...startMile, actualFinish: '2026-01-05', physicalPercentComplete: 0 });
    expect(smDone.status).toBe('completed');
    expect(smDone.actualStart).toBe('2026-01-04');
    expect(smDone.actualFinish).toBeUndefined();
    expect(smDone.physicalPercentComplete).toBe(100);

    const smClear = normalizeMilestoneActuals({ ...startMile, actualStart: undefined });
    expect(smClear.status).toBe('not_started');
    expect(smClear.physicalPercentComplete).toBe(0);

    const fmDone = normalizeMilestoneActuals({ ...finishMile, actualStart: '2026-01-05', physicalPercentComplete: 0 });
    expect(fmDone.status).toBe('completed');
    expect(fmDone.actualFinish).toBe('2026-01-12');
    expect(fmDone.actualStart).toBeUndefined();
    expect(fmDone.physicalPercentComplete).toBe(100);

    const fmClear = normalizeMilestoneActuals({ ...finishMile, actualFinish: undefined });
    expect(fmClear.status).toBe('not_started');
    expect(fmClear.physicalPercentComplete).toBe(0);

    // 3. CPM pins TT_Mile at actualStart only and TT_FinMile at actualFinish only (even with Data Date later)
    const calendars = makeCalendars();
    const deps: Dependency[] = [
      { id: 'd1', projectId: PROJECT_ID, predecessorId: 'ms', successorId: 'ta', type: 'SS', lagDays: 0 },
      { id: 'd2', projectId: PROJECT_ID, predecessorId: 'ta', successorId: 'mf', type: 'FF', lagDays: 0 },
    ];
    const bundle: ProjectBundle = {
      project: makeProject({ dataDate: '2026-01-20' }),
      calendars,
      wbsNodes: ROOT_WBS,
      activities: [startMile, taskA, finishMile],
      dependencies: deps,
      resources: [],
      assignments: [],
      exchangeRates: [],
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
    };
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;
    expect(sched.activities['ms']!.earlyStart).toBe('2026-01-04');
    expect(sched.activities['ms']!.earlyFinish).toBe('2026-01-04');
    expect(sched.activities['mf']!.earlyStart).toBe('2026-01-12');
    expect(sched.activities['mf']!.earlyFinish).toBe('2026-01-12');

    // 4. OOS detector triggers ZERO false warnings for single-date completed milestones
    const calEng = new CalendarEngine({
      id: 'cal-6d',
      projectId: PROJECT_ID,
      name: '6-Day',
      nameAr: '6 أيام',
      workingDays: [...CAL_P.SITE_6DAY_FRI_OFF],
      hoursPerDay: 8,
      holidays: [],
      isDefault: true,
    });
    expect(detectOutOfSequence([startMile, taskA, finishMile], deps, calEng, '2026-01-20')).toEqual([]);

    // 5. XER mirrors both act_start_date & act_end_date for P6 23 compatibility, while import normalizes StartPlan's single-date model
    const xer = exportXer(bundle, sched);
    const parsed = parseXer(xer);
    const byCode = new Map(parsed.bundle.activities.map((a) => [a.activityCode, a]));
    expect(byCode.get('MS')!.actualStart).toBe('2026-01-04');
    expect(byCode.get('MS')!.actualFinish).toBeUndefined();
    expect(byCode.get('MF')!.actualStart).toBeUndefined();
    expect(byCode.get('MF')!.actualFinish).toBe('2026-01-12');
  });
});
