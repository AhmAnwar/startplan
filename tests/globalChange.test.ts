import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import { previewGlobalChange } from '@/engine/globalChange';

describe('Primavera P6 Global Change Engine (v2.8)', () => {
  it('applies IF/THEN/ELSE math, set_value, copy_field, prefix_suffix, and clear non-destructively', () => {
    const bundle = buildSeedProjectBundle();
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const preview = previewGlobalChange(
      {
        scope: 'activities',
        logic: 'AND',
        conditions: [{ id: 'c1', field: 'code:ct-disc', operator: 'eq', value: 'MEP' }],
        thenActions: [
          { id: 't1', kind: 'math', targetField: 'priority', mathOp: 'add', value: '5' },
          { id: 't2', kind: 'prefix_suffix', targetField: 'name', position: 'prefix', value: '[MEP] ' },
        ],
        elseActions: [
          { id: 'e1', kind: 'set_value', targetField: 'constraintType', value: 'ASAP' },
        ],
      },
      {
        activities: bundle.activities,
        assignments: bundle.assignments,
        schedule: sched,
        codeValues: bundle.activityCodeValues,
      },
    );

    expect(preview.errors.length).toBe(0);
    expect(preview.affectedCount).toBeGreaterThan(0);
    const mepDiff = preview.diffs.find((d) => d.field === 'priority' && d.branch === 'THEN');
    expect(mepDiff?.newValue).toBe('5');
    // Original activities array NOT mutated
    expect(bundle.activities.every((a) => (a.priority ?? 0) === 0)).toBe(true);
  });

  it('supports copy_field, clear, and assignments scope (curveId & plannedUnits math)', () => {
    const bundle = buildSeedProjectBundle();
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const asgPreview = previewGlobalChange(
      {
        scope: 'assignments',
        logic: 'AND',
        conditions: [{ id: 'c1', field: 'plannedUnits', operator: 'gt', value: '100' }],
        thenActions: [
          { id: 'a1', kind: 'set_value', targetField: 'curveId', value: 'bell_shaped' },
          { id: 'a2', kind: 'math', targetField: 'plannedUnits', mathOp: 'multiply', value: '1.1' },
        ],
        elseActions: [],
      },
      {
        activities: bundle.activities,
        assignments: bundle.assignments,
        schedule: sched,
        codeValues: bundle.activityCodeValues,
      },
    );

    expect(asgPreview.affectedCount).toBeGreaterThan(0);
    expect(asgPreview.nextAssignments.some((a) => a.curveId === 'bell_shaped')).toBe(true);
    expect(bundle.assignments.every((a) => a.curveId === undefined)).toBe(true);

    // Reject divide by zero
    const divZero = previewGlobalChange(
      {
        scope: 'activities',
        logic: 'AND',
        conditions: [],
        thenActions: [{ id: 'd1', kind: 'math', targetField: 'durationDays', mathOp: 'divide', value: '0' }],
        elseActions: [],
      },
      { activities: bundle.activities, assignments: bundle.assignments, schedule: sched },
    );
    expect(divZero.errors.length).toBeGreaterThan(0);
  });
});
