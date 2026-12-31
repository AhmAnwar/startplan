import { useMemo, useState } from 'react';
import {
  Diff,
  Download,
  FileSpreadsheet,
  FileText,
  Flame,
  GitFork,
  Search,
  Upload,
} from 'lucide-react';
import {
  exportComparisonExcel,
  exportComparisonPdf,
} from '@/engine/exporters/comparisonExporter';
import { compareAgainstActiveBaseline, compareSchedules } from '@/engine/scheduleDiff';
import { parseXer } from '@/engine/xerParser';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { ScheduleDiffReport } from '@/types/analysis';
import type { ProjectBundle } from '@/types/io';
import { downloadBinaryFile } from '@/utils/download';

type FilterChip = 'all' | 'delayed' | 'critical_flip' | 'added_deleted' | 'logic' | 'cost_positive';

export function ScheduleCompareView() {
  const { locale, showToast, setActiveView, setInspectorActivityId } = useUIStore();
  const { project, schedule, activities, dependencies, projectSummaries, getProjectBundle, getAllProjectRecords } = useProjectStore();
  const isAr = locale === 'ar';

  const activityIdByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const act of activities) map.set(act.activityCode, act.id);
    return map;
  }, [activities]);

  const [sourceMode, setSourceMode] = useState<'baseline' | 'eps' | 'xer'>('baseline');
  const [epsProjectBId, setEpsProjectBId] = useState<string>('');
  const [epsProjectBBundle, setEpsProjectBBundle] = useState<{ label: string; bundle: ProjectBundle } | null>(null);
  const [baseXer, setBaseXer] = useState<{ name: string; bundle: ProjectBundle } | null>(null);
  const [updXer, setUpdXer] = useState<{ name: string; bundle: ProjectBundle } | null>(null);
  const [filter, setFilter] = useState<FilterChip>('all');
  const [search, setSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const siblingProjects = useMemo(
    () => projectSummaries.filter((p) => p.id !== project?.id),
    [projectSummaries, project?.id],
  );

  const handleSelectEpsProjectB = async (targetId: string) => {
    setEpsProjectBId(targetId);
    if (!targetId) {
      setEpsProjectBBundle(null);
      return;
    }
    const recs = await getAllProjectRecords();
    const rec = recs.find((r) => r.id === targetId);
    if (rec) {
      setEpsProjectBBundle({ label: `${rec.code} — ${isAr ? (rec.nameAr || rec.name) : rec.name}`, bundle: rec.snapshot });
    }
  };

  const report: ScheduleDiffReport | null = useMemo(() => {
    setErrorMsg(null);
    try {
      if (sourceMode === 'baseline') {
        const bundle = getProjectBundle();
        if (!bundle || !project?.activeBaselineId || !schedule?.ok) return null;
        return compareAgainstActiveBaseline(bundle, schedule);
      }
      if (sourceMode === 'eps') {
        const activeBundle = getProjectBundle();
        if (!activeBundle || !epsProjectBBundle) return null;
        return compareSchedules(epsProjectBBundle.bundle, activeBundle, {
          baselineLabel: epsProjectBBundle.label,
          updateLabel: `${activeBundle.project.code} (Active)`,
        });
      }
      if (baseXer && updXer) {
        return compareSchedules(baseXer.bundle, updXer.bundle, {
          baselineLabel: baseXer.name,
          updateLabel: updXer.name,
        });
      }
      return null;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Comparison failed');
      return null;
    }
  }, [sourceMode, baseXer, updXer, epsProjectBBundle, project?.activeBaselineId, activities, dependencies, schedule, getProjectBundle]);

  const filteredActivities = useMemo(() => {
    if (!report) return [];
    const q = search.trim().toLowerCase();
    return report.activities.filter((a) => {
      if (q && !a.activityCode.toLowerCase().includes(q) && !a.name.toLowerCase().includes(q) && !a.nameAr.includes(q)) {
        return false;
      }
      switch (filter) {
        case 'delayed':
          return a.deltaFinishDays !== null && a.deltaFinishDays > 0;
        case 'critical_flip':
          return a.criticalFlip !== 'unchanged';
        case 'added_deleted':
          return a.status === 'added' || a.status === 'deleted';
        case 'logic':
          return a.hasLogicChange;
        case 'cost_positive':
          return a.deltaCostBase > 0.01;
        default:
          return true;
      }
    });
  }, [report, filter, search]);

  const handleUploadXer = async (
    e: React.ChangeEvent<HTMLInputElement>,
    side: 'base' | 'upd',
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const text = await file.text();
      const res = parseXer(text);
      if (side === 'base') setBaseXer({ name: file.name, bundle: res.bundle });
      else setUpdXer({ name: file.name, bundle: res.bundle });
      showToast(
        isAr ? `تم تحميل ${file.name} في الذاكرة دون تعديل المشروع` : `Loaded ${file.name} in memory`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid XER file', 'error');
    }
  };

  const handleExportExcel = () => {
    if (!report) return;
    const bytes = exportComparisonExcel(report, locale);
    downloadBinaryFile(
      `Schedule-Comparison-${new Date().toISOString().slice(0, 10)}.xlsx`,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(isAr ? 'تم تصدير مقارنة الجداول إلى Excel' : 'Exported comparison Excel (.xlsx)', 'success');
  };

  const handleExportPdf = async () => {
    if (!report) return;
    setExportingPdf(true);
    try {
      const bytes = await exportComparisonPdf(report, locale);
      downloadBinaryFile(
        `Schedule-Comparison-${new Date().toISOString().slice(0, 10)}.pdf`,
        bytes,
        'application/pdf',
      );
      showToast(isAr ? 'تم تصدير تقرير المقارنة PDF' : 'Exported comparison PDF', 'success');
    } finally {
      setExportingPdf(false);
    }
  };

  const chips: Array<{ id: FilterChip; label: string; count?: number }> = [
    { id: 'all', label: isAr ? 'الكل' : 'All', count: report?.activities.length },
    { id: 'delayed', label: isAr ? 'متأخر' : 'Delayed', count: report?.summary.delayedCount },
    { id: 'critical_flip', label: isAr ? 'تغيّر الحرج' : 'Critical Changed', count: report?.summary.criticalFlipsCount },
    {
      id: 'added_deleted',
      label: isAr ? 'مضاف / محذوف' : 'Added / Deleted',
      count: report ? report.summary.addedCount + report.summary.deletedCount : undefined,
    },
    {
      id: 'logic',
      label: isAr ? 'تغييرات العلاقات' : 'Logic Changes',
      count: report ? report.activities.filter((a) => a.hasLogicChange).length : undefined,
    },
    {
      id: 'cost_positive',
      label: isAr ? 'زيادة تكلفة > 0' : 'Cost Variance > 0',
      count: report ? report.activities.filter((a) => a.deltaCostBase > 0.01).length : undefined,
    },
  ];

  const s = report?.summary;

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5" data-testid="compare-view">
      {/* Header & Source Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <Diff className="h-5 w-5 text-brand shrink-0" />
            <span>{isAr ? 'مقارنة الجداول الزمنية وتدقيق التحديثات' : 'Schedule Comparison & P6 Update Audit'}</span>
          </h1>
          <p className="text-xs text-text-muted mt-0.5">
            {isAr
              ? 'قارن المشروع الحالي مع خط الأساس النشط، أو ارفع ملفَّي Primavera P6 (.xer) للمقارنة دون المساس بقاعدة البيانات.'
              : 'Compare current project vs Active Baseline, or inspect two uploaded .xer files side-by-side without modifying IndexedDB.'}
          </p>
        </div>

        <div className="flex flex-wrap lg:flex-nowrap items-center gap-1.5 shrink-0">
          <div className="flex rounded-md border border-app-border overflow-hidden text-xs shrink-0">
            <button
              type="button"
              data-testid="compare-mode-baseline"
              onClick={() => setSourceMode('baseline')}
              className={`h-8 px-2.5 font-medium cursor-pointer whitespace-nowrap ${
                sourceMode === 'baseline' ? 'bg-brand text-white' : 'bg-app-surface text-text-secondary'
              }`}
            >
              {isAr ? 'مقابل خط الأساس' : 'vs Baseline'}
            </button>
            <button
              type="button"
              data-testid="compare-mode-eps"
              onClick={() => setSourceMode('eps')}
              className={`h-8 px-2.5 font-medium cursor-pointer whitespace-nowrap ${
                sourceMode === 'eps' ? 'bg-brand text-white' : 'bg-app-surface text-text-secondary'
              }`}
            >
              {isAr ? 'مقابل مشروع EPS' : 'vs EPS Project'}
            </button>
            <button
              type="button"
              data-testid="compare-mode-xer"
              onClick={() => setSourceMode('xer')}
              className={`h-8 px-2.5 font-medium cursor-pointer whitespace-nowrap ${
                sourceMode === 'xer' ? 'bg-brand text-white' : 'bg-app-surface text-text-secondary'
              }`}
            >
              {isAr ? 'مقارنة ملفَّي XER' : 'Two .XER'}
            </button>
          </div>

          {report && (
            <>
              <button
                type="button"
                data-testid="compare-export-xlsx"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface hover:bg-emerald-600 hover:text-white text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>.XLSX</span>
              </button>
              <button
                type="button"
                data-testid="compare-export-pdf"
                disabled={exportingPdf}
                onClick={() => void handleExportPdf()}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface hover:bg-critical hover:text-white text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>{exportingPdf ? '...' : 'PDF'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* EPS Project B Picker */}
      {sourceMode === 'eps' && (
        <div className="rounded-xl border border-app-border bg-app-surface p-4 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-bold text-text-primary">
            {isAr ? 'اختر مشروع المقارنة (المرجع / Baseline) من EPS:' : 'Select Reference Project (Baseline) from EPS:'}
          </span>
          <select
            value={epsProjectBId}
            data-testid="compare-eps-select"
            onChange={(e) => void handleSelectEpsProjectB(e.target.value)}
            className="h-8 px-2.5 min-w-[260px] rounded-md border border-app-border-strong bg-app-surface-alt"
          >
            <option value="">{isAr ? '— اختر مشروعاً —' : '— Select EPS Project —'}</option>
            {siblingProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {isAr ? (p.nameAr || p.name) : p.name} ({p.activityCount})
              </option>
            ))}
          </select>
          {siblingProjects.length === 0 && (
            <span className="text-text-muted">
              {isAr
                ? 'لا توجد مشاريع أخرى في EPS بعد — أنشئ أو استورد مشروعاً آخر.'
                : 'No other EPS projects yet — create or import another project first.'}
            </span>
          )}
        </div>
      )}

      {/* Dual XER Uploader */}
      {sourceMode === 'xer' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="rounded-xl border border-dashed border-app-border-strong bg-app-surface p-4 flex items-center justify-between gap-3 cursor-pointer hover:border-brand">
            <div className="min-w-0">
              <div className="text-xs font-bold text-text-primary">
                {isAr ? '1. ملف خط الأساس (.xer)' : '1. Baseline File (.xer)'}
              </div>
              <div className="text-[11px] font-mono text-text-muted truncate">
                {baseXer ? baseXer.name : isAr ? 'اضغط لاختيار ملف' : 'Click to upload baseline .xer'}
              </div>
            </div>
            <Upload className="h-4 w-4 text-brand shrink-0" />
            <input type="file" accept=".xer" onChange={(e) => void handleUploadXer(e, 'base')} className="hidden" />
          </label>
          <label className="rounded-xl border border-dashed border-app-border-strong bg-app-surface p-4 flex items-center justify-between gap-3 cursor-pointer hover:border-positive">
            <div className="min-w-0">
              <div className="text-xs font-bold text-text-primary">
                {isAr ? '2. ملف التحديث (.xer)' : '2. Update File (.xer)'}
              </div>
              <div className="text-[11px] font-mono text-text-muted truncate">
                {updXer ? updXer.name : isAr ? 'اضغط لاختيار ملف' : 'Click to upload update .xer'}
              </div>
            </div>
            <Upload className="h-4 w-4 text-positive shrink-0" />
            <input type="file" accept=".xer" onChange={(e) => void handleUploadXer(e, 'upd')} className="hidden" />
          </label>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg border border-critical/30 bg-critical-soft text-critical text-xs font-medium">
          {errorMsg}
        </div>
      )}

      {!report && !errorMsg && (
        <div className="rounded-xl border border-dashed border-app-border-strong bg-app-surface p-10 text-center space-y-3">
          <div className="text-sm text-text-muted">
            {sourceMode === 'baseline'
              ? isAr
                ? 'لا يوجد خط أساس نشط حالياً. فعّل خط أساس أو أنشئ لقطة جديدة للمقارنة.'
                : 'No active baseline is selected. Set an active baseline or capture a new snapshot to compare.'
              : sourceMode === 'eps'
                ? isAr
                  ? 'اختر مشروعاً من قائمة EPS أعلاه لمقارنته بالمشروع المفتوح حالياً.'
                  : 'Select an EPS project above to compare against the currently open project.'
                : isAr
                  ? 'ارفع ملفَّي Primavera P6 (.xer) لعرض تقرير الفروقات والتدقيق.'
                  : 'Upload both Baseline and Update .xer files to generate the audit report.'}
          </div>
          {sourceMode === 'baseline' && (
            <button
              type="button"
              onClick={() => setActiveView('baselines')}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
            >
              {isAr ? 'الانتقال إلى خطوط الأساس' : 'Go to Baselines'}
            </button>
          )}
        </div>
      )}

      {report && s && (
        <>
          {/* Summary KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <SummaryCard
              label={isAr ? 'انحراف النهاية' : 'Finish Slip'}
              value={`${s.projectFinishSlipDays > 0 ? '+' : ''}${s.projectFinishSlipDays}${isAr ? 'ي' : 'd'}`}
              tone={s.projectFinishSlipDays > 0 ? 'bad' : s.projectFinishSlipDays < 0 ? 'good' : 'neutral'}
              sub={`${s.baseFinishDate} → ${s.updateFinishDate}`}
              testId="diff-kpi-slip"
            />
            <SummaryCard
              label={isAr ? 'الأنشطة المتأخرة' : 'Delayed'}
              value={String(s.delayedCount)}
              tone={s.delayedCount > 0 ? 'bad' : 'good'}
              sub={`${isAr ? 'المتحسنة:' : 'Improved:'} ${s.improvedCount}`}
            />
            <SummaryCard
              label={isAr ? 'مضاف / محذوف' : 'Added / Deleted'}
              value={`${s.addedCount} / ${s.deletedCount}`}
              tone={s.addedCount + s.deletedCount > 0 ? 'warn' : 'neutral'}
              sub={`${isAr ? 'معدّل:' : 'Modified:'} ${s.modifiedCount}`}
            />
            <SummaryCard
              label={isAr ? 'تغيّر المسار الحرج' : 'Critical Flips'}
              value={String(s.criticalFlipsCount)}
              tone={s.becameCriticalCount > 0 ? 'bad' : 'neutral'}
              sub={`+${s.becameCriticalCount} / -${s.exitedCriticalCount}`}
            />
            <SummaryCard
              label={isAr ? 'تغييرات العلاقات' : 'Logic Changes'}
              value={String(s.logicChangesCount)}
              tone={s.logicChangesCount > 0 ? 'warn' : 'neutral'}
              sub={isAr ? 'إضافة/حذف/تعديل' : 'Add/Del/Mod'}
            />
            <SummaryCard
              label={isAr ? `فرق التكلفة (${s.baseCurrency})` : `Cost Delta (${s.baseCurrency})`}
              value={`${s.totalCostDelta > 0 ? '+' : ''}${Math.round(s.totalCostDelta).toLocaleString()}`}
              tone={s.totalCostDelta > 0 ? 'bad' : s.totalCostDelta < 0 ? 'good' : 'neutral'}
              sub={`${isAr ? 'انزياح DD:' : 'DD shift:'} ${s.dataDateShiftDays}d`}
            />
          </div>

          {/* Filter Chips & Search */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {chips.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  data-testid={`diff-chip-${c.id}`}
                  onClick={() => setFilter(c.id)}
                  className={`h-7 px-2.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                    filter === c.id
                      ? 'bg-brand text-white border-brand'
                      : 'bg-app-surface text-text-secondary border-app-border hover:border-brand/40'
                  }`}
                >
                  {c.label}
                  {c.count !== undefined && <span className="ms-1 opacity-75 font-mono">{c.count}</span>}
                </button>
              ))}
            </div>

            <label className="relative">
              <Search className="h-3.5 w-3.5 text-text-muted absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isAr ? 'بحث بالرمز أو الاسم...' : 'Search ID or name...'}
                className="h-8 ps-8 pe-3 rounded-md border border-app-border-strong bg-app-surface text-xs w-56 focus:outline-none focus:ring-2 focus:ring-brand"
              />
            </label>
          </div>

          {/* Activity Variances Table */}
          <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted font-semibold">
                  <tr>
                    <th className="py-2 px-3 text-start">{isAr ? 'الرمز' : 'ID'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'النشاط' : 'Activity'}</th>
                    <th className="py-2 px-2 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                    <th className="py-2 px-2 text-center">{isAr ? 'نهاية الأساس' : 'Base Finish'}</th>
                    <th className="py-2 px-2 text-center">{isAr ? 'نهاية التحديث' : 'Upd Finish'}</th>
                    <th className="py-2 px-2 text-end">ΔFin</th>
                    <th className="py-2 px-2 text-end">ΔDur</th>
                    <th className="py-2 px-2 text-center">{isAr ? 'المسار الحرج' : 'Critical'}</th>
                    <th className="py-2 px-2 text-center">{isAr ? 'منطق' : 'Logic'}</th>
                    <th className="py-2 px-3 text-end">{isAr ? 'Δالتكلفة' : 'ΔCost'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-app-border">
                  {filteredActivities.map((a) => (
                    <tr key={a.activityCode} className="hover:bg-app-surface-alt/60">
                      <td className="py-1.5 px-3 font-mono font-semibold text-text-primary">
                        {activityIdByCode.has(a.activityCode) ? (
                          <button
                            type="button"
                            dir="ltr"
                            onClick={() => setInspectorActivityId(activityIdByCode.get(a.activityCode)!)}
                            title={isAr ? 'فتح تفاصيل النشاط' : 'Open task details'}
                            className="text-brand hover:underline cursor-pointer"
                          >
                            {a.activityCode}
                          </button>
                        ) : (
                          a.activityCode
                        )}
                      </td>
                      <td className="py-1.5 px-3 max-w-[260px] truncate">{isAr ? a.nameAr : a.name}</td>
                      <td className="py-1.5 px-2 text-center">
                        <StatusBadge status={a.status} isAr={isAr} />
                      </td>
                      <td className="py-1.5 px-2 text-center font-mono text-text-muted">{a.baseFinish ?? '—'}</td>
                      <td className="py-1.5 px-2 text-center font-mono">{a.updateFinish ?? '—'}</td>
                      <td className={`py-1.5 px-2 text-end font-mono font-bold tabular-nums ${
                        a.deltaFinishDays !== null && a.deltaFinishDays > 0
                          ? 'text-critical'
                          : a.deltaFinishDays !== null && a.deltaFinishDays < 0
                            ? 'text-positive'
                            : 'text-text-muted'
                      }`}>
                        {a.deltaFinishDays !== null ? `${a.deltaFinishDays > 0 ? '+' : ''}${a.deltaFinishDays}d` : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-end font-mono tabular-nums text-text-secondary">
                        {a.deltaDurationDays !== null ? `${a.deltaDurationDays > 0 ? '+' : ''}${a.deltaDurationDays}d` : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        {a.criticalFlip === 'became_critical' && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-critical/15 text-critical text-[10px] font-semibold">
                            <Flame className="h-3 w-3" /> {isAr ? 'أصبح حرج' : 'New Crit'}
                          </span>
                        )}
                        {a.criticalFlip === 'exited_critical' && (
                          <span className="px-1.5 py-0.5 rounded bg-positive/15 text-positive text-[10px] font-semibold">
                            {isAr ? 'خرج من الحرج' : 'Off Crit'}
                          </span>
                        )}
                        {a.criticalFlip === 'unchanged' && <span className="text-text-muted">—</span>}
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        {a.hasLogicChange ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                            <GitFork className="h-3 w-3" />
                          </span>
                        ) : (
                          <span className="text-text-muted">—</span>
                        )}
                      </td>
                      <td className={`py-1.5 px-3 text-end font-mono tabular-nums ${
                        a.deltaCostBase > 0.01 ? 'text-critical' : a.deltaCostBase < -0.01 ? 'text-positive' : 'text-text-muted'
                      }`}>
                        {a.deltaCostBase > 0.01 ? '+' : ''}
                        {Math.round(a.deltaCostBase).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Logic Changes Table */}
          {report.dependencies.length > 0 && (
            <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
              <div className="px-4 py-2.5 border-b border-app-border font-bold text-xs uppercase tracking-wider text-text-muted flex items-center gap-2">
                <GitFork className="h-3.5 w-3.5 text-amber-500" />
                <span>{isAr ? `تغييرات العلاقات المنطقية (${report.dependencies.length})` : `Relationship / Logic Changes (${report.dependencies.length})`}</span>
              </div>
              <div className="overflow-x-auto max-h-56">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
                    <tr>
                      <th className="py-1.5 px-3 text-start">{isAr ? 'العلاقة' : 'Link'}</th>
                      <th className="py-1.5 px-3 text-center">{isAr ? 'التغيير' : 'Status'}</th>
                      <th className="py-1.5 px-3 text-center">{isAr ? 'الأساس' : 'Baseline'}</th>
                      <th className="py-1.5 px-3 text-center">{isAr ? 'التحديث' : 'Update'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border">
                    {report.dependencies.map((d) => (
                      <tr key={d.key}>
                        <td className="py-1.5 px-3 font-mono font-semibold">{d.key}</td>
                        <td className="py-1.5 px-3 text-center">
                          <StatusBadge status={d.status} isAr={isAr} />
                        </td>
                        <td className="py-1.5 px-3 text-center font-mono text-text-muted">
                          {d.baseType ? `${d.baseType}${d.baseLagDays ? ` (${d.baseLagDays > 0 ? '+' : ''}${d.baseLagDays}d)` : ''}` : '—'}
                        </td>
                        <td className="py-1.5 px-3 text-center font-mono font-semibold">
                          {d.updateType ? `${d.updateType}${d.updateLagDays ? ` (${d.updateLagDays > 0 ? '+' : ''}${d.updateLagDays}d)` : ''}` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
      <Download className="hidden" />
    </div>
  );
}

function StatusBadge({ status, isAr }: { status: string; isAr: boolean }) {
  const styles: Record<string, string> = {
    added: 'bg-positive/15 text-positive',
    deleted: 'bg-critical/15 text-critical',
    modified: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    unchanged: 'bg-app-canvas text-text-muted',
  };
  const labels: Record<string, string> = isAr
    ? { added: 'مضاف', deleted: 'محذوف', modified: 'معدّل', unchanged: 'ثابت' }
    : { added: 'ADDED', deleted: 'DELETED', modified: 'MODIFIED', unchanged: 'SAME' };
  return (
    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${styles[status] ?? styles.unchanged}`}>
      {labels[status] ?? status}
    </span>
  );
}

function SummaryCard({
  label,
  value,
  sub,
  tone,
  testId,
}: {
  label: string;
  value: string;
  sub: string;
  tone: 'good' | 'bad' | 'warn' | 'neutral';
  testId?: string;
}) {
  const cls =
    tone === 'bad'
      ? 'text-critical'
      : tone === 'good'
        ? 'text-positive'
        : tone === 'warn'
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-text-primary';
  return (
    <div className="rounded-xl border border-app-border bg-app-surface p-3 space-y-0.5">
      <div className="text-[11px] font-semibold text-text-muted truncate">{label}</div>
      <div data-testid={testId} className={`text-lg font-bold font-mono tabular-nums ${cls}`}>{value}</div>
      <div className="text-[10px] font-mono text-text-muted truncate">{sub}</div>
    </div>
  );
}
