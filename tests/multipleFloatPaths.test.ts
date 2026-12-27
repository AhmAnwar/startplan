import { describe, expect, it } from 'vitest';
import { computeSchedule } from '@/engine/cpm';
import { computeMultipleFloatPaths } from '@/engine/multipleFloatPaths';
import type { Activity, Dependency } from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

function makeThreeBranchBundle(): ProjectBundle {
  const mkAct = (id: string, code: string, dur: number, nodeType: Activity['nodeType'] = 'task'): Activity => ({
    id,
    projectId: 'p-mfp',
    wbsId: 'w1',
    activityCode: code,
    name: code,
    nameAr: code,
    nodeType,
    milestoneType: nodeType === 'milestone' ? (code === 'M-START' ? 'start' : 'finish') : undefined,
    durationDays: nodeType === 'milestone' ? 0 : dur,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'USD',
    actualFixedCost: 0,
    constraintType: 'ASAP',
    sortOrder: 1,
  });

  const activities: Activity[] = [
    mkAct('ms', 'M-START', 0, 'milestone'),
    // Branch 1 (Critical, TF = 0): 20d
    mkAct('b1', 'B1-CRIT', 20),
    // Branch 2 (TF = 5): 15d
    mkAct('b2', 'B2-TF5', 15),
    // Branch 3 (TF = 12): 8d
    mkAct('b3', 'B3-TF12', 8),
    mkAct('me', 'M-END', 0, 'milestone'),
  ];

  const mkDep = (id: string, p: string, s: string): Dependency => ({
    id,
    projectId: 'p-mfp',
    predecessorId: p,
    successorId: s,
    type: 'FS',
    lagDays: 0,
  });

  const dependencies: Dependency[] = [
    mkDep('d1', 'ms', 'b1'),
    mkDep('d2', 'b1', 'me'),
    mkDep('d3', 'ms', 'b2'),
    mkDep('d4', 'b2', 'me'),
    mkDep('d5', 'ms', 'b3'),
    mkDep('d6', 'b3', 'me'),
  ];

  return {
    project: {
      id: 'p-mfp',
      code: 'MFP',
      name: 'MFP Test',
      nameAr: 'اختبار مسارات السماح',
      startDate: '2026-01-04',
      dataDate: '2026-01-04',
      defaultCalendarId: 'c1',
      baseCurrency: 'USD',
      activeBaselineId: null,
      eacFormula: 'cpi',
      evBasis: 'physical',
      lagCalendarMode: 'predecessor',
      createdAt: '',
      updatedAt: '',
    },
    calendars: [
      {
        id: 'c1',
        projectId: 'p-mfp',
        name: 'Sun-Thu',
        nameAr: 'Sun-Thu',
        workingDays: [true, true, true, true, true, false, false],
        hoursPerDay: 8,
        holidays: [],
        isDefault: true,
      },
    ],
    wbsNodes: [{ id: 'w1', projectId: 'p-mfp', parentId: null, code: '1', name: 'W1', nameAr: 'W1', sortOrder: 1, isCollapsed: false }],
    activities,
    dependencies,
    resources: [],
    assignments: [],
    exchangeRates: [{ id: 'fx', projectId: 'p-mfp', currencyCode: 'USD', rateToBase: 1, updatedAt: '' }],
    baselines: [],
    baselineActivities: [],
    baselineAssignments: [],
  };
}

describe('Multiple Float Paths (v2.7)', () => {
  it('assigns Path 1 to critical branch (TF=0), Path 2 to TF=5, and Path 3 to TF=12', () => {
    const bundle = makeThreeBranchBundle();
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const mfp = computeMultipleFloatPaths(bundle.activities, bundle.dependencies, sched, {
      basis: 'total_float',
      maxPaths: 5,
    });

    expect(mfp.activityFloatPaths['b1']).toBe(1);
    expect(mfp.activityFloatPaths['me']).toBe(1);
    expect(mfp.activityFloatPaths['b2']).toBe(2);
    expect(mfp.activityFloatPaths['b3']).toBe(3);

    expect(mfp.paths[0]?.minFloat).toBe(0);
    expect(mfp.paths[1]?.minFloat).toBe(5);
    expect(mfp.paths[2]?.minFloat).toBe(12);
  });

  it('supports free_float basis and custom endingActivityId', () => {
    const bundle = makeThreeBranchBundle();
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const ffPaths = computeMultipleFloatPaths(bundle.activities, bundle.dependencies, sched, {
      basis: 'free_float',
      maxPaths: 3,
    });
    expect(ffPaths.basis).toBe('free_float');
    expect(ffPaths.activityFloatPaths['b1']).toBe(1);

    const customEnd = computeMultipleFloatPaths(bundle.activities, bundle.dependencies, sched, {
      basis: 'total_float',
      maxPaths: 3,
      endingActivityId: 'b2',
    });
    expect(customEnd.endingActivityId).toBe('b2');
    expect(customEnd.activityFloatPaths['b2']).toBe(1);
    expect(customEnd.activityFloatPaths['b1']).toBeUndefined();
  });
});
