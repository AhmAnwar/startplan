import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Columns3,
  GripVertical,
  MinusSquare,
  Pencil,
  PlusSquare,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  WBS_COLUMN_DEFS,
  WBS_COLUMN_GROUP_LABELS,
  WBS_COLUMN_GROUP_ORDER,
  WBS_COLUMN_PRESETS,
  buildColumnConfigFromPreset,
  clampColumnOverride,
  getColumnDef,
  getDefaultColumnConfig,
  resolveColumnAlign,
  resolveColumnHeaderLabel,
  resolveColumnWidth,
  type ColumnOverride,
  type WbsColumnGroup,
  type WbsColumnId,
  type WbsColumnState,
} from '@/engine/columnDefs';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

function syncWithCodeTypes(
  config: WbsColumnState[],
  codeTypeIds: string[],
): WbsColumnState[] {
  const seen = new Set(config.map((c) => c.id));
  const out = [...config];
  for (const tid of codeTypeIds) {
    const acId: WbsColumnId = `ac:${tid}`;
    const legacyId: WbsColumnId = `code:${tid}`;
    if (!seen.has(acId) && !seen.has(legacyId)) {
      out.push({ id: acId, visible: false, width: 108 });
    }
  }
  return out;
}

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

  const codeTypeIds = useMemo(
    () => activityCodeTypes.map((ct) => ct.id),
    [activityCodeTypes],
  );

  const [draft, setDraft] = useState<WbsColumnState[]>(() =>
    syncWithCodeTypes(columnConfig, codeTypeIds),
  );
  const [search, setSearch] = useState('');
  const [selectedAvailable, setSelectedAvailable] = useState<WbsColumnId | null>(null);
  const [selectedVisible, setSelectedVisible] = useState<WbsColumnId | null>(null);
  const [dragId, setDragId] = useState<WbsColumnId | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<WbsColumnGroup>>(
    () => new Set<WbsColumnGroup>(['identity', 'durations', 'dates']),
  );

  // Edit Column inline dialog state
  const [editingColId, setEditingColId] = useState<WbsColumnId | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editWidth, setEditWidth] = useState('100');
  const [editAlign, setEditAlign] = useState<'left' | 'center' | 'right'>('left');

  useEffect(() => {
    if (columnChooserOpen) {
      setDraft(syncWithCodeTypes(columnConfig, codeTypeIds));
      setSearch('');
      setSelectedAvailable(null);
      setSelectedVisible(null);
      setEditingColId(null);
    }
  }, [columnChooserOpen, columnConfig, codeTypeIds]);

  const visibleList = useMemo(
    () => draft.filter((c) => c.visible && Boolean(getColumnDef(c.id, activityCodeTypes))),
    [draft, activityCodeTypes],
  );

  const availableFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const hidden = draft.filter(
      (c) => !c.visible && Boolean(getColumnDef(c.id, activityCodeTypes)),
    );
    if (!q) return hidden;
    return hidden.filter((c) => {
      const def = getColumnDef(c.id, activityCodeTypes);
      if (!def) return false;
      const g = WBS_COLUMN_GROUP_LABELS[def.group];
      return (
        def.labelEn.toLowerCase().includes(q) ||
        def.labelAr.toLowerCase().includes(q) ||
        def.shortLabelEn.toLowerCase().includes(q) ||
        def.id.toLowerCase().includes(q) ||
        g.en.toLowerCase().includes(q) ||
        g.ar.toLowerCase().includes(q)
      );
    });
  }, [draft, search, activityCodeTypes]);

  const groupedAvailable = useMemo(() => {
    const map = new Map<WbsColumnGroup, WbsColumnState[]>();
    for (const c of availableFiltered) {
      const def = getColumnDef(c.id, activityCodeTypes);
      if (!def) continue;
      const list = map.get(def.group);
      if (list) list.push(c);
      else map.set(def.group, [c]);
    }
    return WBS_COLUMN_GROUP_ORDER.filter((g) => (map.get(g)?.length ?? 0) > 0).map(
      (group) => ({ group, items: map.get(group)! }),
    );
  }, [availableFiltered, activityCodeTypes]);

  if (!columnChooserOpen) return null;

  const isSearching = search.trim().length > 0;
  const totalCatalogCount = WBS_COLUMN_DEFS.length + activityCodeTypes.length;

  const toggleGroup = (g: WbsColumnGroup) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(g)) next.delete(g);
      else next.add(g);
      return next;
    });
  };

  const expandAllGroups = () => setExpandedGroups(new Set(WBS_COLUMN_GROUP_ORDER));
  const collapseAllGroups = () => setExpandedGroups(new Set());

  const showColumn = (id: WbsColumnId) => {
    setDraft((prev) => {
      const target = prev.find((c) => c.id === id);
      if (!target || target.visible) return prev;
      const others = prev.filter((c) => c.id !== id);
      const vis = others.filter((c) => c.visible);
      const hid = others.filter((c) => !c.visible);
      return [...vis, { ...target, visible: true }, ...hid];
    });
    setSelectedAvailable(null);
    setSelectedVisible(id);
  };

  const showAllFiltered = () => {
    const idsToAdd = new Set(availableFiltered.map((c) => c.id));
    if (idsToAdd.size === 0) return;
    setDraft((prev) => {
      const vis = prev.filter((c) => c.visible);
      const toAdd = prev
        .filter((c) => !c.visible && idsToAdd.has(c.id))
        .map((c) => ({ ...c, visible: true }));
      const remainHid = prev.filter((c) => !c.visible && !idsToAdd.has(c.id));
      return [...vis, ...toAdd, ...remainHid];
    });
    setSelectedAvailable(null);
  };

  const hideColumn = (id: WbsColumnId) => {
    const def = getColumnDef(id, activityCodeTypes);
    if (def?.locked) return;
    setDraft((prev) => prev.map((c) => (c.id === id ? { ...c, visible: false } : c)));
    if (editingColId === id) setEditingColId(null);
    setSelectedVisible(null);
    setSelectedAvailable(id);
  };

  const hideAllOptional = () => {
    setDraft((prev) =>
      prev.map((c) => {
        const def = getColumnDef(c.id, activityCodeTypes);
        if (def?.locked) return c;
        return { ...c, visible: false };
      }),
    );
    setEditingColId(null);
    setSelectedVisible(null);
  };

  const moveVisible = (id: WbsColumnId, delta: -1 | 1) => {
    setDraft((prev) => {
      const vis = prev.filter((c) => c.visible);
      const hid = prev.filter((c) => !c.visible);
      const idx = vis.findIndex((c) => c.id === id);
      if (idx < 0) return prev;
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= vis.length) return prev;
      const copy = [...vis];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item!);
      return [...copy, ...hid];
    });
  };

  const reorderByDrop = (fromId: WbsColumnId, toId: WbsColumnId) => {
    if (fromId === toId) return;
    setDraft((prev) => {
      const vis = prev.filter((c) => c.visible);
      const hid = prev.filter((c) => !c.visible);
      const fromIdx = vis.findIndex((c) => c.id === fromId);
      const toIdx = vis.findIndex((c) => c.id === toId);
      if (fromIdx < 0 || toIdx < 0) return prev;
      const copy = [...vis];
      const [item] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, item!);
      return [...copy, ...hid];
    });
  };

  const openEditColumn = (id: WbsColumnId) => {
    const col = draft.find((c) => c.id === id);
    const def = getColumnDef(id, activityCodeTypes);
    if (!col || !def) return;
    setEditingColId(id);
    setEditTitle(col.override?.customTitle ?? '');
    setEditWidth(String(resolveColumnWidth(col, def)));
    setEditAlign(resolveColumnAlign(col, def));
  };

  const saveEditColumn = () => {
    if (!editingColId) return;
    const def = getColumnDef(editingColId, activityCodeTypes);
    if (!def) return;
    const parsedW = Number(editWidth);
    const rawOverride: ColumnOverride = {
      customTitle: editTitle.trim() || undefined,
      widthPx: Number.isFinite(parsedW) ? parsedW : undefined,
      align: editAlign,
    };
    const cleaned = clampColumnOverride(rawOverride);
    const nextWidth = cleaned?.widthPx ?? def.defaultWidth;
    setDraft((prev) =>
      prev.map((c) =>
        c.id === editingColId
          ? {
              ...c,
              width: nextWidth,
              override: cleaned,
            }
          : c,
      ),
    );
    setEditingColId(null);
  };

  const resetEditColumn = () => {
    if (!editingColId) return;
    const def = getColumnDef(editingColId, activityCodeTypes);
    if (!def) return;
    setDraft((prev) =>
      prev.map((c) =>
        c.id === editingColId ? { id: c.id, visible: c.visible, width: def.defaultWidth } : c,
      ),
    );
    setEditingColId(null);
  };

  const handleApplyLive = () => {
    setColumnConfig(draft);
    showToast(isAr ? 'تم تطبيق الأعمدة' : 'Columns applied', 'success');
  };

  const handleConfirm = () => {
    setColumnConfig(draft);
    setColumnChooserOpen(false);
    showToast(
      isAr
        ? `تم تحديث الأعمدة (${visibleList.length} عموداً ظاهراً)`
        : `Columns updated (${visibleList.length} visible)`,
      'success',
    );
  };

  const handleResetDefault = () => {
    setDraft(syncWithCodeTypes(getDefaultColumnConfig(), codeTypeIds));
    setEditingColId(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      data-testid="column-chooser-modal"
    >
      <div className="w-full max-w-4xl max-h-[90vh] rounded-xl bg-app-surface border border-app-border-strong shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-brand/15 text-brand flex items-center justify-center shrink-0">
              <Columns3 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-text-primary truncate">
                {isAr ? 'تخصيص الأعمدة (Primavera P6)' : 'Customize Columns (Primavera P6)'}
              </h2>
              <p className="text-[11px] text-text-muted truncate">
                {isAr
                  ? `${visibleList.length} ظاهر من أصل ${totalCatalogCount} عموداً — متزامن مع PDF`
                  : `${visibleList.length} / ${totalCatalogCount} visible — synced with Grid & PDF`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setColumnChooserOpen(false)}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="h-8 w-8 rounded-lg flex items-center justify-center hover:bg-app-border/60 text-text-muted cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Presets Bar */}
        <div className="px-5 py-2 border-b border-app-border bg-app-surface flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-text-muted me-1">
            {isAr ? 'قوالب:' : 'Presets:'}
          </span>
          {WBS_COLUMN_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              data-testid={`column-preset-${p.id}`}
              onClick={() => {
                setDraft(syncWithCodeTypes(buildColumnConfigFromPreset(p.id), codeTypeIds));
                setEditingColId(null);
              }}
              className="px-2 py-1 rounded-md text-[11px] font-semibold border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand transition-colors cursor-pointer"
            >
              {isAr ? p.labelAr : p.labelEn}
            </button>
          ))}
        </div>

        {/* Dual Pane Body */}
        <div className="flex-1 min-h-0 p-4 grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 overflow-hidden">
          {/* LEFT: Available Category Tree */}
          <div className="flex flex-col min-h-[260px] max-h-[54vh] rounded-lg border border-app-border overflow-hidden">
            <div className="px-3 py-2 bg-app-surface-alt border-b border-app-border space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                  {isAr ? `الأعمدة المتاحة (${availableFiltered.length})` : `Available Options (${availableFiltered.length})`}
                </span>
                <div className="flex items-center gap-1 text-[10px]">
                  <button
                    type="button"
                    onClick={expandAllGroups}
                    className="px-1.5 py-0.5 rounded hover:bg-app-border/60 text-text-secondary cursor-pointer"
                  >
                    {isAr ? 'توسيع' : 'Expand'}
                  </button>
                  <button
                    type="button"
                    onClick={collapseAllGroups}
                    className="px-1.5 py-0.5 rounded hover:bg-app-border/60 text-text-secondary cursor-pointer"
                  >
                    {isAr ? 'طي' : 'Collapse'}
                  </button>
                </div>
              </div>
              <div className="relative">
                <Search className="h-3.5 w-3.5 absolute top-1/2 -translate-y-1/2 start-2.5 text-text-muted" />
                <input
                  type="text"
                  data-testid="column-search-input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={isAr ? 'ابحث في 79+ عمود...' : 'Search 79+ columns...'}
                  className="w-full h-7 ps-8 pe-2 rounded border border-app-border bg-app-surface text-xs"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
              {groupedAvailable.length === 0 ? (
                <div className="py-10 text-center text-xs text-text-muted">
                  {isAr ? 'لا توجد أعمدة مطابقة' : 'No matching columns'}
                </div>
              ) : (
                groupedAvailable.map(({ group, items }) => {
                  const isOpen = isSearching || expandedGroups.has(group);
                  return (
                    <div key={group} className="rounded border border-app-border/60 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => toggleGroup(group)}
                        className="w-full px-2 py-1 bg-app-surface-alt/70 hover:bg-app-surface-alt flex items-center justify-between text-[10.5px] font-bold text-text-secondary cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5">
                          {isOpen ? (
                            <MinusSquare className="h-3 w-3 text-brand shrink-0" />
                          ) : (
                            <PlusSquare className="h-3 w-3 text-text-muted shrink-0" />
                          )}
                          <span>
                            {isAr ? WBS_COLUMN_GROUP_LABELS[group].ar : WBS_COLUMN_GROUP_LABELS[group].en}
                          </span>
                        </span>
                        <span className="font-mono text-[10px] text-text-muted">{items.length}</span>
                      </button>
                      {isOpen && (
                        <div className="p-1 space-y-0.5 bg-app-surface">
                          {items.map((col) => {
                            const def = getColumnDef(col.id, activityCodeTypes);
                            if (!def) return null;
                            const isSel = selectedAvailable === col.id;
                            return (
                              <button
                                key={col.id}
                                type="button"
                                data-testid={`available-col-${col.id}`}
                                onClick={() => setSelectedAvailable(col.id)}
                                onDoubleClick={() => showColumn(col.id)}
                                className={`w-full px-2 py-1 rounded text-start text-xs flex items-center justify-between cursor-pointer ${
                                  isSel
                                    ? 'bg-brand text-white font-semibold'
                                    : 'hover:bg-app-surface-alt text-text-primary'
                                }`}
                              >
                                <span className="truncate">{isAr ? def.labelAr : def.labelEn}</span>
                                <span className={`text-[10px] font-mono shrink-0 ms-1 ${isSel ? 'text-white/80' : 'text-text-muted'}`}>
                                  {isAr ? def.shortLabelAr : def.shortLabelEn}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* MIDDLE: Transfer Controls (>, >>, <, <<) */}
          <div className="flex md:flex-col items-center justify-center gap-1.5">
            <button
              type="button"
              data-testid="col-add-btn"
              disabled={!selectedAvailable}
              onClick={() => selectedAvailable && showColumn(selectedAvailable)}
              title={isAr ? 'إضافة المحدد' : 'Add selected (>)'}
              className="h-8 w-8 rounded border border-app-border-strong bg-app-surface-alt hover:bg-brand hover:text-white hover:border-brand disabled:opacity-35 flex items-center justify-center cursor-pointer"
            >
              {isAr ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
            <button
              type="button"
              data-testid="col-add-all-btn"
              disabled={availableFiltered.length === 0}
              onClick={showAllFiltered}
              title={isAr ? 'إضافة الكل المصفى' : 'Add all visible filtered (>>)'}
              className="h-8 w-8 rounded border border-app-border-strong bg-app-surface-alt hover:bg-brand hover:text-white hover:border-brand disabled:opacity-35 flex items-center justify-center cursor-pointer"
            >
              {isAr ? <ChevronsLeft className="h-4 w-4" /> : <ChevronsRight className="h-4 w-4" />}
            </button>
            <button
              type="button"
              data-testid="col-remove-btn"
              disabled={
                !selectedVisible ||
                Boolean(getColumnDef(selectedVisible, activityCodeTypes)?.locked)
              }
              onClick={() => selectedVisible && hideColumn(selectedVisible)}
              title={isAr ? 'إزالة المحدد' : 'Remove selected (<)'}
              className="h-8 w-8 rounded border border-app-border-strong bg-app-surface-alt hover:bg-critical hover:text-white hover:border-critical disabled:opacity-35 flex items-center justify-center cursor-pointer"
            >
              {isAr ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            </button>
            <button
              type="button"
              data-testid="col-remove-all-btn"
              disabled={visibleList.length <= 1}
              onClick={hideAllOptional}
              title={isAr ? 'إزالة كل الأعمدة الاختيارية' : 'Remove all optional columns (<<)'}
              className="h-8 w-8 rounded border border-app-border-strong bg-app-surface-alt hover:bg-critical hover:text-white hover:border-critical disabled:opacity-35 flex items-center justify-center cursor-pointer"
            >
              {isAr ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
            </button>
          </div>

          {/* RIGHT: Selected Options + Reorder + Edit Column */}
          <div className="flex flex-col min-h-[260px] max-h-[54vh] rounded-lg border border-app-border overflow-hidden">
            <div className="px-3 py-2 bg-app-surface-alt border-b border-app-border flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                {isAr ? `الأعمدة الظاهرة (${visibleList.length})` : `Selected Options (${visibleList.length})`}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="col-edit-btn"
                  disabled={!selectedVisible}
                  onClick={() => selectedVisible && openEditColumn(selectedVisible)}
                  title={isAr ? 'تعديل العمود...' : 'Edit Column...'}
                  className="h-6 px-1.5 rounded border border-app-border bg-app-surface hover:border-brand hover:text-brand disabled:opacity-35 inline-flex items-center gap-1 text-[10.5px] font-semibold cursor-pointer"
                >
                  <Pencil className="h-3 w-3" />
                  <span>{isAr ? 'تعديل...' : 'Edit...'}</span>
                </button>
                <button
                  type="button"
                  data-testid="col-move-up-btn"
                  disabled={!selectedVisible || visibleList[0]?.id === selectedVisible}
                  onClick={() => selectedVisible && moveVisible(selectedVisible, -1)}
                  className="h-6 w-6 rounded border border-app-border bg-app-surface hover:bg-app-border/60 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  data-testid="col-move-down-btn"
                  disabled={
                    !selectedVisible ||
                    visibleList[visibleList.length - 1]?.id === selectedVisible
                  }
                  onClick={() => selectedVisible && moveVisible(selectedVisible, 1)}
                  className="h-6 w-6 rounded border border-app-border bg-app-surface hover:bg-app-border/60 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
              </div>
            </div>

            {/* Inline Edit Column Editor */}
            {editingColId && (
              <div
                data-testid="edit-column-panel"
                className="p-2.5 border-b border-brand/40 bg-brand/5 space-y-2 text-[11px]"
              >
                <div className="flex items-center justify-between font-bold text-brand">
                  <span>{isAr ? 'تعديل خصائص العمود' : 'Edit Column Properties'}</span>
                  <button
                    type="button"
                    onClick={() => setEditingColId(null)}
                    className="text-text-muted hover:text-text-primary cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="space-y-0.5 sm:col-span-2">
                    <span className="text-[10px] text-text-muted">{isAr ? 'عنوان مخصص' : 'Custom Title'}</span>
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder={isAr ? 'اتركه فارغاً للافتراضي' : 'Leave blank for default'}
                      className="w-full h-7 px-2 rounded border border-app-border-strong bg-app-surface text-xs"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-text-muted">{isAr ? 'العرض (px)' : 'Width (px)'}</span>
                    <input
                      type="number"
                      min={40}
                      max={420}
                      value={editWidth}
                      onChange={(e) => setEditWidth(e.target.value)}
                      className="w-full h-7 px-2 rounded border border-app-border-strong bg-app-surface font-mono text-xs"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-text-muted me-1">{isAr ? 'المحاذاة:' : 'Align:'}</span>
                    {(['left', 'center', 'right'] as const).map((al) => (
                      <button
                        key={al}
                        type="button"
                        onClick={() => setEditAlign(al)}
                        className={`h-6 px-2 rounded border text-[10px] font-semibold cursor-pointer ${
                          editAlign === al
                            ? 'bg-brand text-white border-brand'
                            : 'bg-app-surface border-app-border text-text-secondary'
                        }`}
                      >
                        {al === 'left'
                          ? isAr ? 'يسار' : 'Left'
                          : al === 'center'
                            ? isAr ? 'وسط' : 'Center'
                            : isAr ? 'يمين' : 'Right'}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={resetEditColumn}
                      className="h-6 px-2 rounded border border-app-border bg-app-surface text-[10.5px] font-semibold cursor-pointer"
                    >
                      {isAr ? 'إعادة تعيين' : 'Reset'}
                    </button>
                    <button
                      type="button"
                      onClick={saveEditColumn}
                      className="h-6 px-2.5 rounded bg-brand text-white text-[10.5px] font-semibold cursor-pointer"
                    >
                      {isAr ? 'حفظ' : 'Save'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {visibleList.map((col) => {
                const def = getColumnDef(col.id, activityCodeTypes);
                if (!def) return null;
                const isSel = selectedVisible === col.id;
                const effectiveTitle = resolveColumnHeaderLabel(col, def, locale);
                const effectiveW = resolveColumnWidth(col, def);
                const hasCustom = Boolean(col.override?.customTitle);
                return (
                  <div
                    key={col.id}
                    draggable
                    data-testid={`selected-col-${col.id}`}
                    onDragStart={() => setDragId(col.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragId) reorderByDrop(dragId, col.id);
                      setDragId(null);
                    }}
                    onClick={() => setSelectedVisible(col.id)}
                    onDoubleClick={() => openEditColumn(col.id)}
                    className={`w-full px-2 py-1 rounded text-xs flex items-center gap-2 cursor-pointer transition-colors ${
                      isSel
                        ? 'bg-brand text-white font-semibold'
                        : 'hover:bg-app-surface-alt text-text-primary'
                    }`}
                  >
                    <GripVertical className={`h-3.5 w-3.5 shrink-0 ${isSel ? 'text-white/75' : 'text-text-muted'}`} />
                    <span className="flex-1 truncate">
                      {effectiveTitle}
                      {hasCustom && (
                        <span className={`ms-1.5 text-[9.5px] px-1 py-0.2 rounded ${isSel ? 'bg-white/20' : 'bg-brand/15 text-brand'}`}>
                          {isAr ? 'مخصص' : 'Custom'}
                        </span>
                      )}
                    </span>
                    {def.locked && (
                      <span className={`text-[9.5px] px-1.5 py-0.5 rounded font-semibold shrink-0 ${isSel ? 'bg-white/20' : 'bg-app-surface-alt border border-app-border text-text-muted'}`}>
                        {isAr ? 'أساسي' : 'Locked'}
                      </span>
                    )}
                    <span className={`text-[10px] font-mono shrink-0 ${isSel ? 'text-white/80' : 'text-text-muted'}`}>
                      {effectiveW}px
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-app-border bg-app-surface-alt flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            data-testid="col-reset-default-btn"
            onClick={handleResetDefault}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-app-border-strong bg-app-surface hover:bg-app-border/50 text-xs font-semibold text-text-secondary cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{isAr ? 'الافتراضي' : 'Default'}</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setColumnChooserOpen(false)}
              className="h-8 px-3.5 rounded-lg border border-app-border-strong bg-app-surface hover:bg-app-border/50 text-xs font-semibold text-text-secondary cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              data-testid="col-apply-live-btn"
              onClick={handleApplyLive}
              className="h-8 px-3.5 rounded-lg border border-brand text-brand hover:bg-brand/10 text-xs font-semibold cursor-pointer"
            >
              {isAr ? 'تطبيق' : 'Apply'}
            </button>
            <button
              type="button"
              data-testid="col-apply-btn"
              onClick={handleConfirm}
              className="h-8 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
            >
              {isAr ? 'موافق' : 'OK'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
