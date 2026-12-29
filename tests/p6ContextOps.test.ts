import { describe, expect, it } from 'vitest';
import {
  dissolveActivity,
  fillDownField,
  linkActivitiesSequentially,
  renumberActivityIds,
} from '@/engine/p6ContextOps';
import type { Activity, Dependency } from '@/types/domain';

function makeAct(id: string, code: string, overrides: Partial<Activity> = {}): Activity {
  return {
    id,
    projectId: 'p1',
    wbsId: 'w1',
    activityCode: code,
    name: `Task ${code}`,
    nameAr: `نشاط ${code}`,
    nodeType: 'task',
    durationDays: 5,
    calendarId: 'cal-1',
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'USD',
    actualFixedCost: 0,
    constraintType: 'ASAP',
    priority: 1,
    sortOrder: 1,
    ...overrides,
  };
}

describe('p6ContextOps', () => {
  it('dissolveActivity bridges 2 preds × 2 succs with 4 FS Lag=0 links and skips duplicates/cycles', () => {
    const acts = [
      makeAct('p1', 'P1'),
      makeAct('p2', 'P2'),
      makeAct('mid', 'MID'),
      makeAct('s1', 'S1'),
      makeAct('s2', 'S2'),
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p1', predecessorId: 'p1', successorId: 'mid', type: 'FS', lagDays: 2 },
      { id: 'd2', projectId: 'p1', predecessorId: 'p2', successorId: 'mid', type: 'SS', lagDays: 1 },
      { id: 'd3', projectId: 'p1', predecessorId: 'mid', successorId: 's1', type: 'FS', lagDays: 0 },
      { id: 'd4', projectId: 'p1', predecessorId: 'mid', successorId: 's2', type: 'FF', lagDays: 3 },
    ];

    const res = dissolveActivity(acts, deps, 'mid', 'dis');
    expect(res.removedActivityCode).toBe('MID');
    expect(res.nextActivities).toHaveLength(4);
    expect(res.addedLinksCount).toBe(4);
    expect(res.skippedLinksCount).toBe(0);
    expect(res.nextDependencies).toHaveLength(4);
    for (const d of res.nextDependencies) {
      expect(d.type).toBe('FS');
      expect(d.lagDays).toBe(0);
    }

    // Duplicate existing link p1 -> s1 should be skipped cleanly
    const depsWithDup: Dependency[] = [
      ...deps,
      { id: 'dup', projectId: 'p1', predecessorId: 'p1', successorId: 's1', type: 'FS', lagDays: 5 },
    ];
    const resDup = dissolveActivity(acts, depsWithDup, 'mid', 'dis2');
    expect(resDup.addedLinksCount).toBe(3);
    expect(resDup.skippedLinksCount).toBe(1);
    expect(resDup.nextDependencies).toHaveLength(4);
  });

  it('linkActivitiesSequentially chains 3 activities into 2 FS Lag=0 links and skips duplicates/cycles', () => {
    const acts = [makeAct('a', 'A'), makeAct('b', 'B'), makeAct('c', 'C')];
    const res = linkActivitiesSequentially(acts, ['a', 'b', 'c'], [], 'lnk');
    expect(res.addedCount).toBe(2);
    expect(res.skippedCount).toBe(0);
    expect(res.nextDependencies[0]).toMatchObject({
      predecessorId: 'a',
      successorId: 'b',
      type: 'FS',
      lagDays: 0,
    });
    expect(res.nextDependencies[1]).toMatchObject({
      predecessorId: 'b',
      successorId: 'c',
      type: 'FS',
      lagDays: 0,
    });

    // Re-running skips existing edges
    const resRepeat = linkActivitiesSequentially(acts, ['a', 'b', 'c'], res.nextDependencies, 'lnk2');
    expect(resRepeat.addedCount).toBe(0);
    expect(resRepeat.skippedCount).toBe(2);

    // Reverse order detects cycle and refuses edge
    const resCycle = linkActivitiesSequentially(acts, ['c', 'a'], res.nextDependencies, 'lnk3');
    expect(resCycle.addedCount).toBe(0);
    expect(resCycle.cycleSkipped).toBe(1);
  });

  it('renumberActivityIds creates zero-padded sequential IDs and detects unselected collisions', () => {
    const acts = [
      makeAct('a1', 'OLD-1'),
      makeAct('a2', 'OLD-2'),
      makeAct('a3', 'OLD-3'),
      makeAct('other', 'STR-1010'),
    ];

    const okRes = renumberActivityIds(acts, ['a1', 'a2', 'a3'], {
      prefix: 'CIV-',
      suffix: '',
      start: 10,
      increment: 10,
      padDigits: 4,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.nextActivities.find((a) => a.id === 'a1')?.activityCode).toBe('CIV-0010');
    expect(okRes.nextActivities.find((a) => a.id === 'a2')?.activityCode).toBe('CIV-0020');
    expect(okRes.nextActivities.find((a) => a.id === 'a3')?.activityCode).toBe('CIV-0030');

    const badRes = renumberActivityIds(acts, ['a1', 'a2'], {
      prefix: 'STR-',
      suffix: '',
      start: 1000,
      increment: 10,
      padDigits: 4,
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.collisions).toContain('STR-1010');
  });

  it('fillDownField copies calendar, priority, and activity code while protecting milestones', () => {
    const acts = [
      makeAct('a1', 'A1', { durationDays: 12, calendarId: 'cal-ramadan', priority: 9, codeValues: { ct1: 'v1' } }),
      makeAct('a2', 'A2', { durationDays: 5, calendarId: 'cal-1', priority: 1 }),
      makeAct('m1', 'M1', { nodeType: 'milestone', durationDays: 0, calendarId: 'cal-1', priority: 1 }),
    ];

    const calRes = fillDownField(acts, ['a1', 'a2', 'm1'], 'calendarId');
    expect(calRes.changedCount).toBe(2);
    expect(calRes.nextActivities.find((a) => a.id === 'a2')?.calendarId).toBe('cal-ramadan');
    expect(calRes.nextActivities.find((a) => a.id === 'm1')?.calendarId).toBe('cal-ramadan');

    const priRes = fillDownField(acts, ['a1', 'a2', 'm1'], 'priority');
    expect(priRes.changedCount).toBe(2);
    expect(priRes.nextActivities.find((a) => a.id === 'a2')?.priority).toBe(9);

    const codeRes = fillDownField(acts, ['a1', 'a2'], 'code:ct1');
    expect(codeRes.changedCount).toBe(1);
    expect(codeRes.nextActivities.find((a) => a.id === 'a2')?.codeValues).toEqual({ ct1: 'v1' });

    const durRes = fillDownField(acts, ['a1', 'a2', 'm1'], 'durationDays');
    expect(durRes.changedCount).toBe(1);
    expect(durRes.nextActivities.find((a) => a.id === 'a2')?.durationDays).toBe(12);
    expect(durRes.nextActivities.find((a) => a.id === 'm1')?.durationDays).toBe(0);
    expect(durRes.previews.find((p) => p.activityId === 'm1')?.skippedReason).toBeTruthy();
  });
});
