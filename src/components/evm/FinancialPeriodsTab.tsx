import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { EvmReport } from '@/types/evm';
import type {
  FinancialPeriod,
  PeriodCadence,
  PeriodPerformanceSnapshot,
} from '@/types/financialPeriods';
import {
  computePeriodDeltaPreview,
  detectPeriodReconciliationWarnings,
  generateFinancialPeriods,
  storePeriodPerformance,
} from '@/engine/financialPeriods';
import {
  exportPeriodPerformanceExcel,
  exportPeriodPerformancePdf,
} from '@/engine/exporters/periodPerformanceExporter';
import { downloadBinaryFile } from '@/utils/download';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { getDictionary } from '@/i18n';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';

interface FinancialPeriodsTabProps {
  evmReport: EvmReport;
}

function fmtNum(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sign = v < 0 ? '-' : '';
  return `${sign}${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function FinancialPeriodsTab({ evmReport }: FinancialPeriodsTabProps) {
  const { locale, showToast } = useUIStore();
  const t = getDictionary(locale);
  const isAr = locale === 'ar';

  const {
    project,
    schedule,
    financialPeriods,
    periodSnapshots,
    getProjectBundle,
    saveFinancialPeriods,
    deleteFinancialPeriod,
    storePeriodSnapshot,
    reopenFinancialPeriod,
  } = useProjectStore();

  const [cadence, setCadence] = useState<PeriodCadence>('monthly_cutoff');
  const [cutoffDay, setCutoffDay] = useState<number>(25);
  const [customName, setCustomName] = useState('');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [previewPeriods, setPreviewPeriods] = useState<FinancialPeriod[] | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  const [storeModalPeriod, setStoreModalPeriod] = useState<FinancialPeriod | null>(null);
  const [storeNotes, setStoreNotes] = useState('');
  const [allowOutOfOrder, setAllowOutOfOrder] = useState(false);

  const [viewSnapPeriod, setViewSnapPeriod] = useState<FinancialPeriod | null>(null);
  const [snapTab, setSnapTab] = useState<'activities' | 'resources'>('activities');

  const [reopenTarget, setReopenTarget] = useState<FinancialPeriod | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const snapMap = useMemo(
    () => new Map(periodSnapshots.map((s) => [s.periodId, s])),
    [periodSnapshots],
  );

  const warnings = useMemo(
    () =>
      detectPeriodReconciliationWarnings({
        evmReport,
        closedPeriods: financialPeriods,
        snapshots: periodSnapshots,
      }),
    [evmReport, financialPeriods, periodSnapshots],
  );

  const sortedPeriods = useMemo(
    () =>
      [...financialPeriods].sort((a, b) =>
        a.startDate !== b.startDate
          ? a.startDate.localeCompare(b.startDate)
          : a.endDate.localeCompare(b.endDate),
      ),
    [financialPeriods],
  );

  const storePreview = useMemo(() => {
    if (!storeModalPeriod) return null;
    const bundle = getProjectBundle();
    if (!bundle) return null;
    return computePeriodDeltaPreview({
      period: storeModalPeriod,
      bundle,
      evmReport,
      existingPeriods: financialPeriods,
      existingSnapshots: periodSnapshots,
    });
  }, [storeModalPeriod, getProjectBundle, evmReport, financialPeriods, periodSnapshots]);

  const earlierOpenPeriod = useMemo(() => {
    if (!storeModalPeriod) return null;
    return (
      sortedPeriods.find(
        (p) =>
          p.id !== storeModalPeriod.id &&
          p.endDate < storeModalPeriod.endDate &&
          p.status === 'open',
      ) ?? null
    );
  }, [storeModalPeriod, sortedPeriods]);

  if (!project || !schedule?.ok) return null;
  const base = project.baseCurrency;

  const handleGeneratePreview = () => {
    setGenError(null);
    const res = generateFinancialPeriods({
      projectId: project.id,
      startDate: schedule.projectStart,
      endDate: schedule.projectFinish,
      cadence,
      cutoffDay,
      customPeriod:
        cadence === 'custom'
          ? { name: customName, startDate: customStart, endDate: customEnd }
          : undefined,
      existingPeriods: financialPeriods,
    });
    if (!res.ok) {
      setPreviewPeriods(null);
      setGenError(isAr ? res.errorAr : res.errorEn);
      return;
    }
    setPreviewPeriods(res.periods);
  };

  const handleSaveGenerated = async () => {
    if (!previewPeriods || previewPeriods.length === 0) return;
    await saveFinancialPeriods(previewPeriods);
    setPreviewPeriods(null);
    setCustomName('');
    setCustomStart('');
    setCustomEnd('');
    showToast(
      isAr
        ? `تم حفظ ${previewPeriods.length} فترة مالية`
        : `Saved ${previewPeriods.length} financial period(s)`,
      'success',
    );
  };

  const handleConfirmStore = async () => {
    if (!storeModalPeriod) return;
    const bundle = getProjectBundle();
    if (!bundle) return;
    const res = storePeriodPerformance({
      period: storeModalPeriod,
      bundle,
      evmReport,
      existingPeriods: financialPeriods,
      existingSnapshots: periodSnapshots,
      notes: storeNotes,
      allowOutOfOrder,
    });
    if (!res.ok) {
      showToast(isAr ? res.errorAr : res.errorEn, 'error');
      return;
    }
    await storePeriodSnapshot(res.updatedPeriod, res.snapshot);
    setStoreModalPeriod(null);
    setStoreNotes('');
    setAllowOutOfOrder(false);
    showToast(
      isAr
        ? `تم حفظ وإغلاق الفترة "${res.updatedPeriod.name}"`
        : `Stored & closed "${res.updatedPeriod.name}"`,
      'success',
    );
  };

  const handleConfirmReopen = async () => {
    if (!reopenTarget) return;
    await reopenFinancialPeriod(reopenTarget);
    showToast(
      isAr
        ? `تمت إعادة فتح الفترة "${reopenTarget.name}"`
        : `Re-opened "${reopenTarget.name}"`,
      'info',
    );
    setReopenTarget(null);
  };

  const handleExportExcel = () => {
    const bytes = exportPeriodPerformanceExcel(financialPeriods, periodSnapshots, base, locale);
    downloadBinaryFile(
      `${project.code}-Financial-Periods-${project.dataDate}.xlsx`,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(isAr ? 'تم تصدير تقرير Excel' : 'Exported Excel report', 'success');
  };

  const handleExportPdf = async () => {
    try {
      setExportingPdf(true);
      const bytes = await exportPeriodPerformancePdf(project, financialPeriods, periodSnapshots, locale);
      downloadBinaryFile(
        `${project.code}-Financial-Periods-${project.dataDate}-${locale.toUpperCase()}.pdf`,
        bytes,
        'application/pdf',
      );
      showToast(isAr ? 'تم تصدير تقرير PDF' : 'Exported PDF report', 'success');
    } finally {
      setExportingPdf(false);
    }
  };

  const viewedSnapshot: PeriodPerformanceSnapshot | null = viewSnapPeriod
    ? (snapMap.get(viewSnapPeriod.id) ?? null)
    : null;

  return (
    <div className="space-y-4" data-testid="financial-periods-tab">
      {/* Reconciliation Warning Banner */}
      {warnings.length > 0 && (
        <div
          data-testid="period-reconciliation-banner"
          className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3.5 text-xs space-y-1.5"
        >
          <div className="flex items-center gap-2 font-bold text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {t.financialPeriods.reconciliationTitle} ({warnings.length})
            </span>
          </div>
          <ul className="list-disc ps-5 space-y-0.5 text-text-secondary">
            {warnings.slice(0, 6).map((w, idx) => (
              <li key={idx}>{isAr ? w.messageAr : w.messageEn}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Generator Panel */}
      <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm text-text-primary">
            <CalendarPlus className="h-4 w-4 text-brand" />
            <span>{t.financialPeriods.generatorTitle}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="periods-export-excel"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/50 text-xs font-medium text-text-primary cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-positive" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              data-testid="periods-export-pdf"
              disabled={exportingPdf}
              onClick={() => void handleExportPdf()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/50 text-xs font-medium text-text-primary cursor-pointer disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5 text-critical" />
              <span>{exportingPdf ? '…' : 'PDF'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-text-muted">
              {t.financialPeriods.cadenceLabel}
            </span>
            <select
              data-testid="period-cadence-select"
              value={cadence}
              onChange={(e) => {
                setCadence(e.target.value as PeriodCadence);
                setPreviewPeriods(null);
                setGenError(null);
              }}
              className="h-8 px-2.5 rounded-md border border-app-border bg-app-bg text-text-primary font-medium"
            >
              <option value="calendar_monthly">{t.financialPeriods.cadenceCalendarMonthly}</option>
              <option value="monthly_cutoff">{t.financialPeriods.cadenceMonthlyCutoff}</option>
              <option value="weekly">{t.financialPeriods.cadenceWeekly}</option>
              <option value="custom">{t.financialPeriods.cadenceCustom}</option>
            </select>
          </label>

          {cadence === 'monthly_cutoff' && (
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-text-muted">
                {t.financialPeriods.cutoffDayLabel}
              </span>
              <input
                type="number"
                min={1}
                max={28}
                data-testid="period-cutoff-day"
                value={cutoffDay}
                onChange={(e) =>
                  setCutoffDay(Math.max(1, Math.min(28, Number(e.target.value) || 25)))
                }
                className="h-8 w-20 px-2 rounded-md border border-app-border bg-app-bg text-text-primary font-mono"
              />
            </label>
          )}

          {cadence === 'custom' && (
            <>
              <label className="space-y-1">
                <span className="block text-[11px] font-medium text-text-muted">
                  {t.financialPeriods.colName}
                </span>
                <input
                  type="text"
                  data-testid="custom-period-name"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder={isAr ? 'مثال: مستخلص رقم 1' : 'e.g. IPC-01'}
                  className="h-8 w-44 px-2.5 rounded-md border border-app-border bg-app-bg text-text-primary"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11px] font-medium text-text-muted">
                  {t.financialPeriods.colStart}
                </span>
                <input
                  type="date"
                  data-testid="custom-period-start"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="h-8 px-2 rounded-md border border-app-border bg-app-bg text-text-primary font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11px] font-medium text-text-muted">
                  {t.financialPeriods.colEnd}
                </span>
                <input
                  type="date"
                  data-testid="custom-period-end"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="h-8 px-2 rounded-md border border-app-border bg-app-bg text-text-primary font-mono"
                />
              </label>
            </>
          )}

          <button
            type="button"
            data-testid="generate-periods-preview-btn"
            onClick={handleGeneratePreview}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>
              {cadence === 'custom'
                ? t.financialPeriods.validateCustomBtn
                : t.financialPeriods.previewBtn}
            </span>
          </button>

          {previewPeriods && previewPeriods.length > 0 && (
            <button
              type="button"
              data-testid="save-generated-periods-btn"
              onClick={() => void handleSaveGenerated()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-positive hover:opacity-90 text-white font-semibold cursor-pointer"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                {t.financialPeriods.savePeriodsBtn} ({previewPeriods.length})
              </span>
            </button>
          )}
        </div>

        {genError && (
          <div className="text-xs text-critical font-medium">{genError}</div>
        )}

        {previewPeriods && previewPeriods.length > 0 && (
          <div
            data-testid="periods-preview-list"
            className="rounded-lg border border-brand/30 bg-brand/5 p-2.5 flex flex-wrap gap-1.5 text-[11px]"
          >
            {previewPeriods.map((p) => (
              <span
                key={p.id}
                className="px-2 py-0.5 rounded bg-app-surface border border-app-border font-mono text-text-secondary whitespace-nowrap"
              >
                {p.name} ({p.startDate} → {p.endDate})
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Periods Table */}
      <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
        <div className="px-4 py-3 border-b border-app-border flex items-center justify-between">
          <span className="font-bold text-sm text-text-primary">
            {t.financialPeriods.tableTitle}
          </span>
          <span className="text-[11px] font-mono text-text-muted">
            {sortedPeriods.filter((p) => p.status === 'closed').length} / {sortedPeriods.length}{' '}
            {isAr ? 'مغلقة' : 'closed'} · {base}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-xs border-collapse" data-testid="financial-periods-table">
            <thead className="bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
              <tr>
                <th className="py-2 px-3 text-start">{t.financialPeriods.colName}</th>
                <th className="py-2 px-2.5 text-center">{t.financialPeriods.colStart}</th>
                <th className="py-2 px-2.5 text-center">{t.financialPeriods.colEnd}</th>
                <th className="py-2 px-2.5 text-center">{t.financialPeriods.colStatus}</th>
                <th className="py-2 px-2.5 text-end">{t.financialPeriods.colPeriodAc}</th>
                <th className="py-2 px-2.5 text-end">{t.financialPeriods.colPeriodEv}</th>
                <th className="py-2 px-2.5 text-end">{t.financialPeriods.colCumAc}</th>
                <th className="py-2 px-2.5 text-end">{t.financialPeriods.colCumEv}</th>
                <th className="py-2 px-2.5 text-start">{t.financialPeriods.colNotes}</th>
                <th className="py-2 px-3 text-center">{t.financialPeriods.colActions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {sortedPeriods.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-text-muted">
                    {t.financialPeriods.emptyState}
                  </td>
                </tr>
              ) : (
                sortedPeriods.map((p) => {
                  const snap = snapMap.get(p.id);
                  const isClosed = p.status === 'closed';
                  return (
                    <tr
                      key={p.id}
                      data-testid={`period-row-${p.id}`}
                      className="hover:bg-app-surface-alt/50"
                    >
                      <td className="py-2 px-3 font-semibold text-text-primary whitespace-nowrap">
                        {p.name}
                      </td>
                      <td dir="ltr" className="py-2 px-2.5 text-center font-mono whitespace-nowrap">
                        {p.startDate}
                      </td>
                      <td dir="ltr" className="py-2 px-2.5 text-center font-mono whitespace-nowrap">
                        {p.endDate}
                      </td>
                      <td className="py-2 px-2.5 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            isClosed
                              ? 'bg-positive/15 text-positive'
                              : 'bg-brand/15 text-brand'
                          }`}
                        >
                          {isClosed ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                          {isClosed
                            ? t.financialPeriods.statusClosed
                            : t.financialPeriods.statusOpen}
                        </span>
                      </td>
                      <td dir="ltr" className="py-2 px-2.5 text-end font-mono tabular-nums text-critical">
                        {snap ? fmtNum(snap.acPeriod) : '—'}
                      </td>
                      <td dir="ltr" className="py-2 px-2.5 text-end font-mono tabular-nums text-positive">
                        {snap ? fmtNum(snap.evPeriod) : '—'}
                      </td>
                      <td dir="ltr" className="py-2 px-2.5 text-end font-mono tabular-nums">
                        {snap ? fmtNum(snap.acCum) : '—'}
                      </td>
                      <td dir="ltr" className="py-2 px-2.5 text-end font-mono tabular-nums">
                        {snap ? fmtNum(snap.evCum) : '—'}
                      </td>
                      <td className="py-2 px-2.5 text-text-secondary max-w-[160px] truncate" title={p.notes}>
                        {p.notes ?? '—'}
                      </td>
                      <td className="py-2 px-3">
                        <div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
                          {!isClosed ? (
                            <>
                              <button
                                type="button"
                                data-testid={`store-period-btn-${p.id}`}
                                onClick={() => {
                                  setStoreModalPeriod(p);
                                  setStoreNotes(p.notes ?? '');
                                  setAllowOutOfOrder(false);
                                }}
                                className="inline-flex items-center gap-1 h-7 px-2 rounded bg-brand hover:bg-brand-hover text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <Lock className="h-3 w-3" />
                                <span>{t.financialPeriods.storeBtn}</span>
                              </button>
                              <button
                                type="button"
                                title={isAr ? 'حذف' : 'Delete'}
                                onClick={() => void deleteFinancialPeriod(p.id)}
                                className="p-1 rounded hover:bg-critical/15 text-text-muted hover:text-critical cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                data-testid={`view-snapshot-btn-${p.id}`}
                                onClick={() => {
                                  setViewSnapPeriod(p);
                                  setSnapTab('activities');
                                }}
                                className="inline-flex items-center gap-1 h-7 px-2 rounded border border-app-border bg-app-surface-alt hover:bg-app-border/60 text-text-primary text-[11px] font-medium cursor-pointer"
                              >
                                <Eye className="h-3 w-3" />
                                <span>{t.financialPeriods.viewSnapshotBtn}</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`reopen-period-btn-${p.id}`}
                                onClick={() => setReopenTarget(p)}
                                className="inline-flex items-center gap-1 h-7 px-2 rounded border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 text-[11px] font-semibold cursor-pointer"
                              >
                                <Unlock className="h-3 w-3" />
                                <span>{t.financialPeriods.reopenBtn}</span>
                              </button>
                            </>
                          )}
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

      {/* Store Period Performance Modal */}
      {storeModalPeriod && storePreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          onClick={() => setStoreModalPeriod(null)}
          data-testid="store-period-modal"
        >
          <div
            className="w-full max-w-lg rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between">
              <div className="font-bold text-sm text-text-primary flex items-center gap-2">
                <Lock className="h-4 w-4 text-brand" />
                <span>{t.financialPeriods.storeModalTitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setStoreModalPeriod(null)}
                className="p-1 rounded hover:bg-app-border text-text-muted cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm text-text-primary">{storeModalPeriod.name}</span>
                <span dir="ltr" className="font-mono text-text-muted">
                  {storeModalPeriod.startDate} → {storeModalPeriod.endDate}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-lg border border-app-border bg-app-surface-alt p-2.5">
                  <div className="text-[10px] text-text-muted">{t.financialPeriods.colPeriodPv}</div>
                  <div dir="ltr" className="font-mono font-bold text-sm text-baseline">
                    {fmtNum(storePreview.pvPeriod)} {base}
                  </div>
                </div>
                <div className="rounded-lg border border-app-border bg-app-surface-alt p-2.5">
                  <div className="text-[10px] text-text-muted">{t.financialPeriods.colPeriodEv}</div>
                  <div dir="ltr" className="font-mono font-bold text-sm text-positive">
                    {fmtNum(storePreview.evPeriod)} {base}
                  </div>
                </div>
                <div className="rounded-lg border border-app-border bg-app-surface-alt p-2.5">
                  <div className="text-[10px] text-text-muted">{t.financialPeriods.colPeriodAc}</div>
                  <div dir="ltr" className="font-mono font-bold text-sm text-critical">
                    {fmtNum(storePreview.acPeriod)} {base}
                  </div>
                </div>
              </div>

              {earlierOpenPeriod && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-amber-700 dark:text-amber-300">
                  <input
                    type="checkbox"
                    checked={allowOutOfOrder}
                    onChange={(e) => setAllowOutOfOrder(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    {isAr
                      ? `الفترة السابقة "${earlierOpenPeriod.name}" ما زالت مفتوحة. أوافق على الإغلاق غير المتسلسل.`
                      : `Earlier period "${earlierOpenPeriod.name}" is still open. Confirm out-of-order close.`}
                  </span>
                </label>
              )}

              <label className="block space-y-1">
                <span className="font-medium text-text-secondary">{t.financialPeriods.notesLabel}</span>
                <input
                  type="text"
                  data-testid="store-period-notes-input"
                  value={storeNotes}
                  onChange={(e) => setStoreNotes(e.target.value)}
                  placeholder="IPC #01"
                  className="w-full h-9 px-3 rounded-md border border-app-border bg-app-bg text-text-primary"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setStoreModalPeriod(null)}
                  className="h-8 px-3.5 rounded-md border border-app-border-strong bg-app-surface-alt text-text-primary font-semibold cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  data-testid="confirm-store-period-btn"
                  disabled={Boolean(earlierOpenPeriod) && !allowOutOfOrder}
                  onClick={() => void handleConfirmStore()}
                  className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {t.financialPeriods.storeConfirmBtn}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Snapshot Drill-Down Modal */}
      {viewSnapPeriod && viewedSnapshot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          onClick={() => setViewSnapPeriod(null)}
          data-testid="snapshot-drilldown-modal"
        >
          <div
            className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between">
              <div>
                <div className="font-bold text-sm text-text-primary">
                  {t.financialPeriods.snapshotTitle}: {viewSnapPeriod.name}
                </div>
                <div className="text-[11px] font-mono text-text-muted">
                  Data Date: {viewedSnapshot.dataDateAtClose} · {viewedSnapshot.baseCurrency}
                  {viewSnapPeriod.notes ? ` · ${viewSnapPeriod.notes}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewSnapPeriod(null)}
                className="p-1 rounded hover:bg-app-border text-text-muted cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-5 pt-3 flex items-center gap-2 border-b border-app-border text-xs">
              <button
                type="button"
                onClick={() => setSnapTab('activities')}
                className={`px-3 py-1.5 font-semibold border-b-2 cursor-pointer ${
                  snapTab === 'activities'
                    ? 'border-brand text-brand'
                    : 'border-transparent text-text-muted'
                }`}
              >
                {t.financialPeriods.activityDeltasTab}
              </button>
              <button
                type="button"
                onClick={() => setSnapTab('resources')}
                className={`px-3 py-1.5 font-semibold border-b-2 cursor-pointer ${
                  snapTab === 'resources'
                    ? 'border-brand text-brand'
                    : 'border-transparent text-text-muted'
                }`}
              >
                {t.financialPeriods.resourceDeltasTab}
              </button>
            </div>

            <div className="overflow-auto flex-1 p-4">
              {snapTab === 'activities' ? (
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-app-surface-alt border-b border-app-border text-text-muted">
                    <tr>
                      <th className="py-2 px-2.5 text-start">ID</th>
                      <th className="py-2 px-2.5 text-start">{isAr ? 'النشاط' : 'Activity'}</th>
                      <th className="py-2 px-2.5 text-end">{t.financialPeriods.colPeriodEv}</th>
                      <th className="py-2 px-2.5 text-end">{t.financialPeriods.colPeriodAc}</th>
                      <th className="py-2 px-2.5 text-end">{t.financialPeriods.colCumEv}</th>
                      <th className="py-2 px-2.5 text-end">{t.financialPeriods.colCumAc}</th>
                      <th className="py-2 px-2.5 text-end">%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border">
                    {viewedSnapshot.activitySnapshots
                      .filter((a) => a.evCum > 0 || a.acCum > 0 || a.evThisPeriod !== 0 || a.acThisPeriod !== 0)
                      .map((a) => (
                        <tr key={a.activityId}>
                          <td className="py-1.5 px-2.5 font-mono font-semibold">{a.activityCode}</td>
                          <td className="py-1.5 px-2.5">{isAr ? a.nameAr : a.name}</td>
                          <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono text-positive">
                            {fmtNum(a.evThisPeriod)}
                          </td>
                          <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono text-critical">
                            {fmtNum(a.acThisPeriod)}
                          </td>
                          <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono">{fmtNum(a.evCum)}</td>
                          <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono">{fmtNum(a.acCum)}</td>
                          <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono">
                            {a.physicalPercentAtClose}%
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-app-surface-alt border-b border-app-border text-text-muted">
                    <tr>
                      <th className="py-2 px-2.5 text-start">{isAr ? 'الرمز' : 'Code'}</th>
                      <th className="py-2 px-2.5 text-start">{isAr ? 'المورد' : 'Resource'}</th>
                      <th className="py-2 px-2.5 text-end">{isAr ? 'وحدات الفترة' : 'Units Period'}</th>
                      <th className="py-2 px-2.5 text-end">{t.financialPeriods.colPeriodAc}</th>
                      <th className="py-2 px-2.5 text-end">{t.financialPeriods.colCumAc}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border">
                    {viewedSnapshot.resourceSnapshots
                      .filter((r) => r.actualCostCum > 0 || r.actualUnitsThisPeriod !== 0)
                      .map((r) => (
                        <tr key={r.resourceId}>
                          <td className="py-1.5 px-2.5 font-mono font-semibold">{r.resourceCode}</td>
                          <td className="py-1.5 px-2.5">{isAr ? r.nameAr : r.name}</td>
                          <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono">
                            {fmtNum(r.actualUnitsThisPeriod)}
                          </td>
                          <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono text-critical">
                            {fmtNum(r.actualCostThisPeriod)}
                          </td>
                          <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono">
                            {fmtNum(r.actualCostCum)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Re-open Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(reopenTarget)}
        title={t.financialPeriods.reopenConfirmTitle}
        message={
          reopenTarget
            ? isAr
              ? `هل أنت متأكد من إعادة فتح الفترة "${reopenTarget.name}"؟ سيتم حذف لقطة الأداء المقفلة لهذه الفترة.`
              : `Re-open "${reopenTarget.name}"? This will remove the locked performance snapshot for this period.`
            : ''
        }
        confirmLabel={t.financialPeriods.reopenBtn}
        cancelLabel={t.common.cancel}
        danger
        onConfirm={() => void handleConfirmReopen()}
        onCancel={() => setReopenTarget(null)}
      />
    </div>
  );
}
