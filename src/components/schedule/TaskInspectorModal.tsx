import { useState } from 'react';
import { AlertTriangle, Plus, Trash2, X } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { ConstraintType, DependencyType } from '@/types/domain';

export function TaskInspectorModal() {
  const { locale, inspectorActivityId, setInspectorActivityId, showToast } = useUIStore();
  const {
    activities,
    calendars,
    dependencies,
    activityCodeTypes,
    activityCodeValues,
    schedule,
    updateActivity,
    assignActivityCode,
    addDependency,
    updateDependency,
    deleteDependency,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [newPredId, setNewPredId] = useState('');
  const [newType, setNewType] = useState<DependencyType>('FS');
  const [newLag, setNewLag] = useState(0);
  const [cycleError, setCycleError] = useState<string | null>(null);

  if (!inspectorActivityId) return null;
  const activity = activities.find((a) => a.id === inspectorActivityId);
  if (!activity) return null;

  const scheduled = schedule?.ok ? schedule.activities[activity.id] : undefined;
  const predecessors = dependencies.filter((d) => d.successorId === activity.id);
  const successors = dependencies.filter((d) => d.predecessorId === activity.id);
  const actMap = new Map(activities.map((a) => [a.id, a]));
  const availablePreds = activities.filter((a) => a.id !== activity.id);

  const handleAddPredecessor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPredId) return;
    setCycleError(null);
    const res = await addDependency(newPredId, activity.id, newType, newLag);
    if (!res.ok) {
      setCycleError(res.error.message);
      return;
    }
    setNewPredId('');
    setNewLag(0);
    showToast(isAr ? 'تمت إضافة العلاقة وإعادة حساب CPM' : 'Relationship added & CPM recalculated', 'success');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={() => setInspectorActivityId(null)}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        data-testid="task-inspector-modal"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-app-border flex items-center justify-between bg-app-surface-alt">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`px-2 py-0.5 rounded font-mono text-xs font-bold ${
                scheduled?.isCritical
                  ? 'bg-critical/15 text-critical'
                  : 'bg-brand-soft text-brand'
              }`}
            >
              {activity.activityCode}
            </span>
            <h2 className="text-sm font-bold text-text-primary truncate">
              {isAr ? activity.nameAr : activity.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setInspectorActivityId(null)}
            className="p-1 rounded hover:bg-app-border text-text-muted cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Core Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'اسم النشاط (إنجليزي)' : 'Name (EN)'}
              </span>
              <input
                type="text"
                value={activity.name}
                onChange={(e) => void updateActivity(activity.id, { name: e.target.value })}
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'اسم النشاط (عربي)' : 'Name (AR)'}
              </span>
              <input
                type="text"
                dir="rtl"
                value={activity.nameAr}
                onChange={(e) => void updateActivity(activity.id, { nameAr: e.target.value })}
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'المدة (أيام عمل)' : 'Duration (working days)'}
              </span>
              <input
                type="number"
                min={0}
                value={activity.durationDays}
                onChange={(e) => {
                  const dur = Math.max(0, Math.round(Number(e.target.value) || 0));
                  void updateActivity(activity.id, {
                    durationDays: dur,
                    nodeType: dur === 0 ? 'milestone' : 'task',
                  });
                }}
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'تقويم النشاط' : 'Activity Calendar'}
              </span>
              <select
                value={activity.calendarId ?? ''}
                onChange={(e) =>
                  void updateActivity(activity.id, { calendarId: e.target.value || null })
                }
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
              >
                <option value="">
                  {isAr ? '— تقويم المشروع الافتراضي —' : '— Inherit Project Default —'}
                </option>
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {isAr ? c.nameAr : c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'الإنجاز الفعلي (Physical %)' : 'Physical % Complete'}
              </span>
              <input
                type="number"
                min={0}
                max={100}
                value={activity.physicalPercentComplete}
                onChange={(e) =>
                  void updateActivity(activity.id, {
                    physicalPercentComplete: Number(e.target.value) || 0,
                  })
                }
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'إنجاز المدة (Duration %)' : 'Duration % Complete'}
              </span>
              <input
                type="number"
                min={0}
                max={100}
                value={activity.durationPercentComplete}
                onChange={(e) =>
                  void updateActivity(activity.id, {
                    durationPercentComplete: Number(e.target.value) || 0,
                  })
                }
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'نوع القيد الزمني' : 'Constraint Type'}
              </span>
              <select
                value={activity.constraintType}
                onChange={(e) =>
                  void updateActivity(activity.id, {
                    constraintType: e.target.value as ConstraintType,
                  })
                }
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              >
                <option value="ASAP">ASAP</option>
                <option value="SNET">SNET (Start No Earlier Than)</option>
                <option value="FNLT">FNLT (Finish No Later Than)</option>
                <option value="MSO">MSO (Must Start On)</option>
                <option value="MFO">MFO (Must Finish On)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'تاريخ القيد' : 'Constraint Date'}
              </span>
              <input
                type="date"
                disabled={activity.constraintType === 'ASAP'}
                value={activity.constraintDate ?? ''}
                onChange={(e) =>
                  void updateActivity(activity.id, {
                    constraintDate: e.target.value || undefined,
                  })
                }
                className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono disabled:opacity-40"
              />
            </label>
          </div>

          {/* Computed CPM Summary Strip */}
          {scheduled && (
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center text-[11px] p-2.5 rounded-lg bg-app-surface-alt border border-app-border font-mono tabular-nums">
              <div>
                <div className="text-text-muted">ES</div>
                <div className="font-semibold text-text-primary">{scheduled.earlyStart}</div>
              </div>
              <div>
                <div className="text-text-muted">EF</div>
                <div className="font-semibold text-text-primary">{scheduled.earlyFinish}</div>
              </div>
              <div>
                <div className="text-text-muted">LS</div>
                <div className="font-semibold text-text-secondary">{scheduled.lateStart}</div>
              </div>
              <div>
                <div className="text-text-muted">LF</div>
                <div className="font-semibold text-text-secondary">{scheduled.lateFinish}</div>
              </div>
              <div>
                <div className="text-text-muted">TF</div>
                <div
                  className={`font-bold ${
                    scheduled.isCritical ? 'text-critical' : 'text-text-primary'
                  }`}
                >
                  {scheduled.totalFloat}d
                </div>
              </div>
              <div>
                <div className="text-text-muted">FF</div>
                <div className="font-semibold text-text-primary">{scheduled.freeFloat}d</div>
              </div>
            </div>
          )}

          {/* Predecessors Editor */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {isAr ? 'الأنشطة السابقة (Predecessors)' : 'Predecessors'}
            </h3>

            {cycleError && (
              <div
                role="alert"
                data-testid="cycle-error-banner"
                className="flex items-start gap-2 p-2.5 rounded-lg border border-critical/40 bg-critical-soft text-critical text-xs font-medium"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{cycleError}</span>
              </div>
            )}

            <div className="rounded-lg border border-app-border divide-y divide-app-border overflow-hidden">
              {predecessors.length === 0 ? (
                <div className="p-3 text-center text-xs text-text-muted">
                  {isAr ? 'لا توجد علاقات سابقة' : 'No predecessors linked'}
                </div>
              ) : (
                predecessors.map((d) => {
                  const pred = actMap.get(d.predecessorId);
                  return (
                    <div
                      key={d.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs bg-app-surface"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-bold text-brand">
                          {pred?.activityCode ?? d.predecessorId}
                        </span>
                        <span className="truncate text-text-secondary">
                          {pred ? (isAr ? pred.nameAr : pred.name) : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <select
                          value={d.type}
                          onChange={(e) =>
                            void updateDependency(d.id, {
                              type: e.target.value as DependencyType,
                            })
                          }
                          className="h-7 px-1.5 rounded border border-app-border bg-app-surface-alt font-mono text-[11px]"
                        >
                          <option value="FS">FS</option>
                          <option value="SS">SS</option>
                          <option value="FF">FF</option>
                          <option value="SF">SF</option>
                        </select>
                        <input
                          type="number"
                          value={d.lagDays}
                          onChange={(e) =>
                            void updateDependency(d.id, {
                              lagDays: Number(e.target.value) || 0,
                            })
                          }
                          title={isAr ? 'تأخير (+) / تقديم (-)' : 'Lag (+) / Lead (-)'}
                          className="w-14 h-7 px-1.5 text-center rounded border border-app-border bg-app-surface-alt font-mono text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => void deleteDependency(d.id)}
                          className="p-1 text-text-muted hover:text-critical cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form onSubmit={handleAddPredecessor} className="flex flex-wrap gap-2 items-center">
              <select
                required
                data-testid="add-pred-select"
                value={newPredId}
                onChange={(e) => {
                  setNewPredId(e.target.value);
                  setCycleError(null);
                }}
                className="flex-1 min-w-[180px] h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt text-xs"
              >
                <option value="">
                  {isAr ? 'اختر نشاطًا سابقًا...' : 'Select predecessor...'}
                </option>
                {availablePreds.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.activityCode} — {isAr ? a.nameAr : a.name}
                  </option>
                ))}
              </select>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as DependencyType)}
                className="h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono text-xs"
              >
                <option value="FS">FS</option>
                <option value="SS">SS</option>
                <option value="FF">FF</option>
                <option value="SF">SF</option>
              </select>
              <input
                type="number"
                value={newLag}
                onChange={(e) => setNewLag(Number(e.target.value) || 0)}
                placeholder="Lag"
                title={isAr ? 'أيام عمل (موجب تأخير / سالب تقديم)' : 'Working days (+ lag / - lead)'}
                className="w-16 h-8 px-2 text-center rounded border border-app-border-strong bg-app-surface-alt font-mono text-xs"
              />
              <button
                type="submit"
                data-testid="add-pred-btn"
                className="inline-flex items-center gap-1 h-8 px-3 rounded bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isAr ? 'ربط' : 'Link'}</span>
              </button>
            </form>
          </div>

          {/* P6 Activity Codes Assignment */}
          {activityCodeTypes.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-app-border">
              <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                {isAr ? 'أكواد الأنشطة (Activity Codes)' : 'Activity Codes'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {activityCodeTypes.map((ct) => {
                  const opts = activityCodeValues.filter((v) => v.codeTypeId === ct.id);
                  const currentVal = activity.codeValues?.[ct.id] ?? '';
                  return (
                    <label key={ct.id} className="flex flex-col gap-1 text-xs">
                      <span className="text-[11px] font-medium text-text-secondary">
                        {isAr ? ct.nameAr : ct.name}
                      </span>
                      <select
                        value={currentVal}
                        data-testid={`inspector-code-${ct.id}`}
                        onChange={(e) =>
                          void assignActivityCode(activity.id, ct.id, e.target.value || null)
                        }
                        className="h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt text-xs"
                      >
                        <option value="">{isAr ? '— غير مصنّف —' : '— Unassigned —'}</option>
                        {opts.map((cv) => (
                          <option key={cv.id} value={cv.id}>
                            {cv.code} — {isAr ? cv.nameAr : cv.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Successors Read-Only Summary */}
          {successors.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                {isAr ? 'الأنشطة اللاحقة (Successors)' : 'Successors'}
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {successors.map((d) => {
                  const succ = actMap.get(d.successorId);
                  return (
                    <span
                      key={d.id}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-app-surface-alt border border-app-border text-[11px] font-mono"
                    >
                      <span className="font-bold text-text-primary">
                        {succ?.activityCode ?? d.successorId}
                      </span>
                      <span className="text-text-muted">
                        ({d.type}
                        {d.lagDays !== 0 ? (d.lagDays > 0 ? `+${d.lagDays}` : d.lagDays) : ''})
                      </span>
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
