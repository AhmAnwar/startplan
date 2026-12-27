import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import {
  buildGroupedScheduleRows,
  filterActivities,
  sortActivities,
  type GroupSortFilterContext,
} from '@/engine/groupSortFilter';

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
});
