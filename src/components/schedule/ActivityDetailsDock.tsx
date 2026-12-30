import { useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, X } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { ActivityDetailsTabs } from './ActivityDetailsTabs';

interface ActivityDetailsDockProps {
  orderedActivityIds: string[];
}

export function ActivityDetailsDock({ orderedActivityIds }: ActivityDetailsDockProps) {
  const {
    locale,
    selectedActivityId,
    setSelectedActivityId,
    inspectorTab,
    setInspectorTab,
    setInspectorActivityId,
    detailsDockOpen,
    setDetailsDockOpen,
    detailsDockHeight,
    setDetailsDockHeight,
  } = useUIStore();
  const { activities } = useProjectStore();
  const isAr = locale === 'ar';
  const [dragging, setDragging] = useState(false);

  if (!detailsDockOpen) return null;

  const activeId = selectedActivityId ?? orderedActivityIds[0] ?? null;
  const activity = activeId ? activities.find((a) => a.id === activeId) : undefined;
  const idx = activeId ? orderedActivityIds.indexOf(activeId) : -1;

  const canPrev = idx > 0;
  const canNext = idx >= 0 && idx < orderedActivityIds.length - 1;

  const handleResizeStart = (e: React.PointerEvent) => {
    e.preventDefault();
    setDragging(true);
    const startY = e.clientY;
    const startH = detailsDockHeight;
    const onMove = (ev: PointerEvent) => {
      const delta = startY - ev.clientY;
      setDetailsDockHeight(startH + delta);
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      data-testid="activity-details-dock"
      style={{ height: `${detailsDockHeight}px` }}
      className={`shrink-0 border-t border-app-border-strong bg-app-surface flex flex-col overflow-hidden ${
        dragging ? 'select-none' : ''
      }`}
    >
      {/* Drag Resize Handle */}
      <div
        onPointerDown={handleResizeStart}
        title={isAr ? 'اسحب لتغيير ارتفاع اللوحة' : 'Drag to resize details panel'}
        className="h-1.5 shrink-0 bg-app-border hover:bg-brand cursor-row-resize transition-colors"
      />

      {/* Compact P6-Style Header */}
      <div className="shrink-0 h-8 px-3 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {activity ? (
            <>
              <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-brand/15 text-brand shrink-0">
                {activity.activityCode}
              </span>
              <span className="text-xs font-semibold text-text-primary truncate">
                {isAr ? activity.nameAr : activity.name}
              </span>
            </>
          ) : (
            <span className="text-xs text-text-muted">
              {isAr ? 'اختر نشاطاً لعرض تفاصيله' : 'Select an activity to inspect details'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!canPrev}
            onClick={() => canPrev && setSelectedActivityId(orderedActivityIds[idx - 1]!)}
            title={isAr ? 'النشاط السابق' : 'Previous Activity'}
            className="h-6 w-6 rounded flex items-center justify-center border border-app-border hover:bg-app-surface disabled:opacity-30"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!canNext}
            onClick={() => canNext && setSelectedActivityId(orderedActivityIds[idx + 1]!)}
            title={isAr ? 'النشاط التالي' : 'Next Activity'}
            className="h-6 w-6 rounded flex items-center justify-center border border-app-border hover:bg-app-surface disabled:opacity-30"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          {activity && (
            <button
              type="button"
              onClick={() => setInspectorActivityId(activity.id, inspectorTab)}
              title={isAr ? 'فتح في نافذة منبثقة' : 'Pop-out to Modal'}
              className="h-6 px-2 rounded flex items-center gap-1 text-[11px] border border-app-border hover:bg-app-surface"
            >
              <ExternalLink className="h-3 w-3" />
              <span className="hidden sm:inline">{isAr ? 'نافذة' : 'Pop-out'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setDetailsDockOpen(false)}
            title={isAr ? 'إغلاق لوحة التفاصيل' : 'Close Details Panel'}
            className="h-6 w-6 rounded flex items-center justify-center border border-app-border hover:bg-app-surface"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Shared 9-Tab Body */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activity ? (
          <ActivityDetailsTabs
            activityId={activity.id}
            activeTab={inspectorTab}
            onTabChange={setInspectorTab}
            onJumpToActivity={(targetId) => setSelectedActivityId(targetId)}
            compact
          />
        ) : (
          <div className="flex-1 flex items-center justify-center text-xs text-text-muted">
            {isAr ? 'انقر على أي نشاط في الجدول لعرض تفاصيله.' : 'Click any activity row in the grid to view its details.'}
          </div>
        )}
      </div>
    </div>
  );
}
