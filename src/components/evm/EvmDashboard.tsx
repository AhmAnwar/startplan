import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, CalendarRange, Lock, TrendingUp } from 'lucide-react';
import { computeEvm } from '@/engine/evm';
import { buildSplicedEvmSeries } from '@/engine/financialPeriods';
import { FinancialPeriodsTab } from './FinancialPeriodsTab';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { EACFormula, EVBasis } from '@/types/domain';
import type { CashFlowGranularity, EvmActivityBreakdown, TcpiBasis } from '@/types/evm';
import { getDictionary } from '@/i18n';

function fmtCurrency(val: number | null, currency: string): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val < 0 ? '-' : '';
  return `${sign}${Math.abs(val).toLocaleString('en-US', { maximumFractionDigits: 0 })} ${currency}`;
}

function fmtNum(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return val.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function fmtCompact(val: number): string {
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(0)}k`;
  return String(Math.round(val));
}

function fmtIndex(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return val.toFixed(2);
}

export function EvmDashboard() {
  const { locale, theme, tcpiBasis, setTcpiBasis } = useUIStore();
  const t = getDictionary(locale);
  const {
    project,
    calendars,
    activities,
    resources,
    assignments,
    exchangeRates,
    baselines,
    baselineActivities,
    financialPeriods,
    periodSnapshots,
    schedule,
    updateProjectFields,
    setActiveBaseline,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [subTab, setSubTab] = useState<'evm' | 'periods'>('evm');
  const [granularity, setGranularity] = useState<CashFlowGranularity>('month');
  const [useStoredPeriods, setUseStoredPeriods] = useState<boolean>(false);

  const report = useMemo(() => {
    if (!project || !schedule?.ok) return null;
    return computeEvm({
      project,
      calendars,
      activities,
      schedule,
      baselineActivities,
      resources,
      assignments,
      exchangeRates,
      tcpiBasis,
      granularity,
    });
  }, [project, calendars, activities, schedule, baselineActivities, resources, assignments, exchangeRates, tcpiBasis, granularity]);

  const closedPeriodsCount = useMemo(
    () => financialPeriods.filter((p) => p.status === 'closed').length,
    [financialPeriods],
  );

  const displayedSeries = useMemo(() => {
    if (!report) return [];
    if (!useStoredPeriods || closedPeriodsCount === 0) return report.series;
    return buildSplicedEvmSeries({
      liveSeries: report.series,
      closedPeriods: financialPeriods,
      snapshots: periodSnapshots,
    });
  }, [report, useStoredPeriods, closedPeriodsCount, financialPeriods, periodSnapshots]);

  if (!project || !report) return null;

  const { kpis, activities: actRows } = report;
  const base = project.baseCurrency;
  const gridColor = theme === 'dark' ? '#334155' : '#e2e8f0';
  const textColor = theme === 'dark' ? '#94a3b8' : '#64748b';

  const indexColor = (val: number | null) => {
    if (val === null) return 'text-text-muted';
    if (val >= 1.0) return 'text-positive';
    if (val >= 0.9) return 'text-warning';
    return 'text-critical';
  };

  const tcpiColor = (val: number | null) => {
    if (val === null) return 'text-text-muted';
    if (val <= 1.0) return 'text-positive';
    if (val <= 1.1) return 'text-warning';
    return 'text-critical';
  };

  const varColor = (val: number | null) => {
    if (val === null) return 'text-text-muted';
    if (val >= 0) return 'text-positive';
    return 'text-critical';
  };

  const tcpiNullReason = (row: Pick<EvmActivityBreakdown, 'isCompleted' | 'bac' | 'ev' | 'ac' | 'eac'>) => {
    if (row.isCompleted || row.bac - row.ev <= 1e-6) return t.evm.tcpiCompletedHint;
    if (tcpiBasis === 'bac' && row.bac - row.ac <= 1e-6) return t.evm.tcpiBudgetExhaustedHint;
    if (tcpiBasis === 'eac' && (row.eac === null || row.eac - row.ac <= 1e-6)) return t.evm.tcpiNoRemainingFundsHint;
    return undefined;
  };

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5" data-testid="evm-dashboard">
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-brand shrink-0" />
            <span>{isAr ? 'لوحة القيمة المكتسبة والتدفق النقدي (EVM)' : 'Executive Cost & EVM Dashboard'}</span>
          </h1>
          <p className="text-xs text-text-muted mt-0.5">
            {kpis.baselineActive
              ? isAr
                ? 'الحسابات مبنية على خط الأساس النشط بالعملة الأساسية.'
                : `Computed against Active Baseline in ${base}.`
              : isAr
                ? 'لا يوجد خط أساس نشط — تم استخدام الجدول الحالي كمرجع.'
                : 'No active baseline selected — using current schedule as reference.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Sub-Tabs */}
          <div className="inline-flex rounded-md border border-app-border bg-app-surface overflow-hidden h-8">
            <button
              type="button"
              data-testid="evm-subtab-dashboard"
              onClick={() => setSubTab('evm')}
              className={`h-full px-3 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                subTab === 'evm'
                  ? 'bg-brand text-white'
                  : 'text-text-secondary hover:bg-app-surface-alt'
              }`}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              <span>{t.financialPeriods.tabEvm}</span>
            </button>
            <button
              type="button"
              data-testid="evm-subtab-periods"
              onClick={() => setSubTab('periods')}
              className={`h-full px-3 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                subTab === 'periods'
                  ? 'bg-brand text-white'
                  : 'text-text-secondary hover:bg-app-surface-alt'
              }`}
            >
              <CalendarRange className="h-3.5 w-3.5" />
              <span>{t.financialPeriods.tabPeriods}</span>
              {closedPeriodsCount > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                    subTab === 'periods' ? 'bg-white/25 text-white' : 'bg-positive/20 text-positive'
                  }`}
                >
                  {closedPeriodsCount}
                </span>
              )}
            </button>
          </div>

          {subTab === 'evm' && (
            <>
              <button
                type="button"
                data-testid="toggle-stored-periods"
                disabled={closedPeriodsCount === 0}
                onClick={() => setUseStoredPeriods((v) => !v)}
                title={
                  closedPeriodsCount === 0
                    ? t.financialPeriods.noClosedYetHint
                    : t.financialPeriods.useStoredHint
                }
                className={`h-8 px-2.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  useStoredPeriods && closedPeriodsCount > 0
                    ? 'border-positive bg-positive/15 text-positive'
                    : 'border-app-border bg-app-surface text-text-secondary hover:bg-app-surface-alt'
                }`}
              >
                <Lock className="h-3 w-3" />
                <span>{t.financialPeriods.useStoredPeriods}</span>
              </button>

              <label className="flex items-center gap-1.5 bg-app-surface border border-app-border rounded-md px-2 h-8">
            <span className="text-text-muted">{isAr ? 'تاريخ البيانات:' : 'Data Date:'}</span>
            <input
              type="date"
              data-testid="evm-data-date"
              value={project.dataDate}
              onChange={(e) => e.target.value && void updateProjectFields({ dataDate: e.target.value })}
              className="bg-transparent font-mono font-semibold text-text-primary focus:outline-none"
            />
          </label>

          <select
            value={project.activeBaselineId ?? ''}
            onChange={(e) => void setActiveBaseline(e.target.value || null)}
            className="h-8 px-2 rounded-md bg-app-surface border border-app-border text-text-primary font-medium"
          >
            <option value="">{isAr ? 'بدون خط أساس' : 'No Baseline'}</option>
            {baselines.map((b) => (
              <option key={b.id} value={b.id}>{isAr ? b.nameAr : b.name}</option>
            ))}
          </select>

          <select
            value={project.eacFormula}
            data-testid="evm-eac-formula"
            onChange={(e) => void updateProjectFields({ eacFormula: e.target.value as EACFormula })}
            className="h-8 px-2 rounded-md bg-app-surface border border-app-border text-text-primary font-mono"
          >
            <option value="cpi">EAC = BAC / CPI</option>
            <option value="atypical">EAC = AC + (BAC - EV)</option>
            <option value="combined">EAC = AC + (BAC-EV)/(CPI×SPI)</option>
          </select>

          <div
            className="inline-flex items-center rounded-md border border-app-border bg-app-surface overflow-hidden h-8"
            data-testid="evm-tcpi-basis-toggle"
          >
            <span className="px-2 text-[11px] font-medium text-text-muted border-e border-app-border h-full inline-flex items-center">
              {t.evm.tcpiBasisLabel}:
            </span>
            {(['bac', 'eac'] as TcpiBasis[]).map((basis) => (
              <button
                key={basis}
                type="button"
                data-testid={`tcpi-basis-${basis}`}
                onClick={() => setTcpiBasis(basis)}
                className={`h-full px-2.5 text-[11px] font-mono font-bold uppercase cursor-pointer transition-colors ${
                  tcpiBasis === basis
                    ? 'bg-brand text-white'
                    : 'bg-app-surface text-text-secondary hover:bg-app-surface-alt'
                }`}
              >
                {basis.toUpperCase()}
              </button>
            ))}
          </div>

          <select
            value={project.evBasis}
            onChange={(e) => void updateProjectFields({ evBasis: e.target.value as EVBasis })}
            className="h-8 px-2 rounded-md bg-app-surface border border-app-border text-text-primary"
          >
            <option value="physical">{isAr ? 'الإنجاز الفعلي %' : 'Physical %'}</option>
            <option value="duration">{isAr ? 'إنجاز المدة %' : 'Duration %'}</option>
          </select>

          <div className="flex rounded-md border border-app-border overflow-hidden">
            {(['week', 'month', 'quarter'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGranularity(g)}
                className={`h-8 px-2.5 text-[11px] font-medium cursor-pointer ${
                  granularity === g ? 'bg-brand text-white' : 'bg-app-surface text-text-secondary hover:bg-app-surface-alt'
                }`}
              >
                {isAr
                  ? g === 'week' ? 'أسبوعي' : g === 'month' ? 'شهري' : 'ربعي'
                  : g[0]!.toUpperCase() + g.slice(1)}
              </button>
            ))}
          </div>
            </>
          )}
        </div>
      </div>

      {subTab === 'periods' ? (
        <FinancialPeriodsTab evmReport={report} />
      ) : (
        <>
      {/* Primary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6 gap-3">
        <KpiCard label="BAC" sub={isAr ? 'الموازنة الكلية' : 'Budget at Completion'} value={fmtCurrency(kpis.bac, base)} testId="kpi-bac" />
        <KpiCard label="PV (BCWS)" sub={isAr ? 'القيمة المخططة' : 'Planned Value'} value={fmtCurrency(kpis.pv, base)} valueClass="text-baseline" testId="kpi-pv" />
        <KpiCard label="EV (BCWP)" sub={isAr ? 'القيمة المكتسبة' : 'Earned Value'} value={fmtCurrency(kpis.ev, base)} valueClass="text-positive" testId="kpi-ev" />
        <KpiCard label="AC (ACWP)" sub={isAr ? 'التكلفة الفعلية' : 'Actual Cost'} value={fmtCurrency(kpis.ac, base)} valueClass="text-critical" testId="kpi-ac" />
        <KpiCard label="SPI" sub={isAr ? 'مؤشر أداء الجدول' : 'Schedule Perf. Index'} value={fmtIndex(kpis.spi)} valueClass={indexColor(kpis.spi)} testId="kpi-spi" />
        <KpiCard label="CPI" sub={isAr ? 'مؤشر أداء التكلفة' : 'Cost Perf. Index'} value={fmtIndex(kpis.cpi)} valueClass={indexColor(kpis.cpi)} testId="kpi-cpi" />

        <KpiCard label="SV" sub={isAr ? 'انحراف الجدول' : 'Schedule Variance'} value={fmtCurrency(kpis.sv, base)} valueClass={varColor(kpis.sv)} />
        <KpiCard label="CV" sub={isAr ? 'انحراف التكلفة' : 'Cost Variance'} value={fmtCurrency(kpis.cv, base)} valueClass={varColor(kpis.cv)} />
        <KpiCard label="EAC" sub={isAr ? 'التكلفة المتوقعة عند الإنجاز' : 'Estimate at Completion'} value={fmtCurrency(kpis.eac, base)} testId="kpi-eac" />
        <KpiCard label="ETC" sub={isAr ? 'التكلفة المتبقية' : 'Estimate to Complete'} value={fmtCurrency(kpis.etc, base)} testId="kpi-etc" />
        <KpiCard label="VAC" sub={isAr ? 'الانحراف عند الإنجاز' : 'Variance at Completion'} value={fmtCurrency(kpis.vac, base)} valueClass={varColor(kpis.vac)} testId="kpi-vac" />
        <KpiCard
          label={`TCPI (${tcpiBasis.toUpperCase()})`}
          sub={tcpiBasis === 'bac' ? t.evm.tcpiSubBac : t.evm.tcpiSubEac}
          value={fmtIndex(kpis.tcpi)}
          valueClass={tcpiColor(kpis.tcpi)}
          testId="kpi-tcpi"
        />
      </div>

      {/* Charts Row: S-Curve + Cash Flow Histogram */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* S-Curve */}
        <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-2" data-testid="scurve-chart">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-text-primary flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-brand" />
              <span>{isAr ? 'منحنى S التراكمي (PV / EV / AC)' : 'Cumulative S-Curve (PV / EV / AC)'}</span>
            </h2>
            <span className="text-[11px] font-mono text-text-muted">{base}</span>
          </div>
          <div className="h-72 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={displayedSeries} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis dataKey="label" tick={{ fill: textColor, fontSize: 11 }} />
                <YAxis tickFormatter={fmtCompact} tick={{ fill: textColor, fontSize: 11 }} width={58} />
                <Tooltip
                  formatter={(v) => fmtCurrency(typeof v === 'number' ? v : Number(v ?? 0), base)}
                  contentStyle={{
                    backgroundColor: theme === 'dark' ? '#111827' : '#ffffff',
                    borderColor: gridColor,
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="cumulativePv" name="PV (Planned)" stroke="#6366f1" strokeWidth={2.5} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="cumulativeEv" name="EV (Earned)" stroke="#059669" strokeWidth={2.5} dot={{ r: 3 }} connectNulls={false} />
                <Line type="monotone" dataKey="cumulativeAc" name="AC (Actual)" stroke="#dc2626" strokeWidth={2.5} dot={{ r: 3 }} connectNulls={false} />
                <Line type="monotone" dataKey="projectedEac" name="EAC Forecast" stroke="#f59e0b" strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Cash Flow Histogram */}
        <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-2" data-testid="cashflow-chart">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-text-primary flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-positive" />
              <span>{isAr ? 'مخطط التدفق النقدي (المخطط مقابل الفعلي)' : 'Cash Flow Histogram (Planned vs Actual)'}</span>
            </h2>
            <span className="text-[11px] font-mono text-text-muted">{base}</span>
          </div>
          <div className="h-72 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={displayedSeries} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis dataKey="label" tick={{ fill: textColor, fontSize: 11 }} />
                <YAxis tickFormatter={fmtCompact} tick={{ fill: textColor, fontSize: 11 }} width={58} />
                <Tooltip
                  formatter={(v) => fmtCurrency(typeof v === 'number' ? v : Number(v ?? 0), base)}
                  contentStyle={{
                    backgroundColor: theme === 'dark' ? '#111827' : '#ffffff',
                    borderColor: gridColor,
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="periodicPv" name="Planned Cost" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="periodicAc" name="Actual Cost" fill="#ef4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Activity EVM Breakdown Table */}
      <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
        <div className="px-4 py-3 border-b border-app-border flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-sm text-text-primary">{t.evm.activityTableTitle}</span>
          <span className="text-[11px] font-mono text-text-muted">
            {base} · {project.eacFormula.toUpperCase()} · TCPI ({tcpiBasis.toUpperCase()})
          </span>
        </div>
        <div className="overflow-x-auto max-h-[400px]" data-testid="evm-breakdown-scroll">
          <table className="w-full min-w-[1160px] text-xs border-collapse" data-testid="evm-breakdown-table">
            <thead className="bg-app-surface-alt sticky top-0 z-20 border-b border-app-border text-text-muted font-semibold">
              <tr>
                <th className="sticky start-0 z-30 w-[76px] min-w-[76px] bg-app-surface-alt py-2 px-3 text-start">{isAr ? 'الرمز' : 'ID'}</th>
                <th className="sticky start-[76px] z-30 min-w-[180px] max-w-[230px] bg-app-surface-alt py-2 px-3 text-start border-e border-app-border">{isAr ? 'النشاط' : 'Activity'}</th>
                <th className="py-2 px-2.5 text-end">BAC</th>
                <th className="py-2 px-2.5 text-end">PV</th>
                <th className="py-2 px-2.5 text-end">EV</th>
                <th className="py-2 px-2.5 text-end">AC</th>
                <th className="py-2 px-2.5 text-end">SV</th>
                <th className="py-2 px-2.5 text-end">CV</th>
                <th className="py-2 px-2.5 text-end">SPI</th>
                <th className="py-2 px-2.5 text-end">CPI</th>
                <th className="py-2 px-2.5 text-end" title={t.evm.eacTooltip}>EAC</th>
                <th className="py-2 px-2.5 text-end" title={t.evm.etcTooltip}>ETC</th>
                <th className="py-2 px-2.5 text-end" title={t.evm.vacTooltip}>VAC</th>
                <th className="py-2 px-2.5 text-end" title={tcpiBasis === 'bac' ? t.evm.tcpiSubBac : t.evm.tcpiSubEac}>
                  {`TCPI (${tcpiBasis.toUpperCase()})`}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {actRows.filter((r) => r.bac > 0 || r.ac > 0).map((r) => {
                const nullTip = r.tcpi === null ? tcpiNullReason(r) : undefined;
                return (
                  <tr key={r.activityId} data-testid={`evm-row-${r.activityCode}`} className="group hover:bg-app-surface-alt/60">
                    <td className="sticky start-0 z-10 w-[76px] min-w-[76px] bg-app-surface group-hover:bg-app-surface-alt py-1.5 px-3 font-mono font-semibold">{r.activityCode}</td>
                    <td className="sticky start-[76px] z-10 min-w-[180px] max-w-[230px] bg-app-surface group-hover:bg-app-surface-alt py-1.5 px-3 border-e border-app-border truncate" title={isAr ? r.nameAr : r.name}>
                      {isAr ? r.nameAr : r.name}
                    </td>
                    <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono tabular-nums">{fmtNum(r.bac)}</td>
                    <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono tabular-nums text-baseline">{fmtNum(r.pv)}</td>
                    <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono tabular-nums text-positive">{fmtNum(r.ev)}</td>
                    <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono tabular-nums text-critical">{fmtNum(r.ac)}</td>
                    <td dir="ltr" className={`py-1.5 px-2.5 text-end font-mono tabular-nums ${varColor(r.sv)}`}>{fmtNum(r.sv)}</td>
                    <td dir="ltr" className={`py-1.5 px-2.5 text-end font-mono tabular-nums ${varColor(r.cv)}`}>{fmtNum(r.cv)}</td>
                    <td dir="ltr" className={`py-1.5 px-2.5 text-end font-mono font-semibold tabular-nums ${indexColor(r.spi)}`}>{fmtIndex(r.spi)}</td>
                    <td dir="ltr" className={`py-1.5 px-2.5 text-end font-mono font-semibold tabular-nums ${indexColor(r.cpi)}`}>{fmtIndex(r.cpi)}</td>
                    <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono tabular-nums font-medium" data-testid={`evm-eac-${r.activityCode}`} title={r.isCompleted ? t.evm.completedEacHint : undefined}>
                      {fmtNum(r.eac)}
                    </td>
                    <td dir="ltr" className="py-1.5 px-2.5 text-end font-mono tabular-nums text-text-secondary" data-testid={`evm-etc-${r.activityCode}`}>
                      {fmtNum(r.etc)}
                    </td>
                    <td dir="ltr" className={`py-1.5 px-2.5 text-end font-mono tabular-nums font-semibold ${varColor(r.vac)}`} data-testid={`evm-vac-${r.activityCode}`}>
                      {fmtNum(r.vac)}
                    </td>
                    <td dir="ltr" className={`py-1.5 px-2.5 text-end font-mono tabular-nums font-semibold ${tcpiColor(r.tcpi)}`} data-testid={`evm-tcpi-${r.activityCode}`} title={nullTip}>
                      {fmtIndex(r.tcpi)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="sticky bottom-0 z-20 bg-app-surface-alt border-t-2 border-app-border-strong font-bold text-text-primary" data-testid="evm-project-total-row">
              <tr>
                <td className="sticky start-0 z-30 w-[76px] min-w-[76px] bg-app-surface-alt py-2 px-3 font-mono text-[11px] uppercase">
                  Σ
                </td>
                <td className="sticky start-[76px] z-30 min-w-[180px] max-w-[230px] bg-app-surface-alt py-2 px-3 border-e border-app-border">
                  {t.evm.projectTotal}
                </td>
                <td dir="ltr" className="py-2 px-2.5 text-end font-mono tabular-nums" data-testid="total-bac">{fmtNum(kpis.bac)}</td>
                <td dir="ltr" className="py-2 px-2.5 text-end font-mono tabular-nums text-baseline" data-testid="total-pv">{fmtNum(kpis.pv)}</td>
                <td dir="ltr" className="py-2 px-2.5 text-end font-mono tabular-nums text-positive" data-testid="total-ev">{fmtNum(kpis.ev)}</td>
                <td dir="ltr" className="py-2 px-2.5 text-end font-mono tabular-nums text-critical" data-testid="total-ac">{fmtNum(kpis.ac)}</td>
                <td dir="ltr" className={`py-2 px-2.5 text-end font-mono tabular-nums ${varColor(kpis.sv)}`} data-testid="total-sv">{fmtNum(kpis.sv)}</td>
                <td dir="ltr" className={`py-2 px-2.5 text-end font-mono tabular-nums ${varColor(kpis.cv)}`} data-testid="total-cv">{fmtNum(kpis.cv)}</td>
                <td dir="ltr" className={`py-2 px-2.5 text-end font-mono tabular-nums ${indexColor(kpis.spi)}`} data-testid="total-spi">{fmtIndex(kpis.spi)}</td>
                <td dir="ltr" className={`py-2 px-2.5 text-end font-mono tabular-nums ${indexColor(kpis.cpi)}`} data-testid="total-cpi">{fmtIndex(kpis.cpi)}</td>
                <td dir="ltr" className="py-2 px-2.5 text-end font-mono tabular-nums" data-testid="total-eac">{fmtNum(kpis.eac)}</td>
                <td dir="ltr" className="py-2 px-2.5 text-end font-mono tabular-nums" data-testid="total-etc">{fmtNum(kpis.etc)}</td>
                <td dir="ltr" className={`py-2 px-2.5 text-end font-mono tabular-nums ${varColor(kpis.vac)}`} data-testid="total-vac">{fmtNum(kpis.vac)}</td>
                <td dir="ltr" className={`py-2 px-2.5 text-end font-mono tabular-nums ${tcpiColor(kpis.tcpi)}`} data-testid="total-tcpi">{fmtIndex(kpis.tcpi)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
        </>
      )}
    </div>
  );
}

function KpiCard({
  label,
  sub,
  value,
  valueClass = 'text-text-primary',
  testId,
}: {
  label: string;
  sub: string;
  value: string;
  valueClass?: string;
  testId?: string;
}) {
  return (
    <div className="rounded-xl border border-app-border bg-app-surface p-3.5 space-y-1">
      <div className="text-[11px] font-bold font-mono text-text-muted">{label}</div>
      <div data-testid={testId} dir="ltr" className={`text-sm sm:text-[15px] font-bold font-mono tabular-nums break-words text-start ${valueClass}`}>
        {value}
      </div>
      <div className="text-[10px] text-text-muted truncate">{sub}</div>
    </div>
  );
}
