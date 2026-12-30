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
