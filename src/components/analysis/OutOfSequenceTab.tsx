import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  GitBranch,
} from 'lucide-react';
import { compareScheduleLogicModes } from '@/engine/outOfSequence';
import { exportOosExcel, exportOosPdf } from '@/engine/exporters/oosExporter';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { ScheduleLogicMode } from '@/types/domain';
import { downloadBinaryFile } from '@/utils/download';

export function OutOfSequenceTab() {
  const { locale, setActiveView, setSelectedActivityId, setInspectorActivityId, showToast } =
    useUIStore();
  const { project, schedule, getProjectBundle, updateProjectFields } = useProjectStore();
  const isAr = locale === 'ar';

  const [exportingPdf, setExportingPdf] = useState(false);

  const report = useMemo(() => {
    if (!project || !schedule?.ok) return null;
    const bundle = getProjectBundle();
    if (!bundle) return null;
    return compareScheduleLogicModes(bundle);
  }, [project, schedule, getProjectBundle]);

  if (!project || !report) return null;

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

      {/* Out-of-Sequence Violations Table */}
      <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
        <div className="px-4 py-2.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between">
          <h3 className="text-sm font-bold text-text-primary flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            <span>
              {isAr
                ? `تعارضات التسلسل المنطقي (OOS — ${report.oosItems.length})`
                : `Out-of-Sequence (OOS) Violations (${report.oosItems.length})`}
            </span>
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse" data-testid="oos-violations-table">
            <thead className="bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
              <tr>
                <th className="py-2 px-3 text-start">{isAr ? 'السابق' : 'Predecessor'}</th>
                <th className="py-2 px-3 text-start">{isAr ? 'اللاحق' : 'Successor'}</th>
                <th className="py-2 px-2 text-center">{isAr ? 'النوع' : 'Type'}</th>
                <th className="py-2 px-3 text-start">{isAr ? 'سبب التعارض' : 'Reason'}</th>
                <th className="py-2 px-2 text-center">{isAr ? 'التداخل' : 'Overlap'}</th>
                <th className="py-2 px-2 text-center">{isAr ? 'الخطورة' : 'Severity'}</th>
                <th className="py-2 px-2 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {report.oosItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-text-muted">
                    {isAr
                      ? 'ممتاز! لا توجد تعارضات تسلسل منطقي في الجدول الزمني الحالي.'
                      : 'Clean schedule — zero Out-of-Sequence progress violations detected.'}
                  </td>
                </tr>
              ) : (
                report.oosItems.map((item) => (
                  <tr key={item.dependencyId} className="hover:bg-app-surface-alt/60">
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        dir="ltr"
                        onClick={() => setInspectorActivityId(item.predecessorId)}
                        title={isAr ? 'فتح تفاصيل النشاط السابق' : 'Open predecessor details'}
                        className="font-mono font-bold text-brand hover:underline cursor-pointer"
                      >
                        {item.predecessorCode}
                      </button>
                      <div className="text-[10.5px] text-text-muted truncate max-w-[160px]">
                        {isAr ? item.predecessorNameAr : item.predecessorName}
                      </div>
                    </td>
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        dir="ltr"
                        onClick={() => setInspectorActivityId(item.successorId)}
                        title={isAr ? 'فتح تفاصيل النشاط اللاحق' : 'Open successor details'}
                        className="font-mono font-bold text-brand hover:underline cursor-pointer"
                      >
                        {item.successorCode}
                      </button>
                      <div className="text-[10.5px] text-text-muted truncate max-w-[160px]">
                        {isAr ? item.successorNameAr : item.successorName}
                      </div>
                    </td>
                    <td dir="ltr" className="py-2 px-2 text-center font-mono font-semibold">
                      {item.type}{item.lagDays !== 0 ? (item.lagDays > 0 ? `+${item.lagDays}` : item.lagDays) : ''}
                    </td>
                    <td className="py-2 px-3 text-[11px] text-critical">
                      {isAr ? item.violationReasonAr : item.violationReasonEn}
                    </td>
                    <td dir="ltr" className="py-2 px-2 text-center font-mono tabular-nums">
                      {item.overlapDays}d
                    </td>
                    <td className="py-2 px-2 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          item.severity === 'high'
                            ? 'bg-red-500/15 text-red-700 dark:text-red-400'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {item.severity}
                      </span>
                    </td>
                    <td className="py-2 px-2 text-center">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setInspectorActivityId(item.successorId)}
                          className="inline-flex items-center gap-1 h-6 px-2 rounded border border-app-border bg-app-surface-alt hover:border-brand text-[10.5px] cursor-pointer"
                        >
                          <Edit3 className="h-3 w-3" />
                          <span>{isAr ? 'تعديل' : 'Edit'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedActivityId(item.successorId);
                            setActiveView('schedule');
                          }}
                          className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt hover:border-brand cursor-pointer"
                        >
                          <ExternalLink className="h-3 w-3" />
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
