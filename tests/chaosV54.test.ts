import { describe, expect, it } from 'vitest';
import { performance } from 'node:perf_hooks';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { computeSchedule, detectCycle } from '@/engine/cpm';
import { formatDateForDisplay } from '@/engine/dateFormat';
import {
  combineDateTime,
  extractDateOnly,
  parseISODate,
  splitDateTime,
} from '@/engine/dateUtils';
import {
  DEFAULT_GENERAL_EPS_ID,
  DEFAULT_ROOT_EPS_ID,
  addEpsNode,
  buildEpsTree,
  cloneBundleWithNewProjectId,
  createDefaultEpsNodes,
  cutPasteEpsNode,
  deleteEpsNode,
  exportEpsPortfolioJson,
  importEpsPortfolioJson,
  moveEpsNode,
} from '@/engine/eps';
import { detectOutOfSequence } from '@/engine/outOfSequence';
import {
  applyOOSResolutions,
  buildOOSResolutionPlans,
} from '@/engine/oosResolver';
import { buildWbsPickerRows } from '@/utils/activitySearch';
import {
  normalizeMilestoneActuals,
  suggestDefaultLinkType,
} from '@/utils/activityTypes';
import { exportXer, parseXer } from '@/engine/xerParser';
import type {
  Activity,
  Dependency,
  Project,
  Resource,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { EpsNode, ProjectRecord, ProjectSummary } from '@/types/eps';
import type { ProjectBundle } from '@/types/io';

const CAL_6D: WorkCalendar = {
  id: 'CAL-1',
  projectId: 'p-base',
  name: '6-Day Workweek',
  nameAr: '6 أيام عمل',
  workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};

function makeBaseBundle(projectId: string, code: string, startDate: string): ProjectBundle {
  const project: Project = {
    id: projectId,
    code,
    name: `Project ${code}`,
    nameAr: `مشروع ${code}`,
    startDate,
    dataDate: startDate,
    defaultCalendarId: 'CAL-1',
    baseCurrency: 'EGP',
    activeBaselineId: null,
    eacFormula: 'cpi',
    evBasis: 'physical',
    lagCalendarMode: 'predecessor',
    scheduleLogicMode: 'retained_logic',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const wbs: WBSNode[] = [
    { id: 'W1', projectId, parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false },
  ];
  const res: Resource = {
    id: 'R-1',
    projectId,
    code: 'R-1',
    name: 'Site Engineer',
    nameAr: 'مهندس موقع',
    type: 'labor',
    rateUnit: 'day',
    unitLabel: 'day',
    standardRate: 1000,
    currency: 'EGP',
  };
  const acts: Activity[] = [
    {
      id: 'A1000',
      projectId,
      wbsId: 'W1',
      activityCode: 'A1000',
      name: 'Excavation',
      nameAr: 'الحفر',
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
      sortOrder: 1,
    },
    {
      id: 'A1010',
      projectId,
      wbsId: 'W1',
      activityCode: 'A1010',
      name: 'Foundation',
      nameAr: 'الأساسات',
      nodeType: 'task',
      durationDays: 8,
      remainingDurationDays: 8,
      calendarId: null,
      durationPercentComplete: 0,
      physicalPercentComplete: 0,
      fixedCost: 0,
      fixedCostCurrency: 'EGP',
      actualFixedCost: 0,
      constraintType: 'NONE',
      sortOrder: 2,
    },
  ];
  return {
    project,
    calendars: [{ ...CAL_6D, projectId }],
    wbsNodes: wbs,
    activities: acts,
    dependencies: [
      { id: 'D1', projectId, predecessorId: 'A1000', successorId: 'A1010', type: 'FS', lagDays: 0 },
    ],
    resources: [res],
    assignments: [],
    exchangeRates: [],
    baselines: [],
    baselineActivities: [],
    baselineAssignments: [],
  };
}

describe('StartPlan v5.4 — Round-3 Adversarial Chaos & Scale QA (v5.0–v5.3)', () => {
  describe('Suite 1: EPS Portfolio Scale (50 Projects), Isolation & Tree Corruption', () => {
    it('builds 15 nested EPS nodes + 50 colliding projects under 50ms with exact rollups & zero orphan leaks', () => {
      let nodes = createDefaultEpsNodes();
      let parentId = DEFAULT_ROOT_EPS_ID;
      // 6 levels deep chain + sibling branches = 15 total nodes
      const createdIds: string[] = [];
      for (let depth = 1; depth <= 5; depth++) {
        const res = addEpsNode(nodes, parentId, { code: `L${depth}`, name: `Level ${depth}` });
        nodes = res.nextNodes;
        createdIds.push(res.created.id);
        parentId = res.created.id;
      }
      for (let i = 0; i < 8; i++) {
        const targetParent = createdIds[i % createdIds.length]!;
        const res = addEpsNode(nodes, targetParent, { code: `BR-${i + 1}`, name: `Branch ${i + 1}` });
        nodes = res.nextNodes;
        createdIds.push(res.created.id);
      }
      expect(nodes.length).toBe(15);

      const allEpsIds = nodes.map((n) => n.id);
      const summaries: ProjectSummary[] = [];
      const records: ProjectRecord[] = [];
      let expectedTotalActivities = 0;
      let expectedMinStart = '9999-12-31';
      let expectedMaxFinish = '0000-01-01';

      for (let i = 0; i < 50; i++) {
        const month = String((i % 12) + 1).padStart(2, '0');
        const day = String((i % 20) + 1).padStart(2, '0');
        const startDate = `2026-${month}-${day}`;
        const finishDate = `2027-${month}-${day}`;
        const actCount = 10 + (i % 7);
        expectedTotalActivities += actCount;
        if (startDate < expectedMinStart) expectedMinStart = startDate;
        if (finishDate > expectedMaxFinish) expectedMaxFinish = finishDate;

        const base = makeBaseBundle(`orig-${i}`, `P-${i + 1}`, startDate);
        const isolated = cloneBundleWithNewProjectId(base, `proj-${i + 1}`);
        const sum: ProjectSummary = {
          id: isolated.project.id,
          epsId: allEpsIds[i % allEpsIds.length]!,
          code: `P-${i + 1}`,
          name: `Portfolio Proj ${i + 1}`,
          startDate,
          finishDate,
          dataDate: startDate,
          activityCount: actCount,
          updatedAt: '2026-06-01T00:00:00.000Z',
        };
        summaries.push(sum);
        records.push({ ...sum, snapshot: isolated });
      }

      const t0 = performance.now();
      const rows = buildEpsTree(nodes, summaries);
      const epsMs = Number((performance.now() - t0).toFixed(2));
      console.log(JSON.stringify({ suite: 'eps-50', nodes: nodes.length, projects: 50, buildEpsTreeMs: epsMs }));

      expect(epsMs).toBeLessThan(50);
      const rootRow = rows.find((r) => r.kind === 'eps' && r.node.id === DEFAULT_ROOT_EPS_ID)!;
      expect(rootRow.kind).toBe('eps');
      if (rootRow.kind === 'eps') {
        expect(rootRow.startDate).toBe(expectedMinStart);
        expect(rootRow.finishDate).toBe(expectedMaxFinish);
        expect(rootRow.activityCount).toBe(expectedTotalActivities);
        expect(rootRow.projectCount).toBe(50);
      }

      // Collapsing deep node hides all its descendants with zero orphan leaks
      const deepCollapsed = buildEpsTree(nodes, summaries, new Set([createdIds[1]!]));
      expect(deepCollapsed.some((r) => r.kind === 'eps' && r.node.id === createdIds[2])).toBe(false);
      expect(deepCollapsed.some((r) => r.kind === 'eps' && r.node.id === createdIds[4])).toBe(false);

      // Collapsing root emits strictly 1 row (no orphan leaks)
      const rootCollapsed = buildEpsTree(nodes, summaries, new Set([DEFAULT_ROOT_EPS_ID]));
      expect(rootCollapsed.length).toBe(1);

      // Strict isolation: mutating Project #12 must NEVER affect Project #37
      const p12 = records[11]!;
      const p37 = records[36]!;
      const p12ResBefore = p12.snapshot.resources[0]!.id;
      const p37ResBefore = p37.snapshot.resources[0]!.id;
      expect(p12ResBefore).not.toBe(p37ResBefore);
      p12.snapshot.resources[0]!.standardRate = 99999;
      p12.snapshot.activities[0]!.durationDays = 777;
      expect(p37.snapshot.resources[0]!.standardRate).toBe(1000);
      expect(p37.snapshot.activities[0]!.durationDays).toBe(10);

      // Round-trip portfolio JSON
      const json = exportEpsPortfolioJson(nodes, records);
      const parsed = importEpsPortfolioJson(json);
      expect(parsed.ok).toBe(true);
    });

    it('survives cyclic EPS trees, self-parents, dangling parentIds, illegal moves, and corrupt JSON', () => {
      const broken: EpsNode[] = [
        { id: 'E1', code: 'E1', name: 'Cycle 1', parentId: 'E2', order: 10 },
        { id: 'E2', code: 'E2', name: 'Cycle 2', parentId: 'E1', order: 20 },
        { id: 'E3', code: 'E3', name: 'Self', parentId: 'E3', order: 30 },
        { id: 'E4', code: 'E4', name: 'Dangling', parentId: 'MISSING', order: 40 },
      ];
      const sums: ProjectSummary[] = [
        {
          id: 'p-orphan',
          epsId: 'NO_SUCH_EPS',
          code: 'ORP',
          name: 'Orphan',
          startDate: '2026-01-01',
          finishDate: '2026-02-01',
          dataDate: '2026-01-01',
          activityCount: 4,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ];
      const rows = buildEpsTree(broken, sums);
      expect(rows.filter((r) => r.kind === 'eps').length).toBe(4);
      expect(rows.filter((r) => r.kind === 'project').length).toBe(1);

      // Illegal root delete, self/descendant cut-paste, indent cycle checks
      const def = createDefaultEpsNodes();
      expect(deleteEpsNode(def, sums, DEFAULT_ROOT_EPS_ID).ok).toBe(false);
      expect(cutPasteEpsNode(def, DEFAULT_ROOT_EPS_ID, DEFAULT_GENERAL_EPS_ID).ok).toBe(false);
      expect(cutPasteEpsNode(def, DEFAULT_ROOT_EPS_ID, DEFAULT_ROOT_EPS_ID).ok).toBe(false);
      expect(moveEpsNode(def, DEFAULT_ROOT_EPS_ID, 'indent').length).toBe(def.length);

      // Corrupt portfolio JSON payloads
      expect(importEpsPortfolioJson('').ok).toBe(false);
      expect(importEpsPortfolioJson('{}').ok).toBe(false);
      expect(importEpsPortfolioJson('{"app":"StartPlanEPS","epsNodes":null,"projectRecords":[]}').ok).toBe(false);
      expect(
        importEpsPortfolioJson(
          JSON.stringify({
            app: 'StartPlanEPS',
            schemaVersion: 1,
            epsNodes: [{ id: 'x' }], // malformed missing code/name/parentId
            projectRecords: [{ id: 'p1', snapshot: null }], // invalid snapshot!
          }),
        ).ok,
      ).toBe(false);
    });
  });

  describe('Suite 2: OOS Resolver No-Op & Cycle-Lock Storm', () => {
    it('emits ZERO no-ops, ZERO negative lags, ZERO unsafe cycle reversals, and handles forced no-ops', () => {
      const calEng = new CalendarEngine(CAL_6D);
      const makeAct = (id: string, extra: Partial<Activity> = {}): Activity => ({
        id,
        projectId: 'p-oos',
        wbsId: 'W1',
        activityCode: id.toUpperCase(),
        name: id,
        nameAr: id,
        nodeType: 'task',
        durationDays: 10,
        remainingDurationDays: 5,
        calendarId: null,
        durationPercentComplete: 0,
        physicalPercentComplete: 0,
        fixedCost: 0,
        fixedCostCurrency: 'EGP',
        actualFixedCost: 0,
        constraintType: 'NONE',
        sortOrder: 1,
        ...extra,
      });

      const acts: Activity[] = [
        // SS +0d with -40d offset (succ started way before pred)
        makeAct('ss_pred', { actualStart: '2026-03-10', physicalPercentComplete: 20 }),
        makeAct('ss_succ', { actualStart: '2026-01-10', physicalPercentComplete: 50 }),
        // FF +0d with -15d offset (succ finished before pred)
        makeAct('ff_pred', { actualStart: '2026-01-10', actualFinish: '2026-02-20', physicalPercentComplete: 100 }),
        makeAct('ff_succ', { actualStart: '2026-01-05', actualFinish: '2026-02-01', physicalPercentComplete: 100 }),
        // SF +0d where pred not started, succ completed
        makeAct('sf_pred', { physicalPercentComplete: 0 }),
        makeAct('sf_succ', { actualStart: '2026-01-05', actualFinish: '2026-01-15', physicalPercentComplete: 100 }),
        // Cycle-locked 4-node chain: c1 -> c2 -> c3 -> c4 AND c1 ->(SS+0d OOS) c4
        makeAct('c1', { actualStart: '2026-03-01', physicalPercentComplete: 10 }),
        makeAct('c2', { actualStart: '2026-01-04', actualFinish: '2026-01-10', physicalPercentComplete: 100 }),
        makeAct('c3', { actualStart: '2026-01-11', actualFinish: '2026-01-15', physicalPercentComplete: 100 }),
        makeAct('c4', { actualStart: '2026-01-16', physicalPercentComplete: 40 }),
        // FS +0d where pred not started, succ active
        makeAct('fs_pred', { physicalPercentComplete: 0 }),
        makeAct('fs_succ', { actualStart: '2026-01-10', physicalPercentComplete: 30 }),
      ];
      const deps: Dependency[] = [
        { id: 'd-ss', projectId: 'p-oos', predecessorId: 'ss_pred', successorId: 'ss_succ', type: 'SS', lagDays: 0 },
        { id: 'd-ff', projectId: 'p-oos', predecessorId: 'ff_pred', successorId: 'ff_succ', type: 'FF', lagDays: 0 },
        { id: 'd-sf', projectId: 'p-oos', predecessorId: 'sf_pred', successorId: 'sf_succ', type: 'SF', lagDays: 0 },
        { id: 'd-fs', projectId: 'p-oos', predecessorId: 'fs_pred', successorId: 'fs_succ', type: 'FS', lagDays: 0 },
        { id: 'd-c12', projectId: 'p-oos', predecessorId: 'c1', successorId: 'c2', type: 'FS', lagDays: 0 },
        { id: 'd-c23', projectId: 'p-oos', predecessorId: 'c2', successorId: 'c3', type: 'FS', lagDays: 0 },
        { id: 'd-c34', projectId: 'p-oos', predecessorId: 'c3', successorId: 'c4', type: 'FS', lagDays: 0 },
        { id: 'd-c14', projectId: 'p-oos', predecessorId: 'c1', successorId: 'c4', type: 'SS', lagDays: 0 },
      ];

      const oosBefore = detectOutOfSequence(acts, deps, calEng, '2026-03-15');
      expect(oosBefore.length).toBeGreaterThanOrEqual(4);

      const plans = buildOOSResolutionPlans(oosBefore, acts, deps, [CAL_6D]);
      const depById = new Map(deps.map((d) => [d.id, d]));

      for (const plan of plans) {
        const dep = depById.get(plan.item.dependencyId)!;
        for (const opt of plan.options) {
          // ZERO negative lags
          if (opt.lagDays !== undefined) expect(opt.lagDays).toBeGreaterThanOrEqual(0);
          // ZERO no-op options
          if (opt.kind === 'adjust_lag' || opt.kind === 'convert_link') {
            const isSame = opt.type === dep.type && (opt.lagDays ?? 0) === dep.lagDays;
            expect(isSame).toBe(false);
          }
          // ZERO unsafe cycle reversals enabled
          if (opt.kind === 'reverse_link' && !opt.disabled) {
            const testDeps = deps.map((d) =>
              d.id === dep.id
                ? { ...d, predecessorId: dep.successorId, successorId: dep.predecessorId }
                : d,
            );
            expect(detectCycle(acts, testDeps)).toBeNull();
          }
        }
      }

      // Specifically check cycle-locked d-c14 blocks reverse_link
      const c14Plan = plans.find((p) => p.item.dependencyId === 'd-c14')!;
      expect(c14Plan.options.some((o) => o.kind === 'reverse_link' && o.disabled)).toBe(true);
      expect(c14Plan.options.find((o) => o.id === c14Plan.recommendedOptionId)!.kind).toBe('remove_link');

      // Apply all recommended safe fixes -> strictly reduces OOS count & introduces 0 cycles
      const applied = applyOOSResolutions(
        acts,
        deps,
        plans.map((p) => ({
          dependencyId: p.item.dependencyId,
          option: p.options.find((o) => o.id === p.recommendedOptionId)!,
        })),
      );
      expect(detectCycle(acts, applied.updatedDependencies)).toBeNull();
      const oosAfter = detectOutOfSequence(acts, applied.updatedDependencies, calEng, '2026-03-15');
      expect(oosAfter.length).toBeLessThan(oosBefore.length);
      for (const e of applied.logEntries) {
        expect(e.after).not.toBe(e.before);
      }

      // Forced no-op on FF +0d and SS +0d yields 0 log entries & 0 modified deps
      const forcedNoOp = applyOOSResolutions(acts, deps, [
        {
          dependencyId: 'd-ss',
          option: {
            id: 'noop-ss',
            kind: 'adjust_lag',
            dependencyId: 'd-ss',
            predecessorId: 'ss_pred',
            successorId: 'ss_succ',
            type: 'SS',
            lagDays: 0,
            labelEn: 'noop',
            labelAr: 'noop',
            reasonEn: 'noop',
            reasonAr: 'noop',
            recommended: false,
          },
        },
        {
          dependencyId: 'd-ff',
          option: {
            id: 'noop-ff',
            kind: 'adjust_lag',
            dependencyId: 'd-ff',
            predecessorId: 'ff_pred',
            successorId: 'ff_succ',
            type: 'FF',
            lagDays: 0,
            labelEn: 'noop',
            labelAr: 'noop',
            reasonEn: 'noop',
            reasonAr: 'noop',
            recommended: false,
          },
        },
      ]);
      expect(forcedNoOp.logEntries.length).toBe(0);
      expect(forcedNoOp.modifiedDeps.length).toBe(0);
    });
  });

  describe('Suite 3: WBS Tree SearchableActivityPicker (2,000 Activities + Cycles)', () => {
    it('runs buildWbsPickerRows in < 25ms with cyclic WBS, dangling wbsId, auto-expand & 120-item cap', () => {
      const wbs: WBSNode[] = [];
      for (let i = 0; i < 118; i++) {
        wbs.push({
          id: `W-${i}`,
          projectId: 'p-big',
          parentId: i === 0 ? null : `W-${Math.floor((i - 1) / 3)}`,
          code: `1.${i + 1}`,
          name: `Zone ${i + 1}`,
          nameAr: `منطقة ${i + 1}`,
          sortOrder: i,
          isCollapsed: false,
        });
      }
      // Inject corrupted cycle W1 <-> W2
      wbs.push({ id: 'CYC-1', projectId: 'p-big', parentId: 'CYC-2', code: 'C1', name: 'Cycle 1', nameAr: 'حلقة 1', sortOrder: 200, isCollapsed: false });
      wbs.push({ id: 'CYC-2', projectId: 'p-big', parentId: 'CYC-1', code: 'C2', name: 'Cycle 2', nameAr: 'حلقة 2', sortOrder: 201, isCollapsed: false });

      const acts: Activity[] = [];
      for (let i = 0; i < 2000; i++) {
        const wbsId =
          i === 1998 ? 'GHOST' : i === 1999 ? 'CYC-1' : `W-${i % 100}`; // W-100..W-117 remain empty!
        acts.push({
          id: `A-${i}`,
          projectId: 'p-big',
          wbsId,
          activityCode: `ACT-${String(i + 1).padStart(4, '0')}`,
          name: i % 25 === 0 ? `Special Chiller Install ${i}` : `Concrete Pour ${i}`,
          nameAr: i % 25 === 0 ? `تركيب تشيلر خاص ${i}` : `صب خرسانة ${i}`,
          nodeType: 'task',
          durationDays: 5,
          calendarId: null,
          durationPercentComplete: 0,
          physicalPercentComplete: 0,
          fixedCost: 0,
          fixedCostCurrency: 'EGP',
          actualFixedCost: 0,
          constraintType: 'NONE',
          sortOrder: i,
        });
      }

      const t0 = performance.now();
      const expanded = buildWbsPickerRows({ activities: acts, wbsNodes: wbs, query: '' });
      const expandedMs = Number((performance.now() - t0).toFixed(2));

      const t1 = performance.now();
      const collapsed = buildWbsPickerRows({
        activities: acts,
        wbsNodes: wbs,
        query: '',
        collapsedIds: new Set(['W-0']),
      });
      const collapsedMs = Number((performance.now() - t1).toFixed(2));

      const t2 = performance.now();
      const searchEn = buildWbsPickerRows({
        activities: acts,
        wbsNodes: wbs,
        query: 'chiller',
        collapsedIds: new Set(wbs.map((w) => w.id)),
      });
      const searchMs = Number((performance.now() - t2).toFixed(2));

      const searchAr = buildWbsPickerRows({
        activities: acts,
        wbsNodes: wbs,
        query: 'تشيلر',
        collapsedIds: new Set(wbs.map((w) => w.id)),
      });

      console.log(
        JSON.stringify({
          suite: 'wbs-picker-2000',
          expandedMs,
          collapsedMs,
          searchMs,
          searchEnTotal: searchEn.totalActivities,
          searchArTotal: searchAr.totalActivities,
        }),
      );

      expect(expandedMs).toBeLessThan(25);
      expect(searchMs).toBeLessThan(25);
      expect(expanded.visibleActivities).toBe(120);
      expect(expanded.totalActivities).toBe(2000);
      expect(expanded.truncated).toBe(true);
      // Empty leaf WBS nodes (W-100..W-117) must NOT appear
      expect(expanded.rows.some((r) => r.kind === 'wbs' && r.id === 'W-117')).toBe(false);
      // Collapsed root hides descendants cleanly
      expect(collapsed.rows.some((r) => r.kind === 'wbs' && r.id === 'W-1')).toBe(false);
      // Active search auto-expands matching branches
      expect(searchEn.totalActivities).toBe(80);
      expect(searchEn.rows.every((r) => (r.kind === 'wbs' ? !r.isCollapsed : true))).toBe(true);
      expect(searchAr.totalActivities).toBe(80);
    });
  });

  describe('Suite 4: Single-Date Milestones & Extreme HH:mm DateTime Stress', () => {
    it('handles boundary timestamps 00:00 / 23:59 / 25:99, single-date milestones, CPM/OOS & full 8-field XER round-trip', () => {
      // Extreme dateTime helpers
      expect(splitDateTime('2026-12-31 00:00')).toEqual({ date: '2026-12-31', time: '00:00' });
      expect(splitDateTime('2026-12-31 23:59')).toEqual({ date: '2026-12-31', time: '23:59' });
      expect(splitDateTime('2026-12-31 25:99')).toEqual({ date: '2026-12-31', time: '23:59' });
      expect(splitDateTime('2026-12-31T09:05')).toEqual({ date: '2026-12-31', time: '09:05' });
      expect(splitDateTime('')).toEqual({ date: '', time: '' });
      expect(splitDateTime('garbage')).toEqual({ date: '', time: '' });
      expect(combineDateTime('2026-12-31', '25:99')).toBe('2026-12-31 23:59');
      expect(extractDateOnly('2026-12-31 23:59')).toBe('2026-12-31');
      expect(() => parseISODate('garbage')).toThrow();

      const calEng = new CalendarEngine(CAL_6D);
      expect(formatDateForDisplay('2026-12-31 00:00', 'start', '12h', calEng)).toBe('2026-12-31 12:00 AM');
      expect(formatDateForDisplay('2026-12-31 23:59', 'finish', '24h', calEng)).toBe('2026-12-31 23:59');
      expect(formatDateForDisplay('2026-12-31 23:59', 'finish', '12h', calEng)).toBe('2026-12-31 11:59 PM');
      // Regression: invalid date string must NEVER crash calendarEngine.getHoursForISODate
      expect(formatDateForDisplay('garbage', 'start', '24h', calEng)).toBe('garbage');

      // Single-date milestones + all 8 datetime fields XER round-trip
      const ms: Activity = {
        id: 'MS',
        projectId: 'p-dt54',
        wbsId: 'W1',
        activityCode: 'MS',
        name: 'Start Mile',
        nameAr: 'معلم بداية',
        nodeType: 'milestone',
        p6ActivityType: 'TT_Mile',
        milestoneType: 'start',
        durationDays: 0,
        remainingDurationDays: 0,
        calendarId: null,
        durationPercentComplete: 100,
        physicalPercentComplete: 100,
        actualStart: '2026-05-10 00:00',
        actualFinish: undefined,
        fixedCost: 0,
        fixedCostCurrency: 'EGP',
        actualFixedCost: 0,
        constraintType: 'NONE',
        sortOrder: 1,
      };
      const mf: Activity = {
        id: 'MF',
        projectId: 'p-dt54',
        wbsId: 'W1',
        activityCode: 'MF',
        name: 'Finish Mile',
        nameAr: 'معلم نهاية',
        nodeType: 'milestone',
        p6ActivityType: 'TT_FinMile',
        milestoneType: 'finish',
        durationDays: 0,
        remainingDurationDays: 0,
        calendarId: null,
        durationPercentComplete: 100,
        physicalPercentComplete: 100,
        actualStart: undefined,
        actualFinish: '2026-05-16 23:59', // Saturday (working day on 6-day Fri-off!)
        fixedCost: 0,
        fixedCostCurrency: 'EGP',
        actualFixedCost: 0,
        constraintType: 'NONE',
        sortOrder: 2,
      };
      const task: Activity = {
        id: 'T1',
        projectId: 'p-dt54',
        wbsId: 'W1',
        activityCode: 'T1',
        name: 'Main Task',
        nameAr: 'مهمة رئيسية',
        nodeType: 'task',
        p6ActivityType: 'TT_Task',
        durationDays: 6,
        remainingDurationDays: 0,
        calendarId: null,
        durationPercentComplete: 100,
        physicalPercentComplete: 100,
        actualStart: '2026-05-10 07:15',
        actualFinish: '2026-05-16 18:45',
        expectedFinish: '2026-05-16 19:30',
        suspendDate: '2026-05-12 12:15',
        resumeDate: '2026-05-13 09:45',
        fixedCost: 0,
        fixedCostCurrency: 'EGP',
        actualFixedCost: 0,
        constraintType: 'CS_MSOA',
        constraintDate: '2026-05-10 06:30',
        secondaryConstraintType: 'CS_MEOB',
        secondaryConstraintDate: '2026-05-16 20:00',
        sortOrder: 3,
      };

      expect(suggestDefaultLinkType(ms, task)).toBe('SS');
      expect(suggestDefaultLinkType(task, mf)).toBe('FF');
      expect(normalizeMilestoneActuals({ ...ms, actualStart: undefined }).status).toBe('not_started');
      expect(normalizeMilestoneActuals({ ...mf, actualFinish: undefined }).status).toBe('not_started');

      const bundle: ProjectBundle = {
        project: {
          id: 'p-dt54',
          code: 'DT54',
          name: 'DT54',
          nameAr: 'DT54',
          startDate: '2026-05-10',
          dataDate: '2026-05-18 11:20',
          defaultCalendarId: 'CAL-1',
          baseCurrency: 'EGP',
          activeBaselineId: null,
          eacFormula: 'cpi',
          evBasis: 'physical',
          lagCalendarMode: 'predecessor',
          scheduleLogicMode: 'retained_logic',
          createdAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
        },
        calendars: [{ ...CAL_6D, projectId: 'p-dt54' }],
        wbsNodes: [{ id: 'W1', projectId: 'p-dt54', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false }],
        activities: [ms, task, mf],
        dependencies: [
          { id: 'd1', projectId: 'p-dt54', predecessorId: 'MS', successorId: 'T1', type: 'SS', lagDays: 0 },
          { id: 'd2', projectId: 'p-dt54', predecessorId: 'T1', successorId: 'MF', type: 'FF', lagDays: 0 },
        ],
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
      expect(sched.activities['MS']!.earlyStart).toBe('2026-05-10');
      expect(sched.activities['MF']!.earlyFinish).toBe('2026-05-16');
      expect(detectOutOfSequence(bundle.activities, bundle.dependencies, calEng, bundle.project.dataDate)).toEqual([]);

      // Full 8-field XER datetime round-trip
      const xer = exportXer(bundle, sched);
      const parsed = parseXer(xer);
      const byCode = new Map(parsed.bundle.activities.map((a) => [a.activityCode, a]));

      expect(parsed.bundle.project.dataDate).toBe('2026-05-18 11:20');
      expect(byCode.get('MS')!.actualStart).toBe('2026-05-10 00:00');
      expect(byCode.get('MS')!.actualFinish).toBeUndefined();
      expect(byCode.get('MF')!.actualStart).toBeUndefined();
      expect(byCode.get('MF')!.actualFinish).toBe('2026-05-16 23:59');

      const t = byCode.get('T1')!;
      expect(t.actualStart).toBe('2026-05-10 07:15');
      expect(t.actualFinish).toBe('2026-05-16 18:45');
      expect(t.expectedFinish).toBe('2026-05-16 19:30');
      expect(t.suspendDate).toBe('2026-05-12 12:15');
      expect(t.resumeDate).toBe('2026-05-13 09:45');
      expect(t.constraintDate).toBe('2026-05-10 06:30');
      expect(t.secondaryConstraintDate).toBe('2026-05-16 20:00');
    });
  });
});