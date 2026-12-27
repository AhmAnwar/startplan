import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import { runDcmaAudit } from '@/engine/dcmaAudit';
import { computeEvm } from '@/engine/evm';

describe('Level of Effort (LOE) Activities (v2.6)', () => {
  it('auto-stretches LOE derived duration when driving successor slips and never enters Critical Path', () => {
    const bundle = buildSeedProjectBundle();
    const loe = bundle.activities.find((a) => a.activityCode === 'A1040')!;
    expect(loe.nodeType).toBe('loe');

    const baseSched = computeSchedule(bundle);
    expect(baseSched.ok).toBe(true);
    if (!baseSched.ok) return;

    const loeBase = baseSched.activities[loe.id]!;
    expect(loeBase.isCritical).toBe(false);
    expect(baseSched.criticalActivityIds.includes(loe.id)).toBe(false);
    const initialDur = loeBase.derivedDurationDays ?? 0;
    expect(initialDur).toBeGreaterThan(50);

    // Slip a critical successor task (A3030) by +15 working days
    const slippedActs = bundle.activities.map((a) =>
      a.activityCode === 'A3030' ? { ...a, durationDays: a.durationDays + 15 } : a,
    );
    const slipSched = computeSchedule({ ...bundle, activities: slippedActs });
    expect(slipSched.ok).toBe(true);
    if (!slipSched.ok) return;

    const loeSlipped = slipSched.activities[loe.id]!;
    expect(loeSlipped.derivedDurationDays).toBe(initialDur + 15);
    expect(loeSlipped.earlyFinish).toBe(slipSched.projectFinish);
    expect(loeSlipped.isCritical).toBe(false);
  });

  it('rolls resource-loaded LOE costs into EVM PV/EV/AC accurately', () => {
    const bundle = buildSeedProjectBundle();
    const loe = bundle.activities.find((a) => a.activityCode === 'A1040')!;
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const evm = computeEvm({
      project: bundle.project,
      calendars: bundle.calendars,
      activities: bundle.activities,
      schedule: sched,
      baselineActivities: bundle.baselineActivities,
    });
    const loeRow = evm.activities.find((r) => r.activityId === loe.id)!;
    // 120 planned days * $180/day = $21,600; 48 actual * $180 = $8,640; 40% physical EV = $8,640
    expect(loeRow.bac).toBeCloseTo(21600, 0);
    expect(loeRow.ac).toBeCloseTo(8640, 0);
    expect(loeRow.ev).toBeCloseTo(8640, 0);
    expect(loeRow.pv).toBeGreaterThan(0);
  });

  it('excludes LOE from DCMA Logic, High Duration, High Float, and Critical Path Test', () => {
    const bundle = buildSeedProjectBundle();
    // Make LOE unconstrained and give it a giant nominal duration (200d)
    const modifiedActs = bundle.activities.map((a) =>
      a.activityCode === 'A1040' ? { ...a, durationDays: 200 } : a,
    );
    const modifiedDeps = bundle.dependencies.filter(
      (d) => d.predecessorId !== 'act-1040' && d.successorId !== 'act-1040',
    );
    const sched = computeSchedule({
      ...bundle,
      activities: modifiedActs,
      dependencies: modifiedDeps,
    });
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const report = runDcmaAudit({
      bundle: { ...bundle, activities: modifiedActs, dependencies: modifiedDeps },
      schedule: sched,
    });

    const logicCheck = report.checks.find((c) => c.id === 'logic')!;
    const highDurCheck = report.checks.find((c) => c.id === 'high_duration')!;
    const highFloatCheck = report.checks.find((c) => c.id === 'high_float')!;

    expect(logicCheck.offendingItems.some((o) => o.code === 'A1040')).toBe(false);
    expect(highDurCheck.offendingItems.some((o) => o.code === 'A1040')).toBe(false);
    expect(highFloatCheck.offendingItems.some((o) => o.code === 'A1040')).toBe(false);
    expect(report.criticalPathTest.testedActivityCode).not.toBe('A1040');
  });
});
