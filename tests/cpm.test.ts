import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import { computeSchedule, detectCycle, validateNewDependency } from '@/engine/cpm';
import { buildSeedProjectBundle } from '@/db/seed';
import type { Activity, Dependency, ExchangeRate, Project, WBSNode, WorkCalendar } from '@/types/domain';

const MENA_CAL: WorkCalendar = {
  id: 'cal-mena',
  projectId: 'p1',
  name: 'MENA Sun-Thu',
  nameAr: 'الأحد-الخميس',
  workingDays: [...CALENDAR_PRESETS.MENA_5DAY],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};

const SITE_6DAY_CAL: WorkCalendar = {
  id: 'cal-6d',
  projectId: 'p1',
  name: 'Site Sat-Thu',
  nameAr: 'السبت-الخميس',
  workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
  hoursPerDay: 8,
  holidays: [],
  isDefault: false,
};

const BASE_PROJECT: Project = {
  id: 'p1',
  code: 'TEST-1',
  name: 'Test Project',
  nameAr: 'مشروع تجريبي',
  startDate: '2026-01-04', // Sunday
  dataDate: '2026-01-04',
  defaultCalendarId: 'cal-mena',
  baseCurrency: 'USD',
  activeBaselineId: null,
  eacFormula: 'cpi',
  evBasis: 'physical',
  lagCalendarMode: 'predecessor',
  createdAt: '2026-01-04T00:00:00Z',
  updatedAt: '2026-01-04T00:00:00Z',
};

const USD_RATE: ExchangeRate[] = [
  { id: 'fx-usd', projectId: 'p1', currencyCode: 'USD', rateToBase: 1, updatedAt: '' },
  { id: 'fx-eur', projectId: 'p1', currencyCode: 'EUR', rateToBase: 1.1, updatedAt: '' },
];

function act(
  id: string,
  durationDays: number,
  extra: Partial<Activity> = {},
): Activity {
  return {
    id,
    projectId: 'p1',
    wbsId: 'wbs-1',
    activityCode: id.toUpperCase(),
    name: id,
    nameAr: id,
    nodeType: durationDays === 0 ? 'milestone' : 'task',
    milestoneType: durationDays === 0 ? 'finish' : undefined,
    durationDays,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'USD',
    actualFixedCost: 0,
    constraintType: 'ASAP',
    sortOrder: 1,
    ...extra,
  };
}

function dep(
  id: string,
  predecessorId: string,
  successorId: string,
  type: Dependency['type'],
  lagDays = 0,
): Dependency {
  return { id, projectId: 'p1', predecessorId, successorId, type, lagDays };
}

function runPair(
  durA: number,
  durB: number,
  type: Dependency['type'],
  lagDays: number,
  calendars: WorkCalendar[] = [MENA_CAL],
) {
  const result = computeSchedule({
    project: BASE_PROJECT,
    calendars,
    wbsNodes: [{ id: 'wbs-1', projectId: 'p1', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false }],
    activities: [act('a', durA, { sortOrder: 1 }), act('b', durB, { sortOrder: 2 })],
    dependencies: [dep('d1', 'a', 'b', type, lagDays)],
    resources: [],
    assignments: [],
    exchangeRates: USD_RATE,
  });
  if (!result.ok) throw new Error(result.error.message);
  return result;
}

describe('CPM Engine — All 4 Dependency Types with Lag and Lead', () => {
  it('computes FS with 0 lag, positive lag, and negative lead accurately (skipping Fri-Sat)', () => {
    // A: 5d starting Sun Jan 4 -> Sun..Thu (Jan 4 .. Jan 8)
    const fs0 = runPair(5, 3, 'FS', 0);
    expect(fs0.activities['a']?.earlyStart).toBe('2026-01-04');
    expect(fs0.activities['a']?.earlyFinish).toBe('2026-01-08');
    expect(fs0.activities['b']?.earlyStart).toBe('2026-01-11'); // Sun
    expect(fs0.activities['b']?.earlyFinish).toBe('2026-01-13'); // Tue
    expect(fs0.projectDurationDays).toBe(8);
    expect(fs0.activities['a']?.totalFloat).toBe(0);
    expect(fs0.activities['b']?.totalFloat).toBe(0);

    // FS +2 lag: gap of Sun 11, Mon 12 -> B starts Tue Jan 13 .. Thu Jan 15
    const fsPos = runPair(5, 3, 'FS', 2);
    expect(fsPos.activities['b']?.earlyStart).toBe('2026-01-13');
    expect(fsPos.activities['b']?.earlyFinish).toBe('2026-01-15');
    expect(fsPos.activities['a']?.totalFloat).toBe(0);
    expect(fsPos.activities['a']?.freeFloat).toBe(0);

    // FS -2 lead: overlaps Wed 7, Thu 8 -> B starts Wed Jan 7 .. Sun Jan 11 (skips Fri-Sat)
    const fsNeg = runPair(5, 3, 'FS', -2);
    expect(fsNeg.activities['b']?.earlyStart).toBe('2026-01-07');
    expect(fsNeg.activities['b']?.earlyFinish).toBe('2026-01-11');
    expect(fsNeg.projectDurationDays).toBe(6);
    expect(fsNeg.activities['a']?.totalFloat).toBe(0);
  });

  it('computes SS with 0 lag, positive lag, and negative lead accurately', () => {
    // A: Sun Jan 4 .. Thu Jan 8 (5d)
    const ss0 = runPair(5, 3, 'SS', 0);
    expect(ss0.activities['b']?.earlyStart).toBe('2026-01-04');
    expect(ss0.activities['b']?.earlyFinish).toBe('2026-01-06');
    expect(ss0.activities['b']?.totalFloat).toBe(2);

    // SS +2: B starts Tue Jan 6 .. Thu Jan 8
    const ssPos = runPair(5, 3, 'SS', 2);
    expect(ssPos.activities['b']?.earlyStart).toBe('2026-01-06');
    expect(ssPos.activities['b']?.earlyFinish).toBe('2026-01-08');
    expect(ssPos.activities['a']?.totalFloat).toBe(0);
    expect(ssPos.activities['b']?.totalFloat).toBe(0);

    // SS +4: B starts Thu Jan 8, works Thu 8, Sun 11, Mon 12
    const ssPush = runPair(5, 3, 'SS', 4);
    expect(ssPush.activities['b']?.earlyStart).toBe('2026-01-08');
    expect(ssPush.activities['b']?.earlyFinish).toBe('2026-01-12');
    // A drives B via SS +4, so A has 0 TF
    expect(ssPush.activities['a']?.totalFloat).toBe(0);
  });

  it('computes FF with 0 lag, positive lag, and negative lead accurately', () => {
    // A: Sun Jan 4 .. Thu Jan 8 (5d); B: 3d
    const ff0 = runPair(5, 3, 'FF', 0);
    expect(ff0.activities['b']?.earlyStart).toBe('2026-01-06'); // Tue
    expect(ff0.activities['b']?.earlyFinish).toBe('2026-01-08'); // Thu
    expect(ff0.activities['a']?.totalFloat).toBe(0);
    expect(ff0.activities['b']?.totalFloat).toBe(0);

    // FF +2: B finishes 2 working days after A -> Mon Jan 12 (works Wed 7, Thu 8? No: Thu 8, Sun 11, Mon 12!)
    const ffPos = runPair(5, 3, 'FF', 2);
    expect(ffPos.activities['b']?.earlyFinish).toBe('2026-01-12');
    expect(ffPos.activities['b']?.earlyStart).toBe('2026-01-08');
    expect(ffPos.activities['a']?.totalFloat).toBe(0);

    // FF -2 (lead): B finishes Tue Jan 6 (2 working days before Thu Jan 8 finish)
    const ffNeg = runPair(5, 3, 'FF', -2);
    expect(ffNeg.activities['b']?.earlyStart).toBe('2026-01-04');
    expect(ffNeg.activities['b']?.earlyFinish).toBe('2026-01-06');
  });

  it('computes SF with positive lag and negative lead accurately', () => {
    // A starts Sun Jan 4 (5d); B (3d) SF +5 -> B finishes Thu Jan 8 -> B starts Tue Jan 6
    const sfPos = runPair(5, 3, 'SF', 5);
    expect(sfPos.activities['b']?.earlyStart).toBe('2026-01-06');
    expect(sfPos.activities['b']?.earlyFinish).toBe('2026-01-08');
    expect(sfPos.activities['a']?.totalFloat).toBe(0);
    expect(sfPos.activities['b']?.totalFloat).toBe(0);

    // SF +7 -> B finishes Mon Jan 12 (works Thu 8, Sun 11, Mon 12)
    const sfPush = runPair(5, 3, 'SF', 7);
    expect(sfPush.activities['b']?.earlyStart).toBe('2026-01-08');
    expect(sfPush.activities['b']?.earlyFinish).toBe('2026-01-12');
    expect(sfPush.projectDurationDays).toBe(7);

    // SF +2 clamps at Project Start on forward pass (B needs 3d, can't start before Jan 4)
    const sfLead = runPair(5, 3, 'SF', 2);
    expect(sfLead.activities['b']?.earlyStart).toBe('2026-01-04');
    expect(sfLead.activities['b']?.earlyFinish).toBe('2026-01-06');
  });
});

describe('CPM Engine — Multi-Path Network & Exact ES/EF/LS/LF/TF/FF', () => {
  it('computes exact textbook ES/EF/LS/LF/TF/FF and Critical Path', () => {
    /*
     * Network (all FS 0, Sun-Thu calendar starting 2026-01-04):
     *   A (4d) -> B (6d) -> E (3d)    [Path 1: 4+6+3 = 13d -> CRITICAL]
     *   A (4d) -> C (3d) -> D (2d) -> E (3d) [Path 2: 4+3+2+3 = 12d -> TF=1]
     *   A (4d) -> F (2d) -> E (3d)    [Path 3: 4+2+3 = 9d -> TF=4, FF=4]
     *
     * Notice C has TF=1, FF=0 (because D follows C immediately with no slack),
     * while D has TF=1, FF=1 (because E waits for B).
     */
    const activities: Activity[] = [
      act('a', 4, { sortOrder: 1 }),
      act('b', 6, { sortOrder: 2 }),
      act('c', 3, { sortOrder: 3 }),
      act('d', 2, { sortOrder: 4 }),
      act('e', 3, { sortOrder: 5 }),
      act('f', 2, { sortOrder: 6 }),
    ];
    const dependencies: Dependency[] = [
      dep('ab', 'a', 'b', 'FS', 0),
      dep('be', 'b', 'e', 'FS', 0),
      dep('ac', 'a', 'c', 'FS', 0),
      dep('cd', 'c', 'd', 'FS', 0),
      dep('de', 'd', 'e', 'FS', 0),
      dep('af', 'a', 'f', 'FS', 0),
      dep('fe', 'f', 'e', 'FS', 0),
    ];

    const res = computeSchedule({
      project: BASE_PROJECT,
      calendars: [MENA_CAL],
      wbsNodes: [{ id: 'wbs-1', projectId: 'p1', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false }],
      activities,
      dependencies,
      resources: [],
      assignments: [],
      exchangeRates: USD_RATE,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.projectDurationDays).toBe(13);
    expect(res.criticalActivityIds.sort()).toEqual(['a', 'b', 'e']);

    // A: Sun 4 .. Wed 7 (4d), TF=0, FF=0
    expect(res.activities['a']?.earlyStart).toBe('2026-01-04');
    expect(res.activities['a']?.earlyFinish).toBe('2026-01-07');
    expect(res.activities['a']?.totalFloat).toBe(0);
    expect(res.activities['a']?.freeFloat).toBe(0);

    // B: Thu 8, Sun 11..Thu 15 (6d), TF=0, FF=0
    expect(res.activities['b']?.earlyStart).toBe('2026-01-08');
    expect(res.activities['b']?.earlyFinish).toBe('2026-01-15');
    expect(res.activities['b']?.lateStart).toBe('2026-01-08');
    expect(res.activities['b']?.lateFinish).toBe('2026-01-15');
    expect(res.activities['b']?.totalFloat).toBe(0);
    expect(res.activities['b']?.freeFloat).toBe(0);

    // C: Thu 8, Sun 11, Mon 12 (3d), TF=1, FF=0
    expect(res.activities['c']?.earlyStart).toBe('2026-01-08');
    expect(res.activities['c']?.earlyFinish).toBe('2026-01-12');
    expect(res.activities['c']?.lateStart).toBe('2026-01-11');
    expect(res.activities['c']?.lateFinish).toBe('2026-01-13');
    expect(res.activities['c']?.totalFloat).toBe(1);
    expect(res.activities['c']?.freeFloat).toBe(0);

    // D: Tue 13, Wed 14 (2d), TF=1, FF=1
    expect(res.activities['d']?.earlyStart).toBe('2026-01-13');
    expect(res.activities['d']?.earlyFinish).toBe('2026-01-14');
    expect(res.activities['d']?.totalFloat).toBe(1);
    expect(res.activities['d']?.freeFloat).toBe(1);

    // F: Thu 8, Sun 11 (2d), TF=4, FF=4
    expect(res.activities['f']?.totalFloat).toBe(4);
    expect(res.activities['f']?.freeFloat).toBe(4);

    // E: Sun 18, Mon 19, Tue 20 (3d), TF=0, FF=0
    expect(res.activities['e']?.earlyStart).toBe('2026-01-18');
    expect(res.activities['e']?.earlyFinish).toBe('2026-01-20');
    expect(res.activities['e']?.totalFloat).toBe(0);
    expect(res.activities['e']?.isCritical).toBe(true);

    // Driving links
    expect(res.dependencies['be']?.isDriving).toBe(true);
    expect(res.dependencies['de']?.isDriving).toBe(false);
    expect(res.dependencies['fe']?.isDriving).toBe(false);
  });

  it('skips holidays inside CPM scheduling accurately', () => {
    const calWithHoliday: WorkCalendar = {
      ...MENA_CAL,
      holidays: [{ date: '2026-01-07', name: 'Holiday', nameAr: 'إجازة' }],
    };
    const res = runPair(5, 2, 'FS', 0, [calWithHoliday]);
    // A: Sun 4, Mon 5, Tue 6, [Wed 7 off], Thu 8, [Fri-Sat off], Sun 11 -> 5 working days
    expect(res.activities['a']?.earlyFinish).toBe('2026-01-11');
    // B: Mon 12, Tue 13
    expect(res.activities['b']?.earlyStart).toBe('2026-01-12');
    expect(res.activities['b']?.earlyFinish).toBe('2026-01-13');
    expect(res.projectDurationDays).toBe(7);
  });

  it('handles mixed calendars (6-day site calendar feeding into 5-day MENA calendar)', () => {
    const res = computeSchedule({
      project: BASE_PROJECT,
      calendars: [MENA_CAL, SITE_6DAY_CAL],
      wbsNodes: [{ id: 'wbs-1', projectId: 'p1', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false }],
      activities: [
        act('a', 5, { calendarId: 'cal-6d', sortOrder: 1 }), // Sun 4..Thu 8 (next working day Sat 10)
        act('b', 2, { calendarId: 'cal-mena', sortOrder: 2 }), // Cannot work Sat 10, starts Sun 11..Mon 12
      ],
      dependencies: [dep('d1', 'a', 'b', 'FS', 0)],
      resources: [],
      assignments: [],
      exchangeRates: USD_RATE,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.activities['a']?.earlyFinish).toBe('2026-01-08');
    expect(res.activities['b']?.earlyStart).toBe('2026-01-11');
    // Task A can slip into Saturday Jan 10 without delaying B on Sunday Jan 11 -> +1 day float!
    expect(res.activities['a']?.totalFloat).toBe(1);
    expect(res.activities['b']?.totalFloat).toBe(0);
  });
});

describe('CPM Engine — Circular Dependency Detection', () => {
  it('rejects self-loop dependencies', () => {
    const activities = [act('a', 5, { activityCode: 'A1010' })];
    const err = validateNewDependency(activities, [], dep('self', 'a', 'a', 'FS'));
    expect(err).not.toBeNull();
    expect(err?.cycleActivityCodes).toEqual(['A1010', 'A1010']);
    expect(err?.message).toContain('A1010 → A1010');
  });

  it('rejects multi-node circular dependency and reports exact cycle path', () => {
    const activities = [
      act('a', 3, { activityCode: 'A1010' }),
      act('b', 4, { activityCode: 'A1020' }),
      act('c', 2, { activityCode: 'A1030' }),
      act('d', 5, { activityCode: 'A1040' }),
    ];
    const existing = [
      dep('1', 'a', 'b', 'FS'),
      dep('2', 'b', 'c', 'FS'),
      dep('3', 'a', 'd', 'FS'),
    ];
    expect(detectCycle(activities, existing)).toBeNull();

    const err = validateNewDependency(activities, existing, dep('4', 'c', 'a', 'FS'));
    expect(err).not.toBeNull();
    expect(err?.cycleActivityCodes).toEqual(['A1010', 'A1020', 'A1030', 'A1010']);

    const sched = computeSchedule({
      project: BASE_PROJECT,
      calendars: [MENA_CAL],
      wbsNodes: [],
      activities,
      dependencies: [...existing, dep('4', 'c', 'a', 'FS')],
      resources: [],
      assignments: [],
      exchangeRates: USD_RATE,
    });
    expect(sched.ok).toBe(false);
    if (!sched.ok) {
      expect(sched.error.message).toContain('A1010');
      expect(sched.error.message).toContain('A1030');
    }
  });
});

describe('CPM Engine — WBS Multi-Level Rollup & Seed Project', () => {
  it('rolls up nested WBS dates, duration, weighted % complete, and multi-currency costs', () => {
    const wbsNodes: WBSNode[] = [
      { id: 'root', projectId: 'p1', parentId: null, code: '1', name: 'Project', nameAr: 'المشروع', sortOrder: 1, isCollapsed: false },
      { id: 'child', projectId: 'p1', parentId: 'root', code: '1.1', name: 'Subphase', nameAr: 'مرحلة فرعية', sortOrder: 2, isCollapsed: false },
    ];
    const activities: Activity[] = [
      act('a', 5, { wbsId: 'child', fixedCost: 1000, fixedCostCurrency: 'USD', physicalPercentComplete: 100, durationPercentComplete: 100, actualFixedCost: 1000, sortOrder: 1 }),
      act('b', 5, { wbsId: 'child', fixedCost: 1000, fixedCostCurrency: 'EUR', physicalPercentComplete: 0, durationPercentComplete: 0, sortOrder: 2 }), // 1100 USD
    ];
    const res = computeSchedule({
      project: BASE_PROJECT,
      calendars: [MENA_CAL],
      wbsNodes,
      activities,
      dependencies: [dep('ab', 'a', 'b', 'FS', 0)],
      resources: [],
      assignments: [],
      exchangeRates: USD_RATE,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const rootRollup = res.wbsRollups['root']!;
    expect(rootRollup.durationDays).toBe(10);
    expect(rootRollup.plannedCostBase).toBeCloseTo(2100, 2);
    expect(rootRollup.actualCostBase).toBeCloseTo(1000, 2);
    expect(rootRollup.durationPercentComplete).toBeCloseTo(50, 2);
    // Cost-weighted physical %: (1000 * 100 + 1100 * 0) / 2100 = 47.619%
    expect(rootRollup.physicalPercentComplete).toBeCloseTo((1000 / 2100) * 100, 2);
    expect(rootRollup.isCritical).toBe(true);
  });

  it('schedules the complete Commercial Building seed project with zero cycles', () => {
    const seed = buildSeedProjectBundle();
    const res = computeSchedule({
      project: seed.project,
      calendars: seed.calendars,
      wbsNodes: seed.wbsNodes,
      activities: seed.activities,
      dependencies: seed.dependencies,
      resources: seed.resources,
      assignments: seed.assignments,
      exchangeRates: seed.exchangeRates,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.projectStart).toBe('2026-01-04');
    expect(res.projectDurationDays).toBeGreaterThan(100);
    expect(res.criticalActivityIds.length).toBeGreaterThan(10);
    // Project Handover milestone finishes at project finish and sits on the Critical Path
    expect(res.activities['act-7030']?.isCritical).toBe(true);
    expect(res.activities['act-7030']?.earlyFinish).toBe(res.projectFinish);
    // Superstructure tasks sit on the Critical Path
    expect(res.activities['act-3020']?.isCritical).toBe(true);
    // Upstream 5-day tasks feeding 6-day excavation exhibit genuine multi-calendar +1d float
    expect(res.activities['act-1000']?.totalFloat).toBe(1);

    // Every WBS phase rolled up costs and valid date ranges
    let totalCost = 0;
    for (const wbs of seed.wbsNodes) {
      const r = res.wbsRollups[wbs.id]!;
      expect(r.activityCount).toBeGreaterThan(0);
      expect(r.durationDays).toBeGreaterThan(0);
      totalCost += r.plannedCostBase;
    }
    expect(totalCost).toBeGreaterThan(500_000);
  });
});

describe('CPM Engine — Driving vs Non-Driving Relationship Detection', () => {
  it('flags tight FS/SS links as driving and loose FS/FF links as non-driving with drivingDependencyIds synced', () => {
    const res = computeSchedule({
      project: BASE_PROJECT,
      calendars: [MENA_CAL],
      wbsNodes: [],
      activities: [
        act('a', 6, { sortOrder: 1 }), // Sun 4..Sun 11 (ES=Jan4, EF=Jan12)
        act('b', 3, { sortOrder: 2 }), // Sun 4..Tue 6 (ES=Jan4, EF=Jan7)
        act('c', 4, { sortOrder: 3 }), // Driven by A->C (SS+3 -> Jan7) and A->C (FF+0 -> EF Jan12 => ES Jan6), so SS+3 wins!
        act('d', 2, { sortOrder: 4 }), // Driven tightly by C->D (FS+0), loosely by B->D (FS+0)
      ],
      dependencies: [
        dep('a-c-ss', 'a', 'c', 'SS', 3),
        dep('a-c-ff', 'a', 'c', 'FF', 0),
        dep('c-d-fs', 'c', 'd', 'FS', 0),
        dep('b-d-fs', 'b', 'd', 'FS', 0),
      ],
      resources: [],
      assignments: [],
      exchangeRates: USD_RATE,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // A -> C: SS+3 drives C's ES; FF+0 has slack because C finishes 1d after A
    expect(res.dependencies['a-c-ss']?.isDriving).toBe(true);
    expect(res.drivingDependencyIds.has('a-c-ss')).toBe(true);
    expect(res.dependencies['a-c-ff']?.isDriving).toBe(false);
    expect(res.drivingDependencyIds.has('a-c-ff')).toBe(false);

    // C -> D drives D; B -> D has positive slack (non-driving)
    expect(res.dependencies['c-d-fs']?.isDriving).toBe(true);
    expect(res.drivingDependencyIds.has('c-d-fs')).toBe(true);
    expect(res.dependencies['b-d-fs']?.isDriving).toBe(false);
    expect(res.drivingDependencyIds.has('b-d-fs')).toBe(false);
  });

  it('clears isDriving for completed successors and bypassed links under progress_override', () => {
    const projectOverride = {
      ...BASE_PROJECT,
      dataDate: '2026-01-11',
      scheduleLogicMode: 'progress_override' as const,
    };

    const res = computeSchedule({
      project: projectOverride,
      calendars: [MENA_CAL],
      wbsNodes: [],
      activities: [
        act('p1', 10, { sortOrder: 1 }), // unfinished
        act('s-inprog', 4, { sortOrder: 2, actualStart: '2026-01-06', remainingDurationDays: 2, durationPercentComplete: 50 }),
        act('s-done', 3, { sortOrder: 3, actualStart: '2026-01-04', actualFinish: '2026-01-06', durationPercentComplete: 100, physicalPercentComplete: 100 }),
      ],
      dependencies: [
        dep('d-inprog', 'p1', 's-inprog', 'FS', 0),
        dep('d-done', 'p1', 's-done', 'FS', 0),
      ],
      resources: [],
      assignments: [],
      exchangeRates: USD_RATE,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // Progress Override bypasses p1 -> s-inprog; s-done is completed
    expect(res.dependencies['d-inprog']?.isDriving).toBe(false);
    expect(res.drivingDependencyIds.has('d-inprog')).toBe(false);
    expect(res.dependencies['d-done']?.isDriving).toBe(false);
    expect(res.drivingDependencyIds.has('d-done')).toBe(false);
  });
});

describe('CPM Engine — P6 Reschedule (F9) Data Date, Remaining Duration & Completed Pinning', () => {
  it('advances unstarted work to Data Date, preserves completed actuals, schedules in-progress by remDur, and propagates delays on F9', () => {
    const baseBundle = {
      project: { ...BASE_PROJECT, startDate: '2026-01-04', dataDate: '2026-01-08', scheduleLogicMode: 'retained_logic' as const },
      calendars: [MENA_CAL],
      wbsNodes: [],
      activities: [
        act('done', 4, { sortOrder: 1, actualStart: '2026-01-04', actualFinish: '2026-01-07', durationPercentComplete: 100, physicalPercentComplete: 100 }),
        act('ip', 10, { sortOrder: 2, actualStart: '2026-01-04', remainingDurationDays: 3, durationPercentComplete: 70 }),
        act('crit-ns', 5, { sortOrder: 3 }),
        act('float-ns', 2, { sortOrder: 4 }),
      ],
      dependencies: [
        dep('d1', 'done', 'ip', 'FS', 0),
        dep('d2', 'ip', 'crit-ns', 'FS', 0),
        dep('d3', 'done', 'float-ns', 'FS', 0),
      ],
      resources: [],
      assignments: [],
      exchangeRates: USD_RATE,
    };

    const before = computeSchedule(baseBundle);
    expect(before.ok).toBe(true);
    if (!before.ok) return;

    // Completed stays pinned to actual dates; unstarted starts >= Data Date; in-progress uses remDur=3 after 2026-01-08
    expect(before.activities['done']?.earlyStart).toBe('2026-01-04');
    expect(before.activities['done']?.earlyFinish).toBe('2026-01-07');
    expect(before.activities['ip']?.earlyStart).toBe('2026-01-04');
    expect(before.activities['ip']?.earlyFinish).toBe('2026-01-13'); // Sun 11, Mon 12, Tue 13
    expect(before.activities['float-ns']?.earlyStart).toBe('2026-01-08'); // clamped to Data Date
    expect(before.activities['crit-ns']?.earlyStart).toBe('2026-01-14');
    expect(before.projectFinish).toBe('2026-01-20'); // 5d: Wed 14, Thu 15, Sun 18, Mon 19, Tue 20

    // Simulate batch edits (Auto-Schedule OFF): advance Data Date by +1 week, delay critical & non-critical tasks
    const f9Bundle = {
      ...baseBundle,
      project: { ...baseBundle.project, dataDate: '2026-01-15' },
      activities: baseBundle.activities.map((a) => {
        if (a.id === 'crit-ns') return { ...a, durationDays: 8 }; // +3d critical delay
        if (a.id === 'float-ns') return { ...a, durationDays: 4 }; // +2d non-critical delay
        return a;
      }),
    };

    const after = computeSchedule(f9Bundle);
    expect(after.ok).toBe(true);
    if (!after.ok) return;

    // Completed task STILL pinned after advancing Data Date!
    expect(after.activities['done']?.earlyFinish).toBe('2026-01-07');
    // Unstarted task follows new Data Date (2026-01-15)
    expect(after.activities['float-ns']?.earlyStart).toBe('2026-01-15');
    // In-progress task's remDur=3 now runs after 2026-01-15 (Sun 18, Mon 19, Tue 20)
    expect(after.activities['ip']?.earlyFinish).toBe('2026-01-20');
    // Project Finish genuinely slips past 2026-01-20
    expect(after.projectFinish > before.projectFinish).toBe(true);
    expect(after.projectFinish).toBe('2026-02-01');
  });

  it('rolls up WBS actualStart, actualFinish (all-completed rule), status, AD, RD, and incomplete critical flag', () => {
    const wbsNodes: WBSNode[] = [
      { id: 'w-done', projectId: 'p1', parentId: null, code: '1', name: 'Done Phase', nameAr: 'مرحلة مكتملة', sortOrder: 10, isCollapsed: false },
      { id: 'w-ip', projectId: 'p1', parentId: null, code: '2', name: 'Active Phase', nameAr: 'مرحلة جارية', sortOrder: 20, isCollapsed: false },
      { id: 'w-ns', projectId: 'p1', parentId: null, code: '3', name: 'Future Phase', nameAr: 'مرحلة قادمة', sortOrder: 30, isCollapsed: false },
    ];
    const activities: Activity[] = [
      act('d1', 3, { wbsId: 'w-done', sortOrder: 1, actualStart: '2026-01-04', actualFinish: '2026-01-06', durationPercentComplete: 100, physicalPercentComplete: 100 }),
      act('d2', 2, { wbsId: 'w-done', sortOrder: 2, actualStart: '2026-01-07', actualFinish: '2026-01-08', durationPercentComplete: 100, physicalPercentComplete: 100 }),
      act('i1', 4, { wbsId: 'w-ip', sortOrder: 3, actualStart: '2026-01-04', actualFinish: '2026-01-07', durationPercentComplete: 100, physicalPercentComplete: 100 }),
      act('i2', 6, { wbsId: 'w-ip', sortOrder: 4 }), // incomplete!
      act('n1', 5, { wbsId: 'w-ns', sortOrder: 5 }),
    ];
    const res = computeSchedule({
      project: { ...BASE_PROJECT, startDate: '2026-01-04', dataDate: '2026-01-08' },
      calendars: [MENA_CAL],
      wbsNodes,
      activities,
      dependencies: [
        dep('l1', 'd1', 'd2', 'FS', 0),
        dep('l2', 'i1', 'i2', 'FS', 0),
      ],
      resources: [],
      assignments: [],
      exchangeRates: USD_RATE,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // Fully completed WBS: earliest AS, latest AF, status completed, RD=0, critical=false
    const rDone = res.wbsRollups['w-done']!;
    expect(rDone.actualStart).toBe('2026-01-04');
    expect(rDone.actualFinish).toBe('2026-01-08');
    expect(rDone.status).toBe('completed');
    expect(rDone.remainingDurationDays).toBe(0);
    expect(rDone.isCritical).toBe(false);

    // Mixed WBS (1 done, 1 incomplete): earliest AS, AF MUST be null, status in_progress, RD > 0
    const rIp = res.wbsRollups['w-ip']!;
    expect(rIp.actualStart).toBe('2026-01-04');
    expect(rIp.actualFinish).toBeNull();
    expect(rIp.status).toBe('in_progress');
    expect(rIp.remainingDurationDays).toBeGreaterThan(0);

    // Unstarted WBS: AS/AF null, status not_started
    const rNs = res.wbsRollups['w-ns']!;
    expect(rNs.actualStart).toBeNull();
    expect(rNs.actualFinish).toBeNull();
    expect(rNs.status).toBe('not_started');
  });
});

describe('CPM Regression Tests — Duration & Lag Cascading (v3.2.2)', () => {
  const ROOT_WBS: WBSNode[] = [
    { id: 'wbs-1', projectId: 'p1', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false },
  ];

  const runChain = (
    acts: Activity[],
    deps: Dependency[],
    extraProj: Partial<Project> = {},
    mode?: Project['scheduleLogicMode'],
  ) => {
    const res = computeSchedule({
      project: { ...BASE_PROJECT, ...extraProj },
      calendars: [MENA_CAL],
      wbsNodes: ROOT_WBS,
      activities: acts,
      dependencies: deps,
      resources: [],
      assignments: [],
      exchangeRates: USD_RATE,
      mode,
    });
    if (!res.ok) throw new Error(res.error.message);
    return res;
  };

  it('cascades A.durationDays increase down FS chain A -> B -> C and updates WBS rollup', () => {
    const base = runChain(
      [act('a', 5, { sortOrder: 1 }), act('b', 4, { sortOrder: 2 }), act('c', 3, { sortOrder: 3 })],
      [dep('d1', 'a', 'b', 'FS', 0), dep('d2', 'b', 'c', 'FS', 0)],
    );
    // A: Sun Jan 4..Thu Jan 8 (5d), B: Sun Jan 11..Wed Jan 14 (4d), C: Thu Jan 15..Mon Jan 19 (3d)
    expect(base.activities['a']?.earlyFinish).toBe('2026-01-08');
    expect(base.activities['b']?.earlyStart).toBe('2026-01-11');
    expect(base.activities['c']?.earlyFinish).toBe('2026-01-19');
    expect(base.wbsRollups['wbs-1']?.durationDays).toBe(12);

    // Increase A from 5d to 8d (+3 working days)
    const after = runChain(
      [act('a', 8, { sortOrder: 1 }), act('b', 4, { sortOrder: 2 }), act('c', 3, { sortOrder: 3 })],
      [dep('d1', 'a', 'b', 'FS', 0), dep('d2', 'b', 'c', 'FS', 0)],
    );
    expect(after.activities['a']?.earlyFinish).toBe('2026-01-13'); // Tue
    expect(after.activities['b']?.earlyStart).toBe('2026-01-14'); // Wed
    expect(after.activities['b']?.earlyFinish).toBe('2026-01-19'); // Mon (skips Fri-Sat)
    expect(after.activities['c']?.earlyStart).toBe('2026-01-20'); // Tue
    expect(after.activities['c']?.earlyFinish).toBe('2026-01-22'); // Thu
    expect(after.projectDurationDays).toBe(15);
    expect(after.wbsRollups['wbs-1']?.durationDays).toBe(15);
    expect(after.wbsRollups['wbs-1']?.earlyFinish).toBe('2026-01-22');
  });

  it('shifts FS chain A ->(lag) B -> C accurately for lag 0, +3, +5, and -2', () => {
    const acts = [
      act('a', 5, { sortOrder: 1 }),
      act('b', 4, { sortOrder: 2 }),
      act('c', 2, { sortOrder: 3 }),
    ];

    const l0 = runChain(acts, [dep('d1', 'a', 'b', 'FS', 0), dep('d2', 'b', 'c', 'FS', 0)]);
    const l3 = runChain(acts, [dep('d1', 'a', 'b', 'FS', 3), dep('d2', 'b', 'c', 'FS', 0)]);
    const l5 = runChain(acts, [dep('d1', 'a', 'b', 'FS', 5), dep('d2', 'b', 'c', 'FS', 0)]);
    const lm2 = runChain(acts, [dep('d1', 'a', 'b', 'FS', -2), dep('d2', 'b', 'c', 'FS', 0)]);

    // Lag 0: B starts Sun Jan 11, C finishes Wed Jan 18
    expect(l0.activities['b']?.earlyStart).toBe('2026-01-11');
    // Lag +3: B starts Wed Jan 14 (3 work days gap: Sun, Mon, Tue)
    expect(l3.activities['b']?.earlyStart).toBe('2026-01-14');
    expect(l3.projectDurationDays).toBe(l0.projectDurationDays + 3);
    // Lag +5: B starts Sun Jan 18 (+2 more working days after lag +3)
    expect(l5.activities['b']?.earlyStart).toBe('2026-01-18');
    expect(l5.projectDurationDays).toBe(l0.projectDurationDays + 5);
    // Lead -2: B starts Wed Jan 7 (2 working days earlier than Sun Jan 11)
    expect(lm2.activities['b']?.earlyStart).toBe('2026-01-07');
    expect(lm2.projectDurationDays).toBe(l0.projectDurationDays - 2);
  });

  it('shifts SS, FF, and SF links accurately with positive and negative lagDays', () => {
    // SS: A (5d), B (4d)
    const ss0 = runPair(5, 4, 'SS', 0);
    const ss3 = runPair(5, 4, 'SS', 3);
    const ssm2 = runPair(8, 4, 'SS', -2); // pinned at project start floor if earlier than start
    expect(ss0.activities['b']?.earlyStart).toBe('2026-01-04');
    expect(ss3.activities['b']?.earlyStart).toBe('2026-01-07'); // Wed (+3 working days)
    expect(ssm2.activities['b']?.earlyStart).toBe('2026-01-04');

    // SS with negative lag when A starts after floor via predecessor P (5d)
    const baseActs = [act('p', 5, { sortOrder: 1 }), act('a', 5, { sortOrder: 2 }), act('b', 3, { sortOrder: 3 })];
    const ssLead = runChain(baseActs, [dep('d0', 'p', 'a', 'FS', 0), dep('d1', 'a', 'b', 'SS', -2)]);
    expect(ssLead.activities['a']?.earlyStart).toBe('2026-01-11'); // Sun
    expect(ssLead.activities['b']?.earlyStart).toBe('2026-01-07'); // Wed (-2 work days)

    // FF: A (5d: Jan 4..8), B (3d)
    const ff0 = runPair(5, 3, 'FF', 0);
    const ff3 = runPair(5, 3, 'FF', 3);
    const ffm2 = runPair(5, 3, 'FF', -2);
    expect(ff0.activities['b']?.earlyFinish).toBe('2026-01-08');
    expect(ff3.activities['b']?.earlyFinish).toBe('2026-01-13'); // +3 work days (Sun, Mon, Tue)
    expect(ffm2.activities['b']?.earlyFinish).toBe('2026-01-06'); // -2 work days (Tue)

    // SF: A (5d: starts Sun Jan 4), B (3d)
    const sf6 = runPair(5, 3, 'SF', 6);
    const sf8 = runPair(5, 3, 'SF', 8);
    expect(sf6.activities['b']?.earlyFinish).toBe('2026-01-11'); // 6th work day from Jan 4
    expect(sf8.activities['b']?.earlyFinish).toBe('2026-01-13'); // +2 work days
  });

  it('cascades in-progress predecessor remainingDurationDays changes under both retained_logic and progress_override', () => {
    const makeActs = (remA: number): Activity[] => [
      act('a', 10, {
        sortOrder: 1,
        actualStart: '2026-01-04',
        remainingDurationDays: remA,
        durationPercentComplete: Math.round((1 - remA / 10) * 100),
        physicalPercentComplete: Math.round((1 - remA / 10) * 100),
      }),
      act('b', 4, { sortOrder: 2 }), // not_started successor
    ];
    const deps = [dep('d1', 'a', 'b', 'FS', 0)];
    const ddProj = { dataDate: '2026-01-06' }; // Tue; remFloor = Wed Jan 7

    for (const mode of ['retained_logic', 'progress_override'] as const) {
      const r4 = runChain(makeActs(4), deps, ddProj, mode);
      const r7 = runChain(makeActs(7), deps, ddProj, mode);
      // remA=4 from Wed Jan 7 -> Wed(7), Thu(8), Sun(11), Mon(12) => B starts Tue Jan 13
      expect(r4.activities['a']?.earlyFinish).toBe('2026-01-12');
      expect(r4.activities['b']?.earlyStart).toBe('2026-01-13');
      // remA=7 (+3 working days) -> A finishes Sun Jan 18 (Wait: +3 after Mon 12: Tue 13, Wed 14, Thu 15!)
      expect(r7.activities['a']?.earlyFinish).toBe('2026-01-15');
      expect(r7.activities['b']?.earlyStart).toBe('2026-01-18');
      expect(r7.projectDurationDays - r4.projectDurationDays).toBe(3);
    }
  });

  it('rolls up minimum Total Float across non-completed, non-LOE descendants (including negative float from FNLT constraint with no baseline)', () => {
    const wbsNodes: WBSNode[] = [
      { id: 'w-root', projectId: 'p1', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false },
      { id: 'w-child', projectId: 'p1', parentId: 'w-root', code: '1.1', name: 'Child', nameAr: 'فرعي', sortOrder: 2, isCollapsed: false },
    ];
    const acts: Activity[] = [
      // Longer normal task with TF = 0 finishing later (Jan 22)
      act('long', 15, { wbsId: 'w-child', sortOrder: 1 }),
      // Constrained task finishing earlier (Jan 18) with FNLT 2026-01-04 => negative TF = -10 working days!
      act('neg', 11, {
        wbsId: 'w-child',
        sortOrder: 2,
        constraintType: 'FNLT',
        constraintDate: '2026-01-04',
      }),
      // Completed task whose negative TF must be ignored by parent WBS rollup
      act('done', 2, {
        wbsId: 'w-child',
        sortOrder: 3,
        actualStart: '2026-01-04',
        actualFinish: '2026-01-05',
        constraintType: 'FNLT',
        constraintDate: '2025-12-01',
      }),
      // LOE task (must be ignored by WBS TF rollup)
      act('loe1', 1, { wbsId: 'w-child', sortOrder: 4, nodeType: 'loe' }),
    ];

    const res = computeSchedule({
      project: { ...BASE_PROJECT, activeBaselineId: null },
      calendars: [MENA_CAL],
      wbsNodes,
      activities: acts,
      dependencies: [],
      resources: [],
      assignments: [],
      exchangeRates: USD_RATE,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const negTf = res.activities['neg']!.totalFloat;
    expect(negTf).toBe(-10);
    expect(res.activities['long']!.totalFloat).toBe(0);
    // Parent & child WBS MUST roll up -10 (NOT 0 from maxEF/maxLF, and NOT done task's float!)
    expect(res.wbsRollups['w-child']!.totalFloat).toBe(-10);
    expect(res.wbsRollups['w-root']!.totalFloat).toBe(-10);
    expect(res.wbsRollups['w-child']!.isCritical).toBe(true);
    expect(res.wbsRollups['w-root']!.isCritical).toBe(true);
  });
});
