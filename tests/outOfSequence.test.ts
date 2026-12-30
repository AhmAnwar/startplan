import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { computeSchedule } from '@/engine/cpm';
import { parseAndValidateJsonBackup, serializeJsonBackup } from '@/engine/exporters/jsonBackup';
import { exportOosExcel } from '@/engine/exporters/oosExporter';
import { compareScheduleLogicModes, detectOutOfSequence } from '@/engine/outOfSequence';
import type { Activity, Dependency, ExchangeRate, Project, WorkCalendar } from '@/types/domain';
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

function makeOosBundle(): ProjectBundle {
  const project: Project = {
    id: 'p1',
    code: 'OOS-TEST',
    name: 'OOS Test Project',
    nameAr: 'اختبار تعارض التسلسل',
    startDate: '2026-01-04',
    dataDate: '2026-01-08',
    defaultCalendarId: 'cal-1',
    baseCurrency: 'USD',
    activeBaselineId: null,
    eacFormula: 'cpi',
    evBasis: 'physical',
    lagCalendarMode: 'predecessor',
    scheduleLogicMode: 'retained_logic',
    createdAt: '',
    updatedAt: '',
  };
  const activities: Activity[] = [
    // A: 10d task, NOT finished yet (still has remaining work after dataDate 2026-01-08)
    {
      id: 'a',
      projectId: 'p1',
      wbsId: 'w1',
      activityCode: 'A10',
      name: 'Predecessor Task',
      nameAr: 'نشاط سابق',
      nodeType: 'task',
      durationDays: 10,
      calendarId: null,
      durationPercentComplete: 40,
      physicalPercentComplete: 40,
      actualStart: '2026-01-04',
      remainingDurationDays: 6,
      fixedCost: 0,
      fixedCostCurrency: 'USD',
      actualFixedCost: 0,
      constraintType: 'ASAP',
      sortOrder: 1,
    },
    // B: FS successor of A, started out-of-sequence on 2026-01-06 with 4d remaining!
    {
      id: 'b',
      projectId: 'p1',
      wbsId: 'w1',
      activityCode: 'B20',
      name: 'Out-of-Sequence Successor',
      nameAr: 'نشاط لاحق متعارض',
      nodeType: 'task',
      durationDays: 6,
      calendarId: null,
      durationPercentComplete: 33,
      physicalPercentComplete: 33,
      actualStart: '2026-01-06',
      remainingDurationDays: 4,
      fixedCost: 0,
      fixedCostCurrency: 'USD',
      actualFixedCost: 0,
      constraintType: 'ASAP',
      sortOrder: 2,
    },
  ];
  const dependencies: Dependency[] = [
    { id: 'd-fs', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 },
  ];
  return {
    project,
    calendars: [CAL],
    wbsNodes: [{ id: 'w1', projectId: 'p1', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false }],
    activities,
    dependencies,
    resources: [],
    assignments: [],
    exchangeRates: FX,
    baselines: [],
    baselineActivities: [],
    baselineAssignments: [],
  };
}

describe('Out-of-Sequence Detection & 3-Mode P6 Scheduling Engine (outOfSequence.ts)', () => {
  it('detects OOS violations across all 4 relationship types (FS, SS, FF, SF)', () => {
    const calEng = new CalendarEngine(CAL);
    const acts: Activity[] = [
      { id: 'p-fs', projectId: 'p', wbsId: 'w', activityCode: 'P-FS', name: 'P-FS', nameAr: 'P-FS', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 20, physicalPercentComplete: 20, actualStart: '2026-01-04', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 1 },
      { id: 's-fs', projectId: 'p', wbsId: 'w', activityCode: 'S-FS', name: 'S-FS', nameAr: 'S-FS', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 20, physicalPercentComplete: 20, actualStart: '2026-01-05', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 2 },
      { id: 'p-ss', projectId: 'p', wbsId: 'w', activityCode: 'P-SS', name: 'P-SS', nameAr: 'P-SS', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 3 },
      { id: 's-ss', projectId: 'p', wbsId: 'w', activityCode: 'S-SS', name: 'S-SS', nameAr: 'S-SS', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 20, physicalPercentComplete: 20, actualStart: '2026-01-05', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 4 },
      { id: 'p-ff', projectId: 'p', wbsId: 'w', activityCode: 'P-FF', name: 'P-FF', nameAr: 'P-FF', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 50, physicalPercentComplete: 50, actualStart: '2026-01-04', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 5 },
      { id: 's-ff', projectId: 'p', wbsId: 'w', activityCode: 'S-FF', name: 'S-FF', nameAr: 'S-FF', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-01-04', actualFinish: '2026-01-08', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 6 },
      { id: 'p-sf', projectId: 'p', wbsId: 'w', activityCode: 'P-SF', name: 'P-SF', nameAr: 'P-SF', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 7 },
      { id: 's-sf', projectId: 'p', wbsId: 'w', activityCode: 'S-SF', name: 'S-SF', nameAr: 'S-SF', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-01-04', actualFinish: '2026-01-08', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 8 },
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p', predecessorId: 'p-fs', successorId: 's-fs', type: 'FS', lagDays: 0 },
      { id: 'd2', projectId: 'p', predecessorId: 'p-ss', successorId: 's-ss', type: 'SS', lagDays: 0 },
      { id: 'd3', projectId: 'p', predecessorId: 'p-ff', successorId: 's-ff', type: 'FF', lagDays: 0 },
      { id: 'd4', projectId: 'p', predecessorId: 'p-sf', successorId: 's-sf', type: 'SF', lagDays: 0 },
    ];

    const oos = detectOutOfSequence(acts, deps, calEng, '2026-01-11');
    expect(oos.length).toBe(4);
    expect(new Set(oos.map((i) => i.type))).toEqual(new Set(['FS', 'SS', 'FF', 'SF']));
  });

  it('produces distinct Retained Logic vs Progress Override vs Actual Dates finishes and exact comparison deltas', () => {
    const bundle = makeOosBundle();
    const ret = computeSchedule({ ...bundle, mode: 'retained_logic' });
    const ovr = computeSchedule({ ...bundle, mode: 'progress_override' });
    const act = computeSchedule({ ...bundle, mode: 'actual_dates' });
    expect(ret.ok && ovr.ok && act.ok).toBe(true);
    if (!ret.ok || !ovr.ok || !act.ok) return;

    // Under Retained Logic, B waits on A (and is flagged waitingOnPred)
    expect(ret.activities['b']!.waitingOnPred).toBe(true);
    // Under Progress Override, B finishes immediately from dataDate -> EARLIER than Retained Logic!
    expect(ovr.activities['b']!.efEpoch).toBeLessThan(ret.activities['b']!.efEpoch);
    expect(ovr.activities['b']!.waitingOnPred).toBeUndefined();

    // Comparison report is non-destructive and captures exact delta & shifted activity
    const report = compareScheduleLogicModes(bundle);
    expect(report.modes.length).toBe(3);
    expect(report.oosItems.length).toBe(1);
    expect(report.shiftedActivities.some((s) => s.activityCode === 'B20')).toBe(true);
    const ovrSummary = report.modes.find((m) => m.mode === 'progress_override')!;
    expect(ovrSummary.deltaFinishDays).toBeLessThan(0);

    // Export Excel workbook has all 3 sheets
    const xlsxBytes = exportOosExcel(report, 'en');
    const wb = XLSX.read(xlsxBytes, { type: 'array' });
    expect(wb.SheetNames).toEqual([
      '3-Mode Summary',
      'Out-of-Sequence Links',
      'Shifted Activities',
    ]);

    // scheduleLogicMode persists cleanly across JSON Backup round-trip
    const customBundle = { ...bundle, project: { ...bundle.project, scheduleLogicMode: 'progress_override' as const } };
    const parsed = parseAndValidateJsonBackup(serializeJsonBackup([customBundle]));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.envelope.projects[0]?.project.scheduleLogicMode).toBe('progress_override');
    }
  });

  it('hard-pins completed activities in actual_dates mode so recorded actuals never drift', () => {
    const bundle = makeOosBundle();
    // Mark A completed on 2026-01-05 (early) while B started 2026-01-06
    bundle.activities[0] = {
      ...bundle.activities[0]!,
      actualStart: '2026-01-04',
      actualFinish: '2026-01-05',
      durationPercentComplete: 100,
      physicalPercentComplete: 100,
      remainingDurationDays: 0,
    };
    const actMode = computeSchedule({ ...bundle, mode: 'actual_dates' });
    expect(actMode.ok).toBe(true);
    if (!actMode.ok) return;
    expect(actMode.activities['a']!.earlyStart).toBe('2026-01-04');
    expect(actMode.activities['a']!.earlyFinish).toBe('2026-01-05');
    expect(actMode.activities['a']!.lateStart).toBe('2026-01-04');
    expect(actMode.activities['a']!.lateFinish).toBe('2026-01-05');
    expect(actMode.activities['a']!.totalFloat).toBe(0);
  });

  it('does NOT falsely flag an FS successor starting on the same date as a completed 0-day Milestone', () => {
    const calEng = new CalendarEngine(CAL);
    const acts: Activity[] = [
      { id: 'm0', projectId: 'p', wbsId: 'w', activityCode: 'M-START', name: 'NTP', nameAr: 'بداية', nodeType: 'milestone', milestoneType: 'start', durationDays: 0, calendarId: null, durationPercentComplete: 100, physicalPercentComplete: 100, actualStart: '2026-01-04', actualFinish: '2026-01-04', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'NONE', sortOrder: 1 },
      { id: 't1', projectId: 'p', wbsId: 'w', activityCode: 'T1', name: 'Task 1', nameAr: 'مهمة', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 20, physicalPercentComplete: 20, actualStart: '2026-01-04', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'NONE', sortOrder: 2 },
      { id: 't2', projectId: 'p', wbsId: 'w', activityCode: 'T2', name: 'Early Task', nameAr: 'مهمة مبكرة', nodeType: 'task', durationDays: 5, calendarId: null, durationPercentComplete: 20, physicalPercentComplete: 20, actualStart: '2026-01-03', fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'NONE', sortOrder: 3 },
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p', predecessorId: 'm0', successorId: 't1', type: 'FS', lagDays: 0 },
      { id: 'd2', projectId: 'p', predecessorId: 'm0', successorId: 't2', type: 'FS', lagDays: 0 },
    ];
    const oos = detectOutOfSequence(acts, deps, calEng, '2026-01-08', new Set());
    expect(oos.map((x) => x.successorCode)).toEqual(['T2']);
  });
});
