import { useEffect, useState } from 'react';
import { Filter, Layers, Plus, RotateCcw, Trash2, X, Zap } from 'lucide-react';
import { SegmentedTabs } from '@/components/common/SegmentedTabs';
import {
  SmartFilterValueInput,
  getDefaultValueForField,
  getFieldInputKind,
} from './SmartFilterValueInput';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import {
  createDefaultFilterConfig,
  createDefaultGroupBy,
  type FilterConfig,
  type FilterOperator,
  type FilterRule,
  type GroupField,
  type GroupRule,
  type QuickFilterPreset,
  type SortRule,
} from '@/types/codes';

type ModalTab = 'group' | 'filters' | 'presets';

const QUICK_PRESETS: Array<{ id: QuickFilterPreset; en: string; ar: string }> = [
  { id: 'all', en: 'All Activities', ar: 'جميع الأنشطة' },
  { id: 'critical', en: 'Critical Path Only', ar: 'المسار الحرج فقط' },
  { id: 'in_progress', en: 'In Progress', ar: 'قيد التنفيذ' },
  { id: 'not_started', en: 'Not Started', ar: 'لم تبدأ بعد' },
  { id: 'completed', en: 'Completed', ar: 'المكتملة' },
  { id: 'delayed_vs_baseline', en: 'Delayed vs Baseline', ar: 'المتأخرة عن خط الأساس' },
  { id: 'negative_float', en: 'Negative Float', ar: 'ذات السماح السالب' },
  { id: 'lookahead_2w', en: '2-Week Lookahead', ar: 'نظرة مستقبلية (أسبوعان)' },
  { id: 'lookahead_4w', en: '4-Week Lookahead', ar: 'نظرة مستقبلية (4 أسابيع)' },
];

export function GroupSortFilterModal() {
  const {
    locale,
    groupFilterModalOpen,
    setGroupFilterModalOpen,
    groupBy,
    sortBy,
    filterConfig,
    hideEmptyWbsWhenFiltered,
    setGroupBy,
    setSortBy,
    setFilterConfig,
    setHideEmptyWbsWhenFiltered,
    showToast,
  } = useUIStore();
  const { activityCodeTypes, activityCodeValues, calendars, wbsNodes } = useProjectStore();
  const isAr = locale === 'ar';
  const smartCtx = { locale, calendars, wbsNodes, activityCodeValues };

  const [tab, setTab] = useState<ModalTab>('group');
  const [draftGroup, setDraftGroup] = useState<GroupRule[]>(groupBy);
  const [draftSort, setDraftSort] = useState<SortRule[]>(sortBy);
  const [draftFilter, setDraftFilter] = useState<FilterConfig>(filterConfig);
  const [draftHideEmptyWbs, setDraftHideEmptyWbs] = useState<boolean>(hideEmptyWbsWhenFiltered);

  useEffect(() => {
    if (groupFilterModalOpen) {
      setDraftGroup(groupBy.length > 0 ? groupBy : createDefaultGroupBy());
      setDraftSort(sortBy);
      setDraftFilter(filterConfig);
      setDraftHideEmptyWbs(hideEmptyWbsWhenFiltered);
    }
  }, [groupFilterModalOpen, groupBy, sortBy, filterConfig, hideEmptyWbsWhenFiltered]);

  if (!groupFilterModalOpen) return null;

  const groupFieldOptions: Array<{ value: GroupField; label: string }> = [
    { value: 'wbs', label: isAr ? 'هيكل تجزئة العمل (WBS)' : 'WBS Hierarchy' },
    { value: 'critical', label: isAr ? 'حالة المسار الحرج' : 'Critical / Non-Critical' },
    { value: 'status', label: isAr ? 'حالة النشاط' : 'Activity Status' },
    { value: 'calendar', label: isAr ? 'التقويم' : 'Calendar' },
    ...activityCodeTypes.map((ct) => ({
      value: `code:${ct.id}` as GroupField,
      label: `${isAr ? 'كود:' : 'Code:'} ${isAr ? ct.nameAr : ct.name}`,
    })),
  ];

  const filterFieldOptions: Array<{ value: string; label: string }> = [
    { value: 'activityCode', label: isAr ? 'رمز النشاط' : 'Activity ID' },
    { value: 'name', label: isAr ? 'اسم النشاط' : 'Activity Name' },
    { value: 'status', label: isAr ? 'الحالة' : 'Status' },
    { value: 'type', label: isAr ? 'نوع النشاط' : 'Activity Type' },
    { value: 'critical', label: isAr ? 'حرج (نعم/لا)' : 'Critical' },
    { value: 'wbs', label: isAr ? 'مرحلة WBS' : 'WBS' },
    { value: 'calendar', label: isAr ? 'التقويم' : 'Calendar' },
    { value: 'constraintType', label: isAr ? 'نوع القيد' : 'Constraint Type' },
    { value: 'duration', label: isAr ? 'المدة (أيام)' : 'Duration (days)' },
    { value: 'totalFloat', label: isAr ? 'السماح الكلي' : 'Total Float' },
    { value: 'physicalPercent', label: isAr ? 'الإنجاز الفعلي %' : 'Physical %' },
    { value: 'budgetedCost', label: isAr ? 'التكلفة المخططة' : 'Budgeted Cost' },
    { value: 'start', label: isAr ? 'تاريخ البداية' : 'Start Date' },
    { value: 'finish', label: isAr ? 'تاريخ النهاية' : 'Finish Date' },
    { value: 'actualStart', label: isAr ? 'البداية الفعلية' : 'Actual Start' },
    { value: 'actualFinish', label: isAr ? 'النهاية الفعلية' : 'Actual Finish' },
    { value: 'baselineStart', label: isAr ? 'بداية خط الأساس' : 'Baseline Start' },
    { value: 'baselineFinish', label: isAr ? 'نهاية خط الأساس' : 'Baseline Finish' },
    ...activityCodeTypes.map((ct) => ({
      value: `code:${ct.id}`,
      label: `${isAr ? 'كود:' : 'Code:'} ${isAr ? ct.nameAr : ct.name}`,
    })),
  ];

  const sortFieldOptions = filterFieldOptions.filter((f) => f.value !== 'status');

  const handleApply = () => {
    setGroupBy(draftGroup.length > 0 ? draftGroup : createDefaultGroupBy());
    setSortBy(draftSort);
    setFilterConfig(draftFilter);
    setHideEmptyWbsWhenFiltered(draftHideEmptyWbs);
    setGroupFilterModalOpen(false);
    showToast(isAr ? 'تم تطبيق إعدادات التجميع والفلترة' : 'Applied Group, Sort & Filter settings', 'success');
  };

  const handleReset = () => {
    setDraftGroup(createDefaultGroupBy());
    setDraftSort([]);
    setDraftFilter(createDefaultFilterConfig());
    setDraftHideEmptyWbs(true);
  };

  const addRule = () => {
    const newRule: FilterRule = {
      id: `flt-${Date.now()}`,
      field: 'critical',
      operator: 'eq',
      value: 'true',
    };
    setDraftFilter((f) => ({ ...f, rules: [...f.rules, newRule] }));
  };

  const updateRule = (id: string, patch: Partial<FilterRule>) => {
    setDraftFilter((f) => ({
      ...f,
      rules: f.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  };

  const removeRule = (id: string) => {
    setDraftFilter((f) => ({ ...f, rules: f.rules.filter((r) => r.id !== id) }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
      onClick={() => setGroupFilterModalOpen(false)}
      data-testid="group-filter-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[86vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-app-border bg-app-surface-alt flex items-center justify-between">
          <h2 className="text-sm font-bold text-text-primary flex items-center gap-2">
            <Layers className="h-4 w-4 text-brand" />
            <span>{isAr ? 'التجميع والفرز والفلترة (P6)' : 'Group, Sort & Filter'}</span>
          </h2>
          <button
            type="button"
            onClick={() => setGroupFilterModalOpen(false)}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-text-muted hover:text-text-primary cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Elevated Segmented Tabs */}
        <div className="px-4 py-2.5 border-b border-app-border bg-app-surface">
          <SegmentedTabs
            fullWidth
            value={tab}
            onChange={setTab}
            ariaLabel={isAr ? 'أقسام التجميع والفلترة' : 'Group, Sort & Filter sections'}
            items={[
              {
                id: 'group',
                label: isAr ? 'التجميع والفرز' : 'Group & Sort',
                icon: <Layers className="h-3.5 w-3.5" />,
                testId: 'gsf-tab-group',
              },
              {
                id: 'filters',
                label: isAr ? 'الفلاتر' : 'Filters',
                icon: <Filter className="h-3.5 w-3.5" />,
                badge: draftFilter.rules.length > 0 ? draftFilter.rules.length : undefined,
                badgeTone: 'brand',
                testId: 'gsf-tab-filters',
              },
              {
                id: 'presets',
                label: isAr ? 'فلاتر سريعة' : 'Quick Presets',
                icon: <Zap className="h-3.5 w-3.5" />,
                testId: 'gsf-tab-presets',
              },
            ]}
          />
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {tab === 'group' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-text-primary">
                    {isAr ? 'مستويات التجميع (حتى 3 مستويات)' : 'Group By Levels (up to 3)'}
                  </span>
                  {draftGroup.length < 3 && (
                    <button
                      type="button"
                      data-testid="add-group-level-btn"
                      onClick={() => {
                        const defaultCode = activityCodeTypes[0]
                          ? (`code:${activityCodeTypes[0].id}` as GroupField)
                          : 'critical';
                        setDraftGroup((prev) => [...prev, { field: defaultCode, direction: 'asc' }]);
                      }}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-brand text-brand hover:bg-brand-soft font-semibold cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{isAr ? 'إضافة مستوى' : 'Add Level'}</span>
                    </button>
                  )}
                </div>

                {draftGroup.map((g, idx) => (
                  <div key={idx} className="flex items-center gap-2 p-2 rounded-lg border border-app-border bg-app-surface-alt">
                    <span className="font-mono text-[10px] font-bold text-text-muted w-12 shrink-0">
                      {isAr ? `مستوى ${idx + 1}` : `Level ${idx + 1}`}
                    </span>
                    <select
                      value={g.field}
                      data-testid={`group-field-${idx}`}
                      onChange={(e) =>
                        setDraftGroup((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, field: e.target.value as GroupField } : row,
                          ),
                        )
                      }
                      className="flex-1 h-8 px-2 rounded border border-app-border bg-app-surface"
                    >
                      {groupFieldOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={g.direction}
                      onChange={(e) =>
                        setDraftGroup((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, direction: e.target.value as 'asc' | 'desc' } : row,
                          ),
                        )
                      }
                      className="h-8 px-2 rounded border border-app-border bg-app-surface"
                    >
                      <option value="asc">{isAr ? 'تصاعدي' : 'ASC'}</option>
                      <option value="desc">{isAr ? 'تنازلي' : 'DESC'}</option>
                    </select>
                    {draftGroup.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setDraftGroup((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-text-muted hover:text-critical cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="space-y-2 pt-2 border-t border-app-border">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-text-primary">
                    {isAr ? 'ترتيب الأنشطة (Sort By)' : 'Sort By'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftSort((prev) => [...prev, { field: 'start', direction: 'asc' }])
                    }
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-app-border bg-app-surface-alt hover:border-brand text-[11px] font-semibold cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{isAr ? 'إضافة فرز' : 'Add Sort'}</span>
                  </button>
                </div>
                {draftSort.length === 0 && (
                  <p className="text-[11px] text-text-muted">
                    {isAr ? 'الترتيب الافتراضي حسب الجدول.' : 'Default schedule order.'}
                  </p>
                )}
                {draftSort.map((s, idx) => (
                  <div key={idx} className="flex items-center gap-2 p-2 rounded-lg border border-app-border bg-app-surface-alt">
                    <select
                      value={s.field}
                      onChange={(e) =>
                        setDraftSort((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, field: e.target.value } : row)),
                        )
                      }
                      className="flex-1 h-8 px-2 rounded border border-app-border bg-app-surface"
                    >
                      {sortFieldOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={s.direction}
                      onChange={(e) =>
                        setDraftSort((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, direction: e.target.value as 'asc' | 'desc' } : row,
                          ),
                        )
                      }
                      className="h-8 px-2 rounded border border-app-border bg-app-surface"
                    >
                      <option value="asc">{isAr ? 'تصاعدي' : 'ASC'}</option>
                      <option value="desc">{isAr ? 'تنازلي' : 'DESC'}</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setDraftSort((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 text-text-muted hover:text-critical cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'filters' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-text-primary">{isAr ? 'منطق الدمج:' : 'Match:'}</span>
                  <div className="inline-flex rounded border border-app-border overflow-hidden">
                    {(['AND', 'OR'] as const).map((l) => (
                      <button
                        key={l}
                        type="button"
                        onClick={() => setDraftFilter((f) => ({ ...f, logic: l }))}
                        className={`h-7 px-3 font-mono font-bold text-[11px] cursor-pointer ${
                          draftFilter.logic === l ? 'bg-brand text-white' : 'bg-app-surface-alt text-text-secondary'
                        }`}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="add-filter-rule-btn"
                  onClick={addRule}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-brand text-brand hover:bg-brand-soft font-semibold cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  <span>{isAr ? 'إضافة شرط' : 'Add Rule'}</span>
                </button>
              </div>

              <label className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-app-border bg-app-surface-alt cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="gsf-hide-empty-wbs-checkbox"
                  checked={draftHideEmptyWbs}
                  onChange={(e) => setDraftHideEmptyWbs(e.target.checked)}
                  className="accent-blue-600 h-3.5 w-3.5"
                />
                <span className="font-medium text-text-primary">
                  {isAr
                    ? 'إخفاء مراحل WBS الفارغة عند تفعيل الفلتر'
                    : 'Hide empty WBS nodes when a filter is active'}
                </span>
              </label>

              {draftFilter.rules.length === 0 ? (
                <div className="text-center py-8 text-text-muted border border-dashed border-app-border rounded-lg">
                  {isAr ? 'لا توجد شروط فلترة مخصصة.' : 'No custom filter rules added.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {draftFilter.rules.map((r, rIdx) => {
                    const kind = getFieldInputKind(r.field);
                    return (
                      <div key={r.id} className="grid grid-cols-[1.2fr_0.9fr_1.2fr_auto] gap-1.5 p-2 rounded-lg border border-app-border bg-app-surface-alt items-center">
                        <select
                          value={r.field}
                          data-testid={`filter-field-${rIdx}`}
                          onChange={(e) => {
                            const nextField = e.target.value;
                            const nextOp: FilterOperator = 'eq';
                            updateRule(r.id, {
                              field: nextField,
                              operator: nextOp,
                              value: getDefaultValueForField(nextField, nextOp, smartCtx),
                            });
                          }}
                          className="h-8 px-1.5 rounded border border-app-border bg-app-surface text-[11px]"
                        >
                          {filterFieldOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

                        <select
                          value={r.operator}
                          data-testid={`filter-op-${rIdx}`}
                          onChange={(e) => {
                            const nextOp = e.target.value as FilterOperator;
                            const nextVal =
                              nextOp === 'empty' || nextOp === 'not_empty'
                                ? ''
                                : nextOp === 'in'
                                  ? Array.isArray(r.value)
                                    ? r.value
                                    : r.value !== ''
                                      ? [String(r.value)]
                                      : getDefaultValueForField(r.field, nextOp, smartCtx)
                                  : Array.isArray(r.value)
                                    ? (r.value[0] ?? getDefaultValueForField(r.field, nextOp, smartCtx))
                                    : r.value;
                            updateRule(r.id, { operator: nextOp, value: nextVal });
                          }}
                          className="h-8 px-1.5 rounded border border-app-border bg-app-surface text-[11px] font-mono"
                        >
                          <option value="eq">=</option>
                          <option value="neq">!=</option>
                          {kind === 'enum' && <option value="in">in (multi)</option>}
                          {kind === 'text' && <option value="contains">contains</option>}
                          {(kind === 'number' || kind === 'date') && (
                            <>
                              <option value="gt">&gt;</option>
                              <option value="gte">&gt;=</option>
                              <option value="lt">&lt;</option>
                              <option value="lte">&lt;=</option>
                            </>
                          )}
                          {kind === 'date' && <option value="within_days">within days</option>}
                          <option value="not_empty">not empty</option>
                          <option value="empty">empty</option>
                        </select>

                        {r.operator === 'empty' || r.operator === 'not_empty' ? (
                          <div className="text-[11px] text-text-muted text-center">—</div>
                        ) : (
                          <SmartFilterValueInput
                            field={r.field}
                            operator={r.operator}
                            value={r.value}
                            ctx={smartCtx}
                            testId={`filter-value-${rIdx}`}
                            onChange={(val) => updateRule(r.id, { value: val })}
                            className="w-full"
                          />
                        )}

                        <button
                          type="button"
                          onClick={() => removeRule(r.id)}
                          className="p-1 text-text-muted hover:text-critical cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'presets' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {QUICK_PRESETS.map((p) => {
                const active = (draftFilter.quickPreset ?? 'all') === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`quick-preset-${p.id}`}
                    onClick={() => setDraftFilter((f) => ({ ...f, quickPreset: p.id }))}
                    className={`p-3 rounded-lg border text-start cursor-pointer transition-colors ${
                      active
                        ? 'border-brand bg-brand text-white font-bold'
                        : 'border-app-border bg-app-surface-alt hover:border-brand text-text-primary'
                    }`}
                  >
                    {isAr ? p.ar : p.en}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-app-border bg-app-surface-alt flex items-center justify-between">
          <button
            type="button"
            data-testid="gsf-reset-btn"
            onClick={handleReset}
            className="inline-flex items-center gap-1 h-8 px-3 rounded-md border border-app-border bg-app-surface hover:border-brand text-xs font-medium text-text-secondary cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{isAr ? 'استعادة WBS الافتراضي' : 'Reset to Default WBS'}</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setGroupFilterModalOpen(false)}
              className="h-8 px-3 rounded-md border border-app-border bg-app-surface text-xs font-medium cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              data-testid="gsf-apply-btn"
              onClick={handleApply}
              className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
            >
              {isAr ? 'تطبيق' : 'Apply'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
