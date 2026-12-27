import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, FileSpreadsheet, FileText } from 'lucide-react';
import {
  buildResourceDiagram,
  type ResourceDiagramGranularity,
  type ResourceDiagramMetric,
  type ResourceDiagramScope,
} from '@/engine/resourceDiagram';
import {
  exportResourceDiagramExcel,
  exportResourceDiagramPdf,
} from '@/engine/exporters/resourceDiagramExporter';
import { downloadBinaryFile } from '@/utils/download';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

function fmtCompact(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 1_000) return `${(v / 1_000).toFixed(0)}k`;
  return String(Math.round(v));
}

export function ResourceDiagramTab() {
  const { locale, theme, showToast } = useUIStore();
  const isAr = locale === 'ar';
  const { project, resources, schedule, getProjectBundle } = useProjectStore();

  const [scope, setScope] = useState<ResourceDiagramScope>('all_labor');
  const [selectedResourceId, setSelectedResourceId] = useState<string>(resources[0]?.id ?? '');
  const [metric, setMetric] = useState<ResourceDiagramMetric>('units');
  const [granularity, setGranularity] = useState<ResourceDiagramGranularity>('month');
  const [chartMode, setChartMode] = useState<'histogram' | 'scurve' | 'combo'>('combo');
  const [exportingPdf, setExportingPdf] = useState(false);

  const bundle = getProjectBundle();
  const report = useMemo(() => {
    if (!bundle || !schedule?.ok) return null;
    return buildResourceDiagram({
      bundle,
      schedule,
      scope,
      resourceId: scope === 'single_resource' ? (selectedResourceId || resources[0]?.id) : undefined,
      metric,
      granularity,
    });
  }, [bundle, schedule, scope, selectedResourceId, resources, metric, granularity]);

  if (!project || !report) return null;

  const gridColor = theme === 'dark' ? '#334155' : '#e2e8f0';
  const textColor = theme === 'dark' ? '#94a3b8' : '#64748b';
  const maxLimit = report.buckets.reduce((m, b) => Math.max(m, b.limit), 0);

  const scopeTitle =
    scope === 'all_labor'
      ? isAr ? 'العمالة البشرية' : 'All Labor'
      : scope === 'all_equipment'
        ? isAr ? 'المعدات' : 'All Equipment'
        : scope === 'all_material'
          ? isAr ? 'المواد الخام' : 'All Materials'
          : (() => {
              const r = resources.find((x) => x.id === selectedResourceId);
              return r ? `${r.code} — ${isAr ? r.nameAr : r.name}` : 'Resource';
            })();

  const handleExportExcel = () => {
    const bytes = exportResourceDiagramExcel(report, scopeTitle);
    downloadBinaryFile(
      `${project.code}-Resource-Diagram-${scope}.xlsx`,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(isAr ? 'تم تصدير مخطط الموارد (Excel)' : 'Exported Resource Diagram Excel', 'success');
  };

  const handleExportPdf = async () => {
    try {
      setExportingPdf(true);
      const bytes = await exportResourceDiagramPdf(project, report, scopeTitle, locale);
      downloadBinaryFile(
        `${project.code}-Resource-Diagram-${locale.toUpperCase()}.pdf`,
        bytes,
        'application/pdf',
      );
      showToast(isAr ? 'تم تصدير تقرير PDF' : 'Exported Resource Diagram PDF', 'success');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="resource-diagram-tab">
      {/* Controls */}
      <div className="rounded-xl border border-app-border bg-app-surface p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            data-testid="rd-scope-select"
            value={scope}
            onChange={(e) => setScope(e.target.value as ResourceDiagramScope)}
            className="h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt font-semibold"
          >
            <option value="all_labor">{isAr ? 'كل العمالة' : 'All Labor'}</option>
            <option value="all_equipment">{isAr ? 'كل المعدات' : 'All Equipment'}</option>
            <option value="all_material">{isAr ? 'كل المواد' : 'All Materials'}</option>
            <option value="single_resource">{isAr ? 'مورد محدد' : 'Single Resource'}</option>
          </select>

          {scope === 'single_resource' && (
            <select
              data-testid="rd-resource-select"
              value={selectedResourceId}
              onChange={(e) => setSelectedResourceId(e.target.value)}
              className="h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt"
            >
              {resources
                .filter((r) => r.type !== 'fixed')
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {isAr ? r.nameAr : r.name}
                  </option>
                ))}
            </select>
          )}

          <div className="inline-flex rounded-md border border-app-border overflow-hidden h-8">
            {(['units', 'cost'] as const).map((m) => (
              <button
                key={m}
                type="button"
                data-testid={`rd-metric-${m}`}
                onClick={() => setMetric(m)}
                className={`px-2.5 font-semibold cursor-pointer ${
                  metric === m ? 'bg-brand text-white' : 'bg-app-surface-alt text-text-secondary'
                }`}
              >
                {m === 'units' ? (isAr ? 'وحدات' : 'Units') : (isAr ? 'تكلفة' : 'Cost')}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-md border border-app-border overflow-hidden h-8">
            {(['day', 'week', 'month'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGranularity(g)}
                className={`px-2 font-medium cursor-pointer ${
                  granularity === g ? 'bg-brand text-white' : 'bg-app-surface-alt text-text-secondary'
                }`}
              >
                {isAr
                  ? g === 'day' ? 'يومي' : g === 'week' ? 'أسبوعي' : 'شهري'
                  : g[0]!.toUpperCase() + g.slice(1)}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-md border border-app-border overflow-hidden h-8">
            {(['histogram', 'scurve', 'combo'] as const).map((cm) => (
              <button
                key={cm}
                type="button"
                data-testid={`rd-chart-${cm}`}
                onClick={() => setChartMode(cm)}
                className={`px-2.5 font-medium cursor-pointer ${
                  chartMode === cm ? 'bg-brand text-white' : 'bg-app-surface-alt text-text-secondary'
                }`}
              >
                {cm === 'histogram' ? 'Histogram' : cm === 'scurve' ? 'S-Curve' : 'Combo'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="rd-export-excel"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/50 font-medium cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-positive" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            data-testid="rd-export-pdf"
            disabled={exportingPdf}
            onClick={() => void handleExportPdf()}
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/50 font-medium cursor-pointer disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5 text-critical" />
            <span>{exportingPdf ? '…' : 'PDF'}</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
        {[
          { label: isAr ? 'الذروة' : 'Peak Demand', value: `${report.peakDemand.toLocaleString('en-US', { maximumFractionDigits: 1 })} ${report.unitLabel}`, cls: 'text-text-primary' },
          { label: isAr ? 'المخطط الكلي' : 'Total Planned', value: `${report.totalPlanned.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${report.unitLabel}`, cls: 'text-brand' },
          { label: isAr ? 'الفعلي' : 'Total Actual', value: `${report.totalActual.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${report.unitLabel}`, cls: 'text-positive' },
          { label: isAr ? 'المتبقي' : 'Remaining', value: `${report.totalRemaining.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${report.unitLabel}`, cls: 'text-text-secondary' },
          { label: isAr ? 'فترات تجاوز الحد' : 'Over-Allocated', value: String(report.overAllocatedPeriods), cls: report.overAllocatedPeriods > 0 ? 'text-critical' : 'text-positive' },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-app-border bg-app-surface p-3 space-y-0.5">
            <div className="text-[11px] text-text-muted">{k.label}</div>
            <div dir="ltr" className={`font-mono font-bold text-sm text-start tabular-nums ${k.cls}`}>
              {k.value}
            </div>
          </div>
        ))}
      </div>

      {/* Chart */}
      <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-2">
        <div className="flex items-center justify-between text-sm font-bold text-text-primary">
          <span className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-brand" />
            <span>{scopeTitle}</span>
          </span>
          <span className="text-xs font-mono text-text-muted">{report.unitLabel}</span>
        </div>
        <div className="h-80 w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={report.buckets} margin={{ top: 10, right: 20, left: 4, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey="label" tick={{ fill: textColor, fontSize: 11 }} />
              <YAxis yAxisId="left" tickFormatter={fmtCompact} tick={{ fill: textColor, fontSize: 11 }} width={56} />
              {chartMode !== 'histogram' && (
                <YAxis yAxisId="right" orientation="right" tickFormatter={fmtCompact} tick={{ fill: textColor, fontSize: 11 }} width={56} />
              )}
              <Tooltip
                contentStyle={{
                  backgroundColor: theme === 'dark' ? '#111827' : '#ffffff',
                  borderColor: gridColor,
                  borderRadius: 8,
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {chartMode !== 'scurve' && (
                <>
                  <Bar yAxisId="left" dataKey="planned" name="Planned" fill="#3b82f6" radius={[3, 3, 0, 0]} opacity={0.55} />
                  <Bar yAxisId="left" dataKey="totalForecast" name="Actual + Remaining" radius={[3, 3, 0, 0]}>
                    {report.buckets.map((b, i) => (
                      <Cell key={i} fill={b.overAllocated ? '#dc2626' : '#059669'} />
                    ))}
                  </Bar>
                  {maxLimit > 0 && (
                    <ReferenceLine yAxisId="left" y={report.buckets[0]?.limit || maxLimit} stroke="#f59e0b" strokeDasharray="5 4" label={{ value: 'Limit', fill: '#f59e0b', fontSize: 10 }} />
                  )}
                </>
              )}
              {chartMode !== 'histogram' && (
                <>
                  <Line yAxisId={chartMode === 'scurve' ? 'left' : 'right'} type="monotone" dataKey="plannedCum" name="Cum Planned" stroke="#6366f1" strokeWidth={2.5} dot={false} />
                  <Line yAxisId={chartMode === 'scurve' ? 'left' : 'right'} type="monotone" dataKey="forecastCum" name="Cum Forecast" stroke="#f59e0b" strokeWidth={2} strokeDasharray="5 3" dot={false} />
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
