/**
 * Pure capped Undo/Redo History Stack engine + Zustand store wrapper.
 */

import { create } from 'zustand';
import type { ProjectBundle } from '@/types/io';
import { cloneProjectBundle } from '@/engine/exporters/jsonBackup';

export const MAX_HISTORY_STEPS = 50;

export interface HistoryStacks<T> {
  past: T[];
  future: T[];
}

export function createHistoryStacks<T>(): HistoryStacks<T> {
  return { past: [], future: [] };
}

export function pushHistoryState<T>(
  stacks: HistoryStacks<T>,
  snapshot: T,
  maxSteps = MAX_HISTORY_STEPS,
): HistoryStacks<T> {
  const nextPast =
    stacks.past.length >= maxSteps
      ? [...stacks.past.slice(stacks.past.length - maxSteps + 1), snapshot]
      : [...stacks.past, snapshot];
  return { past: nextPast, future: [] };
}

export function popUndoState<T>(
  stacks: HistoryStacks<T>,
  currentSnapshot: T,
  maxSteps = MAX_HISTORY_STEPS,
): { snapshot: T; stacks: HistoryStacks<T> } | null {
  if (stacks.past.length === 0) return null;
  const previous = stacks.past[stacks.past.length - 1]!;
  const nextPast = stacks.past.slice(0, -1);
  const nextFuture = [currentSnapshot, ...stacks.future].slice(0, maxSteps);
  return { snapshot: previous, stacks: { past: nextPast, future: nextFuture } };
}

export function popRedoState<T>(
  stacks: HistoryStacks<T>,
  currentSnapshot: T,
  maxSteps = MAX_HISTORY_STEPS,
): { snapshot: T; stacks: HistoryStacks<T> } | null {
  if (stacks.future.length === 0) return null;
  const next = stacks.future[0]!;
  const nextFuture = stacks.future.slice(1);
  const nextPast = [...stacks.past, currentSnapshot].slice(-maxSteps);
  return { snapshot: next, stacks: { past: nextPast, future: nextFuture } };
}

interface HistoryStoreState {
  past: ProjectBundle[];
  future: ProjectBundle[];
  pushSnapshot: (bundle: ProjectBundle) => void;
  consumeUndo: (current: ProjectBundle) => ProjectBundle | null;
  consumeRedo: (current: ProjectBundle) => ProjectBundle | null;
  clear: () => void;
}

export const useHistoryStore = create<HistoryStoreState>((set, get) => ({
  past: [],
  future: [],

  pushSnapshot: (bundle) => {
    const cloned = cloneProjectBundle(bundle);
    set((state) => pushHistoryState(state, cloned, MAX_HISTORY_STEPS));
  },

  consumeUndo: (current) => {
    const res = popUndoState(get(), cloneProjectBundle(current), MAX_HISTORY_STEPS);
    if (!res) return null;
    set(res.stacks);
    return res.snapshot;
  },

  consumeRedo: (current) => {
    const res = popRedoState(get(), cloneProjectBundle(current), MAX_HISTORY_STEPS);
    if (!res) return null;
    set(res.stacks);
    return res.snapshot;
  },

  clear: () => set({ past: [], future: [] }),
}));
