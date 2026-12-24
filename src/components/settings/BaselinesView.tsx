import { useState } from 'react';
import { CheckCircle2, GitCompareArrows, Plus, Trash2 } from 'lucide-react';
import { parseISODate } from '@/engine/dateUtils';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

export function BaselinesView() {
  const { locale, showToast } = useUIStore();
  const {
    project,
    activities,
    baselines,
    baselineActivities,
    schedule,
    createBaseline,
    setActiveBaseline,
    deleteBaseline,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [newName, setNewName] = useState('');
  const [newNameAr, setNewNameAr] = useState('');

  if (!project || !schedule?.ok) return null;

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
    </div>
  );
}
