import { X } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { ActivityDetailsTabs } from './ActivityDetailsTabs';

export function TaskInspectorModal() {
  const {
    locale,
    inspectorActivityId,
    setInspectorActivityId,
    inspectorTab,
    setInspectorTab,
  } = useUIStore();
  const { activities } = useProjectStore();
  const isAr = locale === 'ar';

  if (!inspectorActivityId) return null;
  const activity = activities.find((a) => a.id === inspectorActivityId);
  if (!activity) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      data-testid="task-inspector-modal"
      onClick={() => setInspectorActivityId(null)}
    >
      <div
        className="w-[min(96vw,1080px)] h-[86vh] max-h-[760px] rounded-xl border border-app-border-strong bg-app-surface shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Fixed Non-Scrolling Modal Header */}
        <div className="shrink-0 px-5 py-3 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-brand/15 text-brand shrink-0">
              {activity.activityCode}
            </span>
            <h2 className="text-sm font-bold text-text-primary truncate">
              {isAr ? activity.nameAr : activity.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setInspectorActivityId(null)}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="h-8 w-8 rounded-lg border border-app-border flex items-center justify-center hover:bg-app-surface cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Shared 9-Tab Body */}
        <ActivityDetailsTabs
          activityId={activity.id}
          activeTab={inspectorTab}
          onTabChange={setInspectorTab}
          onJumpToActivity={(targetId) => setInspectorActivityId(targetId, inspectorTab)}
        />
      </div>
    </div>
  );
}
