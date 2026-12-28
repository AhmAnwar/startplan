import type { Activity, WBSNode } from '@/types/domain';
import type { ScheduledActivity, WBSRollup } from '@/types/schedule';

export const ROW_HEIGHT = 36;
export const HEADER_HEIGHT = 56;

export interface WbsScheduleRow {
  kind: 'wbs';
  id: string;
  depth: number;
  wbs: WBSNode;
  rollup: WBSRollup | undefined;
}

export interface GroupScheduleRow {
  kind: 'group';
  id: string;
  depth: number;
  label: string;
  labelAr: string;
  color?: string;
  isCollapsed: boolean;
  activityCount: number;
  rollup: WBSRollup;
}

export interface ActivityScheduleRow {
  kind: 'activity';
  id: string;
  depth: number;
  activity: Activity;
  scheduled: ScheduledActivity | undefined;
}

export type ScheduleRow = WbsScheduleRow | GroupScheduleRow | ActivityScheduleRow;

/**
 * Produces the exact flattened display order shared by WbsGrid and GanttChart
 * so every row aligns pixel-for-pixel.
 */
export function buildScheduleRows(
  wbsNodes: WBSNode[],
  activities: Activity[],
  wbsRollups: Record<string, WBSRollup>,
  scheduledActivities: Record<string, ScheduledActivity>,
  allowedActivityIds?: Set<string>,
  hideEmptyWbs = true,
): ScheduleRow[] {
  const childWbs = new Map<string | null, WBSNode[]>();
  const childActs = new Map<string, Activity[]>();

  for (const w of wbsNodes) {
    const key = w.parentId;
    const list = childWbs.get(key);
    if (list) list.push(w);
    else childWbs.set(key, [w]);
  }
  for (const list of childWbs.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  for (const a of activities) {
    if (allowedActivityIds && !allowedActivityIds.has(a.id)) continue;
    const list = childActs.get(a.wbsId);
    if (list) list.push(a);
    else childActs.set(a.wbsId, [a]);
  }
  for (const list of childActs.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  const hasMatchingDescendant = (wbsId: string): boolean => {
    if ((childActs.get(wbsId)?.length ?? 0) > 0) return true;
    for (const sub of childWbs.get(wbsId) ?? []) {
      if (hasMatchingDescendant(sub.id)) return true;
    }
    return false;
  };

  const rows: ScheduleRow[] = [];

  const visitWbs = (node: WBSNode, depth: number) => {
    if (hideEmptyWbs && allowedActivityIds && !hasMatchingDescendant(node.id)) return;
    rows.push({
      kind: 'wbs',
      id: node.id,
      depth,
      wbs: node,
      rollup: wbsRollups[node.id],
    });
    if (node.isCollapsed) return;

    const subWbs = childWbs.get(node.id) ?? [];
    for (const sub of subWbs) {
      visitWbs(sub, depth + 1);
    }

    const acts = childActs.get(node.id) ?? [];
    for (const act of acts) {
      rows.push({
        kind: 'activity',
        id: act.id,
        depth: depth + 1,
        activity: act,
        scheduled: scheduledActivities[act.id],
      });
    }
  };

  for (const root of childWbs.get(null) ?? []) {
    visitWbs(root, 0);
  }

  return rows;
}
