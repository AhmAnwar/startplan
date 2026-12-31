import { useMemo, useRef, useState } from 'react';
import { Briefcase, CheckCircle2, ChevronDown, ChevronRight, GitCompareArrows, Plus, Trash2, Upload, X } from 'lucide-react';
import {
  buildBaselineFromBundlePreview,
  buildBaselineFromXerPreview,
  type BaselineFromXerPreview,
} from '@/engine/baselineFromXer';
import { parseISODate } from '@/engine/dateUtils';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

export function BaselinesView() {
  const { locale, showToast } = useUIStore();
  const {
    project,
    activities,
    exchangeRates,
    baselines,
    baselineActivities,
    schedule,
    projectSummaries,
    getAllProjectRecords,
    createBaseline,
    importBaselineSnapshot,
    setActiveBaseline,
    deleteBaseline,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [newName, setNewName] = useState('');
  const [newNameAr, setNewNameAr] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [xerPreview, setXerPreview] = useState<BaselineFromXerPreview | null>(null);
  const [xerBlName, setXerBlName] = useState('');
  const [xerSetActive, setXerSetActive] = useState(true);
  const [showUnmatched, setShowUnmatched] = useState(false);
  const [epsPickerOpen, setEpsPickerOpen] = useState(false);
  const [selectedEpsProjId, setSelectedEpsProjId] = useState('');

  const siblingProjects = useMemo(
    () => projectSummaries.filter((p) => p.id !== project?.id),
    [projectSummaries, project?.id],
  );

  if (!project || !schedule?.ok) return null;

  const handleXerFile = async (file: File) => {
    const text = await file.text();
    const res = buildBaselineFromXerPreview({
      xerText: text,
      fileName: file.name,
      activeProject: project,
      activeActivities: activities,
      activeExchangeRates: exchangeRates,
    });
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    setXerPreview(res.preview);
    setXerBlName(res.preview.baselineName);
    setXerSetActive(true);
    setShowUnmatched(false);
  };

  const handleAssignFromEps = async () => {
    if (!selectedEpsProjId) return;
    const recs = await getAllProjectRecords();
    const rec = recs.find((r) => r.id === selectedEpsProjId);
    if (!rec) return;
    const res = buildBaselineFromBundlePreview({
      sourceBundle: rec.snapshot,
      sourceLabel: `${rec.code} — ${isAr ? (rec.nameAr || rec.name) : rec.name}`,
      activeProject: project,
      activeActivities: activities,
      activeExchangeRates: exchangeRates,
    });
    setEpsPickerOpen(false);
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    setXerPreview(res.preview);
    setXerBlName(res.preview.baselineName);
    setXerSetActive(true);
    setShowUnmatched(false);
  };

  const handleSaveXerBaseline = async () => {
    if (!xerPreview) return;
    const name = xerBlName.trim() || xerPreview.baselineName;
    await importBaselineSnapshot(
      { ...xerPreview.baseline, name, nameAr: name },
      xerPreview.snapshots,
      xerSetActive,
    );
    setXerPreview(null);
    showToast(
      isAr
        ? `تم استيراد خط الأساس (${xerPreview.matchedCount} نشاط مطابق)`
        : `Imported baseline (${xerPreview.matchedCount} matched activities)`,
      'success',
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const bl = await createBaseline(
      newName || `Baseline ${baselines.length + 1}`,
      newNameAr || newName || `خط أساس ${baselines.length + 1}`,
    );
    if (bl) {
      setNewName('');
      setNewNameAr('');
      showToast(isAr ? 'تم حفظ خط الأساس وتفعيله' : 'Baseline snapshot saved & activated', 'success');
    }
  };

  const activeBlSnaps = new Map(
    baselineActivities
      .filter((s) => s.baselineId === project.activeBaselineId)
      .map((s) => [s.activityId, s]),
  );

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <GitCompareArrows className="h-5 w-5 text-baseline" />
            <span>{isAr ? 'إدارة خطوط الأساس ومقارنة الانحرافات' : 'Baseline Manager & Variance'}</span>
          </h1>
          <p className="text-xs text-text-muted mt-0.5">
            {isAr
              ? 'احفظ لقطات متعددة لخط الأساس (الأصلي / المعدّل) وفعّل أي منها للمقارنة على مخطط جانت ولوحة EVM.'
              : 'Save multiple named baselines and select an Active Baseline for Gantt overlay and EVM variance.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="assign-baseline-eps-btn"
            disabled={siblingProjects.length === 0}
            title={
              siblingProjects.length === 0
                ? isAr
                  ? 'لا توجد مشاريع أخرى في EPS بعد'
                  : 'No other EPS projects available yet'
                : undefined
            }
            onClick={() => {
              setSelectedEpsProjId(siblingProjects[0]?.id ?? '');
              setEpsPickerOpen(true);
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-app-border-strong bg-app-surface hover:border-brand text-text-primary text-xs font-semibold cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Briefcase className="h-4 w-4 text-brand" />
            <span>{isAr ? 'تعيين من مشروع EPS' : 'Assign from EPS Project'}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xer"
            className="hidden"
            data-testid="baseline-xer-file-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleXerFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            data-testid="import-baseline-xer-btn"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-brand/50 bg-brand-soft hover:bg-brand hover:text-white text-brand text-xs font-semibold cursor-pointer transition-colors"
          >
            <Upload className="h-4 w-4" />
            <span>{isAr ? 'استيراد خط أساس من ملف XER' : 'Import Baseline from .XER'}</span>
          </button>
        </div>
      </div>

      {/* Create New Baseline */}
      <form
        onSubmit={handleCreate}
        className="rounded-xl border border-app-border bg-app-surface p-4 flex flex-wrap items-end gap-3 text-xs"
      >
        <label className="flex-1 min-w-[180px] space-y-1">
          <span className="font-semibold text-text-secondary">{isAr ? 'اسم خط الأساس (EN)' : 'Baseline Name (EN)'}</span>
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Revised Baseline (BL1)"
            className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt"
          />
        </label>
        <label className="flex-1 min-w-[180px] space-y-1">
          <span className="font-semibold text-text-secondary">{isAr ? 'الاسم بالعربية' : 'Arabic Name'}</span>
          <input
            value={newNameAr}
            onChange={(e) => setNewNameAr(e.target.value)}
            placeholder="خط الأساس المعدّل (BL1)"
            className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt"
          />
        </label>
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>{isAr ? 'حفظ لقطة جديدة' : 'Save Snapshot'}</span>
        </button>
      </form>

      {/* Saved Baselines Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {baselines.map((bl) => {
          const isActive = bl.id === project.activeBaselineId;
          const snapCount = baselineActivities.filter((s) => s.baselineId === bl.id).length;
          return (
            <div
              key={bl.id}
              className={`rounded-xl border p-4 space-y-3 transition-colors ${
                isActive
                  ? 'border-baseline bg-baseline/5'
                  : 'border-app-border bg-app-surface'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-text-primary">
                    {isAr ? bl.nameAr : bl.name}
                  </h3>
                  <p className="text-[11px] font-mono text-text-muted mt-0.5">
                    DD: {bl.dataDate} · {snapCount} {isAr ? 'نشاط' : 'tasks'}
                  </p>
                </div>
                {isActive && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-baseline text-white text-[10px] font-semibold">
                    <CheckCircle2 className="h-3 w-3" />
                    {isAr ? 'نشط' : 'Active'}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-app-border">
                {!isActive ? (
                  <button
                    type="button"
                    onClick={() => void setActiveBaseline(bl.id)}
                    className="h-7 px-3 rounded bg-brand-soft text-brand text-xs font-semibold hover:bg-brand hover:text-white transition-colors cursor-pointer"
                  >
                    {isAr ? 'تفعيل للمقارنة' : 'Set Active'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void setActiveBaseline(null)}
                    className="h-7 px-3 rounded border border-app-border text-text-muted text-xs hover:bg-app-surface-alt cursor-pointer"
                  >
                    {isAr ? 'إلغاء التفعيل' : 'Deactivate'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void deleteBaseline(bl.id)}
                  className="p-1.5 text-text-muted hover:text-critical cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Variance Table */}
      {project.activeBaselineId && (
        <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
          <div className="px-4 py-3 border-b border-app-border font-bold text-sm text-text-primary">
            {isAr ? 'مقارنة الانحراف الزمني والتكاليف مقابل خط الأساس النشط' : 'Schedule & Cost Variance vs Active Baseline'}
          </div>
          <div className="overflow-x-auto max-h-[380px]">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted font-semibold">
                <tr>
                  <th className="py-2 px-3 text-start">{isAr ? 'الرمز' : 'ID'}</th>
                  <th className="py-2 px-3 text-start">{isAr ? 'النشاط' : 'Activity'}</th>
                  <th className="py-2 px-3 text-center">{isAr ? 'نهاية الأساس' : 'BL Finish'}</th>
                  <th className="py-2 px-3 text-center">{isAr ? 'النهاية الحالية' : 'Curr Finish'}</th>
                  <th className="py-2 px-3 text-end">{isAr ? 'انحراف (يوم)' : 'Finish Var (d)'}</th>
                  <th className="py-2 px-3 text-end">{isAr ? `تكلفة الأساس (${project.baseCurrency})` : `BL Cost`}</th>
                  <th className="py-2 px-3 text-end">{isAr ? 'التكلفة الحالية' : 'Curr Cost'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-app-border">
                {activities.map((a) => {
                  const s = schedule.activities[a.id];
                  const bl = activeBlSnaps.get(a.id);
                  if (!s || !bl) return null;
                  const varDays = parseISODate(bl.finishDate) - parseISODate(s.earlyFinish);
                  return (
                    <tr key={a.id} className="hover:bg-app-surface-alt/60">
                      <td className="py-1.5 px-3 font-mono font-semibold">{a.activityCode}</td>
                      <td className="py-1.5 px-3">{isAr ? a.nameAr : a.name}</td>
                      <td className="py-1.5 px-3 text-center font-mono text-text-muted">{bl.finishDate}</td>
                      <td className="py-1.5 px-3 text-center font-mono">{s.earlyFinish}</td>
                      <td className={`py-1.5 px-3 text-end font-mono font-bold ${varDays < 0 ? 'text-critical' : varDays > 0 ? 'text-positive' : 'text-text-muted'}`}>
                        {varDays > 0 ? `+${varDays}` : varDays}
                      </td>
                      <td className="py-1.5 px-3 text-end font-mono tabular-nums text-text-muted">
                        {bl.plannedCostBase.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                      </td>
                      <td className="py-1.5 px-3 text-end font-mono tabular-nums font-medium">
                        {s.plannedCostBase.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Assign from EPS Project Picker Modal */}
      {epsPickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          onClick={() => setEpsPickerOpen(false)}
          data-testid="assign-eps-baseline-modal"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-app-border-strong bg-app-surface shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="font-bold text-sm text-text-primary flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-brand" />
              <span>{isAr ? 'تعيين خط أساس من مشروع EPS' : 'Assign Baseline from EPS Project'}</span>
            </div>
            <p className="text-text-muted">
              {isAr
                ? 'اختر مشروعاً من المحفظة لمطابقة أنشطته برمز النشاط (Activity ID) وتحويل التكاليف للعملة الأساسية.'
                : 'Select a portfolio project to match activities by Activity ID and convert costs to base currency.'}
            </p>
            <select
              value={selectedEpsProjId}
              onChange={(e) => setSelectedEpsProjId(e.target.value)}
              className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt"
            >
              {siblingProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {isAr ? (p.nameAr || p.name) : p.name} ({p.activityCount})
                </option>
              ))}
            </select>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEpsPickerOpen(false)}
                className="h-8 px-3.5 rounded-md border border-app-border-strong bg-app-surface-alt font-semibold cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={!selectedEpsProjId}
                onClick={() => void handleAssignFromEps()}
                className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer disabled:opacity-40"
              >
                {isAr ? 'معاينة المطابقة' : 'Preview Match'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* XER Baseline Preview Modal */}
      {xerPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          onClick={() => setXerPreview(null)}
          data-testid="xer-baseline-preview-modal"
        >
          <div
            className="w-full max-w-lg rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between">
              <div className="font-bold text-sm text-text-primary flex items-center gap-2">
                <Upload className="h-4 w-4 text-brand" />
                <span>{isAr ? 'معاينة خط الأساس المستورد من XER' : 'Preview Imported .XER Baseline'}</span>
              </div>
              <button
                type="button"
                onClick={() => setXerPreview(null)}
                className="p-1 rounded hover:bg-app-border cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">{isAr ? 'اسم خط الأساس' : 'Baseline Name'}</span>
                <input
                  value={xerBlName}
                  data-testid="xer-baseline-name-input"
                  onChange={(e) => setXerBlName(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-bg"
                />
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="rounded-lg border border-app-border bg-app-surface-alt p-2">
                  <div className="text-[10px] text-text-muted">{isAr ? 'المطابقة' : 'Matched'}</div>
                  <div className="font-mono font-bold text-sm text-positive">{xerPreview.matchedCount}</div>
                </div>
                <div className="rounded-lg border border-app-border bg-app-surface-alt p-2">
                  <div className="text-[10px] text-text-muted">{isAr ? 'غير مطابق' : 'Unmatched'}</div>
                  <div className="font-mono font-bold text-sm text-amber-500">
                    {xerPreview.unmatchedInCurrentCodes.length}
                  </div>
                </div>
                <div className="rounded-lg border border-app-border bg-app-surface-alt p-2">
                  <div className="text-[10px] text-text-muted">{isAr ? 'نهاية الأساس' : 'BL Finish'}</div>
                  <div dir="ltr" className="font-mono font-bold text-[11px]">{xerPreview.baselineFinish}</div>
                </div>
                <div className="rounded-lg border border-app-border bg-app-surface-alt p-2">
                  <div className="text-[10px] text-text-muted">{isAr ? 'التكلفة' : 'Cost'}</div>
                  <div dir="ltr" className="font-mono font-bold text-[11px]">
                    {xerPreview.baselineTotalCost.toLocaleString('en-US', { maximumFractionDigits: 0 })} {xerPreview.baseCurrency}
                  </div>
                </div>
              </div>

              {(xerPreview.unmatchedInCurrentCodes.length > 0 || xerPreview.unmatchedInXerCodes.length > 0) && (
                <div className="rounded-lg border border-app-border bg-app-surface-alt/50">
                  <button
                    type="button"
                    onClick={() => setShowUnmatched((v) => !v)}
                    className="w-full px-3 py-2 flex items-center justify-between font-semibold text-text-secondary cursor-pointer"
                  >
                    <span>
                      {isAr ? 'عرض الأنشطة غير المتطابقة' : 'Unmatched Activity Codes'} (
                      {xerPreview.unmatchedInCurrentCodes.length} / {xerPreview.unmatchedInXerCodes.length})
                    </span>
                    {showUnmatched ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  </button>
                  {showUnmatched && (
                    <div className="px-3 pb-2 text-[11px] font-mono text-text-muted max-h-28 overflow-auto space-y-1">
                      {xerPreview.unmatchedInCurrentCodes.length > 0 && (
                        <div>Missing in XER: {xerPreview.unmatchedInCurrentCodes.join(', ')}</div>
                      )}
                      {xerPreview.unmatchedInXerCodes.length > 0 && (
                        <div>Extra in XER: {xerPreview.unmatchedInXerCodes.join(', ')}</div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={xerSetActive}
                  onChange={(e) => setXerSetActive(e.target.checked)}
                  className="accent-brand"
                />
                <span>{isAr ? 'تعيين كخط الأساس النشط مباشرة' : 'Set as Active Baseline immediately'}</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setXerPreview(null)}
                  className="h-8 px-3.5 rounded-md border border-app-border-strong bg-app-surface-alt font-semibold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="button"
                  data-testid="save-xer-baseline-btn"
                  disabled={xerPreview.matchedCount === 0}
                  onClick={() => void handleSaveXerBaseline()}
                  className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer disabled:opacity-40"
                >
                  {isAr ? 'حفظ خط الأساس' : 'Save Baseline'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
