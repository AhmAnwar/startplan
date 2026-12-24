import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Clock4,
  FileSpreadsheet,
  FileText,
  Plus,
  Trash2,
} from 'lucide-react';
import { exportTiaExcel, exportTiaPdf } from '@/engine/exporters/tiaExporter';
import { runTimeImpactAnalysis } from '@/engine/tia';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { DelayEvent, DelayEventCategory, DependencyType } from '@/types/domain';
import { downloadBinaryFile } from '@/utils/download';

const CATEGORY_COLORS: Record<DelayEventCategory, string> = {
  excusable_compensable: '#dc2626',
  excusable_non_compensable: '#f59e0b',
  non_excusable: '#3b82f6',
  concurrent: '#8b5cf6',
};

export function TiaView() {
  const { locale, theme, showToast } = useUIStore();
  const {
    project,
    activities,
    calendars,
    delayEvents,
    getProjectBundle,
    upsertDelayEvent,
    deleteDelayEvent,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    delayEvents.filter((e) => e.status === 'active').map((e) => e.id),
  );
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [titleAr, setTitleAr] = useState('');
  const [category, setCategory] = useState<DelayEventCategory>('excusable_compensable');
  const [startDate, setStartDate] = useState(project?.dataDate ?? '2026-04-21');
  const [durationDays, setDurationDays] = useState(5);
  const [predId, setPredId] = useState('');
  const [succId, setSuccId] = useState('');
  const [linkType, setLinkType] = useState<DependencyType>('FS');
  const [exportingPdf, setExportingPdf] = useState(false);

  const catLabels: Record<DelayEventCategory, string> = isAr
    ? {
        excusable_compensable: 'مقبول وقابل للتعويض (المالك)',
        excusable_non_compensable: 'مقبول غير قابل للتعويض (قوة قاهرة)',
        non_excusable: 'غير مقبول (المقاول)',
        concurrent: 'تأخير متزامن',
      }
    : {
        excusable_compensable: 'Excusable Compensable (Owner)',
        excusable_non_compensable: 'Excusable Non-Compensable',
        non_excusable: 'Non-Excusable (Contractor)',
        concurrent: 'Concurrent Delay',
      };

  // Sync default selection cleanly when events load
  const activeSelectedIds = useMemo(() => {
    const validSet = new Set(delayEvents.map((e) => e.id));
    const filtered = selectedIds.filter((id) => validSet.has(id));
    return filtered;
  }, [delayEvents, selectedIds]);

  const report = useMemo(() => {
    const bundle = getProjectBundle();
    if (!bundle) return null;
    const picked = delayEvents.filter((e) => activeSelectedIds.includes(e.id));
    return runTimeImpactAnalysis(bundle, picked);
  }, [getProjectBundle, delayEvents, activeSelectedIds]);

  if (!project || !report) return null;

  const toggleEvent = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const links: DelayEvent['links'] = [];
    if (predId) {
      links.push({ id: `lnk-p-${Date.now()}`, direction: 'predecessor', activityId: predId, type: linkType, lagDays: 0 });
    }
    if (succId) {
      links.push({ id: `lnk-s-${Date.now()}`, direction: 'successor', activityId: succId, type: linkType, lagDays: 0 });
    }
    const newEv: DelayEvent = {
      id: `ev-${Date.now()}`,
      projectId: project.id,
      title: title.trim(),
      titleAr: titleAr.trim() || title.trim(),
      category,
      startDate,
      durationDays: Math.max(0, Math.round(durationDays)),
      calendarId: calendars[0]?.id ?? null,
      status: 'active',
      links,
      createdAt: new Date().toISOString(),
    };
    await upsertDelayEvent(newEv);
    setSelectedIds((prev) => [...prev, newEv.id]);
    setTitle('');
    setTitleAr('');
    setPredId('');
    setSuccId('');
    setShowAdd(false);
    showToast(isAr ? 'تمت إضافة حدث التأخير' : 'Delay event added', 'success');
  };

  const handleExportExcel = () => {
    if (!report.ok) return;
    const bytes = exportTiaExcel(project.code, report, locale);
    downloadBinaryFile(
      `TIA-Claim-${project.code}-${new Date().toISOString().slice(0, 10)}.xlsx`,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(isAr ? 'تم تصدير تقرير TIA إلى Excel' : 'Exported TIA Excel (.xlsx)', 'success');
  };

  const handleExportPdf = async () => {
    if (!report.ok) return;
    setExportingPdf(true);
    try {
      const bytes = await exportTiaPdf(
        project.code,
        isAr ? project.nameAr : project.name,
        report,
        locale,
      );
      downloadBinaryFile(
        `TIA-Claim-${project.code}-${new Date().toISOString().slice(0, 10)}.pdf`,
        bytes,
        'application/pdf',
      );
      showToast(isAr ? 'تم تصدير تقرير مطالبات التأخير PDF' : 'Exported TIA PDF report', 'success');
    } finally {
      setExportingPdf(false);
    }
  };

  const gridColor = theme === 'dark' ? '#334155' : '#e2e8f0';
  const textColor = theme === 'dark' ? '#94a3b8' : '#64748b';

  const compareChartData = report.ok
    ? [
        { label: isAr ? 'قبل التأخير' : 'Before Impact', days: report.beforeDurationDays, fill: '#3b82f6' },
        { label: isAr ? 'بعد التأخير' : 'After Impact', days: report.afterDurationDays, fill: report.netEotWorkingDays > 0 ? '#dc2626' : '#059669' },
      ]
    : [];

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5" data-testid="tia-view">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <Clock4 className="h-5 w-5 text-critical" />
            <span>{isAr ? 'تحليل الأثر الزمني ومطالبات التأخير (TIA)' : 'Time Impact Analysis (TIA) & Delay Claims'}</span>
          </h1>
          <p className="text-xs text-text-muted mt-0.5">
            {isAr
              ? 'أدخل أحداث التأخير (Fragnets) وحلّل أثرها التراكمي والتسلسلي على نهاية المشروع دون تعديل الجدول الأصلي.'
              : 'Inject Delay Event fragnets in a non-destructive simulation to measure net EOT & delay attribution.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            data-testid="tia-add-btn"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isAr ? 'إضافة حدث تأخير' : 'Add Delay Event'}</span>
          </button>
          {report.ok && (
            <>
              <button
                type="button"
                data-testid="tia-export-xlsx"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-app-border-strong bg-app-surface hover:bg-emerald-600 hover:text-white font-semibold cursor-pointer transition-colors"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>.XLSX</span>
              </button>
              <button
                type="button"
                data-testid="tia-export-pdf"
                disabled={exportingPdf}
                onClick={() => void handleExportPdf()}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-app-border-strong bg-app-surface hover:bg-critical hover:text-white font-semibold cursor-pointer transition-colors disabled:opacity-50"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>{exportingPdf ? '...' : 'PDF'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Add Delay Event Form */}
      {showAdd && (
        <form
          onSubmit={handleCreateEvent}
          className="rounded-xl border border-brand/30 bg-app-surface p-4 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-3 text-xs items-end"
        >
          <label className="space-y-1">
            <span className="font-semibold text-text-secondary">{isAr ? 'العنوان (EN)' : 'Title (EN)'}</span>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Late Client Approval" className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-text-secondary">{isAr ? 'العنوان (AR)' : 'Title (AR)'}</span>
            <input value={titleAr} onChange={(e) => setTitleAr(e.target.value)} placeholder="تأخر اعتماد المالك" className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-text-secondary">{isAr ? 'فئة المسؤولية' : 'Category'}</span>
            <select value={category} onChange={(e) => setCategory(e.target.value as DelayEventCategory)} className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt">
              {(Object.keys(catLabels) as DelayEventCategory[]).map((k) => (
                <option key={k} value={k}>{catLabels[k]}</option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">{isAr ? 'البداية' : 'Start'}</span>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full h-8 px-1.5 rounded border border-app-border-strong bg-app-surface-alt font-mono" />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">{isAr ? 'المدة' : 'Days'}</span>
              <input type="number" min={0} value={durationDays} onChange={(e) => setDurationDays(Number(e.target.value))} className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono" />
            </label>
          </div>
          <label className="space-y-1">
            <span className="font-semibold text-text-secondary">{isAr ? 'نشاط سابق (اختياري)' : 'Predecessor Activity'}</span>
            <select value={predId} onChange={(e) => setPredId(e.target.value)} className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt">
              <option value="">{isAr ? 'بدون' : 'None'}</option>
              {activities.map((a) => (
                <option key={a.id} value={a.id}>{a.activityCode} — {isAr ? a.nameAr : a.name}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-text-secondary">{isAr ? 'نشاط لاحق متأثر' : 'Successor Activity'}</span>
            <select value={succId} onChange={(e) => setSuccId(e.target.value)} className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt">
              <option value="">{isAr ? 'بدون' : 'None'}</option>
              {activities.map((a) => (
                <option key={a.id} value={a.id}>{a.activityCode} — {isAr ? a.nameAr : a.name}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-text-secondary">{isAr ? 'نوع العلاقة' : 'Link Type'}</span>
            <select value={linkType} onChange={(e) => setLinkType(e.target.value as DependencyType)} className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono">
              <option value="FS">FS</option>
              <option value="SS">SS</option>
              <option value="FF">FF</option>
              <option value="SF">SF</option>
            </select>
          </label>
          <button type="submit" className="h-8 px-4 rounded bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer">
            {isAr ? 'حفظ الحدث' : 'Save Event'}
          </button>
        </form>
      )}

      {/* Cycle / Validation Error */}
      {!report.ok && (
        <div role="alert" className="flex items-start gap-2 p-3 rounded-lg border border-critical/40 bg-critical-soft text-critical text-xs font-medium">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{report.message}</span>
        </div>
      )}

      {/* Delay Events Checklist */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-2.5 lg:col-span-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-text-muted">
            {isAr ? 'أحداث التأخير (فعّل/عطّل للمحاكاة الفورية)' : 'Delay Event Fragnets (Toggle for What-If)'}
          </h2>
          <div className="space-y-2">
            {delayEvents.map((ev) => {
              const checked = activeSelectedIds.includes(ev.id);
              return (
                <div
                  key={ev.id}
                  className={`p-3 rounded-lg border flex items-start justify-between gap-3 transition-colors ${
                    checked ? 'border-critical/40 bg-critical-soft/40' : 'border-app-border bg-app-surface-alt/60'
                  }`}
                >
                  <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      data-testid={`tia-toggle-${ev.id}`}
                      onChange={() => toggleEvent(ev.id)}
                      className="mt-1 accent-critical"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-text-primary truncate">
                        {isAr ? ev.titleAr : ev.title}
                      </div>
                      <div className="text-[11px] text-text-muted flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5 tabular-nums">
                        <span style={{ color: CATEGORY_COLORS[ev.category] }} className="font-semibold">
                          {catLabels[ev.category]}
                        </span>
                        <span className="font-mono">{ev.startDate}</span>
                        <span className="font-mono font-bold">{ev.durationDays}{isAr ? 'ي' : 'd'}</span>
                        <span>{ev.links.length} {isAr ? 'روابط' : 'links'}</span>
                      </div>
                    </div>
                  </label>
                  <button
                    type="button"
                    onClick={() => void deleteDelayEvent(ev.id)}
                    className="p-1 text-text-muted hover:text-critical cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Before vs After Mini Bar Chart */}
        {report.ok && (
          <div className="rounded-xl border border-app-border bg-app-surface p-4 flex flex-col justify-between gap-3" data-testid="tia-eot-card">
            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="p-2.5 rounded-lg bg-app-surface-alt border border-app-border">
                <div className="text-[10px] text-text-muted">{isAr ? 'صافي EOT (أيام عمل)' : 'Net EOT (Work Days)'}</div>
                <div data-testid="tia-eot-days" className={`text-xl font-bold font-mono ${report.netEotWorkingDays > 0 ? 'text-critical' : 'text-positive'}`}>
                  {report.netEotWorkingDays > 0 ? '+' : ''}{report.netEotWorkingDays}d
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-app-surface-alt border border-app-border">
                <div className="text-[10px] text-text-muted">{isAr ? 'أيام تقويمية' : 'Calendar Days'}</div>
                <div className="text-xl font-bold font-mono text-text-primary">
                  {report.netEotCalendarDays > 0 ? '+' : ''}{report.netEotCalendarDays}d
                </div>
              </div>
            </div>
            <div className="text-[11px] font-mono text-center text-text-muted">
              {report.beforeFinish} → <strong className="text-text-primary">{report.afterFinish}</strong>
            </div>
            <div className="h-36 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={compareChartData} layout="vertical" margin={{ left: 10, right: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                  <XAxis type="number" tick={{ fill: textColor, fontSize: 10 }} />
                  <YAxis type="category" dataKey="label" tick={{ fill: textColor, fontSize: 10 }} width={84} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: theme === 'dark' ? '#111827' : '#ffffff',
                      borderColor: gridColor,
                      borderRadius: 8,
                      fontSize: 12,
                      color: theme === 'dark' ? '#f8fafc' : '#0f172a',
                    }}
                  />
                  <Bar dataKey="days" radius={[0, 4, 4, 0]}>
                    {compareChartData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>

      {report.ok && (
        <>
          {/* Sequential Window Attribution */}
          <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
            <div className="px-4 py-2.5 border-b border-app-border font-bold text-sm text-text-primary">
              {isAr ? 'تحليل الأثر التسلسلي التراكمي (Sequential Window)' : 'Chronological Sequential Window Impact'}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
                  <tr>
                    <th className="py-2 px-3 text-start">{isAr ? 'الحدث' : 'Delay Event'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'الفئة' : 'Category'}</th>
                    <th className="py-2 px-3 text-center">{isAr ? 'قبل' : 'Finish Before'}</th>
                    <th className="py-2 px-3 text-center">{isAr ? 'بعد' : 'Finish After'}</th>
                    <th className="py-2 px-3 text-end">{isAr ? 'الأثر الفردي' : 'Inc EOT'}</th>
                    <th className="py-2 px-3 text-end">{isAr ? 'التراكمي' : 'Cum EOT'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-app-border">
                  {report.sequentialSteps.length === 0 ? (
                    <tr><td colSpan={6} className="p-4 text-center text-text-muted">{isAr ? 'اختر حدث تأخير واحد على الأقل' : 'Select at least one delay event above'}</td></tr>
                  ) : (
                    report.sequentialSteps.map((s) => (
                      <tr key={s.eventId}>
                        <td className="py-1.5 px-3 font-semibold">{isAr ? s.titleAr : s.title}</td>
                        <td className="py-1.5 px-3 text-[11px]" style={{ color: CATEGORY_COLORS[s.category] }}>{catLabels[s.category]}</td>
                        <td className="py-1.5 px-3 text-center font-mono text-text-muted">{s.finishBefore}</td>
                        <td className="py-1.5 px-3 text-center font-mono">{s.finishAfter}</td>
                        <td className={`py-1.5 px-3 text-end font-mono font-bold ${s.incrementalEotWorkingDays > 0 ? 'text-critical' : 'text-positive'}`}>
                          +{s.incrementalEotWorkingDays}d
                        </td>
                        <td className="py-1.5 px-3 text-end font-mono font-bold">+{s.cumulativeEotWorkingDays}d</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Impacted Activities */}
          {report.impactedActivities.length > 0 && (
            <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
              <div className="px-4 py-2.5 border-b border-app-border font-bold text-sm text-text-primary">
                {isAr ? `الأنشطة المتأثرة (${report.impactedActivities.length})` : `Impacted Activities (${report.impactedActivities.length})`}
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted font-semibold">
                    <tr>
                      <th className="py-1.5 px-3 text-start">{isAr ? 'الرمز' : 'ID'}</th>
                      <th className="py-1.5 px-3 text-start">{isAr ? 'النشاط' : 'Activity'}</th>
                      <th className="py-1.5 px-3 text-center">{isAr ? 'النهاية قبل' : 'Old Finish'}</th>
                      <th className="py-1.5 px-3 text-center">{isAr ? 'النهاية بعد' : 'New Finish'}</th>
                      <th className="py-1.5 px-3 text-end">ΔFin</th>
                      <th className="py-1.5 px-3 text-center">{isAr ? 'أصبح حرج' : 'New Crit'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border">
                    {report.impactedActivities.map((a) => (
                      <tr key={a.activityId}>
                        <td className="py-1.5 px-3 font-mono font-semibold text-brand">{a.activityCode}</td>
                        <td className="py-1.5 px-3">{isAr ? a.nameAr : a.name}</td>
                        <td className="py-1.5 px-3 text-center font-mono text-text-muted">{a.oldFinish}</td>
                        <td className="py-1.5 px-3 text-center font-mono font-semibold">{a.newFinish}</td>
                        <td className="py-1.5 px-3 text-end font-mono font-bold text-critical">+{a.deltaFinishDays}d</td>
                        <td className="py-1.5 px-3 text-center">{a.becameCritical ? '🔥 YES' : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
