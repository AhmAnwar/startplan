import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import { computeSchedule } from '@/engine/cpm';
import { analyzeResourceDemand, levelResources } from '@/engine/resourceLeveling';
import { buildSeedProjectBundle } from '@/db/seed';
import type { Activity, Resource, ResourceAssignment, WorkCalendar } from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

const MENA_CAL: WorkCalendar = {
  id: 'cal-mena',
  projectId: 'p1',
  name: 'MENA',
  nameAr: 'الشرق الأوسط',
  workingDays: [...CALENDAR_PRESETS.MENA_5DAY],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};

function makeSyntheticBundle(
  resourceType: Resource['type'],
  maxUnitsPerDay: number,
  extraActs: Activity[] = [],
): ProjectBundle {
  const resources: Resource[] = [
    {
      id: 'r1',
      projectId: 'p1',
      code: 'R1',
      name: 'Test Resource',
      nameAr: 'مورد تجريبي',
      type: resourceType,
      rateUnit: resourceType === 'material' ? 'unit' : 'day',
      unitLabel: resourceType === 'material' ? 'ton' : 'unit',
      standardRate: 100,
      currency: 'USD',
      maxUnitsPerDay,
    },
  ];
  const activities: Activity[] = [
    // Two parallel 4-day tasks sharing R1, plus a longer 10-day critical path task!
    { id: 'a1', projectId: 'p1', wbsId: 'w1', activityCode: 'A1', name: 'A1', nameAr: 'A1', nodeType: 'task', durationDays: 4, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', priority: 10, sortOrder: 1 },
    { id: 'a2', projectId: 'p1', wbsId: 'w1', activityCode: 'A2', name: 'A2', nameAr: 'A2', nodeType: 'task', durationDays: 4, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', priority: 1, sortOrder: 2 },
    { id: 'a3', projectId: 'p1', wbsId: 'w1', activityCode: 'A3', name: 'Critical', nameAr: 'حرج', nodeType: 'task', durationDays: 10, calendarId: null, durationPercentComplete: 0, physicalPercentComplete: 0, fixedCost: 0, fixedCostCurrency: 'USD', actualFixedCost: 0, constraintType: 'ASAP', sortOrder: 3 },
    ...extraActs,
  ];
  const assignments: ResourceAssignment[] = [
    // Each task needs maxUnitsPerDay per day -> overlapping creates 2x over-allocation!
    { id: 'asg1', projectId: 'p1', activityId: 'a1', resourceId: 'r1', plannedUnits: 4 * maxUnitsPerDay, actualUnits: 0, remainingUnits: 4 * maxUnitsPerDay },
    { id: 'asg2', projectId: 'p1', activityId: 'a2', resourceId: 'r1', plannedUnits: 4 * maxUnitsPerDay, actualUnits: 0, remainingUnits: 4 * maxUnitsPerDay },
  ];

  return {
    project: {
      id: 'p1',
      code: 'LVL',
      name: 'Leveling Test',
      nameAr: 'اختبار الموازنة',
      startDate: '2026-01-04',
      dataDate: '2026-01-04',
      defaultCalendarId: 'cal-mena',
      baseCurrency: 'USD',
      activeBaselineId: null,
      eacFormula: 'cpi',
      evBasis: 'physical',
      lagCalendarMode: 'predecessor',
      createdAt: '',
      updatedAt: '',
    },
    calendars: [MENA_CAL],
    wbsNodes: [{ id: 'w1', projectId: 'p1', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false }],
    activities,
    dependencies: [],
    resources,
    assignments,
    exchangeRates: [{ id: 'fx', projectId: 'p1', currencyCode: 'USD', rateToBase: 1, updatedAt: '' }],
    baselines: [],
    baselineActivities: [],
    baselineAssignments: [],
  };
}

describe('Resource Leveling Engine (resourceLeveling.ts)', () => {
  it.each(['labor', 'equipment', 'material'] as const)(
    'detects and resolves %s over-allocations against maxUnitsPerDay',
    (resType) => {
      const cap = resType === 'equipment' ? 1 : 10;
      const bundle = makeSyntheticBundle(resType, cap);
      const sched = computeSchedule(bundle);
      if (!sched.ok) throw new Error('Schedule failed');

      const usage = analyzeResourceDemand(bundle, sched, [resType]);
      expect(usage.overAllocations.length).toBe(4); // 4 overlapping days

      const leveled = levelResources(bundle, sched, {
        mode: 'within_float',
        includeTypes: [resType],
      });
      // Since A1/A2 have TF=6, A2 shifts cleanly by +4d with ZERO finish slip!
      expect(leveled.overAllocationsAfter.length).toBe(0);
      expect(leveled.projectFinishSlipDays).toBe(0);
      expect(leveled.shiftedActivities.length).toBe(1);
      // Higher priority A1 stayed, lower priority A2 shifted
      expect(leveled.shiftedActivities[0]?.activityCode).toBe('A2');
      expect(leveled.shiftedActivities[0]?.shiftDays).toBe(4);
    },
  );

  it('within_float never extends the project finish date even when conflicts cannot all be resolved', () => {
    const bundle = makeSyntheticBundle('equipment', 1);
    // Shorten A3 so A1 & A2 only have 0 float!
    bundle.activities = bundle.activities.map((a) =>
      a.id === 'a3' ? { ...a, durationDays: 4 } : a,
    );
    const sched = computeSchedule(bundle);
    if (!sched.ok) throw new Error('Schedule failed');

    const within = levelResources(bundle, sched, {
      mode: 'within_float',
      includeTypes: ['equipment'],
    });
    expect(within.projectFinishSlipDays).toBe(0);
    expect(within.afterFinish).toBe(within.beforeFinish);
    expect(within.unresolvedConflicts.length).toBeGreaterThan(0);

    // allow_slip resolves ALL conflicts by slipping finish date by +4d
    const slipped = levelResources(bundle, sched, {
      mode: 'allow_slip',
      includeTypes: ['equipment'],
    });
    expect(slipped.overAllocationsAfter.length).toBe(0);
    expect(slipped.projectFinishSlipDays).toBe(4);
  });

  it('never shifts completed activities (actualFinish set)', () => {
    const bundle = makeSyntheticBundle('labor', 5);
    bundle.activities = bundle.activities.map((a) =>
      a.id === 'a1'
        ? { ...a, actualStart: '2026-01-04', actualFinish: '2026-01-07', physicalPercentComplete: 100 }
        : a,
    );
    const sched = computeSchedule(bundle);
    if (!sched.ok) throw new Error('Schedule failed');

    const res = levelResources(bundle, sched, { mode: 'allow_slip', includeTypes: ['labor'] });
    expect(res.shiftedActivities.some((s) => s.activityCode === 'A1')).toBe(false);
    expect(res.overAllocationsBefore.length).toBe(0); // Completed task doesn't consume remaining capacity
  });

  it('detects MEP technician over-allocation on Commercial Building seed project and resolves it cleanly', () => {
    const seed = buildSeedProjectBundle();
    const sched = computeSchedule(seed);
    if (!sched.ok) throw new Error('Seed schedule failed');

    const before = analyzeResourceDemand(seed, sched, ['labor', 'equipment', 'material']);
    expect(before.overAllocations.some((o) => o.resourceCode === 'L-MEP')).toBe(true);

    const leveled = levelResources(seed, sched, {
      mode: 'allow_slip',
      includeTypes: ['labor', 'equipment', 'material'],
    });
    expect(leveled.overAllocationsAfter.length).toBeLessThan(before.overAllocations.length);
    expect(leveled.shiftedActivities.length).toBeGreaterThan(0);
  });
});
