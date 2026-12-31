import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  MinusCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import { SegmentedTabs } from '@/components/common/SegmentedTabs';
import { CalendarEngine } from '@/engine/calendar';
import { detectOutOfSequence } from '@/engine/outOfSequence';
import { OutOfSequenceTab } from './OutOfSequenceTab';
import { P6ScheduleLogTab } from './P6ScheduleLogTab';
import { buildP6ScheduleLog } from '@/engine/p6ScheduleLog';
import {
  DEFAULT_DCMA_THRESHOLDS,
  normalizeDcmaThresholds,
  runDcmaAudit,
} from '@/engine/dcmaAudit';
import {
  exportDcmaExcel,
  exportDcmaPdf,
  formatDcmaValue,
} from '@/engine/exporters/dcmaExporter';
import { getDictionary } from '@/i18n';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { DcmaCheckId, DcmaThresholds } from '@/types/dcma';
import { downloadBinaryFile } from '@/utils/download';

const DCMA_THRESHOLDS_STORAGE_KEY = 'startplan.dcmaThresholds.v1';

function loadThresholds(): DcmaThresholds {
  try {
    const raw =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(DCMA_THRESHOLDS_STORAGE_KEY)
        : null;
    if (!raw) return { ...DEFAULT_DCMA_THRESHOLDS };
    return normalizeDcmaThresholds(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_DCMA_THRESHOLDS };
  }
}

function saveThresholds(next: DcmaThresholds): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(DCMA_THRESHOLDS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
}

const THRESHOLD_FIELDS: Array<{
  key: keyof DcmaThresholds;
  labelEn: string;
  labelAr: string;
  step?: number;
}> = [
  { key: 'logicMaxPct', labelEn: '#1 Logic Missing Max (%)', labelAr: '#1 فقدان المنطق (%)', step: 0.5 },
  { key: 'leadsMaxPct', labelEn: '#2 Leads Max (%)', labelAr: '#2 التقديمات السالبة (%)', step: 0.5 },
  { key: 'lagsMaxPct', labelEn: '#3 Lags Max (%)', labelAr: '#3 التأخيرات الموجبة (%)', step: 0.5 },
  { key: 'nonFsMaxPct', labelEn: '#4 Non-FS Max (%)', labelAr: '#4 علاقات غير FS (%)', step: 1 },
  { key: 'hardConstraintsMaxPct', labelEn: '#5 Hard Constraints Max (%)', labelAr: '#5 القيود الصارمة (%)', step: 0.5 },
  { key: 'highFloatDays', labelEn: '#6 High Float Limit (d)', labelAr: '#6 حد السماح المرتفع (ي)', step: 1 },
  { key: 'highFloatMaxPct', labelEn: '#6 High Float Max (%)', labelAr: '#6 نسبة السماح المرتفع (%)', step: 0.5 },
  { key: 'negativeFloatMaxPct', labelEn: '#7 Negative Float Max (%)', labelAr: '#7 السماح السالب (%)', step: 0.5 },
  { key: 'highDurationDays', labelEn: '#8 High Duration Limit (d)', labelAr: '#8 حد المدة الطويلة (ي)', step: 1 },
  { key: 'highDurationMaxPct', labelEn: '#8 High Duration Max (%)', labelAr: '#8 نسبة المدة الطويلة (%)', step: 0.5 },
  { key: 'invalidDatesMaxCount', labelEn: '#9 Invalid Dates Max Count', labelAr: '#9 أقصى عدد تواريخ خاطئة', step: 1 },
  { key: 'missingResourcesMaxPct', labelEn: '#10 Missing Resources Max (%)', labelAr: '#10 نقص الموارد (%)', step: 0.5 },
  { key: 'missedTasksMaxPct', labelEn: '#11 Missed Tasks Max (%)', labelAr: '#11 المهام المتأخرة (%)', step: 0.5 },
  { key: 'criticalPathTestDays', labelEn: '#12 CP Test Extension (d)', labelAr: '#12 تمديد اختبار الحرج (ي)', step: 10 },
  { key: 'cpliMin', labelEn: '#13 CPLI Minimum', labelAr: '#13 الحد الأدنى لـ CPLI', step: 0.05 },
  { key: 'beiMin', labelEn: '#14 BEI Minimum', labelAr: '#14 الحد الأدنى لـ BEI', step: 0.05 },
];

export function DcmaAuditView() {
  const { locale, dcmaTab, setDcmaTab, setActiveView, setSelectedActivityId, setInspectorActivityId, showToast } =
    useUIStore();
  const { project, calendars, activities, dependencies, schedule, baselines, getProjectBundle } = useProjectStore();
  const t = getDictionary(locale);
  const isAr = locale === 'ar';

  const [thresholds, setThresholds] = useState<DcmaThresholds>(() => loadThresholds());
  const [showThresholds, setShowThresholds] = useState(false);
  const [selectedCheckId, setSelectedCheckId] = useState<DcmaCheckId>('logic');
  const [runVersion, setRunVersion] = useState(0);
  const [exportingPdf, setExportingPdf] = useState(false);

  const report = useMemo(() => {
    void runVersion;
    if (!project || !schedule?.ok) return null;
    const bundle = getProjectBundle();
    if (!bundle) return null;
    return runDcmaAudit({
      bundle,
      schedule,
      thresholds,
      baselines,
    });
  }, [project, activities, dependencies, schedule, thresholds, baselines, getProjectBundle, runVersion]);

  const oosCount = useMemo(() => {
    if (!project || !schedule?.ok) return 0;
    const cal = calendars.find((c) => c.id === project.defaultCalendarId) ?? calendars[0];
    if (!cal) return 0;
    return detectOutOfSequence(
      activities,
      dependencies,
      new CalendarEngine(cal),
      project.dataDate,
      new Set(schedule.criticalActivityIds),
    ).length;
  }, [project, calendars, activities, dependencies, schedule]);

  const f9LogSummary = useMemo(() => {
    if (!project || !schedule?.ok) return null;
    const bundle = getProjectBundle();
    if (!bundle) return null;
    return buildP6ScheduleLog(bundle, schedule);
  }, [project, activities, dependencies, schedule, getProjectBundle]);

  if (!project || !schedule?.ok || !report) return null;

  const activeCheck =
    report.checks.find((c) => c.id === selectedCheckId) ?? report.checks[0]!;

  const updateThreshold = (key: keyof DcmaThresholds, rawVal: string) => {
    const parsed = Number(rawVal);
    if (!Number.isFinite(parsed)) return;
    const next = normalizeDcmaThresholds({ ...thresholds, [key]: parsed });
    setThresholds(next);
    saveThresholds(next);
  };

  const resetThresholds = () => {
    const defaults = { ...DEFAULT_DCMA_THRESHOLDS };
    setThresholds(defaults);
    saveThresholds(defaults);
    showToast(t.dcma.thresholdsResetToast, 'info');
  };

  const handleExportExcel = () => {
    const bytes = exportDcmaExcel(report, locale);
    downloadBinaryFile(
      `${project.code}-DCMA-14pt-${report.dataDate}.xlsx`,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(isAr ? 'تم تصدير تقرير DCMA إلى Excel' : 'Exported DCMA report to Excel', 'success');
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const bytes = await exportDcmaPdf(report, locale);
      downloadBinaryFile(
        `${project.code}-DCMA-14pt-${report.dataDate}.pdf`,
        bytes,
        'application/pdf',
      );
      showToast(isAr ? 'تم تصدير تقرير DCMA إلى PDF' : 'Exported DCMA report to PDF', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF export failed', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const scoreTone =
    report.overallScore >= 85
      ? 'text-positive border-positive/30 bg-positive-soft'
      : report.overallScore >= 65
        ? 'text-warning border-warning/30 bg-warning/10'
        : 'text-critical border-critical/30 bg-critical-soft';

  const statusBadge = (status: 'pass' | 'fail' | 'na') => {
    if (status === 'pass') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-3 w-3" />
          PASS
        </span>
      );
    }
    if (status === 'fail') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-500/15 text-red-700 dark:text-red-400">
          <XCircle className="h-3 w-3" />
          FAIL
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-app-surface-alt text-text-muted border border-app-border">
        <MinusCircle className="h-3 w-3" />
        N/A
      </span>
    );
  };

  return (
    <div className="h-full overflow-y-auto p-5 space-y-4" data-testid="dcma-view">
      {/* Header & Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-brand shrink-0" />
            <span className="truncate">{t.dcma.title}</span>
          </h1>
          <p className="text-xs text-text-muted mt-0.5">{t.dcma.subtitle}</p>
        </div>

        <div className="flex flex-wrap lg:flex-nowrap items-center gap-1.5 text-xs shrink-0">
          <button
            type="button"
            data-testid="dcma-thresholds-toggle"
            onClick={() => setShowThresholds((v) => !v)}
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              showThresholds
                ? 'border-brand bg-brand-soft text-brand'
                : 'border-app-border bg-app-surface text-text-primary hover:border-brand'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{t.dcma.editThresholds}</span>
          </button>

          <button
            type="button"
            data-testid="dcma-rerun-btn"
            onClick={() => {
              setRunVersion((v) => v + 1);
              showToast(isAr ? 'تم إعادة تشغيل فحص DCMA' : 'Re-ran DCMA 14-Point Audit', 'info');
            }}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-app-border bg-app-surface hover:border-brand text-text-primary font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{t.dcma.rerun}</span>
          </button>

          {dcmaTab === 'dcma' && (
            <>
              <button
                type="button"
                data-testid="dcma-export-excel-btn"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Excel</span>
              </button>

              <button
                type="button"
                disabled={exportingPdf}
                data-testid="dcma-export-pdf-btn"
                onClick={() => void handleExportPdf()}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-60 text-white font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>{exportingPdf ? '...' : 'PDF'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Elevated Sub-Tabs: DCMA 14-Point vs Out-of-Sequence & 3-Mode Logic Comparison */}
      <div>
        <SegmentedTabs
          value={dcmaTab}
          onChange={setDcmaTab}
          ariaLabel={isAr ? 'أقسام جودة الجدول' : 'Schedule health sections'}
          items={[
            {
              id: 'dcma',
              label: isAr ? 'فحص DCMA (14 معياراً)' : 'DCMA 14-Point',
              icon: <ShieldCheck className="h-3.5 w-3.5" />,
              badge: `${report.overallScore}%`,
              badgeTone:
                report.overallScore >= 85
                  ? 'positive'
                  : report.overallScore >= 65
                    ? 'amber'
                    : 'critical',
              testId: 'dcma-subtab-dcma',
            },
            {
              id: 'oos',
              label: isAr ? 'تعارضات التسلسل وأوضاع الجدولة (OOS)' : 'Out-of-Sequence & Logic Modes',
              icon: <AlertTriangle className="h-3.5 w-3.5" />,
              badge: oosCount > 0 ? oosCount : undefined,
              badgeTone: 'amber',
              testId: 'dcma-subtab-oos',
            },
            {
              id: 'f9log',
              label: isAr ? 'سجل جدولة P6 (F9 Log)' : 'P6 Log (F9)',
              icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
              badge: f9LogSummary ? f9LogSummary.outOfSequence.totalActivities : undefined,
              badgeTone:
                f9LogSummary && f9LogSummary.outOfSequence.totalActivities > 0
                  ? 'amber'
                  : 'positive',
              testId: 'dcma-subtab-f9log',
            },
          ]}
        />
      </div>

      {dcmaTab === 'oos' ? (
        <OutOfSequenceTab />
      ) : dcmaTab === 'f9log' ? (
        <P6ScheduleLogTab />
      ) : (
        <>
      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div
          className={`rounded-xl border p-3.5 flex flex-col justify-between ${scoreTone}`}
          data-testid="dcma-overall-score"
        >
          <div className="text-[11px] font-bold uppercase tracking-wide opacity-80">
            {t.dcma.overallScore}
          </div>
          <div dir="ltr" className="text-2xl font-extrabold font-mono tabular-nums mt-1 text-start">
            {report.overallScore}%
          </div>
          <div className="text-[11px] font-semibold mt-0.5">
            {report.passedCount} / {report.passedCount + report.failedCount}{' '}
            {isAr ? 'ناجح' : 'Passed'}
          </div>
        </div>

        <div className="rounded-xl border border-app-border bg-app-surface p-3.5">
          <div className="text-[11px] font-semibold text-text-muted">{t.ribbon.dataDate}</div>
          <div dir="ltr" className="text-base font-bold font-mono text-text-primary mt-1 text-start">
            {report.dataDate}
          </div>
          <div className="text-[11px] text-text-muted mt-0.5 truncate">
            {report.failedCount} {isAr ? 'مخالفة' : 'Failed'} · {report.naCount} N/A
          </div>
        </div>

        <div className="rounded-xl border border-app-border bg-app-surface p-3.5">
          <div className="text-[11px] font-semibold text-text-muted">{t.ribbon.baseline}</div>
          <div className="text-sm font-bold text-text-primary mt-1 truncate">
            {isAr ? report.activeBaselineNameAr : report.activeBaselineName}
          </div>
          <div className="text-[11px] text-text-muted mt-0.5">
            {report.baselineActive ? (isAr ? 'نشط' : 'Active') : isAr ? 'غير متوفر' : 'None'}
          </div>
        </div>

        <div className="rounded-xl border border-app-border bg-app-surface p-3.5">
          <div className="text-[11px] font-semibold text-text-muted">
            {isAr ? 'اختبار المسار الحرج' : 'Critical Path Test'}
          </div>
          <div dir="ltr" className="text-base font-bold font-mono mt-1 text-start flex items-center gap-2">
            <span
              className={
                report.criticalPathTest.passed
                  ? 'text-positive'
                  : report.criticalPathTest.passed === false
                    ? 'text-critical'
                    : 'text-text-muted'
              }
            >
              {report.criticalPathTest.passed === null
                ? 'N/A'
                : `${report.criticalPathTest.passed ? 'PASS' : 'FAIL'} (+${report.criticalPathTest.deltaWorkingDays ?? 0}d)`}
            </span>
          </div>
          <div className="text-[11px] text-text-muted mt-0.5 truncate">
            {report.criticalPathTest.testedActivityCode ?? '—'}
            {report.criticalPathTest.simulatedFinish
              ? ` → ${report.criticalPathTest.simulatedFinish}`
              : ''}
          </div>
        </div>

        <div className="rounded-xl border border-app-border bg-app-surface p-3.5">
          <div className="text-[11px] font-semibold text-text-muted">CPLI / BEI</div>
          <div dir="ltr" className="text-base font-bold font-mono mt-1 text-start flex items-center gap-3">
            <span className="text-text-primary">
              {report.cpliDetails.value !== null ? report.cpliDetails.value.toFixed(2) : 'N/A'}
            </span>
            <span className="text-text-muted">/</span>
            <span className="text-text-primary">
              {report.beiDetails.value !== null ? report.beiDetails.value.toFixed(2) : 'N/A'}
            </span>
          </div>
          <div className="text-[11px] text-text-muted mt-0.5">
            CPL: {report.cpliDetails.cplDays}d · TF: {report.cpliDetails.finishFloatDays}d
          </div>
        </div>
      </div>

      {/* Collapsible Editable Thresholds Drawer */}
      {showThresholds && (
        <div
          className="rounded-xl border border-brand/30 bg-app-surface p-4 space-y-3"
          data-testid="dcma-thresholds-panel"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-text-primary">{t.dcma.thresholdsTitle}</h2>
            <button
              type="button"
              data-testid="dcma-thresholds-reset-btn"
              onClick={resetThresholds}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:border-brand text-[11px] font-semibold text-text-secondary cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{t.dcma.resetDefaults}</span>
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            {THRESHOLD_FIELDS.map((f) => (
              <label key={f.key} className="flex flex-col gap-1">
                <span className="text-[10.5px] font-medium text-text-muted truncate" title={isAr ? f.labelAr : f.labelEn}>
                  {isAr ? f.labelAr : f.labelEn}
                </span>
                <input
                  type="number"
                  step={f.step ?? 1}
                  data-testid={`dcma-thr-${f.key}`}
                  value={thresholds[f.key]}
                  onChange={(e) => updateThreshold(f.key, e.target.value)}
                  className="h-7 px-2 rounded border border-app-border bg-app-surface-alt font-mono text-xs text-text-primary focus:outline-none focus:border-brand"
                />
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Main Split: 14-Point Scorecard + Offending Items Drill-Down */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.25fr_0.95fr] gap-4">
        {/* Scorecard Table */}
        <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
          <div className="px-4 py-2.5 border-b border-app-border bg-app-surface-alt font-bold text-sm text-text-primary">
            {t.dcma.scorecardTitle}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse" data-testid="dcma-scorecard-table">
              <thead className="bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
                <tr>
                  <th className="py-2 px-2.5 text-center w-8">#</th>
                  <th className="py-2 px-2.5 text-start">{isAr ? 'الفحص' : 'Check Name'}</th>
                  <th className="py-2 px-2.5 text-end">{isAr ? 'الفعلي' : 'Actual'}</th>
                  <th className="py-2 px-2.5 text-center">{isAr ? 'المستهدف' : 'Target'}</th>
                  <th className="py-2 px-2.5 text-center">{isAr ? 'العدد' : 'Count'}</th>
                  <th className="py-2 px-2.5 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-app-border">
                {report.checks.map((c) => {
                  const selected = c.id === activeCheck.id;
                  return (
                    <tr
                      key={c.id}
                      data-testid={`dcma-check-${c.id}`}
                      onClick={() => setSelectedCheckId(c.id)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-brand-soft/80' : 'hover:bg-app-surface-alt/60'
                      }`}
                    >
                      <td className="py-2 px-2.5 text-center font-mono text-text-muted font-semibold">
                        {c.index}
                      </td>
                      <td className="py-2 px-2.5">
                        <div className="font-semibold text-text-primary">
                          {isAr ? c.titleAr : c.titleEn}
                        </div>
                      </td>
                      <td
                        dir="ltr"
                        data-testid={`dcma-val-${c.id}`}
                        className="py-2 px-2.5 text-end font-mono font-bold tabular-nums text-text-primary"
                      >
                        {formatDcmaValue(c)}
                      </td>
                      <td
                        dir="ltr"
                        className="py-2 px-2.5 text-center font-mono text-[11px] text-text-muted whitespace-nowrap"
                      >
                        {c.thresholdLabel}
                      </td>
                      <td
                        dir="ltr"
                        className="py-2 px-2.5 text-center font-mono text-[11px] tabular-nums text-text-secondary whitespace-nowrap"
                      >
                        {c.denominator > 0 ? `${c.numerator} / ${c.denominator}` : c.numerator}
                      </td>
                      <td className="py-2 px-2.5 text-center" data-testid={`dcma-status-${c.id}`}>
                        {statusBadge(c.status)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Interactive Drill-Down Panel */}
        <div
          className="rounded-xl border border-app-border bg-app-surface flex flex-col overflow-hidden max-h-[620px]"
          data-testid="dcma-drilldown-panel"
        >
          <div className="px-4 py-3 border-b border-app-border bg-app-surface-alt space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-text-primary">
                #{activeCheck.index} {isAr ? activeCheck.titleAr : activeCheck.titleEn}
              </h3>
              {statusBadge(activeCheck.status)}
            </div>
            <p className="text-[11px] text-text-muted">
              {isAr ? activeCheck.descriptionAr : activeCheck.descriptionEn}
            </p>
            <div className="text-[10.5px] font-mono text-text-secondary pt-0.5">
              {activeCheck.formulaNote}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-app-border">
            {activeCheck.id === 'critical_path_test' && report.criticalPathTest.testedActivityCode && (
              <div className="p-3 bg-app-surface-alt/40 text-xs space-y-1">
                <div className="font-semibold text-text-primary">
                  {isAr ? 'تفاصيل المحاكاة:' : 'Simulation Result:'}
                </div>
                <div className="text-text-secondary font-mono text-[11px]" dir="ltr">
                  Task: {report.criticalPathTest.testedActivityCode} (+{report.criticalPathTest.extensionDays}d)
                  <br />
                  Original Finish: {report.criticalPathTest.originalFinish}
                  <br />
                  Simulated Finish: {report.criticalPathTest.simulatedFinish ?? 'Error'}
                  <br />
                  Delta: +{report.criticalPathTest.deltaWorkingDays ?? 0} working days
                </div>
              </div>
            )}

            {activeCheck.offendingItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-text-muted">
                {activeCheck.status === 'na'
                  ? isAr
                    ? 'هذا الفحص غير قابل للتطبيق حالياً (يحتاج خط أساس نشط أو بيانات كافية).'
                    : 'Not applicable (requires an active baseline or eligible tasks).'
                  : isAr
                    ? 'ممتاز! لا توجد عناصر مخالفة لهذا المعيار.'
                    : 'Excellent — zero offending items found for this check.'}
              </div>
            ) : (
              activeCheck.offendingItems.map((item, idx) => (
                <div
                  key={`${item.code}-${idx}`}
                  data-testid={`dcma-offender-${item.code}`}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-app-surface-alt/60 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        dir="ltr"
                        onClick={() => setInspectorActivityId(item.activityId)}
                        title={isAr ? 'فتح تفاصيل النشاط' : 'Open task details'}
                        className="font-mono font-bold text-brand hover:underline cursor-pointer shrink-0"
                      >
                        {item.code}
                      </button>
                      <span className="truncate text-text-secondary">
                        {isAr ? item.nameAr : item.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-critical font-medium">
                      {isAr ? item.reasonAr : item.reasonEn}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      data-testid={`dcma-edit-${item.activityId}`}
                      onClick={() => setInspectorActivityId(item.activityId)}
                      title={isAr ? 'تعديل النشاط' : 'Edit Activity'}
                      className="inline-flex items-center gap-1 h-7 px-2 rounded border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-[11px] font-medium cursor-pointer"
                    >
                      <Edit3 className="h-3 w-3" />
                      <span>{isAr ? 'تعديل' : 'Edit'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedActivityId(item.activityId);
                        setActiveView('schedule');
                      }}
                      title={isAr ? 'الانتقال إلى الجدول' : 'Jump to Schedule'}
                      className="h-7 w-7 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand cursor-pointer"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
}
