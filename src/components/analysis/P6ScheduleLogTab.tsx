import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarX2,
  ClipboardList,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Flame,
  Link2Off,
  Lock,
  Milestone,
  Unlink,
} from 'lucide-react';
import { buildP6ScheduleLog, type P6LogOffender } from '@/engine/p6ScheduleLog';
import { exportP6LogExcel, exportP6LogPdf } from '@/engine/exporters/p6ScheduleLogExporter';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { downloadBinaryFile } from '@/utils/download';

type LogSectionId =
  | 'oos'
  | 'noPred'
  | 'noSucc'
  | 'mileLinks'
  | 'futureActuals'
  | 'unsatCstr'
  | 'unsatRels'
  | 'critical';

export function P6ScheduleLogTab() {
  const { locale, setActiveView, setSelectedActivityId, setInspectorActivityId, showToast } = useUIStore();
  const { project, activities, dependencies, schedule, getProjectBundle } = useProjectStore();
  const isAr = locale === 'ar';

  const [selectedSection, setSelectedSection] = useState<LogSectionId>('oos');
  const [openEndsMode, setOpenEndsMode] = useState<'all' | 'incomplete'>('all');
  const [exportingPdf, setExportingPdf] = useState(false);

  const log = useMemo(() => {
    if (!project || !schedule?.ok) return null;
    const bundle = getProjectBundle();
    if (!bundle) return null;
    return buildP6ScheduleLog(bundle, schedule);
  }, [project, activities, dependencies, schedule, getProjectBundle]);

  if (!project || !schedule?.ok || !log) return null;

  const sections: Array<{
    id: LogSectionId;
    labelEn: string;
    labelAr: string;
    count: number;
    subNoteEn: string;
    subNoteAr: string;
    tone: 'critical' | 'amber' | 'neutral' | 'positive';
    icon: typeof AlertTriangle;
    items: P6LogOffender[];
  }> = [
    {
      id: 'oos',
      labelEn: 'Out-of-Sequence Activities',
      labelAr: 'الأنشطة الخارجة عن التسلسل (OOS)',
      count: log.outOfSequence.totalActivities,
      subNoteEn: `${log.outOfSequence.activeActivities} active · ${log.outOfSequence.historicalActivities} historical (${log.outOfSequence.totalLinks} links)`,
      subNoteAr: `${log.outOfSequence.activeActivities} نشط · ${log.outOfSequence.historicalActivities} تاريخي (${log.outOfSequence.totalLinks} علاقة)`,
      tone: log.outOfSequence.totalActivities > 0 ? 'amber' : 'positive',
      icon: AlertTriangle,
      items: log.outOfSequence.activities,
    },
    {
      id: 'noPred',
      labelEn: 'Activities Without Predecessors',
      labelAr: 'أنشطة بدون سابقات',
      count:
        openEndsMode === 'all'
          ? log.withoutPredecessors.all.length
          : log.withoutPredecessors.incomplete.length,
      subNoteEn: `All: ${log.withoutPredecessors.all.length} · Incomplete: ${log.withoutPredecessors.incomplete.length}`,
      subNoteAr: `الكل: ${log.withoutPredecessors.all.length} · غير مكتمل: ${log.withoutPredecessors.incomplete.length}`,
      tone: log.withoutPredecessors.all.length > 1 ? 'amber' : 'neutral',
      icon: Link2Off,
      items:
        openEndsMode === 'all'
          ? log.withoutPredecessors.all
          : log.withoutPredecessors.incomplete,
    },
    {
      id: 'noSucc',
      labelEn: 'Activities Without Successors',
      labelAr: 'أنشطة بدون لاحقات',
      count:
        openEndsMode === 'all'
          ? log.withoutSuccessors.all.length
          : log.withoutSuccessors.incomplete.length,
      subNoteEn: `All: ${log.withoutSuccessors.all.length} · Incomplete: ${log.withoutSuccessors.incomplete.length}`,
      subNoteAr: `الكل: ${log.withoutSuccessors.all.length} · غير مكتمل: ${log.withoutSuccessors.incomplete.length}`,
      tone: log.withoutSuccessors.all.length > 1 ? 'amber' : 'neutral',
      icon: Link2Off,
      items:
        openEndsMode === 'all'
          ? log.withoutSuccessors.all
          : log.withoutSuccessors.incomplete,
    },
    {
      id: 'mileLinks',
      labelEn: 'Milestones w/ Invalid Links',
      labelAr: 'معالم بعلاقات غير قياسية',
      count: log.invalidMilestoneLinks.length,
      subNoteEn: 'TT_Mile (FS/FF pred, FF succ) · TT_FinMile (SS/SF pred, SS succ)',
      subNoteAr: 'معلم بداية (FS/FF سابق) · معلم نهاية (SS/SF سابق)',
      tone: log.invalidMilestoneLinks.length > 0 ? 'amber' : 'positive',
      icon: Milestone,
      items: log.invalidMilestoneLinks,
    },
    {
      id: 'futureActuals',
      labelEn: 'Actual Dates > Data Date',
      labelAr: 'تواريخ فعلية بعد تاريخ البيانات',
      count: log.actualDatesAfterDataDate.length,
      subNoteEn: `Data Date: ${log.dataDate}`,
      subNoteAr: `تاريخ البيانات: ${log.dataDate}`,
      tone: log.actualDatesAfterDataDate.length > 0 ? 'critical' : 'positive',
      icon: CalendarX2,
      items: log.actualDatesAfterDataDate,
    },
    {
      id: 'unsatCstr',
      labelEn: 'Unsatisfied Constraints',
      labelAr: 'قيود غير متحققة',
      count: log.unsatisfiedConstraints.length,
      subNoteEn: 'Violated Primary/Secondary date or negative float',
      subNoteAr: 'تاريخ قيد متجاوز أو سماح سالب ناتج عن قيد',
      tone: log.unsatisfiedConstraints.length > 0 ? 'critical' : 'positive',
      icon: Lock,
      items: log.unsatisfiedConstraints,
    },
    {
      id: 'unsatRels',
      labelEn: 'Unsatisfied Relationships',
      labelAr: 'علاقات غير متحققة',
      count: log.unsatisfiedRelationships.length,
      subNoteEn: 'Incomplete links with negative slack',
      subNoteAr: 'علاقات غير مكتملة بفارق زمني سالب',
      tone: log.unsatisfiedRelationships.length > 0 ? 'critical' : 'positive',
      icon: Unlink,
      items: log.unsatisfiedRelationships,
    },
    {
      id: 'critical',
      labelEn: 'Critical Activities (TF ≤ 0)',
      labelAr: 'الأنشطة الحرجة (TF ≤ 0)',
      count: log.criticalActivities.length,
      subNoteEn: `Not Started: ${log.statusCounts.notStarted} · In Prog: ${log.statusCounts.inProgress} · Done: ${log.statusCounts.completed}`,
      subNoteAr: `لم يبدأ: ${log.statusCounts.notStarted} · جارٍ: ${log.statusCounts.inProgress} · مكتمل: ${log.statusCounts.completed}`,
      tone: log.criticalActivities.length > 0 ? 'critical' : 'neutral',
      icon: Flame,
      items: log.criticalActivities,
    },
  ];

  const active = sections.find((s) => s.id === selectedSection) ?? sections[0]!;

  const toneBadge = (tone: (typeof sections)[number]['tone']) =>
    tone === 'critical'
      ? 'text-critical bg-critical-soft border-critical/30'
      : tone === 'amber'
        ? 'text-amber-700 dark:text-amber-400 bg-amber-500/10 border-amber-500/30'
        : tone === 'positive'
          ? 'text-positive bg-positive-soft border-positive/30'
          : 'text-text-secondary bg-app-surface-alt border-app-border';

  const handleExportExcel = () => {
    const bytes = exportP6LogExcel(log, project.code, locale);
    downloadBinaryFile(
      `${project.code}-P6-F9-Log-${log.dataDate}.xlsx`,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(isAr ? 'تم تصدير سجل P6 F9 إلى Excel' : 'Exported P6 F9 Log to Excel', 'success');
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const bytes = await exportP6LogPdf(log, project.code, locale);
      downloadBinaryFile(`${project.code}-P6-F9-Log-${log.dataDate}.pdf`, bytes, 'application/pdf');
      showToast(isAr ? 'تم تصدير سجل P6 F9 إلى PDF' : 'Exported P6 F9 Log to PDF', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF export failed', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="p6-schedule-log-panel">
      {/* Statistics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="rounded-lg border border-app-border bg-app-surface px-3 py-2 flex items-center justify-between">
          <span className="text-text-muted">{isAr ? 'المشاريع' : 'Projects'}</span>
          <span className="font-mono font-bold text-text-primary">{log.statistics.projects}</span>
        </div>
        <div className="rounded-lg border border-app-border bg-app-surface px-3 py-2 flex items-center justify-between">
          <span className="text-text-muted">{isAr ? 'الأنشطة' : 'Activities'}</span>
          <span className="font-mono font-bold text-text-primary">{log.statistics.totalActivities}</span>
        </div>
        <div className="rounded-lg border border-app-border bg-app-surface px-3 py-2 flex items-center justify-between">
          <span className="text-text-muted">{isAr ? 'العلاقات' : 'Relationships'}</span>
          <span className="font-mono font-bold text-text-primary">{log.statistics.totalRelationships}</span>
        </div>
        <div className="rounded-lg border border-app-border bg-app-surface px-3 py-2 flex items-center justify-between">
          <span className="text-text-muted">{isAr ? 'أنشطة مقيدة' : 'Constrained'}</span>
          <span className="font-mono font-bold text-text-primary">{log.statistics.constrainedActivities}</span>
        </div>
      </div>

      {/* Info Banner distinguishing P6 F9 vs DCMA */}
      <div className="rounded-xl border border-brand/25 bg-brand-soft/40 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-start gap-2 min-w-0">
          <ClipboardList className="h-4 w-4 text-brand shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="font-bold text-text-primary">
              {isAr
                ? 'سجل جدولة Primavera P6 Professional (F9 Log — يشمل جميع الأنشطة)'
                : 'Primavera P6 Professional Schedule Log (F9 — All Activities)'}
            </div>
            <div className="text-[11px] text-text-muted">
              {isAr
                ? 'على عكس فحص DCMA #1 (الذي يحسب الأنشطة غير المكتملة فقط)، يعرض سجل P6 F9 إجمالي الأنشطة الفعلية شاملة المعالم والأنشطة المكتملة والتاريخية.'
                : 'Unlike DCMA 14-Point (incomplete-only rules), the P6 F9 Log counts ALL activities including completed milestones & historical OOS.'}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded-md border border-app-border bg-app-surface overflow-hidden h-7 text-[11px]">
            <button
              type="button"
              data-testid="f9log-openends-all"
              onClick={() => setOpenEndsMode('all')}
              className={`h-full px-2.5 font-semibold cursor-pointer ${
                openEndsMode === 'all' ? 'bg-brand text-white' : 'text-text-secondary hover:bg-app-surface-alt'
              }`}
            >
              {isAr ? 'الكل (P6)' : 'All (P6)'}
            </button>
            <button
              type="button"
              data-testid="f9log-openends-incomplete"
              onClick={() => setOpenEndsMode('incomplete')}
              className={`h-full px-2.5 font-semibold cursor-pointer ${
                openEndsMode === 'incomplete' ? 'bg-brand text-white' : 'text-text-secondary hover:bg-app-surface-alt'
              }`}
            >
              {isAr ? 'غير مكتمل فقط' : 'Incomplete Only'}
            </button>
          </div>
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

      {/* Diagnostic Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {sections.map((s) => {
          const Icon = s.icon;
          const isSel = selectedSection === s.id;
          return (
            <button
              key={s.id}
              type="button"
              data-testid={`f9log-card-${s.id}`}
              onClick={() => setSelectedSection(s.id)}
              className={`text-start rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1.5 ${
                isSel
                  ? 'border-brand bg-brand-soft/35 ring-1 ring-brand/30'
                  : 'border-app-border bg-app-surface hover:border-brand/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <Icon className="h-4 w-4 text-text-secondary shrink-0" />
                <span
                  dir="ltr"
                  className={`px-2 py-0.5 rounded-full border font-mono text-xs font-extrabold tabular-nums ${toneBadge(s.tone)}`}
                >
                  {s.count}
                </span>
              </div>
              <div className="text-xs font-bold text-text-primary leading-snug">
                {isAr ? s.labelAr : s.labelEn}
              </div>
              <div className="text-[10.5px] text-text-muted leading-snug">
                {isAr ? s.subNoteAr : s.subNoteEn}
              </div>
            </button>
          );
        })}
      </div>

      {/* Drill-down Offenders Table */}
      <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
        <div className="px-4 py-2.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-text-primary">
            {isAr ? active.labelAr : active.labelEn} ({active.items.length})
          </h3>
          <span className="text-[10.5px] text-text-muted">
            {isAr ? 'انقر على رمز النشاط لفتح التفاصيل' : 'Click any Activity ID to inspect'}
          </span>
        </div>
        <div className="max-h-[340px] overflow-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
              <tr>
                <th className="py-2 px-3 text-start w-32">{isAr ? 'الرمز' : 'Activity ID'}</th>
                <th className="py-2 px-3 text-start">{isAr ? 'النشاط' : 'Activity Name'}</th>
                <th className="py-2 px-2 text-center w-24">{isAr ? 'الحالة' : 'Status'}</th>
                <th className="py-2 px-3 text-start">{isAr ? 'السبب' : 'Diagnostic Detail'}</th>
                <th className="py-2 px-2 text-center w-16">{isAr ? 'انتقال' : 'Jump'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {active.items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-text-muted">
                    {isAr ? 'لا توجد ملاحظات في هذا القسم.' : 'Zero findings in this category.'}
                  </td>
                </tr>
              ) : (
                active.items.map((item) => (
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
                    <td className="py-1.5 px-2 text-center whitespace-nowrap">
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${
                          item.status === 'completed'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                            : item.status === 'in_progress'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                              : 'bg-app-surface-alt text-text-muted'
                        }`}
                      >
                        {item.status === 'completed'
                          ? isAr ? 'مكتمل' : 'Completed'
                          : item.status === 'in_progress'
                            ? isAr ? 'جارٍ' : 'In Progress'
                            : isAr ? 'لم يبدأ' : 'Not Started'}
                      </span>
                    </td>
                    <td className="py-1.5 px-3 text-[11px] text-text-secondary">
                      {isAr ? item.reasonAr : item.reasonEn}
                    </td>
                    <td className="py-1.5 px-2 text-center">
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
                    </td>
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
