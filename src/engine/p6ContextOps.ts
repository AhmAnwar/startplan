/**
 * Pure Primavera P6 Context Menu Operations Engine (v3.1).
 * Handles Dissolve, Link Activities sequentially, Renumber Activity IDs, and Fill Down.
 * Zero React / Dexie / DOM imports.
 */

import { validateNewDependency } from '@/engine/cpm';
import { suggestDefaultLinkType } from '@/utils/activityTypes';
import { constraintRequiresDate } from '@/utils/constraints';
import type { Activity, Dependency } from '@/types/domain';

export interface DissolveResult {
  nextActivities: Activity[];
  nextDependencies: Dependency[];
  addedLinksCount: number;
  skippedLinksCount: number;
  removedActivityCode: string;
  predCount: number;
  succCount: number;
}

/**
 * Computes how many predecessors & successors would be bridged when dissolving `targetId`.
 */
export function getDissolveSummary(
  dependencies: Dependency[],
  targetId: string,
): { predIds: string[]; succIds: string[] } {
  const predSet = new Set<string>();
  const succSet = new Set<string>();
  for (const d of dependencies) {
    if (d.successorId === targetId && d.predecessorId !== targetId) {
      predSet.add(d.predecessorId);
    }
    if (d.predecessorId === targetId && d.successorId !== targetId) {
      succSet.add(d.successorId);
    }
  }
  return { predIds: [...predSet], succIds: [...succSet] };
}

/**
 * Removes `targetId` and bridges every direct predecessor -> every direct successor
 * using FS Lag=0, skipping duplicates, self-loops, and cycle-creating edges.
 */
export function dissolveActivity(
  activities: Activity[],
  dependencies: Dependency[],
  targetId: string,
  idSeed = `dis-${Date.now()}`,
): DissolveResult {
  const target = activities.find((a) => a.id === targetId);
  const projectId = target?.projectId ?? activities[0]?.projectId ?? '';
  const removedActivityCode = target?.activityCode ?? '';

  const { predIds, succIds } = getDissolveSummary(dependencies, targetId);
  const nextActivities = activities.filter((a) => a.id !== targetId);
  const nextDependencies = dependencies.filter(
    (d) => d.predecessorId !== targetId && d.successorId !== targetId,
  );

  const edgeKeys = new Set(
    nextDependencies.map((d) => `${d.predecessorId}->${d.successorId}`),
  );

  let addedLinksCount = 0;
  let skippedLinksCount = 0;

  for (const predId of predIds) {
    for (const succId of succIds) {
      if (predId === succId) {
        skippedLinksCount++;
        continue;
      }
      const key = `${predId}->${succId}`;
      if (edgeKeys.has(key)) {
        skippedLinksCount++;
        continue;
      }
      const cycleErr = validateNewDependency(nextActivities, nextDependencies, {
        predecessorId: predId,
        successorId: succId,
      });
      if (cycleErr) {
        skippedLinksCount++;
        continue;
      }
      edgeKeys.add(key);
      nextDependencies.push({
        id: `${idSeed}-${addedLinksCount + 1}`,
        projectId,
        predecessorId: predId,
        successorId: succId,
        type: 'FS',
        lagDays: 0,
      });
      addedLinksCount++;
    }
  }

  return {
    nextActivities,
    nextDependencies,
    addedLinksCount,
    skippedLinksCount,
    removedActivityCode,
    predCount: predIds.length,
    succCount: succIds.length,
  };
}

export interface LinkChainResult {
  nextDependencies: Dependency[];
  addedCount: number;
  skippedCount: number;
  cycleSkipped: number;
}

/**
 * Chains selected activities sequentially (selected[0] -> selected[1] -> ... -> selected[n-1])
 * using FS Lag=0, skipping existing edges and cycle-creating links.
 */
export function linkActivitiesSequentially(
  activities: Activity[],
  selectedIdsInDisplayOrder: string[],
  dependencies: Dependency[],
  idSeed = `lnk-${Date.now()}`,
): LinkChainResult {
  if (selectedIdsInDisplayOrder.length < 2) {
    return { nextDependencies: dependencies, addedCount: 0, skippedCount: 0, cycleSkipped: 0 };
  }

  const projectId = activities[0]?.projectId ?? dependencies[0]?.projectId ?? '';
  const nextDependencies = [...dependencies];
  const edgeKeys = new Set(
    nextDependencies.map((d) => `${d.predecessorId}->${d.successorId}`),
  );

  const actMap = new Map(activities.map((a) => [a.id, a]));
  let addedCount = 0;
  let skippedCount = 0;
  let cycleSkipped = 0;

  for (let i = 0; i < selectedIdsInDisplayOrder.length - 1; i++) {
    const predId = selectedIdsInDisplayOrder[i]!;
    const succId = selectedIdsInDisplayOrder[i + 1]!;
    if (predId === succId) {
      skippedCount++;
      continue;
    }
    const key = `${predId}->${succId}`;
    if (edgeKeys.has(key)) {
      skippedCount++;
      continue;
    }
    const cycleErr = validateNewDependency(activities, nextDependencies, {
      predecessorId: predId,
      successorId: succId,
    });
    if (cycleErr) {
      cycleSkipped++;
      continue;
    }
    edgeKeys.add(key);
    nextDependencies.push({
      id: `${idSeed}-${addedCount + 1}`,
      projectId,
      predecessorId: predId,
      successorId: succId,
      type: suggestDefaultLinkType(actMap.get(predId), actMap.get(succId)),
      lagDays: 0,
    });
    addedCount++;
  }

  return { nextDependencies, addedCount, skippedCount, cycleSkipped };
}

export interface RenumberOptions {
  prefix: string;
  suffix: string;
  start: number;
  increment: number;
  padDigits: number;
}

export interface RenumberPreviewItem {
  activityId: string;
  oldCode: string;
  newCode: string;
  name: string;
  nameAr: string;
  collision: boolean;
}

export interface RenumberResult {
  ok: boolean;
  previews: RenumberPreviewItem[];
  nextActivities: Activity[];
  collisions: string[];
}

/**
 * Generates zero-padded sequential Activity IDs for selected activities and checks
 * for collisions against unselected existing activityCodes (and batch duplicates).
 */
export function renumberActivityIds(
  activities: Activity[],
  selectedIdsInDisplayOrder: string[],
  options: RenumberOptions,
): RenumberResult {
  const actMap = new Map(activities.map((a) => [a.id, a]));
  const ordered = selectedIdsInDisplayOrder
    .map((id) => actMap.get(id))
    .filter((a): a is Activity => Boolean(a));
  const selectedSet = new Set(ordered.map((a) => a.id));

  const takenByUnselected = new Set(
    activities
      .filter((a) => !selectedSet.has(a.id))
      .map((a) => a.activityCode.trim().toLowerCase()),
  );

  const safeStart = Number.isFinite(options.start) ? Math.max(0, Math.round(options.start)) : 1000;
  const safeInc = Number.isFinite(options.increment) ? Math.max(1, Math.round(options.increment)) : 10;
  const safePad = Number.isFinite(options.padDigits)
    ? Math.max(1, Math.min(10, Math.round(options.padDigits)))
    : 4;

  const seenInBatch = new Set<string>();
  const collisions: string[] = [];
  const newCodeById = new Map<string, string>();
  const previews: RenumberPreviewItem[] = ordered.map((act, i) => {
    const num = String(safeStart + i * safeInc).padStart(safePad, '0');
    const newCode = `${options.prefix}${num}${options.suffix}`.trim();
    const lower = newCode.toLowerCase();
    const isCollision = !newCode || takenByUnselected.has(lower) || seenInBatch.has(lower);
    if (isCollision) collisions.push(newCode || '(empty)');
    seenInBatch.add(lower);
    newCodeById.set(act.id, newCode);
    return {
      activityId: act.id,
      oldCode: act.activityCode,
      newCode,
      name: act.name,
      nameAr: act.nameAr,
      collision: isCollision,
    };
  });

  if (collisions.length > 0) {
    return { ok: false, previews, nextActivities: activities, collisions };
  }

  const nextActivities = activities.map((a) => {
    const nc = newCodeById.get(a.id);
    return nc !== undefined ? { ...a, activityCode: nc } : a;
  });

  return { ok: true, previews, nextActivities, collisions: [] };
}

export type FillDownFieldKey =
  | 'durationDays'
  | 'remainingDurationDays'
  | 'calendarId'
  | 'constraintType'
  | 'constraintDate'
  | 'priority'
  | 'physicalPercentComplete'
  | 'status'
  | `code:${string}`;

export interface FillDownPreviewItem {
  activityId: string;
  activityCode: string;
  willChange: boolean;
  skippedReason?: string;
}

export interface FillDownResult {
  nextActivities: Activity[];
  changedCount: number;
  previews: FillDownPreviewItem[];
}

function getActivityStatus(a: Activity): 'not_started' | 'in_progress' | 'completed' {
  if (a.actualFinish || a.physicalPercentComplete >= 100) return 'completed';
  if (a.actualStart || a.physicalPercentComplete > 0) return 'in_progress';
  return 'not_started';
}

/**
 * Copies the value of `fieldKey` from the first selected activity down to remaining selected activities.
 * Protects milestone duration (always 0) and LOE duration.
 */
export function fillDownField(
  activities: Activity[],
  selectedIdsInDisplayOrder: string[],
  fieldKey: FillDownFieldKey,
  dataDate?: string,
): FillDownResult {
  if (selectedIdsInDisplayOrder.length < 2) {
    return { nextActivities: activities, changedCount: 0, previews: [] };
  }

  const actMap = new Map(activities.map((a) => [a.id, a]));
  const source = actMap.get(selectedIdsInDisplayOrder[0]!);
  if (!source) {
    return { nextActivities: activities, changedCount: 0, previews: [] };
  }

  const targetIds = new Set(selectedIdsInDisplayOrder.slice(1));
  const patchMap = new Map<string, Activity>();
  const previews: FillDownPreviewItem[] = [];

  for (const id of selectedIdsInDisplayOrder.slice(1)) {
    const target = actMap.get(id);
    if (!target) continue;

    if (fieldKey === 'durationDays') {
      if (target.nodeType === 'milestone') {
        previews.push({
          activityId: id,
          activityCode: target.activityCode,
          willChange: false,
          skippedReason: 'Milestone duration locked at 0',
        });
        continue;
      }
      if (target.nodeType === 'loe') {
        previews.push({
          activityId: id,
          activityCode: target.activityCode,
          willChange: false,
          skippedReason: 'LOE duration is link-driven',
        });
        continue;
      }
      if (target.durationDays === source.durationDays) {
        previews.push({ activityId: id, activityCode: target.activityCode, willChange: false });
        continue;
      }
      patchMap.set(id, { ...target, durationDays: source.durationDays });
      previews.push({ activityId: id, activityCode: target.activityCode, willChange: true });
      continue;
    }

    if (fieldKey === 'remainingDurationDays') {
      if (target.nodeType === 'milestone' || target.nodeType === 'loe') {
        previews.push({
          activityId: id,
          activityCode: target.activityCode,
          willChange: false,
          skippedReason: target.nodeType === 'milestone' ? 'Milestone locked at 0' : 'LOE link-driven',
        });
        continue;
      }
      const val = source.remainingDurationDays ?? source.durationDays;
      if (target.remainingDurationDays === val) {
        previews.push({ activityId: id, activityCode: target.activityCode, willChange: false });
        continue;
      }
      patchMap.set(id, { ...target, remainingDurationDays: val });
      previews.push({ activityId: id, activityCode: target.activityCode, willChange: true });
      continue;
    }

    if (fieldKey === 'calendarId') {
      if (target.calendarId === source.calendarId) {
        previews.push({ activityId: id, activityCode: target.activityCode, willChange: false });
        continue;
      }
      patchMap.set(id, { ...target, calendarId: source.calendarId });
      previews.push({ activityId: id, activityCode: target.activityCode, willChange: true });
      continue;
    }

    if (fieldKey === 'constraintType') {
      if (
        target.constraintType === source.constraintType &&
        target.constraintDate === source.constraintDate &&
        target.secondaryConstraintType === source.secondaryConstraintType &&
        target.secondaryConstraintDate === source.secondaryConstraintDate
      ) {
        previews.push({ activityId: id, activityCode: target.activityCode, willChange: false });
        continue;
      }
      patchMap.set(id, {
        ...target,
        constraintType: source.constraintType,
        constraintDate: constraintRequiresDate(source.constraintType)
          ? source.constraintDate
          : undefined,
        secondaryConstraintType: source.secondaryConstraintType,
        secondaryConstraintDate:
          source.secondaryConstraintType &&
          constraintRequiresDate(source.secondaryConstraintType)
            ? source.secondaryConstraintDate
            : undefined,
      });
      previews.push({ activityId: id, activityCode: target.activityCode, willChange: true });
      continue;
    }

    if (fieldKey === 'constraintDate') {
      if (target.constraintDate === source.constraintDate) {
        previews.push({ activityId: id, activityCode: target.activityCode, willChange: false });
        continue;
      }
      patchMap.set(id, { ...target, constraintDate: source.constraintDate });
      previews.push({ activityId: id, activityCode: target.activityCode, willChange: true });
      continue;
    }

    if (fieldKey === 'priority') {
      const val = source.priority ?? 0;
      if ((target.priority ?? 0) === val) {
        previews.push({ activityId: id, activityCode: target.activityCode, willChange: false });
        continue;
      }
      patchMap.set(id, { ...target, priority: val });
      previews.push({ activityId: id, activityCode: target.activityCode, willChange: true });
      continue;
    }

    if (fieldKey === 'physicalPercentComplete') {
      if (target.physicalPercentComplete === source.physicalPercentComplete) {
        previews.push({ activityId: id, activityCode: target.activityCode, willChange: false });
        continue;
      }
      patchMap.set(id, { ...target, physicalPercentComplete: source.physicalPercentComplete });
      previews.push({ activityId: id, activityCode: target.activityCode, willChange: true });
      continue;
    }

    if (fieldKey === 'status') {
      const st = getActivityStatus(source);
      const dd = dataDate ?? source.actualStart ?? '2026-01-01';
      if (st === 'not_started') {
        patchMap.set(id, {
          ...target,
          actualStart: undefined,
          actualFinish: undefined,
          physicalPercentComplete: 0,
          durationPercentComplete: 0,
          remainingDurationDays: target.nodeType === 'milestone' ? 0 : target.durationDays,
        });
      } else if (st === 'completed') {
        const as = source.actualStart ?? target.actualStart ?? dd;
        const af = source.actualFinish ?? as;
        patchMap.set(id, {
          ...target,
          actualStart: as,
          actualFinish: af,
          physicalPercentComplete: 100,
          durationPercentComplete: 100,
          remainingDurationDays: 0,
        });
      } else {
        patchMap.set(id, {
          ...target,
          actualStart: source.actualStart ?? target.actualStart ?? dd,
          actualFinish: undefined,
          physicalPercentComplete: Math.min(99, Math.max(1, source.physicalPercentComplete || 50)),
        });
      }
      previews.push({ activityId: id, activityCode: target.activityCode, willChange: true });
      continue;
    }

    if (fieldKey.startsWith('code:')) {
      const typeId = fieldKey.slice(5);
      const srcVal = source.codeValues?.[typeId];
      const tgtVal = target.codeValues?.[typeId];
      if (srcVal === tgtVal) {
        previews.push({ activityId: id, activityCode: target.activityCode, willChange: false });
        continue;
      }
      const nextCodes = { ...(target.codeValues ?? {}) };
      if (srcVal) nextCodes[typeId] = srcVal;
      else delete nextCodes[typeId];
      patchMap.set(id, {
        ...target,
        codeValues: Object.keys(nextCodes).length > 0 ? nextCodes : undefined,
      });
      previews.push({ activityId: id, activityCode: target.activityCode, willChange: true });
    }
  }

  const nextActivities = activities.map((a) =>
    targetIds.has(a.id) ? (patchMap.get(a.id) ?? a) : a,
  );

  return {
    nextActivities,
    changedCount: patchMap.size,
    previews,
  };
}
