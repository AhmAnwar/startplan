/**
 * Canonical Primavera P6 Activity Types (6) & Duration Types (4),
 * backward-compatible legacy normalizers, and exact P6 Units = Duration × Units/Time math.
 *
 * Pure TypeScript — zero React / Dexie / DOM imports.
 */

import type { Activity, Locale, MilestoneType, NodeType } from '@/types/domain';

export type P6ActivityType =
  | 'TT_Task'
  | 'TT_Rsrc'
  | 'TT_Mile'
  | 'TT_FinMile'
  | 'TT_LOE'
  | 'TT_WBS';

export type P6DurationType =
  | 'DT_FixedDUR2'
  | 'DT_FixedDrtn'
  | 'DT_FixedQty'
  | 'DT_FixedRate';

export interface ActivityTypeMeta {
  code: P6ActivityType;
  labelEn: string;
  labelAr: string;
  shortEn: string;
  shortAr: string;
  legacyNodeType: NodeType;
  milestoneType?: MilestoneType;
}

export interface DurationTypeMeta {
  code: P6DurationType;
  labelEn: string;
  labelAr: string;
  shortEn: string;
  shortAr: string;
}

export const P6_ACTIVITY_TYPES: readonly ActivityTypeMeta[] = [
  {
    code: 'TT_Task',
    labelEn: 'Task Dependent',
    labelAr: 'معتمد على المهمة (Task Dependent)',
    shortEn: 'Task Dep.',
    shortAr: 'مهمة',
    legacyNodeType: 'task',
  },
  {
    code: 'TT_Rsrc',
    labelEn: 'Resource Dependent',
    labelAr: 'معتمد على المورد (Resource Dependent)',
    shortEn: 'Rsrc Dep.',
    shortAr: 'مورد',
    legacyNodeType: 'task',
  },
  {
    code: 'TT_Mile',
    labelEn: 'Start Milestone',
    labelAr: 'معلم بداية (Start Milestone)',
    shortEn: 'Start Mile',
    shortAr: 'معلم بداية',
    legacyNodeType: 'milestone',
    milestoneType: 'start',
  },
  {
    code: 'TT_FinMile',
    labelEn: 'Finish Milestone',
    labelAr: 'معلم نهاية (Finish Milestone)',
    shortEn: 'Finish Mile',
    shortAr: 'معلم نهاية',
    legacyNodeType: 'milestone',
    milestoneType: 'finish',
  },
  {
    code: 'TT_LOE',
    labelEn: 'Level of Effort',
    labelAr: 'جهد مستمر (Level of Effort)',
    shortEn: 'LOE',
    shortAr: 'جهد مستمر',
    legacyNodeType: 'loe',
  },
  {
    code: 'TT_WBS',
    labelEn: 'WBS Summary',
    labelAr: 'ملخص هيكل العمل (WBS Summary)',
    shortEn: 'WBS Sum.',
    shortAr: 'ملخص WBS',
    legacyNodeType: 'loe',
  },
] as const;

export const P6_DURATION_TYPES: readonly DurationTypeMeta[] = [
  {
    code: 'DT_FixedDrtn',
    labelEn: 'Fixed Duration and Units/Time',
    labelAr: 'مدة ووحدات/زمن ثابتة (Fixed Duration & Units/Time)',
    shortEn: 'Fixed Dur & U/T',
    shortAr: 'مدة ومعدل ثابت',
  },
  {
    code: 'DT_FixedDUR2',
    labelEn: 'Fixed Duration and Units',
    labelAr: 'مدة ووحدات ثابتة (Fixed Duration & Units)',
    shortEn: 'Fixed Dur & U',
    shortAr: 'مدة ووحدات ثابتة',
  },
  {
    code: 'DT_FixedQty',
    labelEn: 'Fixed Units',
    labelAr: 'وحدات ثابتة (Fixed Units)',
    shortEn: 'Fixed Units',
    shortAr: 'وحدات ثابتة',
  },
  {
    code: 'DT_FixedRate',
    labelEn: 'Fixed Units/Time',
    labelAr: 'وحدات/زمن ثابتة (Fixed Units/Time)',
    shortEn: 'Fixed U/T',
    shortAr: 'معدل ثابت',
  },
] as const;

const ACTIVITY_TYPE_MAP = new Map<P6ActivityType, ActivityTypeMeta>(
  P6_ACTIVITY_TYPES.map((m) => [m.code, m]),
);
const DURATION_TYPE_MAP = new Map<P6DurationType, DurationTypeMeta>(
  P6_DURATION_TYPES.map((m) => [m.code, m]),
);

function finiteOrZero(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

/**
 * Normalizes any P6 `task_type` code or legacy StartPlan `nodeType` (`task`/`milestone`/`loe`)
 * into a canonical `P6ActivityType`.
 */
export function normalizeActivityType(
  raw: string | undefined | null,
  milestoneType?: MilestoneType,
): P6ActivityType {
  const s = (raw ?? '').trim();
  switch (s) {
    case 'TT_Task':
      return 'TT_Task';
    case 'TT_Rsrc':
      return 'TT_Rsrc';
    case 'TT_Mile':
      return 'TT_Mile';
    case 'TT_FinMile':
      return 'TT_FinMile';
    case 'TT_LOE':
      return 'TT_LOE';
    case 'TT_WBS':
      return 'TT_WBS';
    case 'milestone':
      return milestoneType === 'start' ? 'TT_Mile' : 'TT_FinMile';
    case 'loe':
      return 'TT_LOE';
    case 'task':
    default:
      return 'TT_Task';
  }
}

/** Resolves the canonical `P6ActivityType` for an Activity entity. */
export function getActivityP6Type(
  act: Pick<Activity, 'p6ActivityType' | 'nodeType' | 'milestoneType'>,
): P6ActivityType {
  if (act.p6ActivityType && ACTIVITY_TYPE_MAP.has(act.p6ActivityType)) {
    return act.p6ActivityType;
  }
  return normalizeActivityType(act.nodeType, act.milestoneType);
}

/** Normalizes any P6 `duration_type` string to a canonical `P6DurationType`. */
export function normalizeDurationType(raw: string | undefined | null): P6DurationType {
  const s = (raw ?? '').trim();
  switch (s) {
    case 'DT_FixedDUR2':
      return 'DT_FixedDUR2';
    case 'DT_FixedDrtn':
      return 'DT_FixedDrtn';
    case 'DT_FixedQty':
      return 'DT_FixedQty';
    case 'DT_FixedRate':
      return 'DT_FixedRate';
    default:
      return 'DT_FixedDrtn';
  }
}

export function getActivityDurationType(
  act: Pick<Activity, 'durationType'>,
): P6DurationType {
  return normalizeDurationType(act.durationType);
}

export function isMilestoneType(type: P6ActivityType | NodeType | undefined | null): boolean {
  return type === 'TT_Mile' || type === 'TT_FinMile' || type === 'milestone';
}

export function isWbsSummaryType(
  act: Pick<Activity, 'p6ActivityType' | 'nodeType' | 'milestoneType'>,
): boolean {
  return getActivityP6Type(act) === 'TT_WBS';
}

export function isLoeType(
  act: Pick<Activity, 'p6ActivityType' | 'nodeType' | 'milestoneType'>,
): boolean {
  return getActivityP6Type(act) === 'TT_LOE';
}

export function isSummaryOrEffortActivity(
  act: Pick<Activity, 'p6ActivityType' | 'nodeType' | 'milestoneType'>,
): boolean {
  const t = getActivityP6Type(act);
  return t === 'TT_LOE' || t === 'TT_WBS';
}

export function getActivityTypeMeta(type: P6ActivityType): ActivityTypeMeta {
  return ACTIVITY_TYPE_MAP.get(type) ?? P6_ACTIVITY_TYPES[0]!;
}

export function getActivityTypeLabel(type: P6ActivityType, locale: Locale): string {
  const meta = getActivityTypeMeta(type);
  return locale === 'ar' ? meta.labelAr : meta.labelEn;
}

export function getActivityTypeShortLabel(type: P6ActivityType, locale: Locale): string {
  const meta = getActivityTypeMeta(type);
  return locale === 'ar' ? meta.shortAr : meta.shortEn;
}

export function getDurationTypeLabel(type: P6DurationType, locale: Locale): string {
  const meta = DURATION_TYPE_MAP.get(type) ?? P6_DURATION_TYPES[0]!;
  return locale === 'ar' ? meta.labelAr : meta.labelEn;
}

export function getDurationTypeShortLabel(type: P6DurationType, locale: Locale): string {
  const meta = DURATION_TYPE_MAP.get(type) ?? P6_DURATION_TYPES[0]!;
  return locale === 'ar' ? meta.shortAr : meta.shortEn;
}

/** Converts a canonical `P6ActivityType` back to the legacy Activity fields patch. */
export function activityTypeToPatch(
  p6Type: P6ActivityType,
  currentDurationDays: number,
): Pick<Activity, 'p6ActivityType' | 'nodeType' | 'milestoneType' | 'durationDays'> {
  const meta = getActivityTypeMeta(p6Type);
  const milestone = isMilestoneType(p6Type);
  return {
    p6ActivityType: p6Type,
    nodeType: meta.legacyNodeType,
    milestoneType: milestone ? meta.milestoneType : undefined,
    durationDays: milestone ? 0 : Math.max(1, Math.round(finiteOrZero(currentDurationDays)) || 5),
  };
}

export type DurationUnitsChangedField = 'duration' | 'units' | 'unitsPerDay';

export interface RecalculateDurationUnitsInput {
  durationType: P6DurationType;
  changedField: DurationUnitsChangedField;
  durationDays: number;
  units: number;
  unitsPerDay: number;
}

export interface RecalculateDurationUnitsResult {
  durationDays: number;
  units: number;
  unitsPerDay: number;
}

/**
 * Exact Primavera P6 Duration Type recalculation for `Units = Duration × Units/Time`.
 * Safe against divide-by-zero, negative values, and NaN/Infinity inputs.
 */
export function recalculateDurationUnits(
  input: RecalculateDurationUnitsInput,
): RecalculateDurationUnitsResult {
  const dt = normalizeDurationType(input.durationType);
  let dur = Math.max(0, finiteOrZero(input.durationDays));
  let units = Math.max(0, finiteOrZero(input.units));
  let rate = Math.max(0, finiteOrZero(input.unitsPerDay));

  const safeDiv = (num: number, den: number): number => {
    if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 1e-9) return 0;
    const res = num / den;
    return Number.isFinite(res) ? res : 0;
  };

  switch (dt) {
    case 'DT_FixedDUR2':
      // Fixed Duration and Units:
      // changing duration or units recomputes unitsPerDay = units / dur
      // changing unitsPerDay recomputes units = dur * unitsPerDay
      if (input.changedField === 'duration' || input.changedField === 'units') {
        rate = dur > 0 ? safeDiv(units, dur) : 0;
      } else {
        units = dur * rate;
      }
      break;

    case 'DT_FixedDrtn':
      // Fixed Duration and Units/Time (P6 default):
      // changing duration or unitsPerDay recomputes units = dur * unitsPerDay
      // changing units recomputes unitsPerDay = units / dur
      if (input.changedField === 'duration' || input.changedField === 'unitsPerDay') {
        units = dur * rate;
      } else {
        rate = dur > 0 ? safeDiv(units, dur) : 0;
      }
      break;

    case 'DT_FixedQty':
      // Fixed Units:
      // changing duration recomputes unitsPerDay = units / dur
      // changing unitsPerDay recomputes duration = units / unitsPerDay
      // changing units recomputes unitsPerDay = units / dur
      if (input.changedField === 'unitsPerDay') {
        dur = rate > 0 ? safeDiv(units, rate) : dur;
      } else {
        rate = dur > 0 ? safeDiv(units, dur) : 0;
      }
      break;

    case 'DT_FixedRate':
      // Fixed Units/Time:
      // changing duration recomputes units = dur * unitsPerDay
      // changing units recomputes duration = units / unitsPerDay
      // changing unitsPerDay recomputes units = dur * unitsPerDay
      if (input.changedField === 'units') {
        dur = rate > 0 ? safeDiv(units, rate) : dur;
      } else {
        units = dur * rate;
      }
      break;
  }

  return {
    durationDays: Number(dur.toFixed(4)),
    units: Number(units.toFixed(4)),
    unitsPerDay: Number(rate.toFixed(4)),
  };
}
