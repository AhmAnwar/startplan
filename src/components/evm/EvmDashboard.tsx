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
import { BarChart3, TrendingUp } from 'lucide-react';
import { computeEvm } from '@/engine/evm';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { EACFormula, EVBasis } from '@/types/domain';
import type { CashFlowGranularity } from '@/types/evm';

function fmtCurrency(val: number | null, currency: string): string {
  if (val === null || !Number.isFinite(val)) return 'N/A';
  const sign = val < 0 ? '-' : '';
  return `${sign}${Math.abs(val).toLocaleString('en-US', { maximumFractionDigits: 0 })} ${currency}`;
}

function fmtCompact(val: number): string {
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(0)}k`;
  return String(Math.round(val));
}

function fmtIndex(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return 'N/A';
  return val.toFixed(2);
}

export function EvmDashboard() {
  const { locale, theme } = useUIStore();
  const {
    project,
    calendars,
    activities,
    baselines,
    baselineActivities,
    schedule,
    updateProjectFields,
    setActiveBaseline,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [granularity, setGranularity] = useState<CashFlowGranularity>('month');

  const report = useMemo(() => {
    if (!project || !schedule?.ok) return null;
    return computeEvm({
      project,
      calendars,
      activities,
      schedule,
      baselineActivities,
      granularity,
    });
  }, [project, calendars, activities, schedule, baselineActivities, granularity]);

  if (!project || !report) return null;

  const { kpis, series, activities: actRows } = report;
  const base = project.baseCurrency;
  const gridColor = theme === 'dark' ? '#334155' : '#e2e8f0';
  const textColor = theme === 'dark' ? '#94a3b8' : '#64748b';

  const indexColor = (val: number | null) => {
    if (val === null) return 'text-text-muted';
    if (val >= 1.0) return 'text-positive';
    if (val >= 0.9) return 'text-warning';
    return 'text-critical';
  };

  const varColor = (val: number | null) => {
    if (val === null) return 'text-text-muted';
    if (val >= 0) return 'text-positive';
    return 'text-critical';
  };

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5" data-testid="evm-dashboard">
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-brand" />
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
        </div>
      </div>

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
        <KpiCard label="ETC" sub={isAr ? 'التكلفة المتبقية' : 'Estimate to Complete'} value={fmtCurrency(kpis.etc, base)} />
        <KpiCard label="VAC" sub={isAr ? 'الانحراف عند الإنجاز' : 'Variance at Completion'} value={fmtCurrency(kpis.vac, base)} valueClass={varColor(kpis.vac)} />
        <KpiCard label="TCPI (BAC)" sub={isAr ? 'مؤشر الأداء المطلوب' : 'To-Complete Perf. Index'} value={fmtIndex(kpis.tcpiBac)} valueClass={kpis.tcpiBac !== null && kpis.tcpiBac > 1.1 ? 'text-critical' : 'text-text-primary'} />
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
              <LineChart data={series} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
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
              <BarChart data={series} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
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
        <div className="px-4 py-3 border-b border-app-border font-bold text-sm text-text-primary">
          {isAr ? 'تفصيل القيمة المكتسبة على مستوى الأنشطة' : 'Activity-Level EVM Breakdown'}
        </div>
        <div className="overflow-x-auto max-h-[340px]">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted font-semibold">
              <tr>
                <th className="py-2 px-3 text-start">{isAr ? 'الرمز' : 'ID'}</th>
                <th className="py-2 px-3 text-start">{isAr ? 'النشاط' : 'Activity'}</th>
                <th className="py-2 px-3 text-end">BAC</th>
                <th className="py-2 px-3 text-end">PV</th>
                <th className="py-2 px-3 text-end">EV</th>
                <th className="py-2 px-3 text-end">AC</th>
                <th className="py-2 px-3 text-end">SV</th>
                <th className="py-2 px-3 text-end">CV</th>
                <th className="py-2 px-3 text-end">SPI</th>
                <th className="py-2 px-3 text-end">CPI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {actRows.filter((r) => r.bac > 0 || r.ac > 0).map((r) => (
                <tr key={r.activityId} className="hover:bg-app-surface-alt/60">
                  <td className="py-1.5 px-3 font-mono font-semibold">{r.activityCode}</td>
                  <td className="py-1.5 px-3">{isAr ? r.nameAr : r.name}</td>
                  <td className="py-1.5 px-3 text-end font-mono tabular-nums">{r.bac.toLocaleString('en-US', { maximumFractionDigits: 0 })}</td>
                  <td className="py-1.5 px-3 text-end font-mono tabular-nums text-baseline">{r.pv.toLocaleString('en-US', { maximumFractionDigits: 0 })}</td>
                  <td className="py-1.5 px-3 text-end font-mono tabular-nums text-positive">{r.ev.toLocaleString('en-US', { maximumFractionDigits: 0 })}</td>
                  <td className="py-1.5 px-3 text-end font-mono tabular-nums text-critical">{r.ac.toLocaleString('en-US', { maximumFractionDigits: 0 })}</td>
                  <td className={`py-1.5 px-3 text-end font-mono tabular-nums ${varColor(r.sv)}`}>{r.sv.toLocaleString('en-US', { maximumFractionDigits: 0 })}</td>
                  <td className={`py-1.5 px-3 text-end font-mono tabular-nums ${varColor(r.cv)}`}>{r.cv.toLocaleString('en-US', { maximumFractionDigits: 0 })}</td>
                  <td className={`py-1.5 px-3 text-end font-mono font-semibold ${indexColor(r.spi)}`}>{fmtIndex(r.spi)}</td>
                  <td className={`py-1.5 px-3 text-end font-mono font-semibold ${indexColor(r.cpi)}`}>{fmtIndex(r.cpi)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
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
      <div data-testid={testId} className={`text-sm sm:text-[15px] font-bold font-mono tabular-nums break-words ${valueClass}`}>
        {value}
      </div>
      <div className="text-[10px] text-text-muted truncate">{sub}</div>
    </div>
  );
}
