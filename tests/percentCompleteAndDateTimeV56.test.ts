import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import { buildColumnFormatContext, formatActivityCell } from '@/engine/columnDefs';
import { computeSchedule } from '@/engine/cpm';
import { computeEvm } from '@/engine/evm';
import { exportXer, parseXer } from '@/engine/xerParser';
import { computeActivityPercentCompletes } from '@/utils/activityDetails';
import type {
  Activity,
  ExchangeRate,
  Project,
  Resource,
  ResourceAssignment,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ActivityStep } from '@/types/steps';

const CAL: WorkCalendar = {
  id: 'cal-6d',
  projectId: 'p-v56',
  name: '6-Day Workweek',
  nameAr: '6 أيام عمل',
  workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};

const FX: ExchangeRate[] = [
  { id: 'fx-egp', projectId: 'p-v56', currencyCode: 'EGP', rateToBase: 1, updatedAt: '' },
];

const WBS: WBSNode[] = [
  { id: 'w1', projectId: 'p-v56', parentId: null, code: '1', name: 'Substructure', nameAr: 'الأساسات', sortOrder: 1, isCollapsed: false },
];

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-v56',
    code: 'V56',
    name: 'P6 Parity v5.6',
    nameAr: 'توافق P6 الإصدار 5.6',
    startDate: '2026-01-03',
    dataDate: '2026-01-10',
    defaultCalendarId: CAL.id,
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

describe('StartPlan v5.6 — P6 % Complete Type Parity & DateTimeInput 12h Clipping Fix', () => {
  it('strictly decouples Physical % from Duration % / Remaining Duration (Activity 1369 scenario)', () => {
    // Original = 2d, Actual = 3d, Remaining = 1d -> Duration % = 50%
    // Physical % = 20% independently!
    const act1369: Activity = {
      id: 'a-1369',
      projectId: 'p-v56',
      wbsId: 'w1',
      activityCode: '1369',
      name: 'RC Strip Footing Formwork - Wall 2',
      nameAr: 'نجارة قواعد شريطية - حائط 2',
      nodeType: 'task',
      p6ActivityType: 'TT_Task',
      percentCompleteType: 'CP_Phys',
      durationDays: 2,
      remainingDurationDays: 1,
      calendarId: null,
      durationPercentComplete: 50,
      physicalPercentComplete: 20,
      actualStart: '2026-01-03',
      fixedCost: 0,
      fixedCostCurrency: 'EGP',
      actualFixedCost: 0,
      constraintType: 'NONE',
      sortOrder: 1,
    };

    const physMode = computeActivityPercentCompletes(act1369);
    expect(physMode.type).toBe('CP_Phys');
    expect(physMode.durationPct).toBe(50);
    expect(physMode.physicalPct).toBe(20);
    expect(physMode.activityPct).toBe(20);

    // Same activity with Physical % raised to 85% while Remaining stays 1d (Duration % stays 50%)
    const phys85 = computeActivityPercentCompletes({ ...act1369, physicalPercentComplete: 85 });
    expect(phys85.durationPct).toBe(50);
    expect(phys85.physicalPct).toBe(85);
    expect(phys85.activityPct).toBe(85);

    // Switching % Complete Type to Duration switches Activity % to 50% without erasing Physical %
    const drtnMode = computeActivityPercentCompletes({ ...act1369, percentCompleteType: 'CP_Drtn' });
    expect(drtnMode.activityPct).toBe(50);
    expect(drtnMode.physicalPct).toBe(20);

    // Not-started forces 0% across all metrics in Status tab UI; Completed forces 100%
    const notStarted = computeActivityPercentCompletes(
      { ...act1369, actualStart: undefined, actualFinish: undefined },
      { strictNotStartedZero: true },
    );
    expect(notStarted.durationPct).toBe(0);
    expect(notStarted.physicalPct).toBe(0);
    expect(notStarted.unitsPct).toBe(0);
    expect(notStarted.activityPct).toBe(0);

    const completed = computeActivityPercentCompletes({ ...act1369, actualFinish: '2026-01-07', remainingDurationDays: 0 });
    expect(completed.durationPct).toBe(100);
    expect(completed.physicalPct).toBe(100);
    expect(completed.unitsPct).toBe(100);
    expect(completed.activityPct).toBe(100);

    // Safe legacy migration: missing physicalPercentComplete falls back to legacy percentComplete without NaN
    const legacy = computeActivityPercentCompletes({
      ...act1369,
      physicalPercentComplete: Number.NaN,
      percentComplete: 35,
    });
    expect(legacy.physicalPct).toBe(35);
    expect(legacy.activityPct).toBe(35);
  });

  it('computes EVM Earned Value (EV) from each activity\'s own % Complete Type (CP_Phys / CP_Drtn / CP_Units)', () => {
    const project = makeProject();
    const resources: Resource[] = [
      { id: 'r1', projectId: 'p-v56', code: 'L1', name: 'Crew', nameAr: 'طاقم', type: 'labor', rateUnit: 'unit', unitLabel: 'hr', standardRate: 100, currency: 'EGP' },
    ];
    const activities: Activity[] = [
      // CP_Phys: BAC = 10,000, Dur% = 50%, Phys% = 20%, Units% = 80% -> EV MUST be 2,000!
      {
        id: 'a-phys',
        projectId: 'p-v56',
        wbsId: 'w1',
        activityCode: 'P1',
        name: 'Phys Task',
        nameAr: 'فعلي',
        nodeType: 'task',
        p6ActivityType: 'TT_Task',
        percentCompleteType: 'CP_Phys',
        durationDays: 2,
        remainingDurationDays: 1,
        calendarId: null,
        durationPercentComplete: 50,
        physicalPercentComplete: 20,
        actualStart: '2026-01-03',
        fixedCost: 0,
        fixedCostCurrency: 'EGP',
        actualFixedCost: 0,
        constraintType: 'NONE',
        sortOrder: 1,
      },
      // CP_Drtn: BAC = 10,000, Dur% = 50%, Phys% = 20% -> EV MUST be 5,000!
      {
        id: 'a-drtn',
        projectId: 'p-v56',
        wbsId: 'w1',
        activityCode: 'D1',
        name: 'Drtn Task',
        nameAr: 'مدة',
        nodeType: 'task',
        p6ActivityType: 'TT_Task',
        percentCompleteType: 'CP_Drtn',
        durationDays: 4,
        remainingDurationDays: 2,
        calendarId: null,
        durationPercentComplete: 50,
        physicalPercentComplete: 20,
        actualStart: '2026-01-03',
        fixedCost: 0,
        fixedCostCurrency: 'EGP',
        actualFixedCost: 0,
        constraintType: 'NONE',
        sortOrder: 2,
      },
      // CP_Units: BAC = 10,000, actualUnits = 75, remainingUnits = 25 -> Units% = 75% -> EV MUST be 7,500!
      {
        id: 'a-units',
        projectId: 'p-v56',
        wbsId: 'w1',
        activityCode: 'U1',
        name: 'Units Task',
        nameAr: 'وحدات',
        nodeType: 'task',
        p6ActivityType: 'TT_Task',
        percentCompleteType: 'CP_Units',
        durationDays: 4,
        remainingDurationDays: 3,
        calendarId: null,
        durationPercentComplete: 25,
        physicalPercentComplete: 10,
        actualStart: '2026-01-03',
        fixedCost: 0,
        fixedCostCurrency: 'EGP',
        actualFixedCost: 0,
        constraintType: 'NONE',
        sortOrder: 3,
      },
    ];
    const assignments: ResourceAssignment[] = [
      { id: 'asg-p', projectId: 'p-v56', activityId: 'a-phys', resourceId: 'r1', plannedUnits: 100, actualUnits: 80, remainingUnits: 20 },
      { id: 'asg-d', projectId: 'p-v56', activityId: 'a-drtn', resourceId: 'r1', plannedUnits: 100, actualUnits: 10, remainingUnits: 90 },
      { id: 'asg-u', projectId: 'p-v56', activityId: 'a-units', resourceId: 'r1', plannedUnits: 100, actualUnits: 75, remainingUnits: 25 },
    ];

    const sched = computeSchedule({
      project,
      calendars: [CAL],
      wbsNodes: WBS,
      activities,
      dependencies: [],
      resources,
      assignments,
      exchangeRates: FX,
    });
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const evm = computeEvm({
      project,
      calendars: [CAL],
      activities,
      schedule: sched,
      baselineActivities: [],
      resources,
      assignments,
      exchangeRates: FX,
    });

    const byCode = new Map(evm.activities.map((b) => [b.activityCode, b]));
    expect(byCode.get('P1')!.ev).toBeCloseTo(2000, 2);
    expect(byCode.get('D1')!.ev).toBeCloseTo(5000, 2);
    expect(byCode.get('U1')!.ev).toBeCloseTo(7500, 2);
    expect(evm.kpis.ev).toBeCloseTo(14500, 2);

    // Sync check: columnDefs.ts must produce identical % and EV values!
    const ctx = buildColumnFormatContext({
      locale: 'en',
      baseCurrency: 'EGP',
      defaultCalendarId: CAL.id,
      dataDate: project.dataDate,
      calendars: [CAL],
      wbsNodes: WBS,
      activities,
      dependencies: [],
      baselineActivities: [],
      activeBaselineId: null,
      scheduledActivities: sched.activities,
      resources,
      assignments,
      exchangeRates: FX,
    });
    expect(formatActivityCell('physicalPercent', activities[0]!, sched.activities['a-phys'], ctx).text).toBe('20%');
    expect(formatActivityCell('durationPercent', activities[0]!, sched.activities['a-phys'], ctx).text).toBe('50%');
    expect(formatActivityCell('unitsPercent', activities[0]!, sched.activities['a-phys'], ctx).text).toBe('80%');
    expect(formatActivityCell('performancePercent', activities[0]!, sched.activities['a-phys'], ctx).text).toBe('20%');
    expect(formatActivityCell('performancePercent', activities[1]!, sched.activities['a-drtn'], ctx).text).toBe('50%');
    expect(formatActivityCell('performancePercent', activities[2]!, sched.activities['a-units'], ctx).text).toBe('75%');
    expect(formatActivityCell('evmEv', activities[0]!, sched.activities['a-phys'], ctx).numericValue).toBeCloseTo(2000, 2);
    expect(formatActivityCell('evmEv', activities[1]!, sched.activities['a-drtn'], ctx).numericValue).toBeCloseTo(5000, 2);
    expect(formatActivityCell('evmEv', activities[2]!, sched.activities['a-units'], ctx).numericValue).toBeCloseTo(7500, 2);
  });

  it('derives Physical % from weighted Steps only when drivePhysicalFromSteps is enabled', () => {
    const baseAct: Activity = {
      id: 'a-steps',
      projectId: 'p-v56',
      wbsId: 'w1',
      activityCode: 'S1',
      name: 'Wall Formwork',
      nameAr: 'نجارة حائط',
      nodeType: 'task',
      percentCompleteType: 'CP_Phys',
      durationDays: 5,
      remainingDurationDays: 2,
      calendarId: null,
      durationPercentComplete: 60,
      physicalPercentComplete: 25,
      actualStart: '2026-01-03',
      fixedCost: 0,
      fixedCostCurrency: 'EGP',
      actualFixedCost: 0,
      constraintType: 'NONE',
      sortOrder: 1,
    };
    const steps: ActivityStep[] = [
      { id: 'st1', activityId: 'a-steps', order: 1, name: 'Layout', weight: 20, percentComplete: 100, completed: true },
      { id: 'st2', activityId: 'a-steps', order: 2, name: 'Erect', weight: 80, percentComplete: 50, completed: false },
    ];
    // Weighted steps = (20*100 + 80*50) / 100 = 60%
    const manual = computeActivityPercentCompletes({ ...baseAct, drivePhysicalFromSteps: false }, { steps });
    expect(manual.stepsPct).toBe(60);
    expect(manual.physicalPct).toBe(25); // manual value NOT silently overwritten!

    const linked = computeActivityPercentCompletes({ ...baseAct, drivePhysicalFromSteps: true }, { steps });
    expect(linked.stepsPct).toBe(60);
    expect(linked.physicalPct).toBe(60);
    expect(linked.activityPct).toBe(60);
    expect(linked.durationPct).toBe(60);
  });

  it('round-trips distinct phys_complete_pct, complete_pct_type, and remain_drtn_hr_cnt via .xer', () => {
    const project = makeProject();
    const act: Activity = {
      id: 'a-xer',
      projectId: 'p-v56',
      wbsId: 'w1',
      activityCode: '1369',
      name: 'RC Strip Footing Formwork - Wall 2',
      nameAr: 'نجارة قواعد شريطية - حائط 2',
      nodeType: 'task',
      p6ActivityType: 'TT_Task',
      percentCompleteType: 'CP_Phys',
      durationDays: 2,
      remainingDurationDays: 1,
      calendarId: null,
      durationPercentComplete: 50,
      physicalPercentComplete: 20,
      actualStart: '2026-01-03 08:00',
      fixedCost: 0,
      fixedCostCurrency: 'EGP',
      actualFixedCost: 0,
      constraintType: 'NONE',
      sortOrder: 1,
    };
    const bundle = {
      project,
      calendars: [CAL],
      wbsNodes: WBS,
      activities: [act],
      dependencies: [],
      resources: [],
      assignments: [],
      exchangeRates: FX,
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
    };
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const xer = exportXer(bundle, sched);
    expect(xer).toContain('CP_Phys');
    const reimported = parseXer(xer).bundle.activities.find((a) => a.activityCode === '1369')!;
    expect(reimported.percentCompleteType).toBe('CP_Phys');
    expect(reimported.physicalPercentComplete).toBe(20);
    expect(reimported.durationPercentComplete).toBe(50);
    expect(reimported.durationDays).toBe(2);
    expect(reimported.remainingDurationDays).toBe(1);
  });

  it('gives DateTimeInput adaptive 12h vs 24h width classes to prevent AM/PM clipping', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src/components/common/DateTimeInput.tsx'),
      'utf8',
    );
    expect(src).toContain("timeDisplayMode === '12h'");
    expect(src).toContain('min-w-[126px]');
    expect(src).toContain('tabular-nums');
    expect(src).toContain('whitespace-nowrap');
    expect(src).not.toContain('w-[94px]');
  });
});
