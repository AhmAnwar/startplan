import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import {
  buildGroupedScheduleRows,
  computeCollapsedGroupIdsForLevel,
  computeCollapsedWbsIdsForLevel,
  computeMaxHierarchyLevel,
  filterActivities,
  sortActivities,
  type GroupSortFilterContext,
} from '@/engine/groupSortFilter';
import { canMoveWbsNode, moveWbsNodeInList } from '@/engine/wbsOrder';

function makeCtx(): { seed: ReturnType<typeof buildSeedProjectBundle>; ctx: GroupSortFilterContext } {
  const seed = buildSeedProjectBundle();
  const sched = computeSchedule(seed);
  if (!sched.ok) throw new Error('Seed schedule failed');
  return {
    seed,
    ctx: {
      dataDate: seed.project.dataDate,
      defaultCalendarId: seed.project.defaultCalendarId,
      calendars: seed.calendars,
      wbsNodes: seed.wbsNodes,
      scheduledActivities: sched.activities,
      wbsRollups: sched.wbsRollups,
      baselineActivities: seed.baselineActivities,
      activeBaselineId: seed.project.activeBaselineId,
      codeTypes: seed.activityCodeTypes ?? [],
      codeValues: seed.activityCodeValues ?? [],
    },
  };
}

describe('Group, Sort & Filter Engine (groupSortFilter.ts)', () => {
  it('filters accurately using quick presets (critical, lookahead_4w, delayed_vs_baseline, completed)', () => {
    const { seed, ctx } = makeCtx();

    const critOnly = filterActivities(seed.activities, { logic: 'AND', rules: [], quickPreset: 'critical' }, ctx);
    expect(critOnly.length).toBeGreaterThan(0);
    expect(critOnly.every((a) => ctx.scheduledActivities[a.id]?.isCritical)).toBe(true);

    const completed = filterActivities(seed.activities, { logic: 'AND', rules: [], quickPreset: 'completed' }, ctx);
    expect(completed.length).toBeGreaterThan(0);
    expect(completed.every((a) => a.actualFinish || a.physicalPercentComplete >= 100)).toBe(true);

    const lookahead4w = filterActivities(seed.activities, { logic: 'AND', rules: [], quickPreset: 'lookahead_4w' }, ctx);
    expect(lookahead4w.length).toBeGreaterThan(0);
    expect(lookahead4w.every((a) => !a.actualFinish)).toBe(true);

    const delayed = filterActivities(seed.activities, { logic: 'AND', rules: [], quickPreset: 'delayed_vs_baseline' }, ctx);
    expect(delayed.length).toBeGreaterThan(0);
  });

  it('supports multi-condition AND / OR filter rules including Activity Codes', () => {
    const { seed, ctx } = makeCtx();

    const civCrit = filterActivities(
      seed.activities,
      {
        logic: 'AND',
        rules: [
          { id: 'r1', field: 'code:ct-disc', operator: 'eq', value: 'cv-civ' },
          { id: 'r2', field: 'critical', operator: 'eq', value: 'true' },
        ],
      },
      ctx,
    );
    expect(civCrit.length).toBeGreaterThan(0);
    expect(
      civCrit.every((a) => a.codeValues?.['ct-disc'] === 'cv-civ' && ctx.scheduledActivities[a.id]?.isCritical),
    ).toBe(true);

    const civOrMep = filterActivities(
      seed.activities,
      {
        logic: 'OR',
        rules: [
          { id: 'r1', field: 'code:ct-disc', operator: 'eq', value: 'cv-civ' },
          { id: 'r2', field: 'code:ct-disc', operator: 'eq', value: 'cv-mep' },
        ],
      },
      ctx,
    );
    expect(civOrMep.length).toBeGreaterThan(civCrit.length);
  });

  it('groups by 2-level Activity Codes (Discipline -> Floor) with Unassigned bucket, rollups, and collapse', () => {
    const { seed, ctx } = makeCtx();
    // Leave one task unassigned to verify Unassigned bucket
    const acts = seed.activities.map((a) =>
      a.activityCode === 'A1000' ? { ...a, codeValues: {} } : a,
    );

    const rows = buildGroupedScheduleRows({
      activities: acts,
      groupBy: [
        { field: 'code:ct-disc', direction: 'asc' },
        { field: 'code:ct-floor', direction: 'asc' },
      ],
      sortBy: [{ field: 'duration', direction: 'desc' }],
      filterConfig: { logic: 'AND', rules: [], quickPreset: 'all' },
      collapsedGroupIds: new Set(),
      ctx,
    });

    const topGroups = rows.filter((r) => r.kind === 'group' && r.depth === 0);
    expect(topGroups.length).toBeGreaterThanOrEqual(4);
    expect(topGroups.some((g) => g.kind === 'group' && g.label === 'Unassigned')).toBe(true);

    // Every leaf activity appears exactly once
    const leafActs = rows.filter((r) => r.kind === 'activity');
    expect(leafActs.length).toBe(acts.length);

    // Verify rollup sum of planned costs on top-level groups equals total project planned cost
    const sumGroupCost = topGroups.reduce((s, g) => s + (g.kind === 'group' ? g.rollup.plannedCostBase : 0), 0);
    const totalActCost = acts.reduce((s, a) => s + (ctx.scheduledActivities[a.id]?.plannedCostBase ?? 0), 0);
    expect(sumGroupCost).toBeCloseTo(totalActCost, 1);

    // Verify collapsing first top-level group hides its children
    const firstGrp = topGroups[0]!;
    const collapsed = buildGroupedScheduleRows({
      activities: acts,
      groupBy: [
        { field: 'code:ct-disc', direction: 'asc' },
        { field: 'code:ct-floor', direction: 'asc' },
      ],
      sortBy: [],
      filterConfig: { logic: 'AND', rules: [], quickPreset: 'all' },
      collapsedGroupIds: new Set([firstGrp.id]),
      ctx,
    });
    expect(collapsed.length).toBeLessThan(rows.length);

    // Verify multi-field sorting
    const sortedDur = sortActivities(acts, [{ field: 'duration', direction: 'desc' }], ctx);
    expect(sortedDur[0]!.durationDays).toBeGreaterThanOrEqual(sortedDur[sortedDur.length - 1]!.durationDays);
  });

  it('computes collapseToLevel accurately for multi-level WBS and multi-level Activity Code grouping', () => {
    const { seed, ctx } = makeCtx();

    // Multi-level WBS: root (1) -> child (2) -> grandchild (3)
    const nestedWbs = [
      { id: 'r1', projectId: 'p', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false },
      { id: 'c1', projectId: 'p', parentId: 'r1', code: '1.1', name: 'Child', nameAr: 'فرع', sortOrder: 2, isCollapsed: false },
      { id: 'g1', projectId: 'p', parentId: 'c1', code: '1.1.1', name: 'Grand', nameAr: 'حفيد', sortOrder: 3, isCollapsed: false },
    ];
    expect(computeMaxHierarchyLevel([{ field: 'wbs', direction: 'asc' }], nestedWbs)).toBe(3);

    const wbsLvl1 = computeCollapsedWbsIdsForLevel(nestedWbs, 1);
    expect(wbsLvl1.has('r1')).toBe(true);
    expect(wbsLvl1.has('c1')).toBe(true);
    expect(wbsLvl1.has('g1')).toBe(true);

    const wbsLvl2 = computeCollapsedWbsIdsForLevel(nestedWbs, 2);
    expect(wbsLvl2.has('r1')).toBe(false);
    expect(wbsLvl2.has('c1')).toBe(true);
    expect(wbsLvl2.has('g1')).toBe(true);

    const wbsLvl3 = computeCollapsedWbsIdsForLevel(nestedWbs, 3);
    expect(wbsLvl3.has('r1')).toBe(false);
    expect(wbsLvl3.has('c1')).toBe(false);
    expect(wbsLvl3.has('g1')).toBe(true);

    // Multi-level Activity Code grouping (Discipline -> Floor)
    const grpBy = [
      { field: 'code:ct-disc' as const, direction: 'asc' as const },
      { field: 'code:ct-floor' as const, direction: 'asc' as const },
    ];
    expect(computeMaxHierarchyLevel(grpBy, seed.wbsNodes)).toBe(2);

    const collapsedL1 = computeCollapsedGroupIdsForLevel({
      activities: seed.activities,
      groupBy: grpBy,
      sortBy: [],
      filterConfig: { logic: 'AND', rules: [], quickPreset: 'all' },
      ctx,
      targetLevel: 1,
    });
    const rowsL1 = buildGroupedScheduleRows({
      activities: seed.activities,
      groupBy: grpBy,
      sortBy: [],
      filterConfig: { logic: 'AND', rules: [], quickPreset: 'all' },
      collapsedGroupIds: new Set(collapsedL1),
      ctx,
    });
    expect(rowsL1.every((r) => r.kind === 'group' && r.depth === 0)).toBe(true);

    const collapsedL2 = computeCollapsedGroupIdsForLevel({
      activities: seed.activities,
      groupBy: grpBy,
      sortBy: [],
      filterConfig: { logic: 'AND', rules: [], quickPreset: 'all' },
      ctx,
      targetLevel: 2,
    });
    const rowsL2 = buildGroupedScheduleRows({
      activities: seed.activities,
      groupBy: grpBy,
      sortBy: [],
      filterConfig: { logic: 'AND', rules: [], quickPreset: 'all' },
      collapsedGroupIds: new Set(collapsedL2),
      ctx,
    });
    expect(rowsL2.some((r) => r.kind === 'group' && r.depth === 0)).toBe(true);
    expect(rowsL2.some((r) => r.kind === 'group' && r.depth === 1)).toBe(true);
    expect(rowsL2.some((r) => r.kind === 'activity')).toBe(false);

    // Expand All clears collapsed IDs -> all activities visible again
    const rowsExpanded = buildGroupedScheduleRows({
      activities: seed.activities,
      groupBy: grpBy,
      sortBy: [],
      filterConfig: { logic: 'AND', rules: [], quickPreset: 'all' },
      collapsedGroupIds: new Set(),
      ctx,
    });
    expect(rowsExpanded.filter((r) => r.kind === 'activity').length).toBe(seed.activities.length);
  });

  it('prunes empty parent/child WBS nodes when filtered and hideEmptyWbsWhenFiltered is true, keeps them when false or unfiltered', () => {
    const { seed, ctx } = makeCtx();
    const emptyRoot = {
      id: 'wbs-empty-root',
      projectId: seed.project.id,
      parentId: null,
      code: '99',
      name: 'Empty Root',
      nameAr: 'جذر فارغ',
      sortOrder: 990,
      isCollapsed: false,
    };
    const emptyChild = {
      id: 'wbs-empty-child',
      projectId: seed.project.id,
      parentId: 'wbs-empty-root',
      code: '99.1',
      name: 'Empty Child',
      nameAr: 'فرع فارغ',
      sortOrder: 10,
      isCollapsed: false,
    };
    const ctxWithEmpty: GroupSortFilterContext = {
      ...ctx,
      wbsNodes: [...ctx.wbsNodes, emptyRoot, emptyChild],
    };

    const mepFilter = {
      logic: 'AND' as const,
      rules: [{ id: 'f1', field: 'code:ct-disc', operator: 'eq' as const, value: 'cv-mep' }],
      quickPreset: 'all' as const,
    };

    // Default / true: prunes empty branches
    const hiddenRows = buildGroupedScheduleRows({
      activities: seed.activities,
      groupBy: [{ field: 'wbs', direction: 'asc' }],
      sortBy: [],
      filterConfig: mepFilter,
      collapsedGroupIds: new Set(),
      hideEmptyWbsWhenFiltered: true,
      ctx: ctxWithEmpty,
    });
    const hiddenWbsIds = new Set(hiddenRows.filter((r) => r.kind === 'wbs').map((r) => r.id));
    expect(hiddenWbsIds.has('wbs-empty-root')).toBe(false);
    expect(hiddenWbsIds.has('wbs-empty-child')).toBe(false);
    expect(hiddenWbsIds.size).toBeLessThan(ctxWithEmpty.wbsNodes.length);

    // False: keeps ALL WBS nodes visible even when empty under filter
    const shownRows = buildGroupedScheduleRows({
      activities: seed.activities,
      groupBy: [{ field: 'wbs', direction: 'asc' }],
      sortBy: [],
      filterConfig: mepFilter,
      collapsedGroupIds: new Set(),
      hideEmptyWbsWhenFiltered: false,
      ctx: ctxWithEmpty,
    });
    const shownWbsIds = new Set(shownRows.filter((r) => r.kind === 'wbs').map((r) => r.id));
    expect(shownWbsIds.has('wbs-empty-root')).toBe(true);
    expect(shownWbsIds.has('wbs-empty-child')).toBe(true);
    expect(shownWbsIds.size).toBe(ctxWithEmpty.wbsNodes.length);

    // No filter active: always shows empty WBS nodes even if hideEmptyWbsWhenFiltered is true
    const unfilteredRows = buildGroupedScheduleRows({
      activities: seed.activities,
      groupBy: [{ field: 'wbs', direction: 'asc' }],
      sortBy: [],
      filterConfig: { logic: 'AND', rules: [], quickPreset: 'all' },
      collapsedGroupIds: new Set(),
      hideEmptyWbsWhenFiltered: true,
      ctx: ctxWithEmpty,
    });
    const unfilteredWbsIds = new Set(unfilteredRows.filter((r) => r.kind === 'wbs').map((r) => r.id));
    expect(unfilteredWbsIds.has('wbs-empty-root')).toBe(true);
    expect(unfilteredWbsIds.has('wbs-empty-child')).toBe(true);
  });

  it('reorders sibling WBS nodes up/down, preserves subtrees, normalizes sortOrder, and no-ops at bounds', () => {
    const nodes = [
      { id: 'r1', projectId: 'p', parentId: null, code: '1', name: 'One', nameAr: '1', sortOrder: 10, isCollapsed: false },
      { id: 'c1', projectId: 'p', parentId: 'r1', code: '1.1', name: 'Child of One', nameAr: '1.1', sortOrder: 10, isCollapsed: false },
      { id: 'r2', projectId: 'p', parentId: null, code: '2', name: 'Two', nameAr: '2', sortOrder: 20, isCollapsed: false },
      { id: 'r3', projectId: 'p', parentId: null, code: '3', name: 'Three', nameAr: '3', sortOrder: 30, isCollapsed: false },
    ];

    expect(canMoveWbsNode(nodes, 'r1', 'up')).toBe(false);
    expect(canMoveWbsNode(nodes, 'r1', 'down')).toBe(true);
    expect(canMoveWbsNode(nodes, 'r3', 'down')).toBe(false);

    // No-op at top/bottom bounds
    expect(moveWbsNodeInList(nodes, 'r1', 'up').changed).toBe(false);
    expect(moveWbsNodeInList(nodes, 'r3', 'down').changed).toBe(false);

    // Move r1 down past r2
    const movedDown = moveWbsNodeInList(nodes, 'r1', 'down');
    expect(movedDown.changed).toBe(true);
    const rootsAfterDown = movedDown.nextNodes
      .filter((n) => n.parentId === null)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    expect(rootsAfterDown.map((n) => n.id)).toEqual(['r2', 'r1', 'r3']);
    expect(rootsAfterDown.map((n) => n.sortOrder)).toEqual([10, 20, 30]);
    // Child subtree remains strictly attached to r1
    expect(movedDown.nextNodes.find((n) => n.id === 'c1')?.parentId).toBe('r1');

    // Move r1 back up
    const movedUp = moveWbsNodeInList(movedDown.nextNodes, 'r1', 'up');
    expect(movedUp.changed).toBe(true);
    const rootsAfterUp = movedUp.nextNodes
      .filter((n) => n.parentId === null)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    expect(rootsAfterUp.map((n) => n.id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('filters accurately using canonical dropdown values, multi-select IN, legacy labels, LOE type, and unassigned codes', () => {
    const { seed, ctx } = makeCtx();

    const inProg = filterActivities(
      seed.activities,
      { logic: 'AND', rules: [{ id: 's1', field: 'status', operator: 'eq', value: 'in_progress' }] },
      ctx,
    );
    expect(inProg.length).toBeGreaterThan(0);

    // Legacy human-readable label still matches canonically
    const inProgLegacy = filterActivities(
      seed.activities,
      { logic: 'AND', rules: [{ id: 's2', field: 'status', operator: 'eq', value: 'In Progress' }] },
      ctx,
    );
    expect(inProgLegacy.map((a) => a.id)).toEqual(inProg.map((a) => a.id));

    // Multi-select IN operator on status
    const activeOrDone = filterActivities(
      seed.activities,
      { logic: 'AND', rules: [{ id: 's3', field: 'status', operator: 'in', value: ['in_progress', 'completed'] }] },
      ctx,
    );
    const doneOnly = filterActivities(
      seed.activities,
      { logic: 'AND', rules: [{ id: 's4', field: 'status', operator: 'eq', value: 'completed' }] },
      ctx,
    );
    expect(activeOrDone.length).toBe(inProg.length + doneOnly.length);

    // LOE activity type filter
    const loeOnly = filterActivities(
      seed.activities,
      { logic: 'AND', rules: [{ id: 't1', field: 'type', operator: 'eq', value: 'loe' }] },
      ctx,
    );
    expect(loeOnly.length).toBeGreaterThan(0);
    expect(loeOnly.every((a) => a.nodeType === 'loe')).toBe(true);

    // Critical canonical value
    const critOnly = filterActivities(
      seed.activities,
      { logic: 'AND', rules: [{ id: 'c1', field: 'critical', operator: 'eq', value: 'true' }] },
      ctx,
    );
    expect(critOnly.length).toBeGreaterThan(0);
    expect(critOnly.every((a) => ctx.scheduledActivities[a.id]?.isCritical)).toBe(true);

    // Unassigned Activity Code matching (empty string option)
    const actsWithUnassigned = seed.activities.map((a) =>
      a.activityCode === 'A1000' ? { ...a, codeValues: {} } : a,
    );
    const unassigned = filterActivities(
      actsWithUnassigned,
      { logic: 'AND', rules: [{ id: 'u1', field: 'code:ct-disc', operator: 'eq', value: '' }] },
      ctx,
    );
    expect(unassigned.some((a) => a.activityCode === 'A1000')).toBe(true);
  });
});
