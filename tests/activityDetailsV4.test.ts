import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { parseAndValidateJsonBackup, serializeJsonBackup } from '@/engine/exporters/jsonBackup';
import { exportXer, parseXer } from '@/engine/xerParser';
import {
  computeActualDurationDays,
  computeActivityCostBreakdown,
  computeActivityDurationSummary,
  computeActivityExpensesSummary,
  computeActivityLaborUnits,
  normalizePercentCompleteType,
} from '@/utils/activityDetails';
import type {
  Activity,
  Project,
  Resource,
  ResourceAssignment,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

const PROJECT_ID = 'proj-v4';
const CAL: WorkCalendar = {
  id: 'cal-1',
  projectId: PROJECT_ID,
  name: '6-Day',
  nameAr: '6 أيام',
  workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};
const PROJECT: Project = {
  id: PROJECT_ID,
  code: 'V4-TEST',
  name: 'Activity Details v4 Test',
  nameAr: 'اختبار تفاصيل الأنشطة 4',
  startDate: '2026-01-03',
  dataDate: '2026-01-10',
  defaultCalendarId: CAL.id,
  baseCurrency: 'EGP',
  activeBaselineId: null,
  eacFormula: 'cpi',
  evBasis: 'physical',
  lagCalendarMode: 'predecessor',
  scheduleLogicMode: 'retained_logic',
  createdAt: '2026-01-03T00:00:00.000Z',
  updatedAt: '2026-01-03T00:00:00.000Z',
};
const WBS: WBSNode[] = [
  { id: 'w-1', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 0, isCollapsed: false },
];

function makeAct(extra: Partial<Activity> = {}): Activity {
  return {
    id: 'act-1',
    projectId: PROJECT_ID,
    wbsId: 'w-1',
    activityCode: 'A100',
    name: 'Concrete Pour',
    nameAr: 'صب الخرسانة',
    nodeType: 'task',
    durationDays: 10,
    remainingDurationDays: 6,
    calendarId: null,
    durationPercentComplete: 40,
    physicalPercentComplete: 45,
    actualStart: '2026-01-03',
    fixedCost: 0,
    fixedCostCurrency: 'EGP',
    actualFixedCost: 0,
    constraintType: 'NONE',
    sortOrder: 1,
    ...extra,
  };
}

describe('StartPlan v4.0 — Primavera P6 Activity Details Helpers & Round-Trips', () => {
  it('computes Status duration rollups (Original, Actual, Remaining, At Complete) and Labor Units', () => {
    const act = makeAct();
    const dur = computeActivityDurationSummary(act);
    expect(dur).toEqual({ original: 10, actual: 4, remaining: 6, atComplete: 10 });

    const done = computeActivityDurationSummary(makeAct({ actualFinish: '2026-01-12', remainingDurationDays: 0 }));
    expect(done).toEqual({ original: 10, actual: 10, remaining: 0, atComplete: 10 });

    const resources: Resource[] = [
      { id: 'r-lab', projectId: PROJECT_ID, code: 'L1', name: 'Mason', nameAr: 'بناء', type: 'labor', rateUnit: 'day', unitLabel: 'hr', standardRate: 100, currency: 'EGP' },
      { id: 'r-eq', projectId: PROJECT_ID, code: 'E1', name: 'Pump', nameAr: 'مضخة', type: 'equipment', rateUnit: 'day', unitLabel: 'day', standardRate: 500, currency: 'EGP' },
    ];
    const assignments: ResourceAssignment[] = [
      { id: 'a1', projectId: PROJECT_ID, activityId: 'act-1', resourceId: 'r-lab', plannedUnits: 80, actualUnits: 32, remainingUnits: 48 },
      { id: 'a2', projectId: PROJECT_ID, activityId: 'act-1', resourceId: 'r-eq', plannedUnits: 10, actualUnits: 4, remainingUnits: 6 },
    ];
    const laborUnits = computeActivityLaborUnits('act-1', assignments, resources);
    expect(laborUnits).toEqual({ budgeted: 80, actual: 32, remaining: 48, atComplete: 80 });
  });

  it('aggregates Expenses and full Summary Cost Breakdown (Labor, Equipment, Material, Expenses)', () => {
    const act = makeAct({
      expenses: [
        { id: 'e1', name: 'Cube Test', category: 'testing', budgetedCost: 2000, actualCost: 1200, remainingCost: 800 },
        { id: 'e2', name: 'Permit Fee', category: 'permits', budgetedCost: 3000, actualCost: 3000, remainingCost: 0 },
      ],
    });
    expect(computeActivityExpensesSummary(act.expenses)).toEqual({
      budgetedCost: 5000,
      actualCost: 4200,
      remainingCost: 800,
      count: 2,
    });

    const resources: Resource[] = [
      { id: 'r-lab', projectId: PROJECT_ID, code: 'L1', name: 'Mason', nameAr: 'بناء', type: 'labor', rateUnit: 'day', unitLabel: 'hr', standardRate: 100, currency: 'EGP' },
      { id: 'r-mat', projectId: PROJECT_ID, code: 'M1', name: 'Concrete', nameAr: 'خرسانة', type: 'material', rateUnit: 'unit', unitLabel: 'm3', standardRate: 1000, currency: 'EGP' },
    ];
    const assignments: ResourceAssignment[] = [
      { id: 'a1', projectId: PROJECT_ID, activityId: 'act-1', resourceId: 'r-lab', plannedUnits: 10, actualUnits: 4, remainingUnits: 6 },
      { id: 'a2', projectId: PROJECT_ID, activityId: 'act-1', resourceId: 'r-mat', plannedUnits: 5, actualUnits: 2, remainingUnits: 3 },
    ];
    const breakdown = computeActivityCostBreakdown(act, assignments, resources, 'EGP', []);
    expect(breakdown.labor.budgeted).toBe(1000);
    expect(breakdown.material.budgeted).toBe(5000);
    expect(breakdown.expenses.budgeted).toBe(5000);
    expect(breakdown.total.budgeted).toBe(11000);
    expect(breakdown.total.actual).toBe(400 + 2000 + 4200);
  });

  it('round-trips complete_pct_type, expect_end_date, suspend_date, and resume_date in .xer', () => {
    const act = makeAct({
      percentCompleteType: 'CP_Units',
      expectedFinish: '2026-01-20',
      suspendDate: '2026-01-08',
      resumeDate: '2026-01-11',
    });
    const bundle: ProjectBundle = {
      project: PROJECT,
      calendars: [CAL],
      wbsNodes: WBS,
      activities: [act],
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
    const imported = parsed.bundle.activities[0]!;
    expect(imported.percentCompleteType).toBe('CP_Units');
    expect(imported.expectedFinish).toBe('2026-01-20');
    expect(imported.suspendDate).toBe('2026-01-08');
    expect(imported.resumeDate).toBe('2026-01-11');
    expect(normalizePercentCompleteType('unknown')).toBe('CP_Phys');
  });

  it('preserves all v4.0 optional fields (expenses, notebookEntries, codes, dates) in JSON Backup round-trip', () => {
    const act = makeAct({
      percentCompleteType: 'CP_Drtn',
      expectedFinish: '2026-01-25',
      suspendDate: '2026-01-09',
      resumeDate: '2026-01-12',
      primaryResourceId: 'r-1',
      codeValues: { 'ct-phase': 'cv-1' },
      expenses: [
        { id: 'ex-1', name: 'Crane Permit', category: 'permits', budgetedCost: 4500, actualCost: 2000, remainingCost: 2500 },
      ],
      notebookEntries: [
        { id: 'n-1', topic: 'delay_claim', content: 'Awaiting soil test report', updatedAt: '2026-01-10T10:00:00.000Z' },
      ],
    });
    const bundle: ProjectBundle = {
      project: PROJECT,
      calendars: [CAL],
      wbsNodes: WBS,
      activities: [act],
      dependencies: [],
      resources: [],
      assignments: [],
      exchangeRates: [],
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
    };
    const json = serializeJsonBackup([bundle]);
    const validated = parseAndValidateJsonBackup(json);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const restored = validated.envelope.projects[0]!.activities[0]!;
    expect(restored.percentCompleteType).toBe('CP_Drtn');
    expect(restored.expectedFinish).toBe('2026-01-25');
    expect(restored.suspendDate).toBe('2026-01-09');
    expect(restored.resumeDate).toBe('2026-01-12');
    expect(restored.primaryResourceId).toBe('r-1');
    expect(restored.codeValues).toEqual({ 'ct-phase': 'cv-1' });
    expect(restored.expenses).toHaveLength(1);
    expect(restored.expenses![0]!.name).toBe('Crane Permit');
    expect(restored.notebookEntries).toHaveLength(1);
    expect(restored.notebookEntries![0]!.topic).toBe('delay_claim');
  });

  it('v5.4.2 regression: computes Actual Duration from AS/AF/DataDate on resolved calendar (not Original Duration)', () => {
    const cal6d = new CalendarEngine(CAL); // Fri off
    const cal7d = new CalendarEngine({
      ...CAL,
      id: 'cal-7d',
      workingDays: [...CALENDAR_PRESETS.CONTINUOUS_7DAY],
    });

    // Reproduces Screenshot 2026-12-31 111521.jpg:
    // RML.CON.Z1.WA.CVL.291: OD = 1, RD = 0, AS = 2026-11-06 08:30 (Fri), AF = 2026-11-16 16:30 (Mon)
    const completed = makeAct({
      durationDays: 1,
      remainingDurationDays: 0,
      durationPercentComplete: 100,
      physicalPercentComplete: 100,
      actualStart: '2026-11-06 08:30',
      actualFinish: '2026-11-16 16:30',
    });

    const d7 = computeActivityDurationSummary(completed, { calendarEngine: cal7d, dataDate: '2026-12-20' });
    expect(d7).toEqual({ original: 1, actual: 11, remaining: 0, atComplete: 11 });

    const d6 = computeActivityDurationSummary(completed, { calendarEngine: cal6d, dataDate: '2026-12-20' });
    expect(d6).toEqual({ original: 1, actual: 9, remaining: 0, atComplete: 9 });

    // In-progress task: AS = 2026-11-06, DD = 2026-11-12 (7d: 7 days; 6d Fri off: 6 days), RD = 4
    const inProg = makeAct({
      durationDays: 5,
      remainingDurationDays: 4,
      durationPercentComplete: 20,
      actualStart: '2026-11-06',
      actualFinish: undefined,
    });
    const ip7 = computeActivityDurationSummary(inProg, { calendarEngine: cal7d, dataDate: '2026-11-12' });
    expect(ip7.actual).toBe(7);
    expect(ip7.atComplete).toBe(11);

    const ip6 = computeActivityDurationSummary(inProg, { calendarEngine: cal6d, dataDate: '2026-11-12' });
    expect(ip6.actual).toBe(6);
    expect(ip6.atComplete).toBe(10);

    // Milestones & Not Started always 0
    expect(
      computeActualDurationDays(
        makeAct({ p6ActivityType: 'TT_Mile', nodeType: 'milestone', milestoneType: 'start', actualStart: '2026-11-06' }),
        { calendarEngine: cal7d, dataDate: '2026-11-12' },
      ),
    ).toBe(0);
    expect(
      computeActualDurationDays(
        makeAct({ p6ActivityType: 'TT_FinMile', nodeType: 'milestone', milestoneType: 'finish', actualFinish: '2026-11-12' }),
        { calendarEngine: cal7d, dataDate: '2026-11-20' },
      ),
    ).toBe(0);
    expect(
      computeActualDurationDays(
        makeAct({ actualStart: undefined, actualFinish: undefined }),
        { calendarEngine: cal7d, dataDate: '2026-11-20' },
      ),
    ).toBe(0);
  });
});
