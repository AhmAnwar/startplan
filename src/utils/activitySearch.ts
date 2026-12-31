/**
 * Pure search, exclusion, ranking, and capping helper for SearchableActivityPicker.
 * Handles 1,000+ activity schedules instantaneously with zero DOM/React/Dexie imports.
 */

import type { Activity, WBSNode } from '@/types/domain';

export const ACTIVITY_PICKER_LIMIT = 80;

export interface ActivityPickerItem {
  activity: Activity;
  wbsName: string;
  wbsNameAr: string;
  wbsCode: string;
  rank: number;
}

export interface ActivitySearchResult {
  items: ActivityPickerItem[];
  totalCount: number;
  truncated: boolean;
}

export interface FilterAndRankActivitiesInput {
  activities: readonly Activity[];
  wbsNodes: readonly WBSNode[];
  query: string;
  excludeIds?: Iterable<string>;
  limit?: number;
}

function buildWbsLookup(wbsNodes: readonly WBSNode[]): Map<string, WBSNode> {
  const map = new Map<string, WBSNode>();
  for (const w of wbsNodes) map.set(w.id, w);
  return map;
}

/**
 * Filters out `excludeIds`, matches case-insensitively across Activity ID (code),
 * EN name, AR name, and WBS name, ranks exact/prefix ID matches first, and caps
 * returned items to `limit` (default 80).
 */
export function filterAndRankActivities(
  input: FilterAndRankActivitiesInput,
): ActivitySearchResult {
  const {
    activities,
    wbsNodes,
    query,
    excludeIds,
    limit = ACTIVITY_PICKER_LIMIT,
  } = input;

  const excluded = excludeIds ? new Set(excludeIds) : null;
  const wbsMap = buildWbsLookup(wbsNodes);
  const q = query.trim().toLowerCase();

  const matches: ActivityPickerItem[] = [];

  for (const activity of activities) {
    if (excluded && excluded.has(activity.id)) continue;

    const wbs = wbsMap.get(activity.wbsId);
    const wbsName = wbs?.name ?? '';
    const wbsNameAr = wbs?.nameAr ?? '';
    const wbsCode = wbs?.code ?? '';

    if (!q) {
      matches.push({ activity, wbsName, wbsNameAr, wbsCode, rank: 10 });
      continue;
    }

    const codeL = activity.activityCode.toLowerCase();
    let rank = -1;
    if (codeL === q) rank = 0;
    else if (codeL.startsWith(q)) rank = 1;
    else if (codeL.includes(q)) rank = 2;
    else {
      const nameL = activity.name.toLowerCase();
      const nameArL = activity.nameAr.toLowerCase();
      if (nameL.startsWith(q) || nameArL.startsWith(q)) rank = 3;
      else if (nameL.includes(q) || nameArL.includes(q)) rank = 4;
      else if (
        wbsName.toLowerCase().includes(q) ||
        wbsNameAr.toLowerCase().includes(q) ||
        wbsCode.toLowerCase().includes(q)
      ) {
        rank = 5;
      }
    }

    if (rank >= 0) {
      matches.push({ activity, wbsName, wbsNameAr, wbsCode, rank });
    }
  }

  matches.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const ac = a.activity.activityCode;
    const bc = b.activity.activityCode;
    return ac < bc ? -1 : ac > bc ? 1 : 0;
  });

  const totalCount = matches.length;
  const items = matches.slice(0, limit);
  return {
    items,
    totalCount,
    truncated: totalCount > limit,
  };
}

export const ACTIVITY_WBS_PICKER_LIMIT = 120;

export type WbsPickerRow =
  | {
      kind: 'wbs';
      id: string;
      code: string;
      name: string;
      nameAr: string;
      depth: number;
      activityCount: number;
      isCollapsed: boolean;
    }
  | {
      kind: 'activity';
      activity: ActivityPickerItem;
      depth: number;
    };

export interface BuildWbsPickerRowsInput {
  activities: readonly Activity[];
  wbsNodes: readonly WBSNode[];
  query: string;
  excludeIds?: Iterable<string>;
  collapsedIds?: ReadonlySet<string>;
  limit?: number;
}

export interface WbsPickerResult {
  rows: WbsPickerRow[];
  totalActivities: number;
  visibleActivities: number;
  truncated: boolean;
  allWbsIds: string[];
}

/**
 * Builds a flat, cycle-safe hierarchical WBS tree of matching activities for
 * SearchableActivityPicker (`WBS` view mode).
 *
 * - Guards against cyclic `parentId` links using visited/ancestor sets.
 * - Excludes empty WBS nodes with zero matching descendants.
 * - Auto-expands every matching WBS branch when `query.trim().length > 0`.
 * - Caps emitted activity rows to `limit` (default 120) while preserving exact counts.
 */
export function buildWbsPickerRows(
  input: BuildWbsPickerRowsInput,
): WbsPickerResult {
  const {
    activities,
    wbsNodes,
    query,
    excludeIds,
    collapsedIds = new Set<string>(),
    limit = ACTIVITY_WBS_PICKER_LIMIT,
  } = input;

  const isSearching = query.trim().length > 0;
  const matched = filterAndRankActivities({
    activities,
    wbsNodes,
    query,
    excludeIds,
    limit: Number.MAX_SAFE_INTEGER,
  });

  const totalActivities = matched.totalCount;
  if (totalActivities === 0) {
    return {
      rows: [],
      totalActivities: 0,
      visibleActivities: 0,
      truncated: false,
      allWbsIds: [],
    };
  }

  const wbsIds = new Set(wbsNodes.map((w) => w.id));
  const sortedWbs = [...wbsNodes].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code),
  );

  const childrenByParent = new Map<string | null, WBSNode[]>();
  for (const w of sortedWbs) {
    const pKey = w.parentId && wbsIds.has(w.parentId) ? w.parentId : null;
    const list = childrenByParent.get(pKey) ?? [];
    list.push(w);
    childrenByParent.set(pKey, list);
  }

  const actsByWbs = new Map<string, ActivityPickerItem[]>();
  const orphanActs: ActivityPickerItem[] = [];
  for (const item of matched.items) {
    if (wbsIds.has(item.activity.wbsId)) {
      const list = actsByWbs.get(item.activity.wbsId) ?? [];
      list.push(item);
      actsByWbs.set(item.activity.wbsId, list);
    } else {
      orphanActs.push(item);
    }
  }

  const sortItems = (list: ActivityPickerItem[]) => {
    list.sort((a, b) => {
      if (isSearching && a.rank !== b.rank) return a.rank - b.rank;
      if (!isSearching && a.activity.sortOrder !== b.activity.sortOrder) {
        return a.activity.sortOrder - b.activity.sortOrder;
      }
      const ac = a.activity.activityCode;
      const bc = b.activity.activityCode;
      return ac < bc ? -1 : ac > bc ? 1 : 0;
    });
  };
  for (const list of actsByWbs.values()) sortItems(list);
  sortItems(orphanActs);

  // Cycle-safe descendant matching activity counts
  const countCache = new Map<string, number>();
  const getCount = (nodeId: string, ancestors: Set<string>): number => {
    const cached = countCache.get(nodeId);
    if (cached !== undefined) return cached;
    if (ancestors.has(nodeId)) return 0;
    const nextAnc = new Set(ancestors);
    nextAnc.add(nodeId);
    let total = actsByWbs.get(nodeId)?.length ?? 0;
    for (const ch of childrenByParent.get(nodeId) ?? []) {
      total += getCount(ch.id, nextAnc);
    }
    countCache.set(nodeId, total);
    return total;
  };

  const rows: WbsPickerRow[] = [];
  const allWbsIds: string[] = [];
  const visited = new Set<string>();
  let visibleActivities = 0;

  const markSubtreeVisited = (nodeId: string) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    for (const ch of childrenByParent.get(nodeId) ?? []) {
      markSubtreeVisited(ch.id);
    }
  };

  const emit = (node: WBSNode, depth: number) => {
    if (visited.has(node.id)) return;
    if (visibleActivities >= limit) return;

    const activityCount = getCount(node.id, new Set());
    if (activityCount === 0) {
      markSubtreeVisited(node.id);
      return;
    }

    visited.add(node.id);
    allWbsIds.push(node.id);
    const isCollapsed = !isSearching && collapsedIds.has(node.id);

    rows.push({
      kind: 'wbs',
      id: node.id,
      code: node.code,
      name: node.name,
      nameAr: node.nameAr,
      depth,
      activityCount,
      isCollapsed,
    });

    if (isCollapsed) {
      // Hide descendants without letting the cycle/orphan fallback re-emit them
      for (const ch of childrenByParent.get(node.id) ?? []) {
        markSubtreeVisited(ch.id);
      }
      return;
    }

    for (const ch of childrenByParent.get(node.id) ?? []) {
      if (visibleActivities >= limit) break;
      emit(ch, depth + 1);
    }

    for (const item of actsByWbs.get(node.id) ?? []) {
      if (visibleActivities >= limit) break;
      rows.push({ kind: 'activity', activity: item, depth });
      visibleActivities += 1;
    }
  };

  // Pass 1: natural roots
  for (const root of childrenByParent.get(null) ?? []) {
    if (visibleActivities >= limit) break;
    emit(root, 0);
  }

  // Pass 2: cycle-safe fallback for disconnected cyclic WBS loops (e.g. W1 <-> W2)
  for (const w of sortedWbs) {
    if (visibleActivities >= limit) break;
    if (!visited.has(w.id)) emit(w, 0);
  }

  // Pass 3: activities whose wbsId is missing from wbsNodes
  for (const item of orphanActs) {
    if (visibleActivities >= limit) break;
    rows.push({ kind: 'activity', activity: item, depth: 0 });
    visibleActivities += 1;
  }

  return {
    rows,
    totalActivities,
    visibleActivities,
    truncated: totalActivities > limit,
    allWbsIds,
  };
}
