import { useMemo, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { buildGroupedScheduleRows } from '@/engine/groupSortFilter';
import { computeMultipleFloatPaths } from '@/engine/multipleFloatPaths';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { ActivityCodesModal } from './ActivityCodesModal';
import { ActivityDetailsDock } from './ActivityDetailsDock';
import { ColumnChooserModal } from './ColumnChooserModal';
import { GanttChart } from './GanttChart';
import { GanttPrintModal } from './GanttPrintModal';
import { GanttToolbar } from './GanttToolbar';
import { GlobalChangeModal } from './GlobalChangeModal';
import { GroupSortFilterModal } from './GroupSortFilterModal';
import { WbsGrid } from './WbsGrid';

export function ScheduleView() {
  const {
    locale,
    selectedActivityId,
    setSelectedActivityId,
    groupBy,
    sortBy,
    filterConfig,
    collapsedGroupIds,
    hideEmptyWbsWhenFiltered,
    floatPathsMode,
    floatPathBasis,
    scheduleViewMode,
    showToast,
  } = useUIStore();
  const {
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    baselineActivities,
    activityCodeTypes,
    activityCodeValues,
    schedule,
    addActivity,
    addWbsNode,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const floatPathsResult = useMemo(() => {
    if (!schedule?.ok || floatPathsMode === 'off') return null;
    return computeMultipleFloatPaths(activities, dependencies, schedule, {
      basis: floatPathBasis,
      maxPaths: 5,
    });
  }, [activities, dependencies, schedule, floatPathsMode, floatPathBasis]);

  const [splitPercent, setSplitPercent] = useState(46);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [fitTrigger, setFitTrigger] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const ganttScrollRef = useRef<HTMLDivElement | null>(null);
  const syncingRef = useRef<'grid' | 'gantt' | null>(null);

  const rows = useMemo(() => {
    if (!schedule?.ok || !project) return [];
    return buildGroupedScheduleRows({
      activities,
      groupBy,
      sortBy,
      filterConfig,
      collapsedGroupIds: new Set(collapsedGroupIds),
      hideEmptyWbsWhenFiltered,
      ctx: {
        dataDate: project.dataDate,
        defaultCalendarId: project.defaultCalendarId,
        calendars,
        wbsNodes,
        scheduledActivities: schedule.activities,
        wbsRollups: schedule.wbsRollups,
        baselineActivities,
        activeBaselineId: project.activeBaselineId,
        codeTypes: activityCodeTypes,
        codeValues: activityCodeValues,
      },
    });
  }, [
    project,
    calendars,
    wbsNodes,
    activities,
    baselineActivities,
    activityCodeTypes,
    activityCodeValues,
    schedule,
    groupBy,
    sortBy,
    filterConfig,
    collapsedGroupIds,
    hideEmptyWbsWhenFiltered,
  ]);

  const orderedActivityIds = useMemo(
    () =>
      rows
        .filter((r): r is Extract<typeof r, { kind: 'activity' }> => r.kind === 'activity')
        .map((r) => r.activity.id),
    [rows],
  );

  // Synchronized vertical scroll between WBS Grid and Gantt SVG
  const handleGridScroll = () => {
    if (syncingRef.current === 'gantt') return;
    if (!gridScrollRef.current || !ganttScrollRef.current) return;
    syncingRef.current = 'grid';
    ganttScrollRef.current.scrollTop = gridScrollRef.current.scrollTop;
    requestAnimationFrame(() => {
      syncingRef.current = null;
    });
  };

  const handleGanttScroll = () => {
    if (syncingRef.current === 'grid') return;
    if (!gridScrollRef.current || !ganttScrollRef.current) return;
    syncingRef.current = 'gantt';
    gridScrollRef.current.scrollTop = ganttScrollRef.current.scrollTop;
    requestAnimationFrame(() => {
      syncingRef.current = null;
    });
  };

  // Resizable split divider handler (RTL-aware!)
  const startResizeSplit = (e: React.PointerEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      const ratio = isAr
        ? ((rect.right - ev.clientX) / rect.width) * 100
        : ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitPercent(Math.max(25, Math.min(72, ratio)));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resolveTargetWbsId = (): string | null => {
    if (selectedActivityId) {
      const act = activities.find((a) => a.id === selectedActivityId);
      if (act) return act.wbsId;
    }
    return wbsNodes[0]?.id ?? null;
  };

  const handleAddActivity = async () => {
    const wbsId = resolveTargetWbsId();
    if (!wbsId) return;
    const created = await addActivity(wbsId, 'task');
    if (created) {
      setSelectedActivityId(created.id);
      showToast(
        isAr ? `تمت إضافة النشاط ${created.activityCode}` : `Added activity ${created.activityCode}`,
        'success',
      );
    }
  };

  const handleAddMilestone = async () => {
    const wbsId = resolveTargetWbsId();
    if (!wbsId) return;
    const created = await addActivity(wbsId, 'milestone');
    if (created) {
      setSelectedActivityId(created.id);
      showToast(
        isAr ? `تمت إضافة المعلم ${created.activityCode}` : `Added milestone ${created.activityCode}`,
        'success',
      );
    }
  };

  const handleAddWbs = async () => {
    const created = await addWbsNode(null);
    if (created) {
      showToast(isAr ? `تمت إضافة مرحلة WBS ${created.code}` : `Added WBS phase ${created.code}`, 'success');
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-app-canvas">
      <GanttToolbar
        onAddActivity={() => void handleAddActivity()}
        onAddMilestone={() => void handleAddMilestone()}
        onAddWbs={() => void handleAddWbs()}
        onFitView={() => setFitTrigger((c) => c + 1)}
      />

      {schedule && !schedule.ok && (
        <div
          role="alert"
          className="px-4 py-2 bg-critical-soft border-b border-critical/30 text-critical text-xs font-semibold flex items-center gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{schedule.error.message}</span>
        </div>
      )}

      {/* Split Pane / Table Only / Gantt Only */}
      <div ref={containerRef} className="flex-1 min-h-0 flex overflow-hidden">
        {scheduleViewMode !== 'gantt_only' && (
          <div
            style={
              scheduleViewMode === 'table_only'
                ? { width: '100%' }
                : { width: `${splitPercent}%` }
            }
            className="min-w-0 h-full overflow-hidden"
            data-testid="schedule-table-pane"
          >
            <WbsGrid
              rows={rows}
              scrollRef={gridScrollRef}
              onScroll={handleGridScroll}
              hoveredId={hoveredId}
              onHoverId={setHoveredId}
              activityFloatPaths={floatPathsResult?.activityFloatPaths}
            />
          </div>
        )}

        {/* Draggable Splitter Handle */}
        {scheduleViewMode === 'split' && (
          <div
            onPointerDown={startResizeSplit}
            data-testid="schedule-splitter"
            className="w-1.5 shrink-0 bg-app-border hover:bg-brand transition-colors cursor-col-resize relative z-20"
            title={isAr ? 'اسحب لتغيير حجم اللوحة' : 'Drag to resize panes'}
          />
        )}

        {scheduleViewMode !== 'table_only' && (
          <div
            className="flex-1 min-w-0 h-full overflow-hidden"
            data-testid="schedule-gantt-pane"
          >
            <GanttChart
              rows={rows}
              scrollRef={ganttScrollRef}
              onScroll={handleGanttScroll}
              hoveredId={hoveredId}
              onHoverId={setHoveredId}
              fitTrigger={fitTrigger}
              activityFloatPaths={floatPathsResult?.activityFloatPaths}
            />
          </div>
        )}
      </div>

      {/* Collapsible, Resizable P6-Style Bottom Activity Details Panel */}
      <ActivityDetailsDock orderedActivityIds={orderedActivityIds} />

      <ColumnChooserModal />
      <GanttPrintModal rows={rows} />
      <ActivityCodesModal />
      <GroupSortFilterModal />
      <GlobalChangeModal />
    </div>
  );
}
