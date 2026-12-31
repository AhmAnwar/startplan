import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarX2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Flame,
  GitBranch,
  Link2Off,
  Lock,
  Milestone,
  Unlink,
  Wand2,
} from 'lucide-react';
import { compareScheduleLogicModes } from '@/engine/outOfSequence';
import {
  buildOOSResolutionPlans,
  exportOOSResolutionLog,
  type OOSFsStrategy,
  type OOSResolutionSelection,
} from '@/engine/oosResolver';
import {
  buildP6ScheduleLog,
  countP6HealthIssues,
  type P6LogOffender,
} from '@/engine/p6ScheduleLog';
import { exportP6LogExcel, exportP6LogPdf } from '@/engine/exporters/p6ScheduleLogExporter';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { ScheduleLogicMode } from '@/types/domain';
import { downloadBinaryFile } from '@/utils/download';

type IssueSectionId =
  | 'oos'
  | 'noPred'
  | 'noSucc'
  | 'mileLinks'
  | 'futureActuals'
  | 'unsatCstr'
  | 'unsatRels'
  | 'critical';

export function P6ScheduleHealthTab() {
  const { locale, setActiveView, setSelectedActivityId, setInspectorActivityId, showToast } =
    useUIStore();
  const {
    project,
    calendars,
    activities,
    dependencies,
    schedule,
    oosResolutionLog,
    getProjectBundle,
    updateProjectFields,
    applyOOSResolutionBatch,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [fsStrategy, setFsStrategy] = useState<OOSFsStrategy>('ss_actual_lag');
  const [chosenOptionIds, setChosenOptionIds] = useState<Record<string, string>>({});
  const [selectedDepIds, setSelectedDepIds] = useState<Set<string>>(new Set());
  const [resolving, setResolving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [manualToggle, setManualToggle] = useState<Partial<Record<IssueSectionId, boolean>>>({});

  const bundle = useMemo(
    () => (project && schedule?.ok ? getProjectBundle() : null),
    [project, calendars, activities, dependencies, schedule, getProjectBundle],
  );

  const log = useMemo(
    () => (bundle && schedule?.ok ? buildP6ScheduleLog(bundle, schedule) : null),
    [bundle, schedule],
  );

  const modeReport = useMemo(
    () => (bundle ? compareScheduleLogicModes(bundle) : null),
    [bundle],
  );

  const oosPlans = useMemo(() => {
    if (!log || !project) return [];
    const sorted = [...log.outOfSequence.items].sort((a, b) =>
      a.isHistorical === b.isHistorical ? 0 : a.isHistorical ? 1 : -1,
    );
    return buildOOSResolutionPlans(sorted, activities, dependencies, calendars, {
      defaultFsStrategy: fsStrategy,
      defaultCalendarId: project.defaultCalendarId,
    });
  }, [log, project, activities, dependencies, calendars, fsStrategy]);

  const sortedCritical = useMemo(() => {
    if (!log || !schedule?.ok) return [];
    return [...log.criticalActivities].sort((a, b) => {
      const sa = schedule.activities[a.activityId]?.earlyStart ?? '';
      const sb = schedule.activities[b.activityId]?.earlyStart ?? '';
      return sa.localeCompare(sb);
    });
  }, [log, schedule]);

  if (!project || !schedule?.ok || !log) return null;

  const totalActionable = countP6HealthIssues(log);
  const currentMode: ScheduleLogicMode = project.scheduleLogicMode ?? 'retained_logic';

  const getChosenOption = (plan: (typeof oosPlans)[number]) => {
    const manualId = chosenOptionIds[plan.item.dependencyId];
    return (
      plan.options.find((o) => o.id === manualId && !o.disabled) ??
      plan.options.find((o) => o.id === plan.recommendedOptionId) ??
      plan.options[0]!
    );
  };

  const actionablePlans = oosPlans.filter((p) => !p.item.isHistorical);
  const validSelectedDepIds = actionablePlans
    .map((p) => p.item.dependencyId)
    .filter((id) => selectedDepIds.has(id));
  const allSelected =
    actionablePlans.length > 0 && validSelectedDepIds.length === actionablePlans.length;

  const handleToggleSelectAll = () => {
    if (allSelected) setSelectedDepIds(new Set());
    else setSelectedDepIds(new Set(actionablePlans.map((p) => p.item.dependencyId)));
  };

  const handleToggleRow = (depId: string) => {
    setSelectedDepIds((prev) => {
      const next = new Set(prev);
      if (next.has(depId)) next.delete(depId);
      else next.add(depId);
      return next;
    });
  };

  const handleApplySelections = async (selections: OOSResolutionSelection[]) => {
    if (selections.length === 0) return;
    setResolving(true);
    try {
      const res = await applyOOSResolutionBatch(selections);
      if (res.appliedCount > 0) {
        setSelectedDepIds((prev) => {
          const next = new Set(prev);
          for (const s of selections) next.delete(s.dependencyId);
          return next;
        });
        showToast(
          isAr
            ? `تم حل ${res.appliedCount} تعارض تسلسل — يمكنك التراجع عبر Ctrl+Z`
            : `Resolved ${res.appliedCount} OOS link(s) — Undo (Ctrl+Z) available`,
          'success',
        );
      } else {
        showToast(
          isAr
            ? 'لا يوجد تغيير فعلي — اختر العكس أو الحذف.'
            : 'No effective change — choose Reverse or Remove.',
          'info',
        );
      }
    } finally {
      setResolving(false);
    }
  };

  const handleExportLog = () => {
    const bytes = exportOOSResolutionLog(oosResolutionLog, locale);
    downloadBinaryFile(
      'StartPlan_OOS_Resolution_Log.xlsx',
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(
      isAr ? 'تم تصدير سجل حل OOS (.xlsx)' : 'Exported StartPlan_OOS_Resolution_Log.xlsx',
      'success',
    );
  };

  const handleExportExcel = () => {
    const bytes = exportP6LogExcel(log, project.code, locale);
    downloadBinaryFile(
      `${project.code}-Schedule-Health-P6-F9-${log.dataDate}.xlsx`,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(
      isAr ? 'تم تصدير تقرير صحة الجدول (Excel)' : 'Exported Schedule Health (P6 F9) to Excel',
      'success',
    );
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const bytes = await exportP6LogPdf(log, project.code, locale);
      downloadBinaryFile(
        `${project.code}-Schedule-Health-P6-F9-${log.dataDate}.pdf`,
        bytes,
        'application/pdf',
      );
      showToast(
        isAr ? 'تم تصدير تقرير صحة الجدول (PDF)' : 'Exported Schedule Health (P6 F9) to PDF',
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF export failed', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const modeLabel = (m: ScheduleLogicMode) =>
    m === 'retained_logic'
      ? isAr ? 'المنطق المحتفظ به' : 'Retained Logic'
      : m === 'progress_override'
        ? isAr ? 'تجاوز التقدم' : 'Progress Override'
        : isAr ? 'التواريخ الفعلية' : 'Actual Dates';

  const isExpanded = (id: IssueSectionId, defaultOpen: boolean) =>
    manualToggle[id] !== undefined ? manualToggle[id]! : defaultOpen;

  const toggleSection = (id: IssueSectionId, currentlyOpen: boolean) =>
    setManualToggle((prev) => ({ ...prev, [id]: !currentlyOpen }));

  const simpleSections: Array<{
    id: Exclude<IssueSectionId, 'oos' | 'critical'>;
    labelEn: string;
    labelAr: string;
    icon: typeof Link2Off;
    items: P6LogOffender[];
    fixLabelEn: string;
    fixLabelAr: string;
    fixTab: 'relationships' | 'status';
    tone: 'critical' | 'amber';
  }> = [
    {
      id: 'noPred',
      labelEn: 'Activities without Predecessors',
      labelAr: 'أنشطة بدون سابقات',
      icon: Link2Off,
      items: log.withoutPredecessors.all,
      fixLabelEn: 'Fix Link',
      fixLabelAr: 'إصلاح الرابط',
      fixTab: 'relationships',
      tone: 'amber',
    },
    {
      id: 'noSucc',
      labelEn: 'Activities without Successors',
      labelAr: 'أنشطة بدون لاحقات',
      icon: Link2Off,
      items: log.withoutSuccessors.all,
      fixLabelEn: 'Fix Link',
      fixLabelAr: 'إصلاح الرابط',
      fixTab: 'relationships',
      tone: 'amber',
    },
    {
      id: 'mileLinks',
      labelEn: 'Milestone Activities with Invalid Relationships',
      labelAr: 'معالم بعلاقات غير قياسية',
      icon: Milestone,
      items: log.invalidMilestoneLinks,
      fixLabelEn: 'Edit',
      fixLabelAr: 'تعديل',
      fixTab: 'relationships',
      tone: 'amber',
    },
    {
      id: 'futureActuals',
      labelEn: 'Activities with Actual Dates > Data Date',
      labelAr: 'تواريخ فعلية بعد تاريخ البيانات',
      icon: CalendarX2,
      items: log.actualDatesAfterDataDate,
      fixLabelEn: 'Edit',
      fixLabelAr: 'تعديل',
      fixTab: 'status',
      tone: 'critical',
    },
    {
      id: 'unsatCstr',
      labelEn: 'Activities with Unsatisfied Constraints',
      labelAr: 'قيود غير متحققة',
      icon: Lock,
      items: log.unsatisfiedConstraints,
      fixLabelEn: 'Edit',
      fixLabelAr: 'تعديل',
      fixTab: 'status',
      tone: 'critical',
    },
    {
      id: 'unsatRels',
      labelEn: 'Activities with Unsatisfied Relationships',
      labelAr: 'علاقات غير متحققة',
      icon: Unlink,
      items: log.unsatisfiedRelationships,
      fixLabelEn: 'Edit',
      fixLabelAr: 'تعديل',
      fixTab: 'relationships',
      tone: 'critical',
    },
  ];

  // Zero-issue sections rendered cleanly as green `0 ✓` pills
  const cleanSections: Array<{ id: IssueSectionId; labelEn: string; labelAr: string }> = [];
  if (log.outOfSequence.totalActivities === 0) {
    cleanSections.push({
      id: 'oos',
      labelEn: 'Out-of-Sequence Activities',
      labelAr: 'أنشطة خارجة عن التسلسل',
    });
  }
  for (const s of simpleSections) {
    if (s.items.length === 0) {
      cleanSections.push({ id: s.id, labelEn: s.labelEn, labelAr: s.labelAr });
    }
  }

  const nonZeroSimple = simpleSections.filter((s) => s.items.length > 0);
  const oosOpen = isExpanded('oos', log.outOfSequence.totalActivities > 0);
  const critOpen = isExpanded('critical', false);

  return (
    <div className="space-y-3.5" data-testid="p6-schedule-health-panel">
      {/* 1. Compact Statistics Strip + Exports */}
      <div className="rounded-xl border border-app-border bg-app-surface p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <div className="flex items-center gap-1.5">
            <span className="text-text-muted">{isAr ? 'الأنشطة:' : 'Activities:'}</span>
            <span dir="ltr" className="font-mono font-bold text-text-primary">
              {log.statistics.totalActivities}
            </span>
            <span dir="ltr" className="text-[10.5px] font-mono text-text-muted">
              (NS:{log.statistics.notStarted} · IP:{log.statistics.inProgress} · C:{log.statistics.completed})
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-text-muted">{isAr ? 'العلاقات:' : 'Links:'}</span>
            <span className="font-mono font-bold">{log.statistics.totalRelationships}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-text-muted">{isAr ? 'المقيدة:' : 'Constrained:'}</span>
            <span className="font-mono font-bold">{log.statistics.constrainedActivities}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-text-muted">{isAr ? 'تاريخ البيانات:' : 'Data Date:'}</span>
            <span dir="ltr" className="font-mono font-semibold">{log.dataDate}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-text-muted">{isAr ? 'النهاية:' : 'Finish:'}</span>
            <span dir="ltr" className="font-mono font-bold text-brand">{schedule.projectFinish}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-text-muted">{isAr ? 'الحرجة:' : 'Critical:'}</span>
            <span className="font-mono font-bold text-critical">{log.criticalActivities.length}</span>
          </div>
          <span
            data-testid="health-actionable-count"
            className={`px-2 py-0.5 rounded-full font-mono text-[10.5px] font-bold ${
              totalActionable > 0
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-positive-soft text-positive'
            }`}
          >
            {totalActionable > 0
              ? isAr
                ? `${totalActionable} مشكلة قابلة للإصلاح`
                : `${totalActionable} Actionable Issue${totalActionable === 1 ? '' : 's'}`
              : isAr
                ? 'الجدول سليم ✓'
                : 'Healthy ✓'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="f9log-export-excel"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 font-semibold text-[11px] cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            disabled={exportingPdf}
            data-testid="f9log-export-pdf"
            onClick={() => void handleExportPdf()}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-60 text-white font-semibold text-[11px] cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>{exportingPdf ? '...' : 'PDF'}</span>
          </button>
        </div>
      </div>

      {/* 2. Compact Progress Logic Mode Strip (No duplicate OOS table!) */}
      {modeReport && (
        <div
          data-testid="health-logic-mode-strip"
          className="rounded-xl border border-app-border bg-app-surface-alt/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-1.5 font-semibold text-text-secondary shrink-0">
            <GitBranch className="h-3.5 w-3.5 text-brand" />
            <span>{isAr ? 'وضع حساب التقدم:' : 'Progress Logic:'}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {modeReport.modes.map((m) => {
              const active = currentMode === m.mode;
              return (
                <button
                  key={m.mode}
                  type="button"
                  data-testid={`mode-apply-${m.mode}`}
                  onClick={() => {
                    if (active) return;
                    void updateProjectFields({ scheduleLogicMode: m.mode });
                    showToast(
                      isAr ? `تم تطبيق: ${modeLabel(m.mode)}` : `Applied: ${modeLabel(m.mode)}`,
                      'success',
                    );
                  }}
                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                    active
                      ? 'border-brand bg-brand text-white font-semibold'
                      : 'border-app-border bg-app-surface text-text-primary hover:border-brand'
                  }`}
                >
                  {active && <Check className="h-3 w-3" />}
                  <span>{modeLabel(m.mode)}</span>
                  <span dir="ltr" className={`font-mono text-[10px] ${active ? 'text-white/90' : 'text-text-muted'}`}>
                    {m.projectFinishDate}
                    {m.deltaFinishDays !== 0
                      ? ` (${m.deltaFinishDays > 0 ? `+${m.deltaFinishDays}` : m.deltaFinishDays}d)`
                      : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Zero-Issue Green Pills Bar */}
      {cleanSections.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="health-clean-pills">
          {cleanSections.map((cs) => (
            <span
              key={cs.id}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-positive/30 bg-positive-soft text-positive text-[11px] font-semibold"
            >
              <CheckCircle2 className="h-3 w-3" />
              <span>{isAr ? cs.labelAr : cs.labelEn}</span>
              <span className="font-mono font-bold">0</span>
            </span>
          ))}
        </div>
      )}

      {/* 4. Out-of-Sequence Activities (Expanded if non-zero — full inline OOS Resolver for Active rows!) */}
      {log.outOfSequence.totalActivities > 0 && (
        <div className="rounded-xl border border-amber-500/35 bg-app-surface overflow-hidden">
          <div className="px-4 py-2.5 border-b border-app-border bg-app-surface-alt flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => toggleSection('oos', oosOpen)}
              className="flex items-center gap-2 text-sm font-bold text-text-primary cursor-pointer"
            >
              {oosOpen ? (
                <ChevronDown className="h-4 w-4 text-text-muted" />
              ) : (
                <ChevronRight className="h-4 w-4 text-text-muted rtl:-scale-x-100" />
              )}
              <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
              <span>
                {isAr ? 'الأنشطة الخارجة عن التسلسل (OOS)' : 'Out-of-Sequence Activities'}
              </span>
              <span
                dir="ltr"
                className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[11px] font-bold"
              >
                {log.outOfSequence.totalActivities}
              </span>
              <span className="text-[10.5px] font-normal text-text-muted">
                {isAr
                  ? `(${log.outOfSequence.activeActivities} نشط · ${log.outOfSequence.historicalActivities} مكتمل)`
                  : `(${log.outOfSequence.activeActivities} active · ${log.outOfSequence.historicalActivities} completed)`}
              </span>
            </button>

            {oosOpen && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={fsStrategy}
                  onChange={(e) => {
                    setFsStrategy(e.target.value as OOSFsStrategy);
                    setChosenOptionIds({});
                  }}
                  aria-label="Default FS fix strategy"
                  className="h-7 px-2 rounded border border-app-border-strong bg-app-surface text-[11px]"
                >
                  <option value="ss_actual_lag">
                    {isAr ? 'FS الافتراضي: SS + فارق فعلي' : 'Default FS: SS + Actual Lag'}
                  </option>
                  <option value="ss_zero_lag">
                    {isAr ? 'FS الافتراضي: SS (0ي)' : 'Default FS: SS (0d)'}
                  </option>
                </select>
                <button
                  type="button"
                  data-testid="oos-apply-selected-btn"
                  disabled={resolving || validSelectedDepIds.length === 0}
                  onClick={() => {
                    const sels = actionablePlans
                      .filter((p) => selectedDepIds.has(p.item.dependencyId))
                      .map((p) => ({
                        dependencyId: p.item.dependencyId,
                        option: getChosenOption(p),
                      }));
                    void handleApplySelections(sels);
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-40 text-white font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  <span>
                    {isAr
                      ? `تطبيق المحدد (${validSelectedDepIds.length})`
                      : `Apply Selected (${validSelectedDepIds.length})`}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="oos-export-log-btn"
                  disabled={oosResolutionLog.length === 0}
                  onClick={handleExportLog}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    {isAr
                      ? `سجل التغييرات (${oosResolutionLog.length})`
                      : `Change Log (${oosResolutionLog.length})`}
                  </span>
                </button>
              </div>
            )}
          </div>

          {oosOpen && (
            <div className="overflow-x-auto max-h-[380px]">
              <table className="w-full text-xs border-collapse" data-testid="oos-violations-table">
                <thead className="sticky top-0 bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
                  <tr>
                    <th className="py-2 px-2.5 text-center w-9">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        disabled={actionablePlans.length === 0}
                        onChange={handleToggleSelectAll}
                        aria-label={isAr ? 'تحديد الكل' : 'Select all actionable'}
                        className="h-3.5 w-3.5 accent-blue-600 cursor-pointer"
                      />
                    </th>
                    <th className="py-2 px-2.5 text-start">{isAr ? 'السابق' : 'Predecessor'}</th>
                    <th className="py-2 px-2.5 text-start">{isAr ? 'اللاحق' : 'Successor'}</th>
                    <th className="py-2 px-2 text-center">{isAr ? 'العلاقة' : 'Link'}</th>
                    <th className="py-2 px-2.5 text-start min-w-[230px]">
                      {isAr ? 'الإصلاح المقترح (Lag ≥ 0)' : 'Resolver (Lag ≥ 0)'}
                    </th>
                    <th className="py-2 px-2 text-center">{isAr ? 'إجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-app-border">
                  {oosPlans.map((plan) => {
                    const item = plan.item;
                    const chosen = getChosenOption(plan);
                    const checked = selectedDepIds.has(item.dependencyId);
                    return (
                      <tr
                        key={item.dependencyId}
                        data-testid={`oos-row-${item.predecessorCode}-${item.successorCode}`}
                        className={`hover:bg-app-surface-alt/50 ${
                          item.isHistorical ? 'opacity-75' : checked ? 'bg-brand-soft/20' : ''
                        }`}
                      >
                        <td className="py-2 px-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={item.isHistorical}
                            onChange={() => handleToggleRow(item.dependencyId)}
                            className="h-3.5 w-3.5 accent-blue-600 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                          />
                        </td>
                        <td className="py-2 px-2.5">
                          <button
                            type="button"
                            dir="ltr"
                            onClick={() => setInspectorActivityId(item.predecessorId, 'relationships')}
                            className="font-mono font-bold text-brand hover:underline cursor-pointer"
                          >
                            {item.predecessorCode}
                          </button>
                          <div className="text-[10.5px] text-text-muted truncate max-w-[140px]">
                            {isAr ? item.predecessorNameAr : item.predecessorName}
                          </div>
                        </td>
                        <td className="py-2 px-2.5">
                          <button
                            type="button"
                            dir="ltr"
                            onClick={() => setInspectorActivityId(item.successorId, 'relationships')}
                            className="font-mono font-bold text-brand hover:underline cursor-pointer"
                          >
                            {item.successorCode}
                          </button>
                          <div className="text-[10.5px] text-text-muted truncate max-w-[140px]">
                            {isAr ? item.successorNameAr : item.successorName}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-center whitespace-nowrap">
                          <div dir="ltr" className="font-mono font-semibold text-critical">
                            {item.type}
                            {item.lagDays !== 0 ? (item.lagDays > 0 ? `+${item.lagDays}d` : `${item.lagDays}d`) : '+0d'}
                          </div>
                          {item.isHistorical ? (
                            <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-app-surface-alt border border-app-border text-[9.5px] font-semibold text-text-muted">
                              {isAr ? 'مكتمل' : 'Completed'}
                            </span>
                          ) : (
                            <div dir="ltr" className="text-[10px] font-mono text-text-muted">
                              {item.overlapDays}d
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {item.isHistorical ? (
                            <span className="text-[11px] text-text-muted">
                              {isAr ? item.violationReasonAr : item.violationReasonEn}
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <select
                                value={chosen.id}
                                onChange={(e) =>
                                  setChosenOptionIds((prev) => ({
                                    ...prev,
                                    [item.dependencyId]: e.target.value,
                                  }))
                                }
                                className="h-7 max-w-[230px] px-2 rounded border border-app-border-strong bg-app-surface-alt text-[11px]"
                              >
                                {plan.options.map((opt) => (
                                  <option key={opt.id} value={opt.id} disabled={opt.disabled}>
                                    {isAr ? opt.labelAr : opt.labelEn}
                                    {opt.recommended ? ' ★' : ''}
                                  </option>
                                ))}
                              </select>
                              {chosen.createsOpenEnd && (
                                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[9.5px] font-bold">
                                  {isAr ? 'نهاية مفتوحة' : 'Open End'}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-2 text-center whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {!item.isHistorical && (
                              <button
                                type="button"
                                disabled={resolving || chosen.disabled}
                                onClick={() =>
                                  void handleApplySelections([
                                    { dependencyId: item.dependencyId, option: chosen },
                                  ])
                                }
                                className="h-6 px-2 rounded bg-brand hover:bg-brand-hover disabled:opacity-40 text-white text-[10.5px] font-semibold cursor-pointer"
                              >
                                {isAr ? 'تطبيق' : 'Apply'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setInspectorActivityId(item.successorId, 'relationships')}
                              title={isAr ? 'فتح العلاقات' : 'Open Relationships'}
                              className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt hover:border-brand cursor-pointer"
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 5. Other Non-Zero Actionable Issue Sections */}
      {nonZeroSimple.map((sec) => {
        const Icon = sec.icon;
        const open = isExpanded(sec.id, true);
        return (
          <div
            key={sec.id}
            data-testid={`health-section-${sec.id}`}
            className="rounded-xl border border-app-border bg-app-surface overflow-hidden"
          >
            <button
              type="button"
              onClick={() => toggleSection(sec.id, open)}
              className="w-full px-4 py-2.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2 cursor-pointer text-start"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-text-primary">
                {open ? (
                  <ChevronDown className="h-4 w-4 text-text-muted" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-text-muted rtl:-scale-x-100" />
                )}
                <Icon className={`h-4 w-4 shrink-0 ${sec.tone === 'critical' ? 'text-critical' : 'text-amber-500'}`} />
                <span>{isAr ? sec.labelAr : sec.labelEn}</span>
                <span
                  dir="ltr"
                  className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-bold ${
                    sec.tone === 'critical'
                      ? 'bg-critical-soft text-critical'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {sec.items.length}
                </span>
              </div>
            </button>

            {open && (
              <div className="overflow-x-auto max-h-[260px]">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
                    <tr>
                      <th className="py-1.5 px-3 text-start w-32">{isAr ? 'الرمز' : 'Activity ID'}</th>
                      <th className="py-1.5 px-3 text-start">{isAr ? 'النشاط' : 'Activity Name'}</th>
                      <th className="py-1.5 px-3 text-start">{isAr ? 'التفاصيل' : 'Detail'}</th>
                      <th className="py-1.5 px-3 text-center w-28">{isAr ? 'إصلاح' : 'Action'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border">
                    {sec.items.map((item) => (
                      <tr key={item.activityId} className="hover:bg-app-surface-alt/50">
                        <td className="py-1.5 px-3 font-mono font-bold">
                          <button
                            type="button"
                            dir="ltr"
                            onClick={() => setInspectorActivityId(item.activityId, sec.fixTab)}
                            className="text-brand hover:underline cursor-pointer"
                          >
                            {item.activityCode}
                          </button>
                        </td>
                        <td className="py-1.5 px-3 truncate max-w-[260px]">
                          {isAr ? item.nameAr : item.name}
                        </td>
                        <td className="py-1.5 px-3 text-[11px] text-text-secondary">
                          {isAr ? item.reasonAr : item.reasonEn}
                        </td>
                        <td className="py-1.5 px-3 text-center whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setInspectorActivityId(item.activityId, sec.fixTab)}
                              className="h-6 px-2 rounded bg-brand-soft text-brand hover:bg-brand hover:text-white text-[10.5px] font-semibold cursor-pointer"
                            >
                              {isAr ? sec.fixLabelAr : sec.fixLabelEn}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedActivityId(item.activityId);
                                setActiveView('schedule');
                              }}
                              title={isAr ? 'الانتقال إلى الجدول' : 'Locate in Schedule'}
                              className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border hover:border-brand text-text-muted hover:text-brand cursor-pointer"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}

      {/* 6. Critical Activities (Collapsible read-only reference sorted by ES) */}
      <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
        <button
          type="button"
          onClick={() => toggleSection('critical', critOpen)}
          className="w-full px-4 py-2.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2 cursor-pointer text-start"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-text-primary">
            {critOpen ? (
              <ChevronDown className="h-4 w-4 text-text-muted" />
            ) : (
              <ChevronRight className="h-4 w-4 text-text-muted rtl:-scale-x-100" />
            )}
            <Flame className="h-4 w-4 text-critical shrink-0" />
            <span>{isAr ? 'الأنشطة الحرجة (قائمة مرجعية)' : 'Critical Activities (Reference)'}</span>
            <span dir="ltr" className="px-2 py-0.5 rounded-full bg-critical-soft text-critical font-mono text-[11px] font-bold">
              {sortedCritical.length}
            </span>
          </div>
          <span className="text-[10.5px] text-text-muted">
            {isAr ? 'مرتبة حسب تاريخ البداية المبكرة' : 'Sorted by Early Start'}
          </span>
        </button>

        {critOpen && (
          <div className="overflow-x-auto max-h-[260px]">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
                <tr>
                  <th className="py-1.5 px-3 text-start w-32">{isAr ? 'الرمز' : 'Activity ID'}</th>
                  <th className="py-1.5 px-3 text-start">{isAr ? 'النشاط' : 'Activity Name'}</th>
                  <th className="py-1.5 px-2 text-center w-24">{isAr ? 'البداية' : 'ES'}</th>
                  <th className="py-1.5 px-2 text-center w-24">{isAr ? 'النهاية' : 'EF'}</th>
                  <th className="py-1.5 px-2 text-center w-20">{isAr ? 'السماح' : 'TF'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-app-border">
                {sortedCritical.map((item) => {
                  const s = schedule.activities[item.activityId];
                  return (
                    <tr key={item.activityId} className="hover:bg-app-surface-alt/50">
                      <td className="py-1.5 px-3 font-mono font-bold">
                        <button
                          type="button"
                          dir="ltr"
                          onClick={() => setInspectorActivityId(item.activityId)}
                          className="text-brand hover:underline cursor-pointer"
                        >
                          {item.activityCode}
                        </button>
                      </td>
                      <td className="py-1.5 px-3 truncate max-w-[260px]">
                        {isAr ? item.nameAr : item.name}
                      </td>
                      <td dir="ltr" className="py-1.5 px-2 text-center font-mono text-text-secondary">
                        {s?.earlyStart ?? '—'}
                      </td>
                      <td dir="ltr" className="py-1.5 px-2 text-center font-mono text-text-secondary">
                        {s?.earlyFinish ?? '—'}
                      </td>
                      <td dir="ltr" className="py-1.5 px-2 text-center font-mono font-bold text-critical">
                        {s?.totalFloat ?? 0}d
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
