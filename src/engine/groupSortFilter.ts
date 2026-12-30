/**
 * Pure Multi-Level Group, Sort & Filter Engine (Primavera P6 parity).
 * Zero React/Dexie/DOM imports.
 */

import type {
  Activity,
  BaselineActivitySnapshot,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type {
  ActivityCodeType,
  ActivityCodeValue,
  FilterConfig,
  FilterRule,
  GroupField,
  GroupRule,
  QuickFilterPreset,
  SortRule,
} from '@/types/codes';
import type { ScheduledActivity, WBSRollup } from '@/types/schedule';
import type { GroupScheduleRow, ScheduleRow } from '@/components/schedule/scheduleRows';
import { buildScheduleRows } from '@/components/schedule/scheduleRows';
import { CalendarEngine } from './calendar';
import { formatISODate, parseISODate } from './dateUtils';

export interface GroupSortFilterContext {
  dataDate: string;
  defaultCalendarId: string;
  calendars: WorkCalendar[];
  wbsNodes: WBSNode[];
  scheduledActivities: Record<string, ScheduledActivity>;
  wbsRollups: Record<string, WBSRollup>;
  baselineActivities: BaselineActivitySnapshot[];
  activeBaselineId: string | null;
  codeTypes: ActivityCodeType[];
  codeValues: ActivityCodeValue[];
}

export function isDefaultWbsGrouping(groupBy: GroupRule[]): boolean {
  return groupBy.length === 0 || (groupBy.length === 1 && groupBy[0]!.field === 'wbs');
}

export function hasActiveFilter(filter: FilterConfig): boolean {
  return Boolean(
    (filter.quickPreset && filter.quickPreset !== 'all') ||
      filter.rules.length > 0,
  );
}

function getActivityStatus(act: Activity): 'completed' | 'in_progress' | 'not_started' {
  if (act.actualFinish || act.physicalPercentComplete >= 100) return 'completed';
  if (act.actualStart || act.physicalPercentComplete > 0) return 'in_progress';
  return 'not_started';
}

function buildBaselineMap(
  baselineActivities: BaselineActivitySnapshot[],
  activeBaselineId: string | null,
): Map<string, BaselineActivitySnapshot> {
  const map = new Map<string, BaselineActivitySnapshot>();
  if (!activeBaselineId) return map;
  for (const snap of baselineActivities) {
    if (snap.baselineId === activeBaselineId) map.set(snap.activityId, snap);
  }
  return map;
}

export function matchesQuickPreset(
  act: Activity,
  sched: ScheduledActivity | undefined,
  bl: BaselineActivitySnapshot | undefined,
  preset: QuickFilterPreset | undefined,
  ddEpoch: number,
): boolean {
  if (!preset || preset === 'all') return true;
  const status = getActivityStatus(act);

  switch (preset) {
    case 'critical':
      return Boolean(sched?.isCritical);
    case 'in_progress':
      return status === 'in_progress';
    case 'not_started':
      return status === 'not_started';
    case 'completed':
      return status === 'completed';
    case 'delayed_vs_baseline': {
      if (!bl) return false;
      const curFin = act.actualFinish ?? sched?.earlyFinish;
      if (!curFin) return false;
      return parseISODate(curFin) > parseISODate(bl.finishDate);
    }
    case 'negative_float':
      return (sched?.totalFloat ?? 0) < 0;
    case 'lookahead_2w': {
      if (status === 'completed' || !sched) return false;
      const endWindow = ddEpoch + 14;
      return sched.esEpoch <= endWindow && sched.efEpoch >= ddEpoch;
    }
    case 'lookahead_4w': {
      if (status === 'completed' || !sched) return false;
      const endWindow = ddEpoch + 28;
      return sched.esEpoch <= endWindow && sched.efEpoch >= ddEpoch;
    }
  }
}

function normalizeCanonicalFilterToken(field: string, raw: string): string {
  const s = raw.trim().toLowerCase();
  if (field === 'status') {
    if (s === 'not started' || s === 'not_started' || s === 'لم يبدأ') return 'not_started';
    if (s === 'in progress' || s === 'in_progress' || s === 'قيد التنفيذ') return 'in_progress';
    if (s === 'completed' || s === 'complete' || s === 'مكتمل') return 'completed';
  }
  if (field === 'type' || field === 'nodeType') {
    if (s === 'task' || s === 'نشاط') return 'task';
    if (s === 'milestone' || s === 'معلم' || s === 'معلم رئيسي') return 'milestone';
    if (s === 'loe' || s === 'level of effort' || s === 'نشاط جهدي loe') return 'loe';
  }
  if (field === 'critical' || field === 'isCritical') {
    if (s === 'true' || s === 'yes' || s === 'critical' || s === 'نعم' || s === 'حرج') return 'true';
    if (s === 'false' || s === 'no' || s === 'non-critical' || s === 'لا' || s === 'غير حرج') return 'false';
  }
  return s;
}

function getFieldValue(
  field: string,
  act: Activity,
  sched: ScheduledActivity | undefined,
  bl: BaselineActivitySnapshot | undefined,
  codeValById: Map<string, ActivityCodeValue>,
): string | number | undefined {
  if (field.startsWith('code:')) {
    const typeId = field.slice(5);
    const valId = act.codeValues?.[typeId];
    return valId ? (codeValById.get(valId)?.id ?? valId) : '';
  }
  switch (field) {
    case 'activityCode':
      return act.activityCode;
    case 'name':
      return act.name;
    case 'type':
    case 'nodeType':
      return act.nodeType;
    case 'wbs':
    case 'wbsId':
      return act.wbsId;
    case 'calendar':
    case 'calendarId':
      return act.calendarId ?? '';
    case 'constraintType':
      return act.constraintType;
    case 'status':
      return getActivityStatus(act);
    case 'critical':
    case 'isCritical':
      return sched?.isCritical ? 'true' : 'false';
    case 'duration':
      return act.durationDays;
    case 'totalFloat':
      return sched?.totalFloat ?? 0;
    case 'freeFloat':
      return sched?.freeFloat ?? 0;
    case 'physicalPercent':
      return act.physicalPercentComplete;
    case 'start':
      return act.actualStart ?? sched?.earlyStart ?? '';
    case 'finish':
      return act.actualFinish ?? sched?.earlyFinish ?? '';
    case 'actualStart':
      return act.actualStart ?? '';
    case 'actualFinish':
      return act.actualFinish ?? '';
    case 'baselineStart':
      return bl?.startDate ?? '';
    case 'baselineFinish':
      return bl?.finishDate ?? '';
    case 'budgetedCost':
      return sched?.plannedCostBase ?? 0;
    case 'actualCost':
      return sched?.actualCostBase ?? 0;
    case 'priority':
      return act.priority ?? 0;
    default:
      return '';
  }
}

export function evaluateFilterRule(
  rule: FilterRule,
  act: Activity,
  sched: ScheduledActivity | undefined,
  bl: BaselineActivitySnapshot | undefined,
  ddEpoch: number,
  codeValById: Map<string, ActivityCodeValue>,
): boolean {
  const raw = getFieldValue(rule.field, act, sched, bl, codeValById);
  const strVal = normalizeCanonicalFilterToken(rule.field, String(raw ?? ''));
  const isEmpty = strVal === '';

  if (rule.operator === 'empty') return isEmpty;
  if (rule.operator === 'not_empty') return !isEmpty;

  const matchesSingleToken = (targetRaw: string): boolean => {
    const ruleStr = normalizeCanonicalFilterToken(rule.field, targetRaw);
    if (rule.field.startsWith('code:')) {
      const typeId = rule.field.slice(5);
      const valId = act.codeValues?.[typeId];
      const cv = valId ? codeValById.get(valId) : undefined;
      if (ruleStr === '') return !valId;
      return (
        strVal === ruleStr ||
        cv?.code.toLowerCase() === ruleStr ||
        cv?.name.toLowerCase() === ruleStr
      );
    }
    return strVal === ruleStr;
  };

  if (rule.operator === 'in') {
    const list = Array.isArray(rule.value)
      ? rule.value.map((v) => String(v))
      : String(rule.value).split(',').map((v) => v.trim());
    return list.some((t) => matchesSingleToken(t));
  }

  if (rule.operator === 'within_days') {
    const days = Number(rule.value);
    if (!Number.isFinite(days) || !sched) return false;
    const endWindow = ddEpoch + Math.max(0, days);
    return sched.esEpoch <= endWindow && sched.efEpoch >= ddEpoch;
  }

  const ruleStr = String(rule.value ?? '').trim().toLowerCase();
  if (rule.operator === 'contains') {
    if (rule.field === 'name') {
      return act.name.toLowerCase().includes(ruleStr) || act.nameAr.toLowerCase().includes(ruleStr);
    }
    return strVal.includes(ruleStr);
  }

  if (rule.operator === 'eq') {
    return matchesSingleToken(String(rule.value ?? ''));
  }

  if (rule.operator === 'neq') {
    return !matchesSingleToken(String(rule.value ?? ''));
  }

  const numRaw = typeof raw === 'number' ? raw : Number(raw);
  const numTarget = Number(rule.value);
  if (!Number.isFinite(numRaw) || !Number.isFinite(numTarget)) return false;

  if (rule.operator === 'gt') return numRaw > numTarget;
  if (rule.operator === 'gte') return numRaw >= numTarget;
  if (rule.operator === 'lt') return numRaw < numTarget;
  if (rule.operator === 'lte') return numRaw <= numTarget;
  return true;
}

export function filterActivities(
  activities: Activity[],
  filter: FilterConfig,
  ctx: GroupSortFilterContext,
): Activity[] {
  if (!hasActiveFilter(filter)) return activities;
  const ddEpoch = parseISODate(ctx.dataDate);
  const blMap = buildBaselineMap(ctx.baselineActivities, ctx.activeBaselineId);
  const codeValById = new Map(ctx.codeValues.map((v) => [v.id, v]));

  return activities.filter((act) => {
    const sched = ctx.scheduledActivities[act.id];
    const bl = blMap.get(act.id);

    if (!matchesQuickPreset(act, sched, bl, filter.quickPreset, ddEpoch)) return false;
    if (filter.rules.length === 0) return true;

    if (filter.logic === 'OR') {
      return filter.rules.some((r) => evaluateFilterRule(r, act, sched, bl, ddEpoch, codeValById));
    }
    return filter.rules.every((r) => evaluateFilterRule(r, act, sched, bl, ddEpoch, codeValById));
  });
}

export function sortActivities(
  activities: Activity[],
  sortBy: SortRule[],
  ctx: GroupSortFilterContext,
): Activity[] {
  if (sortBy.length === 0) {
    return [...activities].sort((a, b) => a.sortOrder - b.sortOrder);
  }
  const blMap = buildBaselineMap(ctx.baselineActivities, ctx.activeBaselineId);
  const codeValById = new Map(ctx.codeValues.map((v) => [v.id, v]));

  return [...activities].sort((a, b) => {
    for (const rule of sortBy) {
      const dir = rule.direction === 'desc' ? -1 : 1;
      const va = getFieldValue(rule.field, a, ctx.scheduledActivities[a.id], blMap.get(a.id), codeValById);
      const vb = getFieldValue(rule.field, b, ctx.scheduledActivities[b.id], blMap.get(b.id), codeValById);

      let cmp = 0;
      if (rule.field.startsWith('code:')) {
        const oa = va ? (codeValById.get(String(va))?.order ?? 9999) : 99999;
        const ob = vb ? (codeValById.get(String(vb))?.order ?? 9999) : 99999;
        cmp = oa - ob;
      } else if (typeof va === 'number' && typeof vb === 'number') {
        cmp = va - vb;
      } else {
        cmp = String(va ?? '').localeCompare(String(vb ?? ''));
      }
      if (cmp !== 0) return cmp * dir;
    }
    return a.sortOrder - b.sortOrder;
  });
}

interface GroupBucketMeta {
  key: string;
  label: string;
  labelAr: string;
  color?: string;
  order: number;
}

function resolveGroupMeta(
  field: GroupField,
  act: Activity,
  ctx: GroupSortFilterContext,
  calById: Map<string, WorkCalendar>,
  wbsById: Map<string, WBSNode>,
  codeValById: Map<string, ActivityCodeValue>,
): GroupBucketMeta {
  if (field === 'wbs') {
    const w = wbsById.get(act.wbsId);
    if (!w) return { key: '__unassigned', label: 'Unassigned', labelAr: 'غير مصنّف', order: 99999 };
    return { key: w.id, label: `${w.code} — ${w.name}`, labelAr: `${w.code} — ${w.nameAr}`, order: w.sortOrder };
  }
  if (field === 'calendar') {
    const cid = act.calendarId ?? ctx.defaultCalendarId;
    const cal = calById.get(cid);
    if (!cal) return { key: '__unassigned', label: 'Unassigned', labelAr: 'غير مصنّف', order: 99999 };
    return { key: cal.id, label: cal.name, labelAr: cal.nameAr, order: cal.isDefault ? 0 : 1 };
  }
  if (field === 'critical') {
    const crit = Boolean(ctx.scheduledActivities[act.id]?.isCritical);
    return crit
      ? { key: 'critical', label: 'Critical', labelAr: 'حرج', color: '#dc2626', order: 0 }
      : { key: 'non_critical', label: 'Non-Critical', labelAr: 'غير حرج', color: '#2563eb', order: 1 };
  }
  if (field === 'status') {
    const st = getActivityStatus(act);
    if (st === 'completed') return { key: st, label: 'Completed', labelAr: 'مكتمل', color: '#059669', order: 2 };
    if (st === 'in_progress') return { key: st, label: 'In Progress', labelAr: 'قيد التنفيذ', color: '#d97706', order: 1 };
    return { key: st, label: 'Not Started', labelAr: 'لم يبدأ', color: '#64748b', order: 0 };
  }
  if (field.startsWith('code:')) {
    const typeId = field.slice(5);
    const valId = act.codeValues?.[typeId];
    const cv = valId ? codeValById.get(valId) : undefined;
    if (!cv) {
      return { key: '__unassigned', label: 'Unassigned', labelAr: 'غير مصنّف', color: '#94a3b8', order: 99999 };
    }
    return {
      key: cv.id,
      label: `${cv.code} — ${cv.name}`,
      labelAr: `${cv.code} — ${cv.nameAr}`,
      color: cv.color,
      order: cv.order,
    };
  }
  return { key: '__unassigned', label: 'Unassigned', labelAr: 'غير مصنّف', order: 99999 };
}

function computeGroupRollup(
  groupId: string,
  acts: Activity[],
  ctx: GroupSortFilterContext,
  defaultEngine: CalendarEngine | undefined,
): WBSRollup {
  const blMap = buildBaselineMap(ctx.baselineActivities, ctx.activeBaselineId);
  let esEpoch = Infinity;
  let efEpoch = -Infinity;
  let lsEpoch = Infinity;
  let lfEpoch = -Infinity;
  let plannedSum = 0;
  let actualSum = 0;
  let remainingSum = 0;
  let weightedPhys = 0;
  let weightedDur = 0;
  let minTf = Infinity;
  let minFf = Infinity;
  let anyIncompleteCritical = false;
  let minActualStart: string | null = null;
  let maxActualFinish: string | null = null;
  let allCompleted = acts.length > 0;
  let anyStarted = false;
  let minBlStart: string | null = null;
  let maxBlFinish: string | null = null;
  let blCostSum = 0;

  for (const a of acts) {
    const s = ctx.scheduledActivities[a.id];
    if (s) {
      if (s.esEpoch < esEpoch) esEpoch = s.esEpoch;
      if (s.efEpoch > efEpoch) efEpoch = s.efEpoch;
      if (s.lsEpoch < lsEpoch) lsEpoch = s.lsEpoch;
      if (s.lfEpoch > lfEpoch) lfEpoch = s.lfEpoch;
      plannedSum += s.plannedCostBase;
      actualSum += s.actualCostBase;
      remainingSum += s.remainingCostBase;
      const w = s.plannedCostBase > 0 ? s.plannedCostBase : Math.max(1, a.durationDays);
      weightedPhys += a.physicalPercentComplete * w;
      weightedDur += a.durationPercentComplete * w;
      if (!a.actualFinish && a.nodeType !== 'loe') {
        if (s.totalFloat < minTf) minTf = s.totalFloat;
        if (s.freeFloat < minFf) minFf = s.freeFloat;
        if (s.isCritical) anyIncompleteCritical = true;
      }
    }

    if (a.actualStart) {
      anyStarted = true;
      if (!minActualStart || a.actualStart < minActualStart) minActualStart = a.actualStart;
    } else if (a.physicalPercentComplete > 0 || a.durationPercentComplete > 0) {
      anyStarted = true;
    }
    if (a.actualFinish) {
      anyStarted = true;
      if (!maxActualFinish || a.actualFinish > maxActualFinish) maxActualFinish = a.actualFinish;
    } else {
      allCompleted = false;
    }

    const bl = blMap.get(a.id);
    if (bl) {
      if (!minBlStart || bl.startDate < minBlStart) minBlStart = bl.startDate;
      if (!maxBlFinish || bl.finishDate > maxBlFinish) maxBlFinish = bl.finishDate;
      blCostSum += bl.plannedCostBase;
    }
  }

  const totalWeight = acts.reduce((acc, a) => {
    const s = ctx.scheduledActivities[a.id];
    return acc + (s && s.plannedCostBase > 0 ? s.plannedCostBase : Math.max(1, a.durationDays));
  }, 0);

  const hasDates = Number.isFinite(esEpoch) && Number.isFinite(efEpoch);
  const durationDays =
    hasDates && defaultEngine ? Math.max(0, defaultEngine.workingDaysDelta(esEpoch, efEpoch)) : 0;
  const rolledActualFinish = allCompleted ? maxActualFinish : null;
  const rolledStatus: 'not_started' | 'in_progress' | 'completed' = allCompleted
    ? 'completed'
    : anyStarted
      ? 'in_progress'
      : 'not_started';

  const ddEpoch = parseISODate(ctx.dataDate);
  const actualDurationDays =
    minActualStart && defaultEngine
      ? Math.max(0, defaultEngine.durationFromISODates(minActualStart, rolledActualFinish ?? ctx.dataDate))
      : 0;
  const remainingDurationDays = allCompleted
    ? 0
    : hasDates && defaultEngine
      ? Math.max(
          0,
          defaultEngine.workingDaysDelta(
            Math.max(esEpoch, defaultEngine.snapForward(ddEpoch + 1)),
            efEpoch,
          ),
        )
      : 0;

  return {
    wbsId: groupId,
    esEpoch: hasDates ? esEpoch : 0,
    efEpoch: hasDates ? efEpoch : 0,
    lsEpoch: Number.isFinite(lsEpoch) ? lsEpoch : 0,
    lfEpoch: Number.isFinite(lfEpoch) ? lfEpoch : 0,
    earlyStart: hasDates ? formatISODate(esEpoch) : '',
    earlyFinish: hasDates ? formatISODate(defaultEngine ? defaultEngine.snapBackward(Math.max(esEpoch, efEpoch - 1)) : Math.max(esEpoch, efEpoch - 1)) : '',
    lateStart: Number.isFinite(lsEpoch) ? formatISODate(lsEpoch) : '',
    lateFinish: Number.isFinite(lfEpoch) ? formatISODate(Math.max(lsEpoch, lfEpoch - 1)) : '',
    durationDays,
    durationPercentComplete: totalWeight > 0 ? weightedDur / totalWeight : 0,
    physicalPercentComplete: totalWeight > 0 ? weightedPhys / totalWeight : 0,
    plannedCostBase: plannedSum,
    actualCostBase: actualSum,
    remainingCostBase: remainingSum,
    totalFloat: Number.isFinite(minTf) ? minTf : 0,
    freeFloat: Number.isFinite(minFf) ? minFf : 0,
    isCritical: anyIncompleteCritical,
    activityCount: acts.length,
    actualStart: minActualStart,
    actualFinish: rolledActualFinish,
    status: rolledStatus,
    actualDurationDays,
    remainingDurationDays,
    baselineStart: minBlStart,
    baselineFinish: maxBlFinish,
    baselineCostBase: blCostSum,
  };
}

/**
 * Generates the exact flattened display row list shared by WbsGrid, GanttChart,
 * and ganttPdfExporter for ANY filter/group/sort combination.
 */
export function buildGroupedScheduleRows(params: {
  activities: Activity[];
  groupBy: GroupRule[];
  sortBy: SortRule[];
  filterConfig: FilterConfig;
  collapsedGroupIds: Set<string>;
  hideEmptyWbsWhenFiltered?: boolean;
  ctx: GroupSortFilterContext;
}): ScheduleRow[] {
  const {
    activities,
    groupBy,
    sortBy,
    filterConfig,
    collapsedGroupIds,
    hideEmptyWbsWhenFiltered = true,
    ctx,
  } = params;
  const filtered = filterActivities(activities, filterConfig, ctx);
  const activeFilter = hasActiveFilter(filterConfig);

  // Default WBS mode preserves exact hierarchy (with optional filtering & empty-WBS pruning)
  if (isDefaultWbsGrouping(groupBy)) {
    const allowedIds = activeFilter ? new Set(filtered.map((a) => a.id)) : undefined;
    const sorted = sortBy.length > 0 ? sortActivities(filtered, sortBy, ctx) : activities;
    return buildScheduleRows(
      ctx.wbsNodes,
      sorted,
      ctx.wbsRollups,
      ctx.scheduledActivities,
      allowedIds,
      hideEmptyWbsWhenFiltered,
    );
  }

  // Custom multi-level grouping (up to 3 levels)
  const activeLevels = groupBy.slice(0, 3);
  const calById = new Map(ctx.calendars.map((c) => [c.id, c]));
  const wbsById = new Map(ctx.wbsNodes.map((w) => [w.id, w]));
  const codeValById = new Map(ctx.codeValues.map((v) => [v.id, v]));
  const defCal = calById.get(ctx.defaultCalendarId) ?? ctx.calendars[0];
  const defEngine = defCal ? new CalendarEngine(defCal) : undefined;

  const rows: ScheduleRow[] = [];

  const visit = (bucketActs: Activity[], levelIdx: number, pathPrefix: string) => {
    if (levelIdx >= activeLevels.length) {
      const sorted = sortActivities(bucketActs, sortBy, ctx);
      for (const act of sorted) {
        rows.push({
          kind: 'activity',
          id: act.id,
          depth: levelIdx,
          activity: act,
          scheduled: ctx.scheduledActivities[act.id],
        });
      }
      return;
    }

    const rule = activeLevels[levelIdx]!;
    const groups = new Map<string, { meta: GroupBucketMeta; items: Activity[] }>();
    for (const act of bucketActs) {
      const meta = resolveGroupMeta(rule.field, act, ctx, calById, wbsById, codeValById);
      const existing = groups.get(meta.key);
      if (existing) existing.items.push(act);
      else groups.set(meta.key, { meta, items: [act] });
    }

    const sortedGroups = [...groups.values()].sort((a, b) => {
      // Keep Unassigned always last unless reversed explicitly
      const dir = rule.direction === 'desc' ? -1 : 1;
      if (a.meta.order !== b.meta.order) return (a.meta.order - b.meta.order) * dir;
      return a.meta.label.localeCompare(b.meta.label) * dir;
    });

    for (const g of sortedGroups) {
      const groupId = `${pathPrefix}${rule.field}=${g.meta.key}|`;
      const isCollapsed = collapsedGroupIds.has(groupId);
      const rollup = computeGroupRollup(groupId, g.items, ctx, defEngine);
      const headerRow: GroupScheduleRow = {
        kind: 'group',
        id: groupId,
        depth: levelIdx,
        label: g.meta.label,
        labelAr: g.meta.labelAr,
        color: g.meta.color,
        isCollapsed,
        activityCount: g.items.length,
        rollup,
      };
      rows.push(headerRow);
      if (!isCollapsed) {
        visit(g.items, levelIdx + 1, groupId);
      }
    }
  };

  visit(filtered, 0, 'grp:');
  return rows;
}

/**
 * Computes 1-based depth (root = 1, child = 2, ...) for every WBSNode.
 */
export function computeWbsDepthMap(wbsNodes: WBSNode[]): {
  depths: Map<string, number>;
  maxDepth: number;
} {
  const byId = new Map(wbsNodes.map((w) => [w.id, w]));
  const depths = new Map<string, number>();

  const getDepth = (id: string, visiting = new Set<string>()): number => {
    const cached = depths.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 1;
    visiting.add(id);
    const node = byId.get(id);
    if (!node || !node.parentId || !byId.has(node.parentId)) {
      depths.set(id, 1);
      return 1;
    }
    const d = getDepth(node.parentId, visiting) + 1;
    depths.set(id, d);
    return d;
  };

  let maxDepth = 1;
  for (const w of wbsNodes) {
    const d = getDepth(w.id);
    if (d > maxDepth) maxDepth = d;
  }
  return { depths, maxDepth };
}

/**
 * Returns the maximum selectable hierarchy level for the active grouping mode.
 */
export function computeMaxHierarchyLevel(groupBy: GroupRule[], wbsNodes: WBSNode[]): number {
  if (isDefaultWbsGrouping(groupBy)) {
    return wbsNodes.length > 0 ? computeWbsDepthMap(wbsNodes).maxDepth : 1;
  }
  return Math.max(1, Math.min(3, groupBy.length));
}

/**
 * Returns WBS node IDs that should be collapsed so levels 1..targetLevel remain visible.
 * Nodes with 1-based depth < targetLevel stay expanded; depth >= targetLevel are collapsed.
 */
export function computeCollapsedWbsIdsForLevel(
  wbsNodes: WBSNode[],
  targetLevel: number,
): Set<string> {
  const { depths } = computeWbsDepthMap(wbsNodes);
  const collapsed = new Set<string>();
  for (const w of wbsNodes) {
    const d = depths.get(w.id) ?? 1;
    if (d >= targetLevel) collapsed.add(w.id);
  }
  return collapsed;
}

/**
 * Returns all custom group IDs that should be collapsed so levels 1..targetLevel remain visible.
 * Walks every active group level regardless of current collapse state.
 */
export function computeCollapsedGroupIdsForLevel(params: {
  activities: Activity[];
  groupBy: GroupRule[];
  sortBy: SortRule[];
  filterConfig: FilterConfig;
  ctx: GroupSortFilterContext;
  targetLevel: number;
}): string[] {
  const { targetLevel } = params;
  if (isDefaultWbsGrouping(params.groupBy)) return [];
  const allExpanded = buildGroupedScheduleRows({
    ...params,
    collapsedGroupIds: new Set<string>(),
  });
  const collapsed: string[] = [];
  for (const row of allExpanded) {
    if (row.kind === 'group') {
      const level1Based = row.depth + 1;
      if (level1Based >= targetLevel) {
        collapsed.push(row.id);
      }
    }
  }
  return collapsed;
}
