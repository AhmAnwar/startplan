import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderOpen,
  List,
  Network,
  Search,
  X,
} from 'lucide-react';
import { useUIStore } from '@/store/useUIStore';
import type { Activity, WBSNode } from '@/types/domain';
import {
  ACTIVITY_PICKER_LIMIT,
  ACTIVITY_WBS_PICKER_LIMIT,
  buildWbsPickerRows,
  filterAndRankActivities,
  type ActivityPickerItem,
} from '@/utils/activitySearch';

export {
  filterAndRankActivities,
  buildWbsPickerRows,
  ACTIVITY_PICKER_LIMIT,
  ACTIVITY_WBS_PICKER_LIMIT,
} from '@/utils/activitySearch';

const VIEW_MODE_STORAGE_KEY = 'startplan.activityPickerView.v1';

type PickerViewMode = 'list' | 'wbs';

function readStoredViewMode(): PickerViewMode {
  try {
    const raw = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (raw === 'list' || raw === 'wbs') return raw;
  } catch {
    // ignore storage access issues
  }
  return 'wbs';
}

function writeStoredViewMode(mode: PickerViewMode): void {
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage access issues
  }
}

export interface SearchableActivityPickerProps {
  activities: Activity[];
  wbsNodes: WBSNode[];
  value: string;
  onChange: (activityId: string) => void;
  excludeIds?: Iterable<string>;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  testId?: string;
  className?: string;
}

interface PopoverPos {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

export function SearchableActivityPicker({
  activities,
  wbsNodes,
  value,
  onChange,
  excludeIds,
  placeholder,
  clearable = true,
  disabled = false,
  testId,
  className = '',
}: SearchableActivityPickerProps) {
  const locale = useUIStore((s) => s.locale);
  const isAr = locale === 'ar';

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<PickerViewMode>(() => readStoredViewMode());
  const [collapsedWbsIds, setCollapsedWbsIds] = useState<Set<string>>(() => new Set());
  const [activeIndex, setActiveIndex] = useState(0);
  const [pos, setPos] = useState<PopoverPos | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const selectedAct = useMemo(
    () => (value ? activities.find((a) => a.id === value) : undefined),
    [activities, value],
  );

  const listResult = useMemo(
    () =>
      viewMode === 'list'
        ? filterAndRankActivities({
            activities,
            wbsNodes,
            query,
            excludeIds,
            limit: ACTIVITY_PICKER_LIMIT,
          })
        : null,
    [viewMode, activities, wbsNodes, query, excludeIds],
  );

  const wbsResult = useMemo(
    () =>
      viewMode === 'wbs'
        ? buildWbsPickerRows({
            activities,
            wbsNodes,
            query,
            excludeIds,
            collapsedIds: collapsedWbsIds,
            limit: ACTIVITY_WBS_PICKER_LIMIT,
          })
        : null,
    [viewMode, activities, wbsNodes, query, excludeIds, collapsedWbsIds],
  );

  // Ordered list of selectable activity items (WBS headers excluded for keyboard nav)
  const selectableItems: ActivityPickerItem[] = useMemo(() => {
    if (viewMode === 'list') return listResult?.items ?? [];
    const out: ActivityPickerItem[] = [];
    for (const row of wbsResult?.rows ?? []) {
      if (row.kind === 'activity') out.push(row.activity);
    }
    return out;
  }, [viewMode, listResult, wbsResult]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open, viewMode]);

  useEffect(() => {
    if (activeIndex >= selectableItems.length && selectableItems.length > 0) {
      setActiveIndex(selectableItems.length - 1);
    }
  }, [selectableItems.length, activeIndex]);

  const handleSetViewMode = (mode: PickerViewMode) => {
    setViewMode(mode);
    writeStoredViewMode(mode);
    inputRef.current?.focus();
  };

  const toggleWbsCollapse = (wbsId: string) => {
    setCollapsedWbsIds((prev) => {
      const next = new Set(prev);
      if (next.has(wbsId)) next.delete(wbsId);
      else next.add(wbsId);
      return next;
    });
  };

  const handleExpandAll = () => {
    setCollapsedWbsIds(new Set());
    inputRef.current?.focus();
  };

  const handleCollapseAll = () => {
    if (!wbsResult) return;
    setCollapsedWbsIds(new Set(wbsResult.allWbsIds));
    inputRef.current?.focus();
  };

  // Compute viewport-safe fixed position (flips upward automatically near bottom edge)
  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const gap = 4;
    const desiredWidth = Math.max(rect.width, Math.min(440, vw - margin * 2));
    const clampedLeft = Math.max(margin, Math.min(rect.left, vw - desiredWidth - margin));

    const spaceBelow = vh - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const flipUp = spaceBelow < 260 && spaceAbove > spaceBelow;
    const maxListSpace = flipUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(180, Math.min(340, maxListSpace));

    if (flipUp) {
      setPos({
        bottom: vh - rect.top + gap,
        left: clampedLeft,
        width: desiredWidth,
        maxHeight,
      });
    } else {
      setPos({
        top: rect.bottom + gap,
        left: clampedLeft,
        width: desiredWidth,
        maxHeight,
      });
    }
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open]);

  // Focus search box on open and re-sync persisted view mode across instances
  useEffect(() => {
    if (!open) return;
    setViewMode(readStoredViewMode());
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  // Trap Escape in capture phase so parent modals (e.g. TaskInspectorModal) stay open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  // Auto-scroll active highlighted activity option into view
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(
      `[data-picker-idx="${activeIndex}"]`,
    );
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open, viewMode, collapsedWbsIds]);

  const handleSelect = (id: string) => {
    onChange(id);
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const count = selectableItems.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (count > 0) setActiveIndex((i) => (i + 1) % count);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (count > 0) setActiveIndex((i) => (i - 1 + count) % count);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const chosen = selectableItems[activeIndex];
      if (chosen) handleSelect(chosen.activity.id);
    }
  };

  const defaultPlaceholder = isAr ? 'ابحث واختر نشاطاً...' : 'Search & select activity...';
  const isSearching = query.trim().length > 0;
  const totalCount =
    viewMode === 'list' ? (listResult?.totalCount ?? 0) : (wbsResult?.totalActivities ?? 0);
  const shownCount =
    viewMode === 'list'
      ? (listResult?.items.length ?? 0)
      : (wbsResult?.visibleActivities ?? 0);
  const truncated =
    viewMode === 'list' ? Boolean(listResult?.truncated) : Boolean(wbsResult?.truncated);

  let runningActivityIdx = 0;

  return (
    <>
      <div className={`relative flex items-center min-w-0 ${className}`}>
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          data-testid={testId}
          aria-expanded={open}
          aria-haspopup="listbox"
          onClick={() => {
            if (disabled) return;
            setOpen((prev) => {
              const next = !prev;
              if (next) setQuery('');
              return next;
            });
          }}
          className={`w-full h-8 px-2.5 pe-12 rounded-md border text-xs flex items-center gap-1.5 text-start cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
            open
              ? 'border-brand bg-app-surface ring-1 ring-brand/30'
              : 'border-app-border-strong bg-app-surface-alt hover:border-brand/60'
          }`}
        >
          {selectedAct ? (
            <span className="truncate min-w-0 text-text-primary">
              <span dir="ltr" className="font-mono font-bold text-brand me-1.5">
                {selectedAct.activityCode}
              </span>
              <span>{isAr ? selectedAct.nameAr : selectedAct.name}</span>
            </span>
          ) : (
            <span className="truncate text-text-muted">
              {placeholder ?? defaultPlaceholder}
            </span>
          )}
        </button>

        <div className="absolute end-1.5 inset-y-0 flex items-center gap-0.5 pointer-events-none">
          {clearable && selectedAct && !disabled && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={isAr ? 'مسح الاختيار' : 'Clear selection'}
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="pointer-events-auto p-0.5 rounded hover:bg-app-border text-text-muted hover:text-critical cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 text-text-muted transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </div>
      </div>

      {open &&
        pos &&
        createPortal(
          <div
            ref={popoverRef}
            dir={isAr ? 'rtl' : 'ltr'}
            data-testid={testId ? `${testId}-popover` : 'activity-picker-popover'}
            style={{
              position: 'fixed',
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
              zIndex: 80,
            }}
            className="flex flex-col rounded-lg border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden text-xs"
          >
            {/* Search Input Header */}
            <div className="shrink-0 p-2 border-b border-app-border bg-app-surface-alt flex items-center gap-1.5">
              <Search className="h-3.5 w-3.5 text-text-muted shrink-0" />
              <input
                ref={inputRef}
                type="text"
                data-testid={testId ? `${testId}-search` : 'activity-picker-search'}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={
                  isAr
                    ? 'بحث بالكود، الاسم، أو WBS...'
                    : 'Search ID, Name (EN/AR), or WBS...'
                }
                className="flex-1 min-w-0 bg-transparent text-xs text-text-primary placeholder:text-text-muted focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="p-0.5 rounded hover:bg-app-border text-text-muted hover:text-text-primary cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* Compact Toolbar: List | WBS + Expand/Collapse All */}
            <div className="shrink-0 px-2 py-1.5 border-b border-app-border bg-app-surface flex items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label={isAr ? 'وضع عرض الأنشطة' : 'Activity picker view mode'}
                className="inline-flex items-center rounded-md border border-app-border bg-app-surface-alt p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'list'}
                  data-testid="picker-mode-list"
                  onClick={() => handleSetViewMode('list')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                    viewMode === 'list'
                      ? 'bg-app-surface text-brand shadow-xs'
                      : 'text-text-muted hover:text-text-primary'
                  }`}
                >
                  <List className="h-3 w-3" />
                  <span>{isAr ? 'قائمة' : 'List'}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'wbs'}
                  data-testid="picker-mode-wbs"
                  onClick={() => handleSetViewMode('wbs')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                    viewMode === 'wbs'
                      ? 'bg-app-surface text-brand shadow-xs'
                      : 'text-text-muted hover:text-text-primary'
                  }`}
                >
                  <Network className="h-3 w-3" />
                  <span>WBS</span>
                </button>
              </div>

              {viewMode === 'wbs' && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={isSearching}
                    data-testid="picker-expand-all"
                    title={isAr ? 'توسيع كل WBS' : 'Expand All WBS'}
                    onClick={handleExpandAll}
                    className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-text-secondary cursor-pointer disabled:opacity-40"
                  >
                    <ChevronsUpDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={isSearching}
                    data-testid="picker-collapse-all"
                    title={isAr ? 'طي كل WBS' : 'Collapse All WBS'}
                    onClick={handleCollapseAll}
                    className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-text-secondary cursor-pointer disabled:opacity-40"
                  >
                    <ChevronsDownUp className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Results List */}
            <div
              ref={listRef}
              role="listbox"
              className="flex-1 min-h-0 overflow-y-auto divide-y divide-app-border/40"
            >
              {viewMode === 'list' ? (
                (listResult?.items.length ?? 0) === 0 ? (
                  <div className="py-6 px-3 text-center text-text-muted text-xs">
                    {isAr ? 'لا توجد أنشطة مطابقة' : 'No matching activities'}
                  </div>
                ) : (
                  listResult!.items.map((item, idx) => {
                    const isActive = idx === activeIndex;
                    const isSelected = item.activity.id === value;
                    const wbsLabel = isAr ? item.wbsNameAr || item.wbsName : item.wbsName;
                    const actName = isAr ? item.activity.nameAr : item.activity.name;
                    return (
                      <button
                        key={item.activity.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-picker-idx={idx}
                        title={actName}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => handleSelect(item.activity.id)}
                        className={`w-full px-2.5 py-2 flex items-center justify-between gap-2 text-start cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-brand-soft/80 text-text-primary'
                            : isSelected
                              ? 'bg-app-surface-alt/80 text-brand'
                              : 'hover:bg-app-surface-alt/60 text-text-primary'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              dir="ltr"
                              className="font-mono font-bold text-brand shrink-0 text-[11px]"
                            >
                              {item.activity.activityCode}
                            </span>
                            <span className="truncate font-medium">{actName}</span>
                          </div>
                        </div>
                        {wbsLabel && (
                          <span className="shrink-0 max-w-[130px] truncate px-1.5 py-0.5 rounded bg-app-surface-alt border border-app-border text-[10px] text-text-muted">
                            {wbsLabel}
                          </span>
                        )}
                      </button>
                    );
                  })
                )
              ) : (wbsResult?.rows.length ?? 0) === 0 ? (
                <div className="py-6 px-3 text-center text-text-muted text-xs">
                  {isAr ? 'لا توجد أنشطة مطابقة' : 'No matching activities'}
                </div>
              ) : (
                wbsResult!.rows.map((row) => {
                  if (row.kind === 'wbs') {
                    const wbsLabel = isAr ? row.nameAr || row.name : row.name;
                    return (
                      <button
                        key={`wbs-${row.id}`}
                        type="button"
                        data-testid={`picker-wbs-${row.code}`}
                        title={`${row.code} — ${wbsLabel}`}
                        style={{ paddingInlineStart: `${8 + row.depth * 14}px` }}
                        onClick={() => {
                          if (!isSearching) toggleWbsCollapse(row.id);
                        }}
                        className="w-full pe-2.5 py-1.5 bg-app-surface-alt/75 hover:bg-app-surface-alt flex items-center justify-between gap-2 text-start cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          {row.isCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 text-text-muted shrink-0 rtl:-scale-x-100" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 text-text-muted shrink-0" />
                          )}
                          <FolderOpen className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                          <span className="truncate font-semibold text-text-secondary text-[11px]">
                            {wbsLabel}
                          </span>
                        </div>
                        <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-app-surface border border-app-border font-mono text-[10px] font-semibold text-text-muted leading-none">
                          {row.activityCount}
                        </span>
                      </button>
                    );
                  }

                  const idx = runningActivityIdx++;
                  const item = row.activity;
                  const isActive = idx === activeIndex;
                  const isSelected = item.activity.id === value;
                  const actName = isAr ? item.activity.nameAr : item.activity.name;
                  return (
                    <button
                      key={`act-${item.activity.id}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-picker-idx={idx}
                      title={`${item.activity.activityCode} — ${actName}`}
                      style={{ paddingInlineStart: `${10 + (row.depth + 1) * 14}px` }}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(item.activity.id)}
                      className={`w-full pe-2.5 py-1.5 flex items-center gap-1.5 text-start cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-brand-soft/80 text-text-primary'
                          : isSelected
                            ? 'bg-app-surface-alt/80 text-brand'
                            : 'hover:bg-app-surface-alt/60 text-text-primary'
                      }`}
                    >
                      <span
                        dir="ltr"
                        className="font-mono font-bold text-brand shrink-0 text-[11px]"
                      >
                        {item.activity.activityCode}
                      </span>
                      <span className="truncate font-medium min-w-0 flex-1">{actName}</span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer Truncation Notice */}
            {truncated && (
              <div className="shrink-0 px-2.5 py-1.5 border-t border-app-border bg-app-surface-alt text-[10.5px] text-text-muted text-center">
                {isAr
                  ? `عرض ${shownCount} من ${totalCount} — اكتب للتصفية`
                  : `Showing ${shownCount} of ${totalCount} — type to narrow`}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}