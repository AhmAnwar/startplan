import { useEffect, useState } from 'react';
import { Check, Plus, Tags, Trash2, X } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

const SWATCH_COLORS = ['#2563eb', '#dc2626', '#059669', '#d97706', '#7c3aed', '#0891b2', '#64748b'];

export function ActivityCodesModal() {
  const { locale, activityCodesModalOpen, setActivityCodesModalOpen, showToast } = useUIStore();
  const {
    project,
    activities,
    activityCodeTypes,
    activityCodeValues,
    upsertActivityCodeType,
    deleteActivityCodeType,
    upsertActivityCodeValue,
    deleteActivityCodeValue,
    bulkAssignActivityCode,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [selectedTypeId, setSelectedTypeId] = useState<string>('');
  const [newTypeName, setNewTypeName] = useState('');
  const [newTypeNameAr, setNewTypeNameAr] = useState('');
  const [newTypeColor, setNewTypeColor] = useState('#2563eb');

  const [newValCode, setNewValCode] = useState('');
  const [newValName, setNewValName] = useState('');
  const [newValNameAr, setNewValNameAr] = useState('');
  const [newValColor, setNewValColor] = useState('#059669');

  const [assignValueId, setAssignValueId] = useState('');
  const [checkedActIds, setCheckedActIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (activityCodesModalOpen) {
      setSelectedTypeId((prev) =>
        activityCodeTypes.some((t) => t.id === prev) ? prev : (activityCodeTypes[0]?.id ?? ''),
      );
      setCheckedActIds(new Set());
    }
  }, [activityCodesModalOpen, activityCodeTypes]);

  if (!activityCodesModalOpen || !project) return null;

  const activeType = activityCodeTypes.find((t) => t.id === selectedTypeId) ?? activityCodeTypes[0];
  const valuesForType = activeType
    ? activityCodeValues.filter((v) => v.codeTypeId === activeType.id).sort((a, b) => a.order - b.order)
    : [];

  const handleAddType = async () => {
    const name = newTypeName.trim();
    if (!name) return;
    const id = `ct-${Date.now()}`;
    await upsertActivityCodeType({
      id,
      projectId: project.id,
      name,
      nameAr: newTypeNameAr.trim() || name,
      color: newTypeColor,
      order: activityCodeTypes.length + 1,
    });
    setNewTypeName('');
    setNewTypeNameAr('');
    setSelectedTypeId(id);
    showToast(isAr ? 'تمت إضافة نوع الكود' : 'Added activity code type', 'success');
  };

  const handleAddValue = async () => {
    if (!activeType) return;
    const code = newValCode.trim().toUpperCase();
    const name = newValName.trim();
    if (!code || !name) return;
    const id = `cv-${Date.now()}`;
    await upsertActivityCodeValue({
      id,
      projectId: project.id,
      codeTypeId: activeType.id,
      code,
      name,
      nameAr: newValNameAr.trim() || name,
      color: newValColor,
      order: valuesForType.length + 1,
    });
    setNewValCode('');
    setNewValName('');
    setNewValNameAr('');
    setAssignValueId(id);
    showToast(isAr ? 'تمت إضافة قيمة الكود' : 'Added code value', 'success');
  };

  const handleBulkAssign = async () => {
    if (!activeType || checkedActIds.size === 0) return;
    await bulkAssignActivityCode(
      [...checkedActIds],
      activeType.id,
      assignValueId || null,
    );
    showToast(
      isAr
        ? `تم تعيين الكود لـ ${checkedActIds.size} نشاط`
        : `Assigned code to ${checkedActIds.size} activit${checkedActIds.size === 1 ? 'y' : 'ies'}`,
      'success',
    );
    setCheckedActIds(new Set());
  };

  const toggleAct = (id: string) => {
    setCheckedActIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
      onClick={() => setActivityCodesModalOpen(false)}
      data-testid="activity-codes-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[88vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Tags className="h-4 w-4 text-brand" />
            <div>
              <h2 className="text-sm font-bold text-text-primary">
                {isAr ? 'إدارة أكواد الأنشطة (P6 Activity Codes)' : 'Activity Codes Manager'}
              </h2>
              <p className="text-[11px] text-text-muted">
                {isAr
                  ? 'أنشئ تصنيفات الأنشطة وعيّنها جماعياً لاستخدامها في التجميع والفلترة والأعمدة وملفات XER.'
                  : 'Define custom code types/values and bulk-assign them for grouping, filtering, columns, and XER export.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActivityCodesModalOpen(false)}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-text-muted hover:text-text-primary cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[240px_1fr_1fr] divide-y md:divide-y-0 md:divide-x divide-app-border overflow-hidden">
          {/* Column 1: Code Types */}
          <div className="flex flex-col min-h-0 overflow-hidden">
            <div className="px-3 py-2 border-b border-app-border bg-app-surface-alt text-[11px] font-bold text-text-secondary uppercase">
              {isAr ? `أنواع الأكواد (${activityCodeTypes.length})` : `Code Types (${activityCodeTypes.length})`}
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {activityCodeTypes.map((ct) => {
                const active = activeType?.id === ct.id;
                return (
                  <div
                    key={ct.id}
                    data-testid={`code-type-${ct.id}`}
                    className={`flex items-center justify-between gap-1 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
                      active
                        ? 'bg-brand text-white font-semibold'
                        : 'hover:bg-app-surface-alt text-text-primary'
                    }`}
                    onClick={() => {
                      setSelectedTypeId(ct.id);
                      setAssignValueId('');
                    }}
                  >
                    <span className="flex items-center gap-2 min-w-0 truncate">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0 border border-white/40"
                        style={{ backgroundColor: ct.color ?? '#2563eb' }}
                      />
                      <span className="truncate">{isAr ? ct.nameAr : ct.name}</span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteActivityCodeType(ct.id);
                      }}
                      className={`p-0.5 rounded hover:bg-black/15 cursor-pointer ${
                        active ? 'text-white/80' : 'text-text-muted hover:text-critical'
                      }`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="p-2.5 border-t border-app-border bg-app-surface-alt/50 space-y-1.5">
              <input
                value={newTypeName}
                onChange={(e) => setNewTypeName(e.target.value)}
                placeholder={isAr ? 'الاسم بالإنجليزية...' : 'Type name (EN)...'}
                className="w-full h-7 px-2 rounded border border-app-border bg-app-surface text-xs"
              />
              <input
                value={newTypeNameAr}
                onChange={(e) => setNewTypeNameAr(e.target.value)}
                placeholder={isAr ? 'الاسم بالعربية...' : 'Type name (AR)...'}
                className="w-full h-7 px-2 rounded border border-app-border bg-app-surface text-xs"
              />
              <div className="flex items-center justify-between gap-1">
                <div className="flex gap-1">
                  {SWATCH_COLORS.slice(0, 5).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewTypeColor(c)}
                      className={`h-4 w-4 rounded-full cursor-pointer ${newTypeColor === c ? 'ring-2 ring-brand ring-offset-1' : ''}`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => void handleAddType()}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-brand hover:bg-brand-hover text-white text-[11px] font-semibold cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  <span>{isAr ? 'إضافة' : 'Add'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Column 2: Values for Active Code Type */}
          <div className="flex flex-col min-h-0 overflow-hidden">
            <div className="px-3 py-2 border-b border-app-border bg-app-surface-alt text-[11px] font-bold text-text-secondary uppercase">
              {activeType
                ? `${isAr ? 'قيم' : 'Values:'} ${isAr ? activeType.nameAr : activeType.name} (${valuesForType.length})`
                : isAr
                  ? 'اختر نوع كود'
                  : 'Select a Code Type'}
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {valuesForType.map((cv) => (
                <div
                  key={cv.id}
                  data-testid={`code-val-${cv.code}`}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-app-border bg-app-surface text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold text-white shrink-0"
                      style={{ backgroundColor: cv.color ?? '#2563eb' }}
                    >
                      {cv.code}
                    </span>
                    <span className="truncate text-text-primary">{isAr ? cv.nameAr : cv.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteActivityCodeValue(cv.id)}
                    className="p-0.5 text-text-muted hover:text-critical cursor-pointer shrink-0"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
            {activeType && (
              <div className="p-2.5 border-t border-app-border bg-app-surface-alt/50 space-y-1.5">
                <div className="grid grid-cols-3 gap-1.5">
                  <input
                    value={newValCode}
                    data-testid="new-code-val-short"
                    onChange={(e) => setNewValCode(e.target.value)}
                    placeholder={isAr ? 'الرمز' : 'Code'}
                    className="h-7 px-2 rounded border border-app-border bg-app-surface text-xs font-mono uppercase"
                  />
                  <input
                    value={newValName}
                    data-testid="new-code-val-name"
                    onChange={(e) => setNewValName(e.target.value)}
                    placeholder={isAr ? 'الاسم EN' : 'Name EN'}
                    className="h-7 px-2 rounded border border-app-border bg-app-surface text-xs col-span-2"
                  />
                </div>
                <input
                  value={newValNameAr}
                  onChange={(e) => setNewValNameAr(e.target.value)}
                  placeholder={isAr ? 'الاسم بالعربية (اختياري)' : 'Name AR (optional)'}
                  className="w-full h-7 px-2 rounded border border-app-border bg-app-surface text-xs"
                />
                <div className="flex items-center justify-between gap-1">
                  <div className="flex gap-1">
                    {SWATCH_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNewValColor(c)}
                        className={`h-4 w-4 rounded-full cursor-pointer ${newValColor === c ? 'ring-2 ring-brand ring-offset-1' : ''}`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    data-testid="add-code-val-btn"
                    onClick={() => void handleAddValue()}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-brand hover:bg-brand-hover text-white text-[11px] font-semibold cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{isAr ? 'إضافة قيمة' : 'Add Value'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Column 3: Bulk Assignment */}
          <div className="flex flex-col min-h-0 overflow-hidden">
            <div className="px-3 py-2 border-b border-app-border bg-app-surface-alt flex items-center justify-between text-[11px] font-bold text-text-secondary uppercase">
              <span>{isAr ? 'تعيين جماعي للأنشطة' : 'Bulk Assign to Activities'}</span>
              <span className="font-mono text-brand">{checkedActIds.size}</span>
            </div>
            <div className="p-2 border-b border-app-border flex items-center gap-1.5">
              <select
                value={assignValueId}
                data-testid="bulk-assign-select"
                onChange={(e) => setAssignValueId(e.target.value)}
                className="flex-1 h-7 px-2 rounded border border-app-border bg-app-surface text-xs"
              >
                <option value="">{isAr ? '— مسح القيمة (غير مصنّف) —' : '— Clear (Unassigned) —'}</option>
                {valuesForType.map((cv) => (
                  <option key={cv.id} value={cv.id}>
                    {cv.code} — {isAr ? cv.nameAr : cv.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={checkedActIds.size === 0 || !activeType}
                data-testid="bulk-assign-apply-btn"
                onClick={() => void handleBulkAssign()}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-positive hover:opacity-90 disabled:opacity-40 text-white text-[11px] font-semibold cursor-pointer"
              >
                <Check className="h-3 w-3" />
                <span>{isAr ? 'تعيين' : 'Assign'}</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {activities.map((a) => {
                const curValId = activeType ? a.codeValues?.[activeType.id] : undefined;
                const curVal = curValId ? valuesForType.find((v) => v.id === curValId) : undefined;
                const checked = checkedActIds.has(a.id);
                return (
                  <label
                    key={a.id}
                    className={`flex items-center gap-2 px-2 py-1 rounded text-xs cursor-pointer ${
                      checked ? 'bg-brand-soft' : 'hover:bg-app-surface-alt'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAct(a.id)}
                    />
                    <span className="font-mono font-semibold text-text-primary w-12 shrink-0">
                      {a.activityCode}
                    </span>
                    <span className="truncate flex-1 text-text-secondary">
                      {isAr ? a.nameAr : a.name}
                    </span>
                    {curVal && (
                      <span
                        className="px-1.5 py-0.5 rounded font-mono text-[9.5px] font-bold text-white shrink-0"
                        style={{ backgroundColor: curVal.color ?? '#64748b' }}
                      >
                        {curVal.code}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
