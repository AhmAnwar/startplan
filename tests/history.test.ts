import { describe, expect, it } from 'vitest';
import {
  MAX_HISTORY_STEPS,
  createHistoryStacks,
  popRedoState,
  popUndoState,
  pushHistoryState,
} from '@/store/useHistoryStore';
import { buildSeedProjectBundle } from '@/db/seed';
import { cloneProjectBundle } from '@/engine/exporters/jsonBackup';
import { computeSchedule } from '@/engine/cpm';

describe('Undo / Redo History Stack', () => {
  it('supports push, undo, redo, and clears redo branch on new mutation', () => {
    let stacks = createHistoryStacks<number>();
    let current = 10;

    stacks = pushHistoryState(stacks, current);
    current = 15;
    stacks = pushHistoryState(stacks, current);
    current = 20;

    expect(stacks.past).toEqual([10, 15]);
    expect(stacks.future).toEqual([]);

    // Undo 20 -> 15
    const u1 = popUndoState(stacks, current);
    expect(u1).not.toBeNull();
    stacks = u1!.stacks;
    current = u1!.snapshot;
    expect(current).toBe(15);
    expect(stacks.future).toEqual([20]);

    // Undo 15 -> 10
    const u2 = popUndoState(stacks, current);
    stacks = u2!.stacks;
    current = u2!.snapshot;
    expect(current).toBe(10);
    expect(stacks.future).toEqual([15, 20]);

    // Redo 10 -> 15
    const r1 = popRedoState(stacks, current);
    stacks = r1!.stacks;
    current = r1!.snapshot;
    expect(current).toBe(15);
    expect(stacks.future).toEqual([20]);

    // New mutation from 15 -> 99 clears redo stack!
    stacks = pushHistoryState(stacks, current);
    current = 99;
    expect(stacks.future).toEqual([]);
    expect(stacks.past).toEqual([10, 15]);
  });

  it('caps history stack cleanly at MAX_HISTORY_STEPS (50)', () => {
    let stacks = createHistoryStacks<number>();
    for (let i = 0; i < 80; i++) {
      stacks = pushHistoryState(stacks, i, MAX_HISTORY_STEPS);
    }
    expect(stacks.past.length).toBe(MAX_HISTORY_STEPS);
    expect(stacks.past[0]).toBe(30);
    expect(stacks.past[stacks.past.length - 1]).toBe(79);
  });

  it('restores exact CPM schedule dates after Undo and Redo on a ProjectBundle', () => {
    const initial = buildSeedProjectBundle();
    const sInit = computeSchedule(initial);
    if (!sInit.ok) throw new Error('Initial CPM failed');

    let stacks = createHistoryStacks<typeof initial>();
    let current = cloneProjectBundle(initial);

    // Mutate unstarted critical A3030 duration 12 -> 17 (+5d)
    stacks = pushHistoryState(stacks, cloneProjectBundle(current));
    current.activities = current.activities.map((a) =>
      a.activityCode === 'A3030' ? { ...a, durationDays: 17 } : a,
    );
    const sEdited = computeSchedule(current);
    if (!sEdited.ok) throw new Error('Edited CPM failed');
    expect(sEdited.projectDurationDays).toBe(sInit.projectDurationDays + 5);

    // Undo back to 12d
    const u = popUndoState(stacks, current)!;
    stacks = u.stacks;
    current = u.snapshot;
    const sUndone = computeSchedule(current);
    if (!sUndone.ok) throw new Error('Undone CPM failed');
    expect(sUndone.projectFinish).toBe(sInit.projectFinish);
    expect(sUndone.projectDurationDays).toBe(sInit.projectDurationDays);

    // Redo back to 15d
    const r = popRedoState(stacks, current)!;
    current = r.snapshot;
    const sRedone = computeSchedule(current);
    if (!sRedone.ok) throw new Error('Redone CPM failed');
    expect(sRedone.projectFinish).toBe(sEdited.projectFinish);
    expect(sRedone.projectDurationDays).toBe(sEdited.projectDurationDays);
  });
});
