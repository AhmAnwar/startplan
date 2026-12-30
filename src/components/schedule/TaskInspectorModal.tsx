import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  GitFork,
  ListChecks,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { SegmentedTabs } from '@/components/common/SegmentedTabs';
import { SearchableActivityPicker } from '@/components/common/SearchableActivityPicker';
import { RelationshipColumnsPopover } from './RelationshipColumnsPopover';
import {
  RELATIONSHIP_COLUMN_MAP,
  formatRelationshipCellText,
  type RelCellFormatContext,
} from '@/engine/relationshipColumns';
import {
  applyStepTemplateToActivity,
  computePhysicalPercentFromSteps,
  computeStepsTotalWeight,
  toggleStepCompleted,
  updateStepPercent,
} from '@/engine/steps';
import { STEP_TEMPLATES } from '@/engine/stepTemplates';
import { RESOURCE_CURVES } from '@/engine/resourceCurves';
import { CurveSparkline } from '@/components/resources/CurveSparkline';
import { CalendarEngine } from '@/engine/calendar';
import { formatDateWithTime } from '@/engine/dateFormat';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { getDictionary } from '@/i18n';
import type { ConstraintType, DependencyType, ResourceCurveId } from '@/types/domain';
import {
  P6_ACTIVITY_TYPES,
  P6_DURATION_TYPES,
  activityTypeToPatch,
  getActivityDurationType,
  getActivityP6Type,
  isSummaryOrEffortActivity,
  type P6ActivityType,
  type P6DurationType,
} from '@/utils/activityTypes';
import {
  P6_CONSTRAINT_OPTIONS,
  constraintRequiresDate,
  getActivityConstraintPair,
  getConstraintLabel,
  isHardConstraint,
  isMandatoryConstraint,
  normalizeConstraintType,
  validateConstraintPair,
} from '@/utils/constraints';
import type { ActivityStep } from '@/types/steps';

function DraftNumberInput({
  value,
  onCommit,
  min,
  max,
  disabled,
  title,
  testId,
  className,
}: {
  value: number;
  onCommit: (next: number) => void | Promise<void>;
  min?: number;
  max?: number;
  disabled?: boolean;
  title?: string;
  testId?: string;
  className: string;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === '' || trimmed === '-') {
      setDraft(String(value));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    let next = Math.round(parsed);
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    setDraft(String(next));
    if (next !== value) void onCommit(next);
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      disabled={disabled}
      title={title}
      data-testid={testId}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setDraft(String(value));
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
}

export function TaskInspectorModal() {
  const {
    locale,
    inspectorActivityId,
    setInspectorActivityId,
    inspectorTab: tab,
    setInspectorTab: setTab,
    timeDisplayMode,
    relationshipColumns,
    setRelationshipColumns,
    applyRelationshipPreset,
    resetRelationshipColumns,
    showToast,
  } = useUIStore();
  const t = getDictionary(locale);
  const {
    project,
    activities,
    wbsNodes,
    calendars,
    baselineActivities,
    dependencies,
    activityCodeTypes,
    activityCodeValues,
    activitySteps,
    resources,
    assignments,
    schedule,
    updateActivity,
    assignActivityCode,
    upsertAssignment,
    replaceActivitySteps,
    setDrivePhysicalFromSteps,
    addDependency,
    updateDependency,
    deleteDependency,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [newPredId, setNewPredId] = useState('');
  const [newType, setNewType] = useState<DependencyType>('FS');
  const [newLagDraft, setNewLagDraft] = useState('0');
  const [newSuccId, setNewSuccId] = useState('');
  const [newSuccType, setNewSuccType] = useState<DependencyType>('FS');
  const [newSuccLagDraft, setNewSuccLagDraft] = useState('0');
  const [cycleError, setCycleError] = useState<string | null>(null);
  const [succCycleError, setSuccCycleError] = useState<string | null>(null);
  const [actualDateError, setActualDateError] = useState<string | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(STEP_TEMPLATES[0]!.id);

  useEffect(() => {
    setCycleError(null);
    setSuccCycleError(null);
    setActualDateError(null);
    setNewPredId('');
    setNewSuccId('');
    setNewLagDraft('0');
    setNewSuccLagDraft('0');
  }, [inspectorActivityId]);

  const stepsForActivity = useMemo(
    () =>
      inspectorActivityId
        ? activitySteps
            .filter((s) => s.activityId === inspectorActivityId)
            .sort((a, b) => a.order - b.order)
        : [],
    [activitySteps, inspectorActivityId],
  );

  if (!inspectorActivityId) return null;
  const activity = activities.find((a) => a.id === inspectorActivityId);
  if (!activity) return null;

  const scheduled = schedule?.ok ? schedule.activities[activity.id] : undefined;
  const predecessors = dependencies.filter((d) => d.successorId === activity.id);
  const successors = dependencies.filter((d) => d.predecessorId === activity.id);
  const actMap = new Map(activities.map((a) => [a.id, a]));
  const excludedPredIds = new Set([activity.id, ...predecessors.map((d) => d.predecessorId)]);
  const excludedSuccIds = new Set([activity.id, ...successors.map((d) => d.successorId)]);
  const totalStepWeight = computeStepsTotalWeight(stepsForActivity);
  const computedStepPct = computePhysicalPercentFromSteps(stepsForActivity);

  const dataDate = project?.dataDate ?? '';
  const currentStatus: 'not_started' | 'in_progress' | 'completed' = activity.actualFinish
    ? 'completed'
    : activity.actualStart
      ? 'in_progress'
      : 'not_started';
  const isMilestone = activity.nodeType === 'milestone' || activity.durationDays === 0;
  const computedRemDur = activity.actualFinish
    ? 0
    : activity.remainingDurationDays !== undefined
      ? activity.remainingDurationDays
      : Math.max(
          0,
          Math.round(activity.durationDays * (1 - Math.min(100, Math.max(0, activity.durationPercentComplete)) / 100)),
        );
  const dcmaInvalidDateHint =
    (Boolean(activity.actualStart) && Boolean(dataDate) && activity.actualStart! > dataDate) ||
    (Boolean(activity.actualFinish) && Boolean(dataDate) && activity.actualFinish! > dataDate);

  const handleStatusChange = async (next: 'not_started' | 'in_progress' | 'completed') => {
    setActualDateError(null);
    if (next === 'not_started') {
      await updateActivity(activity.id, {
        actualStart: undefined,
        actualFinish: undefined,
        physicalPercentComplete: 0,
        durationPercentComplete: 0,
        remainingDurationDays: isMilestone ? 0 : activity.durationDays,
      });
      return;
    }
    if (next === 'in_progress') {
      const defStart = activity.actualStart ?? scheduled?.earlyStart ?? dataDate;
      await updateActivity(activity.id, {
        actualStart: defStart || undefined,
        actualFinish: undefined,
        remainingDurationDays: isMilestone ? 0 : Math.max(1, computedRemDur || activity.durationDays),
      });
      return;
    }
    // completed
    const defStart = activity.actualStart ?? scheduled?.earlyStart ?? dataDate;
    const defFinish = isMilestone
      ? defStart
      : (activity.actualFinish ?? scheduled?.earlyFinish ?? dataDate);
    await updateActivity(activity.id, {
      actualStart: defStart || undefined,
      actualFinish: defFinish && defStart && defFinish < defStart ? defStart : (defFinish || undefined),
      physicalPercentComplete: 100,
      durationPercentComplete: 100,
      remainingDurationDays: 0,
    });
  };

  const handleActualStartChange = async (val: string) => {
    setActualDateError(null);
    if (!val) {
      await updateActivity(activity.id, {
        actualStart: undefined,
        actualFinish: isMilestone ? undefined : activity.actualFinish,
      });
      return;
    }
    if (activity.actualFinish && activity.actualFinish < val) {
      setActualDateError(t.actuals.finishBeforeStartError);
      return;
    }
    await updateActivity(activity.id, {
      actualStart: val,
      ...(isMilestone && currentStatus === 'completed' ? { actualFinish: val } : {}),
    });
  };

  const handleActualFinishChange = async (val: string) => {
    setActualDateError(null);
    if (!val) {
      await updateActivity(activity.id, {
        actualFinish: undefined,
      });
      return;
    }
    if (activity.actualStart && val < activity.actualStart) {
      setActualDateError(t.actuals.finishBeforeStartError);
      return;
    }
    await updateActivity(activity.id, {
      actualStart: activity.actualStart ?? val,
      actualFinish: val,
      physicalPercentComplete: 100,
      durationPercentComplete: 100,
      remainingDurationDays: 0,
    });
  };

  const handleRemainingDurationChange = async (raw: number) => {
    const rem = Math.max(0, Math.round(Number.isFinite(raw) ? raw : 0));
    const orig = Math.max(1, activity.durationDays || 1);
    const durPct = Math.max(0, Math.min(100, Math.round((1 - rem / orig) * 100)));
    await updateActivity(activity.id, {
      remainingDurationDays: rem,
      durationPercentComplete: durPct,
    });
  };

  const handleApplyTemplate = async () => {
    const tpl = STEP_TEMPLATES.find((x) => x.id === selectedTemplateId);
    if (!tpl) return;
    const newSteps = applyStepTemplateToActivity(activity.id, tpl, locale, 0);
    await replaceActivitySteps(activity.id, newSteps);
    showToast(
      isAr ? `تم تطبيق قالب "${tpl.nameAr}"` : `Applied template "${tpl.name}"`,
      'success',
    );
  };

  const handleAddStep = async () => {
    const next: ActivityStep = {
      id: `step-${activity.id}-${Date.now()}`,
      activityId: activity.id,
      order: stepsForActivity.length + 1,
      name: isAr ? `خطوة ${stepsForActivity.length + 1}` : `Step ${stepsForActivity.length + 1}`,
      weight: 10,
      percentComplete: 0,
      completed: false,
    };
    await replaceActivitySteps(activity.id, [...stepsForActivity, next]);
  };

  const handleUpdateStep = async (stepId: string, updater: (s: ActivityStep) => ActivityStep) => {
    const next = stepsForActivity.map((s) => (s.id === stepId ? updater(s) : s));
    await replaceActivitySteps(activity.id, next);
  };

  const handleDeleteStep = async (stepId: string) => {
    const next = stepsForActivity.filter((s) => s.id !== stepId);
    await replaceActivitySteps(activity.id, next);
  };

  const handleMoveStep = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= stepsForActivity.length) return;
    const copy = [...stepsForActivity];
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;
    await replaceActivitySteps(activity.id, copy);
  };

  const handleAddPredecessor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPredId) return;
    setCycleError(null);
    const parsedLag = Number.isFinite(Number(newLagDraft)) ? Math.round(Number(newLagDraft)) : 0;
    const res = await addDependency(newPredId, activity.id, newType, parsedLag);
    if (!res.ok) {
      setCycleError(res.error.message);
      return;
    }
    setNewPredId('');
    setNewLagDraft('0');
    showToast(isAr ? 'تمت إضافة العلاقة وإعادة حساب CPM' : 'Relationship added & CPM recalculated', 'success');
  };

  const handleAddSuccessor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSuccId) return;
    setSuccCycleError(null);
    const parsedLag = Number.isFinite(Number(newSuccLagDraft))
      ? Math.round(Number(newSuccLagDraft))
      : 0;
    const res = await addDependency(activity.id, newSuccId, newSuccType, parsedLag);
    if (!res.ok) {
      setSuccCycleError(res.error.message);
      return;
    }
    setNewSuccId('');
    setNewSuccLagDraft('0');
    showToast(isAr ? 'تمت إضافة العلاقة وإعادة حساب CPM' : 'Relationship added & CPM recalculated', 'success');
  };

  const getTaskStatus = (a: typeof activity | undefined): 'completed' | 'in_progress' | 'not_started' => {
    if (!a) return 'not_started';
    if (a.actualFinish || a.physicalPercentComplete >= 100) return 'completed';
    if (a.actualStart || a.physicalPercentComplete > 0) return 'in_progress';
    return 'not_started';
  };

  const renderStatusBadge = (a: typeof activity | undefined) => {
    const st = getTaskStatus(a);
    if (st === 'completed') {
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
          {t.actuals.completed}
        </span>
      );
    }
    if (st === 'in_progress') {
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 bg-blue-500/15 text-blue-700 dark:text-blue-400">
          {t.actuals.inProgress}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 bg-slate-500/15 text-slate-600 dark:text-slate-300">
        {t.actuals.notStarted}
      </span>
    );
  };

  const isDepDriving = (depId: string): boolean => {
    if (!schedule?.ok) return false;
    return (
      schedule.drivingDependencyIds.has(depId) ||
      Boolean(schedule.dependencies[depId]?.isDriving)
    );
  };

  const renderDrivingBadge = (depId: string) => {
    const driving = isDepDriving(depId);
    if (driving) {
      return (
        <span
          data-testid={`driving-badge-${depId}`}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap shrink-0 bg-purple-600/15 text-purple-700 dark:text-purple-300 border border-purple-500/35"
        >
          <Zap className="h-2.5 w-2.5 fill-current" />
          <span>{t.logic.driving}</span>
        </span>
      );
    }
    return (
      <span
        data-testid={`nondriving-badge-${depId}`}
        className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap shrink-0 text-text-muted/80 bg-app-surface-alt border border-app-border"
      >
        {t.logic.nonDriving}
      </span>
    );
  };

  const predDrivingCount = predecessors.filter((d) => isDepDriving(d.id)).length;
  const succDrivingCount = successors.filter((d) => isDepDriving(d.id)).length;

  const visibleRelCols = relationshipColumns.filter((c) => c.visible);
  const relFmtCtx: RelCellFormatContext = {
    locale,
    timeDisplayMode,
    defaultCalendarId: project?.defaultCalendarId ?? calendars[0]?.id ?? '',
    calendarsById: new Map(calendars.map((c) => [c.id, c])),
    calendarEnginesById: new Map(calendars.map((c) => [c.id, new CalendarEngine(c)])),
    wbsById: new Map(wbsNodes.map((w) => [w.id, w])),
    baselineByActivityId: new Map(
      baselineActivities
        .filter((b) => b.baselineId === project?.activeBaselineId)
        .map((b) => [b.activityId, b]),
    ),
  };

  const renderRelTable = (
    kind: 'pred' | 'succ',
    links: typeof predecessors,
  ) => {
    const emptyText =
      kind === 'pred'
        ? isAr
          ? 'لا توجد علاقات سابقة'
          : 'No predecessors linked'
        : isAr
          ? 'لا توجد علاقات لاحقة'
          : 'No successors linked';

    return (
      <div className="rounded-lg border border-app-border overflow-x-auto bg-app-surface">
        {links.length === 0 ? (
          <div className="p-3 text-center text-xs text-text-muted">{emptyText}</div>
        ) : (
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-app-surface-alt border-b border-app-border text-text-muted font-bold uppercase tracking-wide">
              <tr>
                <th className="sticky start-0 z-10 bg-app-surface-alt px-2.5 py-2 text-start whitespace-nowrap border-e border-app-border/60">
                  {isAr ? 'الرمز' : 'ID'}
                </th>
                <th className="px-2.5 py-2 text-start whitespace-nowrap min-w-[180px]">
                  {isAr ? 'اسم النشاط' : 'Activity Name'}
                </th>
                {visibleRelCols.map((col) => {
                  const def = RELATIONSHIP_COLUMN_MAP[col.id];
                  return (
                    <th
                      key={col.id}
                      title={isAr ? def.labelAr : def.labelEn}
                      className={`px-2 py-2 whitespace-nowrap ${
                        def.align === 'center'
                          ? 'text-center'
                          : def.align === 'right'
                            ? 'text-end'
                            : 'text-start'
                      }`}
                    >
                      {isAr ? def.shortLabelAr : def.shortLabelEn}
                    </th>
                  );
                })}
                <th className="px-2 py-2 text-center whitespace-nowrap">
                  {isAr ? 'النوع' : 'Type'}
                </th>
                <th className="px-2 py-2 text-center whitespace-nowrap">
                  {isAr ? 'التأخير' : 'Lag'}
                </th>
                <th className="px-2 py-2 text-center whitespace-nowrap w-9" />
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {links.map((d) => {
                const targetId = kind === 'pred' ? d.predecessorId : d.successorId;
                const linkedAct = actMap.get(targetId);
                const linkedSched = schedule?.ok ? schedule.activities[targetId] : undefined;
                const codeText = linkedAct?.activityCode ?? targetId;

                return (
                  <tr
                    key={d.id}
                    data-testid={`${kind}-row-${codeText}`}
                    className="hover:bg-app-surface-alt/50 transition-colors"
                  >
                    <td className="sticky start-0 z-10 bg-app-surface px-2.5 py-1.5 border-e border-app-border/60 whitespace-nowrap">
                      <button
                        type="button"
                        data-testid={`jump-${kind}-${codeText}`}
                        title={t.logic.openActivity}
                        onClick={() => linkedAct && setInspectorActivityId(linkedAct.id)}
                        className="font-mono font-bold text-brand hover:underline cursor-pointer"
                      >
                        {codeText}
                      </button>
                    </td>
                    <td className="px-2.5 py-1.5 max-w-[240px]">
                      <button
                        type="button"
                        title={t.logic.openActivity}
                        onClick={() => linkedAct && setInspectorActivityId(linkedAct.id)}
                        className="text-start truncate block max-w-full text-text-secondary hover:text-text-primary hover:underline cursor-pointer"
                      >
                        {linkedAct ? (isAr ? linkedAct.nameAr : linkedAct.name) : ''}
                      </button>
                    </td>
                    {visibleRelCols.map((col) => {
                      if (col.id === 'status') {
                        return (
                          <td key={col.id} className="px-2 py-1.5 text-center whitespace-nowrap">
                            {renderStatusBadge(linkedAct)}
                          </td>
                        );
                      }
                      if (col.id === 'driving') {
                        return (
                          <td key={col.id} className="px-2 py-1.5 text-center whitespace-nowrap">
                            {renderDrivingBadge(d.id)}
                          </td>
                        );
                      }
                      const def = RELATIONSHIP_COLUMN_MAP[col.id];
                      const cell = formatRelationshipCellText(col.id, linkedAct, linkedSched, relFmtCtx);
                      const toneCls =
                        cell.tone === 'critical'
                          ? 'text-critical font-semibold'
                          : cell.tone === 'positive'
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : cell.tone === 'muted'
                              ? 'text-text-muted'
                              : 'text-text-primary';
                      return (
                        <td
                          key={col.id}
                          dir={cell.ltr ? 'ltr' : undefined}
                          className={`px-2 py-1.5 whitespace-nowrap ${
                            def.mono ? 'font-mono tabular-nums text-[10.5px]' : ''
                          } ${
                            def.align === 'center'
                              ? 'text-center'
                              : def.align === 'right'
                                ? 'text-end'
                                : 'text-start'
                          } ${toneCls}`}
                        >
                          {cell.text}
                        </td>
                      );
                    })}
                    <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                      <select
                        value={d.type}
                        onChange={(e) =>
                          void updateDependency(d.id, { type: e.target.value as DependencyType })
                        }
                        className="h-7 px-1 rounded border border-app-border bg-app-surface-alt font-mono text-[11px]"
                      >
                        <option value="FS">FS</option>
                        <option value="SS">SS</option>
                        <option value="FF">FF</option>
                        <option value="SF">SF</option>
                      </select>
                    </td>
                    <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                      <DraftNumberInput
                        testId={`${kind}-lag-${codeText}`}
                        value={d.lagDays}
                        onCommit={(lagDays) => updateDependency(d.id, { lagDays })}
                        title={isAr ? 'تأخير (+) / تقديم (-)' : 'Lag (+) / Lead (-)'}
                        className="w-12 h-7 px-1 text-center rounded border border-app-border bg-app-surface-alt font-mono text-[11px]"
                      />
                    </td>
                    <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void deleteDependency(d.id)}
                        className="p-1 text-text-muted hover:text-critical cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={() => setInspectorActivityId(null)}
    >
      <div
        className="w-full max-w-4xl h-[min(86vh,760px)] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        data-testid="task-inspector-modal"
      >
        {/* Pinned Non-Scrolling Header + Tab Bar */}
        <div className="shrink-0 border-b border-app-border bg-app-surface-alt">
          <div className="px-5 pt-3.5 pb-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`px-2 py-0.5 rounded font-mono text-xs font-bold shrink-0 ${
                  scheduled?.isCritical
                    ? 'bg-critical/15 text-critical'
                    : 'bg-brand-soft text-brand'
                }`}
              >
                {activity.activityCode}
              </span>
              <h2 className="text-sm font-bold text-text-primary truncate">
                {isAr ? activity.nameAr : activity.name}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setInspectorActivityId(null)}
              aria-label={isAr ? 'إغلاق' : 'Close'}
              className="p-1.5 rounded-md hover:bg-app-border text-text-muted hover:text-text-primary cursor-pointer shrink-0 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="px-5 pb-3 pt-1">
            <SegmentedTabs
              value={tab}
              onChange={setTab}
              ariaLabel={isAr ? 'أقسام تفاصيل النشاط' : 'Task inspector sections'}
              className="bg-app-surface/80"
              items={[
                {
                  id: 'details',
                  label: t.logic.tabDetails,
                  icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
                  testId: 'inspector-tab-details',
                },
                {
                  id: 'relationships',
                  label: t.logic.tabRelationships,
                  icon: <GitFork className="h-3.5 w-3.5" />,
                  badge: predecessors.length + successors.length,
                  badgeTone: 'brand',
                  testId: 'inspector-tab-relationships',
                },
                {
                  id: 'steps',
                  label: t.steps.tabLabel,
                  icon: <ListChecks className="h-3.5 w-3.5" />,
                  badge: stepsForActivity.length > 0 ? stepsForActivity.length : undefined,
                  badgeTone: 'brand',
                  testId: 'inspector-tab-steps',
                },
              ]}
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 pb-6 space-y-5 bg-app-surface">
          {tab === 'relationships' ? (
            <div className="space-y-5" data-testid="inspector-relationships-panel">
              {/* Header Bar with Customizable Columns Picker */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-app-border">
                <div className="text-xs text-text-muted">
                  {isAr
                    ? 'انقر على رمز أو اسم أي نشاط للانتقال إليه مباشرة.'
                    : 'Click any linked activity ID or name to inspect it immediately.'}
                </div>
                <RelationshipColumnsPopover
                  columns={relationshipColumns}
                  onChange={setRelationshipColumns}
                  onApplyPreset={applyRelationshipPreset}
                  onReset={resetRelationshipColumns}
                />
              </div>

              {/* Predecessors Table */}
              <div className="space-y-2.5" data-testid="inspector-predecessors-section">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted flex items-center gap-2">
                    <span>{isAr ? 'الأنشطة السابقة (Predecessors)' : 'Predecessors'}</span>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-app-surface-alt border border-app-border font-mono text-[10px] normal-case text-text-secondary">
                      {predecessors.length} · {predDrivingCount} {t.logic.driving}
                    </span>
                  </h3>
                </div>

                {cycleError && (
                  <div
                    role="alert"
                    data-testid="cycle-error-banner"
                    className="flex items-start gap-2 p-2.5 rounded-lg border border-critical/40 bg-critical-soft text-critical text-xs font-medium"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{cycleError}</span>
                  </div>
                )}

                {renderRelTable('pred', predecessors)}

                <form onSubmit={handleAddPredecessor} className="flex flex-wrap gap-2 items-center">
                  <SearchableActivityPicker
                    testId="add-pred-select"
                    activities={activities}
                    wbsNodes={wbsNodes}
                    value={newPredId}
                    excludeIds={excludedPredIds}
                    placeholder={isAr ? 'اختر نشاطًا سابقًا...' : 'Select predecessor...'}
                    onChange={(id) => {
                      setNewPredId(id);
                      setCycleError(null);
                    }}
                    className="flex-1 min-w-[200px]"
                  />
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as DependencyType)}
                    className="h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono text-xs"
                  >
                    <option value="FS">FS</option>
                    <option value="SS">SS</option>
                    <option value="FF">FF</option>
                    <option value="SF">SF</option>
                  </select>
                  <input
                    type="number"
                    value={newLagDraft}
                    onChange={(e) => setNewLagDraft(e.target.value)}
                    placeholder="Lag"
                    title={isAr ? 'أيام عمل (موجب تأخير / سالب تقديم)' : 'Working days (+ lag / - lead)'}
                    className="w-16 h-8 px-2 text-center rounded border border-app-border-strong bg-app-surface-alt font-mono text-xs"
                  />
                  <button
                    type="submit"
                    data-testid="add-pred-btn"
                    className="inline-flex items-center gap-1 h-8 px-3 rounded bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isAr ? 'ربط' : 'Link'}</span>
                  </button>
                </form>
              </div>

              {/* Successors Table */}
              <div className="space-y-2.5 pt-2 border-t border-app-border" data-testid="inspector-successors-section">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted flex items-center gap-2">
                    <span>{isAr ? 'الأنشطة اللاحقة (Successors)' : 'Successors'}</span>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-app-surface-alt border border-app-border font-mono text-[10px] normal-case text-text-secondary">
                      {successors.length} · {succDrivingCount} {t.logic.driving}
                    </span>
                  </h3>
                </div>

                {succCycleError && (
                  <div
                    role="alert"
                    data-testid="succ-cycle-error-banner"
                    className="flex items-start gap-2 p-2.5 rounded-lg border border-critical/40 bg-critical-soft text-critical text-xs font-medium"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{succCycleError}</span>
                  </div>
                )}

                {renderRelTable('succ', successors)}

                <form onSubmit={handleAddSuccessor} className="flex flex-wrap gap-2 items-center">
                  <SearchableActivityPicker
                    testId="add-succ-select"
                    activities={activities}
                    wbsNodes={wbsNodes}
                    value={newSuccId}
                    excludeIds={excludedSuccIds}
                    placeholder={isAr ? 'اختر نشاطًا لاحقًا...' : 'Select successor...'}
                    onChange={(id) => {
                      setNewSuccId(id);
                      setSuccCycleError(null);
                    }}
                    className="flex-1 min-w-[200px]"
                  />
                  <select
                    value={newSuccType}
                    onChange={(e) => setNewSuccType(e.target.value as DependencyType)}
                    className="h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono text-xs"
                  >
                    <option value="FS">FS</option>
                    <option value="SS">SS</option>
                    <option value="FF">FF</option>
                    <option value="SF">SF</option>
                  </select>
                  <input
                    type="number"
                    value={newSuccLagDraft}
                    onChange={(e) => setNewSuccLagDraft(e.target.value)}
                    placeholder="Lag"
                    title={isAr ? 'أيام عمل (موجب تأخير / سالب تقديم)' : 'Working days (+ lag / - lead)'}
                    className="w-16 h-8 px-2 text-center rounded border border-app-border-strong bg-app-surface-alt font-mono text-xs"
                  />
                  <button
                    type="submit"
                    data-testid="add-succ-btn"
                    className="inline-flex items-center gap-1 h-8 px-3 rounded bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isAr ? 'ربط' : 'Link'}</span>
                  </button>
                </form>
              </div>
            </div>
          ) : tab === 'steps' ? (
            <div className="space-y-4 text-xs" data-testid="activity-steps-panel">
              {/* Drive Physical % Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-app-border bg-app-surface-alt p-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="drive-physical-steps-toggle"
                    checked={Boolean(activity.drivePhysicalFromSteps)}
                    onChange={(e) =>
                      void setDrivePhysicalFromSteps(activity.id, e.target.checked)
                    }
                    className="h-4 w-4 accent-brand"
                  />
                  <div>
                    <div className="font-bold text-text-primary">{t.steps.drivePhysicalLabel}</div>
                    <div className="text-[11px] text-text-muted">{t.steps.drivePhysicalHint}</div>
                  </div>
                </label>
                <div className="flex items-center gap-3 font-mono text-[11px]" dir="ltr">
                  <div className="px-2.5 py-1 rounded bg-app-surface border border-app-border">
                    <span className="text-text-muted">Wt: </span>
                    <span className="font-bold text-text-primary" data-testid="steps-total-weight">
                      {totalStepWeight}
                    </span>
                  </div>
                  <div className="px-2.5 py-1 rounded bg-brand/10 border border-brand/30 text-brand font-bold">
                    <span data-testid="steps-computed-pct">{computedStepPct.toFixed(1)}%</span>
                  </div>
                </div>
              </div>

              {/* Template Picker + Add Step */}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  data-testid="step-template-select"
                  value={selectedTemplateId}
                  onChange={(e) => setSelectedTemplateId(e.target.value)}
                  className="flex-1 min-w-[200px] h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt text-xs"
                >
                  {STEP_TEMPLATES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {isAr ? `${tpl.nameAr} — ${tpl.descriptionAr}` : `${tpl.name} — ${tpl.descriptionEn}`}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="apply-step-template-btn"
                  onClick={() => void handleApplyTemplate()}
                  className="h-8 px-3 rounded bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
                >
                  {t.steps.applyTemplateBtn}
                </button>
                <button
                  type="button"
                  data-testid="add-step-btn"
                  onClick={() => void handleAddStep()}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt hover:bg-app-border/60 font-semibold cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t.steps.addStepBtn}</span>
                </button>
              </div>

              {/* Steps Weighted Progress Bar */}
              <div className="h-2 w-full rounded-full bg-app-surface-alt overflow-hidden border border-app-border">
                <div
                  className="h-full bg-positive transition-all duration-200"
                  style={{ width: `${Math.min(100, Math.max(0, computedStepPct))}%` }}
                />
              </div>

              {/* Steps List */}
              <div className="rounded-lg border border-app-border overflow-hidden">
                <table className="w-full text-xs border-collapse" data-testid="activity-steps-table">
                  <thead className="bg-app-surface-alt border-b border-app-border text-text-muted">
                    <tr>
                      <th className="py-1.5 px-2 w-9 text-center">✓</th>
                      <th className="py-1.5 px-2 text-start">{t.steps.colStepName}</th>
                      <th className="py-1.5 px-2 w-20 text-center">{t.steps.colWeight}</th>
                      <th className="py-1.5 px-2 w-24 text-center">{t.steps.colPercent}</th>
                      <th className="py-1.5 px-2 w-20 text-center">{isAr ? 'ترتيب' : 'Order'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border">
                    {stepsForActivity.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-text-muted">
                          {t.steps.emptyState}
                        </td>
                      </tr>
                    ) : (
                      stepsForActivity.map((st, idx) => (
                        <tr key={st.id} data-testid={`step-row-${idx}`} className="hover:bg-app-surface-alt/40">
                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="checkbox"
                              checked={st.completed}
                              onChange={(e) =>
                                void handleUpdateStep(st.id, (cur) =>
                                  toggleStepCompleted(cur, e.target.checked),
                                )
                              }
                              className="h-4 w-4 accent-positive cursor-pointer"
                            />
                          </td>
                          <td className="py-1.5 px-2">
                            <input
                              type="text"
                              value={st.name}
                              onChange={(e) =>
                                void handleUpdateStep(st.id, (cur) => ({
                                  ...cur,
                                  name: e.target.value,
                                }))
                              }
                              className="w-full h-7 px-2 rounded border border-transparent hover:border-app-border focus:border-brand bg-transparent"
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={st.weight}
                              onChange={(e) =>
                                void handleUpdateStep(st.id, (cur) => ({
                                  ...cur,
                                  weight: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                              className="w-16 h-7 px-1 text-center rounded border border-app-border bg-app-surface-alt font-mono"
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              data-testid={`step-pct-input-${idx}`}
                              value={st.percentComplete}
                              onChange={(e) =>
                                void handleUpdateStep(st.id, (cur) =>
                                  updateStepPercent(cur, Number(e.target.value) || 0),
                                )
                              }
                              className="w-16 h-7 px-1 text-center rounded border border-app-border bg-app-surface-alt font-mono"
                            />
                          </td>
                          <td className="py-1.5 px-2">
                            <div className="flex items-center justify-center gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => void handleMoveStep(idx, -1)}
                                className="p-1 text-text-muted hover:text-brand disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === stepsForActivity.length - 1}
                                onClick={() => void handleMoveStep(idx, 1)}
                                className="p-1 text-text-muted hover:text-brand disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteStep(st.id)}
                                className="p-1 text-text-muted hover:text-critical cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <>
          {/* Core Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'اسم النشاط (إنجليزي)' : 'Name (EN)'}
              </span>
              <input
                type="text"
                value={activity.name}
                onChange={(e) => void updateActivity(activity.id, { name: e.target.value })}
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'اسم النشاط (عربي)' : 'Name (AR)'}
              </span>
              <input
                type="text"
                dir="rtl"
                value={activity.nameAr}
                onChange={(e) => void updateActivity(activity.id, { nameAr: e.target.value })}
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {t.steps.activityTypeLabel}
              </span>
              <select
                data-testid="inspector-node-type"
                value={getActivityP6Type(activity)}
                onChange={(e) => {
                  const nextP6Type = e.target.value as P6ActivityType;
                  void updateActivity(
                    activity.id,
                    activityTypeToPatch(nextP6Type, activity.durationDays),
                  );
                }}
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
              >
                {P6_ACTIVITY_TYPES.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {isAr ? opt.labelAr : opt.labelEn}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'نوع المدة (Duration Type)' : 'Duration Type'}
              </span>
              <select
                data-testid="inspector-duration-type"
                value={getActivityDurationType(activity)}
                onChange={(e) =>
                  void updateActivity(activity.id, {
                    durationType: e.target.value as P6DurationType,
                  })
                }
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
              >
                {P6_DURATION_TYPES.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {isAr ? opt.labelAr : opt.labelEn}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'المدة (أيام عمل)' : 'Duration (working days)'}
              </span>
              <DraftNumberInput
                testId="inspector-duration-input"
                min={0}
                disabled={isSummaryOrEffortActivity(activity)}
                title={isSummaryOrEffortActivity(activity) ? t.steps.loeDerivedDurHint : undefined}
                value={
                  isSummaryOrEffortActivity(activity)
                    ? (scheduled?.derivedDurationDays ?? activity.durationDays)
                    : activity.durationDays
                }
                onCommit={(dur) =>
                  updateActivity(activity.id, {
                    durationDays: dur,
                    nodeType: dur === 0 ? 'milestone' : 'task',
                    p6ActivityType: dur === 0 ? 'TT_FinMile' : getActivityP6Type(activity) === 'TT_Rsrc' ? 'TT_Rsrc' : 'TT_Task',
                  })
                }
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono disabled:opacity-60"
              />
            </label>

            <label className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-text-secondary">
                  {isAr ? 'تقويم النشاط' : 'Activity Calendar'}
                </span>
                {activity.calendarId && activity.calendarId !== project?.defaultCalendarId && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 font-semibold">
                    {isAr ? 'مخصص' : 'Override'}
                  </span>
                )}
              </div>
              <select
                data-testid="inspector-calendar-select"
                value={activity.calendarId ?? ''}
                onChange={(e) =>
                  void updateActivity(activity.id, { calendarId: e.target.value || null })
                }
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
              >
                {(() => {
                  const defCal = calendars.find((c) => c.id === project?.defaultCalendarId) ?? calendars[0];
                  const defName = defCal ? (isAr ? defCal.nameAr : defCal.name) : '';
                  return (
                    <option value="">
                      {isAr
                        ? `استخدام تقويم المشروع (${defName})`
                        : `Use Project Calendar (${defName})`}
                    </option>
                  );
                })()}
                {calendars.map((c) => {
                  const workCount = c.workingDays.filter(Boolean).length;
                  return (
                    <option key={c.id} value={c.id}>
                      {isAr
                        ? `${c.nameAr} (${workCount} ي/أسبوع)`
                        : `${c.name} (${workCount}d/wk)`}
                    </option>
                  );
                })}
              </select>
              {(() => {
                if (getActivityP6Type(activity) !== 'TT_Rsrc') return null;
                const firstAsg = assignments.find((a) => a.activityId === activity.id);
                const primaryRes = firstAsg ? resources.find((r) => r.id === firstAsg.resourceId) : undefined;
                const resCal = primaryRes?.calendarId
                  ? calendars.find((c) => c.id === primaryRes.calendarId)
                  : undefined;
                if (!resCal) return null;
                return (
                  <p className="text-[10px] text-sky-600 dark:text-sky-300 mt-0.5">
                    {isAr
                      ? `يُدار النشاط بتقويم المورد الأساسي (${primaryRes?.nameAr ?? primaryRes?.name}): ${resCal.nameAr}`
                      : `Driven by primary resource calendar (${primaryRes?.name}): ${resCal.name}`}
                  </p>
                );
              })()}
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'الإنجاز الفعلي (Physical %)' : 'Physical % Complete'}
              </span>
              <input
                type="number"
                min={0}
                max={100}
                disabled={Boolean(activity.drivePhysicalFromSteps)}
                title={activity.drivePhysicalFromSteps ? t.steps.drivePhysicalHint : undefined}
                value={activity.physicalPercentComplete}
                onChange={(e) =>
                  void updateActivity(activity.id, {
                    physicalPercentComplete: Number(e.target.value) || 0,
                  })
                }
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono disabled:opacity-60"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'إنجاز المدة (Duration %)' : 'Duration % Complete'}
              </span>
              <DraftNumberInput
                min={0}
                max={100}
                value={activity.durationPercentComplete}
                onCommit={(pct) =>
                  updateActivity(activity.id, {
                    durationPercentComplete: pct,
                  })
                }
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>

          {/* Primavera P6 Primary & Secondary Constraints Panel */}
          {(() => {
            const pair = getActivityConstraintPair(activity);
            const pairValidation = validateConstraintPair(pair.primaryType, pair.secondaryType);
            const hasMandatory =
              isMandatoryConstraint(pair.primaryType) || isMandatoryConstraint(pair.secondaryType);
            const primaryRequiresDate = constraintRequiresDate(pair.primaryType);
            const secondaryRequiresDate = constraintRequiresDate(pair.secondaryType);
            const hideAlapOnSecondary = primaryRequiresDate;

            return (
              <div
                data-testid="inspector-constraints-panel"
                className="rounded-lg border border-app-border bg-app-surface-alt/50 p-3 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
                    {isAr ? 'القيود الزمنية (Primavera P6 Constraints)' : 'Constraints (Primavera P6)'}
                  </h3>
                  {(pair.primaryType !== 'NONE' || pair.secondaryType !== 'NONE') && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {pair.primaryType !== 'NONE' && (
                        <span
                          data-testid="inspector-constraint-badge"
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap ${
                            isMandatoryConstraint(pair.primaryType)
                              ? 'bg-critical/15 text-critical'
                              : isHardConstraint(pair.primaryType) || (scheduled && scheduled.totalFloat < 0)
                                ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                : 'bg-brand-soft text-brand'
                          }`}
                        >
                          {getConstraintLabel(pair.primaryType, locale)}
                          {pair.primaryDate ? (
                            <span dir="ltr" className="font-mono font-bold">
                              {` · ${pair.primaryDate}`}
                            </span>
                          ) : null}
                        </span>
                      )}
                      {pair.secondaryType !== 'NONE' && (
                        <span
                          data-testid="inspector-secondary-constraint-badge"
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap ${
                            isMandatoryConstraint(pair.secondaryType)
                              ? 'bg-critical/15 text-critical'
                              : isHardConstraint(pair.secondaryType)
                                ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                : 'bg-brand-soft text-brand'
                          }`}
                        >
                          {getConstraintLabel(pair.secondaryType, locale)}
                          {pair.secondaryDate ? (
                            <span dir="ltr" className="font-mono font-bold">
                              {` · ${pair.secondaryDate}`}
                            </span>
                          ) : null}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Primary Constraint */}
                  <div className="space-y-1.5 rounded-md border border-app-border/70 bg-app-surface p-2.5">
                    <div className="text-[10.5px] font-bold text-text-secondary">
                      {isAr ? 'القيد الأساسي (Primary)' : 'Primary'}
                    </div>
                    <select
                      data-testid="inspector-constraint-type"
                      value={pair.primaryType}
                      onChange={(e) => {
                        const nextType = normalizeConstraintType(e.target.value) as ConstraintType;
                        void updateActivity(activity.id, {
                          constraintType: nextType,
                          ...(!constraintRequiresDate(nextType) ? { constraintDate: undefined } : {}),
                        });
                      }}
                      className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt text-xs"
                    >
                      {P6_CONSTRAINT_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {isAr ? opt.labelAr : opt.labelEn}
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-1 items-center">
                      <input
                        type="date"
                        data-testid="inspector-constraint-date"
                        disabled={!primaryRequiresDate}
                        value={pair.primaryDate ?? ''}
                        onChange={(e) =>
                          void updateActivity(activity.id, {
                            constraintDate: e.target.value || undefined,
                          })
                        }
                        className="flex-1 min-w-0 h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono text-xs disabled:opacity-40"
                      />
                      {(pair.primaryType !== 'NONE' || activity.constraintDate) && (
                        <button
                          type="button"
                          data-testid="clear-constraint-btn"
                          onClick={() =>
                            void updateActivity(activity.id, {
                              constraintType: 'NONE',
                              constraintDate: undefined,
                            })
                          }
                          title={isAr ? 'مسح القيد الأساسي' : 'Clear Primary constraint'}
                          className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded border border-app-border-strong bg-app-surface-alt text-text-muted hover:text-critical hover:border-critical cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Secondary Constraint */}
                  <div className="space-y-1.5 rounded-md border border-app-border/70 bg-app-surface p-2.5">
                    <div className="text-[10.5px] font-bold text-text-secondary">
                      {isAr ? 'القيد الثانوي (Secondary)' : 'Secondary'}
                    </div>
                    <select
                      data-testid="inspector-secondary-constraint-type"
                      value={pair.secondaryType}
                      onChange={(e) => {
                        const nextType = normalizeConstraintType(e.target.value);
                        void updateActivity(activity.id, {
                          secondaryConstraintType: nextType === 'NONE' ? undefined : nextType,
                          ...(!constraintRequiresDate(nextType)
                            ? { secondaryConstraintDate: undefined }
                            : {}),
                        });
                      }}
                      className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt text-xs"
                    >
                      {P6_CONSTRAINT_OPTIONS.filter(
                        (opt) => !(hideAlapOnSecondary && opt.id === 'CS_ALAP' && pair.secondaryType !== 'CS_ALAP'),
                      ).map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {isAr ? opt.labelAr : opt.labelEn}
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-1 items-center">
                      <input
                        type="date"
                        data-testid="inspector-secondary-constraint-date"
                        disabled={!secondaryRequiresDate}
                        value={pair.secondaryDate ?? ''}
                        onChange={(e) =>
                          void updateActivity(activity.id, {
                            secondaryConstraintDate: e.target.value || undefined,
                          })
                        }
                        className="flex-1 min-w-0 h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono text-xs disabled:opacity-40"
                      />
                      {(pair.secondaryType !== 'NONE' || activity.secondaryConstraintDate) && (
                        <button
                          type="button"
                          data-testid="clear-secondary-constraint-btn"
                          onClick={() =>
                            void updateActivity(activity.id, {
                              secondaryConstraintType: undefined,
                              secondaryConstraintDate: undefined,
                            })
                          }
                          title={isAr ? 'مسح القيد الثانوي' : 'Clear Secondary constraint'}
                          className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded border border-app-border-strong bg-app-surface-alt text-text-muted hover:text-critical hover:border-critical cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {hasMandatory && (
                  <div
                    data-testid="mandatory-constraint-warning"
                    className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300 font-medium"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      {isAr
                        ? 'تنبيه: القيد الإلزامي (Mandatory Start / Finish) يتجاوز منطق العلاقات السابقة واللاحقة وقد يسبب سماحاً سالباً.'
                        : 'Mandatory Start / Finish overrides predecessor & successor network logic and may create negative float.'}
                    </span>
                  </div>
                )}

                {!pairValidation.ok && (
                  <div
                    data-testid="constraint-pair-warning"
                    className="flex items-start gap-2 rounded-md border border-critical/35 bg-critical-soft px-2.5 py-1.5 text-[11px] text-critical font-medium"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>{isAr ? pairValidation.warningAr : pairValidation.warningEn}</span>
                  </div>
                )}
              </div>
            );
          })()}
          </div>

          {/* Status & Actuals Card */}
          <div
            className="rounded-lg border border-app-border bg-app-surface-alt/70 p-3.5 space-y-3 text-xs"
            data-testid="status-actuals-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                {t.actuals.sectionTitle}
              </h3>
              <div className="inline-flex rounded-md border border-app-border bg-app-surface overflow-hidden">
                {(['not_started', 'in_progress', 'completed'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    data-testid={`status-btn-${st}`}
                    onClick={() => void handleStatusChange(st)}
                    className={`h-7 px-2.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                      currentStatus === st
                        ? st === 'completed'
                          ? 'bg-positive text-white'
                          : st === 'in_progress'
                            ? 'bg-brand text-white'
                            : 'bg-app-border-strong text-text-primary'
                        : 'text-text-secondary hover:bg-app-surface-alt'
                    }`}
                  >
                    {st === 'not_started'
                      ? t.actuals.notStarted
                      : st === 'in_progress'
                        ? t.actuals.inProgress
                        : t.actuals.completed}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label className="space-y-1">
                <span className="font-semibold text-text-secondary">{t.actuals.actualStart}</span>
                <div className="flex gap-1">
                  <input
                    type="date"
                    data-testid="actual-start-input"
                    value={activity.actualStart ?? ''}
                    onChange={(e) => void handleActualStartChange(e.target.value)}
                    className="flex-1 h-8 px-2 rounded border border-app-border-strong bg-app-surface font-mono text-xs"
                  />
                  {activity.actualStart && (
                    <button
                      type="button"
                      data-testid="clear-actual-start-btn"
                      onClick={() => void handleActualStartChange('')}
                      title={t.common.close}
                      className="h-8 w-7 inline-flex items-center justify-center rounded border border-app-border bg-app-surface text-text-muted hover:text-critical cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </label>

              <label className="space-y-1">
                <span className="font-semibold text-text-secondary">{t.actuals.actualFinish}</span>
                <div className="flex gap-1">
                  <input
                    type="date"
                    data-testid="actual-finish-input"
                    value={activity.actualFinish ?? ''}
                    onChange={(e) => void handleActualFinishChange(e.target.value)}
                    className="flex-1 h-8 px-2 rounded border border-app-border-strong bg-app-surface font-mono text-xs"
                  />
                  {activity.actualFinish && (
                    <button
                      type="button"
                      data-testid="clear-actual-finish-btn"
                      onClick={() => void handleActualFinishChange('')}
                      title={t.common.close}
                      className="h-8 w-7 inline-flex items-center justify-center rounded border border-app-border bg-app-surface text-text-muted hover:text-critical cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </label>

              <label className="space-y-1">
                <span className="font-semibold text-text-secondary">{t.actuals.remainingDuration}</span>
                <DraftNumberInput
                  min={0}
                  testId="remaining-duration-input"
                  disabled={currentStatus === 'completed' || isMilestone || activity.nodeType === 'loe'}
                  value={computedRemDur}
                  onCommit={(rem) => handleRemainingDurationChange(rem)}
                  className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface font-mono text-xs disabled:opacity-50"
                />
              </label>
            </div>

            {actualDateError && (
              <div
                role="alert"
                data-testid="actual-date-error"
                className="flex items-center gap-1.5 text-[11px] font-semibold text-critical"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{actualDateError}</span>
              </div>
            )}
            {dcmaInvalidDateHint && (
              <div
                data-testid="actual-date-dcma-warning"
                className="flex items-center gap-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {t.actuals.afterDataDateWarning.replace(
                    '{date}',
                    isAr ? `\u2066${dataDate}\u2069` : dataDate,
                  )}
                </span>
              </div>
            )}
          </div>

          {/* Computed CPM Summary Strip */}
          {scheduled && (() => {
            const actCalObj =
              calendars.find((c) => c.id === (activity.calendarId ?? project?.defaultCalendarId)) ??
              calendars[0];
            const actCalEng = actCalObj ? new CalendarEngine(actCalObj) : undefined;
            const fmtD = (iso: string, role: 'start' | 'finish') =>
              formatDateWithTime(iso, role, timeDisplayMode, actCalEng);
            return (
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center text-[11px] p-2.5 rounded-lg bg-app-surface-alt border border-app-border font-mono tabular-nums">
                <div>
                  <div className="text-text-muted">ES</div>
                  <div className="font-semibold text-text-primary text-[10.5px]">{fmtD(scheduled.earlyStart, 'start')}</div>
                </div>
                <div>
                  <div className="text-text-muted">EF</div>
                  <div className="font-semibold text-text-primary text-[10.5px]">{fmtD(scheduled.earlyFinish, 'finish')}</div>
                </div>
                <div>
                  <div className="text-text-muted">LS</div>
                  <div className="font-semibold text-text-secondary text-[10.5px]">{fmtD(scheduled.lateStart, 'start')}</div>
                </div>
                <div>
                  <div className="text-text-muted">LF</div>
                  <div className="font-semibold text-text-secondary text-[10.5px]">{fmtD(scheduled.lateFinish, 'finish')}</div>
                </div>
                <div>
                  <div className="text-text-muted">TF</div>
                  <div
                    className={`font-bold ${
                      scheduled.isCritical ? 'text-critical' : 'text-text-primary'
                    }`}
                  >
                    {scheduled.totalFloat}d
                  </div>
                </div>
                <div>
                  <div className="text-text-muted">FF</div>
                  <div className="font-semibold text-text-primary">{scheduled.freeFloat}d</div>
                </div>
              </div>
            );
          })()}

          {/* Quick-Jump Bar to Relationships Tab */}
          <button
            type="button"
            data-testid="details-quick-jump-relationships"
            onClick={() => setTab('relationships')}
            className="w-full px-3.5 py-2.5 rounded-lg border border-app-border bg-app-surface-alt/70 hover:border-brand hover:bg-brand-soft/40 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors group"
          >
            <span className="flex items-center gap-2 text-text-secondary font-medium min-w-0">
              <GitFork className="h-3.5 w-3.5 text-brand shrink-0" />
              <span className="truncate">
                {isAr
                  ? `العلاقات: ${predecessors.length} سابق · ${successors.length} لاحق`
                  : `Relationships: ${predecessors.length} Predecessors · ${successors.length} Successors`}
              </span>
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-brand group-hover:underline shrink-0 whitespace-nowrap">
              <span>{isAr ? 'عرض وتعديل' : 'View / Edit'}</span>
              {isAr ? <ArrowLeft className="h-3.5 w-3.5" /> : <ArrowRight className="h-3.5 w-3.5" />}
            </span>
          </button>

          {/* P6 Activity Codes Assignment */}
          {activityCodeTypes.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-app-border">
              <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                {isAr ? 'أكواد الأنشطة (Activity Codes)' : 'Activity Codes'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {activityCodeTypes.map((ct) => {
                  const opts = activityCodeValues.filter((v) => v.codeTypeId === ct.id);
                  const currentVal = activity.codeValues?.[ct.id] ?? '';
                  return (
                    <label key={ct.id} className="flex flex-col gap-1 text-xs">
                      <span className="text-[11px] font-medium text-text-secondary">
                        {isAr ? ct.nameAr : ct.name}
                      </span>
                      <select
                        value={currentVal}
                        data-testid={`inspector-code-${ct.id}`}
                        onChange={(e) =>
                          void assignActivityCode(activity.id, ct.id, e.target.value || null)
                        }
                        className="h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt text-xs"
                      >
                        <option value="">{isAr ? '— غير مصنّف —' : '— Unassigned —'}</option>
                        {opts.map((cv) => (
                          <option key={cv.id} value={cv.id}>
                            {cv.code} — {isAr ? cv.nameAr : cv.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Assigned Resources & P6 Distribution Curves */}
          {(() => {
            const actAsgs = assignments.filter((a) => a.activityId === activity.id);
            if (actAsgs.length === 0) return null;
            const resMap = new Map(resources.map((r) => [r.id, r]));
            return (
              <div className="space-y-2 pt-2 border-t border-app-border">
                <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                  {isAr ? 'الموارد ومنحنيات التوزيع (P6 Curves)' : 'Assigned Resources & Curves'}
                </h3>
                <div className="rounded-lg border border-app-border divide-y divide-app-border overflow-hidden text-xs">
                  {actAsgs.map((asg) => {
                    const r = resMap.get(asg.resourceId);
                    return (
                      <div key={asg.id} className="flex items-center justify-between gap-2 px-3 py-2 bg-app-surface">
                        <div className="min-w-0 truncate">
                          <span className="font-mono font-bold text-brand me-2">{r?.code ?? '?'}</span>
                          <span className="text-text-secondary">{r ? (isAr ? r.nameAr : r.name) : ''}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <CurveSparkline curveId={asg.curveId ?? 'linear'} width={48} height={18} />
                          <select
                            value={asg.curveId ?? 'linear'}
                            onChange={(e) =>
                              void upsertAssignment({
                                ...asg,
                                curveId: e.target.value as ResourceCurveId,
                              })
                            }
                            className="h-7 px-1.5 rounded border border-app-border bg-app-surface-alt text-[11px]"
                          >
                            {RESOURCE_CURVES.map((cv) => (
                              <option key={cv.id} value={cv.id}>
                                {isAr ? cv.labelAr : cv.labelEn}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
