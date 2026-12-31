import { useState } from 'react';
import { Plus, Star, Trash2 } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { RESOURCE_CURVES } from '@/engine/resourceCurves';
import { formatDateWithTime } from '@/engine/dateFormat';
import { DateTimeInput } from '@/components/common/DateTimeInput';
import { CalendarEngine } from '@/engine/calendar';
import { extractDateOnly, parseISODate } from '@/engine/dateUtils';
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
  computeActivityPercentCompletes,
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
    activitySteps,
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

  const laborUnits = computeActivityLaborUnits(activity.id, assignments, resources);
  const pcts = computeActivityPercentCompletes(activity, {
    assignments,
    steps: activitySteps,
    strictNotStartedZero: true,
  });
  const pctTypeLabel =
    pcts.type === 'CP_Drtn'
      ? isAr ? 'المدة' : 'Duration'
      : pcts.type === 'CP_Units'
        ? isAr ? 'الوحدات' : 'Units'
        : isAr ? 'الإنجاز الفعلي' : 'Physical';
  const fmtPct = (v: number) => `${Number.isInteger(v) ? v : Number(v.toFixed(1))}%`;
  const primResId =
    p6Type === 'TT_Rsrc'
      ? (activity.primaryResourceId ?? assignments.find((a) => a.activityId === activity.id)?.resourceId)
      : undefined;
  const primResCalId = primResId ? resources.find((r) => r.id === primResId)?.calendarId : undefined;
  const resolvedCalId =
    (primResCalId && calendars.some((c) => c.id === primResCalId) ? primResCalId : undefined) ??
    activity.calendarId ??
    project?.defaultCalendarId;
  const actCalObj = calendars.find((c) => c.id === resolvedCalId) ?? calendars[0];
  const actCalEng = actCalObj ? new CalendarEngine(actCalObj) : undefined;
  const durSum = computeActivityDurationSummary(activity, {
    calendarEngine: actCalEng,
    dataDate,
  });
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
        durationPercentComplete: activity.durationPercentComplete || 0,
        remainingDurationDays:
          isMilestone ? 0 : Math.max(0, activity.remainingDurationDays ?? activity.durationDays),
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
    <div className="space-y-3 text-xs min-w-0">
      {/* Row 1: Duration (compact) + Status & Actuals (spacious) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 min-w-0">
        {/* Duration Card */}
        <div className="lg:col-span-4 min-w-0 p-3.5 rounded-lg border border-app-border bg-app-surface-alt/50 flex flex-col justify-between gap-2.5">
          <div className="space-y-2.5 min-w-0">
            <div className="text-[11px] font-bold text-text-secondary uppercase tracking-wide">
              {isAr ? 'المدة (أيام)' : 'Duration (days)'}
            </div>
            <div className="grid grid-cols-2 gap-2 min-w-0">
              <label className="space-y-0.5 min-w-0">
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
                  className="w-full h-7 px-2 rounded border border-app-border-strong bg-app-surface font-mono disabled:opacity-60"
                />
              </label>
              <div className="space-y-0.5 min-w-0">
                <span className="text-[10px] text-text-muted">{isAr ? 'الفعلية' : 'Actual'}</span>
                <div className="h-7 px-2 flex items-center rounded border border-app-border bg-app-surface/70 font-mono text-text-secondary">
                  {durSum.actual}
                </div>
              </div>
              <label className="space-y-0.5 min-w-0">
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
              <div className="space-y-0.5 min-w-0">
                <span className="text-[10px] text-text-muted">{isAr ? 'عند الإكمال' : 'At Complete'}</span>
                <div className="h-7 px-2 flex items-center rounded border border-app-border bg-app-surface/70 font-mono font-bold text-text-primary">
                  {durSum.atComplete}
                </div>
              </div>
            </div>
          </div>
          {scheduled && (
            <div className="pt-2 border-t border-app-border flex items-center justify-between text-[11px] font-mono">
              <span className={scheduled.totalFloat < 0 ? 'text-rose-500 font-bold' : 'text-text-secondary'}>
                TF: {scheduled.totalFloat}d
              </span>
              <span className="text-text-secondary">FF: {scheduled.freeFloat}d</span>
            </div>
          )}
        </div>

        {/* Status & Actuals Card */}
        <div className="lg:col-span-8 min-w-0 p-3.5 rounded-lg border border-app-border bg-app-surface-alt/50 space-y-2.5">
          <div className="text-[11px] font-bold text-text-secondary uppercase tracking-wide">
            {isAr ? 'الحالة والتواريخ الفعلية' : 'Status & Actuals'}
          </div>
          <div className="space-y-2 min-w-0">
            {!isFinishMile ? (
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0">
                <label className="flex items-center gap-2 shrink-0 w-24 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isStarted}
                    data-testid="status-started-checkbox"
                    onChange={(e) => void handleToggleStarted(e.target.checked)}
                    className="rounded border-app-border-strong"
                  />
                  <span className="text-[11px] font-medium text-text-secondary">{isAr ? 'بدأ' : 'Started'}</span>
                </label>
                <DateTimeInput
                  testId={isStartMile ? 'milestone-actual-start' : 'status-actual-start'}
                  defaultTime="08:00"
                  disabled={!isStarted}
                  value={activity.actualStart ?? ''}
                  onChange={(rawVal) => {
                    const nextAS = rawVal || undefined;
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
                    if (
                      nextAS &&
                      activity.actualFinish &&
                      extractDateOnly(activity.actualFinish) < extractDateOnly(nextAS)
                    ) {
                      setActualDateError(isAr ? 'البداية الفعلية بعد النهاية!' : 'AS cannot be after AF');
                      return;
                    }
                    setActualDateError(null);
                    void updateActivity(activity.id, { actualStart: nextAS });
                  }}
                  className="flex-1 min-w-0"
                />
              </div>
            ) : (
              <div className="px-2.5 py-1.5 rounded border border-dashed border-app-border bg-app-surface/60 text-[10.5px] text-text-muted">
                {isAr
                  ? 'يكتمل معلم النهاية فور إدخال النهاية الفعلية (لا يتطلب بداية فعلية).'
                  : 'Finish Milestone completes upon Actual Finish.'}
              </div>
            )}

            {!isStartMile ? (
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0">
                <label className="flex items-center gap-2 shrink-0 w-24 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isFinished}
                    data-testid="status-finished-checkbox"
                    onChange={(e) => void handleToggleFinished(e.target.checked)}
                    className="rounded border-app-border-strong"
                  />
                  <span className="text-[11px] font-medium text-text-secondary">{isAr ? 'انتهى' : 'Finished'}</span>
                </label>
                <DateTimeInput
                  testId={isFinishMile ? 'milestone-actual-finish' : 'status-actual-finish'}
                  defaultTime="16:00"
                  disabled={!isFinished}
                  value={activity.actualFinish ?? ''}
                  onChange={(rawVal) => {
                    const nextAF = rawVal || undefined;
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
                    if (
                      nextAF &&
                      activity.actualStart &&
                      extractDateOnly(nextAF) < extractDateOnly(activity.actualStart)
                    ) {
                      setActualDateError(isAr ? 'النهاية الفعلية قبل البداية!' : 'AF cannot be before AS');
                      return;
                    }
                    setActualDateError(null);
                    void updateActivity(activity.id, {
                      actualFinish: nextAF,
                      ...(nextAF ? { remainingDurationDays: 0, durationPercentComplete: 100, physicalPercentComplete: 100 } : {}),
                    });
                  }}
                  className="flex-1 min-w-0"
                />
              </div>
            ) : (
              <div className="px-2.5 py-1.5 rounded border border-dashed border-app-border bg-app-surface/60 text-[10.5px] text-text-muted">
                {isAr
                  ? 'يكتمل معلم البداية فور إدخال البداية الفعلية (لا يتطلب نهاية فعلية).'
                  : 'Start Milestone completes upon Actual Start.'}
              </div>
            )}

            {actualDateError && <p className="text-[10px] text-rose-500">{actualDateError}</p>}

            {/* P6 % Complete Breakdown (decoupled Physical / Duration / Units + Activity % driver) */}
            <div className="pt-2 border-t border-app-border/60 space-y-2 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="text-[10.5px] font-bold text-text-secondary uppercase tracking-wide">
                    {isAr ? 'نسب الإنجاز (% Complete)' : '% Complete'}
                  </span>
                  <span
                    data-testid="status-pct-type-badge"
                    className="text-[9.5px] px-1.5 py-0.5 rounded bg-brand/15 text-brand font-semibold whitespace-nowrap"
                  >
                    {isAr ? `النوع: ${pctTypeLabel}` : `Type: ${pctTypeLabel}`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[10.5px] whitespace-nowrap">
                  <span className="text-text-muted">{isAr ? 'نسبة النشاط:' : 'Activity %:'}</span>
                  <span
                    data-testid="status-activity-pct"
                    className="px-1.5 py-0.5 rounded bg-brand text-white font-bold tabular-nums"
                  >
                    {fmtPct(pcts.activityPct)}
                  </span>
                </div>
              </div>

              <div className={`grid grid-cols-1 gap-2 min-w-0 ${pcts.hasUnits || pcts.type === 'CP_Units' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                {/* Physical % Complete */}
                <label className="space-y-0.5 min-w-0">
                  <div className="flex items-center justify-between gap-1 min-w-0">
                    <span className={`text-[10px] truncate ${pcts.type === 'CP_Phys' ? 'font-bold text-brand' : 'text-text-muted'}`}>
                      {isAr ? 'الإنجاز الفعلي %' : 'Physical %'}
                      {pcts.type === 'CP_Phys' ? ' ★' : ''}
                    </span>
                    {activity.drivePhysicalFromSteps && pcts.stepsPct !== null && (
                      <span className="text-[9px] px-1 rounded bg-app-surface border border-app-border text-text-muted shrink-0">
                        {isAr ? 'خطوات' : 'Steps'}
                      </span>
                    )}
                  </div>
                  {pcts.isNotStarted || pcts.isCompleted || isMilestone || (activity.drivePhysicalFromSteps && pcts.stepsPct !== null) ? (
                    <div
                      data-testid="status-physical-pct"
                      title={
                        pcts.isNotStarted
                          ? isAr ? 'ابدأ النشاط أولاً لتعديل نسبة الإنجاز الفعلي' : 'Mark Started to enter Physical %'
                          : pcts.isCompleted
                            ? isAr ? 'مكتمل (100%)' : 'Completed (100%)'
                            : isAr ? 'تُحسب تلقائياً من الخطوات الموزونة' : 'Auto-derived from weighted Activity Steps'
                      }
                      className={`w-full h-7 px-2 flex items-center rounded border font-mono text-[11px] tabular-nums bg-app-surface/70 text-text-secondary ${
                        pcts.type === 'CP_Phys' ? 'border-brand/60 font-semibold text-text-primary' : 'border-app-border'
                      }`}
                    >
                      {fmtPct(pcts.physicalPct)}
                    </div>
                  ) : (
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="any"
                      data-testid="status-physical-pct"
                      value={pcts.physicalPct}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const n = raw === '' ? 0 : Number(raw);
                        if (!Number.isFinite(n)) return;
                        void updateActivity(activity.id, {
                          physicalPercentComplete: Math.min(100, Math.max(0, n)),
                        });
                      }}
                      className={`w-full h-7 px-2 rounded border bg-app-surface font-mono text-[11px] tabular-nums focus:outline-none focus:border-brand ${
                        pcts.type === 'CP_Phys' ? 'border-brand ring-1 ring-brand/25 font-semibold' : 'border-app-border-strong'
                      }`}
                    />
                  )}
                  {!activity.drivePhysicalFromSteps && pcts.stepsPct !== null && !pcts.isNotStarted && !pcts.isCompleted && (
                    <button
                      type="button"
                      data-testid="apply-steps-pct-btn"
                      onClick={() =>
                        void updateActivity(activity.id, { physicalPercentComplete: pcts.stepsPct! })
                      }
                      className="text-[9.5px] text-brand hover:underline font-medium cursor-pointer"
                    >
                      {isAr ? `تطبيق من الخطوات (${fmtPct(pcts.stepsPct)})` : `Apply from Steps (${fmtPct(pcts.stepsPct)})`}
                    </button>
                  )}
                </label>

                {/* Duration % Complete */}
                <label className="space-y-0.5 min-w-0">
                  <div className="flex items-center justify-between gap-1 min-w-0">
                    <span className={`text-[10px] truncate ${pcts.type === 'CP_Drtn' ? 'font-bold text-brand' : 'text-text-muted'}`}>
                      {isAr ? 'نسبة المدة %' : 'Duration %'}
                      {pcts.type === 'CP_Drtn' ? ' ★' : ''}
                    </span>
                    {pcts.type !== 'CP_Drtn' && (
                      <span className="text-[9px] text-text-muted shrink-0" title={isAr ? 'مشتقة من (الأصلية − المتبقية) / الأصلية' : 'Derived from (Original − Remaining) / Original'}>
                        {isAr ? 'مشتقة' : 'derived'}
                      </span>
                    )}
                  </div>
                  {pcts.type === 'CP_Drtn' && !pcts.isNotStarted && !pcts.isCompleted && !isMilestone ? (
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="any"
                      data-testid="status-duration-pct"
                      value={pcts.durationPct}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const n = raw === '' ? 0 : Number(raw);
                        if (!Number.isFinite(n)) return;
                        void updateActivity(activity.id, {
                          durationPercentComplete: Math.min(100, Math.max(0, n)),
                        });
                      }}
                      className="w-full h-7 px-2 rounded border border-brand ring-1 ring-brand/25 bg-app-surface font-mono text-[11px] font-semibold tabular-nums focus:outline-none focus:border-brand"
                    />
                  ) : (
                    <div
                      data-testid="status-duration-pct"
                      title={
                        isAr
                          ? 'تُحسب تلقائياً من (المدة الأصلية − المتبقية) ÷ الأصلية — عدّل المدة المتبقية لتغييرها'
                          : 'Derived from (Original − Remaining) / Original — edit Remaining Duration to adjust'
                      }
                      className={`w-full h-7 px-2 flex items-center rounded border font-mono text-[11px] tabular-nums bg-app-surface/70 text-text-secondary ${
                        pcts.type === 'CP_Drtn' ? 'border-brand/60 font-semibold text-text-primary' : 'border-app-border'
                      }`}
                    >
                      {fmtPct(pcts.durationPct)}
                    </div>
                  )}
                </label>

                {/* Units % Complete (shown when activity has units or Units mode is active) */}
                {(pcts.hasUnits || pcts.type === 'CP_Units') && (
                  <label className="space-y-0.5 min-w-0">
                    <div className="flex items-center justify-between gap-1 min-w-0">
                      <span className={`text-[10px] truncate ${pcts.type === 'CP_Units' ? 'font-bold text-brand' : 'text-text-muted'}`}>
                        {isAr ? 'نسبة الوحدات %' : 'Units %'}
                        {pcts.type === 'CP_Units' ? ' ★' : ''}
                      </span>
                      <span className="text-[9px] text-text-muted shrink-0">
                        {isAr ? 'مشتقة' : 'derived'}
                      </span>
                    </div>
                    <div
                      data-testid="status-units-pct"
                      title={
                        isAr
                          ? 'تُحسب من الوحدات الفعلية ÷ (الفعلية + المتبقية) — عدّلها من تبويب الموارد'
                          : 'Derived from Actual Units / (Actual + Remaining) — edit in Resources tab'
                      }
                      className={`w-full h-7 px-2 flex items-center rounded border font-mono text-[11px] tabular-nums bg-app-surface/70 text-text-secondary ${
                        pcts.type === 'CP_Units' ? 'border-brand ring-1 ring-brand/25 font-semibold text-text-primary' : 'border-app-border'
                      }`}
                    >
                      {fmtPct(pcts.unitsPct)}
                    </div>
                  </label>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1.5 border-t border-app-border/60 min-w-0">
              <label className="space-y-0.5 min-w-0">
                <span className="text-[10px] text-text-muted">{isAr ? 'النهاية المتوقعة' : 'Expected Finish'}</span>
                <DateTimeInput
                  testId="status-expected-finish"
                  defaultTime="16:00"
                  showClear
                  value={activity.expectedFinish ?? ''}
                  onChange={(val) =>
                    void updateActivity(activity.id, { expectedFinish: val || undefined })
                  }
                />
              </label>
              <label className="space-y-0.5 min-w-0">
                <span className="text-[10px] text-text-muted">{isAr ? 'تعليق (Suspend)' : 'Suspend'}</span>
                <DateTimeInput
                  testId="status-suspend-date"
                  defaultTime="16:00"
                  showClear
                  value={activity.suspendDate ?? ''}
                  onChange={(val) =>
                    void updateActivity(activity.id, { suspendDate: val || undefined })
                  }
                />
              </label>
              <label className="space-y-0.5 min-w-0 sm:col-span-2 lg:col-span-1">
                <span className="text-[10px] text-text-muted">{isAr ? 'استئناف (Resume)' : 'Resume'}</span>
                <DateTimeInput
                  testId="status-resume-date"
                  defaultTime="08:00"
                  showClear
                  value={activity.resumeDate ?? ''}
                  onChange={(val) =>
                    void updateActivity(activity.id, { resumeDate: val || undefined })
                  }
                />
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Constraints (P6) (spacious) + Labor Units (compact) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 min-w-0">
        <div className="lg:col-span-8 min-w-0 p-3.5 rounded-lg border border-app-border bg-app-surface-alt/50 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-text-secondary uppercase tracking-wide">
              {isAr ? 'القيود (P6 Constraints)' : 'Constraints (P6)'}
            </span>
            {hasHard && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 font-bold shrink-0">
                {hasMandatory ? 'MANDATORY' : 'HARD'}
              </span>
            )}
          </div>
          <div className="space-y-2 min-w-0">
            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(274px,auto)] gap-2 items-center min-w-0">
              <select
                value={primaryType}
                onChange={(e) => {
                  const next = normalizeConstraintType(e.target.value) as ConstraintType;
                  void updateActivity(activity.id, {
                    constraintType: next,
                    constraintDate: constraintRequiresDate(next) ? primaryDate ?? scheduled?.earlyStart : undefined,
                  });
                }}
                className="w-full min-w-0 h-7 px-2 rounded border border-app-border-strong bg-app-surface text-[11px]"
              >
                {P6_CONSTRAINT_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {isAr ? o.labelAr : o.labelEn}
                  </option>
                ))}
              </select>
              <DateTimeInput
                testId="status-primary-cstr-date"
                defaultTime={primaryType.startsWith('CS_ME') || primaryType === 'CS_MF' ? '16:00' : '08:00'}
                disabled={!constraintRequiresDate(primaryType)}
                value={constraintRequiresDate(primaryType) ? (primaryDate ?? '') : ''}
                onChange={(val) =>
                  void updateActivity(activity.id, { constraintDate: val || undefined })
                }
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(274px,auto)] gap-2 items-center min-w-0">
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
                className="w-full min-w-0 h-7 px-2 rounded border border-app-border-strong bg-app-surface text-[11px]"
              >
                {P6_CONSTRAINT_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {isAr ? o.labelAr : o.labelEn}
                  </option>
                ))}
              </select>
              <DateTimeInput
                testId="status-secondary-cstr-date"
                defaultTime={secondaryType.startsWith('CS_ME') || secondaryType === 'CS_MF' ? '16:00' : '08:00'}
                disabled={!constraintRequiresDate(secondaryType)}
                value={constraintRequiresDate(secondaryType) ? (secondaryDate ?? '') : ''}
                onChange={(val) =>
                  void updateActivity(activity.id, { secondaryConstraintDate: val || undefined })
                }
              />
            </div>
          </div>
          {cstrPairWarning && <p className="text-[10px] text-amber-600">{cstrPairWarning}</p>}
        </div>

        {/* Labor Units Card */}
        <div className="lg:col-span-4 min-w-0 p-3.5 rounded-lg border border-app-border bg-app-surface-alt/50 flex flex-col justify-between gap-2">
          <div className="text-[11px] font-bold text-text-secondary uppercase tracking-wide">
            {isAr ? 'وحدات العمالة (Labor Units)' : 'Labor Units'}
          </div>
          <div className="grid grid-cols-4 gap-1.5 text-center font-mono">
            <div className="min-w-0">
              <div className="text-[9.5px] text-text-muted truncate">{isAr ? 'مخطط' : 'Budget'}</div>
              <div className="text-xs font-bold">{laborUnits.budgeted}</div>
            </div>
            <div className="min-w-0">
              <div className="text-[9.5px] text-text-muted truncate">{isAr ? 'فعلي' : 'Actual'}</div>
              <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">{laborUnits.actual}</div>
            </div>
            <div className="min-w-0">
              <div className="text-[9.5px] text-text-muted truncate">{isAr ? 'متبقي' : 'Remain'}</div>
              <div className="text-xs font-bold text-amber-600 dark:text-amber-400">{laborUnits.remaining}</div>
            </div>
            <div className="min-w-0">
              <div className="text-[9.5px] text-text-muted truncate">{isAr ? 'إكمال' : 'At Comp'}</div>
              <div className="text-xs font-bold">{laborUnits.atComplete}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 3: Separated ES / EF / LS / LF Summary Bar */}
      {scheduled && (
        <div
          data-testid="status-dates-footer"
          className="px-3.5 py-2.5 rounded-lg border border-app-border bg-app-surface-alt/30 flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 text-[11px] font-mono min-w-0"
        >
          <span className="whitespace-nowrap">
            ES: <b>{formatDateWithTime(scheduled.earlyStart, 'start', timeDisplayMode, actCalEng)}</b>
          </span>
          <span className="whitespace-nowrap">
            EF: <b>{formatDateWithTime(scheduled.earlyFinish, 'finish', timeDisplayMode, actCalEng)}</b>
          </span>
          <span className="whitespace-nowrap">
            LS: <b>{formatDateWithTime(scheduled.lateStart, 'start', timeDisplayMode, actCalEng)}</b>
          </span>
          <span className="whitespace-nowrap">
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
  const { project, calendars, baselineActivities, resources, assignments, activitySteps, exchangeRates } = useProjectStore();
  const baseCurrency = project?.baseCurrency ?? 'EGP';
  const pcts = computeActivityPercentCompletes(activity, {
    assignments,
    steps: activitySteps,
    strictNotStartedZero: true,
  });
  const fmtPct = (v: number) => `${Number.isInteger(v) ? v : Number(v.toFixed(1))}%`;
  const p6Type = getActivityP6Type(activity);
  const primResId =
    p6Type === 'TT_Rsrc'
      ? (activity.primaryResourceId ?? assignments.find((a) => a.activityId === activity.id)?.resourceId)
      : undefined;
  const primResCalId = primResId ? resources.find((r) => r.id === primResId)?.calendarId : undefined;
  const resolvedCalId =
    (primResCalId && calendars.some((c) => c.id === primResCalId) ? primResCalId : undefined) ??
    activity.calendarId ??
    project?.defaultCalendarId;
  const actCalObj = calendars.find((c) => c.id === resolvedCalId) ?? calendars[0];
  const actCalEng = actCalObj ? new CalendarEngine(actCalObj) : undefined;
  const durSum = computeActivityDurationSummary(activity, {
    calendarEngine: actCalEng,
    dataDate: project?.dataDate,
  });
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
        <div className="pt-1 border-t border-app-border flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <span className="text-text-secondary">{isAr ? 'المدد (أ/ف/م/إكمال)' : 'Dur (O/A/R/AC)'}</span>
          <span>
            {durSum.original}d / <b>{durSum.actual}d</b> / {durSum.remaining}d / <b>{durSum.atComplete}d</b>
          </span>
        </div>
        <div className="pt-1 border-t border-app-border flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <span className="text-text-secondary">{isAr ? 'وحدات العمالة (B/A/R)' : 'Labor Units (B/A/R)'}</span>
          <span>
            <b>{laborUnits.budgeted}</b> / {laborUnits.actual} / {laborUnits.remaining}
          </span>
        </div>
        <div className="pt-1 border-t border-app-border flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <span className="text-text-secondary">{isAr ? 'الإنجاز (نشاط / فعلي / مدة / وحدات)' : '% (Act / Phys / Dur / Units)'}</span>
          <span>
            <b className="text-brand">{fmtPct(pcts.activityPct)}</b> / {fmtPct(pcts.physicalPct)} / {fmtPct(pcts.durationPct)} / {fmtPct(pcts.unitsPct)}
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
