import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  CheckSquare,
  Coins,
  FileText,
  Info,
  Link2,
  ListChecks,
  Plus,
  Tags,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import { SegmentedTabs } from '@/components/common/SegmentedTabs';
import { SearchableActivityPicker } from '@/components/common/SearchableActivityPicker';
import { RelationshipColumnsPopover } from './RelationshipColumnsPopover';
import {
  CodesTabPanel,
  ExpensesTabPanel,
  NotebookTabPanel,
  ResourcesTabPanel,
  StatusTabPanel,
  SummaryTabPanel,
} from './ActivityDetailExtraTabs';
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
import { CalendarEngine } from '@/engine/calendar';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore, type P6DetailsTab } from '@/store/useUIStore';
import { getDictionary } from '@/i18n';
import type { DependencyType, PercentCompleteType } from '@/types/domain';
import type { ActivityStep } from '@/types/steps';
import {
  P6_ACTIVITY_TYPES,
  P6_DURATION_TYPES,
  activityTypeToPatch,
  getActivityDurationType,
  getActivityP6Type,
  getMilestoneEffectiveDate,
  isMilestoneType,
  isSummaryOrEffortActivity,
  suggestDefaultLinkType,
  type P6ActivityType,
  type P6DurationType,
} from '@/utils/activityTypes';
import {
  PERCENT_COMPLETE_TYPES,
  normalizePercentCompleteType,
} from '@/utils/activityDetails';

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
  className?: string;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === '' || trimmed === '-') {
      setDraft(String(value));
      return;
    }
    let parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    parsed = Math.round(parsed);
    if (min !== undefined) parsed = Math.max(min, parsed);
    if (max !== undefined) parsed = Math.min(max, parsed);
    setDraft(String(parsed));
    if (parsed !== value) {
      void onCommit(parsed);
    }
  };

  return (
    <input
      type="number"
      data-testid={testId}
      min={min}
      max={max}
      disabled={disabled}
      title={title}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          (e.currentTarget as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setDraft(String(value));
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      className={className}
    />
  );
}

interface ActivityDetailsTabsProps {
  activityId: string;
  activeTab: P6DetailsTab;
  onTabChange: (tab: P6DetailsTab) => void;
  onJumpToActivity: (targetId: string) => void;
  compact?: boolean;
}

export function ActivityDetailsTabs({
  activityId,
  activeTab,
  onTabChange,
  onJumpToActivity,
  compact = false,
}: ActivityDetailsTabsProps) {
  const {
    locale,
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
    activitySteps,
    resources,
    assignments,
    schedule,
    updateActivity,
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
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(STEP_TEMPLATES[0]!.id);

  useEffect(() => {
    setCycleError(null);
    setSuccCycleError(null);
    setNewPredId('');
    setNewSuccId('');
    setNewLagDraft('0');
    setNewSuccLagDraft('0');
  }, [activityId]);

  const stepsForActivity = useMemo(
    () =>
      activitySteps
        .filter((s) => s.activityId === activityId)
        .sort((a, b) => a.order - b.order),
    [activitySteps, activityId],
  );

  const activity = activities.find((a) => a.id === activityId);
  if (!activity) return null;

  const scheduled = schedule?.ok ? schedule.activities[activity.id] : undefined;
  const predecessors = dependencies.filter((d) => d.successorId === activity.id);
  const successors = dependencies.filter((d) => d.predecessorId === activity.id);
  const actMap = new Map(activities.map((a) => [a.id, a]));
  const excludedPredIds = new Set([activity.id, ...predecessors.map((d) => d.predecessorId)]);
  const excludedSuccIds = new Set([activity.id, ...successors.map((d) => d.successorId)]);
  const totalStepWeight = computeStepsTotalWeight(stepsForActivity);
  const computedStepPct = computePhysicalPercentFromSteps(stepsForActivity);
  const actAsgs = assignments.filter((a) => a.activityId === activity.id);
  const expCount = activity.expenses?.length ?? 0;
  const noteCount = activity.notebookEntries?.length ?? 0;

  const isDepDriving = (depId: string): boolean => {
    if (!schedule?.ok) return false;
    return (
      schedule.drivingDependencyIds.has(depId) ||
      Boolean(schedule.dependencies[depId]?.isDriving)
    );
  };

  const renderStatusBadge = (a: typeof activity | undefined) => {
    const st = !a
      ? 'not_started'
      : isMilestoneType(getActivityP6Type(a))
        ? getMilestoneEffectiveDate(a) || a.physicalPercentComplete >= 100
          ? 'completed'
          : 'not_started'
        : a.actualFinish || a.physicalPercentComplete >= 100
          ? 'completed'
          : a.actualStart || a.physicalPercentComplete > 0
            ? 'in_progress'
            : 'not_started';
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

  const renderDrivingBadge = (depId: string) => {
    if (isDepDriving(depId)) {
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
    const parsedLag = Number.isFinite(Number(newSuccLagDraft)) ? Math.round(Number(newSuccLagDraft)) : 0;
    const res = await addDependency(activity.id, newSuccId, newSuccType, parsedLag);
    if (!res.ok) {
      setSuccCycleError(res.error.message);
      return;
    }
    setNewSuccId('');
    setNewSuccLagDraft('0');
    showToast(isAr ? 'تمت إضافة العلاقة وإعادة حساب CPM' : 'Relationship added & CPM recalculated', 'success');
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
    await replaceActivitySteps(
      activity.id,
      stepsForActivity.filter((s) => s.id !== stepId),
    );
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

  const renderRelTable = (kind: 'pred' | 'succ', links: typeof predecessors) => {
    const emptyText =
      kind === 'pred'
        ? isAr ? 'لا توجد علاقات سابقة' : 'No predecessors linked'
        : isAr ? 'لا توجد علاقات لاحقة' : 'No successors linked';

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
                <th className="px-2.5 py-2 text-start whitespace-nowrap min-w-[160px]">
                  {isAr ? 'اسم النشاط' : 'Activity Name'}
                </th>
                {visibleRelCols.map((col) => {
                  const def = RELATIONSHIP_COLUMN_MAP[col.id];
                  return (
                    <th
                      key={col.id}
                      title={isAr ? def.labelAr : def.labelEn}
                      className={`px-2 py-2 whitespace-nowrap ${
                        def.align === 'center' ? 'text-center' : def.align === 'right' ? 'text-end' : 'text-start'
                      }`}
                    >
                      {isAr ? def.shortLabelAr : def.shortLabelEn}
                    </th>
                  );
                })}
                <th className="px-2 py-2 text-center whitespace-nowrap">{isAr ? 'النوع' : 'Type'}</th>
                <th className="px-2 py-2 text-center whitespace-nowrap">{isAr ? 'التأخير' : 'Lag'}</th>
                <th className="px-2 py-2 text-center whitespace-nowrap w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {links.map((d) => {
                const targetId = kind === 'pred' ? d.predecessorId : d.successorId;
                const linkedAct = actMap.get(targetId);
                const linkedSched = schedule?.ok ? schedule.activities[targetId] : undefined;
                const codeText = linkedAct?.activityCode ?? targetId;
                return (
                  <tr key={d.id} data-testid={`${kind}-row-${codeText}`} className="hover:bg-app-surface-alt/50">
                    <td className="sticky start-0 z-10 bg-app-surface px-2.5 py-1.5 border-e border-app-border/60 whitespace-nowrap">
                      <button
                        type="button"
                        data-testid={`jump-${kind}-${codeText}`}
                        onClick={() => linkedAct && onJumpToActivity(linkedAct.id)}
                        className="font-mono font-bold text-brand hover:underline cursor-pointer"
                      >
                        {codeText}
                      </button>
                    </td>
                    <td className="px-2.5 py-1.5 max-w-[220px]">
                      <button
                        type="button"
                        onClick={() => linkedAct && onJumpToActivity(linkedAct.id)}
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
                          } ${def.align === 'center' ? 'text-center' : def.align === 'right' ? 'text-end' : 'text-start'} ${toneCls}`}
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

  const tabItems: {
    id: P6DetailsTab;
    label: string;
    icon: React.ReactNode;
    badge?: number | string;
  }[] = [
    { id: 'general', label: isAr ? 'عام' : 'General', icon: <Info className="h-3.5 w-3.5" /> },
    { id: 'status', label: isAr ? 'الحالة' : 'Status', icon: <CheckSquare className="h-3.5 w-3.5" /> },
    {
      id: 'relationships',
      label: isAr ? 'العلاقات' : 'Relationships',
      icon: <Link2 className="h-3.5 w-3.5" />,
      badge: predecessors.length + successors.length,
    },
    {
      id: 'resources',
      label: isAr ? 'الموارد' : 'Resources',
      icon: <Users className="h-3.5 w-3.5" />,
      badge: actAsgs.length || undefined,
    },
    {
      id: 'expenses',
      label: isAr ? 'المصروفات' : 'Expenses',
      icon: <Coins className="h-3.5 w-3.5" />,
      badge: expCount || undefined,
    },
    { id: 'codes', label: isAr ? 'الأكواد' : 'Codes', icon: <Tags className="h-3.5 w-3.5" /> },
    {
      id: 'steps',
      label: isAr ? 'الخطوات' : 'Steps',
      icon: <ListChecks className="h-3.5 w-3.5" />,
      badge: stepsForActivity.length || undefined,
    },
    {
      id: 'notebook',
      label: isAr ? 'المفكرة' : 'Notebook',
      icon: <FileText className="h-3.5 w-3.5" />,
      badge: noteCount || undefined,
    },
    { id: 'summary', label: isAr ? 'الملخص' : 'Summary', icon: <BarChart3 className="h-3.5 w-3.5" /> },
  ];

  const padX = compact ? 'px-3' : 'px-5';

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Pinned Horizontally-Scrollable 9-Tab Bar */}
      <div className={`shrink-0 ${padX} py-2 border-b border-app-border bg-app-surface overflow-x-auto`}>
        <SegmentedTabs
          value={activeTab}
          onChange={onTabChange}
          size="sm"
          items={tabItems}
          ariaLabel={isAr ? 'تبويبات تفاصيل النشاط' : 'Activity Details Tabs'}
        />
      </div>

      {/* Scrollable Body */}
      <div className={`flex-1 min-h-0 overflow-y-auto ${padX} ${compact ? 'py-2.5' : 'py-4'}`}>
        {activeTab === 'general' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'رمز النشاط (ID)' : 'Activity ID'}
              </span>
              <input
                type="text"
                value={activity.activityCode}
                onChange={(e) => void updateActivity(activity.id, { activityCode: e.target.value })}
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'الاسم (EN)' : 'Activity Name (EN)'}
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
                {isAr ? 'الاسم (AR)' : 'Activity Name (AR)'}
              </span>
              <input
                type="text"
                value={activity.nameAr}
                onChange={(e) => void updateActivity(activity.id, { nameAr: e.target.value })}
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">WBS</span>
              <select
                value={activity.wbsId}
                onChange={(e) => void updateActivity(activity.id, { wbsId: e.target.value })}
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
              >
                {wbsNodes.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {isAr ? w.nameAr : w.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {t.steps.activityTypeLabel}
              </span>
              <select
                data-testid="inspector-node-type"
                value={getActivityP6Type(activity)}
                onChange={(e) =>
                  void updateActivity(
                    activity.id,
                    activityTypeToPatch(e.target.value as P6ActivityType, activity.durationDays),
                  )
                }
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
                {isAr ? 'نوع المدة' : 'Duration Type'}
              </span>
              <select
                data-testid="inspector-duration-type"
                value={getActivityDurationType(activity)}
                onChange={(e) =>
                  void updateActivity(activity.id, { durationType: e.target.value as P6DurationType })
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
                {isAr ? 'نوع نسبة الإنجاز' : '% Complete Type'}
              </span>
              <select
                value={normalizePercentCompleteType(activity.percentCompleteType)}
                onChange={(e) =>
                  void updateActivity(activity.id, {
                    percentCompleteType: e.target.value as PercentCompleteType,
                  })
                }
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
              >
                {PERCENT_COMPLETE_TYPES.map((pt) => (
                  <option key={pt.code} value={pt.code}>
                    {isAr ? pt.labelAr : pt.labelEn}
                  </option>
                ))}
              </select>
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
                  const wc = c.workingDays.filter(Boolean).length;
                  return (
                    <option key={c.id} value={c.id}>
                      {isAr ? `${c.nameAr} (${wc} ي/أسبوع)` : `${c.name} (${wc}d/wk)`}
                    </option>
                  );
                })}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'المورد الأساسي' : 'Primary Resource'}
              </span>
              <select
                value={activity.primaryResourceId ?? ''}
                onChange={(e) =>
                  void updateActivity(activity.id, { primaryResourceId: e.target.value || undefined })
                }
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
              >
                <option value="">{isAr ? '— بدون —' : '— None —'}</option>
                {actAsgs.map((a) => {
                  const r = resources.find((x) => x.id === a.resourceId);
                  if (!r) return null;
                  return (
                    <option key={r.id} value={r.id}>
                      [{r.code}] {isAr ? r.nameAr : r.name}
                    </option>
                  );
                })}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'المدة الأصلية (أيام)' : 'Original Duration (days)'}
              </span>
              <DraftNumberInput
                testId="inspector-duration-input"
                min={0}
                disabled={isSummaryOrEffortActivity(activity)}
                value={
                  isSummaryOrEffortActivity(activity)
                    ? (scheduled?.derivedDurationDays ?? activity.durationDays)
                    : activity.durationDays
                }
                onCommit={(dur) =>
                  updateActivity(activity.id, {
                    durationDays: dur,
                    nodeType: dur === 0 ? 'milestone' : 'task',
                    p6ActivityType:
                      dur === 0
                        ? 'TT_FinMile'
                        : getActivityP6Type(activity) === 'TT_Rsrc'
                          ? 'TT_Rsrc'
                          : 'TT_Task',
                  })
                }
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono disabled:opacity-60"
              />
            </label>
          </div>
        )}

        {activeTab === 'status' && (
          <StatusTabPanel activity={activity} scheduled={scheduled} isAr={isAr} />
        )}

        {activeTab === 'relationships' && (
          <div className="space-y-4" data-testid="inspector-relationships-panel">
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

            <div className="space-y-2" data-testid="inspector-predecessors-section">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-text-muted">
                <span>{isAr ? 'الأنشطة السابقة (Predecessors)' : 'Predecessors'}</span>
                <span className="px-1.5 py-0.5 rounded bg-app-surface-alt border border-app-border font-mono text-[10px] normal-case text-text-secondary">
                  {predecessors.length} · {predDrivingCount} {t.logic.driving}
                </span>
              </div>
              {cycleError && (
                <div role="alert" className="flex items-start gap-2 p-2 rounded-lg border border-critical/40 bg-critical-soft text-critical text-xs">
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
                    if (id) setNewType(suggestDefaultLinkType(actMap.get(id), activity));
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
                  className="w-16 h-8 px-2 text-center rounded border border-app-border-strong bg-app-surface-alt font-mono text-xs"
                />
                <button type="submit" className="inline-flex items-center gap-1 h-8 px-3 rounded bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer">
                  <Plus className="h-3.5 w-3.5" />
                  <span>{isAr ? 'ربط' : 'Link'}</span>
                </button>
              </form>
            </div>

            <div className="space-y-2 pt-2 border-t border-app-border" data-testid="inspector-successors-section">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-text-muted">
                <span>{isAr ? 'الأنشطة اللاحقة (Successors)' : 'Successors'}</span>
                <span className="px-1.5 py-0.5 rounded bg-app-surface-alt border border-app-border font-mono text-[10px] normal-case text-text-secondary">
                  {successors.length} · {succDrivingCount} {t.logic.driving}
                </span>
              </div>
              {succCycleError && (
                <div role="alert" className="flex items-start gap-2 p-2 rounded-lg border border-critical/40 bg-critical-soft text-critical text-xs">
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
                    if (id) setNewSuccType(suggestDefaultLinkType(activity, actMap.get(id)));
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
                  className="w-16 h-8 px-2 text-center rounded border border-app-border-strong bg-app-surface-alt font-mono text-xs"
                />
                <button type="submit" className="inline-flex items-center gap-1 h-8 px-3 rounded bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer">
                  <Plus className="h-3.5 w-3.5" />
                  <span>{isAr ? 'ربط' : 'Link'}</span>
                </button>
              </form>
            </div>
          </div>
        )}

        {activeTab === 'resources' && (
          <ResourcesTabPanel activity={activity} scheduled={scheduled} isAr={isAr} />
        )}

        {activeTab === 'expenses' && (
          <ExpensesTabPanel activity={activity} scheduled={scheduled} isAr={isAr} />
        )}

        {activeTab === 'codes' && (
          <CodesTabPanel activity={activity} scheduled={scheduled} isAr={isAr} />
        )}

        {activeTab === 'steps' && (
          <div className="space-y-3 text-xs" data-testid="activity-steps-panel">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-border bg-app-surface-alt p-2.5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(activity.drivePhysicalFromSteps)}
                  onChange={(e) => void setDrivePhysicalFromSteps(activity.id, e.target.checked)}
                  className="h-4 w-4 accent-brand"
                />
                <div>
                  <div className="font-bold text-text-primary">{t.steps.drivePhysicalLabel}</div>
                  <div className="text-[10px] text-text-muted">{t.steps.drivePhysicalHint}</div>
                </div>
              </label>
              <div className="flex items-center gap-2 font-mono text-[11px]" dir="ltr">
                <span className="px-2 py-0.5 rounded bg-app-surface border border-app-border">
                  Wt: <b>{totalStepWeight}</b>
                </span>
                <span className="px-2 py-0.5 rounded bg-brand/10 border border-brand/30 text-brand font-bold">
                  {computedStepPct.toFixed(1)}%
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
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
                onClick={() => void handleApplyTemplate()}
                className="h-8 px-3 rounded bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
              >
                {t.steps.applyTemplateBtn}
              </button>
              <button
                type="button"
                onClick={() => void handleAddStep()}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-semibold cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t.steps.addStepBtn}</span>
              </button>
            </div>

            <div className="rounded-lg border border-app-border overflow-hidden">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-app-surface-alt border-b border-app-border text-text-muted">
                  <tr>
                    <th className="py-1.5 px-2 w-8 text-center">✓</th>
                    <th className="py-1.5 px-2 text-start">{t.steps.colStepName}</th>
                    <th className="py-1.5 px-2 w-20 text-center">{t.steps.colWeight}</th>
                    <th className="py-1.5 px-2 w-20 text-center">{t.steps.colPercent}</th>
                    <th className="py-1.5 px-2 w-20 text-center">{isAr ? 'ترتيب' : 'Order'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-app-border">
                  {stepsForActivity.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-5 text-center text-text-muted">
                        {t.steps.emptyState}
                      </td>
                    </tr>
                  ) : (
                    stepsForActivity.map((st, idx) => (
                      <tr key={st.id} className="hover:bg-app-surface-alt/40">
                        <td className="py-1 px-2 text-center">
                          <input
                            type="checkbox"
                            checked={st.completed}
                            onChange={(e) =>
                              void handleUpdateStep(st.id, (cur) => toggleStepCompleted(cur, e.target.checked))
                            }
                            className="h-4 w-4 accent-positive"
                          />
                        </td>
                        <td className="py-1 px-2">
                          <input
                            type="text"
                            value={st.name}
                            onChange={(e) =>
                              void handleUpdateStep(st.id, (cur) => ({ ...cur, name: e.target.value }))
                            }
                            className="w-full h-7 px-2 rounded border border-transparent hover:border-app-border focus:border-brand bg-transparent"
                          />
                        </td>
                        <td className="py-1 px-2 text-center">
                          <input
                            type="number"
                            min={0}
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
                        <td className="py-1 px-2 text-center">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={st.percentComplete}
                            onChange={(e) =>
                              void handleUpdateStep(st.id, (cur) =>
                                updateStepPercent(cur, Number(e.target.value) || 0),
                              )
                            }
                            className="w-16 h-7 px-1 text-center rounded border border-app-border bg-app-surface-alt font-mono"
                          />
                        </td>
                        <td className="py-1 px-2">
                          <div className="flex items-center justify-center gap-0.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => void handleMoveStep(idx, -1)}
                              className="p-1 text-text-muted hover:text-brand disabled:opacity-30"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === stepsForActivity.length - 1}
                              onClick={() => void handleMoveStep(idx, 1)}
                              className="p-1 text-text-muted hover:text-brand disabled:opacity-30"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteStep(st.id)}
                              className="p-1 text-text-muted hover:text-critical"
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
        )}

        {activeTab === 'notebook' && (
          <NotebookTabPanel activity={activity} scheduled={scheduled} isAr={isAr} />
        )}

        {activeTab === 'summary' && (
          <SummaryTabPanel activity={activity} scheduled={scheduled} isAr={isAr} />
        )}
      </div>
    </div>
  );
}
