import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, X } from 'lucide-react';
import { useUIStore } from '@/store/useUIStore';
import type { Activity, WBSNode } from '@/types/domain';
import {
  ACTIVITY_PICKER_LIMIT,
  filterAndRankActivities,
} from '@/utils/activitySearch';

export { filterAndRankActivities, ACTIVITY_PICKER_LIMIT } from '@/utils/activitySearch';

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

  const searchResult = useMemo(
    () =>
      filterAndRankActivities({
        activities,
        wbsNodes,
        query,
        excludeIds,
        limit: ACTIVITY_PICKER_LIMIT,
      }),
    [activities, wbsNodes, query, excludeIds],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  // Compute viewport-safe fixed position (flips upward automatically near bottom edge)
  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const gap = 4;
    const desiredWidth = Math.max(rect.width, Math.min(420, vw - margin * 2));
    const clampedLeft = Math.max(margin, Math.min(rect.left, vw - desiredWidth - margin));

    const spaceBelow = vh - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const flipUp = spaceBelow < 240 && spaceAbove > spaceBelow;
    const maxListSpace = flipUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(160, Math.min(340, maxListSpace));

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

  // Focus search box on open
  useEffect(() => {
    if (!open) return;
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

  // Auto-scroll active highlighted option into view
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(
      `[data-picker-idx="${activeIndex}"]`,
    );
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const handleSelect = (id: string) => {
    onChange(id);
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const count = searchResult.items.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (count > 0) setActiveIndex((i) => (i + 1) % count);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (count > 0) setActiveIndex((i) => (i - 1 + count) % count);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const chosen = searchResult.items[activeIndex];
      if (chosen) handleSelect(chosen.activity.id);
    }
  };

  const defaultPlaceholder = isAr ? 'ابحث واختر نشاطاً...' : 'Search & select activity...';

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

            {/* Results List */}
            <div
              ref={listRef}
              role="listbox"
              className="flex-1 min-h-0 overflow-y-auto max-h-[280px] divide-y divide-app-border/40"
            >
              {searchResult.items.length === 0 ? (
                <div className="py-6 px-3 text-center text-text-muted text-xs">
                  {isAr ? 'لا توجد أنشطة مطابقة' : 'No matching activities'}
                </div>
              ) : (
                searchResult.items.map((item, idx) => {
                  const isActive = idx === activeIndex;
                  const isSelected = item.activity.id === value;
                  const wbsLabel = isAr ? item.wbsNameAr || item.wbsName : item.wbsName;
                  return (
                    <button
                      key={item.activity.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-picker-idx={idx}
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
                          <span className="truncate font-medium">
                            {isAr ? item.activity.nameAr : item.activity.name}
                          </span>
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
              )}
            </div>

            {/* Footer Truncation Notice */}
            {searchResult.truncated && (
              <div className="shrink-0 px-2.5 py-1.5 border-t border-app-border bg-app-surface-alt text-[10.5px] text-text-muted text-center">
                {isAr
                  ? `عرض ${searchResult.items.length} من ${searchResult.totalCount} — اكتب للتصفية`
                  : `Showing ${searchResult.items.length} of ${searchResult.totalCount} — type to narrow`}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
