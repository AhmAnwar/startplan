/**
 * Pure Primavera P6 Multiple Float Paths (MFP) Engine.
 *
 * Traces up to N float paths backwards from an ending milestone (default: latest project finish
 * activity/milestone) using either Total Float or Free Float basis.
 *
 * Zero React/Dexie/DOM imports.
 */

import type { Activity, Dependency } from '@/types/domain';
import type { ScheduleResult } from '@/types/schedule';

export type FloatPathBasis = 'total_float' | 'free_float';

export interface FloatPathOptions {
  basis: FloatPathBasis;
  /** Maximum number of paths to identify (1..10, default 5) */
  maxPaths?: number;
  /** Optional ending activity ID; defaults to latest project finish milestone/activity */
  endingActivityId?: string;
}

export interface FloatPathSummary {
  pathNumber: number;
  minFloat: number;
  activityCount: number;
  color: string;
  drivingActivityCodes: string[];
}

export interface MultipleFloatPathsResult {
  basis: FloatPathBasis;
  endingActivityId: string | null;
  /** Maps activityId -> 1-based float path number */
  activityFloatPaths: Record<string, number>;
  paths: FloatPathSummary[];
}

export const FLOAT_PATH_COLORS: readonly string[] = [
  '#dc2626', // Path 1 — Critical Red
  '#ea580c', // Path 2 — Orange
  '#d97706', // Path 3 — Amber
  '#0284c7', // Path 4 — Sky Blue
  '#7c3aed', // Path 5 — Violet
  '#0d9488', // Path 6 — Teal
  '#be185d', // Path 7 — Pink
  '#4f46e5', // Path 8 — Indigo
  '#65a30d', // Path 9 — Lime
  '#475569', // Path 10 — Slate
];

export function getFloatPathColor(pathNumber: number): string {
  return FLOAT_PATH_COLORS[(Math.max(1, pathNumber) - 1) % FLOAT_PATH_COLORS.length]!;
}

/**
 * Computes Primavera P6-style Multiple Float Paths (non-destructive).
 */
export function computeMultipleFloatPaths(
  activities: Activity[],
  dependencies: Dependency[],
  schedule: ScheduleResult,
  options: FloatPathOptions,
): MultipleFloatPathsResult {
  const maxPaths = Math.max(1, Math.min(10, Math.round(options.maxPaths ?? 5)));
  const basis = options.basis;

  const coreActs = activities.filter((a) => a.nodeType !== 'loe' && Boolean(schedule.activities[a.id]));
  if (coreActs.length === 0) {
    return { basis, endingActivityId: null, activityFloatPaths: {}, paths: [] };
  }

  const actMap = new Map(coreActs.map((a) => [a.id, a]));
  const getFloat = (actId: string): number => {
    const s = schedule.activities[actId];
    if (!s) return Number.POSITIVE_INFINITY;
    return basis === 'free_float' ? s.freeFloat : s.totalFloat;
  };

  // Pick ending activity (explicitly selected, else latest milestone, else latest EF task)
  let endingId: string | null =
    options.endingActivityId && actMap.has(options.endingActivityId)
      ? options.endingActivityId
      : null;

  if (!endingId) {
    const sortedEnds = [...coreActs].sort((a, b) => {
      const sa = schedule.activities[a.id]!;
      const sb = schedule.activities[b.id]!;
      if (sb.efEpoch !== sa.efEpoch) return sb.efEpoch - sa.efEpoch;
      if (a.nodeType === 'milestone' && b.nodeType !== 'milestone') return -1;
      if (b.nodeType === 'milestone' && a.nodeType !== 'milestone') return 1;
      return getFloat(a.id) - getFloat(b.id);
    });
    endingId = sortedEnds[0]?.id ?? null;
  }

  if (!endingId) {
    return { basis, endingActivityId: null, activityFloatPaths: {}, paths: [] };
  }

  // Build predecessor adjacency list (only among core activities)
  const predsBySucc = new Map<string, Dependency[]>();
  for (const d of dependencies) {
    if (!actMap.has(d.predecessorId) || !actMap.has(d.successorId)) continue;
    const list = predsBySucc.get(d.successorId) ?? [];
    list.push(d);
    predsBySucc.set(d.successorId, list);
  }

  // Determine reverse-reachable activities from endingId (so paths genuinely feed the ending node)
  const reachable = new Set<string>();
  const bfsQueue: string[] = [endingId];
  reachable.add(endingId);
  while (bfsQueue.length > 0) {
    const cur = bfsQueue.shift()!;
    for (const d of predsBySucc.get(cur) ?? []) {
      if (!reachable.has(d.predecessorId)) {
        reachable.add(d.predecessorId);
        bfsQueue.push(d.predecessorId);
      }
    }
  }

  const assigned = new Map<string, number>();
  const paths: FloatPathSummary[] = [];

  // Helper: trace backwards from a seed node picking lowest-float unvisited predecessor
  const tracePathFrom = (seedId: string, pathNum: number): string[] => {
    const chain: string[] = [];
    let cur: string | null = seedId;
    const localSeen = new Set<string>();

    while (cur && !localSeen.has(cur)) {
      localSeen.add(cur);
      if (!assigned.has(cur)) {
        assigned.set(cur, pathNum);
        chain.push(cur);
      }
      const preds: Array<{ id: string; slack: number; fl: number; ef: number }> = (
        predsBySucc.get(cur) ?? []
      )
        .map((d) => ({
          id: d.predecessorId,
          slack: schedule.dependencies[d.id]?.slackDays ?? Number.POSITIVE_INFINITY,
          fl: getFloat(d.predecessorId),
          ef: schedule.activities[d.predecessorId]?.efEpoch ?? 0,
        }))
        .filter((p) => reachable.has(p.id) && !assigned.has(p.id));

      if (preds.length === 0) break;

      if (basis === 'free_float') {
        preds.sort((a, b) => a.slack - b.slack || a.fl - b.fl || b.ef - a.ef);
      } else {
        preds.sort((a, b) => a.fl - b.fl || a.slack - b.slack || b.ef - a.ef);
      }
      cur = preds[0]!.id;
    }
    return chain;
  };

  for (let p = 1; p <= maxPaths; p++) {
    let seedId: string | null = null;
    if (p === 1) {
      seedId = endingId;
    } else {
      // Choose unvisited reachable node with lowest float (breaking ties by latest EF)
      const candidates = Array.from(reachable)
        .filter((id) => !assigned.has(id))
        .sort((a, b) => {
          const fa = getFloat(a);
          const fb = getFloat(b);
          if (fa !== fb) return fa - fb;
          return (schedule.activities[b]?.efEpoch ?? 0) - (schedule.activities[a]?.efEpoch ?? 0);
        });
      seedId = candidates[0] ?? null;
    }

    if (!seedId) break;
    const chainIds = tracePathFrom(seedId, p);
    if (chainIds.length === 0) break;

    const minFloat = Math.min(...chainIds.map((id) => getFloat(id)));
    const orderedCodes = chainIds
      .sort((a, b) => (schedule.activities[a]?.esEpoch ?? 0) - (schedule.activities[b]?.esEpoch ?? 0))
      .map((id) => actMap.get(id)?.activityCode ?? id);

    paths.push({
      pathNumber: p,
      minFloat,
      activityCount: chainIds.length,
      color: getFloatPathColor(p),
      drivingActivityCodes: orderedCodes,
    });
  }

  const activityFloatPaths: Record<string, number> = {};
  for (const [id, num] of assigned.entries()) {
    activityFloatPaths[id] = num;
  }

  return {
    basis,
    endingActivityId: endingId,
    activityFloatPaths,
    paths,
  };
}
