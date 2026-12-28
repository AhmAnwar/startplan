import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Columns3, RotateCcw } from 'lucide-react';
import {
  RELATIONSHIP_COLUMN_MAP,
  RELATIONSHIP_COLUMN_PRESETS,
  type RelationshipColumnId,
  type RelationshipColumnPresetId,
  type RelationshipColumnState,
} from '@/engine/relationshipColumns';
import { useUIStore } from '@/store/useUIStore';

interface RelationshipColumnsPopoverProps {
  columns: RelationshipColumnState[];
  onChange: (next: RelationshipColumnState[]) => void;
  onApplyPreset: (presetId: RelationshipColumnPresetId) => void;
  onReset: () => void;
}

/**
 * Edge-safe (position: fixed) Columns Picker popover for the P6 Relationships tab.
 */
export function RelationshipColumnsPopover({
  columns,
  onChange,
  onApplyPreset,
  onReset,
}: RelationshipColumnsPopoverProps) {
  const { locale } = useUIStore();
  const isAr = locale === 'ar';
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const activeCount = columns.filter((c) => c.visible).length;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        btnRef.current &&
        !btnRef.current.contains(t) &&
        panelRef.current &&
        !panelRef.current.contains(t)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const toggleOpen = () => {
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      const popW = 280;
      const desiredH = 440;
      const left = Math.max(
        8,
        Math.min(isAr ? rect.left : rect.right - popW, window.innerWidth - popW - 8),
      );
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      let top: number;
      let maxHeight: number;
      if (spaceBelow >= 280 || spaceBelow >= spaceAbove) {
        top = rect.bottom + 6;
        maxHeight = Math.max(180, Math.min(desiredH, spaceBelow));
      } else {
        maxHeight = Math.max(180, Math.min(desiredH, spaceAbove));
        top = Math.max(8, rect.top - maxHeight - 6);
      }
      setPos({ top, left, maxHeight });
    }
    setOpen((o) => !o);
  };

  const toggleCol = (id: RelationshipColumnId) => {
    onChange(columns.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c)));
  };

  const moveCol = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= columns.length) return;
    const copy = [...columns];
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;
    onChange(copy);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        data-testid="rel-columns-btn"
        onClick={toggleOpen}
        className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
          open
            ? 'border-brand bg-brand-soft text-brand'
            : 'border-app-border-strong bg-app-surface-alt hover:border-brand hover:text-brand text-text-primary'
        }`}
      >
        <Columns3 className="h-3.5 w-3.5" />
        <span>{isAr ? 'الأعمدة' : 'Columns'}</span>
        <span className="px-1.5 py-0.2 rounded-full bg-brand/15 text-brand font-mono text-[10px]">
          {activeCount}
        </span>
      </button>

      {open && pos && (
        <div
          ref={panelRef}
          data-testid="rel-columns-popover"
          style={{ top: pos.top, left: pos.left, width: 280, maxHeight: pos.maxHeight }}
          className="fixed flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl z-[80] overflow-hidden text-xs"
        >
          {/* Presets */}
          <div className="p-2.5 border-b border-app-border bg-app-surface-alt space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                {isAr ? 'قوالب الأعمدة السريعة' : 'Quick Presets'}
              </span>
              <button
                type="button"
                data-testid="rel-columns-reset"
                onClick={onReset}
                className="inline-flex items-center gap-1 text-[10px] font-medium text-text-muted hover:text-brand cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{isAr ? 'افتراضي' : 'Reset'}</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {RELATIONSHIP_COLUMN_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`rel-preset-${p.id}`}
                  onClick={() => onApplyPreset(p.id)}
                  className="h-6 px-2 rounded border border-app-border bg-app-surface hover:border-brand hover:text-brand text-[10.5px] font-semibold cursor-pointer transition-colors"
                >
                  {isAr ? p.labelAr : p.labelEn}
                </button>
              ))}
            </div>
          </div>

          {/* Checklist + Reorder */}
          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {columns.map((col, idx) => {
              const def = RELATIONSHIP_COLUMN_MAP[col.id];
              return (
                <div
                  key={col.id}
                  className="flex items-center justify-between gap-1 px-2 py-1 rounded hover:bg-app-surface-alt"
                >
                  <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid={`rel-col-toggle-${col.id}`}
                      checked={col.visible}
                      onChange={() => toggleCol(col.id)}
                      className="accent-blue-600 h-3.5 w-3.5 shrink-0"
                    />
                    <span className="truncate text-[11px] font-medium text-text-primary">
                      {isAr ? def.labelAr : def.labelEn}
                    </span>
                  </label>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveCol(idx, -1)}
                      className="p-0.5 text-text-muted hover:text-brand disabled:opacity-25 cursor-pointer"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === columns.length - 1}
                      onClick={() => moveCol(idx, 1)}
                      className="p-0.5 text-text-muted hover:text-brand disabled:opacity-25 cursor-pointer"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
