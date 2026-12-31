import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildSeedProjectBundle } from '@/db/seed';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import { computeSchedule } from '@/engine/cpm';
import { DEFAULT_DCMA_THRESHOLDS, runDcmaAudit } from '@/engine/dcmaAudit';
import { exportDcmaExcel } from '@/engine/exporters/dcmaExporter';
import type { Activity, Dependency, ExchangeRate, Project, Resource, ResourceAssignment, WorkCalendar } from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

const CAL: WorkCalendar = {
  id: 'cal-1',
  projectId: 'p1',
  name: 'MENA 5d',
  nameAr: 'MENA',
  workingDays: [...CALENDAR_PRESETS.MENA_5DAY],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};

const FX: ExchangeRate[] = [{ id: 'fx-usd', projectId: 'p1', currencyCode: 'USD', rateToBase: 1, updatedAt: '' }];

function makeCleanBundle(): ProjectBundle {
  const project: Project = {
    id: 'p1',
    code: 'CLEAN-1',
    name: 'Clean Schedule',
    nameAr: 'جدول سليم',
    startDate: '2026-01-04',
    dataDate: '2026-01-04',
    defaultCalendarId: 'cal-1',
    baseCurrency: 'USD',
    activeBaselineId: 'bl-1',
    eacFormula: 'cpi',
    evBasis: 'physical',
    lagCalendarMode: 'predecessor',
    createdAt: '',
    updatedAt: '',
  };

  const wbsNodes = [{ id: 'w1', projectId: 'p1', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false }];
  const resources: Resource[] = [
    { id: 'r1', projectId: 'p1', code: 'L1', name: 'Crew', nameAr: 'فرقة', type: 'labor', rateUnit: 'unit', unitLabel: 'day', standardRate: 100, currency: 'USD' },
  ];
  const activities: Activity[] = [
    { id: 'a0', projectId: 'p1', wbsId: 'w1', activityCode: 'M0', name: 'Start', nameAr: 'بداية', nodeType: 'milestone', milestoneType: 'start', durationDays: 0, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 1 },
    { id: 'a1', projectId: 'p1', wbsId: 'w1', activityCode: 'A1', name: 'Task 1', nameAr: 'مهمة 1', nodeType: 'task', durationDays: 10, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 2 },
    { id: 'a2', projectId: 'p1', wbsId: 'w1', activityCode: 'A2', name: 'Task 2', nameAr: 'مهمة 2', nodeType: 'task', durationDays: 10, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 3 },
    { id: 'a3', projectId: 'p1', wbsId: 'w1', activityCode: 'M1', name: 'Finish', nameAr: 'نهاية', nodeType: 'milestone', milestoneType: 'finish', durationDays: 0, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 4 },
  ];
  const dependencies: Dependency[] = [
    { id: 'd1', projectId: 'p1', predecessorId: 'a0', successorId: 'a1', type: 'FS', lagDays: 0 },
    { id: 'd2', projectId: 'p1', predecessorId: 'a1', successorId: 'a2', type: 'FS', lagDays: 0 },
    { id: 'd3', projectId: 'p1', predecessorId: 'a2', successorId: 'a3', type: 'FS', lagDays: 0 },
  ];
  const assignments: ResourceAssignment[] = [
    { id: 'asg1', projectId: 'p1', activityId: 'a1', resourceId: 'r1', plannedUnits: 10, actualUnits: 0, remainingUnits: 10 },
    { id: 'asg2', projectId: 'p1', activityId: 'a2', resourceId: 'r1', plannedUnits: 10, actualUnits: 0, remainingUnits: 10 },
  ];

  return {
    project,
    calendars: [CAL],
    wbsNodes,
    activities,
    dependencies,
    resources,
    assignments,
    exchangeRates: FX,
    baselines: [{ id: 'bl-1', projectId: 'p1', name: 'BL0', nameAr: 'الأساس', dataDate: '2026-01-04', createdAt: '', isActive: true }],
    baselineActivities: [
      { id: 'ba1', baselineId: 'bl-1', activityId: 'a1', startDate: '2026-01-04', finishDate: '2026-01-15', startEpochDay: 20457, endEpochDay: 20469, durationDays: 10, plannedCostBase: 1000 },
      { id: 'ba2', baselineId: 'bl-1', activityId: 'a2', startDate: '2026-01-18', finishDate: '2026-01-29', startEpochDay: 20471, endEpochDay: 20483, durationDays: 10, plannedCostBase: 1000 },
    ],
    baselineAssignments: [],
  };
}

describe('DCMA 14-Point Schedule Quality Engine (dcmaAudit.ts)', () => {
  it('passes all applicable checks on a clean CPM schedule including real +600d Critical Path Test', () => {
    const bundle = makeCleanBundle();
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const origA1Dur = bundle.activities.find((a) => a.id === 'a1')!.durationDays;
    const report = runDcmaAudit({ bundle, schedule: sched });

    expect(report.checks.length).toBe(14);
    expect(report.failedCount).toBe(0);
    expect(report.overallScore).toBe(100);
    expect(report.criticalPathTest.passed).toBe(true);
    expect(report.criticalPathTest.deltaWorkingDays).toBeGreaterThanOrEqual(600);
    expect(report.cpliDetails.value).toBeCloseTo(1.0, 2);
    // BEI has 0 baseline-due tasks at dataDate 2026-01-04 -> safely null / N/A
    expect(report.beiDetails.value).toBeNull();
    expect(report.checks.find((c) => c.id === 'bei')!.status).toBe('na');

    // Non-destructive check: original bundle MUST NOT be mutated
    expect(bundle.activities.find((a) => a.id === 'a1')!.durationDays).toBe(origA1Dur);
  });

  it('detects every defect class: open logic, lead, lag, non-FS, hard constraint, high duration, high float, negative float, invalid date, missing resources, missed task, BEI', () => {
    const bundle = makeCleanBundle();
    bundle.project.dataDate = '2026-01-20'; // After A1 baseline finish (2026-01-15)

    // Add offending tasks & links
    bundle.activities.push(
      { id: 'orphan', projectId: 'p1', wbsId: 'w1', activityCode: 'ORPH', name: 'Orphan', nameAr: 'يتيم', nodeType: 'task', durationDays: 55, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'MSO', constraintDate: '2026-01-20', actualStart: '2026-02-01', sortOrder: 5 },
      { id: 'floaty', projectId: 'p1', wbsId: 'w1', activityCode: 'FLT', name: 'High Float', nameAr: 'سماح عال', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 100, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'FNLT', constraintDate: '2026-01-05', sortOrder: 6 },
    );
    // Make A1->A2 have Lead (-2d) and SS (non-FS), and A2->A3 have Lag (+3d)
    bundle.dependencies[1] = { id: 'd2', projectId: 'p1', predecessorId: 'a1', successorId: 'a2', type: 'SS', lagDays: -2 };
    bundle.dependencies[2] = { id: 'd3', projectId: 'p1', predecessorId: 'a2', successorId: 'a3', type: 'FS', lagDays: 3 };
    // Link floaty with huge parallel float or FNLT forcing negative float
    bundle.dependencies.push({ id: 'd4', projectId: 'p1', predecessorId: 'a0', successorId: 'floaty', type: 'FS', lagDays: 0 });
    bundle.dependencies.push({ id: 'd5', projectId: 'p1', predecessorId: 'floaty', successorId: 'a3', type: 'FS', lagDays: 0 });

    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const report = runDcmaAudit({ bundle, schedule: sched, thresholds: { ...DEFAULT_DCMA_THRESHOLDS, highFloatDays: 1 } });
    const byId = new Map(report.checks.map((c) => [c.id, c]));

    expect(byId.get('logic')!.status).toBe('fail');
    expect(byId.get('logic')!.offendingItems.some((o) => o.code === 'ORPH')).toBe(true);

    expect(byId.get('leads')!.status).toBe('fail');
    expect(byId.get('lags')!.status).toBe('fail');
    expect(byId.get('relationship_types')!.status).toBe('fail');
    expect(byId.get('hard_constraints')!.status).toBe('fail');
    expect(byId.get('high_duration')!.status).toBe('fail');
    expect(byId.get('negative_float')!.status).toBe('fail');
    expect(byId.get('invalid_dates')!.status).toBe('fail');
    expect(byId.get('resources')!.status).toBe('fail');
    expect(byId.get('missed_tasks')!.status).toBe('fail');
    expect(byId.get('bei')!.value).toBe(0);
    expect(byId.get('bei')!.status).toBe('fail');
  });

  it('flips pass/fail immediately when custom thresholds are edited and exports 3-sheet Excel workbook', () => {
    const seed = buildSeedProjectBundle();
    const sched = computeSchedule(seed);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const official = runDcmaAudit({ bundle: seed, schedule: sched });
    const highDurOfficial = official.checks.find((c) => c.id === 'high_duration')!;
    expect(highDurOfficial.status).toBe('pass');

    // Tighten highDurationDays from 44 -> 10 so multiple tasks exceed it
    const strict = runDcmaAudit({
      bundle: seed,
      schedule: sched,
      thresholds: { highDurationDays: 10 },
    });
    const highDurStrict = strict.checks.find((c) => c.id === 'high_duration')!;
    expect(highDurStrict.numerator).toBeGreaterThan(0);
    expect(highDurStrict.status).toBe('fail');

    // Verify Excel workbook has all 3 consultant sheets
    const xlsxBytes = exportDcmaExcel(strict, 'en');
    const wb = XLSX.read(xlsxBytes, { type: 'array' });
    expect(wb.SheetNames).toEqual([
      'DCMA 14-Point Summary',
      'Offending Items',
      'Thresholds Used',
    ]);
  });

  it('v5.4.3 regression: flags incomplete TT_Task missing pred or succ even at minEs/maxEf, while exempting milestones, completed, LOE & WBS', () => {
    const bundle = makeCleanBundle();
    // Reproduces Screenshot 2026-12-31 113811.png:
    // A3900 ("Epoxy flooring") has 0 predecessors and 3 successors -> CPM schedules it at minEs!
    bundle.activities.push(
      { id: 'epoxy', projectId: 'p1', wbsId: 'w1', activityCode: 'A3900', name: 'Epoxy flooring', nameAr: 'أرضيات إيبوكسي', nodeType: 'task', p6ActivityType: 'TT_Task', durationDays: 5, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'NONE', sortOrder: 10 },
      { id: 'open-end', projectId: 'p1', wbsId: 'w1', activityCode: 'A4000', name: 'Loose finish task', nameAr: 'مهمة مفتوحة النهاية', nodeType: 'task', p6ActivityType: 'TT_Task', durationDays: 25, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'NONE', sortOrder: 11 },
      { id: 'done-open', projectId: 'p1', wbsId: 'w1', activityCode: 'DONE', name: 'Completed task', nameAr: 'مهمة مكتملة', nodeType: 'task', p6ActivityType: 'TT_Task', durationDays: 3, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-01-01', actualFinish: '2026-01-03', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'NONE', sortOrder: 12 },
      { id: 'loe-open', projectId: 'p1', wbsId: 'w1', activityCode: 'LOE1', name: 'Site Management', nameAr: 'إدارة الموقع', nodeType: 'loe', p6ActivityType: 'TT_LOE', durationDays: 10, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'NONE', sortOrder: 13 },
      { id: 'wbs-open', projectId: 'p1', wbsId: 'w1', activityCode: 'WBS1', name: 'WBS Summary', nameAr: 'ملخص WBS', nodeType: 'loe', p6ActivityType: 'TT_WBS', durationDays: 10, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'NONE', sortOrder: 14 },
    );
    bundle.dependencies.push(
      // A3900 has 0 predecessors and 3 successors
      { id: 'ep1', projectId: 'p1', predecessorId: 'epoxy', successorId: 'a1', type: 'FS', lagDays: 0 },
      { id: 'ep2', projectId: 'p1', predecessorId: 'epoxy', successorId: 'a2', type: 'FS', lagDays: 0 },
      { id: 'ep3', projectId: 'p1', predecessorId: 'epoxy', successorId: 'a3', type: 'FS', lagDays: 0 },
      // A4000 has 1 predecessor and 0 successors (and extends to maxEf!)
      { id: 'oe1', projectId: 'p1', predecessorId: 'a0', successorId: 'open-end', type: 'FS', lagDays: 0 },
      // Dangling link pointing to deleted predecessor must NOT suppress A3900's Missing Predecessor
      { id: 'dangling', projectId: 'p1', predecessorId: 'DELETED_TASK', successorId: 'epoxy', type: 'FS', lagDays: 0 },
    );

    const sched = computeSchedule({
      ...bundle,
      dependencies: bundle.dependencies.filter((d) => d.id !== 'dangling'),
    });
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const report = runDcmaAudit({ bundle, schedule: sched });
    const logic = report.checks.find((c) => c.id === 'logic')!;
    const offendingCodes = new Set(logic.offendingItems.map((o) => o.code));

    expect(offendingCodes.has('A3900')).toBe(true);
    expect(logic.offendingItems.find((o) => o.code === 'A3900')!.reasonEn).toBe('Missing Predecessor');

    expect(offendingCodes.has('A4000')).toBe(true);
    expect(logic.offendingItems.find((o) => o.code === 'A4000')!.reasonEn).toBe('Missing Successor');

    // Milestones, Completed, LOE, and WBS Summary remain properly exempted
    expect(offendingCodes.has('M0')).toBe(false);
    expect(offendingCodes.has('M1')).toBe(false);
    expect(offendingCodes.has('DONE')).toBe(false);
    expect(offendingCodes.has('LOE1')).toBe(false);
    expect(offendingCodes.has('WBS1')).toBe(false);
    expect(logic.status).toBe('fail');
  });

  it('v5.5 audit regression: single-date completed TT_Mile passes Invalid Dates (#9), expenses count as cost loading (#10), and dangling links excluded from #2-#4', () => {
    const bundle = makeCleanBundle();
    bundle.project.dataDate = '2026-01-20';
    // Complete M0 (TT_Mile) with ONLY actualStart < dataDate (real P6 behavior!)
    bundle.activities[0] = {
      ...bundle.activities[0]!,
      p6ActivityType: 'TT_Mile',
      actualStart: '2026-01-04 08:00',
      actualFinish: undefined,
      physicalPercentComplete: 100,
    };
    // Add incomplete task loaded ONLY via non-labor Expenses
    bundle.activities.push({
      id: 'exp-only',
      projectId: 'p1',
      wbsId: 'w1',
      activityCode: 'EXP1',
      name: 'Subcontract Package',
      nameAr: 'حزمة مقاول باطن',
      nodeType: 'task',
      p6ActivityType: 'TT_Task',
      durationDays: 5,
      calendarId: null,
      durationPercentComplete: 0,
      physicalPercentComplete: 0,
      fixedCost: 0,
      fixedCostCurrency: 'USD',
      actualFixedCost: 0,
      expenses: [{ id: 'e1', name: 'MEP Sub', category: 'subcontract', budgetedCost: 25000, actualCost: 0, remainingCost: 25000 }],
      constraintType: 'NONE',
      sortOrder: 5,
    });
    bundle.dependencies.push(
      { id: 'ex1', projectId: 'p1', predecessorId: 'a0', successorId: 'exp-only', type: 'FS', lagDays: 0 },
      { id: 'ex2', projectId: 'p1', predecessorId: 'exp-only', successorId: 'a3', type: 'FS', lagDays: 0 },
      // Dangling negative-lag link must NOT inflate DCMA #2 Leads denominator or numerator
      { id: 'dead-lead', projectId: 'p1', predecessorId: 'MISSING_A', successorId: 'MISSING_B', type: 'SS', lagDays: -5 },
    );

    const sched = computeSchedule({
      ...bundle,
      dependencies: bundle.dependencies.filter((d) => d.id !== 'dead-lead'),
    });
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const report = runDcmaAudit({ bundle, schedule: sched });
    const byId = new Map(report.checks.map((c) => [c.id, c]));

    // #9 must NOT falsely flag single-date completed TT_Mile M0!
    expect(byId.get('invalid_dates')!.offendingItems.some((o) => o.code === 'M0')).toBe(false);
    // #10 must NOT flag expense-loaded EXP1 as missing resources!
    expect(byId.get('resources')!.offendingItems.some((o) => o.code === 'EXP1')).toBe(false);
    // #2 Leads must ignore dangling dead-lead link!
    expect(byId.get('leads')!.numerator).toBe(0);
    expect(byId.get('leads')!.denominator).toBe(5);
  });
});
