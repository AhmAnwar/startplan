/**
 * Pure DCMA 14-Point Schedule Quality Assessment Engine.
 * Zero React/Dexie/DOM imports. Non-destructive (clones data in memory for CP test).
 */

import type {
  Baseline,
  BaselineActivitySnapshot,
} from '@/types/domain';
import type {
  CriticalPathTestDetails,
  DcmaAuditReport,
  DcmaCheckResult,
  DcmaOffendingItem,
  DcmaThresholds,
} from '@/types/dcma';
import type { ProjectBundle } from '@/types/io';
import type { ScheduleResult } from '@/types/schedule';
import { CalendarEngine } from './calendar';
import { computeSchedule } from './cpm';
import { extractDateOnly, parseISODate } from './dateUtils';
import {
  getActivityConstraintPair,
  getConstraintShortLabel,
  isHardConstraint,
} from '@/utils/constraints';
import {
  getActivityP6Type,
  getMilestoneEffectiveDate,
  isMilestoneType,
  isSummaryOrEffortActivity,
} from '@/utils/activityTypes';

export const DEFAULT_DCMA_THRESHOLDS: DcmaThresholds = {
  logicMaxPct: 5,
  leadsMaxPct: 0,
  lagsMaxPct: 5,
  nonFsMaxPct: 10,
  hardConstraintsMaxPct: 5,
  highFloatDays: 44,
  highFloatMaxPct: 5,
  negativeFloatMaxPct: 0,
  highDurationDays: 44,
  highDurationMaxPct: 5,
  invalidDatesMaxCount: 0,
  missingResourcesMaxPct: 0,
  missedTasksMaxPct: 5,
  criticalPathTestDays: 600,
  cpliMin: 1.0,
  beiMin: 0.95,
};

export function normalizeDcmaThresholds(raw: unknown): DcmaThresholds {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_DCMA_THRESHOLDS };
  const obj = raw as Record<string, unknown>;
  const num = (key: keyof DcmaThresholds, min: number, max: number): number => {
    const v = Number(obj[key]);
    if (!Number.isFinite(v)) return DEFAULT_DCMA_THRESHOLDS[key];
    return Math.max(min, Math.min(max, v));
  };
  return {
    logicMaxPct: num('logicMaxPct', 0, 100),
    leadsMaxPct: num('leadsMaxPct', 0, 100),
    lagsMaxPct: num('lagsMaxPct', 0, 100),
    nonFsMaxPct: num('nonFsMaxPct', 0, 100),
    hardConstraintsMaxPct: num('hardConstraintsMaxPct', 0, 100),
    highFloatDays: Math.round(num('highFloatDays', 1, 500)),
    highFloatMaxPct: num('highFloatMaxPct', 0, 100),
    negativeFloatMaxPct: num('negativeFloatMaxPct', 0, 100),
    highDurationDays: Math.round(num('highDurationDays', 1, 500)),
    highDurationMaxPct: num('highDurationMaxPct', 0, 100),
    invalidDatesMaxCount: Math.round(num('invalidDatesMaxCount', 0, 1000)),
    missingResourcesMaxPct: num('missingResourcesMaxPct', 0, 100),
    missedTasksMaxPct: num('missedTasksMaxPct', 0, 100),
    criticalPathTestDays: Math.round(num('criticalPathTestDays', 10, 2000)),
    cpliMin: num('cpliMin', 0.1, 5),
    beiMin: num('beiMin', 0.1, 5),
  };
}

function pct(num: number, den: number): number | null {
  if (den <= 0 || !Number.isFinite(num) || !Number.isFinite(den)) return null;
  return (num / den) * 100;
}

function statusFromMaxPct(val: number | null, maxPct: number): 'pass' | 'fail' | 'na' {
  if (val === null) return 'na';
  return val <= maxPct + 1e-6 ? 'pass' : 'fail';
}

export interface RunDcmaAuditInput {
  bundle: ProjectBundle;
  schedule: ScheduleResult;
  dataDate?: string;
  thresholds?: Partial<DcmaThresholds>;
  baselines?: Baseline[];
}

export function runDcmaAudit(input: RunDcmaAuditInput): DcmaAuditReport {
  const { bundle, schedule } = input;
  const { project, calendars, activities, dependencies, assignments, baselineActivities } = bundle;
  const thresholds = normalizeDcmaThresholds({
    ...DEFAULT_DCMA_THRESHOLDS,
    ...(input.thresholds ?? {}),
  });
  const dataDate = input.dataDate ?? project.dataDate;
  const ddEpoch = parseISODate(dataDate);

  const defaultCal = calendars.find((c) => c.id === project.defaultCalendarId) ?? calendars[0];
  if (!defaultCal) {
    throw new Error('At least one WorkCalendar is required to run DCMA 14-point audit.');
  }
  const calEngine = new CalendarEngine(defaultCal);

  const actById = new Map(activities.map((a) => [a.id, a]));
  const validDependencies = dependencies.filter(
    (d) => actById.has(d.predecessorId) && actById.has(d.successorId),
  );
  const predsByAct = new Map<string, typeof dependencies>();
  const succsByAct = new Map<string, typeof dependencies>();
  for (const d of validDependencies) {
    const pList = predsByAct.get(d.successorId) ?? [];
    pList.push(d);
    predsByAct.set(d.successorId, pList);
    const sList = succsByAct.get(d.predecessorId) ?? [];
    sList.push(d);
    succsByAct.set(d.predecessorId, sList);
  }

  const assignCountByAct = new Map<string, number>();
  for (const asg of assignments) {
    assignCountByAct.set(asg.activityId, (assignCountByAct.get(asg.activityId) ?? 0) + 1);
  }

  // Active baseline snapshots
  const activeBaselineId = project.activeBaselineId;
  const baselineMap = new Map<string, BaselineActivitySnapshot>();
  if (activeBaselineId) {
    for (const snap of baselineActivities) {
      if (snap.baselineId === activeBaselineId) baselineMap.set(snap.activityId, snap);
    }
  }
  const baselineActive = baselineMap.size > 0;
  const activeBlObj = (input.baselines ?? bundle.baselines).find((b) => b.id === activeBaselineId);
  const activeBaselineName = activeBlObj?.name ?? (baselineActive ? 'Active Baseline' : 'None');
  const activeBaselineNameAr = activeBlObj?.nameAr ?? (baselineActive ? 'خط الأساس النشط' : 'لا يوجد');

  const isActivityCompleted = (a: (typeof activities)[number]): boolean => {
    const p6Type = getActivityP6Type(a);
    if (isMilestoneType(p6Type)) {
      return Boolean(getMilestoneEffectiveDate(a)) || a.physicalPercentComplete >= 100;
    }
    return Boolean(a.actualFinish);
  };

  const incomplete = activities.filter((a) => !isActivityCompleted(a) && !isSummaryOrEffortActivity(a));
  const incompleteTasks = incomplete.filter(
    (a) => !isMilestoneType(getActivityP6Type(a)) && !isSummaryOrEffortActivity(a),
  );

  // Per DCMA #1 / Primavera P6 standard:
  // ONLY exempt Start Milestones (TT_Mile) from missing predecessor and
  // Finish Milestones (TT_FinMile) from missing successor.
  // NEVER exempt normal TT_Task / TT_Rsrc activities just because they sit at minEs / maxEf!
  const startBoundaryIds = new Set<string>();
  const finishBoundaryIds = new Set<string>();
  let minStartMileEs = Infinity;
  let maxFinishMileEf = -Infinity;
  for (const a of activities) {
    const s = schedule.activities[a.id];
    if (!s) continue;
    const p6Type = getActivityP6Type(a);
    if (p6Type === 'TT_Mile' && s.esEpoch < minStartMileEs) minStartMileEs = s.esEpoch;
    if (p6Type === 'TT_FinMile' && s.efEpoch > maxFinishMileEf) maxFinishMileEf = s.efEpoch;
  }
  for (const a of activities) {
    const s = schedule.activities[a.id];
    if (!s) continue;
    const p6Type = getActivityP6Type(a);
    if (p6Type === 'TT_Mile' && ((predsByAct.get(a.id)?.length ?? 0) === 0 || s.esEpoch === minStartMileEs)) {
      startBoundaryIds.add(a.id);
    }
    if (p6Type === 'TT_FinMile' && ((succsByAct.get(a.id)?.length ?? 0) === 0 || s.efEpoch === maxFinishMileEf)) {
      finishBoundaryIds.add(a.id);
    }
  }

  const checks: DcmaCheckResult[] = [];

  // 1. Logic (Missing Predecessor or Successor)
  {
    const off: DcmaOffendingItem[] = [];
    for (const a of incomplete) {
      const missingPred = (predsByAct.get(a.id)?.length ?? 0) === 0 && !startBoundaryIds.has(a.id);
      const missingSucc = (succsByAct.get(a.id)?.length ?? 0) === 0 && !finishBoundaryIds.has(a.id);
      if (missingPred || missingSucc) {
        const reasonEn = missingPred && missingSucc
          ? 'Missing Predecessor & Successor'
          : missingPred ? 'Missing Predecessor' : 'Missing Successor';
        const reasonAr = missingPred && missingSucc
          ? 'يفتقد لنشاط سابق ولاحق'
          : missingPred ? 'يفتقد لنشاط سابق' : 'يفتقد لنشاط لاحق';
        off.push({ kind: 'activity', activityId: a.id, code: a.activityCode, name: a.name, nameAr: a.nameAr, reasonEn, reasonAr });
      }
    }
    const val = pct(off.length, incomplete.length);
    const st = statusFromMaxPct(val, thresholds.logicMaxPct);
    checks.push({
      id: 'logic',
      index: 1,
      titleEn: 'Logic (Missing Predecessor / Successor)',
      titleAr: 'المنطق (أنشطة بلا سابق أو لاحق)',
      descriptionEn: 'Incomplete activities missing at least one predecessor or successor (open ends).',
      descriptionAr: 'الأنشطة غير المكتملة المفتوحة التي تفتقد لعلاقة سابقة أو لاحقة.',
      formulaNote: 'Open-ended incomplete / Incomplete activities',
      numerator: off.length,
      denominator: incomplete.length,
      value: val,
      unit: 'percent',
      thresholdLabel: `≤ ${thresholds.logicMaxPct}%`,
      status: st,
      passed: st === 'na' ? null : st === 'pass',
      severity: 'critical',
      offendingItems: off,
    });
  }

  // 2. Leads (Negative Lag)
  {
    const off: DcmaOffendingItem[] = [];
    for (const d of validDependencies) {
      if (d.lagDays < 0) {
        const pred = actById.get(d.predecessorId);
        const succ = actById.get(d.successorId);
        off.push({
          kind: 'dependency',
          activityId: succ?.id ?? d.successorId,
          code: `${pred?.activityCode ?? '?'} → ${succ?.activityCode ?? '?'}`,
          name: `${succ?.name ?? ''}`,
          nameAr: `${succ?.nameAr ?? ''}`,
          reasonEn: `${d.type} Lead: ${d.lagDays}d`,
          reasonAr: `تقديم (${d.type}): ${d.lagDays}ي`,
          metricValue: `${d.lagDays}d`,
        });
      }
    }
    const val = pct(off.length, validDependencies.length);
    const st = statusFromMaxPct(val, thresholds.leadsMaxPct);
    checks.push({
      id: 'leads',
      index: 2,
      titleEn: 'Leads (Negative Lag)',
      titleAr: 'التقديمات الزمنية (Leads / تأخير سالب)',
      descriptionEn: 'Relationships using negative lag, which distort schedule logic.',
      descriptionAr: 'العلاقات التي تستخدم تأخيراً سالباً مما يضعف سلامة المنطق الزمني.',
      formulaNote: 'Relationships with Lag < 0 / Total relationships',
      numerator: off.length,
      denominator: validDependencies.length,
      value: val,
      unit: 'percent',
      thresholdLabel: `≤ ${thresholds.leadsMaxPct}%`,
      status: st,
      passed: st === 'na' ? null : st === 'pass',
      severity: 'high',
      offendingItems: off,
    });
  }

  // 3. Lags (Positive Lag)
  {
    const off: DcmaOffendingItem[] = [];
    for (const d of validDependencies) {
      if (d.lagDays > 0) {
        const pred = actById.get(d.predecessorId);
        const succ = actById.get(d.successorId);
        off.push({
          kind: 'dependency',
          activityId: succ?.id ?? d.successorId,
          code: `${pred?.activityCode ?? '?'} → ${succ?.activityCode ?? '?'}`,
          name: `${succ?.name ?? ''}`,
          nameAr: `${succ?.nameAr ?? ''}`,
          reasonEn: `${d.type} Lag: +${d.lagDays}d`,
          reasonAr: `تأخير (${d.type}): +${d.lagDays}ي`,
          metricValue: `+${d.lagDays}d`,
        });
      }
    }
    const val = pct(off.length, validDependencies.length);
    const st = statusFromMaxPct(val, thresholds.lagsMaxPct);
    checks.push({
      id: 'lags',
      index: 3,
      titleEn: 'Lags (Positive Lag)',
      titleAr: 'التأخيرات الزمنية (Lags / تأخير موجب)',
      descriptionEn: 'Relationships using positive lag instead of explicit tasks.',
      descriptionAr: 'العلاقات التي تستخدم فجوة زمنية موجبة بدلاً من نشاط صريح.',
      formulaNote: 'Relationships with Lag > 0 / Total relationships',
      numerator: off.length,
      denominator: validDependencies.length,
      value: val,
      unit: 'percent',
      thresholdLabel: `≤ ${thresholds.lagsMaxPct}%`,
      status: st,
      passed: st === 'na' ? null : st === 'pass',
      severity: 'medium',
      offendingItems: off,
    });
  }

  // 4. Relationship Types (Non-FS)
  {
    const off: DcmaOffendingItem[] = [];
    for (const d of validDependencies) {
      if (d.type !== 'FS') {
        const pred = actById.get(d.predecessorId);
        const succ = actById.get(d.successorId);
        off.push({
          kind: 'dependency',
          activityId: succ?.id ?? d.successorId,
          code: `${pred?.activityCode ?? '?'} → ${succ?.activityCode ?? '?'}`,
          name: `${succ?.name ?? ''}`,
          nameAr: `${succ?.nameAr ?? ''}`,
          reasonEn: `Non-FS type: ${d.type}${d.lagDays ? ` (${d.lagDays > 0 ? '+' : ''}${d.lagDays}d)` : ''}`,
          reasonAr: `نوع علاقة غير FS: ${d.type}${d.lagDays ? ` (${d.lagDays > 0 ? '+' : ''}${d.lagDays}ي)` : ''}`,
          metricValue: d.type,
        });
      }
    }
    const val = pct(off.length, validDependencies.length);
    const st = statusFromMaxPct(val, thresholds.nonFsMaxPct);
    checks.push({
      id: 'relationship_types',
      index: 4,
      titleEn: 'Relationship Types (Non-FS)',
      titleAr: 'أنواع العلاقات (غير FS)',
      descriptionEn: 'SS, FF, and SF relationships should be minimized in favor of FS.',
      descriptionAr: 'يُنصح بتقليل علاقات SS وFF وSF والاعتماد الأساسي على FS.',
      formulaNote: 'Non-FS relationships / Total relationships',
      numerator: off.length,
      denominator: validDependencies.length,
      value: val,
      unit: 'percent',
      thresholdLabel: `≤ ${thresholds.nonFsMaxPct}%`,
      status: st,
      passed: st === 'na' ? null : st === 'pass',
      severity: 'medium',
      offendingItems: off,
    });
  }

  // 5. Hard Constraints (DCMA #6: Primary & Secondary CS_MSO, CS_MEO, CS_MS, CS_MF)
  {
    const off: DcmaOffendingItem[] = [];
    for (const a of incomplete) {
      const pair = getActivityConstraintPair(a);
      const hardHits: string[] = [];
      const hardHitsAr: string[] = [];
      if (isHardConstraint(pair.primaryType)) {
        hardHits.push(
          `${getConstraintShortLabel(pair.primaryType, 'en')}${pair.primaryDate ? ` (${pair.primaryDate})` : ''}`,
        );
        hardHitsAr.push(
          `${getConstraintShortLabel(pair.primaryType, 'ar')}${pair.primaryDate ? ` (${pair.primaryDate})` : ''}`,
        );
      }
      if (isHardConstraint(pair.secondaryType)) {
        hardHits.push(
          `${getConstraintShortLabel(pair.secondaryType, 'en')}${pair.secondaryDate ? ` (${pair.secondaryDate})` : ''}`,
        );
        hardHitsAr.push(
          `${getConstraintShortLabel(pair.secondaryType, 'ar')}${pair.secondaryDate ? ` (${pair.secondaryDate})` : ''}`,
        );
      }
      if (hardHits.length > 0) {
        off.push({
          kind: 'activity',
          activityId: a.id,
          code: a.activityCode,
          name: a.name,
          nameAr: a.nameAr,
          reasonEn: `Hard constraint: ${hardHits.join(' + ')}`,
          reasonAr: `قيد صارم: ${hardHitsAr.join(' + ')}`,
          metricValue: isHardConstraint(pair.primaryType) ? pair.primaryType : pair.secondaryType,
        });
      }
    }
    const val = pct(off.length, incomplete.length);
    const st = statusFromMaxPct(val, thresholds.hardConstraintsMaxPct);
    checks.push({
      id: 'hard_constraints',
      index: 5,
      titleEn: 'Hard Constraints',
      titleAr: 'القيود الزمنية الصارمة والإلزامية',
      descriptionEn: 'Incomplete activities locked by Primary or Secondary hard/mandatory constraints.',
      descriptionAr: 'الأنشطة المقيدة بقيود صارمة أو إلزامية (أساسية أو ثانوية) تمنع الحساب الحر.',
      formulaNote: 'Incomplete tasks with CS_MSO/CS_MEO/CS_MS/CS_MF / Incomplete tasks',
      numerator: off.length,
      denominator: incomplete.length,
      value: val,
      unit: 'percent',
      thresholdLabel: `≤ ${thresholds.hardConstraintsMaxPct}%`,
      status: st,
      passed: st === 'na' ? null : st === 'pass',
      severity: 'high',
      offendingItems: off,
    });
  }

  // 6. High Float
  {
    const off: DcmaOffendingItem[] = [];
    for (const a of incomplete) {
      const s = schedule.activities[a.id];
      if (!s) continue;
      if (s.totalFloat > thresholds.highFloatDays) {
        off.push({
          kind: 'activity',
          activityId: a.id,
          code: a.activityCode,
          name: a.name,
          nameAr: a.nameAr,
          reasonEn: `Total Float: ${s.totalFloat}d > ${thresholds.highFloatDays}d`,
          reasonAr: `السماح الكلي: ${s.totalFloat}ي > ${thresholds.highFloatDays}ي`,
          metricValue: `${s.totalFloat}d`,
        });
      }
    }
    const val = pct(off.length, incomplete.length);
    const st = statusFromMaxPct(val, thresholds.highFloatMaxPct);
    checks.push({
      id: 'high_float',
      index: 6,
      titleEn: 'High Float',
      titleAr: 'السماح الكلي المرتفع (High Float)',
      descriptionEn: `Incomplete tasks with Total Float exceeding ${thresholds.highFloatDays} working days.`,
      descriptionAr: `الأنشطة التي يتجاوز سماحها الكلي ${thresholds.highFloatDays} يوم عمل.`,
      formulaNote: `TF > ${thresholds.highFloatDays}d / Incomplete tasks`,
      numerator: off.length,
      denominator: incomplete.length,
      value: val,
      unit: 'percent',
      thresholdLabel: `≤ ${thresholds.highFloatMaxPct}% (> ${thresholds.highFloatDays}d)`,
      status: st,
      passed: st === 'na' ? null : st === 'pass',
      severity: 'medium',
      offendingItems: off,
    });
  }

  // 7. Negative Float
  {
    const off: DcmaOffendingItem[] = [];
    for (const a of incomplete) {
      const s = schedule.activities[a.id];
      if (!s) continue;
      if (s.totalFloat < 0) {
        off.push({
          kind: 'activity',
          activityId: a.id,
          code: a.activityCode,
          name: a.name,
          nameAr: a.nameAr,
          reasonEn: `Negative Total Float: ${s.totalFloat}d`,
          reasonAr: `سماح كلي سالب: ${s.totalFloat}ي`,
          metricValue: `${s.totalFloat}d`,
        });
      }
    }
    const val = pct(off.length, incomplete.length);
    const st = statusFromMaxPct(val, thresholds.negativeFloatMaxPct);
    checks.push({
      id: 'negative_float',
      index: 7,
      titleEn: 'Negative Float',
      titleAr: 'السماح السالب (Negative Float)',
      descriptionEn: 'Incomplete tasks with negative Total Float indicating late forecast.',
      descriptionAr: 'الأنشطة ذات السماح السالب التي تنذر بتأخر غير معالج.',
      formulaNote: 'TF < 0 / Incomplete tasks',
      numerator: off.length,
      denominator: incomplete.length,
      value: val,
      unit: 'percent',
      thresholdLabel: `≤ ${thresholds.negativeFloatMaxPct}%`,
      status: st,
      passed: st === 'na' ? null : st === 'pass',
      severity: 'critical',
      offendingItems: off,
    });
  }

  // 8. High Duration
  {
    const off: DcmaOffendingItem[] = [];
    for (const a of incompleteTasks) {
      if (a.durationDays > thresholds.highDurationDays) {
        off.push({
          kind: 'activity',
          activityId: a.id,
          code: a.activityCode,
          name: a.name,
          nameAr: a.nameAr,
          reasonEn: `Duration: ${a.durationDays}d > ${thresholds.highDurationDays}d`,
          reasonAr: `المدة: ${a.durationDays}ي > ${thresholds.highDurationDays}ي`,
          metricValue: `${a.durationDays}d`,
        });
      }
    }
    const val = pct(off.length, incompleteTasks.length);
    const st = statusFromMaxPct(val, thresholds.highDurationMaxPct);
    checks.push({
      id: 'high_duration',
      index: 8,
      titleEn: 'High Duration',
      titleAr: 'المدد الزمنية الطويلة (High Duration)',
      descriptionEn: `Incomplete non-milestone tasks longer than ${thresholds.highDurationDays} working days.`,
      descriptionAr: `الأنشطة التي تتجاوز مدتها الأصلية ${thresholds.highDurationDays} يوم عمل.`,
      formulaNote: `Duration > ${thresholds.highDurationDays}d / Incomplete non-milestone tasks`,
      numerator: off.length,
      denominator: incompleteTasks.length,
      value: val,
      unit: 'percent',
      thresholdLabel: `≤ ${thresholds.highDurationMaxPct}% (> ${thresholds.highDurationDays}d)`,
      status: st,
      passed: st === 'na' ? null : st === 'pass',
      severity: 'medium',
      offendingItems: off,
    });
  }

  // 9. Invalid Dates
  {
    const off: DcmaOffendingItem[] = [];
    for (const a of activities) {
      const s = schedule.activities[a.id];
      const reasonsEn: string[] = [];
      const reasonsAr: string[] = [];
      const completed = isActivityCompleted(a);
      const asIso = extractDateOnly(a.actualStart);
      const afIso = extractDateOnly(a.actualFinish);

      if (a.actualStart && !asIso) {
        reasonsEn.push(`Malformed Actual Start: "${a.actualStart}"`);
        reasonsAr.push(`صيغة بداية فعلية غير صالحة: "${a.actualStart}"`);
      } else if (asIso && parseISODate(asIso) > ddEpoch) {
        reasonsEn.push(`Actual Start ${asIso} > Data Date ${dataDate}`);
        reasonsAr.push(`البداية الفعلية ${asIso} بعد تاريخ البيانات ${dataDate}`);
      }
      if (a.actualFinish && !afIso) {
        reasonsEn.push(`Malformed Actual Finish: "${a.actualFinish}"`);
        reasonsAr.push(`صيغة نهاية فعلية غير صالحة: "${a.actualFinish}"`);
      } else if (afIso && parseISODate(afIso) > ddEpoch) {
        reasonsEn.push(`Actual Finish ${afIso} > Data Date ${dataDate}`);
        reasonsAr.push(`النهاية الفعلية ${afIso} بعد تاريخ البيانات ${dataDate}`);
      }
      if (!completed && s) {
        if (!asIso && parseISODate(s.earlyStart) < ddEpoch) {
          reasonsEn.push(`Forecast Start ${s.earlyStart} < Data Date ${dataDate}`);
          reasonsAr.push(`البداية المتوقعة ${s.earlyStart} قبل تاريخ البيانات ${dataDate}`);
        }
        if (parseISODate(s.earlyFinish) < ddEpoch) {
          reasonsEn.push(`Forecast Finish ${s.earlyFinish} < Data Date ${dataDate}`);
          reasonsAr.push(`النهاية المتوقعة ${s.earlyFinish} قبل تاريخ البيانات ${dataDate}`);
        }
      }
      if (reasonsEn.length > 0) {
        off.push({
          kind: 'activity',
          activityId: a.id,
          code: a.activityCode,
          name: a.name,
          nameAr: a.nameAr,
          reasonEn: reasonsEn.join('; '),
          reasonAr: reasonsAr.join('؛ '),
        });
      }
    }
    const passed = off.length <= thresholds.invalidDatesMaxCount;
    checks.push({
      id: 'invalid_dates',
      index: 9,
      titleEn: 'Invalid Dates',
      titleAr: 'التواريخ غير الصالحة (Invalid Dates)',
      descriptionEn: 'Actual dates after Data Date, or uncompleted forecast dates before Data Date.',
      descriptionAr: 'تواريخ فعلية بعد تاريخ البيانات أو تواريخ متوقعة غير مكتملة قبل تاريخ البيانات.',
      formulaNote: 'Count of tasks with date-vs-Data-Date conflicts',
      numerator: off.length,
      denominator: activities.length,
      value: off.length,
      unit: 'count',
      thresholdLabel: `≤ ${thresholds.invalidDatesMaxCount}`,
      status: passed ? 'pass' : 'fail',
      passed,
      severity: 'critical',
      offendingItems: off,
    });
  }

  // 10. Resources (Missing Resources / Cost Loading)
  {
    const off: DcmaOffendingItem[] = [];
    for (const a of incompleteTasks) {
      const hasAssignment = (assignCountByAct.get(a.id) ?? 0) > 0;
      const hasFixedCost = (a.fixedCost ?? 0) > 0;
      const hasExpenses = (a.expenses ?? []).some((exp) => (exp.budgetedCost ?? 0) > 0);
      if (!hasAssignment && !hasFixedCost && !hasExpenses) {
        off.push({
          kind: 'activity',
          activityId: a.id,
          code: a.activityCode,
          name: a.name,
          nameAr: a.nameAr,
          reasonEn: 'No resource assignment, fixed cost, or expense',
          reasonAr: 'بدون موارد معيّنة أو تكلفة ثابتة أو مصروفات',
        });
      }
    }
    const val = pct(off.length, incompleteTasks.length);
    const st = statusFromMaxPct(val, thresholds.missingResourcesMaxPct);
    checks.push({
      id: 'resources',
      index: 10,
      titleEn: 'Resources (Missing Loading)',
      titleAr: 'تحميل الموارد والتكاليف',
      descriptionEn: 'Incomplete non-milestone tasks without any resource assignment or fixed cost.',
      descriptionAr: 'الأنشطة غير المكتملة التي لا تحتوي على موارد معيّنة أو تكلفة ثابتة.',
      formulaNote: 'Unloaded incomplete tasks / Incomplete non-milestone tasks',
      numerator: off.length,
      denominator: incompleteTasks.length,
      value: val,
      unit: 'percent',
      thresholdLabel: `≤ ${thresholds.missingResourcesMaxPct}%`,
      status: st,
      passed: st === 'na' ? null : st === 'pass',
      severity: 'high',
      offendingItems: off,
    });
  }

  // 11. Missed Tasks (vs Active Baseline)
  {
    if (!baselineActive) {
      checks.push({
        id: 'missed_tasks',
        index: 11,
        titleEn: 'Missed Tasks (vs Baseline)',
        titleAr: 'المهام المتأخرة عن خط الأساس',
        descriptionEn: 'Tasks planned to finish on/before Data Date that missed their baseline finish.',
        descriptionAr: 'المهام المخطط انتهاؤها قبل أو في تاريخ البيانات ولم تنتهِ في موعدها.',
        formulaNote: 'Requires active baseline',
        numerator: 0,
        denominator: 0,
        value: null,
        unit: 'percent',
        thresholdLabel: `≤ ${thresholds.missedTasksMaxPct}%`,
        status: 'na',
        passed: null,
        severity: 'high',
        offendingItems: [],
      });
    } else {
      const dueTasks = activities.filter((a) => {
        const bl = baselineMap.get(a.id);
        return bl && parseISODate(bl.finishDate) <= ddEpoch;
      });
      const off: DcmaOffendingItem[] = [];
      for (const a of dueTasks) {
        const bl = baselineMap.get(a.id)!;
        const doneDateIso = isMilestoneType(getActivityP6Type(a))
          ? extractDateOnly(getMilestoneEffectiveDate(a))
          : extractDateOnly(a.actualFinish);
        const missed = !doneDateIso || parseISODate(doneDateIso) > parseISODate(bl.finishDate);
        if (missed) {
          off.push({
            kind: 'activity',
            activityId: a.id,
            code: a.activityCode,
            name: a.name,
            nameAr: a.nameAr,
            reasonEn: !doneDateIso
              ? `Not finished (BL Finish: ${bl.finishDate})`
              : `Finished late: ${doneDateIso} > BL ${bl.finishDate}`,
            reasonAr: !doneDateIso
              ? `لم يكتمل (نهاية الأساس: ${bl.finishDate})`
              : `انتهى متأخراً: ${doneDateIso} > الأساس ${bl.finishDate}`,
          });
        }
      }
      const val = pct(off.length, dueTasks.length);
      const st = statusFromMaxPct(val, thresholds.missedTasksMaxPct);
      checks.push({
        id: 'missed_tasks',
        index: 11,
        titleEn: 'Missed Tasks (vs Baseline)',
        titleAr: 'المهام المتأخرة عن خط الأساس',
        descriptionEn: 'Baseline-due tasks that remained incomplete or finished past baseline finish.',
        descriptionAr: 'المهام المستحقة حتى تاريخ البيانات التي لم تكتمل أو انتهت بعد موعد خط الأساس.',
        formulaNote: 'Missed due tasks / Baseline tasks due ≤ Data Date',
        numerator: off.length,
        denominator: dueTasks.length,
        value: val,
        unit: 'percent',
        thresholdLabel: `≤ ${thresholds.missedTasksMaxPct}%`,
        status: st,
        passed: st === 'na' ? null : st === 'pass',
        severity: 'high',
        offendingItems: off,
      });
    }
  }

  // 12. Critical Path Test (REAL non-destructive cloned CPM simulation +600d)
  const cpTest = runCriticalPathTest(bundle, schedule, calEngine, thresholds.criticalPathTestDays);
  {
    const cpOff: DcmaOffendingItem[] = [];
    if (cpTest.passed === false && cpTest.testedActivityId) {
      const tested = actById.get(cpTest.testedActivityId);
      cpOff.push({
        kind: 'activity',
        activityId: cpTest.testedActivityId,
        code: cpTest.testedActivityCode ?? '?',
        name: tested?.name ?? cpTest.testedActivityName ?? '',
        nameAr: tested?.nameAr ?? cpTest.testedActivityNameAr ?? '',
        reasonEn: cpTest.errorMessage ?? `Project finish shifted only ${cpTest.deltaWorkingDays ?? 0}d (expected ≥ ${cpTest.extensionDays}d)`,
        reasonAr: cpTest.errorMessage ?? `تحرّك تاريخ نهاية المشروع ${cpTest.deltaWorkingDays ?? 0}ي فقط (المتوقع ≥ ${cpTest.extensionDays}ي)`,
        metricValue: `${cpTest.deltaWorkingDays ?? 0}d`,
      });
    }
    checks.push({
      id: 'critical_path_test',
      index: 12,
      titleEn: `Critical Path Test (+${thresholds.criticalPathTestDays}d)`,
      titleAr: `اختبار المسار الحرج (+${thresholds.criticalPathTestDays}ي)`,
      descriptionEn: `Non-destructive CPM test adding +${thresholds.criticalPathTestDays}d to an incomplete critical task to verify finish date propagation.`,
      descriptionAr: `اختبار محاكاة CPM غير تدميري بزيادة مدة نشاط حرج بمقدار +${thresholds.criticalPathTestDays} يوم للتحقق من ترحيل نهاية المشروع.`,
      formulaNote: `Δ Project Finish ≥ +${thresholds.criticalPathTestDays} working days`,
      numerator: cpTest.deltaWorkingDays ?? 0,
      denominator: cpTest.extensionDays,
      value: cpTest.deltaWorkingDays,
      unit: 'days',
      thresholdLabel: `≥ +${thresholds.criticalPathTestDays}d`,
      status: cpTest.passed === null ? 'na' : cpTest.passed ? 'pass' : 'fail',
      passed: cpTest.passed,
      severity: 'critical',
      offendingItems: cpOff,
    });
  }

  // 13. Critical Path Length Index (CPLI)
  const cplDays = Math.max(0, calEngine.workingDaysDelta(ddEpoch, schedule.projectFinishEpoch));
  // Total float of the latest-finishing activity/milestone
  let finishFloatDays = 0;
  let bestFinishEpoch = -Infinity;
  for (const a of activities) {
    const s = schedule.activities[a.id];
    if (!s) continue;
    if (s.efEpoch > bestFinishEpoch || (s.efEpoch === bestFinishEpoch && a.nodeType === 'milestone')) {
      bestFinishEpoch = s.efEpoch;
      finishFloatDays = s.totalFloat;
    }
  }
  const cpliVal = cplDays > 0 ? (cplDays + finishFloatDays) / cplDays : null;
  const cpliStatus: 'pass' | 'fail' | 'na' =
    cpliVal === null ? 'na' : cpliVal >= thresholds.cpliMin - 1e-6 ? 'pass' : 'fail';
  checks.push({
    id: 'cpli',
    index: 13,
    titleEn: 'Critical Path Length Index (CPLI)',
    titleAr: 'مؤشر طول المسار الحرج (CPLI)',
    descriptionEn: 'Measures realism of meeting the target completion date: (CPL + TF) / CPL.',
    descriptionAr: 'يقيس واقعية تحقيق تاريخ الانتهاء المستهدف: (طول المسار الحرج المتبقي + السماح) / الطول المتبقي.',
    formulaNote: '(CPL + Finish TF) / CPL',
    numerator: cplDays + finishFloatDays,
    denominator: cplDays,
    value: cpliVal,
    unit: 'ratio',
    thresholdLabel: `≥ ${thresholds.cpliMin.toFixed(2)}`,
    status: cpliStatus,
    passed: cpliStatus === 'na' ? null : cpliStatus === 'pass',
    severity: 'high',
    offendingItems: [],
  });

  // 14. Baseline Execution Index (BEI)
  let beiActual = 0;
  let beiPlanned = 0;
  if (baselineActive) {
    for (const a of activities) {
      const bl = baselineMap.get(a.id);
      if (bl && parseISODate(bl.finishDate) <= ddEpoch) beiPlanned++;
      const doneDateIso = isMilestoneType(getActivityP6Type(a))
        ? extractDateOnly(getMilestoneEffectiveDate(a))
        : extractDateOnly(a.actualFinish);
      if (doneDateIso && parseISODate(doneDateIso) <= ddEpoch) beiActual++;
    }
  }
  const beiVal = baselineActive && beiPlanned > 0 ? beiActual / beiPlanned : null;
  const beiStatus: 'pass' | 'fail' | 'na' =
    beiVal === null ? 'na' : beiVal >= thresholds.beiMin - 1e-6 ? 'pass' : 'fail';
  checks.push({
    id: 'bei',
    index: 14,
    titleEn: 'Baseline Execution Index (BEI)',
    titleAr: 'مؤشر تنفيذ خط الأساس (BEI)',
    descriptionEn: 'Ratio of tasks actually completed by Data Date vs baseline tasks planned to complete.',
    descriptionAr: 'نسبة المهام المكتملة فعلياً حتى تاريخ البيانات إلى المخطط إكمالها في خط الأساس.',
    formulaNote: 'Actual Completed ≤ DD / Baseline Planned ≤ DD',
    numerator: beiActual,
    denominator: beiPlanned,
    value: beiVal,
    unit: 'ratio',
    thresholdLabel: `≥ ${thresholds.beiMin.toFixed(2)}`,
    status: beiStatus,
    passed: beiStatus === 'na' ? null : beiStatus === 'pass',
    severity: 'high',
    offendingItems: [],
  });

  const passedCount = checks.filter((c) => c.status === 'pass').length;
  const failedCount = checks.filter((c) => c.status === 'fail').length;
  const naCount = checks.filter((c) => c.status === 'na').length;
  const applicable = passedCount + failedCount;
  const overallScore = applicable > 0 ? Math.round((passedCount / applicable) * 100) : 0;

  return {
    projectCode: project.code,
    projectName: project.name,
    projectNameAr: project.nameAr,
    dataDate,
    activeBaselineName,
    activeBaselineNameAr,
    baselineActive,
    thresholds,
    checks,
    overallScore,
    passedCount,
    failedCount,
    naCount,
    criticalPathTest: cpTest,
    cpliDetails: { cplDays, finishFloatDays, value: cpliVal },
    beiDetails: { actualCompleted: beiActual, baselinePlanned: beiPlanned, value: beiVal },
  };
}

function runCriticalPathTest(
  bundle: ProjectBundle,
  baseSchedule: ScheduleResult,
  calEngine: CalendarEngine,
  extensionDays: number,
): CriticalPathTestDetails {
  const candidates = bundle.activities
    .filter(
      (a) =>
        !a.actualFinish &&
        !isMilestoneType(getActivityP6Type(a)) &&
        !isSummaryOrEffortActivity(a) &&
        baseSchedule.activities[a.id]?.isCritical,
    )
    .sort((a, b) => (baseSchedule.activities[a.id]!.esEpoch) - (baseSchedule.activities[b.id]!.esEpoch));

  const fallback =
    candidates[0] ??
    bundle.activities
      .filter(
        (a) =>
          !a.actualFinish &&
          !isMilestoneType(getActivityP6Type(a)) &&
          !isSummaryOrEffortActivity(a),
      )
      .sort((a, b) => (baseSchedule.activities[a.id]?.totalFloat ?? 999) - (baseSchedule.activities[b.id]?.totalFloat ?? 999))[0];

  if (!fallback) {
    return {
      testedActivityId: null,
      testedActivityCode: null,
      testedActivityName: null,
      testedActivityNameAr: null,
      extensionDays,
      originalFinish: baseSchedule.projectFinish,
      simulatedFinish: null,
      deltaWorkingDays: null,
      passed: null,
    };
  }

  // Deep-clone only activities array for non-destructive simulation
  const clonedActivities = bundle.activities.map((a) => {
    if (a.id !== fallback.id) return a;
    return {
      ...a,
      durationDays: a.durationDays + extensionDays,
      remainingDurationDays:
        a.remainingDurationDays !== undefined
          ? a.remainingDurationDays + extensionDays
          : undefined,
    };
  });

  const simResult = computeSchedule({
    project: bundle.project,
    calendars: bundle.calendars,
    wbsNodes: bundle.wbsNodes,
    activities: clonedActivities,
    dependencies: bundle.dependencies,
    resources: bundle.resources,
    assignments: bundle.assignments,
    exchangeRates: bundle.exchangeRates,
  });

  if (!simResult.ok) {
    return {
      testedActivityId: fallback.id,
      testedActivityCode: fallback.activityCode,
      testedActivityName: fallback.name,
      testedActivityNameAr: fallback.nameAr,
      extensionDays,
      originalFinish: baseSchedule.projectFinish,
      simulatedFinish: null,
      deltaWorkingDays: null,
      passed: false,
      errorMessage: simResult.error.message,
    };
  }

  const deltaWorkingDays = calEngine.workingDaysDelta(
    baseSchedule.projectFinishEpoch,
    simResult.projectFinishEpoch,
  );
  const passed = deltaWorkingDays >= extensionDays;

  return {
    testedActivityId: fallback.id,
    testedActivityCode: fallback.activityCode,
    testedActivityName: fallback.name,
    testedActivityNameAr: fallback.nameAr,
    extensionDays,
    originalFinish: baseSchedule.projectFinish,
    simulatedFinish: simResult.projectFinish,
    deltaWorkingDays,
    passed,
  };
}
