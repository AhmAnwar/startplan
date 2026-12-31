import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Wand2,
} from 'lucide-react';
import { compareScheduleLogicModes, summarizeOosCounts } from '@/engine/outOfSequence';
import {
  buildOOSResolutionPlans,
  exportOOSResolutionLog,
  type OOSFsStrategy,
  type OOSResolutionSelection,
} from '@/engine/oosResolver';
import { exportOosExcel, exportOosPdf } from '@/engine/exporters/oosExporter';
import { SegmentedTabs } from '@/components/common/SegmentedTabs';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { ScheduleLogicMode } from '@/types/domain';
import { downloadBinaryFile } from '@/utils/download';

export function OutOfSequenceTab() {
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

  const [exportingPdf, setExportingPdf] = useState(false);
  const [fsStrategy, setFsStrategy] = useState<OOSFsStrategy>('ss_actual_lag');
  const [oosScope, setOosScope] = useState<'active' | 'all'>('all');
  const [chosenOptionIds, setChosenOptionIds] = useState<Record<string, string>>({});
  const [selectedDepIds, setSelectedDepIds] = useState<Set<string>>(new Set());
  const [resolving, setResolving] = useState(false);

  const report = useMemo(() => {
    if (!project || !schedule?.ok) return null;
    const bundle = getProjectBundle();
    if (!bundle) return null;
    return compareScheduleLogicModes(bundle);
  }, [project, schedule, activities, dependencies, calendars, getProjectBundle]);

  const oosCounts = useMemo(
    () => (report ? summarizeOosCounts(report.oosItems) : null),
    [report],
  );

  const plans = useMemo(() => {
    if (!report || !project) return [];
    const filtered =
      oosScope === 'active'
        ? report.oosItems.filter((item) => !item.isHistorical)
        : report.oosItems;
    return buildOOSResolutionPlans(filtered, activities, dependencies, calendars, {
      defaultFsStrategy: fsStrategy,
      defaultCalendarId: project.defaultCalendarId,
    });
  }, [report, project, activities, dependencies, calendars, fsStrategy, oosScope]);

  if (!project || !report) return null;

  const getChosenOption = (plan: (typeof plans)[number]) => {
    const manualId = chosenOptionIds[plan.item.dependencyId];
    return (
      plan.options.find((o) => o.id === manualId && !o.disabled) ??
      plan.options.find((o) => o.id === plan.recommendedOptionId) ??
      plan.options[0]!
    );
  };

  const actionablePlans = plans.filter((p) => !p.item.isHistorical);
  const validSelectedDepIds = actionablePlans
    .map((p) => p.item.dependencyId)
    .filter((id) => selectedDepIds.has(id));
  const allSelected = actionablePlans.length > 0 && validSelectedDepIds.length === actionablePlans.length;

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
            ? 'لا يوجد تغيير فعلي — العلاقة بالفعل مطابقة (مثل SS +0ي)؛ اختر العكس أو الحذف.'
            : 'No effective change — link is already at the target setting; choose Reverse or Remove.',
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
      isAr ? 'تم تصدير سجل حل تعارضات التسلسل (.xlsx)' : 'Exported StartPlan_OOS_Resolution_Log.xlsx',
      'success',
    );
  };

  const currentMode: ScheduleLogicMode = project.scheduleLogicMode ?? 'retained_logic';

  const modeMeta = (mode: ScheduleLogicMode) => {
    if (mode === 'retained_logic') {
      return {
        label: isAr ? 'المنطق المحتفظ به' : 'Retained Logic',
        desc: isAr
          ? 'الافتراضي في P6: يحترم علاقات السابق للعمل المتبقي.'
          : 'P6 default: honors predecessor logic on remaining work.',
      };
    }
    if (mode === 'progress_override') {
      return {
        label: isAr ? 'تجاوز التقدم' : 'Progress Override',
        desc: isAr
          ? 'يتجاوز علاقات السابق غير المكتمل وتستمر المهمة من تاريخ البيانات.'
          : 'Bypasses unsatisfied predecessors; remaining work continues from Data Date.',
      };
    }
    return {
      label: isAr ? 'التواريخ الفعلية' : 'Actual Dates',
      desc: isAr
        ? 'يثبّت التواريخ الفعلية كحدود صلبة في الحسابين الأمامي والخلفي.'
        : 'Hard-pins recorded actual dates in forward & backward passes.',
    };
  };

  const handleApplyMode = async (mode: ScheduleLogicMode) => {
    await updateProjectFields({ scheduleLogicMode: mode });
    showToast(
      isAr ? `تم تطبيق وضع: ${modeMeta(mode).label}` : `Applied mode: ${modeMeta(mode).label}`,
      'success',
    );
  };

  const handleExportExcel = () => {
    const bytes = exportOosExcel(report, locale);
    downloadBinaryFile(
      `${project.code}-OOS-LogicModes-${report.dataDate}.xlsx`,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(isAr ? 'تم تصدير تقرير OOS إلى Excel' : 'Exported OOS report to Excel', 'success');
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const bytes = await exportOosPdf(report, locale);
      downloadBinaryFile(
        `${project.code}-OOS-LogicModes-${report.dataDate}.pdf`,
        bytes,
        'application/pdf',
      );
      showToast(isAr ? 'تم تصدير تقرير OOS إلى PDF' : 'Exported OOS report to PDF', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF export failed', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="oos-tab-panel">
      {/* Toolbar Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-text-muted">
          {isAr
            ? 'مقارنة فورية غير تدميرية بين أوضاع حساب التقدم الثلاثة في Primavera P6 واكتشاف تعارضات التسلسل.'
            : 'Non-destructive 3-mode CPM simulation comparing P6 progress logic modes and Out-of-Sequence links.'}
        </div>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            data-testid="oos-export-excel-btn"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 font-semibold cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            disabled={exportingPdf}
            data-testid="oos-export-pdf-btn"
            onClick={() => void handleExportPdf()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-60 text-white font-semibold cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>{exportingPdf ? '...' : 'PDF'}</span>
          </button>
        </div>
      </div>

      {/* 3-Mode Impact Comparison Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3" data-testid="logic-mode-cards">
        {report.modes.map((m) => {
          const meta = modeMeta(m.mode);
          const isActive = currentMode === m.mode;
          return (
            <div
              key={m.mode}
              data-testid={`mode-card-${m.mode}`}
              className={`rounded-xl border p-4 space-y-2.5 flex flex-col justify-between transition-colors ${
                isActive
                  ? 'border-brand bg-brand-soft/40'
                  : 'border-app-border bg-app-surface'
              }`}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <h3 className="text-sm font-bold text-text-primary flex items-center gap-1.5">
                    <GitBranch className="h-3.5 w-3.5 text-brand shrink-0" />
                    <span>{meta.label}</span>
                  </h3>
                  {isActive && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-brand text-white text-[10px] font-bold shrink-0">
                      <Check className="h-3 w-3" />
                      {isAr ? 'نشط' : 'Active'}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-text-muted">{meta.desc}</p>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-app-border/70">
                <div>
                  <div className="text-[10px] text-text-muted whitespace-nowrap">{isAr ? 'نهاية المشروع' : 'Project Finish'}</div>
                  <div dir="ltr" className="font-mono font-bold text-text-primary text-start whitespace-nowrap">
                    {m.projectFinishDate}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-text-muted whitespace-nowrap">{isAr ? 'الفرق عن المحتفظ به' : 'Δ vs Retained'}</div>
                  <div
                    dir="ltr"
                    className={`font-mono font-bold text-start ${
                      m.deltaFinishDays < 0
                        ? 'text-positive'
                        : m.deltaFinishDays > 0
                          ? 'text-critical'
                          : 'text-text-muted'
                    }`}
                  >
                    {m.deltaFinishDays > 0 ? `+${m.deltaFinishDays}d` : `${m.deltaFinishDays}d`}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-text-muted">{isAr ? 'الأنشطة الحرجة' : 'Critical Tasks'}</div>
                  <div dir="ltr" className="font-mono font-bold text-critical text-start">
                    {m.criticalCount}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-text-muted">{isAr ? 'السماح السالب' : 'Negative Float'}</div>
                  <div dir="ltr" className="font-mono font-bold text-text-primary text-start">
                    {m.negativeFloatCount}
                  </div>
                </div>
              </div>

              {!isActive ? (
                <button
                  type="button"
                  data-testid={`apply-mode-${m.mode}`}
                  onClick={() => void handleApplyMode(m.mode)}
                  className="w-full h-7 rounded-md border border-brand text-brand hover:bg-brand hover:text-white text-[11px] font-semibold cursor-pointer transition-colors"
                >
                  {isAr ? `تطبيق ${meta.label}` : `Apply ${meta.label}`}
                </button>
              ) : (
                <div className="w-full h-7 rounded-md border border-brand/30 bg-brand-soft text-brand text-[11px] font-semibold inline-flex items-center justify-center gap-1">
                  <Check className="h-3.5 w-3.5" />
                  <span>{isAr ? 'الوضع المُطبّق حالياً' : 'Currently Applied'}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Out-of-Sequence Violations & Interactive Resolver */}
      <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
        <div className="px-4 py-2.5 border-b border-app-border bg-app-surface-alt flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h3 className="text-sm font-bold text-text-primary flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
              <span>
                {isAr
                  ? `تعارضات التسلسل (OOS — ${oosCounts?.totalActivities ?? 0} نشاط / ${oosCounts?.totalLinks ?? 0} علاقة)`
                  : `Out-of-Sequence (${oosCounts?.totalActivities ?? 0} acts / ${oosCounts?.totalLinks ?? 0} links)`}
              </span>
            </h3>
            {oosCounts && (
              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                  {isAr ? `نشط: ${oosCounts.activeActivities}` : `Active: ${oosCounts.activeActivities}`}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-app-surface border border-app-border text-text-muted font-semibold">
                  {isAr ? `تاريخي: ${oosCounts.historicalActivities}` : `Historical: ${oosCounts.historicalActivities}`}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <SegmentedTabs
              value={oosScope}
              onChange={(next) => {
                setOosScope(next);
                setSelectedDepIds(new Set());
              }}
              size="sm"
              ariaLabel={isAr ? 'نطاق عرض OOS' : 'OOS display scope'}
              items={[
                {
                  id: 'active',
                  label: isAr
                    ? `نشط فقط (${oosCounts?.activeLinks ?? 0})`
                    : `Active Only (${oosCounts?.activeLinks ?? 0})`,
                  testId: 'oos-scope-active',
                },
                {
                  id: 'all',
                  label: isAr
                    ? `الكل — P6 F9 (${oosCounts?.totalLinks ?? 0})`
                    : `All — P6 F9 (${oosCounts?.totalLinks ?? 0})`,
                  testId: 'oos-scope-all',
                },
              ]}
            />
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-text-muted hidden sm:inline">
                {isAr ? 'خيار FS الافتراضي:' : 'Default FS Fix:'}
              </span>
              <SegmentedTabs
                value={fsStrategy}
                onChange={(next) => {
                  setFsStrategy(next);
                  setChosenOptionIds({});
                }}
                size="sm"
                ariaLabel={isAr ? 'استراتيجية حل علاقات FS' : 'Default FS fix strategy'}
                items={[
                  {
                    id: 'ss_actual_lag',
                    label: isAr ? 'SS + الفارق الفعلي' : 'SS + Actual Lag',
                    testId: 'oos-strategy-actual',
                  },
                  {
                    id: 'ss_zero_lag',
                    label: isAr ? 'SS (0ي)' : 'SS (0d)',
                    testId: 'oos-strategy-zero',
                  },
                ]}
              />
            </div>

            <button
              type="button"
              data-testid="oos-apply-selected-btn"
              disabled={resolving || validSelectedDepIds.length === 0}
              onClick={() => {
                const sels = plans
                  .filter((p) => selectedDepIds.has(p.item.dependencyId))
                  .map((p) => ({
                    dependencyId: p.item.dependencyId,
                    option: getChosenOption(p),
                  }));
                void handleApplySelections(sels);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-40 text-white font-semibold cursor-pointer whitespace-nowrap"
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
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>
                {isAr
                  ? `سجل التغييرات (${oosResolutionLog.length})`
                  : `Change Log (${oosResolutionLog.length})`}
              </span>
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse" data-testid="oos-violations-table">
            <thead className="bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
              <tr>
                <th className="py-2 px-2.5 text-center w-9">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    disabled={plans.length === 0}
                    onChange={handleToggleSelectAll}
                    aria-label={isAr ? 'تحديد الكل' : 'Select all'}
                    data-testid="oos-select-all"
                    className="h-3.5 w-3.5 accent-blue-600 cursor-pointer"
                  />
                </th>
                <th className="py-2 px-2.5 text-start">{isAr ? 'السابق' : 'Predecessor'}</th>
                <th className="py-2 px-2.5 text-start">{isAr ? 'اللاحق' : 'Successor'}</th>
                <th className="py-2 px-2 text-center">{isAr ? 'الحالي' : 'Link'}</th>
                <th className="py-2 px-2.5 text-start min-w-[230px]">
                  {isAr ? 'الحل المقترح (Lag ≥ 0)' : 'Recommended Fix (Lag ≥ 0)'}
                </th>
                <th className="py-2 px-2 text-center">{isAr ? 'الخطورة' : 'Severity'}</th>
                <th className="py-2 px-2 text-center">{isAr ? 'إجراء' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {plans.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-text-muted">
                    {isAr
                      ? 'ممتاز! لا توجد تعارضات تسلسل منطقي في الجدول الزمني الحالي.'
                      : 'Clean schedule — zero Out-of-Sequence progress violations detected.'}
                  </td>
                </tr>
              ) : (
                plans.map((plan) => {
                  const item = plan.item;
                  const chosen = getChosenOption(plan);
                  const checked = selectedDepIds.has(item.dependencyId);
                  const hasDisabledReverse = plan.options.some(
                    (o) => o.kind === 'reverse_link' && o.disabled,
                  );

                  return (
                    <tr
                      key={item.dependencyId}
                      data-testid={`oos-row-${item.predecessorCode}-${item.successorCode}`}
                      className={`hover:bg-app-surface-alt/60 ${checked ? 'bg-brand-soft/25' : ''}`}
                    >
                      <td className="py-2 px-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={item.isHistorical}
                          onChange={() => handleToggleRow(item.dependencyId)}
                          aria-label={`${item.predecessorCode} -> ${item.successorCode}`}
                          title={
                            item.isHistorical
                              ? isAr
                                ? 'تاريخي (مكتمل) — للقراءة فقط'
                                : 'Historical (completed) — read-only'
                              : undefined
                          }
                          className="h-3.5 w-3.5 accent-blue-600 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                        />
                      </td>
                      <td className="py-2 px-2.5">
                        <button
                          type="button"
                          dir="ltr"
                          onClick={() => setInspectorActivityId(item.predecessorId)}
                          title={isAr ? 'فتح تفاصيل النشاط السابق' : 'Open predecessor details'}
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
                          onClick={() => setInspectorActivityId(item.successorId)}
                          title={isAr ? 'فتح تفاصيل النشاط اللاحق' : 'Open successor details'}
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
                          {item.lagDays !== 0
                            ? item.lagDays > 0
                              ? `+${item.lagDays}d`
                              : `${item.lagDays}d`
                            : '+0d'}
                        </div>
                        <div dir="ltr" className="text-[10px] font-mono text-text-muted">
                          {item.overlapDays}d
                        </div>
                      </td>
                      <td className="py-2 px-2.5 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            data-testid={`oos-fix-select-${item.predecessorCode}-${item.successorCode}`}
                            value={chosen.id}
                            onChange={(e) =>
                              setChosenOptionIds((prev) => ({
                                ...prev,
                                [item.dependencyId]: e.target.value,
                              }))
                            }
                            className="h-7 max-w-[230px] px-2 rounded border border-app-border-strong bg-app-surface-alt text-[11px] font-medium text-text-primary"
                          >
                            {plan.options.map((opt) => (
                              <option key={opt.id} value={opt.id} disabled={opt.disabled}>
                                {isAr ? opt.labelAr : opt.labelEn}
                                {opt.recommended ? (isAr ? ' ★' : ' ★') : ''}
                                {opt.disabled
                                  ? ` (${isAr ? opt.disabledReasonAr : opt.disabledReasonEn})`
                                  : ''}
                              </option>
                            ))}
                          </select>

                          {chosen.createsOpenEnd && (
                            <span
                              title={
                                isAr
                                  ? 'حذف هذه العلاقة يُنشئ نهاية مفتوحة (DCMA #1)'
                                  : 'Removing this link creates a DCMA #1 Open End'
                              }
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold whitespace-nowrap"
                            >
                              <AlertTriangle className="h-2.5 w-2.5" />
                              {isAr ? 'نهاية مفتوحة' : 'Open End'}
                            </span>
                          )}

                          {hasDisabledReverse && (
                            <span
                              title={
                                isAr
                                  ? 'تم تعطيل عكس الاتجاه لتجنب حلقة دائرية أو تكرار'
                                  : 'Reverse disabled to prevent cycle or duplicate link'
                              }
                              className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-app-surface-alt border border-app-border text-text-muted text-[9.5px] font-semibold whitespace-nowrap"
                            >
                              {isAr ? 'العكس محظور' : 'Cycle Guard'}
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-text-muted leading-snug max-w-[360px]">
                          {isAr ? chosen.reasonAr : chosen.reasonEn}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              item.severity === 'high'
                                ? 'bg-red-500/15 text-red-700 dark:text-red-400'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {item.severity}
                          </span>
                          {item.isHistorical && (
                            <span
                              data-testid={`oos-historical-${item.predecessorCode}-${item.successorCode}`}
                              className="px-1.5 py-0.5 rounded bg-app-surface-alt border border-app-border text-[9.5px] font-semibold text-text-muted whitespace-nowrap"
                            >
                              {isAr ? 'تاريخي (مكتمل)' : 'Historical'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            data-testid={`oos-apply-row-${item.predecessorCode}-${item.successorCode}`}
                            disabled={resolving || chosen.disabled || item.isHistorical}
                            title={
                              item.isHistorical
                                ? isAr
                                  ? 'تاريخي (كلا النشاطين مكتملان) — للقراءة فقط'
                                  : 'Historical (both completed) — read-only'
                                : undefined
                            }
                            onClick={() =>
                              void handleApplySelections([
                                { dependencyId: item.dependencyId, option: chosen },
                              ])
                            }
                            className="h-6 px-2 rounded bg-brand hover:bg-brand-hover disabled:opacity-40 text-white text-[10.5px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                          >
                            {isAr ? 'تطبيق' : 'Apply'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setInspectorActivityId(item.successorId)}
                            title={isAr ? 'تعديل يدوي' : 'Inspect successor'}
                            className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt hover:border-brand cursor-pointer"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedActivityId(item.successorId);
                              setActiveView('schedule');
                            }}
                            title={isAr ? 'عرض في جانت' : 'Show on Gantt'}
                            className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt hover:border-brand cursor-pointer"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Shifted Activities Table */}
      <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
        <div className="px-4 py-2.5 border-b border-app-border bg-app-surface-alt font-bold text-sm text-text-primary">
          {isAr
            ? `الأنشطة المتأثرة بتغيير الوضع (${report.shiftedActivities.length})`
            : `Activities Shifted Across Modes (${report.shiftedActivities.length})`}
        </div>
        <div className="overflow-x-auto max-h-[280px]">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted font-semibold">
              <tr>
                <th className="py-2 px-3 text-start">{isAr ? 'الرمز' : 'ID'}</th>
                <th className="py-2 px-3 text-start">{isAr ? 'النشاط' : 'Activity'}</th>
                <th className="py-2 px-2 text-center">{isAr ? 'نهاية (محتفظ به)' : 'Retained Finish'}</th>
                <th className="py-2 px-2 text-center">{isAr ? 'نهاية (تجاوز)' : 'Override Finish'}</th>
                <th className="py-2 px-2 text-center">{isAr ? 'الفرق' : 'Δ Override'}</th>
                <th className="py-2 px-2 text-center">{isAr ? 'نهاية (فعلية)' : 'Actual Dates Finish'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {report.shiftedActivities.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-text-muted">
                    {isAr
                      ? 'لا توجد فروقات تواريخ بين الأوضاع الثلاثة لهذا الجدول.'
                      : 'No activity dates differ across the three logic modes.'}
                  </td>
                </tr>
              ) : (
                report.shiftedActivities.map((a) => (
                  <tr key={a.activityId} className="hover:bg-app-surface-alt/60">
                    <td dir="ltr" className="py-1.5 px-3 font-mono font-bold">
                      <button
                        type="button"
                        onClick={() => setInspectorActivityId(a.activityId)}
                        title={isAr ? 'فتح تفاصيل النشاط' : 'Open task details'}
                        className="text-brand hover:underline cursor-pointer"
                      >
                        {a.activityCode}
                      </button>
                    </td>
                    <td className="py-1.5 px-3 truncate max-w-[240px]">{isAr ? a.nameAr : a.name}</td>
                    <td dir="ltr" className="py-1.5 px-2 text-center font-mono">{a.retainedFinish}</td>
                    <td dir="ltr" className="py-1.5 px-2 text-center font-mono">{a.overrideFinish}</td>
                    <td
                      dir="ltr"
                      className={`py-1.5 px-2 text-center font-mono font-bold ${
                        a.deltaFinishOverrideDays < 0
                          ? 'text-positive'
                          : a.deltaFinishOverrideDays > 0
                            ? 'text-critical'
                            : 'text-text-muted'
                      }`}
                    >
                      {a.deltaFinishOverrideDays > 0 ? `+${a.deltaFinishOverrideDays}d` : `${a.deltaFinishOverrideDays}d`}
                    </td>
                    <td dir="ltr" className="py-1.5 px-2 text-center font-mono">{a.actualDatesFinish}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
