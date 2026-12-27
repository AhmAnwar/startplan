import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  GripVertical,
  Lock,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  WBS_COLUMN_DEFS,
  WBS_COLUMN_GROUP_LABELS,
  WBS_COLUMN_PRESETS,
  buildColumnConfigFromPreset,
  getColumnDef,
  getDefaultColumnConfig,
  normalizeColumnConfig,
  type WbsColumnGroup,
  type WbsColumnId,
  type WbsColumnState,
} from '@/engine/columnDefs';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

const GROUP_ORDER: WbsColumnGroup[] = [
  'identity',
  'durations',
  'dates',
  'baseline',
  'status',
  'logic',
  'costs',
  'codes',
];

export function ColumnChooserModal() {
  const {
    locale,
    columnChooserOpen,
    setColumnChooserOpen,
    columnConfig,
    setColumnConfig,
    showToast,
  } = useUIStore();
  const { activityCodeTypes } = useProjectStore();
  const isAr = locale === 'ar';

  const [draft, setDraft] = useState<WbsColumnState[]>(() =>
    normalizeColumnConfig(columnConfig, activityCodeTypes),
  );
  const [search, setSearch] = useState('');
  const [selectedAvailable, setSelectedAvailable] = useState<WbsColumnId | null>(null);
  const [selectedVisible, setSelectedVisible] = useState<WbsColumnId | null>(null);
  const [dragId, setDragId] = useState<WbsColumnId | null>(null);

  useEffect(() => {
    if (columnChooserOpen) {
      setDraft(normalizeColumnConfig(columnConfig, activityCodeTypes));
      setSearch('');
      setSelectedAvailable(null);
      setSelectedVisible(null);
    }
  }, [columnChooserOpen, columnConfig, activityCodeTypes]);

  const q = search.trim().toLowerCase();

  const visibleList = useMemo(() => draft.filter((c) => c.visible), [draft]);
  const hiddenList = useMemo(() => {
    const filtered = draft.filter((c) => !c.visible && Boolean(getColumnDef(c.id, activityCodeTypes)));
    if (!q) return filtered;
    return filtered.filter((c) => {
      const def = getColumnDef(c.id, activityCodeTypes);
      if (!def) return false;
      return (
        def.labelEn.toLowerCase().includes(q) ||
        def.labelAr.toLowerCase().includes(q) ||
        def.id.toLowerCase().includes(q)
      );
    });
  }, [draft, q, activityCodeTypes]);

  const groupedHidden = useMemo(() => {
    const map = new Map<WbsColumnGroup, WbsColumnState[]>();
    for (const c of hiddenList) {
      const def = getColumnDef(c.id, activityCodeTypes);
      if (!def) continue;
      const g = def.group;
      const list = map.get(g);
      if (list) list.push(c);
      else map.set(g, [c]);
    }
    return map;
  }, [hiddenList, activityCodeTypes]);

  if (!columnChooserOpen) return null;

  const moveToVisible = (id: WbsColumnId) => {
    setDraft((prev) => {
      const target = prev.find((c) => c.id === id);
      if (!target || target.visible) return prev;
      const visible = prev.filter((c) => c.visible);
      const hidden = prev.filter((c) => !c.visible && c.id !== id);
      return [...visible, { ...target, visible: true }, ...hidden];
    });
    setSelectedAvailable(null);
    setSelectedVisible(id);
  };

  const moveToHidden = (id: WbsColumnId) => {
    const def = getColumnDef(id, activityCodeTypes);
    if (def?.locked) return;
    setDraft((prev) => {
      const target = prev.find((c) => c.id === id);
      if (!target || !target.visible) return prev;
      const visible = prev.filter((c) => c.visible && c.id !== id);
      const hidden = prev.filter((c) => !c.visible);
      return [...visible, { ...target, visible: false }, ...hidden];
    });
    setSelectedVisible(null);
    setSelectedAvailable(id);
  };

  const moveVisibleBy = (id: WbsColumnId, delta: -1 | 1) => {
    setDraft((prev) => {
      const visible = prev.filter((c) => c.visible);
      const hidden = prev.filter((c) => !c.visible);
      const idx = visible.findIndex((c) => c.id === id);
      if (idx === -1) return prev;
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= visible.length) return prev;
      const copy = [...visible];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item!);
      return [...copy, ...hidden];
    });
  };

  const reorderVisible = (fromId: WbsColumnId, toId: WbsColumnId) => {
    if (fromId === toId) return;
    setDraft((prev) => {
      const visible = prev.filter((c) => c.visible);
      const hidden = prev.filter((c) => !c.visible);
      const fromIdx = visible.findIndex((c) => c.id === fromId);
      const toIdx = visible.findIndex((c) => c.id === toId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const copy = [...visible];
      const [item] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, item!);
      return [...copy, ...hidden];
    });
  };

  const handleApply = () => {
    setColumnConfig(draft);
    setColumnChooserOpen(false);
    showToast(
      isAr
        ? `تم تحديث الأعمدة (${visibleList.length} عمود ظاهر)`
        : `Columns updated (${visibleList.length} visible)`,
      'success',
    );
  };

  const AddIcon = isAr ? ArrowLeft : ArrowRight;
  const RemoveIcon = isAr ? ArrowRight : ArrowLeft;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
      onClick={() => setColumnChooserOpen(false)}
      data-testid="column-chooser-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-text-primary">
              {isAr ? 'تخصيص أعمدة الجدول (P6 Column Chooser)' : 'Customize WBS Columns'}
            </h2>
            <p className="text-[11px] text-text-muted mt-0.5">
              {isAr
                ? `اختر وأعد ترتيب الأعمدة (${visibleList.length} / ${WBS_COLUMN_DEFS.length} ظاهر) — تُزامَن تلقائياً مع طباعة PDF`
                : `Choose & reorder columns (${visibleList.length} / ${WBS_COLUMN_DEFS.length} visible) — synced automatically with PDF export`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setColumnChooserOpen(false)}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-text-muted hover:text-text-primary hover:bg-app-border/50 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Presets Bar */}
        <div className="px-4 py-2 border-b border-app-border bg-app-surface flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-text-muted me-1">
            {isAr ? 'قوالب سريعة:' : 'Presets:'}
          </span>
          {WBS_COLUMN_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              data-testid={`col-preset-${p.id}`}
              onClick={() => setDraft(buildColumnConfigFromPreset(p.id))}
              className="h-6 px-2.5 rounded-full text-[11px] font-medium border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand cursor-pointer transition-colors"
            >
              {isAr ? p.labelAr : p.labelEn}
            </button>
          ))}
          <button
            type="button"
            data-testid="col-reset-btn"
            onClick={() => setDraft(getDefaultColumnConfig())}
            className="ms-auto inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium text-text-secondary hover:text-brand hover:bg-brand-soft cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{isAr ? 'استعادة الافتراضي' : 'Reset Default'}</span>
          </button>
        </div>

        {/* Two-Pane Body */}
        <div className="flex-1 min-h-0 p-4 grid grid-cols-[1fr_auto_1fr] gap-3 overflow-hidden">
          {/* Available Columns */}
          <div className="flex flex-col min-h-0 rounded-lg border border-app-border bg-app-surface-alt/40 overflow-hidden">
            <div className="p-2 border-b border-app-border bg-app-surface-alt flex flex-col gap-1.5">
              <div className="text-[11px] font-bold text-text-secondary uppercase tracking-wide flex items-center justify-between">
                <span>{isAr ? 'الأعمدة المتاحة' : 'Available Columns'}</span>
                <span className="font-mono text-text-muted">{hiddenList.length}</span>
              </div>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-text-muted absolute top-1/2 -translate-y-1/2 start-2 pointer-events-none" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  data-testid="col-search-input"
                  placeholder={isAr ? 'بحث في الأعمدة...' : 'Search columns...'}
                  className="w-full h-7 ps-7 pe-2 rounded-md border border-app-border bg-app-surface text-xs text-text-primary focus:outline-none focus:border-brand"
                />
              </div>
            </div>
            <div className="flex-1 min-h-[240px] max-h-[380px] overflow-y-auto p-1.5 space-y-2">
              {GROUP_ORDER.map((group) => {
                const items = groupedHidden.get(group);
                if (!items || items.length === 0) return null;
                return (
                  <div key={group}>
                    <div className="px-2 py-0.5 text-[10px] font-bold text-text-muted uppercase">
                      {isAr ? WBS_COLUMN_GROUP_LABELS[group].ar : WBS_COLUMN_GROUP_LABELS[group].en}
                    </div>
                    <div className="space-y-0.5 mt-0.5">
                      {items.map((col) => {
                        const def = getColumnDef(col.id, activityCodeTypes);
                        if (!def) return null;
                        const active = selectedAvailable === col.id;
                        return (
                          <button
                            key={col.id}
                            type="button"
                            data-testid={`col-avail-${col.id}`}
                            onClick={() => setSelectedAvailable(col.id)}
                            onDoubleClick={() => moveToVisible(col.id)}
                            className={`w-full px-2.5 py-1.5 rounded text-start text-xs flex items-center justify-between cursor-pointer transition-colors ${
                              active
                                ? 'bg-brand text-white'
                                : 'hover:bg-app-border/50 text-text-primary'
                            }`}
                          >
                            <span className="truncate">{isAr ? def.labelAr : def.labelEn}</span>
                            <span
                              className={`text-[10px] font-mono ${
                                active ? 'text-white/80' : 'text-text-muted'
                              }`}
                            >
                              {col.width}px
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {hiddenList.length === 0 && (
                <div className="text-center py-8 text-xs text-text-muted">
                  {isAr ? 'لا توجد أعمدة متاحة مطابقة' : 'No matching available columns'}
                </div>
              )}
            </div>
          </div>

          {/* Transfer Buttons */}
          <div className="flex flex-col items-center justify-center gap-2">
            <button
              type="button"
              disabled={!selectedAvailable}
              data-testid="col-add-btn"
              onClick={() => selectedAvailable && moveToVisible(selectedAvailable)}
              title={isAr ? 'إضافة إلى الأعمدة الظاهرة' : 'Show selected column'}
              className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:bg-brand hover:text-white hover:border-brand disabled:opacity-35 cursor-pointer transition-colors"
            >
              <AddIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!selectedVisible || Boolean(getColumnDef(selectedVisible, activityCodeTypes)?.locked)}
              data-testid="col-remove-btn"
              onClick={() => selectedVisible && moveToHidden(selectedVisible)}
              title={isAr ? 'إخفاء العمود المحدد' : 'Hide selected column'}
              className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:bg-critical hover:text-white hover:border-critical disabled:opacity-35 cursor-pointer transition-colors"
            >
              <RemoveIcon className="h-4 w-4" />
            </button>
          </div>

          {/* Visible Columns (Drag Reorder + Up/Down) */}
          <div className="flex flex-col min-h-0 rounded-lg border border-app-border bg-app-surface-alt/40 overflow-hidden">
            <div className="p-2 border-b border-app-border bg-app-surface-alt flex items-center justify-between">
              <div className="text-[11px] font-bold text-text-secondary uppercase tracking-wide flex items-center gap-1.5">
                <span>{isAr ? 'الأعمدة الظاهرة (بالترتيب)' : 'Visible Columns (Ordered)'}</span>
                <span className="font-mono text-brand">{visibleList.length}</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!selectedVisible || visibleList.findIndex((c) => c.id === selectedVisible) <= 0}
                  data-testid="col-move-up-btn"
                  onClick={() => selectedVisible && moveVisibleBy(selectedVisible, -1)}
                  title={isAr ? 'تحريك لأعلى' : 'Move Up'}
                  className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border bg-app-surface hover:border-brand disabled:opacity-35 cursor-pointer"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={
                    !selectedVisible ||
                    visibleList.findIndex((c) => c.id === selectedVisible) === visibleList.length - 1
                  }
                  data-testid="col-move-down-btn"
                  onClick={() => selectedVisible && moveVisibleBy(selectedVisible, 1)}
                  title={isAr ? 'تحريك لأسفل' : 'Move Down'}
                  className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border bg-app-surface hover:border-brand disabled:opacity-35 cursor-pointer"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-[240px] max-h-[380px] overflow-y-auto p-1.5 space-y-1">
              {visibleList.map((col) => {
                const def = getColumnDef(col.id, activityCodeTypes);
                if (!def) return null;
                const active = selectedVisible === col.id;
                return (
                  <div
                    key={col.id}
                    draggable
                    data-testid={`col-vis-${col.id}`}
                    onDragStart={() => setDragId(col.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragId) reorderVisible(dragId, col.id);
                      setDragId(null);
                    }}
                    onDragEnd={() => setDragId(null)}
                    onClick={() => setSelectedVisible(col.id)}
                    onDoubleClick={() => !def.locked && moveToHidden(col.id)}
                    className={`px-2 py-1.5 rounded text-xs flex items-center gap-2 cursor-pointer transition-colors border ${
                      active
                        ? 'bg-brand text-white border-brand'
                        : 'bg-app-surface hover:border-brand/50 text-text-primary border-app-border/70'
                    }`}
                  >
                    <GripVertical
                      className={`h-3.5 w-3.5 shrink-0 cursor-grab ${
                        active ? 'text-white/80' : 'text-text-muted'
                      }`}
                    />
                    <span className="flex-1 truncate font-medium">
                      {isAr ? def.labelAr : def.labelEn}
                    </span>
                    {def.locked && (
                      <span title={isAr ? 'عمود أساسي مقفل' : 'Locked visible'}>
                        <Lock className={`h-3 w-3 shrink-0 ${active ? 'text-white' : 'text-amber-500'}`} />
                      </span>
                    )}
                    <span
                      className={`text-[10px] font-mono ${
                        active ? 'text-white/80' : 'text-text-muted'
                      }`}
                    >
                      {col.width}px
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-app-border bg-app-surface-alt flex items-center justify-between">
          <span className="text-[11px] text-text-muted">
            {isAr
              ? 'تلميح: انقر مرتين للإضافة/الإخفاء، أو اسحب لإعادة الترتيب.'
              : 'Tip: Double-click to toggle, or drag rows to reorder.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setColumnChooserOpen(false)}
              className="h-8 px-3 rounded-md border border-app-border bg-app-surface hover:bg-app-border/40 text-xs font-medium text-text-secondary cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              data-testid="col-apply-btn"
              onClick={handleApply}
              className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
            >
              {isAr ? 'تطبيق الأعمدة' : 'Apply Columns'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
