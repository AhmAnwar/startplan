import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import { computeEvm } from '@/engine/evm';
import {
  applyStepTemplateToActivity,
  computePhysicalPercentFromSteps,
  toggleStepCompleted,
  updateStepPercent,
} from '@/engine/steps';
import { STEP_TEMPLATES } from '@/engine/stepTemplates';
import type { ActivityStep } from '@/types/steps';

describe('Activity Steps & Weighted Rollup (v2.6)', () => {
  it('computes exact weighted physical % complete with mixed checkboxes and partial %', () => {
    const steps: ActivityStep[] = [
      { id: 's1', activityId: 'a1', order: 1, name: 'Formwork', weight: 30, percentComplete: 100, completed: true },
      { id: 's2', activityId: 'a1', order: 2, name: 'Rebar', weight: 40, percentComplete: 50, completed: false },
      { id: 's3', activityId: 'a1', order: 3, name: 'Pouring', weight: 30, percentComplete: 0, completed: false },
    ];
    // (30*100 + 40*50 + 30*0) / 100 = 50%
    expect(computePhysicalPercentFromSteps(steps)).toBe(50);

    // Partial update syncs completed flag cleanly
    const updated = updateStepPercent(steps[1]!, 100);
    expect(updated.completed).toBe(true);
    expect(updated.percentComplete).toBe(100);

    // Checkbox toggle flips both completed & percentComplete
    const toggledOff = toggleStepCompleted(steps[0]!, false);
    expect(toggledOff.completed).toBe(false);
    expect(toggledOff.percentComplete).toBe(0);
  });

  it('returns 0 safely for empty steps or zero total weight', () => {
    expect(computePhysicalPercentFromSteps([])).toBe(0);
    expect(
      computePhysicalPercentFromSteps([
        { id: 'z1', activityId: 'a1', order: 1, name: 'Zero', weight: 0, percentComplete: 80, completed: false },
      ]),
    ).toBe(0);
  });

  it('ships all 5 bilingual construction step templates summing to 100%', () => {
    expect(STEP_TEMPLATES.length).toBe(5);
    for (const tpl of STEP_TEMPLATES) {
      const total = tpl.items.reduce((s, x) => s + x.weight, 0);
      expect(total).toBe(100);
      const generated = applyStepTemplateToActivity('act-test', tpl, 'en');
      expect(generated.length).toBe(tpl.items.length);
      expect(computePhysicalPercentFromSteps(generated)).toBe(0);
    }
  });

  it('propagates step-driven physical % directly into EVM EV (BCWP)', () => {
    const bundle = buildSeedProjectBundle();
    const targetAct = bundle.activities.find((a) => a.activityCode === 'A3030')!;
    const rcTpl = STEP_TEMPLATES.find((t) => t.id === 'rc-concrete')!;
    const steps = applyStepTemplateToActivity(targetAct.id, rcTpl, 'en').map((s, idx) =>
      idx === 0 ? toggleStepCompleted(s, true) : idx === 1 ? updateStepPercent(s, 50) : s,
    );
    // Expected weighted % = (30*100 + 40*50 + 30*0) / 100 = 50%
    const drivenPct = computePhysicalPercentFromSteps(steps);
    expect(drivenPct).toBe(50);

    const actsBefore = bundle.activities.map((a) =>
      a.id === targetAct.id ? { ...a, physicalPercentComplete: 0, drivePhysicalFromSteps: true } : a,
    );
    const actsAfter = bundle.activities.map((a) =>
      a.id === targetAct.id ? { ...a, physicalPercentComplete: drivenPct, drivePhysicalFromSteps: true } : a,
    );
    const sBefore = computeSchedule({ ...bundle, activities: actsBefore });
    const sAfter = computeSchedule({ ...bundle, activities: actsAfter });
    expect(sBefore.ok && sAfter.ok).toBe(true);
    if (!sBefore.ok || !sAfter.ok) return;

    const evmBefore = computeEvm({
      project: bundle.project,
      calendars: bundle.calendars,
      activities: actsBefore,
      schedule: sBefore,
      baselineActivities: bundle.baselineActivities,
    });
    const evmAfter = computeEvm({
      project: bundle.project,
      calendars: bundle.calendars,
      activities: actsAfter,
      schedule: sAfter,
      baselineActivities: bundle.baselineActivities,
    });
    const rowBefore = evmBefore.activities.find((r) => r.activityId === targetAct.id)!;
    const rowAfter = evmAfter.activities.find((r) => r.activityId === targetAct.id)!;
    expect(rowBefore.ev).toBe(0);
    expect(rowAfter.ev).toBeCloseTo(rowAfter.bac * 0.5, 2);
    expect(evmAfter.kpis.ev).toBeGreaterThan(evmBefore.kpis.ev);
  });
});
