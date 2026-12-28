import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COPY_OPTIONS,
  buildUniqueActivityCode,
  planCloneActivities,
  planMoveActivities,
} from '@/engine/activityClipboard';
import type { Activity, Dependency, ResourceAssignment } from '@/types/domain';
import type { ActivityStep } from '@/types/steps';

const baseActivities: Activity[] = [
  {
    id: 'a1',
    projectId: 'p1',
    wbsId: 'wbs-f1',
    activityCode: 'F1-1010',
    name: 'Floor 1 Formwork',
    nameAr: 'شدة الطابق 1',
    nodeType: 'task',
    durationDays: 5,
    calendarId: null,
    durationPercentComplete: 100,
    physicalPercentComplete: 100,
    actualStart: '2026-06-01',
    actualFinish: '2026-06-07',
    remainingDurationDays: 0,
    fixedCost: 5000,
    fixedCostCurrency: 'USD',
    actualFixedCost: 4800,
    constraintType: 'SNET',
    constraintDate: '2026-06-01',
    codeValues: { ct1: 'cv-str' },
    drivePhysicalFromSteps: true,
    sortOrder: 1,
  },
  {
    id: 'a2',
    projectId: 'p1',
    wbsId: 'wbs-f1',
    activityCode: 'F1-1020',
    name: 'Floor 1 Concrete',
    nameAr: 'خرسانة الطابق 1',
    nodeType: 'task',
    durationDays: 3,
    calendarId: null,
    durationPercentComplete: 50,
    physicalPercentComplete: 40,
    actualStart: '2026-06-08',
    remainingDurationDays: 2,
    fixedCost: 9000,
    fixedCostCurrency: 'USD',
    actualFixedCost: 3500,
    constraintType: 'ASAP',
    codeValues: { ct1: 'cv-str' },
    sortOrder: 2,
  },
  {
    id: 'ext',
    projectId: 'p1',
    wbsId: 'wbs-ext',
    activityCode: 'EXT-9000',
    name: 'External Predecessor',
    nameAr: 'سابق خارجي',
    nodeType: 'task',
    durationDays: 4,
    calendarId: null,
    durationPercentComplete: 100,
    physicalPercentComplete: 100,
    actualStart: '2026-05-20',
    actualFinish: '2026-05-25',
    remainingDurationDays: 0,
    fixedCost: 0,
    fixedCostCurrency: 'USD',
    actualFixedCost: 0,
    constraintType: 'ASAP',
    sortOrder: 3,
  },
];

const deps: Dependency[] = [
  { id: 'd-int', projectId: 'p1', predecessorId: 'a1', successorId: 'a2', type: 'FS', lagDays: 1 },
  { id: 'd-ext', projectId: 'p1', predecessorId: 'ext', successorId: 'a1', type: 'FS', lagDays: 0 },
];

const assignments: ResourceAssignment[] = [
  {
    id: 'asg-1',
    projectId: 'p1',
    activityId: 'a1',
    resourceId: 'r1',
    plannedUnits: 40,
    actualUnits: 38,
    remainingUnits: 2,
    curveId: 'bell_shaped',
  },
];

const steps: ActivityStep[] = [
  { id: 'st-1', activityId: 'a1', order: 1, name: 'Erect', weight: 50, percentComplete: 100, completed: true },
  { id: 'st-2', activityId: 'a1', order: 2, name: 'Check', weight: 50, percentComplete: 100, completed: true },
];

describe('activityClipboard', () => {
  it('Cut + Paste moves activities across WBS preserving all fields intact', () => {
    const moved = planMoveActivities(baseActivities, ['a1', 'a2'], 'wbs-f2');
    const m1 = moved.find((a) => a.id === 'a1')!;
    const m2 = moved.find((a) => a.id === 'a2')!;
    const mExt = moved.find((a) => a.id === 'ext')!;

    expect(m1.wbsId).toBe('wbs-f2');
    expect(m2.wbsId).toBe('wbs-f2');
    expect(mExt.wbsId).toBe('wbs-ext');
    expect(m1.activityCode).toBe('F1-1010');
    expect(m1.actualStart).toBe('2026-06-01');
    expect(m1.actualFinish).toBe('2026-06-07');
    expect(m1.physicalPercentComplete).toBe(100);
    expect(m1.actualFixedCost).toBe(4800);
  });

  it('generates collision-free unique Activity IDs with find/replace, prefix, and suffix', () => {
    const taken = new Set(['f1-1010', 'f2-1010']);
    expect(
      buildUniqueActivityCode(
        'F1-1010',
        { idPrefix: '', idSuffix: '', findText: '', replaceText: '' },
        taken,
      ),
    ).toBe('F1-1010-C1');
    expect(
      buildUniqueActivityCode(
        'F1-1010',
        { idPrefix: '', idSuffix: '', findText: 'F1', replaceText: 'F2' },
        taken,
      ),
    ).toBe('F2-1010-C1');
    expect(
      buildUniqueActivityCode(
        'F1-1010',
        { idPrefix: 'NEW-', idSuffix: '-B', findText: '', replaceText: '' },
        taken,
      ),
    ).toBe('NEW-F1-1010-B');
  });

  it('Copy + Paste remaps internal relationships, resets progress, and selectively clones data', () => {
    const res = planCloneActivities({
      sourceActivities: [baseActivities[0]!, baseActivities[1]!],
      allActivities: baseActivities,
      dependencies: deps,
      assignments,
      steps,
      targetWbsId: 'wbs-f2',
      options: {
        ...DEFAULT_COPY_OPTIONS,
        findText: 'F1',
        replaceText: 'F2',
        copyInternalDependencies: true,
        copyExternalDependencies: false,
        copyResources: true,
        copySteps: true,
        copyCodes: true,
        copyConstraints: false,
        resetProgress: true,
      },
      idSeed: 'clone-1',
    });

    expect(res.newActivities).toHaveLength(2);
    expect(res.newActivities[0]?.activityCode).toBe('F2-1010');
    expect(res.newActivities[1]?.activityCode).toBe('F2-1020');
    expect(res.newActivities[0]?.wbsId).toBe('wbs-f2');

    // Progress reset
    expect(res.newActivities[0]?.physicalPercentComplete).toBe(0);
    expect(res.newActivities[0]?.actualStart).toBeUndefined();
    expect(res.newActivities[0]?.actualFinish).toBeUndefined();
    expect(res.newActivities[0]?.remainingDurationDays).toBe(5);
    expect(res.newActivities[0]?.actualFixedCost).toBe(0);

    // Constraints excluded
    expect(res.newActivities[0]?.constraintType).toBe('ASAP');
    expect(res.newActivities[0]?.constraintDate).toBeUndefined();

    // Codes preserved
    expect(res.newActivities[0]?.codeValues).toEqual({ ct1: 'cv-str' });

    // Only internal dependency remapped to cloned IDs
    expect(res.newDependencies).toHaveLength(1);
    expect(res.newDependencies[0]).toMatchObject({
      predecessorId: res.newActivities[0]?.id,
      successorId: res.newActivities[1]?.id,
      type: 'FS',
      lagDays: 1,
    });

    // Resources cloned with curve preserved & actuals reset
    expect(res.newAssignments).toHaveLength(1);
    expect(res.newAssignments[0]).toMatchObject({
      activityId: res.newActivities[0]?.id,
      plannedUnits: 40,
      actualUnits: 0,
      remainingUnits: 40,
      curveId: 'bell_shaped',
    });

    // Steps cloned & reset
    expect(res.newSteps).toHaveLength(2);
    expect(res.newSteps[0]).toMatchObject({
      activityId: res.newActivities[0]?.id,
      completed: false,
      percentComplete: 0,
    });
  });

  it('Copy + Paste preserves progress and includes external dependencies when toggled', () => {
    const res = planCloneActivities({
      sourceActivities: [baseActivities[0]!, baseActivities[1]!],
      allActivities: baseActivities,
      dependencies: deps,
      assignments,
      steps,
      targetWbsId: 'wbs-f2',
      options: {
        ...DEFAULT_COPY_OPTIONS,
        copyExternalDependencies: true,
        copyResources: false,
        copySteps: false,
        copyCodes: false,
        copyConstraints: true,
        resetProgress: false,
      },
      idSeed: 'clone-2',
    });

    expect(res.newDependencies).toHaveLength(2);
    expect(res.newDependencies.some((d) => d.predecessorId === 'ext')).toBe(true);
    expect(res.newAssignments).toHaveLength(0);
    expect(res.newSteps).toHaveLength(0);
    expect(res.newActivities[0]?.codeValues).toBeUndefined();
    expect(res.newActivities[0]?.constraintType).toBe('SNET');
    expect(res.newActivities[0]?.physicalPercentComplete).toBe(100);
    expect(res.newActivities[0]?.actualFinish).toBe('2026-06-07');
  });
});
