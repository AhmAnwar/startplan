import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Play, Plus, Trash2, Wand2, X } from 'lucide-react';
import { SmartFilterValueInput, getDefaultValueForField } from './SmartFilterValueInput';
import {
  previewGlobalChange,
  type GlobalChangeAction,
  type GlobalChangeActionKind,
  type GlobalChangeCondition,
  type GlobalChangeMathOp,
  type GlobalChangeOperator,
  type GlobalChangePreview,
  type GlobalChangeRule,
  type GlobalChangeScope,
} from '@/engine/globalChange';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

const ACT_FIELDS = [
  { value: 'status', en: 'Status', ar: 'الحالة' },
  { value: 'nodeType', en: 'Type', ar: 'النوع' },
  { value: 'calendarId', en: 'Calendar ID', ar: 'التقويم' },
  { value: 'isCritical', en: 'Critical (true/false)', ar: 'حرج' },
  { value: 'totalFloat', en: 'Total Float (d)', ar: 'السماح الكلي' },
  { value: 'durationDays', en: 'Duration (d)', ar: 'المدة' },
  { value: 'physicalPercentComplete', en: 'Physical %', ar: 'الإنجاز الفعلي %' },
  { value: 'priority', en: 'Priority', ar: 'الأولوية' },
  { value: 'constraintType', en: 'Constraint Type', ar: 'نوع القيد' },
  { value: 'name', en: 'Name (EN)', ar: 'الاسم (EN)' },
  { value: 'nameAr', en: 'Name (AR)', ar: 'الاسم (AR)' },
  { value: 'activityCode', en: 'Activity ID', ar: 'رمز النشاط' },
];

const ASG_FIELDS = [
  { value: 'curveId', en: 'Resource Curve', ar: 'منحنى المورد' },
  { value: 'plannedUnits', en: 'Planned Units', ar: 'الوحدات المخططة' },
  { value: 'actualUnits', en: 'Actual Units', ar: 'الوحدات الفعلية' },
  { value: 'remainingUnits', en: 'Remaining Units', ar: 'الوحدات المتبقية' },
];

const OPERATORS: GlobalChangeOperator[] = [
  'eq', 'neq', 'contains', 'gt', 'gte', 'lt', 'lte', 'empty', 'not_empty',
];

export function GlobalChangeModal() {
  const { locale, globalChangeOpen, setGlobalChangeOpen, showToast } = useUIStore();
  const {
    activities,
    assignments,
    activityCodeTypes,
    calendars,
    wbsNodes,
    schedule,
    activityCodeValues,
    applyGlobalChangeCommit,
  } = useProjectStore();
  const isAr = locale === 'ar';
  const smartCtx = { locale, calendars, wbsNodes, activityCodeValues };

  const [scope, setScope] = useState<GlobalChangeScope>('activities');
  const [logic, setLogic] = useState<'AND' | 'OR'>('AND');
  const [conditions, setConditions] = useState<GlobalChangeCondition[]>([
    { id: 'c1', field: 'isCritical', operator: 'eq', value: 'false' },
  ]);
  const [thenActions, setThenActions] = useState<GlobalChangeAction[]>([
    { id: 't1', kind: 'math', targetField: 'priority', mathOp: 'add', value: '5' },
  ]);
  const [elseActions, setElseActions] = useState<GlobalChangeAction[]>([]);
  const [preview, setPreview] = useState<GlobalChangePreview | null>(null);

  if (!globalChangeOpen || !schedule?.ok) return null;

  const codeFieldOpts = activityCodeTypes.map((ct) => ({
    value: `code:${ct.id}`,
    en: `Code: ${ct.name}`,
    ar: `كود: ${ct.nameAr}`,
  }));
  const allFields =
    scope === 'activities'
      ? [...ACT_FIELDS, ...codeFieldOpts]
      : [...ASG_FIELDS, ...codeFieldOpts];

  const handlePreview = () => {
    const rule: GlobalChangeRule = { scope, logic, conditions, thenActions, elseActions };
    const result = previewGlobalChange(rule, {
      activities,
      assignments,
      schedule,
      codeValues: activityCodeValues,
    });
    setPreview(result);
  };

  const handleCommit = async () => {
    if (!preview || preview.errors.length > 0 || preview.diffs.length === 0) return;
    await applyGlobalChangeCommit(preview.nextActivities, preview.nextAssignments);
    showToast(
      isAr
        ? `تم تطبيق التعديل الشامل على ${preview.affectedCount} عنصر (يدعم التراجع Undo)`
        : `Applied Global Change to ${preview.affectedCount} row(s) — Undo supported`,
      'success',
    );
    setPreview(null);
    setGlobalChangeOpen(false);
  };

  const applyPreset = (presetId: 'buffer_noncrit' | 'mep_priority' | 'reset_constraints') => {
    setPreview(null);
    setScope('activities');
    setLogic('AND');
    setElseActions([]);
    if (presetId === 'buffer_noncrit') {
      setConditions([{ id: 'c1', field: 'isCritical', operator: 'eq', value: 'false' }]);
      setThenActions([{ id: 't1', kind: 'math', targetField: 'durationDays', mathOp: 'multiply', value: '1.1' }]);
    } else if (presetId === 'mep_priority') {
      setConditions([{ id: 'c1', field: 'code:ct-disc', operator: 'eq', value: 'MEP' }]);
      setThenActions([{ id: 't1', kind: 'math', targetField: 'priority', mathOp: 'add', value: '5' }]);
    } else {
      setConditions([{ id: 'c1', field: 'constraintType', operator: 'neq', value: 'ASAP' }]);
      setThenActions([{ id: 't1', kind: 'set_value', targetField: 'constraintType', value: 'ASAP' }]);
    }
  };

  const site6DayCal = calendars.find((c) => c.workingDays.filter(Boolean).length === 6);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={() => setGlobalChangeOpen(false)}
      data-testid="global-change-modal"
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm text-text-primary">
            <Wand2 className="h-4 w-4 text-brand" />
            <span>{isAr ? 'التعديل الشامل (Global Change — IF / THEN / ELSE)' : 'Global Change (IF → THEN → ELSE)'}</span>
          </div>
          <button
            type="button"
            onClick={() => setGlobalChangeOpen(false)}
            className="p-1 rounded hover:bg-app-border text-text-muted cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Scope & Starter Shortcuts */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-md border border-app-border overflow-hidden h-8">
              {(['activities', 'assignments'] as const).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => {
                    setScope(sc);
                    setPreview(null);
                  }}
                  className={`px-3 font-semibold cursor-pointer ${
                    scope === sc ? 'bg-brand text-white' : 'bg-app-surface-alt text-text-secondary'
                  }`}
                >
                  {sc === 'activities'
                    ? isAr ? 'الأنشطة' : 'Activities'
                    : isAr ? 'تعيينات الموارد' : 'Assignments'}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyPreset('buffer_noncrit')}
                className="h-7 px-2 rounded border border-app-border bg-app-surface-alt hover:border-brand text-[11px] cursor-pointer"
              >
                {isAr ? '+10% للمدة غير الحرجة' : '+10% Non-Critical Buffer'}
              </button>
              <button
                type="button"
                data-testid="gc-preset-mep"
                onClick={() => applyPreset('mep_priority')}
                className="h-7 px-2 rounded border border-app-border bg-app-surface-alt hover:border-brand text-[11px] cursor-pointer"
              >
                {isAr ? 'أولوية MEP +5' : 'MEP Priority +5'}
              </button>
              {site6DayCal && (
                <button
                  type="button"
                  onClick={() => {
                    setPreview(null);
                    setScope('activities');
                    setConditions([{ id: 'c1', field: 'code:ct-disc', operator: 'eq', value: 'MEP' }]);
                    setThenActions([{ id: 't1', kind: 'set_value', targetField: 'calendarId', value: site6DayCal.id }]);
                    setElseActions([]);
                  }}
                  className="h-7 px-2 rounded border border-app-border bg-app-surface-alt hover:border-brand text-[11px] cursor-pointer"
                >
                  {isAr ? 'MEP ← تقويم 6 أيام' : 'MEP → 6-Day Cal'}
                </button>
              )}
              <button
                type="button"
                onClick={() => applyPreset('reset_constraints')}
                className="h-7 px-2 rounded border border-app-border bg-app-surface-alt hover:border-brand text-[11px] cursor-pointer"
              >
                {isAr ? 'إعادة القيود إلى ASAP' : 'Reset Constraints → ASAP'}
              </button>
            </div>
          </div>

          {/* IF Conditions */}
          <div className="rounded-lg border border-app-border p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-text-primary">
                <span className="px-2 py-0.5 rounded bg-brand/15 text-brand font-mono">IF</span>
                <select
                  value={logic}
                  onChange={(e) => {
                    setLogic(e.target.value as 'AND' | 'OR');
                    setPreview(null);
                  }}
                  className="h-6 px-1.5 rounded border border-app-border bg-app-surface-alt font-mono text-[11px]"
                >
                  <option value="AND">AND</option>
                  <option value="OR">OR</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => {
                  setConditions((c) => [...c, { id: `c-${Date.now()}`, field: allFields[0]!.value, operator: 'eq', value: '' }]);
                  setPreview(null);
                }}
                className="inline-flex items-center gap-1 h-6 px-2 rounded bg-app-surface-alt border border-app-border hover:border-brand cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>{isAr ? 'شرط' : 'Condition'}</span>
              </button>
            </div>
            {conditions.map((cond, idx) => (
              <div key={cond.id} className="flex flex-wrap gap-2 items-center">
                <select
                  value={cond.field}
                  data-testid={`gc-cond-field-${idx}`}
                  onChange={(e) => {
                    const nextField = e.target.value;
                    const nextVal = getDefaultValueForField(nextField, 'eq', smartCtx);
                    setConditions((list) =>
                      list.map((x, i) =>
                        i === idx
                          ? { ...x, field: nextField, operator: 'eq', value: Array.isArray(nextVal) ? (nextVal[0] ?? '') : nextVal }
                          : x,
                      ),
                    );
                    setPreview(null);
                  }}
                  className="h-8 px-2 rounded border border-app-border-strong bg-app-surface min-w-[150px]"
                >
                  {allFields.map((f) => (
                    <option key={f.value} value={f.value}>{isAr ? f.ar : f.en}</option>
                  ))}
                </select>
                <select
                  value={cond.operator}
                  data-testid={`gc-cond-op-${idx}`}
                  onChange={(e) => {
                    const nextOp = e.target.value as GlobalChangeOperator;
                    setConditions((list) =>
                      list.map((x, i) =>
                        i === idx
                          ? { ...x, operator: nextOp, value: nextOp === 'empty' || nextOp === 'not_empty' ? '' : x.value }
                          : x,
                      ),
                    );
                    setPreview(null);
                  }}
                  className="h-8 px-2 rounded border border-app-border-strong bg-app-surface font-mono"
                >
                  {OPERATORS.map((op) => (
                    <option key={op} value={op}>{op}</option>
                  ))}
                </select>
                {cond.operator !== 'empty' && cond.operator !== 'not_empty' && (
                  <SmartFilterValueInput
                    field={cond.field}
                    operator={cond.operator}
                    value={cond.value}
                    ctx={smartCtx}
                    testId={`gc-cond-value-${idx}`}
                    onChange={(val) => {
                      setConditions((list) =>
                        list.map((x, i) =>
                          i === idx ? { ...x, value: Array.isArray(val) ? (val[0] ?? '') : val } : x,
                        ),
                      );
                      setPreview(null);
                    }}
                    className="flex-1 min-w-[140px]"
                  />
                )}
                <button
                  type="button"
                  onClick={() => {
                    setConditions((list) => list.filter((_, i) => i !== idx));
                    setPreview(null);
                  }}
                  className="p-1.5 text-text-muted hover:text-critical cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* THEN Actions */}
          <ActionEditorBlock
            badge="THEN"
            badgeClass="bg-positive/15 text-positive"
            actions={thenActions}
            allFields={allFields}
            isAr={isAr}
            onChange={(next) => {
              setThenActions(next);
              setPreview(null);
            }}
          />

          {/* ELSE Actions (optional) */}
          <ActionEditorBlock
            badge="ELSE"
            badgeClass="bg-amber-500/15 text-amber-600 dark:text-amber-400"
            actions={elseActions}
            allFields={allFields}
            isAr={isAr}
            onChange={(next) => {
              setElseActions(next);
              setPreview(null);
            }}
          />

          {/* Buttons */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              data-testid="gc-preview-btn"
              onClick={handlePreview}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{isAr ? 'معاينة التغييرات' : 'Preview Changes'}</span>
            </button>
            <button
              type="button"
              data-testid="gc-commit-btn"
              disabled={!preview || preview.errors.length > 0 || preview.diffs.length === 0}
              onClick={() => void handleCommit()}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-positive hover:opacity-90 text-white font-semibold cursor-pointer disabled:opacity-40"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{isAr ? 'تطبيق التعديلات' : 'Commit Changes'}</span>
            </button>
          </div>

          {/* Preview Results */}
          {preview && (
            <div className="space-y-2 pt-2 border-t border-app-border" data-testid="gc-preview-results">
              {preview.errors.map((err, i) => (
                <div key={i} className="text-critical font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>{err}</span>
                </div>
              ))}
              {preview.warnings.length > 0 && (
                <div className="text-amber-600 dark:text-amber-400 text-[11px]">
                  {preview.warnings.slice(0, 3).join(' · ')}
                </div>
              )}
              <div className="font-bold text-text-primary">
                {isAr
                  ? `العناصر المتأثرة: ${preview.affectedCount} (${preview.diffs.length} تعديل)`
                  : `Affected rows: ${preview.affectedCount} (${preview.diffs.length} change(s))`}
              </div>
              {preview.diffs.length > 0 && (
                <div className="max-h-56 overflow-auto rounded-lg border border-app-border">
                  <table className="w-full text-[11px] border-collapse">
                    <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted">
                      <tr>
                        <th className="py-1.5 px-2.5 text-start">ID</th>
                        <th className="py-1.5 px-2.5 text-start">{isAr ? 'الاسم' : 'Name'}</th>
                        <th className="py-1.5 px-2 px-2 text-center">Branch</th>
                        <th className="py-1.5 px-2.5 text-start">{isAr ? 'الحقل' : 'Field'}</th>
                        <th className="py-1.5 px-2.5 text-end">{isAr ? 'القديم' : 'Old'}</th>
                        <th className="py-1.5 px-2.5 text-end">{isAr ? 'الجديد' : 'New'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-app-border">
                      {preview.diffs.map((d, i) => (
                        <tr key={`${d.rowId}-${d.field}-${i}`}>
                          <td className="py-1 px-2.5 font-mono font-semibold">{d.code}</td>
                          <td className="py-1 px-2.5 truncate max-w-[180px]">{d.name}</td>
                          <td className="py-1 px-2 text-center font-mono text-[10px]">{d.branch}</td>
                          <td className="py-1 px-2.5 font-mono text-text-muted">{d.field}</td>
                          <td dir="ltr" className="py-1 px-2.5 text-end font-mono text-text-muted">{d.oldValue}</td>
                          <td dir="ltr" className="py-1 px-2.5 text-end font-mono font-bold text-positive">{d.newValue}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ActionEditorBlock({
  badge,
  badgeClass,
  actions,
  allFields,
  isAr,
  onChange,
}: {
  badge: 'THEN' | 'ELSE';
  badgeClass: string;
  actions: GlobalChangeAction[];
  allFields: Array<{ value: string; en: string; ar: string }>;
  isAr: boolean;
  onChange: (next: GlobalChangeAction[]) => void;
}) {
  return (
    <div className="rounded-lg border border-app-border p-3 space-y-2">
      <div className="flex items-center justify-between">
        <span className={`px-2 py-0.5 rounded font-mono font-bold ${badgeClass}`}>{badge}</span>
        <button
          type="button"
          onClick={() =>
            onChange([
              ...actions,
              { id: `${badge}-${Date.now()}`, kind: 'set_value', targetField: allFields[0]!.value, value: '' },
            ])
          }
          className="inline-flex items-center gap-1 h-6 px-2 rounded bg-app-surface-alt border border-app-border hover:border-brand cursor-pointer"
        >
          <Plus className="h-3 w-3" />
          <span>{isAr ? 'إجراء' : 'Action'}</span>
        </button>
      </div>
      {actions.length === 0 ? (
        <div className="text-[11px] text-text-muted">
          {badge === 'ELSE' ? (isAr ? 'اختياري — لا توجد إجراءات بديلة' : 'Optional — no ELSE actions') : (isAr ? 'أضف إجراءً واحداً على الأقل' : 'Add at least one action')}
        </div>
      ) : (
        actions.map((act, idx) => (
          <div key={act.id} className="flex flex-wrap gap-2 items-center">
            <select
              value={act.targetField}
              onChange={(e) => onChange(actions.map((x, i) => (i === idx ? { ...x, targetField: e.target.value } : x)))}
              className="h-8 px-2 rounded border border-app-border-strong bg-app-bg min-w-[140px]"
            >
              {allFields.map((f) => (
                <option key={f.value} value={f.value}>{isAr ? f.ar : f.en}</option>
              ))}
            </select>
            <select
              value={act.kind}
              onChange={(e) => onChange(actions.map((x, i) => (i === idx ? { ...x, kind: e.target.value as GlobalChangeActionKind } : x)))}
              className="h-8 px-2 rounded border border-app-border-strong bg-app-bg font-mono"
            >
              <option value="set_value">set</option>
              <option value="math">math</option>
              <option value="copy_field">copy</option>
              <option value="prefix_suffix">affix</option>
              <option value="clear">clear</option>
            </select>
            {act.kind === 'math' && (
              <select
                value={act.mathOp ?? 'add'}
                onChange={(e) => onChange(actions.map((x, i) => (i === idx ? { ...x, mathOp: e.target.value as GlobalChangeMathOp } : x)))}
                className="h-8 px-2 rounded border border-app-border-strong bg-app-bg font-mono"
              >
                <option value="add">+</option>
                <option value="subtract">−</option>
                <option value="multiply">×</option>
                <option value="divide">÷</option>
              </select>
            )}
            {act.kind === 'copy_field' && (
              <select
                value={act.sourceField ?? allFields[0]!.value}
                onChange={(e) => onChange(actions.map((x, i) => (i === idx ? { ...x, sourceField: e.target.value } : x)))}
                className="h-8 px-2 rounded border border-app-border-strong bg-app-bg"
              >
                {allFields.map((f) => (
                  <option key={f.value} value={f.value}>{isAr ? f.ar : f.en}</option>
                ))}
              </select>
            )}
            {act.kind !== 'clear' && act.kind !== 'copy_field' && (
              <input
                value={act.value}
                onChange={(e) => onChange(actions.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)))}
                placeholder={isAr ? 'القيمة...' : 'Value...'}
                className="flex-1 min-w-[100px] h-8 px-2 rounded border border-app-border-strong bg-app-bg font-mono"
              />
            )}
            <button
              type="button"
              onClick={() => onChange(actions.filter((_, i) => i !== idx))}
              className="p-1.5 text-text-muted hover:text-critical cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))
      )}
    </div>
  );
}
