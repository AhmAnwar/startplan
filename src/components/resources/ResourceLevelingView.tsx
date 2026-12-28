import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  analyzeResourceDemand,
  getResourceCapacity,
  levelResources,
} from '@/engine/resourceLeveling';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { LevelingMode, LevelingPreview } from '@/types/analysis';
import type { ResourceType } from '@/types/domain';

export function ResourceLevelingView() {
  const { locale, theme, showToast, setInspectorActivityId } = useUIStore();
  const {
    project,
    resources,
    schedule,
    getProjectBundle,
    applyLeveledActivities,
    createBaseline,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const levelableResources = useMemo(
    () => resources.filter((r) => r.type !== 'fixed'),
    [resources],
  );

  const [selectedResId, setSelectedResId] = useState<string>(
    levelableResources.find((r) => r.code === 'L-MEP')?.id ?? levelableResources[0]?.id ?? '',
  );
  const [mode, setMode] = useState<LevelingMode>('allow_slip');
  const [includeTypes, setIncludeTypes] = useState<ResourceType[]>([
    'labor',
    'equipment',
    'material',
  ]);
  const [preview, setPreview] = useState<LevelingPreview | null>(null);

  const baselineUsage = useMemo(() => {
    const bundle = getProjectBundle();
    if (!bundle || !schedule?.ok) return null;
    return analyzeResourceDemand(bundle, schedule, includeTypes);
  }, [getProjectBundle, schedule, includeTypes]);

  if (!project || !schedule?.ok || !baselineUsage) return null;

  const activeRes =
    levelableResources.find((r) => r.id === selectedResId) ?? levelableResources[0];
  const capacity = activeRes ? getResourceCapacity(activeRes) : 0;

  const toggleType = (t: ResourceType) => {
    setPreview(null);
    setIncludeTypes((prev) =>
      prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t],
    );
  };

  const handleRunPreview = () => {
    const bundle = getProjectBundle();
    if (!bundle || !schedule?.ok) return;
    if (includeTypes.length === 0) {
      showToast(isAr ? 'اختر نوع مورد واحد على الأقل' : 'Select at least one resource type', 'error');
      return;
    }
    const res = levelResources(bundle, schedule, { mode, includeTypes });
    setPreview(res);
    showToast(
      isAr
        ? `تم إنشاء المعاينة: إزاحة ${res.shiftedActivities.length} نشاط`
        : `Preview ready: ${res.shiftedActivities.length} activities shifted`,
      'info',
    );
  };

  const handleApply = async () => {
    if (!preview) return;
    await applyLeveledActivities(preview.proposedActivities);
    setPreview(null);
    showToast(
      isAr
        ? 'تم تطبيق موازنة الموارد (يمكنك التراجع بـ Ctrl+Z)'
        : 'Resource leveling applied (Undo available via Ctrl+Z)',
      'success',
    );
  };

  const handleSaveAsBaseline = async () => {
    const bl = await createBaseline(
      `Leveled Baseline (${new Date().toISOString().slice(0, 10)})`,
      `خط أساس بعد الموازنة (${new Date().toISOString().slice(0, 10)})`,
    );
    if (bl) {
      showToast(isAr ? 'تم حفظ خط أساس جديد' : 'Saved as new Active Baseline', 'success');
    }
  };

  const activeSeries = activeRes
    ? (preview ? preview.dailyAfter[activeRes.id] : baselineUsage.daily[activeRes.id]) ?? []
    : [];

  // Downsample weekly averages if > 90 days so chart stays crisp
  const chartData =
    activeSeries.length > 90
      ? activeSeries.reduce<Array<{ date: string; demand: number; excess: number }>>((acc, pt, i) => {
          const idx = Math.floor(i / 5);
          if (!acc[idx]) acc[idx] = { date: pt.date.slice(5), demand: pt.demand, excess: pt.excess };
          else {
            acc[idx]!.demand = Math.max(acc[idx]!.demand, pt.demand);
            acc[idx]!.excess = Math.max(acc[idx]!.excess, pt.excess);
          }
          return acc;
        }, [])
      : activeSeries.map((pt) => ({
          date: pt.date.slice(5),
          demand: pt.demand,
          excess: pt.excess,
        }));

  const activeConflicts = preview
    ? preview.overAllocationsAfter
    : baselineUsage.overAllocations;
  const gridColor = theme === 'dark' ? '#334155' : '#e2e8f0';
  const textColor = theme === 'dark' ? '#94a3b8' : '#64748b';

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5" data-testid="leveling-view">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <SlidersHorizontal className="h-5 w-5 text-brand" />
            <span>{isAr ? 'موازنة الموارد وكشف التجاوز اليومي' : 'Resource Leveling & Over-Allocation'}</span>
          </h1>
          <p className="text-xs text-text-muted mt-0.5">
            {isAr
              ? 'تحليل التحميل اليومي للعمالة والمعدات والمواد مقارنة بالحد الأقصى، مع معاينة غير إتلافية قبل التطبيق.'
              : 'Analyze daily Labor, Equipment & Material demand vs Max Units/Day and preview leveling before applying.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={mode}
            data-testid="leveling-mode-select"
            onChange={(e) => {
              setMode(e.target.value as LevelingMode);
              setPreview(null);
            }}
            className="h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface text-text-primary font-medium"
          >
            <option value="within_float">
              {isAr ? 'ضمن السماح الكلي (حماية نهاية المشروع)' : 'Within Float (Respect Finish Date)'}
            </option>
            <option value="allow_slip">
              {isAr ? 'حل جميع التعارضات (السماح بتأخر النهاية)' : 'Allow Slip (Resolve All Conflicts)'}
            </option>
          </select>

          <button
            type="button"
            data-testid="leveling-preview-btn"
            onClick={handleRunPreview}
            className="h-8 px-3.5 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
          >
            {isAr ? 'معاينة الموازنة' : 'Preview Leveling'}
          </button>

          {preview && (
            <>
              <button
                type="button"
                data-testid="leveling-apply-btn"
                onClick={() => void handleApply()}
                className="inline-flex items-center gap-1 h-8 px-3.5 rounded-md bg-positive hover:bg-emerald-700 text-white font-semibold cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{isAr ? 'تطبيق على الجدول' : 'Apply to Schedule'}</span>
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-md border border-app-border-strong bg-app-surface text-text-secondary cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{isAr ? 'إلغاء المعاينة' : 'Reset'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void handleSaveAsBaseline()}
            className="inline-flex items-center gap-1 h-8 px-3 rounded-md border border-app-border-strong bg-app-surface hover:bg-baseline/10 text-text-primary cursor-pointer"
          >
            <BookmarkPlus className="h-3.5 w-3.5 text-baseline" />
            <span>{isAr ? 'حفظ كخط أساس' : 'Save Baseline'}</span>
          </button>
        </div>
      </div>

      {/* Resource Type Inclusion Toggles & Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(['labor', 'equipment', 'material'] as const).map((rt) => {
            const active = includeTypes.includes(rt);
            const lbl = isAr
              ? rt === 'labor' ? 'عمالة' : rt === 'equipment' ? 'معدات' : 'مواد'
              : rt[0]!.toUpperCase() + rt.slice(1);
            return (
              <button
                key={rt}
                type="button"
                onClick={() => toggleType(rt)}
                className={`h-7 px-3 rounded-full border font-semibold cursor-pointer ${
                  active
                    ? 'bg-brand-soft text-brand border-brand/40'
                    : 'bg-app-surface text-text-muted border-app-border'
                }`}
              >
                {active ? '✓ ' : ''}{lbl}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
          <span
            data-testid="leveling-conflict-count"
            className={`px-2.5 py-1 rounded-md border font-semibold ${
              activeConflicts.length > 0
                ? 'bg-critical-soft text-critical border-critical/30'
                : 'bg-positive/10 text-positive border-positive/30'
            }`}
          >
            {activeConflicts.length} {isAr ? 'تجاوز يومي' : 'over-allocated days'}
          </span>
          {preview && (
            <span className="px-2.5 py-1 rounded-md border border-app-border bg-app-surface text-text-primary font-semibold">
              {preview.beforeFinish} → {preview.afterFinish} ({preview.projectFinishSlipDays >= 0 ? '+' : ''}
              {preview.projectFinishSlipDays}d)
            </span>
          )}
        </div>
      </div>

      {/* Histogram Card */}
      <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-3" data-testid="leveling-histogram">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-text-secondary">
              {isAr ? 'المورد المعروض:' : 'Resource:'}
            </span>
            <select
              value={activeRes?.id ?? ''}
              data-testid="leveling-resource-select"
              onChange={(e) => setSelectedResId(e.target.value)}
              className="h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt text-xs font-semibold"
            >
              {levelableResources.map((r) => {
                const confCount = (preview ? preview.overAllocationsAfter : baselineUsage.overAllocations).filter(
                  (o) => o.resourceId === r.id,
                ).length;
                return (
                  <option key={r.id} value={r.id}>
                    {r.code} — {isAr ? r.nameAr : r.name} ({r.type}){confCount > 0 ? ` ⚠ ${confCount}` : ''}
                  </option>
                );
              })}
            </select>
          </div>
          {activeRes && (
            <span className="text-xs font-mono text-text-muted">
              {isAr ? 'الحد الأقصى اليومي:' : 'Max Units/Day:'}{' '}
              <strong className="text-text-primary">
                {capacity} {activeRes.unitLabel}
              </strong>{' '}
              {preview ? (isAr ? '(بعد الموازنة)' : '(PREVIEW: AFTER)') : (isAr ? '(الحالي)' : '(CURRENT)')}
            </span>
          )}
        </div>

        <div className="h-72 w-full" dir="ltr">
          {chartData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-text-muted">
              {isAr ? 'لا يوجد تحميل متبقٍ لهذا المورد' : 'No remaining daily demand for this resource'}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis dataKey="date" tick={{ fill: textColor, fontSize: 10 }} />
                <YAxis tick={{ fill: textColor, fontSize: 11 }} width={48} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: theme === 'dark' ? '#111827' : '#ffffff',
                    borderColor: gridColor,
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <ReferenceLine
                  y={capacity}
                  stroke="#dc2626"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  label={{ value: `Max ${capacity}`, fill: '#dc2626', fontSize: 10, position: 'insideTopRight' }}
                />
                <Bar dataKey="demand" name={activeRes?.unitLabel ?? 'Units'} radius={[3, 3, 0, 0]}>
                  {chartData.map((entry, idx) => (
                    <Cell
                      key={idx}
                      fill={entry.excess > 0 ? '#dc2626' : preview ? '#059669' : '#3b82f6'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Unresolved Conflicts Warning */}
      {preview && preview.unresolvedConflicts.length > 0 && (
        <div className="flex items-start gap-2 p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            {isAr
              ? `تبقى ${preview.unresolvedConflicts.length} يوم تجاوز لم يُحل ضمن حدود السماح الكلي أو لأن ذروة النشاط الفردي تتجاوز السعة اليومية.`
              : `${preview.unresolvedConflicts.length} unresolved over-allocated day(s) remain (either capped by Total Float or single-task daily rate exceeds capacity).`}
          </span>
        </div>
      )}

      {/* Shifted Activities Table */}
      {preview && (
        <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
          <div className="px-4 py-3 border-b border-app-border font-bold text-sm text-text-primary">
            {isAr
              ? `الأنشطة المُزاحة في المعاينة (${preview.shiftedActivities.length})`
              : `Shifted Activities Preview (${preview.shiftedActivities.length})`}
          </div>
          {preview.shiftedActivities.length === 0 ? (
            <div className="p-6 text-center text-xs text-text-muted">
              {isAr ? 'لم تتطلب أي أنشطة إزاحة في هذا الوضع.' : 'No activities were shifted under this mode.'}
            </div>
          ) : (
            <div className="overflow-x-auto max-h-72">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted font-semibold">
                  <tr>
                    <th className="py-2 px-3 text-start">{isAr ? 'الرمز' : 'ID'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'النشاط' : 'Activity'}</th>
                    <th className="py-2 px-3 text-center">{isAr ? 'السابق' : 'Old Start → Finish'}</th>
                    <th className="py-2 px-3 text-center">{isAr ? 'الجديد' : 'New Start → Finish'}</th>
                    <th className="py-2 px-3 text-end">{isAr ? 'إزاحة (يوم)' : 'Shift (d)'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'مورد الاختناق' : 'Bottleneck'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-app-border">
                  {preview.shiftedActivities.map((sh) => (
                    <tr key={sh.activityId} className="hover:bg-app-surface-alt/60">
                      <td className="py-1.5 px-3 font-mono font-semibold">
                        <button
                          type="button"
                          onClick={() => setInspectorActivityId(sh.activityId)}
                          title={isAr ? 'فتح تفاصيل النشاط' : 'Open task details'}
                          className="text-brand hover:underline cursor-pointer"
                        >
                          {sh.activityCode}
                        </button>
                      </td>
                      <td className="py-1.5 px-3">{isAr ? sh.nameAr : sh.name}</td>
                      <td className="py-1.5 px-3 text-center font-mono text-text-muted">
                        {sh.oldStart} → {sh.oldFinish}
                      </td>
                      <td className="py-1.5 px-3 text-center font-mono font-semibold">
                        {sh.newStart} → {sh.newFinish}
                      </td>
                      <td className="py-1.5 px-3 text-end font-mono font-bold text-amber-600 dark:text-amber-400">
                        +{sh.shiftDays}d
                      </td>
                      <td className="py-1.5 px-3 font-mono text-[11px] text-critical">
                        {sh.bottleneckResourceCodes.join(', ') || 'Cascade'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
