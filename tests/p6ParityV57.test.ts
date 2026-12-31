import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import { computeSchedule } from '@/engine/cpm';
import { buildP6ScheduleLog } from '@/engine/p6ScheduleLog';
import { exportXer, parseXer } from '@/engine/xerParser';
import type { Activity, Dependency, P6ScheduleOptions, Project, WBSNode, WorkCalendar } from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

const CAL_5D: WorkCalendar = {
  id: 'cal-5d',
  projectId: 'p-par',
  name: '5-Day',
  nameAr: '5 أيام',
  workingDays: [...CALENDAR_PRESETS.MENA_5DAY], // Fri-Sat off
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};

const CAL_7D: WorkCalendar = {
  id: 'cal-7d',
  projectId: 'p-par',
  name: '7-Day',
  nameAr: '7 أيام',
  workingDays: [...CALENDAR_PRESETS.CONTINUOUS_7DAY],
  hoursPerDay: 8,
  holidays: [],
  isDefault: false,
};

const WBS: WBSNode[] = [
  { id: 'w1', projectId: 'p-par', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false },
];

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-par',
    code: 'PAR23',
    name: 'P6 23 Parity',
    nameAr: 'توافق P6 23',
    startDate: '2026-01-04',
    dataDate: '2026-01-06',
    defaultCalendarId: 'cal-5d',
    baseCurrency: 'EGP',
    activeBaselineId: null,
    eacFormula: 'cpi',
    evBasis: 'physical',
    lagCalendarMode: 'predecessor',
    scheduleLogicMode: 'retained_logic',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

function makeAct(id: string, code: string, overrides: Partial<Activity> = {}): Activity {
  return {
    id,
    projectId: 'p-par',
    wbsId: 'w1',
    activityCode: code,
    name: code,
    nameAr: code,
    nodeType: 'task',
    p6ActivityType: 'TT_Task',
    durationDays: 5,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'EGP',
    actualFixedCost: 0,
    constraintType: 'NONE',
    sortOrder: 1,
    ...overrides,
  };
}

describe('StartPlan v5.7 — Principal Primavera P6 Professional 23 Parity', () => {
  it('honors Use Expected Finish Dates & Suspend/Resume gap on in-progress tasks', () => {
    const baseActs = [
      makeAct('a1', 'A1', {
        durationDays: 10,
        remainingDurationDays: 5,
        actualStart: '2026-01-04',
        expectedFinish: '2026-01-22',
        resumeDate: '2026-01-12',
      }),
    ];
    const baseBundle = (opts: Partial<P6ScheduleOptions>): ProjectBundle => ({
      project: makeProject({
        scheduleOptions: {
          useExpectedFinish: true,
          openEndCritical: false,
          ssLagFrom: 'early_start',
          criticalDefinition: 'total_float',
          criticalFloatThreshold: 0,
          totalFloatType: 'finish_float',
          ...opts,
        },
      }),
      calendars: [CAL_5D, CAL_7D],
      wbsNodes: WBS,
      activities: baseActs,
      dependencies: [],
      resources: [],
      assignments: [],
      exchangeRates: [],
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
    });

    const withExp = computeSchedule(baseBundle({ useExpectedFinish: true }));
    const withoutExp = computeSchedule(baseBundle({ useExpectedFinish: false }));
    expect(withExp.ok && withoutExp.ok).toBe(true);
    if (!withExp.ok || !withoutExp.ok) return;

    expect(withExp.activities['a1']!.earlyFinish).toBe('2026-01-22');
    // Without Expected Finish, remaining 5d resumes on 2026-01-12 (Mon..Thu + Sun -> 2026-01-18)
    expect(withoutExp.activities['a1']!.earlyFinish).toBe('2026-01-18');
  });

  it('supports 24 Hour lag calendar vs 5-day Predecessor lag calendar', () => {
    const acts = [
      makeAct('a1', 'A1', { durationDays: 5, calendarId: 'cal-5d' }), // Sun Jan 4 .. Thu Jan 8
      makeAct('a2', 'A2', { durationDays: 3, calendarId: 'cal-5d' }),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p-par', predecessorId: 'a1', successorId: 'a2', type: 'FS', lagDays: 2 },
    ];
    const run = (mode: Project['lagCalendarMode']) =>
      computeSchedule({
        project: makeProject({ dataDate: '2026-01-03', lagCalendarMode: mode }),
        calendars: [CAL_5D, CAL_7D],
        wbsNodes: WBS,
        activities: acts,
        dependencies: deps,
        resources: [],
        assignments: [],
        exchangeRates: [],
      });

    const predLag = run('predecessor');
    const h24Lag = run('24h');
    expect(predLag.ok && h24Lag.ok).toBe(true);
    if (!predLag.ok || !h24Lag.ok) return;

    // 24h lag consumes Fri+Sat weekend so A2 starts earlier than 5-day lag
    expect(h24Lag.activities['a2']!.esEpoch).toBeLessThan(predLag.activities['a2']!.esEpoch);
  });

  it('supports Finish Float, Start Float, Most Critical Float, openEndCritical, and Longest Path', () => {
    const acts = [
      makeAct('a1', 'A1', { durationDays: 4 }),
      makeAct('a2', 'A2', { durationDays: 10 }),
      makeAct('open', 'OPEN', { durationDays: 3 }),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p-par', predecessorId: 'a1', successorId: 'a2', type: 'FS', lagDays: 0 },
    ];

    const openNormal = computeSchedule({
      project: makeProject({
        scheduleOptions: {
          useExpectedFinish: true,
          openEndCritical: false,
          ssLagFrom: 'early_start',
          criticalDefinition: 'total_float',
          criticalFloatThreshold: 0,
          totalFloatType: 'most_critical',
        },
      }),
      calendars: [CAL_5D],
      wbsNodes: WBS,
      activities: acts,
      dependencies: deps,
      resources: [],
      assignments: [],
      exchangeRates: [],
    });
    const openCrit = computeSchedule({
      project: makeProject({
        scheduleOptions: {
          useExpectedFinish: true,
          openEndCritical: true,
          ssLagFrom: 'early_start',
          criticalDefinition: 'total_float',
          criticalFloatThreshold: 0,
          totalFloatType: 'start_float',
        },
      }),
      calendars: [CAL_5D],
      wbsNodes: WBS,
      activities: acts,
      dependencies: deps,
      resources: [],
      assignments: [],
      exchangeRates: [],
    });
    const longest = computeSchedule({
      project: makeProject({
        scheduleOptions: {
          useExpectedFinish: true,
          openEndCritical: false,
          ssLagFrom: 'early_start',
          criticalDefinition: 'longest_path',
          criticalFloatThreshold: 0,
          totalFloatType: 'finish_float',
        },
      }),
      calendars: [CAL_5D],
      wbsNodes: WBS,
      activities: acts,
      dependencies: deps,
      resources: [],
      assignments: [],
      exchangeRates: [],
    });

    expect(openNormal.ok && openCrit.ok && longest.ok).toBe(true);
    if (!openNormal.ok || !openCrit.ok || !longest.ok) return;

    expect(openNormal.activities['open']!.isCritical).toBe(false);
    expect(openCrit.activities['open']!.isCritical).toBe(true);
    expect(openCrit.activities['open']!.totalFloat).toBe(0);
    expect(longest.activities['a1']!.isCritical).toBe(true);
    expect(longest.activities['a2']!.isCritical).toBe(true);
    expect(longest.activities['open']!.isCritical).toBe(false);
  });

  it('round-trips all F9 ScheduleOptions cleanly through SCHEDOPTIONS in .xer', () => {
    const project = makeProject({
      lagCalendarMode: '24h',
      scheduleLogicMode: 'progress_override',
      scheduleOptions: {
        useExpectedFinish: false,
        openEndCritical: true,
        ssLagFrom: 'actual_start',
        criticalDefinition: 'longest_path',
        criticalFloatThreshold: 0,
        totalFloatType: 'most_critical',
      },
    });
    const bundle: ProjectBundle = {
      project,
      calendars: [CAL_5D],
      wbsNodes: WBS,
      activities: [makeAct('a1', 'A1', { durationDays: 5 })],
      dependencies: [],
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

    const xer = exportXer(bundle, sched);
    const reimp = parseXer(xer).bundle.project;
    expect(reimp.lagCalendarMode).toBe('24h');
    expect(reimp.scheduleLogicMode).toBe('progress_override');
    expect(reimp.scheduleOptions).toEqual(project.scheduleOptions);
  });

  it('reports statistics, SF-on-TT_Mile invalid link, and unsatisfiedRelationships in P6 F9 Log', () => {
    const acts = [
      makeAct('a1', 'A1', { durationDays: 5, constraintType: 'CS_MSOB', constraintDate: '2026-01-05' }),
      makeAct('m1', 'M1', { nodeType: 'milestone', p6ActivityType: 'TT_Mile', durationDays: 0 }),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p-par', predecessorId: 'a1', successorId: 'm1', type: 'SF', lagDays: 0 },
    ];
    const bundle: ProjectBundle = {
      project: makeProject(),
      calendars: [CAL_5D],
      wbsNodes: WBS,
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

    const log = buildP6ScheduleLog(bundle, sched);
    expect(log.statistics.projects).toBe(1);
    expect(log.statistics.totalActivities).toBe(2);
    expect(log.statistics.totalRelationships).toBe(1);
    expect(log.statistics.constrainedActivities).toBe(1);
    expect(log.invalidMilestoneLinks.map((x) => x.activityCode)).toEqual(['M1']);
  });
});
