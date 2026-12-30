import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Plus,
  RotateCcw,
  Ruler,
  Trash2,
  X,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { UnitOfMeasure } from '@/utils/unitsOfMeasure';

interface EditableRowProps {
  unit: UnitOfMeasure;
  selected: boolean;
  isAr: boolean;
  onSelect: () => void;
  onCommit: (
    patch: Partial<Pick<UnitOfMeasure, 'abbreviation' | 'nameEn' | 'nameAr'>>,
  ) => { ok: boolean; error?: string };
  onError: (msg: string | null) => void;
}

function EditableUnitRow({
  unit,
  selected,
  isAr,
  onSelect,
  onCommit,
  onError,
}: EditableRowProps) {
  const [abbr, setAbbr] = useState(unit.abbreviation);
  const [nameEn, setNameEn] = useState(unit.nameEn);
  const [nameAr, setNameAr] = useState(unit.nameAr);

  useEffect(() => {
    setAbbr(unit.abbreviation);
    setNameEn(unit.nameEn);
    setNameAr(unit.nameAr);
  }, [unit.abbreviation, unit.nameEn, unit.nameAr]);

  const commitAbbr = () => {
    if (abbr === unit.abbreviation) return;
    const res = onCommit({ abbreviation: abbr });
    if (!res.ok) {
      onError(res.error ?? (isAr ? 'قيمة غير صالحة' : 'Invalid abbreviation'));
      setAbbr(unit.abbreviation);
    } else {
      onError(null);
    }
  };

  const commitNameEn = () => {
    if (nameEn === unit.nameEn) return;
    const res = onCommit({ nameEn });
    if (!res.ok) onError(res.error ?? null);
    else onError(null);
  };

  const commitNameAr = () => {
    if (nameAr === unit.nameAr) return;
    const res = onCommit({ nameAr });
    if (!res.ok) onError(res.error ?? null);
    else onError(null);
  };

  const handleFieldKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    commitFn: () => void,
    resetFn: () => void,
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitFn();
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      resetFn();
      onError(null);
      e.currentTarget.blur();
    }
  };

  return (
    <tr
      data-testid={`uom-row-${unit.abbreviation}`}
      onClick={onSelect}
      className={`cursor-pointer transition-colors ${
        selected
          ? 'bg-brand-soft/70 ring-1 ring-inset ring-brand/40'
          : 'hover:bg-app-surface-alt/70'
      }`}
    >
      <td className="p-1 border-e border-app-border/60 w-28">
        <input
          dir="ltr"
          data-testid={`uom-input-abbr-${unit.abbreviation}`}
          value={abbr}
          onFocus={onSelect}
          onChange={(e) => setAbbr(e.target.value)}
          onBlur={commitAbbr}
          onKeyDown={(e) =>
            handleFieldKeyDown(e, commitAbbr, () => setAbbr(unit.abbreviation))
          }
          aria-label={isAr ? 'اختصار الوحدة' : 'Unit abbreviation'}
          className="w-full h-7 px-2 rounded bg-transparent focus:bg-app-surface border border-transparent focus:border-brand font-mono font-semibold text-xs text-text-primary focus:outline-none"
        />
      </td>
      <td className="p-1 border-e border-app-border/60">
        <input
          dir="ltr"
          value={nameEn}
          onFocus={onSelect}
          onChange={(e) => setNameEn(e.target.value)}
          onBlur={commitNameEn}
          onKeyDown={(e) =>
            handleFieldKeyDown(e, commitNameEn, () => setNameEn(unit.nameEn))
          }
          aria-label={isAr ? 'اسم الوحدة (EN)' : 'Unit name (EN)'}
          className="w-full h-7 px-2 rounded bg-transparent focus:bg-app-surface border border-transparent focus:border-brand text-xs text-text-primary focus:outline-none"
        />
      </td>
      <td className="p-1">
        <input
          dir="rtl"
          value={nameAr}
          onFocus={onSelect}
          onChange={(e) => setNameAr(e.target.value)}
          onBlur={commitNameAr}
          onKeyDown={(e) =>
            handleFieldKeyDown(e, commitNameAr, () => setNameAr(unit.nameAr))
          }
          aria-label={isAr ? 'اسم الوحدة (AR)' : 'Unit name (AR)'}
          className="w-full h-7 px-2 rounded bg-transparent focus:bg-app-surface border border-transparent focus:border-brand text-xs text-text-primary focus:outline-none"
        />
      </td>
    </tr>
  );
}

export function UnitsOfMeasureModal() {
  const {
    locale,
    unitsOfMeasure,
    unitsOfMeasureModalOpen,
    setUnitsOfMeasureModalOpen,
    addUnitOfMeasure,
    updateUnitOfMeasure,
    deleteUnitOfMeasure,
    moveUnitOfMeasure,
    resetUnitsOfMeasure,
    showToast,
  } = useUIStore();
  const { resources } = useProjectStore();
  const isAr = locale === 'ar';

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [newAbbr, setNewAbbr] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [newNameAr, setNewNameAr] = useState('');
  const newAbbrInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!unitsOfMeasureModalOpen) {
      setErrorMsg(null);
      setIsAdding(false);
      setNewAbbr('');
      setNewNameEn('');
      setNewNameAr('');
      return;
    }
    if (!selectedId || !unitsOfMeasure.some((u) => u.id === selectedId)) {
      setSelectedId(unitsOfMeasure[0]?.id ?? null);
    }
  }, [unitsOfMeasureModalOpen, unitsOfMeasure, selectedId]);

  useEffect(() => {
    if (isAdding) {
      requestAnimationFrame(() => newAbbrInputRef.current?.focus());
    }
  }, [isAdding]);

  useEffect(() => {
    if (!unitsOfMeasureModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (isAdding) {
          setIsAdding(false);
          setNewAbbr('');
          setNewNameEn('');
          setNewNameAr('');
          setErrorMsg(null);
        } else {
          setUnitsOfMeasureModalOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [unitsOfMeasureModalOpen, isAdding, setUnitsOfMeasureModalOpen]);

  if (!unitsOfMeasureModalOpen) return null;

  const selectedIndex = selectedId
    ? unitsOfMeasure.findIndex((u) => u.id === selectedId)
    : -1;
  const selectedUnit = selectedIndex >= 0 ? unitsOfMeasure[selectedIndex] : undefined;

  const usedCount = selectedUnit
    ? resources.filter(
        (r) =>
          r.unitLabel.trim().toLowerCase() ===
          selectedUnit.abbreviation.trim().toLowerCase(),
      ).length
    : 0;

  const canDelete = Boolean(selectedUnit) && unitsOfMeasure.length > 1;
  const canShiftUp = selectedIndex > 0;
  const canShiftDown = selectedIndex >= 0 && selectedIndex < unitsOfMeasure.length - 1;

  const handleClose = () => setUnitsOfMeasureModalOpen(false);

  const handleStartAdd = () => {
    setErrorMsg(null);
    setIsAdding(true);
    setNewAbbr('');
    setNewNameEn('');
    setNewNameAr('');
  };

  const handleCancelAdd = () => {
    setIsAdding(false);
    setNewAbbr('');
    setNewNameEn('');
    setNewNameAr('');
    setErrorMsg(null);
  };

  const handleConfirmAdd = () => {
    const res = addUnitOfMeasure({
      abbreviation: newAbbr,
      nameEn: newNameEn,
      nameAr: newNameAr,
    });
    if (!res.ok) {
      setErrorMsg(res.error ?? (isAr ? 'تعذرت الإضافة' : 'Could not add unit'));
      newAbbrInputRef.current?.focus();
      return;
    }
    setErrorMsg(null);
    setIsAdding(false);
    setNewAbbr('');
    setNewNameEn('');
    setNewNameAr('');
    if (res.id) setSelectedId(res.id);
    showToast(isAr ? 'تمت إضافة وحدة القياس' : 'Unit of measure added', 'success');
  };

  const handleDelete = () => {
    if (!selectedUnit || !canDelete) return;
    const nextFallback =
      unitsOfMeasure[selectedIndex + 1]?.id ?? unitsOfMeasure[selectedIndex - 1]?.id ?? null;
    const res = deleteUnitOfMeasure(selectedUnit.id);
    if (!res.ok) {
      setErrorMsg(res.error ?? null);
      return;
    }
    setErrorMsg(null);
    setSelectedId(nextFallback);
    showToast(
      isAr
        ? `تم حذف الوحدة "${selectedUnit.abbreviation}"`
        : `Deleted unit "${selectedUnit.abbreviation}"`,
      'info',
    );
  };

  const handleShift = (dir: 'up' | 'down') => {
    if (!selectedUnit) return;
    if (dir === 'up' && !canShiftUp) return;
    if (dir === 'down' && !canShiftDown) return;
    setErrorMsg(null);
    moveUnitOfMeasure(selectedUnit.id, dir);
  };

  const handleReset = () => {
    resetUnitsOfMeasure();
    setErrorMsg(null);
    setIsAdding(false);
    showToast(
      isAr ? 'تمت استعادة وحدات القياس الافتراضية' : 'Units of measure reset to defaults',
      'info',
    );
  };

  return (
    <div
      data-testid="uom-modal"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-2xl max-h-[min(86vh,620px)] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Fixed Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Ruler className="h-5 w-5 text-brand shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-text-primary truncate">
                {isAr ? 'وحدات القياس (Units of Measure)' : 'Units of Measure'}
              </h2>
              <p className="text-[11px] text-text-muted truncate">
                {isAr
                  ? 'فئات الإدارة — حدد الاختصارات والأسماء المستخدمة في جدول الموارد والاستيراد'
                  : 'Admin Categories — manage unit abbreviations and labels for resources & imports'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="p-1.5 rounded-md hover:bg-app-border text-text-muted hover:text-text-primary cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body: P6-style table + logical-end button stack */}
        <div className="flex-1 min-h-0 overflow-hidden p-4 flex flex-col gap-2.5">
          <div className="flex-1 min-h-0 flex gap-3">
            {/* Compact Table */}
            <div className="flex-1 min-w-0 rounded-lg border border-app-border bg-app-surface overflow-y-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
                  <tr>
                    <th className="py-2 px-2.5 text-start border-e border-app-border/60 w-28">
                      {isAr ? 'الاختصار' : 'Unit Abbreviation'}
                    </th>
                    <th className="py-2 px-2.5 text-start border-e border-app-border/60">
                      {isAr ? 'الاسم (EN)' : 'Unit Name (EN)'}
                    </th>
                    <th className="py-2 px-2.5 text-start">
                      {isAr ? 'الاسم (AR)' : 'Unit Name (AR)'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-app-border">
                  {unitsOfMeasure.map((unit) => (
                    <EditableUnitRow
                      key={unit.id}
                      unit={unit}
                      selected={unit.id === selectedId}
                      isAr={isAr}
                      onSelect={() => {
                        setSelectedId(unit.id);
                        setErrorMsg(null);
                      }}
                      onCommit={(patch) => updateUnitOfMeasure(unit.id, patch)}
                      onError={setErrorMsg}
                    />
                  ))}

                  {isAdding && (
                    <tr className="bg-emerald-500/10" data-testid="uom-new-row">
                      <td className="p-1 border-e border-app-border/60">
                        <input
                          ref={newAbbrInputRef}
                          dir="ltr"
                          data-testid="uom-new-abbr"
                          value={newAbbr}
                          onChange={(e) => {
                            setNewAbbr(e.target.value);
                            if (errorMsg) setErrorMsg(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleConfirmAdd();
                            }
                          }}
                          placeholder="gal"
                          className="w-full h-7 px-2 rounded border border-emerald-500/60 bg-app-surface font-mono font-semibold text-xs focus:outline-none focus:border-brand"
                        />
                      </td>
                      <td className="p-1 border-e border-app-border/60">
                        <input
                          dir="ltr"
                          data-testid="uom-new-en"
                          value={newNameEn}
                          onChange={(e) => setNewNameEn(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleConfirmAdd();
                            }
                          }}
                          placeholder="Gallon"
                          className="w-full h-7 px-2 rounded border border-emerald-500/60 bg-app-surface text-xs focus:outline-none focus:border-brand"
                        />
                      </td>
                      <td className="p-1">
                        <div className="flex items-center gap-1">
                          <input
                            dir="rtl"
                            data-testid="uom-new-ar"
                            value={newNameAr}
                            onChange={(e) => setNewNameAr(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleConfirmAdd();
                              }
                            }}
                            placeholder="جالون"
                            className="flex-1 min-w-0 h-7 px-2 rounded border border-emerald-500/60 bg-app-surface text-xs focus:outline-none focus:border-brand"
                          />
                          <button
                            type="button"
                            data-testid="uom-confirm-add"
                            onClick={handleConfirmAdd}
                            title={isAr ? 'حفظ الوحدة الجديدة' : 'Save new unit'}
                            className="h-7 w-7 shrink-0 inline-flex items-center justify-center rounded bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-testid="uom-cancel-add"
                            onClick={handleCancelAdd}
                            title={isAr ? 'إلغاء' : 'Cancel'}
                            className="h-7 w-7 shrink-0 inline-flex items-center justify-center rounded border border-app-border-strong bg-app-surface hover:bg-app-border/50 text-text-muted cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Logical-End Vertical P6 Action Stack */}
            <div className="shrink-0 w-28 flex flex-col gap-1.5 text-xs">
              <button
                type="button"
                data-testid="uom-add-btn"
                onClick={handleStartAdd}
                disabled={isAdding}
                className="h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-md border border-brand/40 bg-brand-soft hover:bg-brand hover:text-white text-brand font-semibold disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>{isAr ? 'إضافة' : 'Add'}</span>
              </button>
              <button
                type="button"
                data-testid="uom-delete-btn"
                onClick={handleDelete}
                disabled={!canDelete}
                className="h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-md border border-app-border-strong bg-app-surface-alt hover:border-critical hover:text-critical text-text-primary font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>{isAr ? 'حذف' : 'Delete'}</span>
              </button>

              <div className="h-px bg-app-border my-1" />

              <button
                type="button"
                data-testid="uom-shift-up-btn"
                onClick={() => handleShift('up')}
                disabled={!canShiftUp}
                className="h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-md border border-app-border-strong bg-app-surface-alt hover:border-brand hover:text-brand text-text-primary font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <ArrowUp className="h-3.5 w-3.5 shrink-0" />
                <span>{isAr ? 'لأعلى' : 'Shift up'}</span>
              </button>
              <button
                type="button"
                data-testid="uom-shift-down-btn"
                onClick={() => handleShift('down')}
                disabled={!canShiftDown}
                className="h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-md border border-app-border-strong bg-app-surface-alt hover:border-brand hover:text-brand text-text-primary font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <ArrowDown className="h-3.5 w-3.5 shrink-0" />
                <span>{isAr ? 'لأسفل' : 'Shift down'}</span>
              </button>
            </div>
          </div>

          {/* Inline Validation Error */}
          {errorMsg && (
            <div
              data-testid="uom-validation-error"
              className="shrink-0 flex items-center gap-2 rounded-lg border border-critical/40 bg-critical-soft px-3 py-1.5 text-xs text-critical font-medium"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Non-blocking In-Use Warning */}
          {!errorMsg && selectedUnit && usedCount > 0 && (
            <div
              data-testid="uom-in-use-note"
              className="shrink-0 flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-300"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {isAr
                  ? `الوحدة "${selectedUnit.abbreviation}" مستخدمة حالياً في ${usedCount} مورد — عند حذفها تحتفظ الموارد الحالية بوصفها النصي.`
                  : `"${selectedUnit.abbreviation}" is currently used by ${usedCount} resource(s) — deleting it keeps existing resources' current text label.`}
              </span>
            </div>
          )}
        </div>

        {/* Fixed Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-app-border bg-app-surface-alt flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            data-testid="uom-reset-btn"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-text-muted hover:text-text-primary hover:bg-app-border/40 font-medium cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{isAr ? 'استعادة الافتراضي' : 'Reset Defaults'}</span>
          </button>
          <button
            type="button"
            data-testid="uom-close-btn"
            onClick={handleClose}
            className="h-8 px-4 rounded-md border border-app-border-strong bg-app-surface hover:border-brand hover:text-brand text-text-primary font-semibold cursor-pointer"
          >
            {isAr ? 'إغلاق' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
}
