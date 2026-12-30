import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { detectOutOfSequence } from '@/engine/outOfSequence';
import {
  applyOOSResolutions,
  buildOOSResolutionPlans,
  exportOOSResolutionLog,
} from '@/engine/oosResolver';
import type { Activity, Dependency, WorkCalendar } from '@/types/domain';

const CAL: WorkCalendar = {
  id: 'cal-1',
  projectId: 'p1',
  name: 'MENA Sun-Thu',
  nameAr: 'الأحد-الخميس',
  workingDays: [...CALENDAR_PRESETS.MENA_5DAY],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};
const CAL_ENG = new CalendarEngine(CAL);

function makeAct(id: string, extra: Partial<Activity> = {}): Activity {
  return {
    id,
    projectId: 'p1',
    wbsId: 'w1',
    activityCode: id.toUpperCase(),
    name: id,
    nameAr: id,
    nodeType: 'task',
    durationDays: 10,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'USD',
    actualFixedCost: 0,
    constraintType: 'NONE',
    sortOrder: 1,
    ...extra,
  };
}

describe('Out-of-Sequence (OOS) Resolution Engine (v3.5)', () => {
  it('recommends SS + actualLag (or SS +0d) for FS in_progress -> in_progress without negative lag', () => {
    const acts = [
      makeAct('a', { actualStart: '2026-01-04', physicalPercentComplete: 30, remainingDurationDays: 7 }),
      makeAct('b', { actualStart: '2026-01-07', physicalPercentComplete: 20, remainingDurationDays: 5 }), // +3 working days after Jan 4
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 },
    ];
    const oos = detectOutOfSequence(acts, deps, CAL_ENG, '2026-01-08');
    expect(oos.length).toBe(1);

    const actualPlans = buildOOSResolutionPlans(oos, acts, deps, [CAL], { defaultFsStrategy: 'ss_actual_lag' });
    const recActual = actualPlans[0]!.options.find((o) => o.id === actualPlans[0]!.recommendedOptionId)!;
    expect(recActual.kind).toBe('convert_link');
    expect(recActual.type).toBe('SS');
    expect(recActual.lagDays).toBe(3);

    const zeroPlans = buildOOSResolutionPlans(oos, acts, deps, [CAL], { defaultFsStrategy: 'ss_zero_lag' });
    const recZero = zeroPlans[0]!.options.find((o) => o.id === zeroPlans[0]!.recommendedOptionId)!;
    expect(recZero.type).toBe('SS');
    expect(recZero.lagDays).toBe(0);

    // Ensure NO option ever carries negative lag
    for (const opt of [...actualPlans[0]!.options, ...zeroPlans[0]!.options]) {
      if (opt.lagDays !== undefined) expect(opt.lagDays).toBeGreaterThanOrEqual(0);
    }
  });

  it('never generates negative lag when succ.AS < pred.AS and recommends safe Reverse', () => {
    const acts = [
      makeAct('a', { actualStart: '2026-01-07', physicalPercentComplete: 20, remainingDurationDays: 5 }),
      makeAct('b', { actualStart: '2026-01-04', physicalPercentComplete: 40, remainingDurationDays: 4 }),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 },
    ];
    const oos = detectOutOfSequence(acts, deps, CAL_ENG, '2026-01-08');
    const plans = buildOOSResolutionPlans(oos, acts, deps, [CAL]);
    const rec = plans[0]!.options.find((o) => o.id === plans[0]!.recommendedOptionId)!;
    expect(rec.kind).toBe('reverse_link');
    expect(rec.lagDays).toBe(0);
    for (const opt of plans[0]!.options) {
      if (opt.lagDays !== undefined) expect(opt.lagDays).toBeGreaterThanOrEqual(0);
    }
  });

  it('handles FS (not_started -> in_progress) recommending Remove when no open end is created', () => {
    const acts = [
      makeAct('m0', { nodeType: 'milestone', milestoneType: 'start', durationDays: 0, actualStart: '2026-01-04', actualFinish: '2026-01-04' }),
      makeAct('a'), // not_started
      makeAct('b', { actualStart: '2026-01-05', physicalPercentComplete: 25 }), // in_progress
      makeAct('m1', { nodeType: 'milestone', milestoneType: 'finish', durationDays: 0 }),
    ];
    const deps: Dependency[] = [
      { id: 'd0', projectId: 'p1', predecessorId: 'm0', successorId: 'b', type: 'FS', lagDays: 0 },
      { id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 }, // OOS
      { id: 'd2', projectId: 'p1', predecessorId: 'a', successorId: 'm1', type: 'FS', lagDays: 0 },
    ];
    const oos = detectOutOfSequence(acts, deps, CAL_ENG, '2026-01-08');
    expect(oos.length).toBe(1);
    const plans = buildOOSResolutionPlans(oos, acts, deps, [CAL]);
    const rec = plans[0]!.options.find((o) => o.id === plans[0]!.recommendedOptionId)!;
    expect(rec.kind).toBe('remove_link');
    expect(rec.createsOpenEnd).toBe(false);
  });

  it('clamps SS and FF lag adjustments strictly to >= 0', () => {
    const acts = [
      makeAct('a', { actualStart: '2026-01-04', actualFinish: '2026-01-08', physicalPercentComplete: 100 }),
      makeAct('b', { actualStart: '2026-01-06', actualFinish: '2026-01-08', physicalPercentComplete: 100 }),
    ];
    const deps: Dependency[] = [
      { id: 'd-ss', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'SS', lagDays: 5 },
      { id: 'd-ff', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FF', lagDays: 4 },
    ];
    const oos = detectOutOfSequence(acts, deps, CAL_ENG, '2026-01-08');
    const plans = buildOOSResolutionPlans(oos, acts, deps, [CAL]);
    const ssRec = plans.find((p) => p.item.dependencyId === 'd-ss')!.options.find((o) => o.recommended)!;
    expect(ssRec.kind).toBe('adjust_lag');
    expect(ssRec.lagDays).toBe(2); // Jan 4 -> Jan 6 = +2 working days

    const ffRec = plans.find((p) => p.item.dependencyId === 'd-ff')!.options.find((o) => o.recommended)!;
    expect(ffRec.kind).toBe('adjust_lag');
    expect(ffRec.lagDays).toBe(0); // same finish date = 0
  });

  it('disables reverse_link when swapping would introduce a cycle and flags DCMA #1 open ends', () => {
    // Cycle guard: A -> B (OOS) and B -> C -> A (indirect path makes B -> A cyclic!)
    const acts = [
      makeAct('a', { actualStart: '2026-01-07', physicalPercentComplete: 10 }),
      makeAct('b', { actualStart: '2026-01-04', physicalPercentComplete: 30 }),
      makeAct('c', { durationDays: 3 }),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 },
      { id: 'd2', projectId: 'p1', predecessorId: 'b', successorId: 'c', type: 'FS', lagDays: 0 },
    ];
    // Indirect path A -> B -> C doesn't make B->A cyclic until C -> A exists; add C->A on a 3-node case:
    const acts2 = [
      makeAct('a', { actualStart: '2026-01-07', physicalPercentComplete: 10 }),
      makeAct('b', { actualStart: '2026-01-04', physicalPercentComplete: 30 }),
      makeAct('c'),
    ];
    const deps2: Dependency[] = [
      { id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 }, // OOS
      { id: 'd2', projectId: 'p1', predecessorId: 'a', successorId: 'c', type: 'FS', lagDays: 0 },
      { id: 'd3', projectId: 'p1', predecessorId: 'c', successorId: 'b', type: 'FS', lagDays: 0 }, // A->C->B means swapping d1 to B->A creates cycle B->A->C->B!
    ];
    const oos = detectOutOfSequence(acts2, deps2, CAL_ENG, '2026-01-08');
    const plan = buildOOSResolutionPlans(oos, acts2, deps2, [CAL]).find((p) => p.item.dependencyId === 'd1')!;
    const revOpt = plan.options.find((o) => o.kind === 'reverse_link')!;
    expect(revOpt.disabled).toBe(true);
    expect(revOpt.disabledReasonEn).toContain('cycle');

    // Open-end guard on minimal A -> B
    const simpleOos = detectOutOfSequence(acts.slice(0, 2), deps.slice(0, 1), CAL_ENG, '2026-01-08');
    const simplePlan = buildOOSResolutionPlans(simpleOos, acts.slice(0, 2), deps.slice(0, 1), [CAL])[0]!;
    const removeOpt = simplePlan.options.find((o) => o.kind === 'remove_link')!;
    expect(removeOpt.createsOpenEnd).toBe(true);
  });

  it('batch-applies resolutions to drive OOS count to 0 and exports valid XLSX Change Log', () => {
    const acts = [
      makeAct('a', { actualStart: '2026-01-04', physicalPercentComplete: 30, remainingDurationDays: 7 }),
      makeAct('b', { actualStart: '2026-01-07', physicalPercentComplete: 20, remainingDurationDays: 5 }),
      makeAct('c', { actualStart: '2026-01-08', physicalPercentComplete: 15, remainingDurationDays: 4 }),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 },
      { id: 'd2', projectId: 'p1', predecessorId: 'b', successorId: 'c', type: 'FS', lagDays: 0 },
    ];
    const oosBefore = detectOutOfSequence(acts, deps, CAL_ENG, '2026-01-08');
    expect(oosBefore.length).toBe(2);

    const plans = buildOOSResolutionPlans(oosBefore, acts, deps, [CAL]);
    const selections = plans.map((p) => ({
      dependencyId: p.item.dependencyId,
      option: p.options.find((o) => o.id === p.recommendedOptionId)!,
    }));

    const applied = applyOOSResolutions(acts, deps, selections, '2026-12-30T10:00:00.000Z');
    expect(applied.logEntries.length).toBe(2);
    expect(applied.logEntries[0]?.before).toBe('FS +0d');
    expect(applied.logEntries[0]?.after).toBe('SS +3d');

    const oosAfter = detectOutOfSequence(acts, applied.updatedDependencies, CAL_ENG, '2026-01-08');
    expect(oosAfter.length).toBe(0);

    // Export Change Log round-trip
    const xlsxBytes = exportOOSResolutionLog(applied.logEntries, 'en');
    const wb = XLSX.read(xlsxBytes, { type: 'array' });
    expect(wb.SheetNames).toContain('OOS Resolution Log');
    const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets['OOS Resolution Log']!, { header: 1 });
    expect(rows.length).toBe(3); // header + 2 entries
    expect(rows[0]).toContain('Predecessor');
    expect(rows[1]?.[0]).toBe('A');
    expect(rows[1]?.[3]).toBe('SS +3d');
  });
});
