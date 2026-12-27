import { useMemo, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChartHorizontal,
  Bookmark,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns3,
  Diamond,
  Flame,
  FolderPlus,
  GitCommitHorizontal,
  GitFork,
  Layers,
  PanelLeft,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Table2,
  Tags,
  Trash2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  deleteScheduleLayout,
  listScheduleLayouts,
  saveScheduleLayout,
} from '@/db/repository';
import { CalendarEngine } from '@/engine/calendar';
import {
  computeCollapsedGroupIdsForLevel,
  computeCollapsedWbsIdsForLevel,
  computeMaxHierarchyLevel,
  hasActiveFilter,
  isDefaultWbsGrouping,
} from '@/engine/groupSortFilter';
import type { FloatPathBasis } from '@/engine/multipleFloatPaths';
import { detectOutOfSequence } from '@/engine/outOfSequence';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore, type ScheduleViewMode } from '@/store/useUIStore';
import type { TimeDisplayMode } from '@/engine/dateFormat';
import { getDictionary } from '@/i18n';
import type { ScheduleLayout } from '@/types/codes';
import type { GanttZoom, ScheduleLogicMode } from '@/types/domain';

const ZOOM_LEVELS: GanttZoom[] = ['day', 'week', 'month', 'quarter'];

interface GanttToolbarProps {
  onAddActivity: () => void;
  onAddMilestone: () => void;
  onAddWbs: () => void;
  onFitView: () => void;
}

export function GanttToolbar({
  onAddActivity,
  onAddMilestone,
  onAddWbs,
  onFitView,
}: GanttToolbarProps) {
  const {
    locale,
    zoom,
    setZoom,
    showCritical,
    toggleShowCritical,
    showBaseline,
    toggleShowBaseline,
    showLinks,
    toggleShowLinks,
    showDataDate,
    toggleShowDataDate,
    setColumnChooserOpen,
    setPrintModalOpen,
    setActivityCodesModalOpen,
    setGroupFilterModalOpen,
    columnConfig,
    groupBy,
    sortBy,
    filterConfig,
    activeLayoutId,
    applyScheduleLayout,
    resetLayoutState,
    setActiveView,
    setDcmaTab,
    floatPathsMode,
    floatPathBasis,
    setFloatPathsMode,
    setFloatPathBasis,
    scheduleViewMode,
    setScheduleViewMode,
    timeDisplayMode,
    setTimeDisplayMode,
    setGlobalChangeOpen,
    setCollapsedGroupIds,
    showToast,
  } = useUIStore();
  const t = getDictionary(locale);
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
    updateProjectFields,
    setAllWbsCollapsed,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const maxLevel = useMemo(
    () => computeMaxHierarchyLevel(groupBy, wbsNodes),
    [groupBy, wbsNodes],
  );

  const handleExpandAll = async () => {
    if (isDefaultWbsGrouping(groupBy)) {
      await setAllWbsCollapsed(new Set());
    } else {
      setCollapsedGroupIds([]);
    }
  };

  const handleCollapseToLevel = async (level: number) => {
    if (isDefaultWbsGrouping(groupBy)) {
      const ids = computeCollapsedWbsIdsForLevel(wbsNodes, level);
      await setAllWbsCollapsed(ids);
      return;
    }
    if (!project || !schedule?.ok) return;
    const ids = computeCollapsedGroupIdsForLevel({
      activities,
      groupBy,
      sortBy,
      filterConfig,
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
      targetLevel: level,
    });
    setCollapsedGroupIds(ids);
  };

  const oosCount = useMemo(() => {
    if (!project || !schedule?.ok) return 0;
    const cal = calendars.find((c) => c.id === project.defaultCalendarId) ?? calendars[0];
    if (!cal) return 0;
    return detectOutOfSequence(
      activities,
      dependencies,
      new CalendarEngine(cal),
      project.dataDate,
      new Set(schedule.criticalActivityIds),
    ).length;
  }, [project, calendars, activities, dependencies, schedule]);

  const [layoutsOpen, setLayoutsOpen] = useState(false);
  const [savedLayouts, setSavedLayouts] = useState<ScheduleLayout[]>([]);
  const [layoutName, setLayoutName] = useState('');

  useEffect(() => {
    if (layoutsOpen) {
      void listScheduleLayouts().then(setSavedLayouts);
    }
  }, [layoutsOpen]);

  const zoomLabels: Record<GanttZoom, string> = isAr
    ? { day: 'يوم', week: 'أسبوع', month: 'شهر', quarter: 'ربع سنة' }
    : { day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter' };

  const zoomIdx = ZOOM_LEVELS.indexOf(zoom);
  const activeBadgeCount =
    (isDefaultWbsGrouping(groupBy) ? 0 : 1) +
    (hasActiveFilter(filterConfig) ? 1 : 0) +
    (sortBy.length > 0 ? 1 : 0);

  const handleSaveLayout = async () => {
    const name = layoutName.trim();
    if (!name) return;
    const now = new Date().toISOString();
    const widths: Record<string, number> = {};
    const visibleCols: string[] = [];
    for (const c of columnConfig) {
      widths[c.id] = c.width;
      if (c.visible) visibleCols.push(c.id);
    }
    const layout: ScheduleLayout = {
      id: `layout-${Date.now()}`,
      name,
      visibleColumns: visibleCols,
      columnWidths: widths,
      groupBy,
      sortBy,
      filterConfig,
      createdAt: now,
      updatedAt: now,
    };
    await saveScheduleLayout(layout);
    setLayoutName('');
    setSavedLayouts(await listScheduleLayouts());
    applyScheduleLayout(layout);
    showToast(isAr ? `تم حفظ التخطيط: ${name}` : `Saved layout: ${name}`, 'success');
  };

  const handleDeleteLayout = async (id: string) => {
    await deleteScheduleLayout(id);
    setSavedLayouts(await listScheduleLayouts());
    showToast(isAr ? 'تم حذف التخطيط' : 'Layout deleted', 'info');
  };

  return (
    <div className="min-h-11 shrink-0 border-b border-app-border bg-app-surface px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 overflow-visible relative z-30">
      {/* Add Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onAddActivity}
          data-testid="add-activity-btn"
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{isAr ? 'نشاط' : 'Activity'}</span>
        </button>
        <button
          type="button"
          onClick={onAddMilestone}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/60 text-xs font-medium text-text-primary cursor-pointer transition-colors"
        >
          <Diamond className="h-3 w-3 text-amber-500" />
          <span className="hidden sm:inline">{isAr ? 'معلم' : 'Milestone'}</span>
        </button>
        <button
          type="button"
          onClick={onAddWbs}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/60 text-xs font-medium text-text-primary cursor-pointer transition-colors"
        >
          <FolderPlus className="h-3.5 w-3.5 text-brand" />
          <span className="hidden sm:inline">{isAr ? 'مرحلة' : 'WBS'}</span>
        </button>

        {schedule?.ok && (
          <div className="hidden 2xl:flex items-center gap-1.5 text-[10.5px] px-2 py-0.5 rounded bg-app-surface-alt border border-app-border text-text-secondary tabular-nums ms-1">
            <span className="font-mono font-semibold text-text-primary">{schedule.projectStart}</span>
            <span>→</span>
            <span className="font-mono font-semibold text-brand">{schedule.projectFinish}</span>
            <span className="text-critical font-semibold">· {schedule.criticalActivityIds.length} {isAr ? 'حرج' : 'crit'}</span>
          </div>
        )}
      </div>

      {/* Overlay Toggles + P6 Tools + Zoom */}
      <div className="flex flex-wrap items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={toggleShowCritical}
          title={isAr ? 'المسار الحرج' : 'Critical'}
          className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border cursor-pointer transition-colors ${
            showCritical
              ? 'bg-critical/10 text-critical border-critical/30'
              : 'bg-app-surface-alt text-text-muted border-app-border'
          }`}
        >
          <Flame className="h-3 w-3" />
          <span className="hidden lg:inline">{isAr ? 'حرج' : 'Crit'}</span>
        </button>

        <button
          type="button"
          onClick={toggleShowBaseline}
          title={isAr ? 'خط الأساس' : 'Baseline'}
          className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border cursor-pointer transition-colors ${
            showBaseline
              ? 'bg-baseline/10 text-baseline border-baseline/30'
              : 'bg-app-surface-alt text-text-muted border-app-border'
          }`}
        >
          <GitCommitHorizontal className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">{isAr ? 'الأساس' : 'BL'}</span>
        </button>

        <button
          type="button"
          onClick={toggleShowLinks}
          title={isAr ? 'العلاقات' : 'Links'}
          className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border cursor-pointer transition-colors ${
            showLinks
              ? 'bg-brand-soft text-brand border-brand/30'
              : 'bg-app-surface-alt text-text-muted border-app-border'
          }`}
        >
          <GitFork className="h-3 w-3" />
        </button>

        <button
          type="button"
          onClick={toggleShowDataDate}
          title={isAr ? 'تاريخ البيانات' : 'Data Date'}
          className={`inline-flex items-center gap-1 h-7 px-1.5 rounded-md text-[10.5px] font-bold border cursor-pointer transition-colors ${
            showDataDate
              ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
              : 'bg-app-surface-alt text-text-muted border-app-border'
          }`}
        >
          DD
        </button>

        <div className="h-4 w-px bg-app-border mx-0.5" />

        {/* Zoom Controls */}
        <button
          type="button"
          onClick={() => zoomIdx > 0 && setZoom(ZOOM_LEVELS[zoomIdx - 1]!)}
          disabled={zoomIdx <= 0}
          className="h-7 w-6 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt hover:bg-app-border/60 disabled:opacity-40 cursor-pointer"
        >
          <ZoomIn className="h-3 w-3" />
        </button>

        <div className="hidden md:flex items-center rounded-md border border-app-border overflow-hidden">
          {ZOOM_LEVELS.map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => setZoom(z)}
              data-testid={`zoom-${z}`}
              className={`h-7 px-1.5 text-[10.5px] font-medium cursor-pointer transition-colors ${
                zoom === z
                  ? 'bg-brand text-white'
                  : 'bg-app-surface-alt text-text-secondary hover:bg-app-border/50'
              }`}
            >
              {zoomLabels[z]}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() =>
            zoomIdx < ZOOM_LEVELS.length - 1 && setZoom(ZOOM_LEVELS[zoomIdx + 1]!)
          }
          disabled={zoomIdx >= ZOOM_LEVELS.length - 1}
          className="h-7 w-6 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt hover:bg-app-border/60 disabled:opacity-40 cursor-pointer"
        >
          <ZoomOut className="h-3 w-3" />
        </button>

        <button
          type="button"
          onClick={onFitView}
          className="h-7 px-1.5 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/60 text-[10.5px] font-medium text-text-secondary cursor-pointer hidden xl:inline-flex items-center"
        >
          {isAr ? 'ملاءمة' : 'Fit'}
        </button>

        <div className="h-4 w-px bg-app-border mx-0.5" />

        {/* Expand All / Collapse All / Collapse to Level N */}
        <div className="inline-flex items-center gap-1" data-testid="hierarchy-collapse-controls">
          <button
            type="button"
            data-testid="expand-all-btn"
            onClick={() => void handleExpandAll()}
            title={t.toolbar.expandAll}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-text-primary cursor-pointer transition-colors"
          >
            <ChevronsUpDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="collapse-all-btn"
            onClick={() => void handleCollapseToLevel(1)}
            title={t.toolbar.collapseAll}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-text-primary cursor-pointer transition-colors"
          >
            <ChevronsDownUp className="h-3.5 w-3.5" />
          </button>
          <select
            data-testid="collapse-level-select"
            value=""
            onChange={(e) => {
              const val = e.target.value;
              if (val === 'all') void handleExpandAll();
              else if (val) void handleCollapseToLevel(Number(val));
            }}
            title={t.toolbar.collapseLevelLabel}
            className="h-7 px-1.5 rounded-md border border-app-border bg-app-surface-alt text-[10.5px] font-semibold text-text-primary cursor-pointer focus:outline-none focus:border-brand"
          >
            <option value="">{t.toolbar.collapseLevelLabel}</option>
            {Array.from({ length: maxLevel }, (_, i) => i + 1).map((lv) => (
              <option key={lv} value={String(lv)}>
                {`${t.toolbar.levelPrefix} ${lv}`}
              </option>
            ))}
            <option value="all">{t.toolbar.expandAll}</option>
          </select>
        </div>

        {/* 3-Mode View Switcher: Split | Table | Gantt */}
        <div
          className="inline-flex items-center rounded-md border border-app-border bg-app-surface-alt overflow-hidden h-7"
          data-testid="schedule-view-mode-switcher"
        >
          {(
            [
              { id: 'split', label: t.toolbar.viewSplit, Icon: PanelLeft },
              { id: 'table_only', label: t.toolbar.viewTable, Icon: Table2 },
              { id: 'gantt_only', label: t.toolbar.viewGantt, Icon: BarChartHorizontal },
            ] as Array<{ id: ScheduleViewMode; label: string; Icon: typeof PanelLeft }>
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              data-testid={`view-mode-${id}`}
              onClick={() => setScheduleViewMode(id)}
              title={label}
              className={`h-full px-2 inline-flex items-center gap-1 text-[10.5px] font-semibold cursor-pointer transition-colors ${
                scheduleViewMode === id
                  ? 'bg-brand text-white'
                  : 'text-text-secondary hover:bg-app-border/50'
              }`}
            >
              <Icon className="h-3 w-3" />
              <span className="hidden xl:inline">{label}</span>
            </button>
          ))}
        </div>

        <div className="h-4 w-px bg-app-border mx-0.5" />

        {/* P6 Schedule Logic Mode Switcher + OOS Badge */}
        {project && (
          <div className="inline-flex items-center gap-1">
            <select
              value={project.scheduleLogicMode ?? 'retained_logic'}
              data-testid="logic-mode-select"
              title={isAr ? 'منطق حساب التقدم (P6)' : 'Progress Calculation Mode (P6)'}
              onChange={(e) => {
                const next = e.target.value as ScheduleLogicMode;
                void updateProjectFields({ scheduleLogicMode: next }).then(() => {
                  const lbl =
                    next === 'retained_logic'
                      ? isAr ? 'المنطق المحتفظ به' : 'Retained Logic'
                      : next === 'progress_override'
                        ? isAr ? 'تجاوز التقدم' : 'Progress Override'
                        : isAr ? 'التواريخ الفعلية' : 'Actual Dates';
                  showToast(isAr ? `تم تفعيل: ${lbl}` : `Switched to: ${lbl}`, 'info');
                });
              }}
              className="h-7 px-1.5 rounded-md border border-app-border bg-app-surface-alt text-[10.5px] font-semibold text-text-primary cursor-pointer focus:outline-none focus:border-brand"
            >
              <option value="retained_logic">
                {isAr ? 'المنطق المحتفظ به' : 'Retained Logic'}
              </option>
              <option value="progress_override">
                {isAr ? 'تجاوز التقدم' : 'Progress Override'}
              </option>
              <option value="actual_dates">
                {isAr ? 'التواريخ الفعلية' : 'Actual Dates'}
              </option>
            </select>

            <button
              type="button"
              data-testid="oos-badge-btn"
              onClick={() => {
                setDcmaTab('oos');
                setActiveView('dcma');
              }}
              title={
                isAr
                  ? 'عرض تعارضات التسلسل ومقارنة أوضاع الجدولة'
                  : 'Inspect Out-of-Sequence progress & compare 3 logic modes'
              }
              className={`inline-flex items-center gap-1 h-7 px-1.5 rounded-md border text-[10.5px] font-mono font-bold cursor-pointer transition-colors ${
                oosCount > 0
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-400'
                  : 'border-app-border bg-app-surface-alt text-text-muted hover:text-brand'
              }`}
            >
              <AlertTriangle className="h-3 w-3" />
              <span>OOS:{oosCount}</span>
            </button>
          </div>
        )}

        <div className="h-4 w-px bg-app-border mx-0.5" />

        {/* Multiple Float Paths (P6) */}
        <div className="inline-flex items-center gap-1" data-testid="float-paths-control">
          <select
            data-testid="float-paths-select"
            value={floatPathsMode === 'off' ? 'off' : floatPathsMode === 'all' ? 'all' : String(floatPathsMode)}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'off') setFloatPathsMode('off');
              else if (v === 'all') setFloatPathsMode('all');
              else setFloatPathsMode(Number(v));
            }}
            title={isAr ? 'مسارات السماح المتعددة (Multiple Float Paths)' : 'Multiple Float Paths (P6)'}
            className={`h-7 px-1.5 rounded-md border text-[10.5px] font-semibold cursor-pointer focus:outline-none ${
              floatPathsMode !== 'off'
                ? 'border-brand bg-brand-soft text-brand'
                : 'border-app-border bg-app-surface-alt text-text-primary'
            }`}
          >
            <option value="off">{isAr ? 'مسارات السماح: إيقاف' : 'Float Paths: Off'}</option>
            <option value="all">{isAr ? 'كل المسارات (P1–P5)' : 'All Paths (P1–P5)'}</option>
            <option value="1">{isAr ? 'مسار 1 (الحرج)' : 'Path 1 (Critical)'}</option>
            <option value="2">{isAr ? 'مسار 2' : 'Path 2'}</option>
            <option value="3">{isAr ? 'مسار 3' : 'Path 3'}</option>
            <option value="4">{isAr ? 'مسار 4' : 'Path 4'}</option>
            <option value="5">{isAr ? 'مسار 5' : 'Path 5'}</option>
          </select>
          {floatPathsMode !== 'off' && (
            <select
              data-testid="float-path-basis-select"
              value={floatPathBasis}
              onChange={(e) => setFloatPathBasis(e.target.value as FloatPathBasis)}
              className="h-7 px-1 rounded-md border border-brand/40 bg-app-surface-alt text-[10px] font-mono font-semibold text-text-primary cursor-pointer"
            >
              <option value="total_float">TF</option>
              <option value="free_float">FF</option>
            </select>
          )}
        </div>

        <div className="h-4 w-px bg-app-border mx-0.5" />

        {/* P6 Activity Codes */}
        <button
          type="button"
          data-testid="open-codes-btn"
          onClick={() => setActivityCodesModalOpen(true)}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-[11px] font-semibold text-text-primary cursor-pointer transition-colors"
        >
          <Tags className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{isAr ? 'الأكواد' : 'Codes'}</span>
        </button>

        {/* P6 Global Change */}
        <button
          type="button"
          data-testid="open-global-change-btn"
          onClick={() => setGlobalChangeOpen(true)}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-[11px] font-semibold text-text-primary cursor-pointer transition-colors"
        >
          <Wand2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{isAr ? 'تعديل شامل' : 'Global Change'}</span>
        </button>

        {/* Date/Time Display Mode */}
        <select
          data-testid="time-display-select"
          value={timeDisplayMode}
          onChange={(e) => setTimeDisplayMode(e.target.value as TimeDisplayMode)}
          title={isAr ? 'إظهار الوقت داخل التواريخ' : 'Show / Hide Time in Dates'}
          className={`h-7 px-1.5 rounded-md border text-[10.5px] font-semibold cursor-pointer focus:outline-none ${
            timeDisplayMode !== 'hidden'
              ? 'border-brand bg-brand-soft text-brand'
              : 'border-app-border bg-app-surface-alt text-text-primary'
          }`}
        >
          <option value="hidden">{isAr ? 'التاريخ فقط' : 'Date Only'}</option>
          <option value="24h">{isAr ? '24 ساعة' : '24h'}</option>
          <option value="12h">{isAr ? '12 ساعة' : '12h'}</option>
        </select>

        {/* P6 Group / Sort / Filter */}
        <button
          type="button"
          data-testid="open-gsf-btn"
          onClick={() => setGroupFilterModalOpen(true)}
          className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors ${
            activeBadgeCount > 0
              ? 'border-brand bg-brand-soft text-brand'
              : 'border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-text-primary'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{isAr ? 'تجميع / فلتر' : 'Group / Filter'}</span>
          {activeBadgeCount > 0 && (
            <span className="inline-flex items-center justify-center h-4 min-w-[16px] px-1 rounded-full bg-brand text-white text-[9.5px] font-mono font-bold">
              {activeBadgeCount}
            </span>
          )}
        </button>

        {/* Saved Layouts Dropdown */}
        <div className="relative">
          <button
            type="button"
            data-testid="open-layouts-btn"
            onClick={() => setLayoutsOpen((v) => !v)}
            className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors ${
              layoutsOpen || activeLayoutId
                ? 'border-brand bg-brand-soft text-brand'
                : 'border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-text-primary'
            }`}
          >
            <Bookmark className="h-3.5 w-3.5" />
            <span className="hidden md:inline">{isAr ? 'التخطيطات' : 'Layouts'}</span>
          </button>

          {layoutsOpen && (
            <div
              data-testid="layouts-dropdown"
              className="absolute end-0 top-9 w-72 rounded-xl border border-app-border-strong bg-app-surface shadow-2xl p-3 space-y-2.5 z-50 text-xs"
            >
              <div className="font-bold text-text-primary flex items-center justify-between">
                <span>{isAr ? 'التخطيطات المحفوظة (P6 Layouts)' : 'Saved Schedule Layouts'}</span>
                <button
                  type="button"
                  onClick={() => {
                    resetLayoutState();
                    setLayoutsOpen(false);
                    showToast(isAr ? 'تمت استعادة عرض WBS الافتراضي' : 'Reset to default WBS layout', 'info');
                  }}
                  className="inline-flex items-center gap-1 text-[10.5px] font-medium text-text-muted hover:text-brand cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{isAr ? 'افتراضي' : 'Reset'}</span>
                </button>
              </div>

              <div className="flex gap-1.5">
                <input
                  value={layoutName}
                  data-testid="layout-name-input"
                  onChange={(e) => setLayoutName(e.target.value)}
                  placeholder={isAr ? 'اسم التخطيط الجديد...' : 'Save current view as...'}
                  className="flex-1 h-7 px-2 rounded border border-app-border bg-app-surface-alt text-xs focus:outline-none focus:border-brand"
                />
                <button
                  type="button"
                  data-testid="layout-save-btn"
                  onClick={() => void handleSaveLayout()}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
                >
                  <Save className="h-3 w-3" />
                  <span>{isAr ? 'حفظ' : 'Save'}</span>
                </button>
              </div>

              <div className="max-h-52 overflow-y-auto space-y-1">
                {savedLayouts.length === 0 ? (
                  <p className="text-center py-4 text-[11px] text-text-muted">
                    {isAr ? 'لا توجد تخطيطات محفوظة بعد' : 'No saved layouts yet'}
                  </p>
                ) : (
                  savedLayouts.map((ly) => (
                    <div
                      key={ly.id}
                      data-testid={`saved-layout-${ly.id}`}
                      className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border ${
                        activeLayoutId === ly.id
                          ? 'border-brand bg-brand-soft/60'
                          : 'border-app-border bg-app-surface-alt'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          applyScheduleLayout(ly);
                          setLayoutsOpen(false);
                          showToast(isAr ? `تم تحميل التخطيط: ${ly.name}` : `Loaded layout: ${ly.name}`, 'success');
                        }}
                        className="flex-1 text-start cursor-pointer min-w-0"
                      >
                        <div className="font-semibold text-text-primary truncate">{ly.name}</div>
                        <div className="text-[10px] text-text-muted">
                          {ly.visibleColumns.length} cols · {ly.groupBy.length} grp · {ly.filterConfig.rules.length} flt
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteLayout(ly.id)}
                        className="p-1 text-text-muted hover:text-critical cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          data-testid="open-columns-btn"
          onClick={() => setColumnChooserOpen(true)}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-[11px] font-semibold text-text-primary cursor-pointer transition-colors"
        >
          <Columns3 className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">{isAr ? 'الأعمدة' : 'Columns'}</span>
        </button>

        <button
          type="button"
          data-testid="open-print-btn"
          onClick={() => setPrintModalOpen(true)}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-brand/40 bg-brand-soft hover:bg-brand hover:text-white text-[11px] font-semibold text-brand cursor-pointer transition-colors"
        >
          <Printer className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{isAr ? 'طباعة / PDF' : 'Print / PDF'}</span>
        </button>
      </div>
    </div>
  );
}
