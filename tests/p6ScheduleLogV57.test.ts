import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { computeSchedule } from '@/engine/cpm';
import { detectOutOfSequence, summarizeOosCounts } from '@/engine/outOfSequence';
import { buildP6ScheduleLog, countP6HealthIssues } from '@/engine/p6ScheduleLog';
import type { Activity, Dependency, Project, WBSNode, WorkCalendar } from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

const CAL: WorkCalendar = {
  id: 'cal-6d',
  projectId: 'p-v57',
  name: '6-Day',
  nameAr: '6 أيام',
  workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};

const WBS: WBSNode[] = [
  { id: 'w1', projectId: 'p-v57', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false },
];

const PROJECT: Project = {
  id: 'p-v57',
  code: 'P6LOG',
  name: 'P6 F9 Log Test',
  nameAr: 'اختبار سجل F9',
  startDate: '2026-01-03',
  dataDate: '2026-01-20',
  defaultCalendarId: CAL.id,
  baseCurrency: 'EGP',
  activeBaselineId: null,
  eacFormula: 'cpi',
  evBasis: 'physical',
  lagCalendarMode: 'predecessor',
  scheduleLogicMode: 'retained_logic',
  createdAt: '',
  updatedAt: '',
};

function makeAct(id: string, code: string, overrides: Partial<Activity> = {}): Activity {
  return {
    id,
    projectId: 'p-v57',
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

describe('StartPlan v5.7 — Primavera P6 F9 Schedule Log & Active vs Historical OOS', () => {
  it('distinguishes Active vs Historical OOS across FS/SS/FF/SF including FS positive lag & unique activity counts', () => {
    const acts: Activity[] = [
      // Historical pair: both completed with FS+0d overlap -> isHistorical = true
      makeAct('h1', 'H1', { actualStart: '2026-01-03', actualFinish: '2026-01-10', physicalPercentComplete: 100 }),
      makeAct('h2', 'H2', { actualStart: '2026-01-06', actualFinish: '2026-01-12', physicalPercentComplete: 100 }),
      // Historical FS with +3d lag violated (finished Jan 10, succ started Jan 11 -> req Jan 14)
      makeAct('h3', 'H3', { actualStart: '2026-01-11', actualFinish: '2026-01-15', physicalPercentComplete: 100 }),
      // Active pair: pred in progress, succ in progress via FS -> isHistorical = false
      makeAct('a1', 'A1', { actualStart: '2026-01-10', remainingDurationDays: 3, physicalPercentComplete: 40 }),
      makeAct('a2', 'A2', { actualStart: '2026-01-12', remainingDurationDays: 2, physicalPercentComplete: 30 }),
      // Active SS violation: succ started before pred started
      makeAct('s1', 'S1', { actualStart: '2026-01-15', remainingDurationDays: 4, physicalPercentComplete: 20 }),
      // Active SF violation: pred not started, succ finished
      makeAct('sf1', 'SF1', {}),
      makeAct('sf2', 'SF2', { actualStart: '2026-01-05', actualFinish: '2026-01-08', physicalPercentComplete: 100 }),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p-v57', predecessorId: 'h1', successorId: 'h2', type: 'FS', lagDays: 0 },
      { id: 'd2', projectId: 'p-v57', predecessorId: 'h1', successorId: 'h3', type: 'FS', lagDays: 3 },
      { id: 'd3', projectId: 'p-v57', predecessorId: 'a1', successorId: 'a2', type: 'FS', lagDays: 0 },
      { id: 'd4', projectId: 'p-v57', predecessorId: 's1', successorId: 'a2', type: 'SS', lagDays: 0 },
      { id: 'd5', projectId: 'p-v57', predecessorId: 'sf1', successorId: 'sf2', type: 'SF', lagDays: 0 },
    ];

    const eng = new CalendarEngine(CAL);
    const items = detectOutOfSequence(acts, deps, eng, PROJECT.dataDate);
    expect(items.length).toBe(5);

    const byId = new Map(items.map((i) => [i.dependencyId, i]));
    expect(byId.get('d1')!.isHistorical).toBe(true);
    expect(byId.get('d2')!.isHistorical).toBe(true);
    expect(byId.get('d3')!.isHistorical).toBe(false);
    expect(byId.get('d4')!.isHistorical).toBe(false);
    expect(byId.get('d5')!.isHistorical).toBe(false);

    // Unique activity count: A2 has TWO active links (d3 + d4), so total unique activities = 4 (H2, H3, A2, SF2)!
    const counts = summarizeOosCounts(items);
    expect(counts.totalLinks).toBe(5);
    expect(counts.activeLinks).toBe(3);
    expect(counts.historicalLinks).toBe(2);
    expect(counts.totalActivities).toBe(4);
    expect(counts.activeActivities).toBe(2);
    expect(counts.historicalActivities).toBe(2);
  });

  it('computes P6 F9 Schedule Log: All vs Incomplete open ends, invalid milestone links, future actuals, unsatisfied constraints, and critical count', () => {
    const acts: Activity[] = [
      // Completed Start Milestone with NO predecessor (counted in All, NOT Incomplete!)
      makeAct('m-start', 'M-START', { nodeType: 'milestone', p6ActivityType: 'TT_Mile', durationDays: 0, actualStart: '2026-01-03', physicalPercentComplete: 100 }),
      // Incomplete normal task with future actual date > dataDate (2026-01-20)
      makeAct('t1', 'T1', { durationDays: 5, actualStart: '2026-01-25', remainingDurationDays: 3, physicalPercentComplete: 20 }),
      // Start Milestone with invalid FS predecessor from T1
      makeAct('m-bad-start', 'M-BAD-S', { nodeType: 'milestone', p6ActivityType: 'TT_Mile', durationDays: 0 }),
      // Task with unsatisfied CS_MEOB constraint driving negative float
      makeAct('t2', 'T2', { durationDays: 10, constraintType: 'CS_MEOB', constraintDate: '2026-01-15' }),
      // Finish Milestone with NO successor (counted in both All and Incomplete)
      makeAct('m-end', 'M-END', { nodeType: 'milestone', p6ActivityType: 'TT_FinMile', durationDays: 0 }),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p-v57', predecessorId: 'm-start', successorId: 't1', type: 'SS', lagDays: 0 },
      { id: 'd2', projectId: 'p-v57', predecessorId: 't1', successorId: 'm-bad-start', type: 'FS', lagDays: 0 },
      { id: 'd3', projectId: 'p-v57', predecessorId: 'm-bad-start', successorId: 't2', type: 'SS', lagDays: 0 },
      { id: 'd4', projectId: 'p-v57', predecessorId: 't2', successorId: 'm-end', type: 'FF', lagDays: 0 },
    ];
    const bundle: ProjectBundle = {
      project: PROJECT,
      calendars: [CAL],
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
    expect(log.statusCounts).toEqual({ total: 5, notStarted: 3, inProgress: 1, completed: 1 });
    expect(log.withoutPredecessors.all.map((x) => x.activityCode)).toEqual(['M-START']);
    expect(log.withoutPredecessors.incomplete.length).toBe(0);
    expect(log.withoutSuccessors.all.map((x) => x.activityCode)).toEqual(['M-END']);
    expect(log.withoutSuccessors.incomplete.map((x) => x.activityCode)).toEqual(['M-END']);
    expect(log.invalidMilestoneLinks.map((x) => x.activityCode)).toEqual(['M-BAD-S']);
    expect(log.actualDatesAfterDataDate.map((x) => x.activityCode)).toEqual(['T1']);
    expect(log.unsatisfiedConstraints.some((x) => x.activityCode === 'T2')).toBe(true);
    expect(log.criticalActivities.length).toBeGreaterThan(0);

    // Single-truth v5.8 actionable badge count: excludes historical OOS and open ends
    expect(countP6HealthIssues(log)).toBe(
      log.outOfSequence.activeActivities +
        log.invalidMilestoneLinks.length +
        log.actualDatesAfterDataDate.length +
        log.unsatisfiedConstraints.length +
        log.unsatisfiedRelationships.length,
    );
  });
});
