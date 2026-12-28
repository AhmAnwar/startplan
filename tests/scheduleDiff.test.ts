import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { cloneProjectBundle } from '@/engine/exporters/jsonBackup';
import { compareAgainstActiveBaseline, compareSchedules } from '@/engine/scheduleDiff';
import { exportXer, parseXer } from '@/engine/xerParser';
import { computeSchedule } from '@/engine/cpm';

describe('Schedule Comparison & Update Audit Engine (scheduleDiff.ts)', () => {
  it('detects added/deleted activities, finish slips, critical flips, logic changes, and cost deltas', () => {
    const base = buildSeedProjectBundle();
    const upd = cloneProjectBundle(base);

    // 1. Delete an activity (A4040)
    const deletedId = 'act-4040';
    upd.activities = upd.activities.filter((a) => a.id !== deletedId);
    upd.dependencies = upd.dependencies.filter(
      (d) => d.predecessorId !== deletedId && d.successorId !== deletedId,
    );

    // 2. Add a brand-new activity (A9010) with fixed cost 25,000 USD
    upd.activities.push({
      id: 'act-9010',
      projectId: upd.project.id,
      wbsId: 'wbs-6',
      activityCode: 'A9010',
      name: 'Acoustic Treatment',
      nameAr: 'عزل صوتي',
      nodeType: 'task',
      durationDays: 5,
      calendarId: null,
      durationPercentComplete: 0,
      physicalPercentComplete: 0,
      fixedCost: 25_000,
      fixedCostCurrency: 'USD',
      actualFixedCost: 0,
      constraintType: 'ASAP',
      sortOrder: 901,
    });

    // 3. Slip duration on A3020 (+5d) and increase cost on A1010 (+5,000 USD)
    upd.activities = upd.activities.map((a) => {
      if (a.activityCode === 'A3020') return { ...a, durationDays: a.durationDays + 5 };
      if (a.activityCode === 'A1010') return { ...a, fixedCost: a.fixedCost + 5_000 };
      return a;
    });

    // 4. Modify a dependency type/lag (dep-14: FS +4 -> SS +6)
    upd.dependencies = upd.dependencies.map((d) =>
      d.id === 'dep-14' ? { ...d, type: 'SS', lagDays: 6 } : d,
    );

    // 5. Make non-critical A3050 super long (+40d) so it flips critical!
    upd.activities = upd.activities.map((a) =>
      a.activityCode === 'A3050' ? { ...a, durationDays: a.durationDays + 40 } : a,
    );

    const report = compareSchedules(base, upd);

    expect(report.summary.addedCount).toBe(1);
    expect(report.summary.deletedCount).toBe(1);
    expect(report.summary.delayedCount).toBeGreaterThan(0);
    expect(report.summary.projectFinishSlipDays).toBeGreaterThan(20);
    expect(report.summary.criticalFlipsCount).toBeGreaterThan(0);
    expect(report.summary.logicChangesCount).toBeGreaterThan(0);

    // Verify specific added / deleted / modified rows
    expect(report.activities.find((a) => a.activityCode === 'A9010')?.status).toBe('added');
    expect(report.activities.find((a) => a.activityCode === 'A4040')?.status).toBe('deleted');
    const a1010 = report.activities.find((a) => a.activityCode === 'A1010')!;
    expect(a1010.deltaCostBase).toBeCloseTo(5_000, 1);

    const a3050 = report.activities.find((a) => a.activityCode === 'A3050')!;
    expect(a3050.criticalFlip).toBe('became_critical');

    const logicMod = report.dependencies.find((d) => d.key === 'A2070→A3010')!;
    expect(logicMod.status).toBe('modified');
    expect(logicMod.baseType).toBe('FS');
    expect(logicMod.updateType).toBe('SS');
    expect(logicMod.deltaLagDays).toBe(2);
  });

  it('compares current project against its Active Baseline snapshots accurately', () => {
    const seed = buildSeedProjectBundle();
    // Under P6 rules (Data Date 2026-04-15, A3020 actualStart 2026-04-07 @ 75% complete -> remDur 3 vs 2):
    // projectFinish shifts +10 working days vs BL0 (2026-09-08 -> 2026-09-22).
    const report = compareAgainstActiveBaseline(seed);
    expect(report.summary.projectFinishSlipDays).toBe(10);
    expect(report.summary.delayedCount).toBeGreaterThan(5);
    const a3020 = report.activities.find((a) => a.activityCode === 'A3020')!;
    expect(a3020.deltaDurationDays).toBe(2);
    expect(a3020.deltaFinishDays).toBe(1);
  });

  it('compares two slightly modified Primavera P6 .xer exports cleanly', () => {
    const base = buildSeedProjectBundle();
    const upd = cloneProjectBundle(base);
    upd.activities = upd.activities.map((a) =>
      a.activityCode === 'A3030' ? { ...a, durationDays: a.durationDays + 4 } : a,
    );
    const baseXer = exportXer(base, computeSchedule(base).ok ? (computeSchedule(base) as never) : null);
    const updXer = exportXer(upd, computeSchedule(upd).ok ? (computeSchedule(upd) as never) : null);

    const parsedBase = parseXer(baseXer).bundle;
    const parsedUpd = parseXer(updXer).bundle;

    const report = compareSchedules(parsedBase, parsedUpd);
    expect(report.summary.addedCount).toBe(0);
    expect(report.summary.deletedCount).toBe(0);
    expect(report.summary.projectFinishSlipDays).toBe(4);
    expect(report.activities.find((a) => a.activityCode === 'A3030')?.deltaDurationDays).toBe(4);
  });
});
