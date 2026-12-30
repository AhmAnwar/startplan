import { useMemo, useState } from 'react';
import { BarChart3, Plus, Ruler, Settings2, Trash2, Upload, Users, X } from 'lucide-react';
import { computeAssignmentCost, createRateMap, getRateToBase } from '@/engine/currency';
import { RESOURCE_CURVES } from '@/engine/resourceCurves';
import { defaultMaxUnitsPerDay } from '@/engine/resourceLeveling';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { RateUnit, Resource, ResourceCurveId, ResourceType } from '@/types/domain';
import { SegmentedTabs } from '@/components/common/SegmentedTabs';
import { CurveSparkline } from './CurveSparkline';
import { ResourceDiagramTab } from './ResourceDiagramTab';

function fmtMoney(val: number, currency: string): string {
  return `${val.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${currency}`;
}

export function ResourcesView() {
  const {
    locale,
    showToast,
    setResourceImportModalOpen,
    unitsOfMeasure,
    setUnitsOfMeasureModalOpen,
  } = useUIStore();
  const {
    project,
    calendars,
    activities,
    resources,
    assignments,
    exchangeRates,
    upsertResource,
    deleteResource,
    upsertAssignment,
    deleteAssignment,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [subTab, setSubTab] = useState<'sheet' | 'diagram'>('sheet');
  const [assignModalResId, setAssignModalResId] = useState<string | null>(null);
  const [newActId, setNewActId] = useState('');
  const [newPlannedUnits, setNewPlannedUnits] = useState(10);
  const [newActualUnits, setNewActualUnits] = useState(0);

  const [showAddForm, setShowAddForm] = useState(false);
  const [rCode, setRCode] = useState('');
  const [rName, setRName] = useState('');
  const [rNameAr, setRNameAr] = useState('');
  const [rType, setRType] = useState<ResourceType>('labor');
  const [rRateUnit, setRRateUnit] = useState<RateUnit>('day');
  const [rUnitLabel, setRUnitLabel] = useState('day');
  const [rRate, setRRate] = useState(100);
  const [rCurrency, setRCurrency] = useState(project?.baseCurrency ?? 'USD');

  const rateMap = useMemo(
    () => (project ? createRateMap(project.baseCurrency, exchangeRates) : new Map()),
    [project, exchangeRates],
  );

  if (!project) return null;

  const base = project.baseCurrency;
  const actMap = new Map(activities.map((a) => [a.id, a]));

  const typeLabel: Record<ResourceType, string> = isAr
    ? { labor: 'عمالة', equipment: 'معدات', material: 'مواد', fixed: 'تكلفة ثابتة' }
    : { labor: 'Labor', equipment: 'Equipment', material: 'Material', fixed: 'Fixed Cost' };

  const typeBadge: Record<ResourceType, string> = {
    labor: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    equipment: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    material: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    fixed: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  };

  // Compute totals per resource
  const resTotals = new Map<
    string,
    { plannedUnits: number; actualUnits: number; remainingUnits: number; plannedCostBase: number; actualCostBase: number; count: number }
  >();
  for (const r of resources) {
    resTotals.set(r.id, { plannedUnits: 0, actualUnits: 0, remainingUnits: 0, plannedCostBase: 0, actualCostBase: 0, count: 0 });
  }
  let grandPlannedBase = 0;
  let grandActualBase = 0;
  const resMap = new Map(resources.map((r) => [r.id, r]));

  for (const asg of assignments) {
    const res = resMap.get(asg.resourceId);
    if (!res) continue;
    const cost = computeAssignmentCost(asg, res, base, rateMap);
    const t = resTotals.get(res.id)!;
    t.plannedUnits += asg.plannedUnits;
    t.actualUnits += asg.actualUnits;
    t.remainingUnits += asg.remainingUnits;
    t.plannedCostBase += cost.plannedCostBase;
    t.actualCostBase += cost.actualCostBase;
    t.count += 1;
    grandPlannedBase += cost.plannedCostBase;
    grandActualBase += cost.actualCostBase;
  }

  const resetAddForm = () => {
    setRCode('');
    setRName('');
    setRNameAr('');
    setRType('labor');
    setRRateUnit('day');
    setRUnitLabel('day');
    setRRate(100);
    setRCurrency(project?.baseCurrency ?? 'USD');
  };

  const handleCancelAddForm = () => {
    resetAddForm();
    setShowAddForm(false);
  };

  const inferRateUnitForLabel = (label: string, type: ResourceType): RateUnit => {
    const k = label.trim().toLowerCase();
    if (k === 'hr' || k === 'hour') return 'hour';
    if (k === 'day') return 'day';
    if (k === 'ls' || k === 'lump_sum' || type === 'fixed') return 'lump_sum';
    return 'unit';
  };

  const handleCreateResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rCode.trim() || !rName.trim()) return;
    const chosenUnit = rUnitLabel.trim() || unitsOfMeasure[0]?.abbreviation || rRateUnit;
    const newRes: Resource = {
      id: `res-${Date.now()}`,
      projectId: project.id,
      code: rCode.trim().toUpperCase(),
      name: rName.trim(),
      nameAr: rNameAr.trim() || rName.trim(),
      type: rType,
      rateUnit: inferRateUnitForLabel(chosenUnit, rType),
      unitLabel: chosenUnit,
      standardRate: Math.max(0, Number(rRate) || 0),
      currency: rCurrency,
    };
    await upsertResource(newRes);
    resetAddForm();
    setShowAddForm(false);
    showToast(isAr ? 'تمت إضافة المورد بنجاح' : 'Resource added', 'success');
  };

  const handleDelete = async (id: string) => {
    const res = await deleteResource(id);
    if (!res.ok) {
      showToast(
        isAr ? 'لا يمكن حذف مورد معيّن لأنشطة' : (res.reason ?? 'Cannot delete resource'),
        'error',
      );
      return;
    }
    showToast(isAr ? 'تم حذف المورد' : 'Resource deleted', 'info');
  };

  const handleAddAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalResId || !newActId) return;
    const planned = Math.max(0, Number(newPlannedUnits) || 0);
    const actual = Math.max(0, Number(newActualUnits) || 0);
    await upsertAssignment({
      id: `asg-${Date.now()}`,
      projectId: project.id,
      activityId: newActId,
      resourceId: assignModalResId,
      plannedUnits: planned,
      actualUnits: actual,
      remainingUnits: Math.max(0, planned - actual),
    });
    setNewActId('');
    setNewPlannedUnits(10);
    setNewActualUnits(0);
    showToast(isAr ? 'تم تعيين المورد للنشاط وإعادة الحساب' : 'Resource assigned & recalculated', 'success');
  };

  const modalResource = assignModalResId ? resMap.get(assignModalResId) : undefined;
  const modalAssignments = assignModalResId
    ? assignments.filter((a) => a.resourceId === assignModalResId)
    : [];

  return (
    <div className="h-full overflow-y-auto p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <Users className="h-5 w-5 text-brand" />
            <span>{isAr ? 'جدول الموارد والتكاليف' : 'Resource Sheet & Costs'}</span>
          </h1>
          <p className="text-xs text-text-muted mt-0.5">
            {isAr
              ? `العمالة والمعدات والمواد والتكاليف الثابتة — محوّلة تلقائيًا إلى العملة الأساسية (${base}).`
              : `Labor, Equipment, Material & Fixed Cost — auto-converted to Base Currency (${base}).`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Elevated Sub-Tabs: Resource Sheet vs Resource Diagram */}
          <SegmentedTabs
            value={subTab}
            onChange={setSubTab}
            ariaLabel={isAr ? 'عرض الموارد' : 'Resource view'}
            items={[
              {
                id: 'sheet',
                label: isAr ? 'جدول الموارد' : 'Resource Sheet',
                icon: <Users className="h-3.5 w-3.5" />,
                testId: 'resources-subtab-sheet',
              },
              {
                id: 'diagram',
                label: isAr ? 'مخطط الموارد' : 'Resource Diagram',
                icon: <BarChart3 className="h-3.5 w-3.5" />,
                testId: 'resources-subtab-diagram',
              },
            ]}
          />

          {subTab === 'sheet' && (
            <>
          <div className="text-xs px-3 py-1.5 rounded-lg bg-app-surface border border-app-border font-mono tabular-nums">
            <span className="text-text-muted">{isAr ? 'المخطط:' : 'Planned:'} </span>
            <span className="font-bold text-text-primary">{fmtMoney(grandPlannedBase, base)}</span>
            <span className="mx-2 text-text-muted">·</span>
            <span className="text-text-muted">{isAr ? 'الفعلي:' : 'Actual:'} </span>
            <span className="font-bold text-brand">{fmtMoney(grandActualBase, base)}</span>
          </div>
          <button
            type="button"
            data-testid="resources-open-uom-btn"
            onClick={() => setUnitsOfMeasureModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-app-border-strong bg-app-surface hover:border-brand hover:text-brand text-text-primary text-xs font-semibold cursor-pointer transition-colors"
          >
            <Ruler className="h-3.5 w-3.5" />
            <span>{isAr ? 'وحدات القياس' : 'Units of Measure'}</span>
          </button>
          <button
            type="button"
            data-testid="resources-open-import-btn"
            onClick={() => setResourceImportModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-emerald-600/40 bg-emerald-500/10 hover:bg-emerald-600 hover:text-white text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer transition-colors"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{isAr ? 'استيراد Excel / Sheets' : 'Import Excel / Sheets'}</span>
          </button>
          <button
            type="button"
            data-testid="resources-add-btn"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isAr ? 'إضافة مورد' : 'Add Resource'}</span>
          </button>
            </>
          )}
        </div>
      </div>

      {subTab === 'diagram' ? (
        <ResourceDiagramTab />
      ) : (
        <>

      {/* Add Resource Form */}
      {showAddForm && (
        <form
          data-testid="add-resource-form"
          onSubmit={handleCreateResource}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              handleCancelAddForm();
            }
          }}
          className="rounded-xl border border-brand/30 bg-app-surface p-3.5 space-y-2.5 text-xs"
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-2.5 items-end">
            <label className="space-y-1 lg:col-span-2">
              <span className="font-semibold text-text-secondary">{isAr ? 'الرمز' : 'Code'}</span>
              <input
                required
                data-testid="add-res-code-input"
                value={rCode}
                onChange={(e) => setRCode(e.target.value)}
                placeholder="M-CEM"
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>
            <label className="space-y-1 lg:col-span-3">
              <span className="font-semibold text-text-secondary">{isAr ? 'الاسم (EN)' : 'Name (EN)'}</span>
              <input
                required
                data-testid="add-res-name-input"
                value={rName}
                onChange={(e) => setRName(e.target.value)}
                placeholder="Portland Cement"
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
              />
            </label>
            <label className="space-y-1 lg:col-span-2">
              <span className="font-semibold text-text-secondary">{isAr ? 'الاسم (AR)' : 'Name (AR)'}</span>
              <input
                value={rNameAr}
                onChange={(e) => setRNameAr(e.target.value)}
                placeholder="أسمنت بورتلاندي"
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
              />
            </label>
            <label className="space-y-1 lg:col-span-2">
              <span className="font-semibold text-text-secondary">{isAr ? 'النوع' : 'Type'}</span>
              <select
                value={rType}
                onChange={(e) => setRType(e.target.value as ResourceType)}
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
              >
                <option value="labor">{typeLabel.labor}</option>
                <option value="equipment">{typeLabel.equipment}</option>
                <option value="material">{typeLabel.material}</option>
                <option value="fixed">{typeLabel.fixed}</option>
              </select>
            </label>
            <div className="space-y-1 col-span-2 sm:col-span-2 lg:col-span-3">
              <label htmlFor="add-res-unit-select" className="block font-semibold text-text-secondary">
                {isAr ? 'الوحدة' : 'Unit'}
              </label>
              <div className="flex items-center gap-1">
                <select
                  id="add-res-unit-select"
                  data-testid="add-res-unit-select"
                  value={rUnitLabel}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRUnitLabel(val);
                    setRRateUnit(inferRateUnitForLabel(val, rType));
                  }}
                  className="flex-1 min-w-0 h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
                >
                  {!unitsOfMeasure.some(
                    (u) => u.abbreviation.toLowerCase() === rUnitLabel.toLowerCase(),
                  ) && rUnitLabel ? (
                    <option value={rUnitLabel}>{rUnitLabel}</option>
                  ) : null}
                  {unitsOfMeasure.map((u) => (
                    <option key={u.id} value={u.abbreviation}>
                      {u.abbreviation} — {isAr ? u.nameAr : u.nameEn}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="add-res-manage-uom-btn"
                  onClick={() => setUnitsOfMeasureModalOpen(true)}
                  title={isAr ? 'إدارة وحدات القياس' : 'Manage Units of Measure'}
                  aria-label={isAr ? 'إدارة وحدات القياس' : 'Manage Units of Measure'}
                  className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded border border-app-border-strong bg-app-surface-alt hover:border-brand hover:text-brand text-text-secondary cursor-pointer transition-colors"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-2.5 pt-2 border-t border-app-border/60">
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">
                {isAr ? 'السعر / العملة' : 'Rate & Currency'}
              </span>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={rRate}
                  onChange={(e) => setRRate(Number(e.target.value))}
                  className="w-28 h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
                />
                <select
                  value={rCurrency}
                  onChange={(e) => setRCurrency(e.target.value)}
                  className="h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
                >
                  {exchangeRates.map((fx) => (
                    <option key={fx.currencyCode} value={fx.currencyCode}>
                      {fx.currencyCode}
                    </option>
                  ))}
                </select>
              </div>
            </label>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="add-res-cancel-btn"
                onClick={handleCancelAddForm}
                className="h-8 px-3.5 rounded-md border border-app-border-strong bg-app-surface-alt hover:bg-app-border/50 text-text-secondary font-medium whitespace-nowrap cursor-pointer transition-colors"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                data-testid="add-res-save-btn"
                className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold whitespace-nowrap cursor-pointer transition-colors"
              >
                {isAr ? 'حفظ' : 'Save'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Resource Sheet Table */}
      <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
              <tr>
                <th className="py-2.5 px-3 text-start">{isAr ? 'الرمز' : 'Code'}</th>
                <th className="py-2.5 px-3 text-start">{isAr ? 'اسم المورد' : 'Resource Name'}</th>
                <th className="py-2.5 px-3 text-start">{isAr ? 'النوع' : 'Type'}</th>
                <th className="py-2.5 px-3 text-end">{isAr ? 'السعر الأصلي' : 'Std Rate'}</th>
                <th className="py-2.5 px-3 text-end">{isAr ? `السعر (${base})` : `Rate (${base})`}</th>
                <th className="py-2.5 px-3 text-end">{isAr ? 'الحد اليومي' : 'Max / Day'}</th>
                <th className="py-2.5 px-3 text-start">{isAr ? 'التقويم' : 'Calendar'}</th>
                <th className="py-2.5 px-3 text-end">{isAr ? 'وحدات مخططة' : 'Plan Units'}</th>
                <th className="py-2.5 px-3 text-end">{isAr ? 'وحدات فعلية' : 'Act Units'}</th>
                <th className="py-2.5 px-3 text-end">{isAr ? `تكلفة مخططة (${base})` : `Plan Cost (${base})`}</th>
                <th className="py-2.5 px-3 text-end">{isAr ? `تكلفة فعلية (${base})` : `Act Cost (${base})`}</th>
                <th className="py-2.5 px-3 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {resources.map((res) => {
                const totals = resTotals.get(res.id)!;
                const fxRate = getRateToBase(res.currency, base, rateMap);
                const rateInBase = res.standardRate * fxRate;
                return (
                  <tr key={res.id} className="hover:bg-app-surface-alt/70 transition-colors">
                    <td className="py-2 px-3 font-mono font-bold text-text-primary">{res.code}</td>
                    <td className="py-2 px-3 font-medium text-text-primary">
                      {isAr ? res.nameAr : res.name}
                    </td>
                    <td className="py-2 px-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${typeBadge[res.type]}`}>
                        {typeLabel[res.type]}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-end font-mono tabular-nums">
                      <input
                        type="number"
                        step="any"
                        min={0}
                        defaultValue={res.standardRate}
                        onBlur={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v >= 0 && v !== res.standardRate) {
                            void upsertResource({ ...res, standardRate: v });
                          }
                        }}
                        className="w-20 h-6 px-1.5 text-end rounded border border-app-border bg-app-surface-alt font-mono"
                      />{' '}
                      <span className="text-text-muted">{res.currency}/{res.unitLabel}</span>
                    </td>
                    <td className="py-2 px-3 text-end font-mono tabular-nums text-text-secondary">
                      {rateInBase.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                    </td>
                    <td className="py-2 px-3 text-end font-mono tabular-nums">
                      {res.type === 'fixed' ? (
                        <span className="text-text-muted">—</span>
                      ) : (
                        <input
                          type="number"
                          step="any"
                          min={0.1}
                          data-testid={`max-units-${res.code}`}
                          defaultValue={res.maxUnitsPerDay ?? defaultMaxUnitsPerDay(res)}
                          onBlur={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v > 0 && v !== res.maxUnitsPerDay) {
                              void upsertResource({ ...res, maxUnitsPerDay: v });
                            }
                          }}
                          className="w-16 h-6 px-1.5 text-end rounded border border-app-border bg-app-surface-alt font-mono"
                        />
                      )}
                    </td>
                    <td className="py-2 px-3">
                      <select
                        data-testid={`res-cal-${res.code}`}
                        value={res.calendarId ?? ''}
                        onChange={(e) =>
                          void upsertResource({
                            ...res,
                            calendarId: e.target.value || undefined,
                          })
                        }
                        className="h-6 max-w-[140px] px-1 rounded border border-app-border bg-app-surface-alt text-[11px]"
                      >
                        <option value="">
                          {isAr ? 'تقويم النشاط / المشروع' : 'Activity / Project'}
                        </option>
                        {calendars.map((c) => (
                          <option key={c.id} value={c.id}>
                            {isAr ? c.nameAr : c.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-3 text-end font-mono tabular-nums">{totals.plannedUnits.toLocaleString()}</td>
                    <td className="py-2 px-3 text-end font-mono tabular-nums">{totals.actualUnits.toLocaleString()}</td>
                    <td className="py-2 px-3 text-end font-mono font-semibold tabular-nums">
                      {totals.plannedCostBase.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </td>
                    <td className="py-2 px-3 text-end font-mono font-semibold tabular-nums text-brand">
                      {totals.actualCostBase.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </td>
                    <td className="py-2 px-3 text-center">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setAssignModalResId(res.id)}
                          className="h-6 px-2 rounded bg-brand-soft text-brand text-[11px] font-semibold hover:bg-brand hover:text-white transition-colors cursor-pointer"
                        >
                          {isAr ? `تعيين (${totals.count})` : `Assign (${totals.count})`}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(res.id)}
                          className="p-1 text-text-muted hover:text-critical cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Assignments Modal */}
      {modalResource && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          onClick={() => setAssignModalResId(null)}
        >
          <div
            className="w-full max-w-2xl rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-app-border flex items-center justify-between bg-app-surface-alt">
              <div>
                <h2 className="text-sm font-bold text-text-primary">
                  {modalResource.code} — {isAr ? modalResource.nameAr : modalResource.name}
                </h2>
                <p className="text-[11px] text-text-muted font-mono">
                  {modalResource.standardRate} {modalResource.currency}/{modalResource.unitLabel}
                </p>
              </div>
              <button type="button" onClick={() => setAssignModalResId(null)} className="p-1 rounded hover:bg-app-border cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="max-h-64 overflow-y-auto rounded-lg border border-app-border divide-y divide-app-border text-xs">
                {modalAssignments.length === 0 ? (
                  <div className="p-4 text-center text-text-muted">
                    {isAr ? 'لا توجد تعيينات لهذا المورد' : 'No assignments for this resource'}
                  </div>
                ) : (
                  modalAssignments.map((asg) => {
                    const act = actMap.get(asg.activityId);
                    const c = computeAssignmentCost(asg, modalResource, base, rateMap);
                    return (
                      <div key={asg.id} className="flex items-center justify-between gap-2 px-3 py-2">
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-brand me-2">{act?.activityCode}</span>
                          <span className="text-text-secondary truncate">{act ? (isAr ? act.nameAr : act.name) : ''}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 font-mono">
                          <div className="flex items-center gap-1" title={isAr ? 'منحنى توزيع المورد (P6)' : 'Resource Curve (P6)'}>
                            <CurveSparkline curveId={asg.curveId ?? 'linear'} width={44} height={18} />
                            <select
                              data-testid={`asg-curve-${act?.activityCode ?? asg.id}`}
                              value={asg.curveId ?? 'linear'}
                              onChange={(e) =>
                                void upsertAssignment({
                                  ...asg,
                                  curveId: e.target.value as ResourceCurveId,
                                })
                              }
                              className="h-6 px-1 rounded border border-app-border bg-app-surface-alt text-[10.5px] font-sans"
                            >
                              {RESOURCE_CURVES.map((cv) => (
                                <option key={cv.id} value={cv.id}>
                                  {isAr ? cv.labelAr : cv.labelEn}
                                </option>
                              ))}
                            </select>
                          </div>
                          <input
                            type="number"
                            min={0}
                            defaultValue={asg.plannedUnits}
                            onBlur={(e) => {
                              const p = Math.max(0, Number(e.target.value) || 0);
                              void upsertAssignment({ ...asg, plannedUnits: p, remainingUnits: Math.max(0, p - asg.actualUnits) });
                            }}
                            title="Planned Units"
                            className="w-16 h-6 px-1 text-end rounded border border-app-border bg-app-surface-alt"
                          />
                          <input
                            type="number"
                            min={0}
                            defaultValue={asg.actualUnits}
                            onBlur={(e) => {
                              const a = Math.max(0, Number(e.target.value) || 0);
                              void upsertAssignment({ ...asg, actualUnits: a, remainingUnits: Math.max(0, asg.plannedUnits - a) });
                            }}
                            title="Actual Units"
                            className="w-16 h-6 px-1 text-end rounded border border-app-border bg-app-surface-alt text-brand"
                          />
                          <span className="w-24 text-end text-text-muted">{fmtMoney(c.plannedCostBase, base)}</span>
                          <button type="button" onClick={() => void deleteAssignment(asg.id)} className="text-text-muted hover:text-critical cursor-pointer">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <form onSubmit={handleAddAssignment} className="flex flex-wrap gap-2 items-center text-xs">
                <select
                  required
                  value={newActId}
                  onChange={(e) => setNewActId(e.target.value)}
                  className="flex-1 min-w-[200px] h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt"
                >
                  <option value="">{isAr ? 'اختر نشاطًا...' : 'Select activity...'}</option>
                  {activities.filter((a) => a.nodeType === 'task').map((a) => (
                    <option key={a.id} value={a.id}>{a.activityCode} — {isAr ? a.nameAr : a.name}</option>
                  ))}
                </select>
                <input type="number" min={0} value={newPlannedUnits} onChange={(e) => setNewPlannedUnits(Number(e.target.value))} placeholder="Plan" className="w-20 h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono" />
                <input type="number" min={0} value={newActualUnits} onChange={(e) => setNewActualUnits(Number(e.target.value))} placeholder="Act" className="w-20 h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono" />
                <button type="submit" className="h-8 px-3 rounded bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer">
                  {isAr ? 'إضافة تعيين' : 'Assign'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
