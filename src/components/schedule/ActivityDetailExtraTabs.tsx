import { useState } from 'react';
import { Plus, Star, Trash2 } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { RESOURCE_CURVES } from '@/engine/resourceCurves';
import { formatDateWithTime } from '@/engine/dateFormat';
import { CalendarEngine } from '@/engine/calendar';
import { parseISODate } from '@/engine/dateUtils';
import type {
  Activity,
  ActivityExpense,
  ActivityExpenseCategory,
  ActivityNotebookEntry,
  ConstraintType,
  NotebookTopic,
  ResourceCurveId,
} from '@/types/domain';
import type { ScheduledActivity } from '@/types/schedule';
import {
  EXPENSE_CATEGORIES,
  NOTEBOOK_TOPICS,
  computeActivityCostBreakdown,
  computeActivityDurationSummary,
  computeActivityExpensesSummary,
  computeActivityLaborUnits,
} from '@/utils/activityDetails';
import { getActivityDurationType, getActivityP6Type, isMilestoneType, recalculateDurationUnits } from '@/utils/activityTypes';
import {
  P6_CONSTRAINT_OPTIONS,
  constraintRequiresDate,
  getActivityConstraintPair,
  isHardConstraint,
  isMandatoryConstraint,
  normalizeConstraintType,
  validateConstraintPair,
} from '@/utils/constraints';

interface SharedTabProps {
  activity: Activity;
  scheduled?: ScheduledActivity;
  isAr: boolean;
}

function fmtMoney(val: number, currency: string): string {
  return `${val.toLocaleString(undefined, { maximumFractionDigits: 0 })} ${currency}`;
}

// ─────────────────────────────────────────────────────────────────────────
// 2. STATUS TAB (Matching Primavera P6 Status Sheet)
// ─────────────────────────────────────────────────────────────────────────
export function StatusTabPanel({ activity, scheduled, isAr }: SharedTabProps) {
  const { timeDisplayMode } = useUIStore();
  const {
    project,
    calendars,
    resources,
    assignments,
    updateActivity,
  } = useProjectStore();

  const [actualDateError, setActualDateError] = useState<string | null>(null);
  const dataDate = project?.dataDate ?? '';
  const p6Type = getActivityP6Type(activity);
  const isStartMile = p6Type === 'TT_Mile';
  const isFinishMile = p6Type === 'TT_FinMile';
  const isMilestone = isMilestoneType(p6Type);
  const isStarted = isStartMile
    ? Boolean(activity.actualStart)
    : Boolean(activity.actualStart) || Boolean(activity.actualFinish);
  const isFinished = isFinishMile
    ? Boolean(activity.actualFinish)
    : Boolean(activity.actualFinish);

  const durSum = computeActivityDurationSummary(activity);
  const laborUnits = computeActivityLaborUnits(activity.id, assignments, resources);
  const actCalObj =
    calendars.find((c) => c.id === (activity.calendarId ?? project?.defaultCalendarId)) ??
    calendars[0];
  const actCalEng = actCalObj ? new CalendarEngine(actCalObj) : undefined;
  const { primaryType, primaryDate, secondaryType, secondaryDate } =
    getActivityConstraintPair(activity);
  const cstrPairValidation = validateConstraintPair(primaryType, secondaryType);
  const cstrPairWarning = cstrPairValidation.ok
    ? null
    : isAr
      ? cstrPairValidation.warningAr
      : cstrPairValidation.warningEn;
  const hasMandatory =
    isMandatoryConstraint(primaryType) || isMandatoryConstraint(secondaryType);
  const hasHard = isHardConstraint(primaryType) || isHardConstraint(secondaryType);

  const handleToggleStarted = async (checked: boolean) => {
    setActualDateError(null);
    if (!checked) {
      await updateActivity(activity.id, {
        actualStart: undefined,
        actualFinish: undefined,
        durationPercentComplete: 0,
        physicalPercentComplete: 0,
        remainingDurationDays: isMilestone ? 0 : activity.durationDays,
      });
    } else if (isStartMile) {
      const start = scheduled?.earlyStart ?? dataDate;
      await updateActivity(activity.id, {
        actualStart: start,
        actualFinish: undefined,
        durationPercentComplete: 100,
        physicalPercentComplete: 100,
        remainingDurationDays: 0,
      });
    } else {
      const start = scheduled?.earlyStart ?? dataDate;
      await updateActivity(activity.id, {
        actualStart: start,
        durationPercentComplete: Math.max(10, activity.durationPercentComplete || 0),
        remainingDurationDays:
          isMilestone ? 0 : Math.max(1, activity.remainingDurationDays ?? activity.durationDays),
      });
    }
  };

  const handleToggleFinished = async (checked: boolean) => {
    setActualDateError(null);
    if (!checked) {
      if (isFinishMile) {
        await updateActivity(activity.id, {
          actualStart: undefined,
          actualFinish: undefined,
          durationPercentComplete: 0,
          physicalPercentComplete: 0,
          remainingDurationDays: 0,
        });
      } else {
        await updateActivity(activity.id, {
          actualFinish: undefined,
          durationPercentComplete: activity.durationPercentComplete >= 100 ? 50 : activity.durationPercentComplete,
          physicalPercentComplete: activity.physicalPercentComplete >= 100 ? 50 : activity.physicalPercentComplete,
          remainingDurationDays: isMilestone ? 0 : Math.max(1, Math.round(activity.durationDays * 0.5)),
        });
      }
    } else if (isFinishMile) {
      const finish = scheduled?.earlyFinish ?? dataDate;
      await updateActivity(activity.id, {
        actualStart: undefined,
        actualFinish: finish,
        durationPercentComplete: 100,
        physicalPercentComplete: 100,
        remainingDurationDays: 0,
      });
    } else {
      const start = activity.actualStart ?? scheduled?.earlyStart ?? dataDate;
      const finish = scheduled?.earlyFinish ?? dataDate;
      await updateActivity(activity.id, {
        actualStart: start,
        actualFinish: finish >= start ? finish : start,
        durationPercentComplete: 100,
        physicalPercentComplete: 100,
        remainingDurationDays: 0,
      });
    }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
      {/* Duration Card */}
      <div className="p-3 rounded-lg border border-app-border bg-app-surface-alt/50 space-y-2">
        <div className="text-[11px] font-bold text-text-secondary uppercase tracking-wide">
          {isAr ? 'المدة (أيام)' : 'Duration (days)'}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-0.5">
            <span className="text-[10px] text-text-muted">{isAr ? 'الأصلية' : 'Original'}</span>
            <input
              type="number"
              min={0}
              disabled={isMilestone}
              value={durSum.original}
              onChange={(e) => {
                const dur = Math.max(0, Math.round(Number(e.target.value) || 0));
                void updateActivity(activity.id, {
                  durationDays: dur,
                  ...(!activity.actualStart && !activity.actualFinish
                    ? { remainingDurationDays: dur }
                    : {}),
                });
              }}
              className="w-full h-7 px-2 rounded border border-app-border-strong bg-app-surface font-mono"
            />
          </label>
          <div className="space-y-0.5">
            <span className="text-[10px] text-text-muted">{isAr ? 'الفعلية' : 'Actual'}</span>
            <div className="h-7 px-2 flex items-center rounded border border-app-border bg-app-surface/70 font-mono text-text-secondary">
              {durSum.actual}
            </div>
          </div>
          <label className="space-y-0.5">
            <span className="text-[10px] text-text-muted">{isAr ? 'المتبقية' : 'Remaining'}</span>
            <input
              type="number"
              min={0}
              disabled={isMilestone || isFinished}
              value={durSum.remaining}
              onChange={(e) => {
                const rem = Math.max(0, Math.round(Number(e.target.value) || 0));
                void updateActivity(activity.id, { remainingDurationDays: rem });
              }}
              className="w-full h-7 px-2 rounded border border-app-border-strong bg-app-surface font-mono disabled:opacity-60"
            />
          </label>
          <div className="space-y-0.5">
            <span className="text-[10px] text-text-muted">{isAr ? 'عند الإكمال' : 'At Complete'}</span>
            <div className="h-7 px-2 flex items-center rounded border border-app-border bg-app-surface/70 font-mono font-bold text-text-primary">
              {durSum.atComplete}
            </div>
          </div>
        </div>
        {scheduled && (
          <div className="pt-1.5 border-t border-app-border flex items-center justify-between text-[11px] font-mono">
            <span className={scheduled.totalFloat < 0 ? 'text-rose-500 font-bold' : 'text-text-secondary'}>
              TF: {scheduled.totalFloat}d
            </span>
            <span className="text-text-secondary">FF: {scheduled.freeFloat}d</span>
          </div>
        )}
      </div>

      {/* Status Card */}
      <div className="p-3 rounded-lg border border-app-border bg-app-surface-alt/50 space-y-2">
        <div className="text-[11px] font-bold text-text-secondary uppercase tracking-wide">
          {isAr ? 'الحالة والتواريخ الفعلية' : 'Status & Actuals'}
        </div>
        <div className="space-y-1.5">
          {!isFinishMile ? (
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={isStarted}
                data-testid="status-started-checkbox"
                onChange={(e) => void handleToggleStarted(e.target.checked)}
                className="rounded border-app-border-strong"
              />
              <span className="w-16 text-[11px] text-text-secondary">{isAr ? 'بدأ' : 'Started'}</span>
              <input
                type="date"
                data-testid={isStartMile ? 'milestone-actual-start' : 'status-actual-start'}
                disabled={!isStarted}
                value={activity.actualStart ?? ''}
                onChange={(e) => {
                  const nextAS = e.target.value || undefined;
                  if (isStartMile) {
                    setActualDateError(null);
                    void updateActivity(activity.id, nextAS
                      ? {
                          actualStart: nextAS,
                          actualFinish: undefined,
                          durationPercentComplete: 100,
                          physicalPercentComplete: 100,
                          remainingDurationDays: 0,
                        }
                      : {
                          actualStart: undefined,
                          actualFinish: undefined,
                          durationPercentComplete: 0,
                          physicalPercentComplete: 0,
                          remainingDurationDays: 0,
                        });
                    return;
                  }
                  if (nextAS && activity.actualFinish && activity.actualFinish < nextAS) {
                    setActualDateError(isAr ? 'البداية الفعلية بعد النهاية!' : 'AS cannot be after AF');
                    return;
                  }
                  setActualDateError(null);
                  void updateActivity(activity.id, { actualStart: nextAS });
                }}
                className="flex-1 min-w-0 h-7 px-1.5 rounded border border-app-border-strong bg-app-surface font-mono text-[11px] disabled:opacity-50"
              />
            </div>
          ) : (
            <div className="px-2 py-1.5 rounded border border-dashed border-app-border bg-app-surface/60 text-[10.5px] text-text-muted">
              {isAr
                ? 'يكتمل معلم النهاية فور إدخال النهاية الفعلية (لا يتطلب بداية فعلية).'
                : 'Finish Milestone completes upon Actual Finish.'}
            </div>
          )}

          {!isStartMile ? (
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={isFinished}
                data-testid="status-finished-checkbox"
                onChange={(e) => void handleToggleFinished(e.target.checked)}
                className="rounded border-app-border-strong"
              />
              <span className="w-16 text-[11px] text-text-secondary">{isAr ? 'انتهى' : 'Finished'}</span>
              <input
                type="date"
                data-testid={isFinishMile ? 'milestone-actual-finish' : 'status-actual-finish'}
                disabled={!isFinished}
                value={activity.actualFinish ?? ''}
                onChange={(e) => {
                  const nextAF = e.target.value || undefined;
                  if (isFinishMile) {
                    setActualDateError(null);
                    void updateActivity(activity.id, nextAF
                      ? {
                          actualStart: undefined,
                          actualFinish: nextAF,
                          durationPercentComplete: 100,
                          physicalPercentComplete: 100,
                          remainingDurationDays: 0,
                        }
                      : {
                          actualStart: undefined,
                          actualFinish: undefined,
                          durationPercentComplete: 0,
                          physicalPercentComplete: 0,
                          remainingDurationDays: 0,
                        });
                    return;
                  }
                  if (nextAF && activity.actualStart && nextAF < activity.actualStart) {
                    setActualDateError(isAr ? 'النهاية الفعلية قبل البداية!' : 'AF cannot be before AS');
                    return;
                  }
                  setActualDateError(null);
                  void updateActivity(activity.id, {
                    actualFinish: nextAF,
                    ...(nextAF ? { remainingDurationDays: 0, durationPercentComplete: 100, physicalPercentComplete: 100 } : {}),
                  });
                }}
                className="flex-1 min-w-0 h-7 px-1.5 rounded border border-app-border-strong bg-app-surface font-mono text-[11px] disabled:opacity-50"
              />
            </div>
          ) : (
            <div className="px-2 py-1.5 rounded border border-dashed border-app-border bg-app-surface/60 text-[10.5px] text-text-muted">
              {isAr
                ? 'يكتمل معلم البداية فور إدخال البداية الفعلية (لا يتطلب نهاية فعلية).'
                : 'Start Milestone completes upon Actual Start.'}
            </div>
          )}

          {actualDateError && <p className="text-[10px] text-rose-500">{actualDateError}</p>}
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <label className="space-y-0.5">
              <span className="text-[10px] text-text-muted">{isAr ? 'نسبة المدة %' : 'Duration %'}</span>
              <input
                type="number"
                min={0}
                max={100}
                disabled={isMilestone}
                value={activity.durationPercentComplete}
                onChange={(e) =>
                  void updateActivity(activity.id, {
                    durationPercentComplete: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                  })
                }
                className="w-full h-7 px-2 rounded border border-app-border-strong bg-app-surface font-mono text-[11px] disabled:opacity-60"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-text-muted">{isAr ? 'النهاية المتوقعة' : 'Expected Finish'}</span>
              <input
                type="date"
                value={activity.expectedFinish ?? ''}
                onChange={(e) =>
                  void updateActivity(activity.id, { expectedFinish: e.target.value || undefined })
                }
                className="w-full h-7 px-1.5 rounded border border-app-border-strong bg-app-surface font-mono text-[11px]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-text-muted">{isAr ? 'تعليق (Suspend)' : 'Suspend'}</span>
              <input
                type="date"
                value={activity.suspendDate ?? ''}
                onChange={(e) =>
                  void updateActivity(activity.id, { suspendDate: e.target.value || undefined })
                }
                className="w-full h-7 px-1.5 rounded border border-app-border-strong bg-app-surface font-mono text-[11px]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-text-muted">{isAr ? 'استئناف (Resume)' : 'Resume'}</span>
              <input
                type="date"
                value={activity.resumeDate ?? ''}
                onChange={(e) =>
                  void updateActivity(activity.id, { resumeDate: e.target.value || undefined })
                }
                className="w-full h-7 px-1.5 rounded border border-app-border-strong bg-app-surface font-mono text-[11px]"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Constraints + Labor Units Column */}
      <div className="space-y-2.5">
        <div className="p-3 rounded-lg border border-app-border bg-app-surface-alt/50 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-text-secondary uppercase tracking-wide">
              {isAr ? 'القيود (P6)' : 'Constraints (P6)'}
            </span>
            {hasHard && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 font-bold">
                {hasMandatory ? 'MANDATORY' : 'HARD'}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <select
              value={primaryType}
              onChange={(e) => {
                const next = normalizeConstraintType(e.target.value) as ConstraintType;
                void updateActivity(activity.id, {
                  constraintType: next,
                  constraintDate: constraintRequiresDate(next) ? primaryDate ?? scheduled?.earlyStart : undefined,
                });
              }}
              className="h-7 px-1.5 rounded border border-app-border-strong bg-app-surface text-[11px]"
            >
              {P6_CONSTRAINT_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {isAr ? o.labelAr : o.labelEn}
                </option>
              ))}
            </select>
            <input
              type="date"
              disabled={!constraintRequiresDate(primaryType)}
              value={constraintRequiresDate(primaryType) ? (primaryDate ?? '') : ''}
              onChange={(e) =>
                void updateActivity(activity.id, { constraintDate: e.target.value || undefined })
              }
              className="h-7 px-1.5 rounded border border-app-border-strong bg-app-surface font-mono text-[11px] disabled:opacity-40"
            />
            <select
              value={secondaryType}
              onChange={(e) => {
                const next = normalizeConstraintType(e.target.value);
                void updateActivity(activity.id, {
                  secondaryConstraintType: next === 'NONE' ? undefined : next,
                  secondaryConstraintDate: constraintRequiresDate(next)
                    ? (secondaryDate ?? scheduled?.earlyFinish)
                    : undefined,
                });
              }}
              className="h-7 px-1.5 rounded border border-app-border-strong bg-app-surface text-[11px]"
            >
              {P6_CONSTRAINT_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {isAr ? o.labelAr : o.labelEn}
                </option>
              ))}
            </select>
            <input
              type="date"
              disabled={!constraintRequiresDate(secondaryType)}
              value={constraintRequiresDate(secondaryType) ? (secondaryDate ?? '') : ''}
              onChange={(e) =>
                void updateActivity(activity.id, { secondaryConstraintDate: e.target.value || undefined })
              }
              className="h-7 px-1.5 rounded border border-app-border-strong bg-app-surface font-mono text-[11px] disabled:opacity-40"
            />
          </div>
          {cstrPairWarning && <p className="text-[10px] text-amber-600">{cstrPairWarning}</p>}
        </div>

        {/* Labor Units Card */}
        <div className="p-2.5 rounded-lg border border-app-border bg-app-surface-alt/50">
          <div className="text-[10px] font-bold text-text-secondary uppercase tracking-wide mb-1.5">
            {isAr ? 'وحدات العمالة (Labor Units)' : 'Labor Units'}
          </div>
          <div className="grid grid-cols-4 gap-1.5 text-center font-mono">
            <div>
              <div className="text-[9px] text-text-muted">{isAr ? 'مخطط' : 'Budget'}</div>
              <div className="text-[11px] font-bold">{laborUnits.budgeted}</div>
            </div>
            <div>
              <div className="text-[9px] text-text-muted">{isAr ? 'فعلي' : 'Actual'}</div>
              <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">{laborUnits.actual}</div>
            </div>
            <div>
              <div className="text-[9px] text-text-muted">{isAr ? 'متبقي' : 'Remain'}</div>
              <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400">{laborUnits.remaining}</div>
            </div>
            <div>
              <div className="text-[9px] text-text-muted">{isAr ? 'إكمال' : 'At Comp'}</div>
              <div className="text-[11px] font-bold">{laborUnits.atComplete}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Scheduled ES/EF/LS/LF quick bar */}
      {scheduled && (
        <div className="md:col-span-3 px-3 py-1.5 rounded border border-app-border bg-app-surface-alt/30 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <span>
            ES: <b>{formatDateWithTime(scheduled.earlyStart, 'start', timeDisplayMode, actCalEng)}</b>
          </span>
          <span>
            EF: <b>{formatDateWithTime(scheduled.earlyFinish, 'finish', timeDisplayMode, actCalEng)}</b>
          </span>
          <span>
            LS: <b>{formatDateWithTime(scheduled.lateStart, 'start', timeDisplayMode, actCalEng)}</b>
          </span>
          <span>
            LF: <b>{formatDateWithTime(scheduled.lateFinish, 'finish', timeDisplayMode, actCalEng)}</b>
          </span>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// 4. RESOURCES TAB (Assign/Remove + Inline Units/Curve + Primary Toggle)
// ─────────────────────────────────────────────────────────────────────────
export function ResourcesTabPanel({ activity, isAr }: SharedTabProps) {
  const {
    project,
    resources,
    assignments,
    upsertAssignment,
    deleteAssignment,
    updateActivity,
  } = useProjectStore();

  const [newResId, setNewResId] = useState('');
  const actAsgs = assignments.filter((a) => a.activityId === activity.id);
  const resMap = new Map(resources.map((r) => [r.id, r]));
  const assignedIds = new Set(actAsgs.map((a) => a.resourceId));
  const availableResources = resources.filter((r) => !assignedIds.has(r.id));

  const handleAdd = async () => {
    if (!newResId || !project) return;
    const dur = Math.max(1, activity.durationDays || 1);
    const id = `asg-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    await upsertAssignment({
      id,
      projectId: project.id,
      activityId: activity.id,
      resourceId: newResId,
      plannedUnits: dur,
      actualUnits: 0,
      remainingUnits: dur,
      curveId: 'linear',
    });
    if (!activity.primaryResourceId) {
      await updateActivity(activity.id, { primaryResourceId: newResId });
    }
    setNewResId('');
  };

  const handleUnitsChange = async (
    asgId: string,
    field: 'plannedUnits' | 'actualUnits' | 'remainingUnits',
    rawVal: number,
  ) => {
    const asg = actAsgs.find((a) => a.id === asgId);
    if (!asg) return;
    const val = Math.max(0, Number.isFinite(rawVal) ? rawVal : 0);
    let nextPlanned = asg.plannedUnits;
    let nextActual = asg.actualUnits;
    let nextRemaining = asg.remainingUnits;
    let nextDur = activity.durationDays;

    if (field === 'plannedUnits') {
      nextPlanned = val;
      nextRemaining = Math.max(0, val - nextActual);
      const calc = recalculateDurationUnits({
        durationType: getActivityDurationType(activity),
        changedField: 'units',
        durationDays: Math.max(1, activity.durationDays || 1),
        units: val,
        unitsPerDay: activity.durationDays > 0 ? asg.plannedUnits / activity.durationDays : 1,
      });
      if (getActivityDurationType(activity) === 'DT_FixedRate' && calc.durationDays > 0) {
        nextDur = Math.max(1, Math.round(calc.durationDays));
      }
    } else if (field === 'actualUnits') {
      nextActual = val;
      nextRemaining = Math.max(0, nextPlanned - val);
    } else {
      nextRemaining = val;
    }

    await upsertAssignment({
      ...asg,
      plannedUnits: nextPlanned,
      actualUnits: nextActual,
      remainingUnits: nextRemaining,
    });
    if (nextDur !== activity.durationDays && activity.nodeType !== 'milestone') {
      await updateActivity(activity.id, { durationDays: nextDur });
    }
  };

  return (
    <div className="space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={newResId}
          onChange={(e) => setNewResId(e.target.value)}
          className="flex-1 min-w-[200px] h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
        >
          <option value="">
            {isAr ? '— اختر مورداً لتعيينه —' : '— Select resource to assign —'}
          </option>
          {availableResources.map((r) => (
            <option key={r.id} value={r.id}>
              [{r.code}] {isAr ? r.nameAr : r.name} ({r.type})
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!newResId}
          onClick={() => void handleAdd()}
          className="h-8 px-3 rounded bg-brand text-white font-semibold flex items-center gap-1 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          {isAr ? 'تعيين مورد' : 'Assign'}
        </button>
      </div>

      {actAsgs.length === 0 ? (
        <div className="p-4 text-center text-text-muted border border-dashed border-app-border rounded-lg">
          {isAr ? 'لا توجد موارد معيّنة لهذا النشاط.' : 'No resources assigned to this activity.'}
        </div>
      ) : (
        <div className="overflow-x-auto border border-app-border rounded-lg">
          <table className="w-full text-[11px]">
            <thead className="bg-app-surface-alt text-text-secondary border-b border-app-border">
              <tr>
                <th className="px-2 py-1.5 text-start">{isAr ? 'المورد' : 'Resource'}</th>
                <th className="px-2 py-1.5 text-center">{isAr ? 'أساسي' : 'Primary'}</th>
                <th className="px-2 py-1.5 text-center">{isAr ? 'مخطط' : 'Budgeted'}</th>
                <th className="px-2 py-1.5 text-center">{isAr ? 'فعلي' : 'Actual'}</th>
                <th className="px-2 py-1.5 text-center">{isAr ? 'متبقي' : 'Remaining'}</th>
                <th className="px-2 py-1.5 text-start">{isAr ? 'المنحنى' : 'Curve'}</th>
                <th className="px-2 py-1.5 w-8"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {actAsgs.map((asg) => {
                const res = resMap.get(asg.resourceId);
                const isPrimary =
                  activity.primaryResourceId === asg.resourceId ||
                  (!activity.primaryResourceId && actAsgs[0]?.id === asg.id);
                return (
                  <tr key={asg.id} className="hover:bg-app-surface-alt/40">
                    <td className="px-2 py-1 font-medium">
                      <span className="font-mono text-text-muted me-1">{res?.code ?? '?'}</span>
                      {res ? (isAr ? res.nameAr : res.name) : asg.resourceId}
                    </td>
                    <td className="px-2 py-1 text-center">
                      <button
                        type="button"
                        onClick={() => void updateActivity(activity.id, { primaryResourceId: asg.resourceId })}
                        className={isPrimary ? 'text-amber-500' : 'text-text-muted hover:text-amber-400'}
                        title={isAr ? 'تعيين كمورد أساسي' : 'Set as Primary Resource'}
                      >
                        <Star className={`h-3.5 w-3.5 inline ${isPrimary ? 'fill-amber-400' : ''}`} />
                      </button>
                    </td>
                    <td className="px-1 py-1 text-center">
                      <input
                        type="number"
                        min={0}
                        value={asg.plannedUnits}
                        onChange={(e) => void handleUnitsChange(asg.id, 'plannedUnits', Number(e.target.value))}
                        className="w-16 h-6 px-1 text-center rounded border border-app-border bg-app-surface font-mono"
                      />
                    </td>
                    <td className="px-1 py-1 text-center">
                      <input
                        type="number"
                        min={0}
                        value={asg.actualUnits}
                        onChange={(e) => void handleUnitsChange(asg.id, 'actualUnits', Number(e.target.value))}
                        className="w-16 h-6 px-1 text-center rounded border border-app-border bg-app-surface font-mono"
                      />
                    </td>
                    <td className="px-1 py-1 text-center">
                      <input
                        type="number"
                        min={0}
                        value={asg.remainingUnits}
                        onChange={(e) => void handleUnitsChange(asg.id, 'remainingUnits', Number(e.target.value))}
                        className="w-16 h-6 px-1 text-center rounded border border-app-border bg-app-surface font-mono"
                      />
                    </td>
                    <td className="px-1 py-1">
                      <select
                        value={asg.curveId ?? 'linear'}
                        onChange={(e) =>
                          void upsertAssignment({
                            ...asg,
                            curveId: e.target.value as ResourceCurveId,
                          })
                        }
                        className="h-6 px-1 rounded border border-app-border bg-app-surface text-[10px]"
                      >
                        {RESOURCE_CURVES.map((c) => (
                          <option key={c.id} value={c.id}>
                            {isAr ? c.labelAr : c.labelEn}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-1 text-center">
                      <button
                        type="button"
                        onClick={() => void deleteAssignment(asg.id)}
                        className="text-text-muted hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// 5. EXPENSES TAB (Non-labor costs)
// ─────────────────────────────────────────────────────────────────────────
export function ExpensesTabPanel({ activity, isAr }: SharedTabProps) {
  const { project, updateActivity } = useProjectStore();
  const baseCurrency = project?.baseCurrency ?? 'EGP';
  const expenses = activity.expenses ?? [];
  const summary = computeActivityExpensesSummary(expenses);

  const addExpense = async () => {
    const next: ActivityExpense = {
      id: `exp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: isAr ? 'مصروف جديد' : 'New Expense',
      category: 'other',
      budgetedCost: 0,
      actualCost: 0,
      remainingCost: 0,
    };
    await updateActivity(activity.id, { expenses: [...expenses, next] });
  };

  const updateExpense = async (id: string, patch: Partial<ActivityExpense>) => {
    const next = expenses.map((e) => (e.id === id ? { ...e, ...patch } : e));
    await updateActivity(activity.id, { expenses: next });
  };

  const removeExpense = async (id: string) => {
    await updateActivity(activity.id, { expenses: expenses.filter((e) => e.id !== id) });
  };

  return (
    <div className="space-y-2.5 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-text-secondary">
          {isAr ? `المصروفات غير العمالية (${summary.count})` : `Non-Labor Expenses (${summary.count})`}
        </span>
        <button
          type="button"
          onClick={() => void addExpense()}
          className="h-7 px-2.5 rounded bg-brand text-white font-semibold flex items-center gap-1"
        >
          <Plus className="h-3.5 w-3.5" />
          {isAr ? 'إضافة مصروف' : 'Add Expense'}
        </button>
      </div>

      {expenses.length === 0 ? (
        <div className="p-4 text-center text-text-muted border border-dashed border-app-border rounded-lg">
          {isAr ? 'لا توجد مصروفات مسجلة لهذا النشاط.' : 'No expenses recorded for this activity.'}
        </div>
      ) : (
        <div className="overflow-x-auto border border-app-border rounded-lg">
          <table className="w-full text-[11px]">
            <thead className="bg-app-surface-alt text-text-secondary border-b border-app-border">
              <tr>
                <th className="px-2 py-1.5 text-start">{isAr ? 'البند' : 'Name'}</th>
                <th className="px-2 py-1.5 text-start">{isAr ? 'الفئة' : 'Category'}</th>
                <th className="px-2 py-1.5 text-end">{isAr ? 'مخطط' : 'Budgeted'}</th>
                <th className="px-2 py-1.5 text-end">{isAr ? 'فعلي' : 'Actual'}</th>
                <th className="px-2 py-1.5 text-end">{isAr ? 'متبقي' : 'Remaining'}</th>
                <th className="px-2 py-1.5 w-8"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {expenses.map((exp) => (
                <tr key={exp.id}>
                  <td className="px-1.5 py-1">
                    <input
                      type="text"
                      value={exp.name}
                      onChange={(e) => void updateExpense(exp.id, { name: e.target.value })}
                      className="w-full h-6 px-1.5 rounded border border-app-border bg-app-surface"
                    />
                  </td>
                  <td className="px-1.5 py-1">
                    <select
                      value={exp.category}
                      onChange={(e) =>
                        void updateExpense(exp.id, { category: e.target.value as ActivityExpenseCategory })
                      }
                      className="h-6 px-1 rounded border border-app-border bg-app-surface"
                    >
                      {EXPENSE_CATEGORIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {isAr ? c.labelAr : c.labelEn}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1.5 py-1">
                    <input
                      type="number"
                      min={0}
                      value={exp.budgetedCost}
                      onChange={(e) => {
                        const b = Math.max(0, Number(e.target.value) || 0);
                        void updateExpense(exp.id, {
                          budgetedCost: b,
                          remainingCost: Math.max(0, b - exp.actualCost),
                        });
                      }}
                      className="w-20 h-6 px-1 text-end rounded border border-app-border bg-app-surface font-mono"
                    />
                  </td>
                  <td className="px-1.5 py-1">
                    <input
                      type="number"
                      min={0}
                      value={exp.actualCost}
                      onChange={(e) => {
                        const a = Math.max(0, Number(e.target.value) || 0);
                        void updateExpense(exp.id, {
                          actualCost: a,
                          remainingCost: Math.max(0, exp.budgetedCost - a),
                        });
                      }}
                      className="w-20 h-6 px-1 text-end rounded border border-app-border bg-app-surface font-mono"
                    />
                  </td>
                  <td className="px-1.5 py-1">
                    <input
                      type="number"
                      min={0}
                      value={exp.remainingCost}
                      onChange={(e) =>
                        void updateExpense(exp.id, { remainingCost: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-20 h-6 px-1 text-end rounded border border-app-border bg-app-surface font-mono"
                    />
                  </td>
                  <td className="px-1.5 py-1 text-center">
                    <button
                      type="button"
                      onClick={() => void removeExpense(exp.id)}
                      className="text-text-muted hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-app-surface-alt border-t border-app-border font-mono font-bold">
              <tr>
                <td colSpan={2} className="px-2 py-1.5 text-start">
                  {isAr ? 'الإجمالي' : 'Total'}
                </td>
                <td className="px-2 py-1.5 text-end">{fmtMoney(summary.budgetedCost, baseCurrency)}</td>
                <td className="px-2 py-1.5 text-end">{fmtMoney(summary.actualCost, baseCurrency)}</td>
                <td className="px-2 py-1.5 text-end">{fmtMoney(summary.remainingCost, baseCurrency)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// 6. CODES TAB (Assign / Clear P6 Activity Codes)
// ─────────────────────────────────────────────────────────────────────────
export function CodesTabPanel({ activity, isAr }: SharedTabProps) {
  const { activityCodeTypes, activityCodeValues, assignActivityCode } = useProjectStore();

  if (activityCodeTypes.length === 0) {
    return (
      <div className="p-4 text-center text-xs text-text-muted border border-dashed border-app-border rounded-lg">
        {isAr
          ? 'لا توجد أنواع أكواد معرّفة للمشروع. أضفها من زر Activity Codes.'
          : 'No Activity Code types defined for this project yet.'}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
      {activityCodeTypes.map((ct) => {
        const values = activityCodeValues
          .filter((v) => v.codeTypeId === ct.id)
          .sort((a, b) => a.order - b.order);
        const currentValId = activity.codeValues?.[ct.id] ?? '';
        return (
          <label
            key={ct.id}
            className="p-2.5 rounded-lg border border-app-border bg-app-surface-alt/40 space-y-1"
          >
            <span className="font-semibold text-text-secondary">
              {isAr ? ct.nameAr : ct.name}
            </span>
            <select
              value={currentValId}
              onChange={(e) =>
                void assignActivityCode(activity.id, ct.id, e.target.value || null)
              }
              className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface"
            >
              <option value="">{isAr ? '— غير محدد —' : '— None —'}</option>
              {values.map((v) => (
                <option key={v.id} value={v.id}>
                  [{v.code}] {isAr ? v.nameAr : v.name}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// 8. NOTEBOOK TAB (Timestamped topic-categorized notes)
// ─────────────────────────────────────────────────────────────────────────
export function NotebookTabPanel({ activity, isAr }: SharedTabProps) {
  const { updateActivity } = useProjectStore();
  const [topic, setTopic] = useState<NotebookTopic>('general');
  const [draft, setDraft] = useState('');
  const entries = activity.notebookEntries ?? [];

  const handleAdd = async () => {
    const content = draft.trim();
    if (!content) return;
    const entry: ActivityNotebookEntry = {
      id: `note-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      topic,
      content,
      updatedAt: new Date().toISOString(),
    };
    await updateActivity(activity.id, { notebookEntries: [entry, ...entries] });
    setDraft('');
  };

  const handleDelete = async (id: string) => {
    await updateActivity(activity.id, {
      notebookEntries: entries.filter((n) => n.id !== id),
    });
  };

  return (
    <div className="space-y-2.5 text-xs">
      <div className="flex flex-col sm:flex-row gap-2">
        <select
          value={topic}
          onChange={(e) => setTopic(e.target.value as NotebookTopic)}
          className="h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt sm:w-44 shrink-0"
        >
          {NOTEBOOK_TOPICS.map((t) => (
            <option key={t.code} value={t.code}>
              {isAr ? t.labelAr : t.labelEn}
            </option>
          ))}
        </select>
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleAdd();
          }}
          placeholder={isAr ? 'اكتب ملاحظة جديدة واضغط Enter...' : 'Write a note and press Enter...'}
          className="flex-1 h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt"
        />
        <button
          type="button"
          disabled={!draft.trim()}
          onClick={() => void handleAdd()}
          className="h-8 px-3 rounded bg-brand text-white font-semibold flex items-center gap-1 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          {isAr ? 'إضافة' : 'Add'}
        </button>
      </div>

      {entries.length === 0 ? (
        <div className="p-4 text-center text-text-muted border border-dashed border-app-border rounded-lg">
          {isAr ? 'لا توجد ملاحظات مسجلة لهذا النشاط.' : 'No notebook entries for this activity yet.'}
        </div>
      ) : (
        <div className="space-y-2">
          {entries.map((entry) => {
            const topicMeta = NOTEBOOK_TOPICS.find((t) => t.code === entry.topic);
            return (
              <div
                key={entry.id}
                className="p-2.5 rounded-lg border border-app-border bg-app-surface-alt/40 flex items-start justify-between gap-2"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-[10px]">
                    <span className="px-1.5 py-0.5 rounded bg-brand/15 text-brand font-semibold">
                      {topicMeta ? (isAr ? topicMeta.labelAr : topicMeta.labelEn) : entry.topic}
                    </span>
                    <span className="font-mono text-text-muted">
                      {entry.updatedAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                  <p className="text-text-primary whitespace-pre-wrap break-words">{entry.content}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(entry.id)}
                  className="text-text-muted hover:text-rose-500 shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// 9. SUMMARY TAB (Compact Read-Only Dashboard)
// ─────────────────────────────────────────────────────────────────────────
export function SummaryTabPanel({ activity, scheduled, isAr }: SharedTabProps) {
  const { project, baselineActivities, resources, assignments, exchangeRates } = useProjectStore();
  const baseCurrency = project?.baseCurrency ?? 'EGP';
  const blSnap = project?.activeBaselineId
    ? baselineActivities.find(
        (b) => b.baselineId === project.activeBaselineId && b.activityId === activity.id,
      )
    : undefined;
  const laborUnits = computeActivityLaborUnits(activity.id, assignments, resources);
  const costs = computeActivityCostBreakdown(
    activity,
    assignments,
    resources,
    baseCurrency,
    exchangeRates,
  );

  const finishVarDays =
    blSnap && scheduled
      ? Math.round(parseISODate(blSnap.finishDate) - parseISODate(scheduled.earlyFinish))
      : null;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
      {/* Dates vs Baseline */}
      <div className="p-3 rounded-lg border border-app-border bg-app-surface-alt/50 space-y-2">
        <div className="text-[11px] font-bold text-text-secondary uppercase tracking-wide">
          {isAr ? 'التواريخ مقارنة بخط الأساس' : 'Dates vs Baseline'}
        </div>
        <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
          <div className="text-text-muted">{isAr ? 'الحقل' : 'Field'}</div>
          <div className="font-semibold">{isAr ? 'الحالي' : 'Current'}</div>
          <div className="font-semibold">{isAr ? 'خط الأساس' : 'Baseline'}</div>

          <div className="text-text-secondary">{isAr ? 'البداية' : 'Start'}</div>
          <div>{activity.actualStart ?? scheduled?.earlyStart ?? '—'}</div>
          <div>{blSnap?.startDate ?? '—'}</div>

          <div className="text-text-secondary">{isAr ? 'النهاية' : 'Finish'}</div>
          <div>{activity.actualFinish ?? scheduled?.earlyFinish ?? '—'}</div>
          <div>{blSnap?.finishDate ?? '—'}</div>
        </div>
        <div className="pt-1.5 border-t border-app-border flex flex-wrap gap-3 font-mono text-[11px]">
          <span>
            TF:{' '}
            <b className={(scheduled?.totalFloat ?? 0) < 0 ? 'text-rose-500' : ''}>
              {scheduled?.totalFloat ?? 0}d
            </b>
          </span>
          <span>
            FF: <b>{scheduled?.freeFloat ?? 0}d</b>
          </span>
          {finishVarDays !== null && (
            <span className={finishVarDays < 0 ? 'text-rose-500 font-bold' : 'text-emerald-600 font-bold'}>
              {isAr ? 'انحراف النهاية' : 'Finish Var'}: {finishVarDays > 0 ? `+${finishVarDays}` : finishVarDays}d
            </span>
          )}
        </div>
        <div className="pt-1 border-t border-app-border flex items-center justify-between text-[11px] font-mono">
          <span className="text-text-secondary">{isAr ? 'وحدات العمالة (B/A/R)' : 'Labor Units (B/A/R)'}</span>
          <span>
            <b>{laborUnits.budgeted}</b> / {laborUnits.actual} / {laborUnits.remaining}
          </span>
        </div>
      </div>

      {/* Cost Breakdown */}
      <div className="p-3 rounded-lg border border-app-border bg-app-surface-alt/50 space-y-2">
        <div className="text-[11px] font-bold text-text-secondary uppercase tracking-wide">
          {isAr ? 'ملخص التكاليف' : 'Cost Breakdown'} ({baseCurrency})
        </div>
        <table className="w-full text-[11px] font-mono">
          <thead className="text-text-muted border-b border-app-border">
            <tr>
              <th className="py-1 text-start font-sans">{isAr ? 'الفئة' : 'Category'}</th>
              <th className="py-1 text-end">{isAr ? 'مخطط' : 'Budget'}</th>
              <th className="py-1 text-end">{isAr ? 'فعلي' : 'Actual'}</th>
              <th className="py-1 text-end">{isAr ? 'متبقي' : 'Remain'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-app-border/60">
            <tr>
              <td className="py-1 font-sans">{isAr ? 'عمالة' : 'Labor'}</td>
              <td className="py-1 text-end">{costs.labor.budgeted.toLocaleString()}</td>
              <td className="py-1 text-end">{costs.labor.actual.toLocaleString()}</td>
              <td className="py-1 text-end">{costs.labor.remaining.toLocaleString()}</td>
            </tr>
            <tr>
              <td className="py-1 font-sans">{isAr ? 'معدات' : 'Equipment'}</td>
              <td className="py-1 text-end">{costs.equipment.budgeted.toLocaleString()}</td>
              <td className="py-1 text-end">{costs.equipment.actual.toLocaleString()}</td>
              <td className="py-1 text-end">{costs.equipment.remaining.toLocaleString()}</td>
            </tr>
            <tr>
              <td className="py-1 font-sans">{isAr ? 'مواد' : 'Material'}</td>
              <td className="py-1 text-end">{costs.material.budgeted.toLocaleString()}</td>
              <td className="py-1 text-end">{costs.material.actual.toLocaleString()}</td>
              <td className="py-1 text-end">{costs.material.remaining.toLocaleString()}</td>
            </tr>
            <tr>
              <td className="py-1 font-sans">{isAr ? 'مصروفات' : 'Expenses'}</td>
              <td className="py-1 text-end">{costs.expenses.budgeted.toLocaleString()}</td>
              <td className="py-1 text-end">{costs.expenses.actual.toLocaleString()}</td>
              <td className="py-1 text-end">{costs.expenses.remaining.toLocaleString()}</td>
            </tr>
          </tbody>
          <tfoot className="border-t border-app-border font-bold">
            <tr>
              <td className="py-1 font-sans">{isAr ? 'الإجمالي' : 'Total'}</td>
              <td className="py-1 text-end">{costs.total.budgeted.toLocaleString()}</td>
              <td className="py-1 text-end">{costs.total.actual.toLocaleString()}</td>
              <td className="py-1 text-end">{costs.total.remaining.toLocaleString()}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
