/**
 * Pure Primavera P6 Relationships Table Column Catalog & Value Formatters.
 * Zero React/Dexie/DOM imports.
 */

import type {
  Activity,
  BaselineActivitySnapshot,
  Locale,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ScheduledActivity } from '@/types/schedule';
import { CalendarEngine } from './calendar';
import { formatDateWithTime, type TimeDisplayMode } from './dateFormat';

export type RelationshipColumnId =
  | 'status'
  | 'driving'
  | 'start'
  | 'finish'
  | 'actualStart'
  | 'actualFinish'
  | 'duration'
  | 'remainingDuration'
  | 'physicalPercent'
  | 'durationPercent'
  | 'totalFloat'
  | 'freeFloat'
  | 'critical'
  | 'baselineStart'
  | 'baselineFinish'
  | 'wbs'
  | 'calendar';

export type RelationshipColumnPresetId = 'compact' | 'progress' | 'full';

export interface RelationshipColumnDef {
  id: RelationshipColumnId;
  labelEn: string;
  labelAr: string;
  shortLabelEn: string;
  shortLabelAr: string;
  align: 'left' | 'center' | 'right';
  mono?: boolean;
  defaultVisible?: boolean;
}

export interface RelationshipColumnState {
  id: RelationshipColumnId;
  visible: boolean;
}

export interface RelationshipColumnPreset {
  id: RelationshipColumnPresetId;
  labelEn: string;
  labelAr: string;
  columns: RelationshipColumnId[];
}

export const RELATIONSHIP_COLUMN_DEFS: readonly RelationshipColumnDef[] = [
  { id: 'status', labelEn: 'Status', labelAr: 'الحالة', shortLabelEn: 'Status', shortLabelAr: 'الحالة', align: 'center', defaultVisible: true },
  { id: 'driving', labelEn: 'Driving', labelAr: 'قائد', shortLabelEn: 'Driving', shortLabelAr: 'قائد', align: 'center', defaultVisible: true },
  { id: 'start', labelEn: 'Start (ES / AS)', labelAr: 'البداية', shortLabelEn: 'Start', shortLabelAr: 'البداية', align: 'center', mono: true },
  { id: 'finish', labelEn: 'Finish (EF / AF)', labelAr: 'النهاية', shortLabelEn: 'Finish', shortLabelAr: 'النهاية', align: 'center', mono: true },
  { id: 'actualStart', labelEn: 'Actual Start', labelAr: 'البداية الفعلية', shortLabelEn: 'AS', shortLabelAr: 'ب.فعلية', align: 'center', mono: true },
  { id: 'actualFinish', labelEn: 'Actual Finish', labelAr: 'النهاية الفعلية', shortLabelEn: 'AF', shortLabelAr: 'ن.فعلية', align: 'center', mono: true },
  { id: 'duration', labelEn: 'Original Duration', labelAr: 'المدة الأصلية', shortLabelEn: 'OD', shortLabelAr: 'المدة', align: 'center', mono: true },
  { id: 'remainingDuration', labelEn: 'Remaining Duration', labelAr: 'المدة المتبقية', shortLabelEn: 'RD', shortLabelAr: 'متبقي', align: 'center', mono: true },
  { id: 'physicalPercent', labelEn: 'Physical %', labelAr: 'الإنجاز الفعلي %', shortLabelEn: 'Phys %', shortLabelAr: 'فعلي %', align: 'center', mono: true },
  { id: 'durationPercent', labelEn: 'Duration %', labelAr: 'إنجاز المدة %', shortLabelEn: 'Dur %', shortLabelAr: 'مدة %', align: 'center', mono: true },
  { id: 'totalFloat', labelEn: 'Total Float', labelAr: 'السماح الكلي', shortLabelEn: 'TF', shortLabelAr: 'TF', align: 'center', mono: true },
  { id: 'freeFloat', labelEn: 'Free Float', labelAr: 'السماح الحر', shortLabelEn: 'FF', shortLabelAr: 'FF', align: 'center', mono: true },
  { id: 'critical', labelEn: 'Critical', labelAr: 'حرج', shortLabelEn: 'Crit', shortLabelAr: 'حرج', align: 'center' },
  { id: 'baselineStart', labelEn: 'Baseline Start', labelAr: 'بداية خط الأساس', shortLabelEn: 'BL Start', shortLabelAr: 'ب.أساس', align: 'center', mono: true },
  { id: 'baselineFinish', labelEn: 'Baseline Finish', labelAr: 'نهاية خط الأساس', shortLabelEn: 'BL Finish', shortLabelAr: 'ن.أساس', align: 'center', mono: true },
  { id: 'wbs', labelEn: 'WBS', labelAr: 'مرحلة WBS', shortLabelEn: 'WBS', shortLabelAr: 'WBS', align: 'left' },
  { id: 'calendar', labelEn: 'Calendar', labelAr: 'التقويم', shortLabelEn: 'Cal', shortLabelAr: 'التقويم', align: 'left' },
];

export const RELATIONSHIP_COLUMN_MAP: Record<RelationshipColumnId, RelationshipColumnDef> =
  Object.fromEntries(RELATIONSHIP_COLUMN_DEFS.map((d) => [d.id, d])) as Record<
    RelationshipColumnId,
    RelationshipColumnDef
  >;

export const RELATIONSHIP_COLUMN_PRESETS: readonly RelationshipColumnPreset[] = [
  {
    id: 'compact',
    labelEn: 'Compact',
    labelAr: 'مضغوط',
    columns: ['status', 'driving'],
  },
  {
    id: 'progress',
    labelEn: 'Progress Update',
    labelAr: 'تحديث التقدم',
    columns: ['status', 'driving', 'start', 'finish', 'remainingDuration', 'physicalPercent', 'totalFloat'],
  },
  {
    id: 'full',
    labelEn: 'Full Dates & Logic',
    labelAr: 'التواريخ والمنطق الكامل',
    columns: [
      'status',
      'driving',
      'start',
      'finish',
      'actualStart',
      'actualFinish',
      'duration',
      'totalFloat',
      'baselineFinish',
    ],
  },
];

export function buildRelationshipColumnsFromPreset(
  presetId: RelationshipColumnPresetId,
): RelationshipColumnState[] {
  const preset =
    RELATIONSHIP_COLUMN_PRESETS.find((p) => p.id === presetId) ?? RELATIONSHIP_COLUMN_PRESETS[0]!;
  const visibleSet = new Set(preset.columns);
  const out: RelationshipColumnState[] = [];
  for (const id of preset.columns) {
    if (RELATIONSHIP_COLUMN_MAP[id]) out.push({ id, visible: true });
  }
  for (const def of RELATIONSHIP_COLUMN_DEFS) {
    if (!visibleSet.has(def.id)) out.push({ id: def.id, visible: false });
  }
  return out;
}

export function getDefaultRelationshipColumns(): RelationshipColumnState[] {
  return buildRelationshipColumnsFromPreset('compact');
}

export function normalizeRelationshipColumns(raw: unknown): RelationshipColumnState[] {
  if (!Array.isArray(raw) || raw.length === 0) return getDefaultRelationshipColumns();
  const seen = new Set<RelationshipColumnId>();
  const out: RelationshipColumnState[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const id = (entry as { id?: unknown }).id as RelationshipColumnId;
    if (!id || !RELATIONSHIP_COLUMN_MAP[id] || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, visible: Boolean((entry as { visible?: unknown }).visible) });
  }
  for (const def of RELATIONSHIP_COLUMN_DEFS) {
    if (!seen.has(def.id)) out.push({ id: def.id, visible: false });
  }
  return out.length > 0 ? out : getDefaultRelationshipColumns();
}

export interface RelCellFormatContext {
  locale: Locale;
  timeDisplayMode: TimeDisplayMode;
  defaultCalendarId: string;
  calendarsById: Map<string, WorkCalendar>;
  calendarEnginesById: Map<string, CalendarEngine>;
  wbsById: Map<string, WBSNode>;
  baselineByActivityId: Map<string, BaselineActivitySnapshot>;
}

export function formatRelationshipCellText(
  colId: RelationshipColumnId,
  act: Activity | undefined,
  sched: ScheduledActivity | undefined,
  ctx: RelCellFormatContext,
): { text: string; tone: 'neutral' | 'positive' | 'critical' | 'muted'; ltr?: boolean } {
  if (!act) return { text: '—', tone: 'muted' };
  const isAr = ctx.locale === 'ar';
  const calId = act.calendarId ?? ctx.defaultCalendarId;
  const eng =
    ctx.calendarEnginesById.get(calId) ??
    ctx.calendarEnginesById.get(ctx.defaultCalendarId) ??
    ctx.calendarEnginesById.values().next().value;
  const fmtDate = (iso: string | undefined, role: 'start' | 'finish') =>
    iso ? formatDateWithTime(iso, role, ctx.timeDisplayMode, eng) : '—';
  const bl = ctx.baselineByActivityId.get(act.id);

  switch (colId) {
    case 'start':
      return {
        text: fmtDate(act.actualStart ?? sched?.earlyStart, 'start'),
        tone: 'neutral',
        ltr: true,
      };
    case 'finish':
      return {
        text: fmtDate(act.actualFinish ?? sched?.earlyFinish, 'finish'),
        tone: 'neutral',
        ltr: true,
      };
    case 'actualStart':
      return {
        text: fmtDate(act.actualStart, 'start'),
        tone: act.actualStart ? 'positive' : 'muted',
        ltr: true,
      };
    case 'actualFinish':
      return {
        text: fmtDate(act.actualFinish, 'finish'),
        tone: act.actualFinish ? 'positive' : 'muted',
        ltr: true,
      };
    case 'duration': {
      const d = act.nodeType === 'loe' ? (sched?.derivedDurationDays ?? act.durationDays) : act.durationDays;
      return { text: `${d}${isAr ? 'ي' : 'd'}`, tone: 'neutral', ltr: true };
    }
    case 'remainingDuration': {
      const rd = act.actualFinish
        ? 0
        : act.remainingDurationDays !== undefined
          ? Math.max(0, Math.round(act.remainingDurationDays))
          : Math.max(0, Math.round(act.durationDays * (1 - Math.min(100, Math.max(0, act.durationPercentComplete)) / 100)));
      return { text: `${rd}${isAr ? 'ي' : 'd'}`, tone: 'neutral', ltr: true };
    }
    case 'physicalPercent':
      return { text: `${Math.round(act.physicalPercentComplete)}%`, tone: 'neutral', ltr: true };
    case 'durationPercent':
      return { text: `${Math.round(act.durationPercentComplete)}%`, tone: 'neutral', ltr: true };
    case 'totalFloat': {
      const tf = sched?.totalFloat ?? 0;
      return { text: String(tf), tone: sched?.isCritical ? 'critical' : 'muted', ltr: true };
    }
    case 'freeFloat':
      return { text: String(sched?.freeFloat ?? 0), tone: 'muted', ltr: true };
    case 'critical':
      return {
        text: sched?.isCritical ? (isAr ? 'نعم' : 'Yes') : isAr ? 'لا' : 'No',
        tone: sched?.isCritical ? 'critical' : 'muted',
      };
    case 'baselineStart':
      return { text: fmtDate(bl?.startDate, 'start'), tone: 'muted', ltr: true };
    case 'baselineFinish':
      return { text: fmtDate(bl?.finishDate, 'finish'), tone: 'muted', ltr: true };
    case 'wbs': {
      const w = ctx.wbsById.get(act.wbsId);
      return { text: w ? `${w.code} — ${isAr ? w.nameAr : w.name}` : '—', tone: 'muted' };
    }
    case 'calendar': {
      const c = ctx.calendarsById.get(calId);
      return { text: c ? (isAr ? c.nameAr : c.name) : '—', tone: 'muted' };
    }
    default:
      return { text: '', tone: 'muted' };
  }
}
