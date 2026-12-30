/**
 * Primavera P6-style Customizable WBS Column Registry & Pure Value Formatters.
 * Zero React/Dexie/DOM imports — shared identically by WbsGrid, ColumnChooserModal,
 * and ganttPdfExporter so screen and PDF stay 100% synchronized.
 */

import type {
  Activity,
  BaselineActivitySnapshot,
  Dependency,
  Locale,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ActivityCodeType, ActivityCodeValue } from '@/types/codes';
import type { ScheduledActivity, WBSRollup } from '@/types/schedule';
import { CalendarEngine } from './calendar';
import { formatDateWithTime, type TimeDisplayMode } from './dateFormat';
import { parseISODate } from './dateUtils';
import {
  getConstraintShortLabel,
  isHardConstraint,
  normalizeConstraintType,
} from '@/utils/constraints';
import {
  getActivityDurationType,
  getActivityP6Type,
  getActivityTypeShortLabel,
  getDurationTypeShortLabel,
  isSummaryOrEffortActivity,
} from '@/utils/activityTypes';

export type WbsColumnId =
  // Identity & WBS
  | 'activityCode'
  | 'name'
  | 'wbsCode'
  | 'activityType'
  | 'durationType'
  | 'calendar'
  // Durations
  | 'duration'
  | 'actualDuration'
  | 'remainingDuration'
  | 'durationVariance'
  // Dates (Current)
  | 'start'
  | 'finish'
  | 'earlyStart'
  | 'earlyFinish'
  | 'lateStart'
  | 'lateFinish'
  | 'actualStart'
  | 'actualFinish'
  // Baseline & Variance
  | 'baselineStart'
  | 'baselineFinish'
  | 'startVariance'
  | 'finishVariance'
  // Float & Status
  | 'totalFloat'
  | 'freeFloat'
  | 'floatPath'
  | 'status'
  | 'critical'
  | 'physicalPercent'
  | 'durationPercent'
  | 'priority'
  | 'constraint'
  | 'secondaryConstraint'
  // Logic
  | 'predecessors'
  | 'successors'
  // Costs (Base Currency)
  | 'budgetedCost'
  | 'actualCost'
  | 'remainingCost'
  | 'costVariance'
  // Dynamic P6 Activity Code columns
  | `code:${string}`;

export type WbsColumnGroup =
  | 'identity'
  | 'durations'
  | 'dates'
  | 'baseline'
  | 'status'
  | 'logic'
  | 'costs'
  | 'codes';

export type WbsColumnPresetId =
  | 'default'
  | 'baseline_variance'
  | 'cost_progress'
  | 'logic_audit';

export type CellTone = 'neutral' | 'positive' | 'negative' | 'critical' | 'muted';

export interface WbsColumnDef {
  id: WbsColumnId;
  group: WbsColumnGroup;
  labelEn: string;
  labelAr: string;
  shortLabelEn: string;
  shortLabelAr: string;
  defaultWidth: number;
  minWidth: number;
  align: 'left' | 'center' | 'right';
  locked?: boolean;
  mono?: boolean;
  editable?: 'name' | 'duration' | 'percent' | 'priority';
  /** Variance columns: red when positive slip (or negative cost), green when ahead */
  isVariance?: boolean;
}

export interface WbsColumnState {
  id: WbsColumnId;
  visible: boolean;
  width: number;
}

export interface WbsColumnPreset {
  id: WbsColumnPresetId;
  labelEn: string;
  labelAr: string;
  columns: WbsColumnId[];
}

export const WBS_COLUMN_GROUP_LABELS: Record<WbsColumnGroup, { en: string; ar: string }> = {
  identity: { en: 'Identity & WBS', ar: 'الهوية و هيكل العمل' },
  durations: { en: 'Durations', ar: 'المدد الزمنية' },
  dates: { en: 'Dates (Current)', ar: 'التواريخ الحالية' },
  baseline: { en: 'Baseline & Variance', ar: 'خط الأساس والانحرافات' },
  status: { en: 'Float & Status', ar: 'السماح والحالة' },
  logic: { en: 'Logic Links', ar: 'العلاقات المنطقية' },
  costs: { en: 'Costs (Base)', ar: 'التكاليف (العملة الأساسية)' },
  codes: { en: 'Activity Codes', ar: 'أكواد الأنشطة' },
};

export const WBS_COLUMN_DEFS: readonly WbsColumnDef[] = [
  // Identity & WBS (4)
  { id: 'activityCode', group: 'identity', labelEn: 'Activity ID', labelAr: 'رمز النشاط', shortLabelEn: 'ID', shortLabelAr: 'الرمز', defaultWidth: 128, minWidth: 68, align: 'left', mono: true },
  { id: 'name', group: 'identity', labelEn: 'WBS / Activity Name', labelAr: 'هيكل تجزئة العمل / النشاط', shortLabelEn: 'WBS / Activity Name', shortLabelAr: 'النشاط / المرحلة', defaultWidth: 230, minWidth: 140, align: 'left', locked: true, editable: 'name' },
  { id: 'wbsCode', group: 'identity', labelEn: 'WBS Code', labelAr: 'رمز WBS', shortLabelEn: 'WBS', shortLabelAr: 'WBS', defaultWidth: 72, minWidth: 52, align: 'center', mono: true },
  { id: 'activityType', group: 'identity', labelEn: 'Activity Type', labelAr: 'نوع النشاط', shortLabelEn: 'Type', shortLabelAr: 'النوع', defaultWidth: 94, minWidth: 64, align: 'center' },
  { id: 'durationType', group: 'identity', labelEn: 'Duration Type', labelAr: 'نوع المدة', shortLabelEn: 'Dur Type', shortLabelAr: 'نوع المدة', defaultWidth: 112, minWidth: 72, align: 'center' },
  { id: 'calendar', group: 'identity', labelEn: 'Calendar', labelAr: 'التقويم', shortLabelEn: 'Cal', shortLabelAr: 'التقويم', defaultWidth: 112, minWidth: 72, align: 'left' },

  // Durations (4)
  { id: 'duration', group: 'durations', labelEn: 'Original Duration', labelAr: 'المدة الأصلية', shortLabelEn: 'Dur', shortLabelAr: 'المدة', defaultWidth: 62, minWidth: 46, align: 'center', mono: true, editable: 'duration' },
  { id: 'actualDuration', group: 'durations', labelEn: 'Actual Duration', labelAr: 'المدة الفعلية', shortLabelEn: 'AD', shortLabelAr: 'فعلي', defaultWidth: 62, minWidth: 46, align: 'center', mono: true },
  { id: 'remainingDuration', group: 'durations', labelEn: 'Remaining Duration', labelAr: 'المدة المتبقية', shortLabelEn: 'RD', shortLabelAr: 'متبقي', defaultWidth: 62, minWidth: 46, align: 'center', mono: true },
  { id: 'durationVariance', group: 'durations', labelEn: 'Duration Variance', labelAr: 'انحراف المدة', shortLabelEn: 'Dur Var', shortLabelAr: 'ف.مدة', defaultWidth: 68, minWidth: 52, align: 'center', mono: true, isVariance: true },

  // Dates - Current (6)
  { id: 'start', group: 'dates', labelEn: 'Start (ES/AS)', labelAr: 'البداية', shortLabelEn: 'Start', shortLabelAr: 'البداية', defaultWidth: 84, minWidth: 74, align: 'center', mono: true },
  { id: 'finish', group: 'dates', labelEn: 'Finish (EF/AF)', labelAr: 'النهاية', shortLabelEn: 'Finish', shortLabelAr: 'النهاية', defaultWidth: 84, minWidth: 74, align: 'center', mono: true },
  { id: 'earlyStart', group: 'dates', labelEn: 'Early Start', labelAr: 'البداية المبكرة', shortLabelEn: 'ES', shortLabelAr: 'ب.مبكرة', defaultWidth: 84, minWidth: 74, align: 'center', mono: true },
  { id: 'earlyFinish', group: 'dates', labelEn: 'Early Finish', labelAr: 'النهاية المبكرة', shortLabelEn: 'EF', shortLabelAr: 'ن.مبكرة', defaultWidth: 84, minWidth: 74, align: 'center', mono: true },
  { id: 'lateStart', group: 'dates', labelEn: 'Late Start', labelAr: 'البداية المتأخرة', shortLabelEn: 'LS', shortLabelAr: 'ب.متأخرة', defaultWidth: 84, minWidth: 74, align: 'center', mono: true },
  { id: 'lateFinish', group: 'dates', labelEn: 'Late Finish', labelAr: 'النهاية المتأخرة', shortLabelEn: 'LF', shortLabelAr: 'ن.متأخرة', defaultWidth: 84, minWidth: 74, align: 'center', mono: true },
  { id: 'actualStart', group: 'dates', labelEn: 'Actual Start', labelAr: 'البداية الفعلية', shortLabelEn: 'AS', shortLabelAr: 'ب.فعلية', defaultWidth: 88, minWidth: 76, align: 'center', mono: true },
  { id: 'actualFinish', group: 'dates', labelEn: 'Actual Finish', labelAr: 'النهاية الفعلية', shortLabelEn: 'AF', shortLabelAr: 'ن.فعلية', defaultWidth: 88, minWidth: 76, align: 'center', mono: true },

  // Baseline & Variance (4)
  { id: 'baselineStart', group: 'baseline', labelEn: 'Baseline Start', labelAr: 'بداية الأساس', shortLabelEn: 'BL Start', shortLabelAr: 'ب.أساس', defaultWidth: 84, minWidth: 74, align: 'center', mono: true },
  { id: 'baselineFinish', group: 'baseline', labelEn: 'Baseline Finish', labelAr: 'نهاية الأساس', shortLabelEn: 'BL Fin', shortLabelAr: 'ن.أساس', defaultWidth: 84, minWidth: 74, align: 'center', mono: true },
  { id: 'startVariance', group: 'baseline', labelEn: 'Start Variance', labelAr: 'انحراف البداية', shortLabelEn: 'Var S', shortLabelAr: 'ف.بداية', defaultWidth: 68, minWidth: 52, align: 'center', mono: true, isVariance: true },
  { id: 'finishVariance', group: 'baseline', labelEn: 'Finish Variance', labelAr: 'انحراف النهاية', shortLabelEn: 'Var F', shortLabelAr: 'ف.نهاية', defaultWidth: 68, minWidth: 52, align: 'center', mono: true, isVariance: true },

  // Float & Status (6)
  { id: 'totalFloat', group: 'status', labelEn: 'Total Float', labelAr: 'السماح الكلي', shortLabelEn: 'TF', shortLabelAr: 'سماح', defaultWidth: 52, minWidth: 42, align: 'center', mono: true },
  { id: 'freeFloat', group: 'status', labelEn: 'Free Float', labelAr: 'السماح الحر', shortLabelEn: 'FF', shortLabelAr: 'س.حر', defaultWidth: 52, minWidth: 42, align: 'center', mono: true },
  { id: 'floatPath', group: 'status', labelEn: 'Float Path', labelAr: 'مسار السماح', shortLabelEn: 'Path', shortLabelAr: 'المسار', defaultWidth: 56, minWidth: 44, align: 'center', mono: true },
  { id: 'status', group: 'status', labelEn: 'Activity Status', labelAr: 'حالة النشاط', shortLabelEn: 'Status', shortLabelAr: 'الحالة', defaultWidth: 88, minWidth: 68, align: 'center' },
  { id: 'critical', group: 'status', labelEn: 'Critical', labelAr: 'حرج', shortLabelEn: 'Crit', shortLabelAr: 'حرج', defaultWidth: 54, minWidth: 44, align: 'center' },
  { id: 'physicalPercent', group: 'status', labelEn: 'Physical %', labelAr: 'الإنجاز الفعلي %', shortLabelEn: 'Phys %', shortLabelAr: '% فعلي', defaultWidth: 58, minWidth: 44, align: 'center', mono: true, editable: 'percent' },
  { id: 'durationPercent', group: 'status', labelEn: 'Duration %', labelAr: 'نسبة المدة %', shortLabelEn: 'Dur %', shortLabelAr: '% مدة', defaultWidth: 58, minWidth: 44, align: 'center', mono: true },
  { id: 'priority', group: 'status', labelEn: 'Priority', labelAr: 'الأولوية', shortLabelEn: 'Pri', shortLabelAr: 'أولوية', defaultWidth: 52, minWidth: 42, align: 'center', mono: true, editable: 'priority' },
  { id: 'constraint', group: 'status', labelEn: 'Primary Constraint', labelAr: 'القيد الأساسي', shortLabelEn: 'Constraint', shortLabelAr: 'القيد', defaultWidth: 120, minWidth: 82, align: 'center' },
  { id: 'secondaryConstraint', group: 'status', labelEn: 'Secondary Constraint', labelAr: 'القيد الثانوي', shortLabelEn: 'Constraint 2', shortLabelAr: 'قيد ثانوي', defaultWidth: 120, minWidth: 82, align: 'center' },

  // Logic (2)
  { id: 'predecessors', group: 'logic', labelEn: 'Predecessors', labelAr: 'السابقون', shortLabelEn: 'Preds', shortLabelAr: 'السابق', defaultWidth: 96, minWidth: 68, align: 'left', mono: true },
  { id: 'successors', group: 'logic', labelEn: 'Successors', labelAr: 'اللاحقون', shortLabelEn: 'Succs', shortLabelAr: 'اللاحق', defaultWidth: 96, minWidth: 68, align: 'left', mono: true },

  // Costs - Base Currency (4)
  { id: 'budgetedCost', group: 'costs', labelEn: 'Budgeted Cost', labelAr: 'التكلفة المخططة', shortLabelEn: 'Budget', shortLabelAr: 'المخطط', defaultWidth: 96, minWidth: 74, align: 'right', mono: true },
  { id: 'actualCost', group: 'costs', labelEn: 'Actual Cost', labelAr: 'التكلفة الفعلية', shortLabelEn: 'Actual', shortLabelAr: 'الفعلي', defaultWidth: 92, minWidth: 74, align: 'right', mono: true },
  { id: 'remainingCost', group: 'costs', labelEn: 'Remaining Cost', labelAr: 'التكلفة المتبقية', shortLabelEn: 'Rem Cost', shortLabelAr: 'المتبقي', defaultWidth: 92, minWidth: 74, align: 'right', mono: true },
  { id: 'costVariance', group: 'costs', labelEn: 'Cost Variance (BL-Cur)', labelAr: 'انحراف التكلفة', shortLabelEn: 'Cost Var', shortLabelAr: 'ف.تكلفة', defaultWidth: 96, minWidth: 74, align: 'right', mono: true, isVariance: true },
] as const;

export const WBS_COLUMN_MAP: Record<WbsColumnId, WbsColumnDef> = WBS_COLUMN_DEFS.reduce(
  (acc, def) => {
    acc[def.id] = def;
    return acc;
  },
  {} as Record<WbsColumnId, WbsColumnDef>,
);

export const WBS_COLUMN_PRESETS: readonly WbsColumnPreset[] = [
  {
    id: 'default',
    labelEn: 'Default',
    labelAr: 'الافتراضي',
    columns: [
      'activityCode',
      'name',
      'duration',
      'start',
      'finish',
      'totalFloat',
      'physicalPercent',
      'predecessors',
    ],
  },
  {
    id: 'baseline_variance',
    labelEn: 'Baseline Variance',
    labelAr: 'مقارنة خط الأساس',
    columns: [
      'activityCode',
      'name',
      'duration',
      'baselineStart',
      'start',
      'startVariance',
      'baselineFinish',
      'finish',
      'finishVariance',
      'durationVariance',
      'totalFloat',
    ],
  },
  {
    id: 'cost_progress',
    labelEn: 'Cost & Progress',
    labelAr: 'التكاليف والإنجاز',
    columns: [
      'activityCode',
      'name',
      'duration',
      'physicalPercent',
      'durationPercent',
      'budgetedCost',
      'actualCost',
      'remainingCost',
      'costVariance',
    ],
  },
  {
    id: 'logic_audit',
    labelEn: 'Logic Audit',
    labelAr: 'تدقيق المنطق',
    columns: [
      'activityCode',
      'name',
      'wbsCode',
      'calendar',
      'duration',
      'predecessors',
      'successors',
      'totalFloat',
      'freeFloat',
      'critical',
    ],
  },
] as const;

export function buildColumnConfigFromPreset(presetId: WbsColumnPresetId): WbsColumnState[] {
  const preset = WBS_COLUMN_PRESETS.find((p) => p.id === presetId) ?? WBS_COLUMN_PRESETS[0]!;
  const visibleSet = new Set<WbsColumnId>(preset.columns);
  const result: WbsColumnState[] = [];

  for (const id of preset.columns) {
    const def = WBS_COLUMN_MAP[id];
    result.push({ id, visible: true, width: def?.defaultWidth ?? 108 });
  }
  for (const def of WBS_COLUMN_DEFS) {
    if (!visibleSet.has(def.id)) {
      result.push({ id: def.id, visible: false, width: def.defaultWidth });
    }
  }
  return result;
}

export function getDefaultColumnConfig(): WbsColumnState[] {
  return buildColumnConfigFromPreset('default');
}

/**
 * Validates and normalizes persisted column config against WBS_COLUMN_DEFS:
 * - Drops unknown column IDs
 * - Deduplicates
 * - Forces locked columns (e.g. `name`) visible
 * - Clamps widths to >= minWidth
 * - Appends any newly introduced columns as hidden
 */
export function getColumnDef(
  id: WbsColumnId,
  codeTypes: ActivityCodeType[] = [],
): WbsColumnDef | undefined {
  const staticDef = WBS_COLUMN_MAP[id];
  if (staticDef) return staticDef;
  if (id.startsWith('code:')) {
    const typeId = id.slice(5);
    const ct = codeTypes.find((t) => t.id === typeId);
    if (!ct) return undefined;
    return {
      id,
      group: 'codes',
      labelEn: ct.name,
      labelAr: ct.nameAr,
      shortLabelEn: ct.name,
      shortLabelAr: ct.nameAr,
      defaultWidth: 108,
      minWidth: 64,
      align: 'left',
    };
  }
  return undefined;
}

export function normalizeColumnConfig(
  raw: unknown,
  codeTypes: ActivityCodeType[] = [],
): WbsColumnState[] {
  if (!Array.isArray(raw) || raw.length === 0) return getDefaultColumnConfig();

  const seen = new Set<WbsColumnId>();
  const out: WbsColumnState[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = obj['id'] as WbsColumnId;
    if (typeof id !== 'string') continue;
    // Allow persisted code:* columns even before codeTypes finishes loading from IndexedDB
    const def = WBS_COLUMN_MAP[id] ?? (id.startsWith('code:')
      ? getColumnDef(id, codeTypes) ?? {
          id,
          group: 'codes' as const,
          labelEn: id.slice(5),
          labelAr: id.slice(5),
          shortLabelEn: id.slice(5),
          shortLabelAr: id.slice(5),
          defaultWidth: 108,
          minWidth: 64,
          align: 'left' as const,
        }
      : undefined);
    if (!def || seen.has(id)) continue;
    seen.add(id);

    const rawWidth = Number(obj['width']);
    const width = Number.isFinite(rawWidth)
      ? Math.max(def.minWidth, Math.min(520, Math.round(rawWidth)))
      : def.defaultWidth;
    const visible = def.locked ? true : Boolean(obj['visible']);
    out.push({ id, visible, width });
  }

  for (const def of WBS_COLUMN_DEFS) {
    if (!seen.has(def.id)) {
      out.push({ id: def.id, visible: Boolean(def.locked), width: def.defaultWidth });
    }
  }
  for (const ct of codeTypes) {
    const cid: WbsColumnId = `code:${ct.id}`;
    if (!seen.has(cid)) {
      out.push({ id: cid, visible: false, width: 108 });
    }
  }

  // Ensure at least one visible column (locked `name`)
  if (!out.some((c) => c.visible)) {
    return getDefaultColumnConfig();
  }
  return out;
}

export function getVisibleColumns(
  config: WbsColumnState[],
  codeTypes: ActivityCodeType[] = [],
): WbsColumnState[] {
  return config.filter((c) => {
    if (!c.visible) return false;
    if (WBS_COLUMN_MAP[c.id]) return true;
    if (c.id.startsWith('code:')) return codeTypes.length === 0 || Boolean(getColumnDef(c.id, codeTypes));
    return false;
  });
}

export interface FormattedColumnCell {
  text: string;
  tone: CellTone;
  numericValue?: number;
}

export interface ColumnFormatContext {
  locale: Locale;
  baseCurrency: string;
  defaultCalendarId: string;
  calendarsById: Map<string, WorkCalendar>;
  calendarEnginesById: Map<string, CalendarEngine>;
  wbsById: Map<string, WBSNode>;
  wbsChildrenByParent: Map<string | null, WBSNode[]>;
  activitiesByWbs: Map<string, Activity[]>;
  baselineByActivityId: Map<string, BaselineActivitySnapshot>;
  scheduledByActivityId: Map<string, ScheduledActivity>;
  predsBySucc: Map<string, string[]>;
  succsByPred: Map<string, string[]>;
  codeValueById: Map<string, ActivityCodeValue>;
  activityFloatPaths?: Record<string, number>;
  timeDisplayMode?: TimeDisplayMode;
}

export function buildColumnFormatContext(params: {
  locale: Locale;
  baseCurrency: string;
  defaultCalendarId: string;
  calendars: WorkCalendar[];
  wbsNodes: WBSNode[];
  activities: Activity[];
  dependencies: Dependency[];
  baselineActivities: BaselineActivitySnapshot[];
  activeBaselineId: string | null;
  scheduledActivities: Record<string, ScheduledActivity>;
  codeValues?: ActivityCodeValue[];
  activityFloatPaths?: Record<string, number>;
  timeDisplayMode?: TimeDisplayMode;
}): ColumnFormatContext {
  const calendarsById = new Map<string, WorkCalendar>();
  const calendarEnginesById = new Map<string, CalendarEngine>();
  for (const c of params.calendars) {
    calendarsById.set(c.id, c);
    calendarEnginesById.set(c.id, new CalendarEngine(c));
  }

  const wbsById = new Map(params.wbsNodes.map((w) => [w.id, w]));
  const wbsChildrenByParent = new Map<string | null, WBSNode[]>();
  for (const w of params.wbsNodes) {
    const list = wbsChildrenByParent.get(w.parentId);
    if (list) list.push(w);
    else wbsChildrenByParent.set(w.parentId, [w]);
  }

  const activitiesByWbs = new Map<string, Activity[]>();
  const codeById = new Map<string, string>();
  for (const a of params.activities) {
    codeById.set(a.id, a.activityCode);
    const list = activitiesByWbs.get(a.wbsId);
    if (list) list.push(a);
    else activitiesByWbs.set(a.wbsId, [a]);
  }

  const baselineByActivityId = new Map<string, BaselineActivitySnapshot>();
  if (params.activeBaselineId) {
    for (const snap of params.baselineActivities) {
      if (snap.baselineId === params.activeBaselineId) {
        baselineByActivityId.set(snap.activityId, snap);
      }
    }
  }

  const predsBySucc = new Map<string, string[]>();
  const succsByPred = new Map<string, string[]>();
  for (const d of params.dependencies) {
    const lagStr = d.lagDays === 0 ? '' : d.lagDays > 0 ? `+${d.lagDays}` : `${d.lagDays}`;
    const suffix = d.type !== 'FS' || lagStr ? `:${d.type}${lagStr}` : '';

    const predCode = codeById.get(d.predecessorId);
    if (predCode) {
      const list = predsBySucc.get(d.successorId);
      const label = `${predCode}${suffix}`;
      if (list) list.push(label);
      else predsBySucc.set(d.successorId, [label]);
    }
    const succCode = codeById.get(d.successorId);
    if (succCode) {
      const list = succsByPred.get(d.predecessorId);
      const label = `${succCode}${suffix}`;
      if (list) list.push(label);
      else succsByPred.set(d.predecessorId, [label]);
    }
  }

  const scheduledByActivityId = new Map<string, ScheduledActivity>(
    Object.entries(params.scheduledActivities),
  );

  return {
    locale: params.locale,
    baseCurrency: params.baseCurrency,
    defaultCalendarId: params.defaultCalendarId,
    calendarsById,
    calendarEnginesById,
    wbsById,
    wbsChildrenByParent,
    activitiesByWbs,
    baselineByActivityId,
    scheduledByActivityId,
    predsBySucc,
    succsByPred,
    codeValueById: new Map((params.codeValues ?? []).map((v) => [v.id, v])),
    activityFloatPaths: params.activityFloatPaths,
    timeDisplayMode: params.timeDisplayMode,
  };
}

function fmtDays(days: number, locale: Locale): string {
  return `${days}${locale === 'ar' ? 'ي' : 'd'}`;
}

function fmtSignedDays(days: number, locale: Locale): string {
  const sign = days > 0 ? '+' : '';
  return `${sign}${days}${locale === 'ar' ? 'ي' : 'd'}`;
}

function fmtMoney(amount: number, currency: string): string {
  const formatted = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
  return `${formatted} ${currency}`;
}

function fmtSignedMoney(amount: number, currency: string): string {
  const rounded = Math.round(amount);
  const sign = rounded > 0 ? '+' : '';
  const formatted = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(rounded);
  return `${sign}${formatted} ${currency}`;
}

function getEngineForActivity(act: Activity, ctx: ColumnFormatContext): CalendarEngine | undefined {
  const calId = act.calendarId ?? ctx.defaultCalendarId;
  return (
    ctx.calendarEnginesById.get(calId) ??
    ctx.calendarEnginesById.get(ctx.defaultCalendarId) ??
    ctx.calendarEnginesById.values().next().value
  );
}

function computeActivityActualAndRemaining(act: Activity): {
  actualDuration: number;
  remainingDuration: number;
} {
  if (act.actualFinish) {
    return { actualDuration: act.durationDays, remainingDuration: 0 };
  }
  const rem =
    act.remainingDurationDays !== undefined
      ? Math.max(0, Math.round(act.remainingDurationDays))
      : Math.max(0, Math.round(act.durationDays * (1 - act.durationPercentComplete / 100)));
  const actDur = Math.max(0, act.durationDays - rem);
  return { actualDuration: actDur, remainingDuration: rem };
}

function collectDescendantActivityIds(wbsId: string, ctx: ColumnFormatContext): string[] {
  const ids: string[] = [];
  const visit = (id: string) => {
    for (const a of ctx.activitiesByWbs.get(id) ?? []) ids.push(a.id);
    for (const child of ctx.wbsChildrenByParent.get(id) ?? []) visit(child.id);
  };
  visit(wbsId);
  return ids;
}

/**
 * Pure cell value formatter for an Activity row.
 */
export function formatActivityCell(
  colId: WbsColumnId,
  act: Activity,
  scheduled: ScheduledActivity | undefined,
  ctx: ColumnFormatContext,
): FormattedColumnCell {
  const isAr = ctx.locale === 'ar';
  const isCrit = scheduled?.isCritical ?? false;
  const bl = ctx.baselineByActivityId.get(act.id);
  const eng = getEngineForActivity(act, ctx);
  const currentStart = act.actualStart ?? scheduled?.earlyStart;
  const currentFinish = act.actualFinish ?? scheduled?.earlyFinish;

  if (colId.startsWith('code:')) {
    const typeId = colId.slice(5);
    const valId = act.codeValues?.[typeId];
    const cv = valId ? ctx.codeValueById.get(valId) : undefined;
    if (!cv) return { text: '—', tone: 'muted' };
    return { text: `${cv.code} — ${isAr ? cv.nameAr : cv.name}`, tone: 'neutral' };
  }

  switch (colId) {
    case 'activityCode':
      return { text: act.activityCode, tone: isCrit ? 'critical' : 'neutral' };
    case 'name':
      return { text: isAr ? act.nameAr : act.name, tone: 'neutral' };
    case 'wbsCode':
      return { text: ctx.wbsById.get(act.wbsId)?.code ?? '—', tone: 'muted' };
    case 'activityType': {
      const p6Type = getActivityP6Type(act);
      return { text: getActivityTypeShortLabel(p6Type, ctx.locale), tone: 'muted' };
    }
    case 'durationType': {
      const dType = getActivityDurationType(act);
      return { text: getDurationTypeShortLabel(dType, ctx.locale), tone: 'muted' };
    }
    case 'calendar': {
      const calId = act.calendarId ?? ctx.defaultCalendarId;
      const cal = ctx.calendarsById.get(calId);
      return { text: cal ? (isAr ? cal.nameAr : cal.name) : '—', tone: 'muted' };
    }
    case 'duration': {
      const isDerived = isSummaryOrEffortActivity(act);
      const displayDur = isDerived
        ? (scheduled?.derivedDurationDays ?? act.durationDays)
        : act.durationDays;
      return { text: fmtDays(displayDur, ctx.locale), tone: isDerived ? 'muted' : 'neutral', numericValue: displayDur };
    }
    case 'actualDuration': {
      const { actualDuration } = computeActivityActualAndRemaining(act);
      return { text: fmtDays(actualDuration, ctx.locale), tone: 'neutral', numericValue: actualDuration };
    }
    case 'remainingDuration': {
      const { remainingDuration } = computeActivityActualAndRemaining(act);
      return { text: fmtDays(remainingDuration, ctx.locale), tone: 'neutral', numericValue: remainingDuration };
    }
    case 'durationVariance': {
      if (!bl) return { text: '—', tone: 'muted' };
      const delta = act.durationDays - bl.durationDays;
      return {
        text: fmtSignedDays(delta, ctx.locale),
        tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral',
        numericValue: delta,
      };
    }
    case 'start':
      return { text: formatDateWithTime(currentStart, 'start', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'neutral' };
    case 'finish':
      return { text: formatDateWithTime(currentFinish, 'finish', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'neutral' };
    case 'earlyStart':
      return { text: formatDateWithTime(scheduled?.earlyStart, 'start', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'neutral' };
    case 'earlyFinish':
      return { text: formatDateWithTime(scheduled?.earlyFinish, 'finish', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'neutral' };
    case 'lateStart':
      return { text: formatDateWithTime(scheduled?.lateStart, 'start', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'muted' };
    case 'lateFinish':
      return { text: formatDateWithTime(scheduled?.lateFinish, 'finish', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'muted' };
    case 'actualStart':
      return { text: formatDateWithTime(act.actualStart, 'start', ctx.timeDisplayMode ?? 'hidden', eng), tone: act.actualStart ? 'positive' : 'muted' };
    case 'actualFinish':
      return { text: formatDateWithTime(act.actualFinish, 'finish', ctx.timeDisplayMode ?? 'hidden', eng), tone: act.actualFinish ? 'positive' : 'muted' };
    case 'baselineStart':
      return { text: formatDateWithTime(bl?.startDate, 'start', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'muted' };
    case 'baselineFinish':
      return { text: formatDateWithTime(bl?.finishDate, 'finish', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'muted' };
    case 'startVariance': {
      if (!bl || !currentStart) return { text: '—', tone: 'muted' };
      const blEpoch = parseISODate(bl.startDate);
      const curEpoch = parseISODate(currentStart);
      const delta = eng ? eng.workingDaysDelta(blEpoch, curEpoch) : curEpoch - blEpoch;
      return {
        text: fmtSignedDays(delta, ctx.locale),
        tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral',
        numericValue: delta,
      };
    }
    case 'finishVariance': {
      if (!bl || !currentFinish) return { text: '—', tone: 'muted' };
      const blEpoch = parseISODate(bl.finishDate);
      const curEpoch = parseISODate(currentFinish);
      const delta = eng ? eng.workingDaysDelta(blEpoch, curEpoch) : curEpoch - blEpoch;
      return {
        text: fmtSignedDays(delta, ctx.locale),
        tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral',
        numericValue: delta,
      };
    }
    case 'totalFloat': {
      const tf = scheduled?.totalFloat ?? 0;
      return { text: String(tf), tone: isCrit ? 'critical' : 'muted', numericValue: tf };
    }
    case 'freeFloat': {
      const ff = scheduled?.freeFloat ?? 0;
      return { text: String(ff), tone: 'muted', numericValue: ff };
    }
    case 'floatPath': {
      const pathNum = ctx.activityFloatPaths?.[act.id];
      return {
        text: pathNum ? `P${pathNum}` : '—',
        tone: pathNum === 1 ? 'critical' : pathNum ? 'neutral' : 'muted',
        numericValue: pathNum,
      };
    }
    case 'status': {
      if (act.actualFinish || act.physicalPercentComplete >= 100) {
        return { text: isAr ? 'مكتمل' : 'Completed', tone: 'positive' };
      }
      if (act.actualStart || act.physicalPercentComplete > 0) {
        return { text: isAr ? 'قيد التنفيذ' : 'In Progress', tone: 'neutral' };
      }
      return { text: isAr ? 'لم يبدأ' : 'Not Started', tone: 'muted' };
    }
    case 'critical':
      return {
        text: isCrit ? (isAr ? 'نعم' : 'Yes') : isAr ? 'لا' : 'No',
        tone: isCrit ? 'critical' : 'muted',
      };
    case 'physicalPercent':
      return {
        text: `${Math.round(act.physicalPercentComplete)}%`,
        tone: 'neutral',
        numericValue: act.physicalPercentComplete,
      };
    case 'durationPercent':
      return {
        text: `${Math.round(act.durationPercentComplete)}%`,
        tone: 'neutral',
        numericValue: act.durationPercentComplete,
      };
    case 'priority':
      return {
        text: String(act.priority ?? 0),
        tone: (act.priority ?? 0) > 0 ? 'positive' : 'muted',
        numericValue: act.priority ?? 0,
      };
    case 'constraint': {
      const norm = normalizeConstraintType(act.constraintType);
      if (norm === 'NONE') return { text: '—', tone: 'muted' };
      const lbl = getConstraintShortLabel(norm, ctx.locale);
      const text = act.constraintDate ? `${lbl} ${act.constraintDate}` : lbl;
      return { text, tone: isHardConstraint(norm) ? 'critical' : 'neutral' };
    }
    case 'secondaryConstraint': {
      const norm = normalizeConstraintType(act.secondaryConstraintType);
      if (norm === 'NONE') return { text: '—', tone: 'muted' };
      const lbl = getConstraintShortLabel(norm, ctx.locale);
      const text = act.secondaryConstraintDate ? `${lbl} ${act.secondaryConstraintDate}` : lbl;
      return { text, tone: isHardConstraint(norm) ? 'critical' : 'neutral' };
    }
    case 'predecessors': {
      const preds = ctx.predsBySucc.get(act.id)?.join(', ') ?? '';
      return { text: preds || '—', tone: 'muted' };
    }
    case 'successors': {
      const succs = ctx.succsByPred.get(act.id)?.join(', ') ?? '';
      return { text: succs || '—', tone: 'muted' };
    }
    case 'budgetedCost': {
      const val = scheduled?.plannedCostBase ?? 0;
      return { text: fmtMoney(val, ctx.baseCurrency), tone: 'neutral', numericValue: val };
    }
    case 'actualCost': {
      const val = scheduled?.actualCostBase ?? 0;
      return { text: fmtMoney(val, ctx.baseCurrency), tone: 'neutral', numericValue: val };
    }
    case 'remainingCost': {
      const val = scheduled?.remainingCostBase ?? 0;
      return { text: fmtMoney(val, ctx.baseCurrency), tone: 'neutral', numericValue: val };
    }
    case 'costVariance': {
      if (!bl || !scheduled) return { text: '—', tone: 'muted' };
      const cv = bl.plannedCostBase - scheduled.plannedCostBase;
      return {
        text: fmtSignedMoney(cv, ctx.baseCurrency),
        tone: cv < 0 ? 'negative' : cv > 0 ? 'positive' : 'neutral',
        numericValue: cv,
      };
    }
    default:
      return { text: '—', tone: 'muted' };
  }
}

/**
 * Shared pure cell formatter for both WBS rollup rows and custom Group summary rows.
 * Applies Primavera P6 summary semantics and timeDisplayMode consistently everywhere.
 */
function formatSummaryRollupCell(
  colId: WbsColumnId,
  codeText: string,
  nameText: string,
  rollup: WBSRollup | undefined,
  bl: { minStart?: string | null; maxFinish?: string | null; plannedSum: number } | null,
  ctx: ColumnFormatContext,
): FormattedColumnCell {
  const isAr = ctx.locale === 'ar';
  const defaultEng =
    ctx.calendarEnginesById.get(ctx.defaultCalendarId) ??
    ctx.calendarEnginesById.values().next().value;
  const mode = ctx.timeDisplayMode ?? 'hidden';
  const fmtDate = (iso: string | null | undefined, role: 'start' | 'finish'): string =>
    iso ? formatDateWithTime(iso, role, mode, defaultEng) : '—';

  const summaryStart = rollup?.actualStart ?? rollup?.earlyStart ?? null;
  const summaryFinish = rollup?.actualFinish ?? rollup?.earlyFinish ?? null;

  if (colId.startsWith('code:')) {
    return { text: '', tone: 'muted' };
  }

  switch (colId) {
    case 'activityCode':
    case 'wbsCode':
      return { text: codeText, tone: 'neutral' };
    case 'name':
      return { text: nameText, tone: 'neutral' };
    case 'activityType':
    case 'durationType':
    case 'calendar':
    case 'priority':
    case 'predecessors':
    case 'successors':
    case 'floatPath':
      return { text: '', tone: 'muted' };
    case 'duration':
      return { text: fmtDays(rollup?.durationDays ?? 0, ctx.locale), tone: 'neutral' };
    case 'actualDuration': {
      const ad =
        rollup?.actualDurationDays !== undefined
          ? rollup.actualDurationDays
          : Math.round(((rollup?.durationDays ?? 0) * (rollup?.durationPercentComplete ?? 0)) / 100);
      return { text: fmtDays(ad, ctx.locale), tone: 'neutral', numericValue: ad };
    }
    case 'remainingDuration': {
      const rd =
        rollup?.remainingDurationDays !== undefined
          ? rollup.remainingDurationDays
          : Math.max(
              0,
              Math.round((rollup?.durationDays ?? 0) * (1 - (rollup?.durationPercentComplete ?? 0) / 100)),
            );
      return { text: fmtDays(rd, ctx.locale), tone: 'neutral', numericValue: rd };
    }
    case 'durationVariance': {
      if (!bl || !bl.minStart || !bl.maxFinish || !defaultEng) return { text: '—', tone: 'muted' };
      const blDur = defaultEng.durationFromISODates(bl.minStart, bl.maxFinish);
      const delta = (rollup?.durationDays ?? 0) - blDur;
      return {
        text: fmtSignedDays(delta, ctx.locale),
        tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral',
        numericValue: delta,
      };
    }
    case 'start':
      return { text: fmtDate(summaryStart, 'start'), tone: 'neutral' };
    case 'finish':
      return { text: fmtDate(summaryFinish, 'finish'), tone: 'neutral' };
    case 'earlyStart':
      return { text: fmtDate(rollup?.earlyStart, 'start'), tone: 'neutral' };
    case 'earlyFinish':
      return { text: fmtDate(rollup?.earlyFinish, 'finish'), tone: 'neutral' };
    case 'lateStart':
      return { text: fmtDate(rollup?.lateStart, 'start'), tone: 'muted' };
    case 'lateFinish':
      return { text: fmtDate(rollup?.lateFinish, 'finish'), tone: 'muted' };
    case 'actualStart':
      return {
        text: fmtDate(rollup?.actualStart, 'start'),
        tone: rollup?.actualStart ? 'positive' : 'muted',
      };
    case 'actualFinish':
      return {
        text: fmtDate(rollup?.actualFinish, 'finish'),
        tone: rollup?.actualFinish ? 'positive' : 'muted',
      };
    case 'baselineStart':
      return { text: fmtDate(bl?.minStart, 'start'), tone: 'muted' };
    case 'baselineFinish':
      return { text: fmtDate(bl?.maxFinish, 'finish'), tone: 'muted' };
    case 'startVariance': {
      if (!bl?.minStart || !summaryStart) return { text: '—', tone: 'muted' };
      const blE = parseISODate(bl.minStart);
      const curE = parseISODate(summaryStart);
      const delta = defaultEng ? defaultEng.workingDaysDelta(blE, curE) : curE - blE;
      return {
        text: fmtSignedDays(delta, ctx.locale),
        tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral',
        numericValue: delta,
      };
    }
    case 'finishVariance': {
      if (!bl?.maxFinish || !summaryFinish) return { text: '—', tone: 'muted' };
      const blE = parseISODate(bl.maxFinish);
      const curE = parseISODate(summaryFinish);
      const delta = defaultEng ? defaultEng.workingDaysDelta(blE, curE) : curE - blE;
      return {
        text: fmtSignedDays(delta, ctx.locale),
        tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral',
        numericValue: delta,
      };
    }
    case 'status': {
      const st = rollup?.status ?? 'not_started';
      if (st === 'completed') {
        return { text: isAr ? 'مكتمل' : 'Completed', tone: 'positive' };
      }
      if (st === 'in_progress') {
        return { text: isAr ? 'قيد التنفيذ' : 'In Progress', tone: 'neutral' };
      }
      return { text: isAr ? 'لم يبدأ' : 'Not Started', tone: 'muted' };
    }
    case 'totalFloat':
      return {
        text: String(rollup?.totalFloat ?? 0),
        tone: rollup?.isCritical ? 'critical' : 'muted',
      };
    case 'freeFloat':
      return {
        text: rollup?.freeFloat !== undefined ? String(rollup.freeFloat) : '—',
        tone: 'muted',
      };
    case 'critical':
      return {
        text: rollup?.isCritical ? (isAr ? 'نعم' : 'Yes') : isAr ? 'لا' : 'No',
        tone: rollup?.isCritical ? 'critical' : 'muted',
      };
    case 'physicalPercent':
      return { text: `${Math.round(rollup?.physicalPercentComplete ?? 0)}%`, tone: 'neutral' };
    case 'durationPercent':
      return { text: `${Math.round(rollup?.durationPercentComplete ?? 0)}%`, tone: 'neutral' };
    case 'budgetedCost':
      return { text: fmtMoney(rollup?.plannedCostBase ?? 0, ctx.baseCurrency), tone: 'neutral' };
    case 'actualCost':
      return { text: fmtMoney(rollup?.actualCostBase ?? 0, ctx.baseCurrency), tone: 'neutral' };
    case 'remainingCost':
      return { text: fmtMoney(rollup?.remainingCostBase ?? 0, ctx.baseCurrency), tone: 'neutral' };
    case 'costVariance': {
      if (!bl || !rollup) return { text: '—', tone: 'muted' };
      const cv = bl.plannedSum - rollup.plannedCostBase;
      return {
        text: fmtSignedMoney(cv, ctx.baseCurrency),
        tone: cv < 0 ? 'negative' : cv > 0 ? 'positive' : 'neutral',
      };
    }
    default:
      return { text: '—', tone: 'muted' };
  }
}

/**
 * Pure cell value formatter for a WBS rollup row.
 */
export function formatWbsCell(
  colId: WbsColumnId,
  wbs: WBSNode,
  rollup: WBSRollup | undefined,
  ctx: ColumnFormatContext,
): FormattedColumnCell {
  const isAr = ctx.locale === 'ar';
  let bl: { minStart?: string | null; maxFinish?: string | null; plannedSum: number } | null = null;
  if (
    colId === 'baselineStart' ||
    colId === 'baselineFinish' ||
    colId === 'startVariance' ||
    colId === 'finishVariance' ||
    colId === 'durationVariance' ||
    colId === 'costVariance'
  ) {
    const descIds = collectDescendantActivityIds(wbs.id, ctx);
    let minStart: string | undefined;
    let maxFinish: string | undefined;
    let plannedSum = 0;
    let hasAny = false;
    for (const id of descIds) {
      const b = ctx.baselineByActivityId.get(id);
      if (!b) continue;
      hasAny = true;
      if (!minStart || b.startDate < minStart) minStart = b.startDate;
      if (!maxFinish || b.finishDate > maxFinish) maxFinish = b.finishDate;
      plannedSum += b.plannedCostBase;
    }
    bl = hasAny ? { minStart, maxFinish, plannedSum } : null;
  }
  return formatSummaryRollupCell(colId, wbs.code, isAr ? wbs.nameAr : wbs.name, rollup, bl, ctx);
}

/**
 * Pure cell value formatter for a custom Activity-Code / Group summary row.
 */
export function formatGroupCell(
  colId: WbsColumnId,
  label: string,
  rollup: WBSRollup,
  ctx: ColumnFormatContext,
): FormattedColumnCell {
  const bl =
    rollup.baselineStart || rollup.baselineFinish
      ? {
          minStart: rollup.baselineStart ?? null,
          maxFinish: rollup.baselineFinish ?? null,
          plannedSum: rollup.baselineCostBase ?? 0,
        }
      : null;
  return formatSummaryRollupCell(colId, '', label, rollup, bl, ctx);
}
