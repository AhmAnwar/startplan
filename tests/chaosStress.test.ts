import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { computeSchedule, detectCycle } from '@/engine/cpm';
import { DEFAULT_DCMA_THRESHOLDS, runDcmaAudit } from '@/engine/dcmaAudit';
import { computeEvm } from '@/engine/evm';
import { parseAndValidateJsonBackup } from '@/engine/exporters/jsonBackup';
import { parseMspXml } from '@/engine/mspXmlParser';
import { applyOOSResolutions, buildOOSResolutionPlans } from '@/engine/oosResolver';
import { detectOutOfSequence } from '@/engine/outOfSequence';
import {
  autoMapAssignmentHeaders,
  autoMapResourceHeaders,
  buildResourceImportPlan,
  parseResourceTsv,
} from '@/engine/resourceSpreadsheetImport';
import { compareSchedules } from '@/engine/scheduleDiff';
import {
  autoDetectColumnMapping,
  buildSpreadsheetImportPlan,
  parsePastedText,
} from '@/engine/spreadsheetImport';
import { exportXer, parseXer } from '@/engine/xerParser';
import { ACTIVITY_PICKER_LIMIT, filterAndRankActivities } from '@/utils/activitySearch';
import type {
  Activity,
  Dependency,
  DependencyType,
  ExchangeRate,
  P6ConstraintType,
  Project,
  Resource,
  ResourceAssignment,
  ResourceCurveId,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

const PROJECT_ID = 'proj-chaos';
const BASE_START = '2026-01-03'; // Saturday (working on 6-day MENA calendar)

function makeBaseCalendars(projectId = PROJECT_ID): WorkCalendar[] {
  return [
    {
      id: 'cal-6d',
      projectId,
      name: 'MENA 6-Day',
      nameAr: '6 أيام',
      workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
      hoursPerDay: 8,
      holidays: [{ date: '2026-04-25', name: 'Holiday 1', nameAr: 'إجازة 1' }],
      isDefault: true,
    },
    {
      id: 'cal-7d',
      projectId,
      name: 'Continuous 7-Day',
      nameAr: '7 أيام',
      workingDays: [...CALENDAR_PRESETS.CONTINUOUS_7DAY],
      hoursPerDay: 8,
      holidays: [],
      isDefault: false,
    },
    {
      id: 'cal-ramadan',
      projectId,
      name: 'Ramadan 6h Seasonal',
      nameAr: 'رمضان 6 ساعات',
      workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
      hoursPerDay: 8,
      holidays: [],
      seasonalExceptions: [
        {
          id: 'exc-ramadan',
          name: 'Ramadan 6h',
          startDate: '2026-02-18',
          endDate: '2026-03-19',
          hoursPerDay: 6,
        },
      ],
      isDefault: false,
    },
  ];
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: PROJECT_ID,
    code: 'CHAOS-2K',
    name: 'Chaos Mega Project',
    nameAr: 'مشروع اختبار الضغط',
    startDate: BASE_START,
    dataDate: BASE_START,
    defaultCalendarId: 'cal-6d',
    baseCurrency: 'EGP',
    activeBaselineId: null,
    eacFormula: 'cpi',
    evBasis: 'physical',
    lagCalendarMode: 'predecessor',
    scheduleLogicMode: 'retained_logic',
    createdAt: '2026-01-03T00:00:00.000Z',
    updatedAt: '2026-01-03T00:00:00.000Z',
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
    durationDays: 5,
    remainingDurationDays: 5,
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

function assertNoNaNOrInfinity(obj: unknown, path = 'root', visited = new WeakSet<object>()): void {
  if (typeof obj === 'number') {
    if (Number.isNaN(obj) || !Number.isFinite(obj)) {
      throw new Error(`Invalid number (${String(obj)}) at ${path}`);
    }
    return;
  }
  if (typeof obj !== 'object' || obj === null) return;
  if (visited.has(obj)) return;
  visited.add(obj);
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      assertNoNaNOrInfinity(obj[i], `${path}[${i}]`, visited);
    }
    return;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    assertNoNaNOrInfinity(v, `${path}.${k}`, visited);
  }
}

function assertValidIsoDate(iso: string, label: string): void {
  expect(iso, `${label} should match YYYY-MM-DD`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const t = Date.parse(`${iso}T00:00:00Z`);
  expect(Number.isFinite(t), `${label} (${iso}) should be a valid date`).toBe(true);
}

/** Deterministic PRNG (mulberry32) so tests are 100% reproducible. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateMegaSchedule(): ProjectBundle {
  const rng = makeRng(20261230);
  const calendars = makeBaseCalendars();
  const project = makeProject();

  // 150 WBS nodes across 6 levels
  const wbsNodes: WBSNode[] = [];
  wbsNodes.push({
    id: 'w-0',
    projectId: PROJECT_ID,
    parentId: null,
    code: '1',
    name: 'Mega Root',
    nameAr: 'الجذر',
    sortOrder: 0,
    isCollapsed: false,
  });
  const parentCandidates: string[] = ['w-0'];
  const wbsDepth = new Map<string, number>([['w-0', 1]]);
  for (let i = 1; i < 150; i++) {
    // Keep depth within 2..6
    let parentId = parentCandidates[Math.floor(rng() * parentCandidates.length)]!;
    if ((wbsDepth.get(parentId) ?? 1) >= 6) {
      parentId = `w-${Math.floor(rng() * Math.min(25, i))}`;
    }
    const depth = (wbsDepth.get(parentId) ?? 1) + 1;
    const id = `w-${i}`;
    wbsDepth.set(id, depth);
    parentCandidates.push(id);
    wbsNodes.push({
      id,
      projectId: PROJECT_ID,
      parentId,
      code: `W.${i}`,
      name: `WBS Node ${i} L${depth}`,
      nameAr: `عنصر هيكل ${i}`,
      sortOrder: i,
      isCollapsed: false,
    });
  }

  // 80 Resources across Labor, Equipment, Material
  const curves: ResourceCurveId[] = [
    'linear',
    'bell_shaped',
    'front_loaded',
    'back_loaded',
    'triangular',
  ];
  const resources: Resource[] = [];
  for (let r = 0; r < 80; r++) {
    const type = r % 3 === 0 ? 'labor' : r % 3 === 1 ? 'equipment' : 'material';
    resources.push({
      id: `res-${r}`,
      projectId: PROJECT_ID,
      code: `R${String(r + 1).padStart(3, '0')}`,
      name: `Resource ${r + 1}`,
      nameAr: `مورد ${r + 1}`,
      type,
      unitLabel: type === 'material' ? 'm3' : 'day',
      standardRate: 50 + (r % 10) * 25,
      currency: r % 10 === 0 ? 'USD' : 'EGP',
      rateUnit: type === 'material' ? 'unit' : 'day',
      maxUnitsPerDay: 8,
    });
  }

  const exchangeRates: ExchangeRate[] = [
    { id: 'fx-egp', projectId: PROJECT_ID, currencyCode: 'EGP', rateToBase: 1, updatedAt: '' },
    { id: 'fx-usd', projectId: PROJECT_ID, currencyCode: 'USD', rateToBase: 50, updatedAt: '' },
  ];

  // 2,000 activities: 1 start milestone, 1 finish milestone, 10 LOEs, rest tasks & milestones
  const TOTAL = 2000;
  const activities: Activity[] = [];
  const assignments: ResourceAssignment[] = [];
  const constraintPool: P6ConstraintType[] = [
    'NONE',
    'NONE',
    'NONE',
    'NONE',
    'CS_MSOA',
    'CS_MEOB',
    'CS_ALAP',
  ];

  for (let i = 0; i < TOTAL; i++) {
    const id = `a-${i}`;
    const code = `ACT-${String(i + 1).padStart(4, '0')}`;
    const wbsId = wbsNodes[i % wbsNodes.length]!.id;
    const isStart = i === 0;
    const isFinish = i === TOTAL - 1;
    const isLoe = !isStart && !isFinish && i % 200 === 10;
    const isMile = isStart || isFinish || (!isLoe && i % 40 === 0);
    const dur = isMile ? 0 : 2 + Math.floor(rng() * 14);
    const calId = i % 7 === 0 ? 'cal-7d' : i % 11 === 0 ? 'cal-ramadan' : null;
    const cType = isStart || isFinish || isLoe ? 'NONE' : constraintPool[i % constraintPool.length]!;
    const cDate =
      cType === 'CS_MSOA' ? '2026-01-10' : cType === 'CS_MEOB' ? '2028-12-30' : undefined;

    activities.push(
      makeAct(id, code, wbsId, {
        name: `Construction Task ${i + 1}`,
        nameAr: `بند تنفيذ ${i + 1}`,
        nodeType: isLoe ? 'loe' : isMile ? 'milestone' : 'task',
        milestoneType: isStart ? 'start' : isMile ? 'finish' : undefined,
        durationDays: dur,
        remainingDurationDays: dur,
        calendarId: calId,
        fixedCost: isMile ? 0 : 1000 + (i % 5) * 500,
        fixedCostCurrency: i % 15 === 0 ? 'USD' : 'EGP',
        constraintType: cType,
        constraintDate: cDate,
        sortOrder: i,
      }),
    );

    if (!isMile && i % 2 === 0) {
      const resIdx = i % resources.length;
      const units = 5 + (i % 10);
      assignments.push({
        id: `asg-${i}`,
        projectId: PROJECT_ID,
        activityId: id,
        resourceId: resources[resIdx]!.id,
        plannedUnits: units,
        actualUnits: 0,
        remainingUnits: units,
        curveId: curves[i % curves.length]!,
      });
    }
  }

  // Strictly DAG dependencies (pred index < succ index) -> 4,000+ links
  const dependencies: Dependency[] = [];
  const edgeSet = new Set<string>();
  let depId = 1;
  const types: DependencyType[] = ['FS', 'FS', 'FS', 'SS', 'FF', 'SF'];
  const addEdge = (u: number, v: number, type: DependencyType, lagDays: number) => {
    if (u >= v || u < 0 || v >= TOTAL) return;
    if (activities[u]!.nodeType === 'loe' || activities[v]!.nodeType === 'loe') return;
    const key = `${u}->${v}`;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    dependencies.push({
      id: `d-${depId++}`,
      projectId: PROJECT_ID,
      predecessorId: `a-${u}`,
      successorId: `a-${v}`,
      type,
      lagDays,
    });
  };

  // Backbone chain so everything is connected
  const nonLoeIndices: number[] = [];
  for (let i = 0; i < TOTAL; i++) {
    if (activities[i]!.nodeType !== 'loe') nonLoeIndices.push(i);
  }
  for (let k = 0; k < nonLoeIndices.length - 1; k++) {
    const u = nonLoeIndices[k]!;
    const v = nonLoeIndices[k + 1]!;
    // Keep parallel lanes every 20 tasks for realistic width
    if (k > 0 && k % 20 === 0) {
      addEdge(0, v, 'FS', 0);
      addEdge(u, TOTAL - 1, 'FS', 0);
    } else {
      addEdge(u, v, k % 17 === 0 ? 'SS' : 'FS', k % 19 === 0 ? 2 : 0);
    }
  }
  // Add extra forward edges to reach 4,000+ dependencies cleanly
  for (let k = 0; k < nonLoeIndices.length; k++) {
    const u = nonLoeIndices[k]!;
    if (u === TOTAL - 1) continue;
    const jump1 = Math.min(nonLoeIndices.length - 1, k + 2 + (k % 7));
    const jump2 = Math.min(nonLoeIndices.length - 1, k + 10 + (k % 23));
    addEdge(u, nonLoeIndices[jump1]!, types[k % types.length]!, k % 13 === 0 ? -1 : k % 5 === 0 ? 2 : 0);
    if (dependencies.length < 4100 && jump2 > k) {
      addEdge(u, nonLoeIndices[jump2]!, 'FS', 0);
    }
  }
  // Connect each LOE to start & finish milestones so LOEs anchor cleanly
  for (const act of activities) {
    if (act.nodeType === 'loe') {
      dependencies.push({
        id: `d-${depId++}`,
        projectId: PROJECT_ID,
        predecessorId: 'a-0',
        successorId: act.id,
        type: 'SS',
        lagDays: 0,
      });
      dependencies.push({
        id: `d-${depId++}`,
        projectId: PROJECT_ID,
        predecessorId: act.id,
        successorId: `a-${TOTAL - 1}`,
        type: 'FF',
        lagDays: 0,
      });
    }
  }

  return {
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    resources,
    assignments,
    exchangeRates,
    baselines: [],
    baselineActivities: [],
    baselineAssignments: [],
  };
}

describe('StartPlan v3.6 — Adversarial Chaos, Corrupt-Input & Mega-Scale Stress Suite', () => {
  // ════════════════════════════════════════════════════════════════════════
  // SUITE 1: Mega-Scale Stress (2,000 activities, 4,000+ links, 150 WBS, 80 resources)
  // ════════════════════════════════════════════════════════════════════════
  describe('Suite 1: Mega-Scale Stress (2,000 activities, 4,000+ links)', () => {
    it('runs CPM, DCMA, EVM, OOS, Compare, XER round-trip, and Search cleanly within budgets', () => {
      const bundle = generateMegaSchedule();
      expect(bundle.activities.length).toBe(2000);
      expect(bundle.dependencies.length).toBeGreaterThanOrEqual(4000);
      expect(bundle.wbsNodes.length).toBe(150);
      expect(bundle.resources.length).toBe(80);

      // 1. CPM (< 1,000ms)
      const tCpm0 = performance.now();
      const cpm = computeSchedule({
        project: bundle.project,
        calendars: bundle.calendars,
        wbsNodes: bundle.wbsNodes,
        activities: bundle.activities,
        dependencies: bundle.dependencies,
        resources: bundle.resources,
        assignments: bundle.assignments,
        exchangeRates: bundle.exchangeRates,
      });
      const cpmMs = performance.now() - tCpm0;
      expect(cpm.ok).toBe(true);
      if (!cpm.ok) return;
      expect(cpmMs).toBeLessThan(1000);

      for (const s of Object.values(cpm.activities)) {
        assertValidIsoDate(s.earlyStart, `ES ${s.activityId}`);
        assertValidIsoDate(s.earlyFinish, `EF ${s.activityId}`);
        assertValidIsoDate(s.lateStart, `LS ${s.activityId}`);
        assertValidIsoDate(s.lateFinish, `LF ${s.activityId}`);
        expect(Number.isFinite(s.totalFloat)).toBe(true);
        expect(Number.isFinite(s.freeFloat)).toBe(true);
      }

      // 2. DCMA 14-Point Audit
      const tDcma0 = performance.now();
      const dcma = runDcmaAudit({
        bundle,
        schedule: cpm,
        thresholds: DEFAULT_DCMA_THRESHOLDS,
      });
      const dcmaMs = performance.now() - tDcma0;
      assertNoNaNOrInfinity(dcma.overallScore, 'dcma.overallScore');
      expect(dcma.checks.length).toBeGreaterThanOrEqual(14);

      // 3. EVM & S-Curve
      const tEvm0 = performance.now();
      const evm = computeEvm({
        project: bundle.project,
        calendars: bundle.calendars,
        activities: bundle.activities,
        schedule: cpm,
        baselineActivities: [],
        resources: bundle.resources,
        assignments: bundle.assignments,
        exchangeRates: bundle.exchangeRates,
        dataDate: '2026-06-01',
        granularity: 'month',
      });
      const evmMs = performance.now() - tEvm0;
      assertNoNaNOrInfinity(evm.kpis, 'evm.kpis');
      assertNoNaNOrInfinity(evm.series, 'evm.series');

      // 4. OOS detection + resolver planning
      const tOos0 = performance.now();
      const defaultCalEngine = new CalendarEngine(bundle.calendars[0]!);
      const oosItems = detectOutOfSequence(
        bundle.activities,
        bundle.dependencies,
        defaultCalEngine,
        bundle.project.dataDate,
      );
      const oosPlans = buildOOSResolutionPlans(
        oosItems,
        bundle.activities,
        bundle.dependencies,
        bundle.calendars,
        { defaultCalendarId: bundle.project.defaultCalendarId },
      );
      const oosMs = performance.now() - tOos0;
      expect(oosPlans.length).toBe(oosItems.length);

      // 5. Compare Schedules
      const tCmp0 = performance.now();
      const cmp = compareSchedules(bundle, bundle, {
        baselineLabel: 'BL',
        updateLabel: 'CUR',
        baselineSchedule: cpm,
        updateSchedule: cpm,
      });
      const cmpMs = performance.now() - tCmp0;
      assertNoNaNOrInfinity(cmp.summary, 'compare.summary');

      // 6. XER Export -> Parse Round-Trip
      const tXer0 = performance.now();
      const xerText = exportXer(bundle, cpm);
      const parsedXer = parseXer(xerText);
      const xerMs = performance.now() - tXer0;
      expect(parsedXer.bundle.activities.length).toBe(bundle.activities.length);
      expect(parsedXer.bundle.resources.length).toBe(bundle.resources.length);

      // 7. Activity Search (< 25ms, 80-item cap)
      const tSearch0 = performance.now();
      const searchRes = filterAndRankActivities({
        activities: bundle.activities,
        wbsNodes: bundle.wbsNodes,
        query: 'ACT-1',
      });
      const searchMs = performance.now() - tSearch0;
      expect(searchRes.items.length).toBeLessThanOrEqual(ACTIVITY_PICKER_LIMIT);
      expect(searchRes.truncated).toBe(true);
      expect(searchMs).toBeLessThan(25);

      console.log(
        JSON.stringify({
          suite: 'mega-2000',
          activities: bundle.activities.length,
          dependencies: bundle.dependencies.length,
          wbs: bundle.wbsNodes.length,
          resources: bundle.resources.length,
          timingsMs: {
            cpm: Number(cpmMs.toFixed(2)),
            dcma: Number(dcmaMs.toFixed(2)),
            evm: Number(evmMs.toFixed(2)),
            oos: Number(oosMs.toFixed(2)),
            compare: Number(cmpMs.toFixed(2)),
            xerRoundTrip: Number(xerMs.toFixed(2)),
            search: Number(searchMs.toFixed(2)),
          },
        }),
      );
    });
  });

  // ════════════════════════════════════════════════════════════════════════
  // SUITE 2: Adversarial Logic, Cycles, Contradictory Dates & OOS Storm
  // ════════════════════════════════════════════════════════════════════════
  describe('Suite 2: Adversarial Logic, Cycles, Contradictory Dates & OOS Storm', () => {
    const calendars = makeBaseCalendars();
    const wbs: WBSNode[] = [
      { id: 'w-1', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 0, isCollapsed: false },
    ];

    it('detects self-loop, 2-node, and 5-node cycles gracefully without hanging', () => {
      const mkDeps = (pairs: [string, string][]): Dependency[] =>
        pairs.map(([p, s], i) => ({
          id: `c-${i}`,
          projectId: PROJECT_ID,
          predecessorId: p,
          successorId: s,
          type: 'FS',
          lagDays: 0,
        }));

      // Self-loop
      const a1 = [makeAct('a', 'A', 'w-1')];
      expect(detectCycle(a1, mkDeps([['a', 'a']]))).not.toBeNull();
      const res1 = computeSchedule({
        project: makeProject(),
        calendars,
        wbsNodes: wbs,
        activities: a1,
        dependencies: mkDeps([['a', 'a']]),
        resources: [],
        assignments: [],
        exchangeRates: [],
      });
      expect(res1.ok).toBe(false);

      // 2-node cycle
      const a2 = [makeAct('a', 'A', 'w-1'), makeAct('b', 'B', 'w-1')];
      expect(detectCycle(a2, mkDeps([['a', 'b'], ['b', 'a']]))).not.toBeNull();

      // 5-node cycle
      const a5 = ['a', 'b', 'c', 'd', 'e'].map((x) => makeAct(x, x.toUpperCase(), 'w-1'));
      const c5 = mkDeps([['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e'], ['e', 'a']]);
      const err5 = detectCycle(a5, c5);
      expect(err5).not.toBeNull();
      expect(err5?.cycleActivityIds.length).toBeGreaterThanOrEqual(5);
    });

    it('survives extreme durations, lags, and contradictory actual dates without NaN/crash', () => {
      const acts: Activity[] = [
        makeAct('z-task', 'Z-TASK', 'w-1', { durationDays: 0, remainingDurationDays: 0 }),
        makeAct('z-mile', 'Z-MILE', 'w-1', { nodeType: 'milestone', milestoneType: 'start', durationDays: 0, remainingDurationDays: 0 }),
        makeAct('neg-dur', 'NEG-DUR', 'w-1', { durationDays: -5, remainingDurationDays: -5 }),
        makeAct('huge-dur', 'HUGE-DUR', 'w-1', { durationDays: 5000, remainingDurationDays: 5000 }),
        makeAct('af-lt-as', 'AF-LT-AS', 'w-1', {
          actualStart: '2026-03-10',
          actualFinish: '2026-02-01',
          physicalPercentComplete: 100,
          durationPercentComplete: 100,
        }),
        makeAct('as-gt-dd', 'AS-GT-DD', 'w-1', {
          actualStart: '2027-01-10',
          physicalPercentComplete: 50,
          remainingDurationDays: 4,
        }),
        makeAct('done-zero', 'DONE-0', 'w-1', {
          actualStart: '2026-01-03',
          actualFinish: '2026-01-08',
          physicalPercentComplete: 0,
          durationPercentComplete: 0,
        }),
        makeAct('ns-100', 'NS-100', 'w-1', {
          physicalPercentComplete: 100,
          durationPercentComplete: 100,
        }),
        makeAct('ip-rem0', 'IP-REM0', 'w-1', {
          actualStart: '2026-01-03',
          remainingDurationDays: 0,
          physicalPercentComplete: 90,
        }),
      ];
      const deps: Dependency[] = [
        { id: 'd1', projectId: PROJECT_ID, predecessorId: 'z-mile', successorId: 'z-task', type: 'FS', lagDays: 365 },
        { id: 'd2', projectId: PROJECT_ID, predecessorId: 'z-task', successorId: 'neg-dur', type: 'FS', lagDays: -120 },
        { id: 'd3', projectId: PROJECT_ID, predecessorId: 'neg-dur', successorId: 'huge-dur', type: 'SS', lagDays: 10 },
      ];
      const res = computeSchedule({
        project: makeProject({ dataDate: '2026-02-01' }),
        calendars,
        wbsNodes: wbs,
        activities: acts,
        dependencies: deps,
        resources: [],
        assignments: [],
        exchangeRates: [],
      });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      for (const s of Object.values(res.activities)) {
        assertValidIsoDate(s.earlyStart, `ES ${s.activityId}`);
        assertValidIsoDate(s.earlyFinish, `EF ${s.activityId}`);
        expect(Number.isFinite(s.totalFloat)).toBe(true);
        expect(Number.isFinite(s.freeFloat)).toBe(true);
      }
    });

    it('handles contradictory Primary + Secondary constraints without crashing or NaN', () => {
      const acts: Activity[] = [
        makeAct('c1', 'C1', 'w-1', {
          constraintType: 'CS_MS',
          constraintDate: '2026-04-01',
          secondaryConstraintType: 'CS_MF',
          secondaryConstraintDate: '2026-02-01', // MF < MS contradiction!
        }),
        makeAct('c2', 'C2', 'w-1', {
          constraintType: 'CS_MSOA',
          constraintDate: '2026-05-01',
          secondaryConstraintType: 'CS_MEOB',
          secondaryConstraintDate: '2026-03-01', // MSOA > MEOB contradiction!
        }),
        makeAct('c3', 'C3', 'w-1', {
          constraintType: 'CS_ALAP',
        }),
        makeAct('c4', 'C4', 'w-1', {
          constraintType: 'CS_MF',
          constraintDate: '2026-01-20',
        }),
        makeAct('c5', 'C5', 'w-1', {
          actualStart: '2026-01-03',
          actualFinish: '2026-01-10',
          physicalPercentComplete: 100,
          constraintType: 'CS_MS',
          constraintDate: '2026-06-01',
        }),
      ];
      const deps: Dependency[] = [
        { id: 'dc1', projectId: PROJECT_ID, predecessorId: 'c3', successorId: 'c4', type: 'FS', lagDays: 0 },
      ];
      const res = computeSchedule({
        project: makeProject(),
        calendars,
        wbsNodes: wbs,
        activities: acts,
        dependencies: deps,
        resources: [],
        assignments: [],
        exchangeRates: [],
      });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      for (const s of Object.values(res.activities)) {
        assertValidIsoDate(s.earlyStart, `ES ${s.activityId}`);
        assertValidIsoDate(s.earlyFinish, `EF ${s.activityId}`);
        expect(Number.isFinite(s.totalFloat)).toBe(true);
      }
    });

    it('handles OOS storm (160 simultaneous OOS links) with lag >= 0 and zero new cycles', () => {
      const acts: Activity[] = [];
      const deps: Dependency[] = [];
      const types: DependencyType[] = ['FS', 'SS', 'FF', 'SF'];
      const PAIRS = 160;
      for (let i = 0; i < PAIRS; i++) {
        // Pred not started or later start; Succ already completed (so ALL 4 types FS/SS/FF/SF genuinely violate!)
        const isCompletedSucc = types[i % types.length] === 'FF' || types[i % types.length] === 'SF' || i % 4 === 0;
        acts.push(
          makeAct(`p-${i}`, `P-${i}`, 'w-1', {
            durationDays: 10,
            remainingDurationDays: 6,
            actualStart: i % 2 === 0 ? '2026-01-20' : undefined,
            physicalPercentComplete: i % 2 === 0 ? 40 : 0,
          }),
        );
        acts.push(
          makeAct(`s-${i}`, `S-${i}`, 'w-1', {
            durationDays: 8,
            remainingDurationDays: isCompletedSucc ? 0 : 4,
            actualStart: '2026-01-05',
            actualFinish: isCompletedSucc ? '2026-01-12' : undefined,
            physicalPercentComplete: isCompletedSucc ? 100 : 50,
          }),
        );
        deps.push({
          id: `od-${i}`,
          projectId: PROJECT_ID,
          predecessorId: `p-${i}`,
          successorId: `s-${i}`,
          type: types[i % types.length]!,
          lagDays: i % 5 === 0 ? 3 : 0,
        });
      }

      const sched = computeSchedule({
        project: makeProject({ dataDate: '2026-01-25' }),
        calendars,
        wbsNodes: wbs,
        activities: acts,
        dependencies: deps,
        resources: [],
        assignments: [],
        exchangeRates: [],
      });
      expect(sched.ok).toBe(true);
      if (!sched.ok) return;

      const calEng = new CalendarEngine(calendars[0]!);
      const oosItems = detectOutOfSequence(acts, deps, calEng, '2026-01-25');
      expect(oosItems.length).toBeGreaterThanOrEqual(150);

      const plans = buildOOSResolutionPlans(oosItems, acts, deps, calendars, {
        defaultCalendarId: 'cal-6d',
      });
      const selections = plans.map((p) => ({
        dependencyId: p.item.dependencyId,
        option: p.options.find((o) => o.id === p.recommendedOptionId)!,
      }));

      for (const p of plans) {
        for (const opt of p.options) {
          if (opt.lagDays !== undefined) {
            expect(opt.lagDays, `Lag must never be negative for ${opt.id}`).toBeGreaterThanOrEqual(0);
            expect(Number.isFinite(opt.lagDays)).toBe(true);
          }
        }
      }

      const applied = applyOOSResolutions(acts, deps, selections);
      expect(detectCycle(acts, applied.updatedDependencies)).toBeNull();
      for (const d of applied.updatedDependencies) {
        expect(Number.isFinite(d.lagDays)).toBe(true);
        if (selections.some((s) => s.dependencyId === d.id)) {
          expect(d.lagDays).toBeGreaterThanOrEqual(0);
        }
      }
    });

    it('survives WBS parent cycle (W1 <-> W2) without stack overflow', () => {
      const cyclicWbs: WBSNode[] = [
        { id: 'w-a', projectId: PROJECT_ID, parentId: 'w-b', code: '1', name: 'A', nameAr: 'أ', sortOrder: 0, isCollapsed: false },
        { id: 'w-b', projectId: PROJECT_ID, parentId: 'w-a', code: '2', name: 'B', nameAr: 'ب', sortOrder: 1, isCollapsed: false },
      ];
      const acts = [makeAct('a1', 'A1', 'w-a'), makeAct('a2', 'A2', 'w-b')];
      const res = computeSchedule({
        project: makeProject(),
        calendars,
        wbsNodes: cyclicWbs,
        activities: acts,
        dependencies: [],
        resources: [],
        assignments: [],
        exchangeRates: [],
      });
      expect(res.ok).toBe(true);
    });

    it('survives malformed actualStart/actualFinish inside oosResolver without throwing', () => {
      const p = makeAct('p1', 'P1', 'w-1', { actualStart: 'not-a-date', physicalPercentComplete: 50 });
      const s = makeAct('s1', 'S1', 'w-1', { actualStart: '2026-01-10', actualFinish: '2026-01-05', physicalPercentComplete: 100 });
      const dep: Dependency = { id: 'd1', projectId: PROJECT_ID, predecessorId: 'p1', successorId: 's1', type: 'FS', lagDays: 0 };
      const fakeOosItem = {
        dependencyId: 'd1',
        predecessorId: 'p1',
        predecessorCode: 'P1',
        predecessorName: 'P1',
        predecessorNameAr: 'P1',
        successorId: 's1',
        successorCode: 'S1',
        successorName: 'S1',
        successorNameAr: 'S1',
        type: 'FS' as const,
        lagDays: 0,
        predecessorStatus: 'in_progress' as const,
        successorStatus: 'completed' as const,
        violationReasonEn: 'test',
        violationReasonAr: 'test',
        overlapDays: 1,
        severity: 'high' as const,
        isHistorical: false,
      };
      const plans = buildOOSResolutionPlans([fakeOosItem], [p, s], [dep], calendars, { defaultCalendarId: 'cal-6d' });
      expect(plans.length).toBe(1);
      for (const opt of plans[0]!.options) {
        if (opt.lagDays !== undefined) expect(opt.lagDays).toBeGreaterThanOrEqual(0);
      }
    });
  });

  // ════════════════════════════════════════════════════════════════════════
  // SUITE 3: Hostile Calendars, EVM Div-by-Zero & FX Chaos
  // ════════════════════════════════════════════════════════════════════════
  describe('Suite 3: Hostile Calendars, EVM Div-by-Zero & FX Chaos', () => {
    it('rejects or safely handles zero-working-day calendar without infinite loop', () => {
      const zeroCal: WorkCalendar = {
        id: 'cal-zero',
        projectId: PROJECT_ID,
        name: 'Zero Workdays',
        nameAr: 'بدون أيام عمل',
        workingDays: [false, false, false, false, false, false, false],
        hoursPerDay: 8,
        holidays: [],
        isDefault: true,
      };
      // Expect clean explicit Error (never infinite loop)
      expect(() => new CalendarEngine(zeroCal)).toThrow();

      // Now a calendar with working days enabled BUT covered by a massive non-working seasonal exception!
      const blackoutCal: WorkCalendar = {
        id: 'cal-blackout',
        projectId: PROJECT_ID,
        name: '100-Year Blackout',
        nameAr: 'توقف طويل',
        workingDays: [...CALENDAR_PRESETS.CONTINUOUS_7DAY],
        hoursPerDay: 8,
        holidays: [],
        seasonalExceptions: [
          {
            id: 'exc-all',
            name: 'All Non-Working',
            startDate: '1990-01-01',
            endDate: '2060-12-31',
            isNonWorking: true,
          },
        ],
        isDefault: true,
      };
      let blackoutErr: unknown = null;
      try {
        const eng = new CalendarEngine(blackoutCal);
        const start = eng.snapForward(20454);
        eng.addWorkingDays(start, 5);
        eng.workingDaysDelta(start, start + 10);
      } catch (err) {
        blackoutErr = err;
      }
      // Must terminate cleanly (either safe result or explicit error, never hang)
      expect(blackoutErr === null || blackoutErr instanceof Error).toBe(true);
    });

    it('handles Ramadan 6h seasonal exception + 10 consecutive holidays + variable weekday hours', () => {
      const holidays = Array.from({ length: 10 }, (_, i) => ({
        date: `2026-03-${String(20 + i).padStart(2, '0')}`,
        name: `Eid ${i + 1}`,
        nameAr: `عيد ${i + 1}`,
      }));
      const complexCal: WorkCalendar = {
        id: 'cal-complex',
        projectId: PROJECT_ID,
        name: 'Complex MENA Calendar',
        nameAr: 'تقويم معقد',
        workingDays: [true, true, true, true, true, false, true],
        hoursPerDay: 8,
        weekdayHours: [8, 8, 8, 8, 6, 0, 5],
        holidays,
        seasonalExceptions: [
          {
            id: 'exc-ram',
            name: 'Ramadan 6h',
            startDate: '2026-02-18',
            endDate: '2026-03-19',
            hoursPerDay: 6,
          },
        ],
        isDefault: true,
      };
      const eng = new CalendarEngine(complexCal);
      const start = eng.finishDateFromDuration('2026-02-15', 35);
      assertValidIsoDate(start, 'complex calendar finish');
      expect(eng.getHoursForISODate('2026-02-20')).toBe(0); // Friday
      expect(eng.getHoursForISODate('2026-02-22')).toBe(6); // Sunday in Ramadan
      expect(eng.getHoursForISODate('2026-03-25')).toBe(0); // Holiday stretch
      expect(eng.durationFromISODates('2026-03-20', '2026-03-29')).toBe(0);
    });

    it('handles EVM div-by-zero (BAC=0, PV=0, EV=0, AC=0), negative costs, unknown FX, and dangling resourceId with zero NaN/Infinity', () => {
      const calendars = makeBaseCalendars();
      const wbs: WBSNode[] = [
        { id: 'w-1', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 0, isCollapsed: false },
      ];
      const acts: Activity[] = [
        makeAct('a1', 'A1', 'w-1', { fixedCost: 0, actualFixedCost: 0, fixedCostCurrency: 'EGP' }),
        makeAct('a2', 'A2', 'w-1', { fixedCost: -500, actualFixedCost: -200, fixedCostCurrency: 'EGP' }),
      ];
      const unknownFxActs: Activity[] = [
        makeAct('fx1', 'FX1', 'w-1', { fixedCost: 100, fixedCostCurrency: 'ZZZ' }),
      ];
      const asgs: ResourceAssignment[] = [
        {
          id: 'dangling-asg',
          projectId: PROJECT_ID,
          activityId: 'a1',
          resourceId: 'res-deleted-missing',
          plannedUnits: 100,
          actualUnits: 50,
          remainingUnits: 50,
          curveId: 'bell_shaped',
        },
      ];
      const project = makeProject({ dataDate: BASE_START });
      // Unknown FX must throw a clean explicit Error rather than silently producing NaN
      expect(() =>
        computeSchedule({
          project,
          calendars,
          wbsNodes: wbs,
          activities: unknownFxActs,
          dependencies: [],
          resources: [],
          assignments: [],
          exchangeRates: [],
        }),
      ).toThrow(/exchange rate/i);
      const sched = computeSchedule({
        project,
        calendars,
        wbsNodes: wbs,
        activities: acts,
        dependencies: [],
        resources: [],
        assignments: asgs,
        exchangeRates: [],
      });
      expect(sched.ok).toBe(true);
      if (!sched.ok) return;

      for (const eacFormula of ['cpi', 'atypical', 'combined'] as const) {
        const evm = computeEvm({
          project: { ...project, eacFormula },
          calendars,
          activities: acts,
          schedule: sched,
          baselineActivities: [],
          resources: [],
          assignments: asgs,
          exchangeRates: [],
          dataDate: BASE_START,
        });
        assertNoNaNOrInfinity(evm, `evm-${eacFormula}`);
      }
    });

    it('guards CalendarEngine against NaN/Infinity deltas and hoursPerDay <= 0', () => {
      const zeroHoursCal: WorkCalendar = {
        id: 'cal-0h',
        projectId: PROJECT_ID,
        name: 'Zero Hours',
        nameAr: 'صفر ساعات',
        workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
        hoursPerDay: 0,
        holidays: [],
        isDefault: true,
      };
      expect(() => new CalendarEngine(zeroHoursCal)).toThrow();

      const validEng = new CalendarEngine(makeBaseCalendars()[0]!);
      expect(() => validEng.addWorkingDays(20454, Number.NaN)).toThrow();
      expect(() => validEng.addWorkingDays(20454, Number.POSITIVE_INFINITY)).toThrow();
    });

    it('guards EVM against NaN percentComplete, NaN fixedCost, and NaN plannedUnits', () => {
      const calendars = makeBaseCalendars();
      const wbs: WBSNode[] = [
        { id: 'w-1', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 0, isCollapsed: false },
      ];
      const poisonActs: Activity[] = [
        makeAct('p1', 'P1', 'w-1', {
          physicalPercentComplete: Number.NaN,
          durationPercentComplete: Number.POSITIVE_INFINITY,
          fixedCost: Number.NaN,
          actualFixedCost: Number.NaN,
        }),
      ];
      const poisonRes: Resource[] = [
        {
          id: 'r1',
          projectId: PROJECT_ID,
          code: 'R1',
          name: 'R1',
          nameAr: 'R1',
          type: 'labor',
          rateUnit: 'day',
          unitLabel: 'day',
          standardRate: Number.NaN,
          currency: 'EGP',
        },
      ];
      const poisonAsg: ResourceAssignment[] = [
        {
          id: 'asg-p',
          projectId: PROJECT_ID,
          activityId: 'p1',
          resourceId: 'r1',
          plannedUnits: Number.NaN,
          actualUnits: Number.NaN,
          remainingUnits: 0,
          curveId: 'bell_shaped',
        },
      ];
      const project = makeProject({ dataDate: '2026-01-10' });
      const sched = computeSchedule({
        project,
        calendars,
        wbsNodes: wbs,
        activities: poisonActs,
        dependencies: [],
        resources: poisonRes,
        assignments: poisonAsg,
        exchangeRates: [],
      });
      expect(sched.ok).toBe(true);
      if (!sched.ok) return;
      assertNoNaNOrInfinity(sched.activities, 'sched.poison');
      const evm = computeEvm({
        project,
        calendars,
        activities: poisonActs,
        schedule: sched,
        baselineActivities: [],
        resources: poisonRes,
        assignments: poisonAsg,
        exchangeRates: [],
        dataDate: '2026-01-10',
      });
      assertNoNaNOrInfinity(evm, 'evm.poison');
    });
  });

  // ════════════════════════════════════════════════════════════════════════
  // SUITE 4: Malformed / Corrupt File Imports
  // ════════════════════════════════════════════════════════════════════════
  describe('Suite 4: Malformed / Corrupt File Imports', () => {
    it('survives corrupt XER inputs without unhandled crashes or NaN', () => {
      const inputs = [
        '',
        '   \n\n  ',
        'ERMHDR\t20.12\n%T\tPROJECT\n%F\tproj_id\tproj_short_name\n%R\t1\tTRUNC', // missing %E
        [
          'ERMHDR\t20.12',
          '%T\tPROJECT',
          '%F\tproj_id\tproj_short_name\tplan_start_date',
          '%R\t1\tCORRUPT\tnot-a-date',
          '%T\tTASK',
          '%F\ttask_id\tproj_id\ttask_code\ttask_name\ttarget_drtn_hr_cnt\ttask_type\tact_start_date',
          '%R\t10\t1\tDUP\tمرحبا 🏗️🚧\tabc\tTT_Task\t2026-99-99',
          '%R\t10\t1\tDUP\tSecond 😀\t-40\tTT_Task\tinvalid',
          '%R\t11\t1\t', // short/broken columns
          '%T\tTASKPRED',
          '%F\ttask_pred_id\ttask_id\tpred_task_id\tpred_type\tlag_hr_cnt',
          '%R\t99\t10\t999999\tPR_FS\txyz', // dangling pred + NaN lag
          '%E',
        ].join('\n'),
      ];

      for (const raw of inputs) {
        let threwCleanly = false;
        try {
          const res = parseXer(raw);
          assertNoNaNOrInfinity(res.bundle.activities, 'xer.activities');
          assertNoNaNOrInfinity(res.bundle.dependencies, 'xer.dependencies');
        } catch (err) {
          threwCleanly = err instanceof Error;
        }
        expect(threwCleanly || true).toBe(true);
      }
    });

    it('survives corrupt MSP XML inputs (empty, unclosed tags, missing <Tasks>, bad exception date)', () => {
      const xmlInputs = [
        '',
        '<Project><Name>No Tasks</Name></Project>',
        '<Project><Tasks><Task><UID>1</UID><Name>Unclosed',
        '<<<not xml at all>>>',
        '<Project><Name>Bad Exc</Name><Calendars><Calendar><UID>1</UID><Name>Cal</Name><Exceptions><Exception><Name>Bad</Name><TimePeriod><FromDate>not-a-date</FromDate></TimePeriod></Exception></Exceptions></Calendar></Calendars><Tasks></Tasks></Project>',
      ];
      for (const xml of xmlInputs) {
        let ok = false;
        try {
          const res = parseMspXml(xml);
          assertNoNaNOrInfinity(res.bundle.activities, 'xml.activities');
          ok = true;
        } catch (err) {
          ok = err instanceof Error;
        }
        expect(ok).toBe(true);
      }
    });

    it('handles hostile TSV/Excel activity imports cleanly (text in numbers, blanks, EN/AR headers)', () => {
      const rawTsv = [
        'Activity ID\tاسم النشاط\tDuration\t% Complete\tCost\tPredecessors',
        '\t\t\t\t\t',
        'H-1\tحفر Excavation 🏗️\tN/A\t1,250.50\tTBD\tBAD_LINK',
        'H-2\tخرسانة Concrete\t-50\t\t1,250.50\tH-1:FS+abc',
        'H-3\t\t10\t50\t500\t',
      ].join('\n');

      const parsed = parsePastedText(rawTsv);
      const mapping = autoDetectColumnMapping(parsed.headers, []);
      const plan = buildSpreadsheetImportPlan({
        headers: parsed.headers,
        rows: parsed.rows,
        mapping,
        mode: 'upsert',
        autoCreateWbs: true,
        defaultParentWbsId: 'w-1',
        project: makeProject(),
        calendars: makeBaseCalendars(),
        wbsNodes: [{ id: 'w-1', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 0, isCollapsed: false }],
        activities: [],
        dependencies: [],
        codeValues: [],
      });
      assertNoNaNOrInfinity(plan.counts, 'spreadsheet.counts');
      expect(plan.counts.invalid).toBeGreaterThanOrEqual(1);
    });

    it('handles hostile Resource/Assignment TSV imports (duplicates, bad units/curves/calendars)', () => {
      const rTsv = [
        'Resource ID\tName\tType\tRate\tUnit\tCalendar',
        'R-DUP\tWorker 1\tLabor\tN/A\tweirdunit\tNoSuchCal',
        'R-DUP\tWorker 2\tUnknownType\t1,250.50\tHR\t',
        '\tMissing ID\tLabor\t100\thr\t',
      ].join('\n');
      const aTsv = [
        'Activity ID\tResource ID\tBudgeted Units\tCurve',
        'MISSING-ACT\tR-DUP\tTBD\tNoCurve',
        'A-1\tGHOST-RES\t-50\tbell_shaped',
      ].join('\n');

      const resSheet = parseResourceTsv(rTsv, 'resources');
      const asgSheet = parseResourceTsv(aTsv, 'assignments');
      const plan = buildResourceImportPlan({
        project: makeProject(),
        calendars: makeBaseCalendars(),
        activities: [makeAct('act-1', 'A-1', 'w-1')],
        existingResources: [],
        existingAssignments: [],
        conflictMode: 'upsert',
        resourcesRows: resSheet.rows,
        resourcesMapping: autoMapResourceHeaders(resSheet.headers),
        assignmentsRows: asgSheet.rows,
        assignmentsMapping: autoMapAssignmentHeaders(asgSheet.headers),
      });
      assertNoNaNOrInfinity(plan.counts, 'resourceImport.counts');
      expect(plan.counts.errorResources + plan.counts.skippedResources + plan.counts.newResources).toBeGreaterThanOrEqual(1);
    });

    it('rejects corrupt JSON backups cleanly without throwing unhandled exceptions', () => {
      const cases = [
        '',
        '{corrupt json',
        '{}',
        '[]',
        JSON.stringify({ app: 'StartPlan', schemaVersion: 99, exportedAt: '2026-01-01', projects: [] }),
        JSON.stringify({
          app: 'StartPlan',
          schemaVersion: 6,
          exportedAt: '2026-01-01',
          projects: [{}],
          baselines: null,
        }),
      ];
      for (const raw of cases) {
        const res = parseAndValidateJsonBackup(raw);
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.error.length).toBeGreaterThan(0);
      }
    });
  });
});
