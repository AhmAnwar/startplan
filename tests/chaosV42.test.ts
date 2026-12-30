import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import {
  WBS_COLUMN_DEFS,
  buildColumnFormatContext,
  clampColumnOverride,
  formatActivityCell,
  formatGroupCell,
  formatWbsCell,
  getColumnDef,
  normalizeColumnConfig,
  resolveColumnAlign,
  resolveColumnHeaderLabel,
  resolveColumnWidth,
  type WbsColumnId,
  type WbsColumnState,
} from '@/engine/columnDefs';
import { computeSchedule } from '@/engine/cpm';
import { DEFAULT_DCMA_THRESHOLDS, runDcmaAudit } from '@/engine/dcmaAudit';
import { computeGanttPdfLayout, createDefaultPrintPreset } from '@/engine/exporters/ganttPdfLayout';
import { parseAndValidateJsonBackup, serializeJsonBackup } from '@/engine/exporters/jsonBackup';
import { exportXer, parseXer } from '@/engine/xerParser';
import type { ActivityCodeType, ActivityCodeValue } from '@/types/codes';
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
import {
  computeActivityCostBreakdown,
  computeActivityDurationSummary,
  computeActivityExpensesSummary,
  computeActivityLaborUnits,
} from '@/utils/activityDetails';
import {
  getActivityDurationType,
  getActivityP6Type,
  recalculateDurationUnits,
} from '@/utils/activityTypes';

const PROJECT_ID = 'proj-chaos-v42';
const START = '2026-01-04'; // Sunday (working on 5d, 6d, 7d, Ramadan)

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
    {
      id: 'cal-ramadan',
      projectId: PROJECT_ID,
      name: 'Ramadan 6h Calendar',
      nameAr: 'تقويم رمضان 6 ساعات',
      workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
      hoursPerDay: 8,
      seasonalExceptions: [
        {
          id: 'exc-ram',
          name: 'Ramadan 6h',
          startDate: '2026-02-18',
          endDate: '2026-03-19',
          hoursPerDay: 6,
        },
      ],
      holidays: [],
      isDefault: false,
    },
  ];
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: PROJECT_ID,
    code: 'CV42',
    name: 'Chaos v4.2 Project',
    nameAr: 'مشروع اختبار v4.2',
    startDate: START,
    dataDate: '2026-01-20',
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

function assertCleanString(val: string, label: string): void {
  expect(val, `${label} must not contain NaN`).not.toContain('NaN');
  expect(val, `${label} must not contain Infinity`).not.toContain('Infinity');
  expect(val, `${label} must not contain undefined`).not.toContain('undefined');
  expect(val, `${label} must not contain [object Object]`).not.toContain('[object Object]');
}

function assertNoBadNumbers(obj: unknown, path = 'root', seen = new WeakSet<object>()): void {
  if (typeof obj === 'number') {
    if (Number.isNaN(obj) || !Number.isFinite(obj)) {
      throw new Error(`Invalid number (${String(obj)}) at ${path}`);
    }
    return;
  }
  if (typeof obj !== 'object' || obj === null || seen.has(obj)) return;
  seen.add(obj);
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => assertNoBadNumbers(v, `${path}[${i}]`, seen));
    return;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    assertNoBadNumbers(v, `${path}.${k}`, seen);
  }
}

describe('StartPlan v4.2 — Round-2 Adversarial Stress & Integrity QA (v3.7–v4.1)', () => {
  // ════════════════════════════════════════════════════════════════════════
  // SUITE 1: All 6 P6 Activity Types & 4 Duration Types Under Extreme Inputs
  // ════════════════════════════════════════════════════════════════════════
  describe('Suite 1: 6 P6 Activity Types & 4 Duration Types', () => {
    it('handles all 6 P6 types together, dangling primaryResourceId, empty TT_WBS, and forced 0d milestones', () => {
      const calendars = makeCalendars();
      const wbs: WBSNode[] = [
        { id: 'w-main', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Main', nameAr: 'رئيسي', sortOrder: 1, isCollapsed: false },
        { id: 'w-empty', projectId: PROJECT_ID, parentId: null, code: '2', name: 'Empty WBS', nameAr: 'فارغ', sortOrder: 2, isCollapsed: false },
      ];
      const resources: Resource[] = [
        { id: 'r-primary', projectId: PROJECT_ID, code: 'RP', name: '7d Crew', nameAr: 'فريق 7 أيام', type: 'labor', rateUnit: 'day', unitLabel: 'day', standardRate: 100, currency: 'EGP', calendarId: 'cal-7d' },
        { id: 'r-first', projectId: PROJECT_ID, code: 'RF', name: '5d Crew', nameAr: 'فريق 5 أيام', type: 'labor', rateUnit: 'day', unitLabel: 'day', standardRate: 100, currency: 'EGP', calendarId: 'cal-5d' },
      ];
      const acts: Activity[] = [
        makeAct('ms', 'MS', 'w-main', { p6ActivityType: 'TT_Mile', nodeType: 'milestone', milestoneType: 'start', durationDays: 15, sortOrder: 1 }),
        makeAct('t1', 'T1', 'w-main', { p6ActivityType: 'TT_Task', durationDays: 6, sortOrder: 2 }),
        makeAct('r-dangling', 'RD-GHOST', 'w-main', { p6ActivityType: 'TT_Rsrc', primaryResourceId: 'res-deleted', durationDays: 5, calendarId: 'cal-5d', sortOrder: 3 }),
        makeAct('r-primary-pref', 'RD-PREF', 'w-main', { p6ActivityType: 'TT_Rsrc', primaryResourceId: 'r-primary', durationDays: 10, calendarId: null, sortOrder: 4 }),
        makeAct('loe', 'LOE-1', 'w-main', { p6ActivityType: 'TT_LOE', nodeType: 'loe', durationDays: 1, sortOrder: 5 }),
        makeAct('ws-main', 'WS-1', 'w-main', { p6ActivityType: 'TT_WBS', nodeType: 'loe', durationDays: 1, sortOrder: 6 }),
        makeAct('mf', 'MF', 'w-main', { p6ActivityType: 'TT_FinMile', nodeType: 'milestone', milestoneType: 'finish', durationDays: 15, sortOrder: 7 }),
        // TT_WBS alone inside an empty WBS
        makeAct('ws-empty', 'WS-EMPTY', 'w-empty', { p6ActivityType: 'TT_WBS', nodeType: 'loe', durationDays: 1, sortOrder: 8 }),
      ];
      const asgs: ResourceAssignment[] = [
        // r-first is FIRST assignment, but r-primary is explicitly primaryResourceId!
        { id: 'a1', projectId: PROJECT_ID, activityId: 'r-primary-pref', resourceId: 'r-first', plannedUnits: 10, actualUnits: 0, remainingUnits: 10 },
        { id: 'a2', projectId: PROJECT_ID, activityId: 'r-primary-pref', resourceId: 'r-primary', plannedUnits: 10, actualUnits: 0, remainingUnits: 10 },
      ];
      const deps: Dependency[] = [
        { id: 'd1', projectId: PROJECT_ID, predecessorId: 'ms', successorId: 't1', type: 'FS', lagDays: 0 },
        { id: 'd2', projectId: PROJECT_ID, predecessorId: 't1', successorId: 'mf', type: 'FS', lagDays: 0 },
      ];
      const bundle: ProjectBundle = {
        project: makeProject({ dataDate: START }),
        calendars,
        wbsNodes: wbs,
        activities: acts,
        dependencies: deps,
        resources,
        assignments: asgs,
        exchangeRates: [],
        baselines: [],
        baselineActivities: [],
        baselineAssignments: [],
      };
      const sched = computeSchedule(bundle);
      expect(sched.ok).toBe(true);
      if (!sched.ok) return;

      // Forced 0d milestones
      expect(sched.activities['ms']!.esEpoch).toBe(sched.activities['ms']!.efEpoch);
      expect(sched.activities['mf']!.esEpoch).toBe(sched.activities['mf']!.efEpoch);

      // TT_Rsrc with explicit primaryResourceId (7-day calendar) wins over first assignment (5-day calendar)!
      expect(sched.activities['r-primary-pref']!.earlyFinish).toBe('2026-01-13');

      // TT_Rsrc with deleted primaryResourceId falls back gracefully to activity calendarId (cal-5d)
      expect(sched.activities['r-dangling']!.earlyFinish).toBe('2026-01-08');

      // Empty TT_WBS produces valid dates & is excluded from DCMA #1 Logic
      expect(sched.activities['ws-empty']!.earlyStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(sched.activities['ws-empty']!.earlyFinish).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const dcma = runDcmaAudit({ bundle, schedule: sched, thresholds: DEFAULT_DCMA_THRESHOLDS });
      const logicCheck = dcma.checks.find((c) => c.id === 'logic' || c.index === 1);
      expect(logicCheck?.offendingItems.some((o) => o.activityId === 'ws-empty')).toBe(false);
    });

    it('shifts only the overridden task and its successor when switching calendar 5d -> 7d -> Ramadan -> default', () => {
      const calendars = makeCalendars();
      const wbs: WBSNode[] = [
        { id: 'w-1', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false },
      ];
      const runWithCal = (calId: string | null) => {
        const acts = [
          makeAct('target', 'T1', 'w-1', { durationDays: 10, calendarId: calId, sortOrder: 1 }),
          makeAct('succ', 'S1', 'w-1', { durationDays: 2, calendarId: null, sortOrder: 2 }),
          makeAct('unrel', 'U1', 'w-1', { durationDays: 10, calendarId: null, sortOrder: 3 }),
        ];
        const deps: Dependency[] = [
          { id: 'd1', projectId: PROJECT_ID, predecessorId: 'target', successorId: 'succ', type: 'FS', lagDays: 0 },
        ];
        const res = computeSchedule({
          project: makeProject({ dataDate: START }),
          calendars,
          wbsNodes: wbs,
          activities: acts,
          dependencies: deps,
          resources: [],
          assignments: [],
          exchangeRates: [],
        });
        expect(res.ok).toBe(true);
        if (!res.ok) throw new Error('unexpected cycle');
        return res;
      };

      const r5 = runWithCal('cal-5d');
      const r7 = runWithCal('cal-7d');
      const rRam = runWithCal('cal-ramadan');
      const rDef = runWithCal(null);

      expect(r5.activities['target']!.earlyFinish).toBe('2026-01-15');
      expect(r7.activities['target']!.earlyFinish).toBe('2026-01-13');
      expect(rDef.activities['target']!.earlyFinish).toBe('2026-01-14');
      expect(rRam.activities['target']!.earlyFinish).toBe('2026-01-14');
      // Unrelated activity NEVER moves
      expect(r5.activities['unrel']!.earlyFinish).toBe(r7.activities['unrel']!.earlyFinish);
      expect(r7.activities['unrel']!.earlyFinish).toBe(rDef.activities['unrel']!.earlyFinish);
      // Successor follows target
      expect(r5.activities['succ']!.earlyStart > r7.activities['succ']!.earlyStart).toBe(true);
    });

    it('guards recalculateDurationUnits across all 4 Duration Types with 0, negative, NaN, Infinity, 1e9', () => {
      const types = ['DT_FixedDUR2', 'DT_FixedDrtn', 'DT_FixedQty', 'DT_FixedRate'] as const;
      const fields = ['duration', 'units', 'unitsPerDay'] as const;
      const badNums = [0, -10, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e9];
      for (const durationType of types) {
        for (const changedField of fields) {
          for (const val of badNums) {
            const out = recalculateDurationUnits({
              durationType,
              changedField,
              durationDays: val,
              units: val,
              unitsPerDay: val,
            });
            assertNoBadNumbers(out, `${durationType}.${changedField}.${String(val)}`);
            expect(out.durationDays).toBeGreaterThanOrEqual(0);
            expect(out.units).toBeGreaterThanOrEqual(0);
            expect(out.unitsPerDay).toBeGreaterThanOrEqual(0);
          }
        }
      }
    });
  });

  // ════════════════════════════════════════════════════════════════════════
  // SUITE 2: v4.0 Activity Details Helpers & Full Round-Trips
  // ════════════════════════════════════════════════════════════════════════
  describe('Suite 2: v4.0 Activity Details, Expenses, Notebook, Suspend/Resume', () => {
    it('survives undefined/empty arrays, negative/NaN expenses, dangling resources, actual > budgeted, and malformed dates', () => {
      const hostileAct = makeAct('h1', 'H1', 'w-1', {
        durationDays: Number.NaN,
        remainingDurationDays: -5,
        durationPercentComplete: 250,
        actualStart: 'not-a-date',
        suspendDate: '2026-05-20',
        resumeDate: '2026-05-01', // inverted!
        expenses: [
          { id: 'e1', name: 'Bad 1', category: 'other', budgetedCost: -100, actualCost: Number.NaN, remainingCost: Number.POSITIVE_INFINITY },
          { id: 'e2', name: 'Overrun', category: 'subcontract', budgetedCost: 1000, actualCost: 2500, remainingCost: 500 },
        ],
      });
      const resources: Resource[] = [
        { id: 'r-lab', projectId: PROJECT_ID, code: 'L1', name: 'Labor', nameAr: 'عمالة', type: 'labor', rateUnit: 'day', unitLabel: 'hr', standardRate: 50, currency: 'EGP' },
        { id: 'r-eq', projectId: PROJECT_ID, code: 'E1', name: 'Equip', nameAr: 'معدات', type: 'equipment', rateUnit: 'day', unitLabel: 'day', standardRate: 200, currency: 'EGP' },
      ];
      const asgs: ResourceAssignment[] = [
        { id: 'a-dangling', projectId: PROJECT_ID, activityId: 'h1', resourceId: 'missing-res', plannedUnits: 50, actualUnits: 99, remainingUnits: 0 },
        { id: 'a-lab', projectId: PROJECT_ID, activityId: 'h1', resourceId: 'r-lab', plannedUnits: 10, actualUnits: 20, remainingUnits: Number.NaN },
        { id: 'a-eq', projectId: PROJECT_ID, activityId: 'h1', resourceId: 'r-eq', plannedUnits: 5, actualUnits: 2, remainingUnits: 3 },
      ];

      assertNoBadNumbers(computeActivityDurationSummary(hostileAct), 'durSummary');
      assertNoBadNumbers(computeActivityLaborUnits('h1', asgs, resources), 'laborUnits');
      assertNoBadNumbers(computeActivityExpensesSummary(undefined), 'expEmpty');
      assertNoBadNumbers(computeActivityExpensesSummary(hostileAct.expenses), 'expHostile');
      const bd = computeActivityCostBreakdown(hostileAct, asgs, resources, 'EGP', []);
      assertNoBadNumbers(bd, 'costBreakdown');
      expect(bd.labor.budgeted).toBe(500);
      expect(bd.equipment.budgeted).toBe(1000);
      expect(bd.expenses.budgeted).toBe(1000); // -100 clamped to 0
    });

    it('round-trips every v3.7–v4.0 field cleanly through both .xer and JSON Backup', () => {
      const calendars = makeCalendars();
      const wbs: WBSNode[] = [
        { id: 'w-1', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false },
      ];
      const acts: Activity[] = [
        makeAct('a1', 'RT-1', 'w-1', {
          p6ActivityType: 'TT_Rsrc',
          durationType: 'DT_FixedQty',
          calendarId: 'cal-7d',
          percentCompleteType: 'CP_Units',
          expectedFinish: '2026-03-10',
          suspendDate: '2026-02-01',
          resumeDate: '2026-02-05',
          primaryResourceId: 'res-1',
          expenses: [
            { id: 'ex1', name: 'Soil Test', category: 'testing', budgetedCost: 3000, actualCost: 1500, remainingCost: 1500 },
          ],
          notebookEntries: [
            { id: 'n1', topic: 'risk', content: 'Groundwater dewatering risk', updatedAt: '2026-01-20T09:00:00.000Z' },
          ],
        }),
      ];
      const bundle: ProjectBundle = {
        project: makeProject(),
        calendars,
        wbsNodes: wbs,
        activities: acts,
        dependencies: [],
        resources: [],
        assignments: [],
        exchangeRates: [],
        baselines: [],
        baselineActivities: [],
        baselineAssignments: [],
      };

      // XER round-trip
      const parsed = parseXer(exportXer(bundle));
      const xAct = parsed.bundle.activities[0]!;
      expect(getActivityP6Type(xAct)).toBe('TT_Rsrc');
      expect(getActivityDurationType(xAct)).toBe('DT_FixedQty');
      expect(xAct.percentCompleteType).toBe('CP_Units');
      expect(xAct.expectedFinish).toBe('2026-03-10');
      expect(xAct.suspendDate).toBe('2026-02-01');
      expect(xAct.resumeDate).toBe('2026-02-05');
      expect(parsed.bundle.calendars.find((c) => c.id === xAct.calendarId)?.name).toBe('7-Day Workweek');

      // JSON Backup round-trip
      const restoredEnv = parseAndValidateJsonBackup(serializeJsonBackup([bundle]));
      expect(restoredEnv.ok).toBe(true);
      if (!restoredEnv.ok) return;
      const jAct = restoredEnv.envelope.projects[0]!.activities[0]!;
      expect(jAct.expenses).toHaveLength(1);
      expect(jAct.notebookEntries).toHaveLength(1);
      expect(jAct.primaryResourceId).toBe('res-1');
    });
  });

  // ════════════════════════════════════════════════════════════════════════
  // SUITE 3: All 79 Static + 10 Dynamic Activity Code Columns (89 Total!) & Benchmark
  // ════════════════════════════════════════════════════════════════════════
  describe('Suite 3: All 89 P6 Columns, Overrides & 500-Task Benchmark', () => {
    it('evaluates all 89 columns in EN & AR with zero errors/NaN/[object Object] and benchmarks 500 tasks', () => {
      const calendars = makeCalendars();
      const codeTypes: ActivityCodeType[] = Array.from({ length: 10 }, (_, i) => ({
        id: `ct-${i + 1}`,
        projectId: PROJECT_ID,
        name: `Code ${i + 1}`,
        nameAr: `كود ${i + 1}`,
        order: i + 1,
      }));
      const codeValues: ActivityCodeValue[] = codeTypes.map((ct, i) => ({
        id: `cv-${i + 1}`,
        projectId: PROJECT_ID,
        codeTypeId: ct.id,
        code: `V${i + 1}`,
        name: `Value ${i + 1}`,
        nameAr: `قيمة ${i + 1}`,
        color: '#2563eb',
        order: 1,
      }));
      const wbs: WBSNode[] = [
        { id: 'w-root', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Root', nameAr: 'الجذر', sortOrder: 1, isCollapsed: false },
        { id: 'w-sub', projectId: PROJECT_ID, parentId: 'w-root', code: '1.1', name: 'Sub', nameAr: 'فرعي', sortOrder: 2, isCollapsed: false },
      ];
      const resources: Resource[] = [
        { id: 'r1', projectId: PROJECT_ID, code: 'L1', name: 'Crew', nameAr: 'فريق', type: 'labor', rateUnit: 'day', unitLabel: 'hr', standardRate: 100, currency: 'EGP' },
        { id: 'r2', projectId: PROJECT_ID, code: 'E1', name: 'Excavator', nameAr: 'حفار', type: 'equipment', rateUnit: 'day', unitLabel: 'day', standardRate: 500, currency: 'EGP' },
      ];

      const activities: Activity[] = [];
      const assignments: ResourceAssignment[] = [];
      const p6Cycle = ['TT_Task', 'TT_Rsrc', 'TT_Mile', 'TT_FinMile', 'TT_LOE', 'TT_WBS'] as const;
      for (let i = 0; i < 500; i++) {
        const id = `a-${i}`;
        const p6 = p6Cycle[i % p6Cycle.length]!;
        const isMile = p6 === 'TT_Mile' || p6 === 'TT_FinMile';
        const cvMap: Record<string, string> = {};
        if (i % 2 === 0) cvMap['ct-1'] = 'cv-1';
        activities.push(
          makeAct(id, `A${String(i + 1).padStart(4, '0')}`, i % 2 === 0 ? 'w-root' : 'w-sub', {
            name: `Task ${i + 1}`,
            nameAr: `مهمة عربية ${i + 1}`,
            p6ActivityType: p6,
            nodeType: isMile ? 'milestone' : p6 === 'TT_LOE' || p6 === 'TT_WBS' ? 'loe' : 'task',
            milestoneType: p6 === 'TT_Mile' ? 'start' : isMile ? 'finish' : undefined,
            durationDays: isMile ? 0 : 5 + (i % 10),
            physicalPercentComplete: i % 100,
            durationPercentComplete: i % 100,
            expectedFinish: i % 5 === 0 ? '2026-06-15' : undefined,
            suspendDate: i % 9 === 0 ? '2026-02-01' : undefined,
            resumeDate: i % 9 === 0 ? '2026-02-03' : undefined,
            expenses: i % 4 === 0 ? [{ id: `ex-${i}`, name: 'Permit', category: 'permits', budgetedCost: 1000, actualCost: 500, remainingCost: 500 }] : undefined,
            codeValues: cvMap,
            sortOrder: i,
          }),
        );
        if (!isMile && i % 3 === 0) {
          assignments.push({
            id: `asg-${i}`,
            projectId: PROJECT_ID,
            activityId: id,
            resourceId: i % 6 === 0 ? 'r1' : 'r2',
            plannedUnits: 20,
            actualUnits: 8,
            remainingUnits: 12,
          });
        }
      }

      const sched = computeSchedule({
        project: makeProject(),
        calendars,
        wbsNodes: wbs,
        activities,
        dependencies: [],
        resources,
        assignments,
        exchangeRates: [],
      });
      expect(sched.ok).toBe(true);
      if (!sched.ok) return;

      const allColIds: WbsColumnId[] = [
        ...WBS_COLUMN_DEFS.map((d) => d.id),
        ...codeTypes.map((ct): WbsColumnId => `ac:${ct.id}`),
      ];
      expect(allColIds.length).toBe(89);

      // Stress hostile ColumnOverrides
      expect(clampColumnOverride({ customTitle: '', widthPx: -100 })?.widthPx).toBe(40);
      expect(clampColumnOverride({ customTitle: 'X'.repeat(500), widthPx: 9999 })?.customTitle?.length).toBe(80);
      expect(clampColumnOverride({ widthPx: Number.NaN })).toBeUndefined();
      expect(clampColumnOverride({ align: 'justify' as unknown as 'left' })).toBeUndefined();

      for (const locale of ['en', 'ar'] as const) {
        const ctx = buildColumnFormatContext({
          locale,
          baseCurrency: 'EGP',
          defaultCalendarId: 'cal-6d',
          dataDate: '2026-01-20',
          calendars,
          wbsNodes: wbs,
          activities,
          dependencies: [],
          baselineActivities: [],
          activeBaselineId: null,
          scheduledActivities: sched.activities,
          resources,
          assignments,
          codeValues,
        });

        for (const cid of allColIds) {
          const def = getColumnDef(cid, codeTypes)!;
          expect(def, `Missing def for ${cid}`).toBeDefined();
          const state: WbsColumnState = { id: cid, visible: true, width: def.defaultWidth };
          assertCleanString(resolveColumnHeaderLabel(state, def, locale), `hdr ${cid} ${locale}`);
          const w = resolveColumnWidth(state, def);
          expect(Number.isFinite(w) && w >= 40 && w <= 420).toBe(true);
          expect(['left', 'center', 'right']).toContain(resolveColumnAlign(state, def));

          // Evaluate on representative activity + WBS + Group rows
          assertCleanString(formatActivityCell(cid, activities[0]!, sched.activities[activities[0]!.id], ctx).text, `act ${cid} ${locale}`);
          assertCleanString(formatWbsCell(cid, wbs[0]!, sched.wbsRollups[wbs[0]!.id], ctx).text, `wbs ${cid} ${locale}`);
          assertCleanString(formatGroupCell(cid, 'Group A', sched.wbsRollups[wbs[0]!.id]!, ctx).text, `grp ${cid} ${locale}`);
        }
      }

      // Benchmark all 89 columns × 500 tasks
      const ctxBench = buildColumnFormatContext({
        locale: 'en',
        baseCurrency: 'EGP',
        defaultCalendarId: 'cal-6d',
        dataDate: '2026-01-20',
        calendars,
        wbsNodes: wbs,
        activities,
        dependencies: [],
        baselineActivities: [],
        activeBaselineId: null,
        scheduledActivities: sched.activities,
        resources,
        assignments,
        codeValues,
      });
      const t0 = performance.now();
      for (const act of activities) {
        const s = sched.activities[act.id];
        for (const cid of allColIds) {
          formatActivityCell(cid, act, s, ctxBench);
        }
      }
      const renderMs = performance.now() - t0;
      console.log(JSON.stringify({ suite: '89cols-x-500tasks', renderMs: Number(renderMs.toFixed(2)) }));
      expect(Number.isFinite(renderMs)).toBe(true);
    });
  });

  // ════════════════════════════════════════════════════════════════════════
  // SUITE 4: Multi-Page PDF Layout Engine Stress (ganttPdfLayout.ts)
  // ════════════════════════════════════════════════════════════════════════
  describe('Suite 4: Multi-Page PDF Layout Stress', () => {
    it('handles 1 col, 13 cols, and 45 cols with wide Arabic customTitle overrides with zero NaN/loops', () => {
      const codeTypes: ActivityCodeType[] = [
        { id: 'zone', projectId: PROJECT_ID, name: 'Zone', nameAr: 'المنطقة', order: 1 },
      ];
      const sets: WbsColumnState[][] = [
        [{ id: 'name', visible: true, width: 220 }],
        normalizeColumnConfig(WBS_COLUMN_DEFS.slice(0, 13).map((d) => ({ id: d.id, visible: true, width: d.defaultWidth })), codeTypes),
        [
          ...WBS_COLUMN_DEFS.slice(0, 44).map((d, i) => ({
            id: d.id,
            visible: true,
            width: i % 5 === 0 ? 380 : d.defaultWidth,
            override:
              i % 4 === 0
                ? { customTitle: `عنوان عربي مخصص ${i + 1}`, widthPx: i % 8 === 0 ? 400 : 140, align: 'center' as const }
                : undefined,
          })),
          { id: 'ac:zone' as WbsColumnId, visible: true, width: 120 },
        ],
      ];

      for (const locale of ['en', 'ar'] as const) {
        for (const cols of sets) {
          const preset = createDefaultPrintPreset(locale);
          const plan = computeGanttPdfLayout({
            preset,
            visibleColumns: cols,
            locale,
            rowCount: 120,
            rangeStartEpoch: 20454,
            rangeEndEpoch: 20654,
            codeTypes,
          });
          expect(plan.totalPages).toBeGreaterThanOrEqual(1);
          expect(plan.columns.length).toBe(cols.length);
          assertNoBadNumbers(plan.columns, `pdf.cols.${cols.length}.${locale}`);
          assertNoBadNumbers(plan.pages, `pdf.pages.${cols.length}.${locale}`);
          for (const col of plan.columns) {
            assertCleanString(col.label, `pdf.label.${col.id}`);
            expect(col.widthMm).toBeGreaterThan(0);
          }
          // Verify custom override preserved in PDF output
          const customCol = cols.find((c) => c.override?.customTitle);
          if (customCol) {
            const pdfMatch = plan.columns.find((c) => c.id === customCol.id);
            expect(pdfMatch?.label).toBe(customCol.override!.customTitle);
          }
        }
      }
    });
  });
});
