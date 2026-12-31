import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChartHorizontal,
  Bookmark,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Columns3,
  Copy,
  Diamond,
  Eye,
  FileSpreadsheet,
  Flame,
  FolderPlus,
  GitCommitHorizontal,
  GitFork,
  Layers,
  PanelBottomClose,
  PanelBottomOpen,
  PanelLeft,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Scissors,
  Table2,
  Tags,
  Trash2,
  Wand2,
  Wrench,
} from 'lucide-react';
import {
  deleteScheduleLayout,
  listScheduleLayouts,
  saveScheduleLayout,
} from '@/db/repository';
import { buildP6ScheduleLog, countP6HealthIssues } from '@/engine/p6ScheduleLog';
import type { TimeDisplayMode } from '@/engine/dateFormat';
import {
  computeCollapsedGroupIdsForLevel,
  computeCollapsedWbsIdsForLevel,
  computeMaxHierarchyLevel,
  hasActiveFilter,
  isDefaultWbsGrouping,
} from '@/engine/groupSortFilter';
import type { FloatPathBasis } from '@/engine/multipleFloatPaths';
import { getDictionary } from '@/i18n';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore, type ScheduleViewMode } from '@/store/useUIStore';
import type { ScheduleLayout } from '@/types/codes';
import type { GanttZoom, ScheduleLogicMode } from '@/types/domain';
import { ToolbarMenu } from './ToolbarMenu';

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
    detailsDockOpen,
    toggleDetailsDock,
    timeDisplayMode,
    setTimeDisplayMode,
    setGlobalChangeOpen,
    setSpreadsheetImportOpen,
    setPasteModalTargetWbsId,
    selectedActivityId,
    selectedActivityIds,
    selectedWbsId,
    clipboard,
    setClipboard,
    setCollapsedGroupIds,
    hideEmptyWbsWhenFiltered,
    toggleHideEmptyWbsWhenFiltered,
    autoSchedule,
    scheduleDirty,
    setAutoSchedule,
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
    recalculateSchedule,
    moveActivitiesToWbs,
    getProjectBundle,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [savedLayouts, setSavedLayouts] = useState<ScheduleLayout[]>([]);
  const [layoutName, setLayoutName] = useState('');

  useEffect(() => {
    if (openMenu === 'layout') {
      void listScheduleLayouts().then(setSavedLayouts);
    }
  }, [openMenu]);

  const toggleMenu = (id: string) => setOpenMenu((cur) => (cur === id ? null : id));
  const closeMenus = () => setOpenMenu(null);

  const healthIssueCount = useMemo(() => {
    if (!project || !schedule?.ok) return 0;
    const bundle = getProjectBundle();
    if (!bundle) return 0;
    return countP6HealthIssues(buildP6ScheduleLog(bundle, schedule));
  }, [project, calendars, activities, dependencies, schedule, getProjectBundle]);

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
    closeMenus();
  };

  const handleCollapseToLevel = async (level: number) => {
    if (isDefaultWbsGrouping(groupBy)) {
      const ids = computeCollapsedWbsIdsForLevel(wbsNodes, level);
      await setAllWbsCollapsed(ids);
    } else if (project && schedule?.ok) {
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
    }
    closeMenus();
  };

  const zoomLabels: Record<GanttZoom, string> = isAr
    ? { day: 'يوم', week: 'أسبوع', month: 'شهر', quarter: 'ربع' }
    : { day: 'Day', week: 'Week', month: 'Month', quarter: 'Qtr' };

  const activeLayoutBadge =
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
      hideEmptyWbsWhenFiltered,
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
    <div
      data-testid="gantt-toolbar"
      className="h-11 shrink-0 border-b border-app-border bg-app-surface px-3 flex items-center justify-between gap-2 relative z-40"
    >
      {/* START: Always-Visible Quick Actions + 3-Mode View Switcher */}
      <div className="flex items-center gap-1.5 min-w-0">
        <button
          type="button"
          onClick={onAddActivity}
          data-testid="add-activity-btn"
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer transition-colors shrink-0 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{isAr ? 'نشاط' : 'Activity'}</span>
        </button>
        <button
          type="button"
          onClick={onAddMilestone}
          title={isAr ? 'إضافة معلم رئيسي' : 'Add Milestone'}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/60 text-xs font-medium text-text-primary cursor-pointer transition-colors shrink-0 whitespace-nowrap"
        >
          <Diamond className="h-3 w-3 text-amber-500" />
          <span className="hidden md:inline">{isAr ? 'معلم' : 'Milestone'}</span>
        </button>
        <button
          type="button"
          onClick={onAddWbs}
          title={isAr ? 'إضافة مرحلة WBS' : 'Add WBS Phase'}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/60 text-xs font-medium text-text-primary cursor-pointer transition-colors shrink-0 whitespace-nowrap"
        >
          <FolderPlus className="h-3.5 w-3.5 text-brand" />
          <span className="hidden md:inline">{isAr ? 'مرحلة' : 'WBS'}</span>
        </button>

        <div className="h-4 w-px bg-app-border mx-0.5 shrink-0" />

        {/* 3-Mode View Switcher: Split | Table | Gantt */}
        <div
          className="inline-flex items-center rounded-md border border-app-border bg-app-surface-alt overflow-hidden h-7 shrink-0"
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
              className={`h-full px-2 inline-flex items-center gap-1 text-[10.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                scheduleViewMode === id
                  ? 'bg-brand text-white'
                  : 'text-text-secondary hover:bg-app-border/50'
              }`}
            >
              <Icon className="h-3 w-3" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          data-testid="toggle-details-dock-btn"
          onClick={toggleDetailsDock}
          title={isAr ? 'إظهار/إخفاء لوحة تفاصيل النشاط السفلية' : 'Toggle Activity Details bottom panel'}
          className={`h-7 px-2 rounded-md border inline-flex items-center gap-1 text-[10.5px] font-semibold cursor-pointer transition-colors shrink-0 whitespace-nowrap ${
            detailsDockOpen
              ? 'bg-brand text-white border-brand'
              : 'border-app-border-strong bg-app-surface-alt text-text-secondary hover:bg-app-border/50'
          }`}
        >
          {detailsDockOpen ? (
            <PanelBottomClose className="h-3.5 w-3.5" />
          ) : (
            <PanelBottomOpen className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline">{isAr ? 'التفاصيل' : 'Details'}</span>
        </button>

        {selectedActivityIds.length > 1 && (
          <span
            data-testid="selection-count-badge"
            className="inline-flex items-center h-6 px-2 rounded-full bg-brand-soft text-brand text-[10.5px] font-semibold shrink-0 whitespace-nowrap"
          >
            {isAr ? `${selectedActivityIds.length} محدد` : `${selectedActivityIds.length} selected`}
          </span>
        )}

        {schedule?.ok && (
          <div className="hidden 2xl:flex items-center gap-1.5 text-[10.5px] px-2 py-0.5 rounded bg-app-surface-alt border border-app-border text-text-secondary tabular-nums ms-1 shrink-0 whitespace-nowrap">
            <span className="font-mono font-semibold text-text-primary">{schedule.projectStart}</span>
            <span>→</span>
            <span className="font-mono font-semibold text-brand">{schedule.projectFinish}</span>
            <span className="text-critical font-semibold">
              · {schedule.criticalActivityIds.length} {isAr ? 'حرج' : 'crit'}
            </span>
          </div>
        )}
      </div>

      {/* END: P6-Style Dropdown Menus + OOS Badge + Print/PDF */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Dropdown 1: View */}
        <ToolbarMenu
          id="view"
          testId="menu-view-btn"
          label={isAr ? 'عرض' : 'View'}
          icon={<Eye className="h-3.5 w-3.5" />}
          isOpen={openMenu === 'view'}
          onToggle={toggleMenu}
          onClose={closeMenus}
          align="end"
          widthClass="w-72"
        >
          {/* Hierarchy */}
          <div className="px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-text-muted">
            {isAr ? 'الهيكل الهرمي' : 'Hierarchy'}
          </div>
          <div className="grid grid-cols-2 gap-1.5 px-1">
            <button
              type="button"
              data-testid="expand-all-btn"
              onClick={() => void handleExpandAll()}
              className="h-7 px-2 inline-flex items-center justify-center gap-1 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand font-medium cursor-pointer"
            >
              <ChevronsUpDown className="h-3.5 w-3.5" />
              <span>{t.toolbar.expandAll}</span>
            </button>
            <button
              type="button"
              data-testid="collapse-all-btn"
              onClick={() => void handleCollapseToLevel(1)}
              className="h-7 px-2 inline-flex items-center justify-center gap-1 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand font-medium cursor-pointer"
            >
              <ChevronsDownUp className="h-3.5 w-3.5" />
              <span>{t.toolbar.collapseAll}</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-1 px-1 pb-1">
            {Array.from({ length: maxLevel }, (_, i) => i + 1).map((lv) => (
              <button
                key={lv}
                type="button"
                data-testid={`collapse-level-${lv}`}
                onClick={() => void handleCollapseToLevel(lv)}
                className="h-6 px-2 rounded border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-[10.5px] font-medium cursor-pointer"
              >
                {`${t.toolbar.levelPrefix} ${lv}`}
              </button>
            ))}
          </div>

          <div className="h-px bg-app-border my-1" />

          {/* Zoom */}
          <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-text-muted">
            {isAr ? 'مقياس الزمن' : 'Timeline Zoom'}
          </div>
          <div className="flex items-center gap-1 px-1">
            <div className="flex-1 grid grid-cols-4 rounded-md border border-app-border overflow-hidden">
              {ZOOM_LEVELS.map((z) => (
                <button
                  key={z}
                  type="button"
                  data-testid={`zoom-${z}`}
                  onClick={() => setZoom(z)}
                  className={`h-7 text-[10.5px] font-medium cursor-pointer ${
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
              onClick={() => {
                onFitView();
                closeMenus();
              }}
              className="h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:border-brand text-[10.5px] font-medium cursor-pointer"
            >
              {isAr ? 'ملاءمة' : 'Fit'}
            </button>
          </div>

          <div className="h-px bg-app-border my-1" />

          {/* Overlays */}
          <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-text-muted">
            {isAr ? 'طبقات مخطط جانت' : 'Gantt Overlays'}
          </div>
          <div className="space-y-0.5 px-1">
            {[
              { key: 'crit', label: isAr ? 'المسار الحرج (Critical)' : 'Critical Path', active: showCritical, onClick: toggleShowCritical, Icon: Flame, color: 'text-critical' },
              { key: 'bl', label: isAr ? 'أشرطة خط الأساس (Baseline)' : 'Baseline Bars', active: showBaseline, onClick: toggleShowBaseline, Icon: GitCommitHorizontal, color: 'text-baseline' },
              { key: 'links', label: isAr ? 'أسهم العلاقات (Links)' : 'Dependency Arrows', active: showLinks, onClick: toggleShowLinks, Icon: GitFork, color: 'text-brand' },
              { key: 'dd', label: isAr ? 'خط تاريخ البيانات (DD)' : 'Data Date Line (DD)', active: showDataDate, onClick: toggleShowDataDate, Icon: AlertTriangle, color: 'text-amber-500' },
            ].map(({ key, label, active, onClick, Icon, color }) => (
              <button
                key={key}
                type="button"
                onClick={onClick}
                className="w-full h-7 px-2 rounded-md hover:bg-app-surface-alt flex items-center justify-between text-start cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 text-text-primary">
                  <Icon className={`h-3.5 w-3.5 ${color}`} />
                  <span>{label}</span>
                </span>
                {active && <Check className="h-3.5 w-3.5 text-brand" />}
              </button>
            ))}
          </div>

          <div className="h-px bg-app-border my-1" />

          {/* Time Display */}
          <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-text-muted">
            {isAr ? 'عرض الوقت في التواريخ' : 'Time Display'}
          </div>
          <div className="grid grid-cols-3 rounded-md border border-app-border overflow-hidden mx-1 mb-1">
            {(
              [
                { id: 'hidden', label: isAr ? 'التاريخ فقط' : 'Date Only' },
                { id: '24h', label: isAr ? '24 ساعة' : '24h' },
                { id: '12h', label: isAr ? '12 ساعة' : '12h' },
              ] as Array<{ id: TimeDisplayMode; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`time-mode-${opt.id}`}
                onClick={() => setTimeDisplayMode(opt.id)}
                className={`h-7 text-[10.5px] font-semibold cursor-pointer ${
                  timeDisplayMode === opt.id
                    ? 'bg-brand text-white'
                    : 'bg-app-surface-alt text-text-secondary hover:bg-app-border/50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </ToolbarMenu>

        {/* Dropdown 2: Layout */}
        <ToolbarMenu
          id="layout"
          testId="menu-layout-btn"
          label={isAr ? 'التخطيط' : 'Layout'}
          icon={<Layers className="h-3.5 w-3.5" />}
          badge={activeLayoutBadge}
          isOpen={openMenu === 'layout'}
          onToggle={toggleMenu}
          onClose={closeMenus}
          align="end"
          widthClass="w-72"
        >
          <div className="space-y-0.5 px-1">
            <button
              type="button"
              data-testid="open-gsf-btn"
              onClick={() => {
                setGroupFilterModalOpen(true);
                closeMenus();
              }}
              className="w-full h-8 px-2 rounded-md hover:bg-app-surface-alt flex items-center justify-between text-start font-medium text-text-primary cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Layers className="h-3.5 w-3.5 text-brand" />
                <span>{isAr ? 'تجميع / فرز / فلتر...' : 'Group / Sort / Filter...'}</span>
              </span>
              {activeLayoutBadge > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-brand text-white text-[10px] font-mono font-bold">
                  {activeLayoutBadge}
                </span>
              )}
            </button>
            <button
              type="button"
              data-testid="open-columns-btn"
              onClick={() => {
                setColumnChooserOpen(true);
                closeMenus();
              }}
              className="w-full h-8 px-2 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start font-medium text-text-primary cursor-pointer"
            >
              <Columns3 className="h-3.5 w-3.5 text-brand" />
              <span>{isAr ? 'اختيار الأعمدة...' : 'Columns...'}</span>
            </button>
            <button
              type="button"
              data-testid="toggle-hide-empty-wbs-menu"
              onClick={toggleHideEmptyWbsWhenFiltered}
              className="w-full h-8 px-2 rounded-md hover:bg-app-surface-alt flex items-center justify-between text-start font-medium text-text-primary cursor-pointer"
            >
              <span>{t.toolbar.hideEmptyWbs}</span>
              <span
                className={`h-4 w-4 rounded border inline-flex items-center justify-center ${
                  hideEmptyWbsWhenFiltered
                    ? 'border-brand bg-brand text-white'
                    : 'border-app-border-strong bg-app-surface'
                }`}
              >
                {hideEmptyWbsWhenFiltered && <Check className="h-3 w-3" />}
              </span>
            </button>
          </div>

          <div className="h-px bg-app-border my-1" />

          <div className="px-2 flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted inline-flex items-center gap-1">
              <Bookmark className="h-3 w-3" />
              {isAr ? 'التخطيطات المحفوظة' : 'Saved Layouts'}
            </span>
            <button
              type="button"
              onClick={() => {
                resetLayoutState();
                closeMenus();
                showToast(isAr ? 'تمت استعادة عرض WBS الافتراضي' : 'Reset to default WBS layout', 'info');
              }}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-text-muted hover:text-brand cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{isAr ? 'افتراضي' : 'Reset'}</span>
            </button>
          </div>

          <div className="flex gap-1.5 px-1">
            <input
              value={layoutName}
              data-testid="layout-name-input"
              onChange={(e) => setLayoutName(e.target.value)}
              placeholder={isAr ? 'حفظ العرض الحالي باسم...' : 'Save current view as...'}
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

          <div className="max-h-44 overflow-y-auto space-y-1 px-1 pb-1">
            {savedLayouts.length === 0 ? (
              <p className="text-center py-3 text-[11px] text-text-muted">
                {isAr ? 'لا توجد تخطيطات محفوظة بعد' : 'No saved layouts yet'}
              </p>
            ) : (
              savedLayouts.map((ly) => (
                <div
                  key={ly.id}
                  className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border ${
                    activeLayoutId === ly.id
                      ? 'border-brand bg-brand-soft/60'
                      : 'border-app-border bg-app-surface-alt'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      applyScheduleLayout(ly);
                      closeMenus();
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
        </ToolbarMenu>

        {/* Dropdown 3: Tools */}
        <ToolbarMenu
          id="tools"
          testId="menu-tools-btn"
          label={isAr ? 'أدوات' : 'Tools'}
          icon={<Wrench className="h-3.5 w-3.5" />}
          isOpen={openMenu === 'tools'}
          onToggle={toggleMenu}
          onClose={closeMenus}
          align="end"
          widthClass="w-72"
        >
          <div className="space-y-0.5 px-1">
            <button
              type="button"
              data-testid="open-codes-btn"
              onClick={() => {
                setActivityCodesModalOpen(true);
                closeMenus();
              }}
              className="w-full h-8 px-2 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start font-medium text-text-primary cursor-pointer"
            >
              <Tags className="h-3.5 w-3.5 text-brand" />
              <span>{isAr ? 'أكواد الأنشطة (Activity Codes)...' : 'Activity Codes...'}</span>
            </button>
            <button
              type="button"
              data-testid="open-global-change-btn"
              onClick={() => {
                setGlobalChangeOpen(true);
                closeMenus();
              }}
              className="w-full h-8 px-2 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start font-medium text-text-primary cursor-pointer"
            >
              <Wand2 className="h-3.5 w-3.5 text-brand" />
              <span>{isAr ? 'التعديل الشامل (Global Change)...' : 'Global Change...'}</span>
            </button>
            <button
              type="button"
              data-testid="open-spreadsheet-import-btn"
              onClick={() => {
                setSpreadsheetImportOpen(true);
                closeMenus();
              }}
              className="w-full h-8 px-2 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start font-medium text-text-primary cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>{isAr ? 'استيراد من Excel / Sheets...' : 'Import from Excel / Sheets...'}</span>
            </button>
            <div className="my-1 border-t border-app-border" />
            <div className="grid grid-cols-3 gap-1 py-0.5">
              <button
                type="button"
                data-testid="tools-cut-btn"
                disabled={selectedActivityIds.length === 0}
                onClick={() => {
                  setClipboard({ mode: 'cut', activityIds: [...selectedActivityIds] });
                  closeMenus();
                  showToast(
                    isAr ? `تم قص ${selectedActivityIds.length} نشاط` : `Cut ${selectedActivityIds.length} activity(s)`,
                    'info',
                  );
                }}
                className="h-7 px-1.5 rounded border border-app-border bg-app-surface-alt hover:border-brand disabled:opacity-40 inline-flex items-center justify-center gap-1 text-[11px] font-medium cursor-pointer disabled:cursor-not-allowed"
              >
                <Scissors className="h-3 w-3 text-amber-500" />
                <span>{isAr ? 'قص' : 'Cut'}</span>
              </button>
              <button
                type="button"
                data-testid="tools-copy-btn"
                disabled={selectedActivityIds.length === 0}
                onClick={() => {
                  setClipboard({ mode: 'copy', activityIds: [...selectedActivityIds] });
                  closeMenus();
                  showToast(
                    isAr ? `تم نسخ ${selectedActivityIds.length} نشاط` : `Copied ${selectedActivityIds.length} activity(s)`,
                    'info',
                  );
                }}
                className="h-7 px-1.5 rounded border border-app-border bg-app-surface-alt hover:border-brand disabled:opacity-40 inline-flex items-center justify-center gap-1 text-[11px] font-medium cursor-pointer disabled:cursor-not-allowed"
              >
                <Copy className="h-3 w-3 text-brand" />
                <span>{isAr ? 'نسخ' : 'Copy'}</span>
              </button>
              <button
                type="button"
                data-testid="tools-paste-btn"
                disabled={!clipboard || clipboard.activityIds.length === 0}
                onClick={() => {
                  const targetWbsId =
                    selectedWbsId ??
                    (selectedActivityId
                      ? activities.find((a) => a.id === selectedActivityId)?.wbsId
                      : null) ??
                    wbsNodes.find((w) => w.parentId === null)?.id ??
                    wbsNodes[0]?.id ??
                    null;
                  closeMenus();
                  if (!clipboard || !targetWbsId) return;
                  if (clipboard.mode === 'cut') {
                    void moveActivitiesToWbs(clipboard.activityIds, targetWbsId).then((count) => {
                      if (count > 0) {
                        showToast(
                          isAr ? `تم نقل ${count} نشاط بنجاح` : `Moved ${count} activity(s)`,
                          'success',
                        );
                      }
                      setClipboard(null);
                    });
                  } else {
                    setPasteModalTargetWbsId(targetWbsId);
                  }
                }}
                className="h-7 px-1.5 rounded border border-app-border bg-app-surface-alt hover:border-brand disabled:opacity-40 inline-flex items-center justify-center gap-1 text-[11px] font-medium cursor-pointer disabled:cursor-not-allowed"
              >
                <ClipboardPaste className="h-3 w-3 text-emerald-500" />
                <span>{isAr ? 'لصق' : 'Paste'}</span>
              </button>
            </div>
            <button
              type="button"
              data-testid="toggle-auto-schedule-menu"
              onClick={() => {
                const next = !autoSchedule;
                setAutoSchedule(next);
                if (next && scheduleDirty) {
                  recalculateSchedule();
                }
                showToast(
                  next
                    ? isAr
                      ? 'تم تفعيل الجدولة التلقائية'
                      : 'Auto-Schedule enabled'
                    : isAr
                      ? 'تم إيقاف الجدولة التلقائية (وضع الإدخال المجمّع)'
                      : 'Auto-Schedule paused (batch entry mode)',
                  'info',
                );
              }}
              className="w-full h-8 px-2 rounded-md hover:bg-app-surface-alt flex items-center justify-between text-start font-medium text-text-primary cursor-pointer"
            >
              <span>{t.ribbon.autoSchedule}</span>
              <span
                className={`h-4 w-4 rounded border inline-flex items-center justify-center ${
                  autoSchedule
                    ? 'border-brand bg-brand text-white'
                    : 'border-app-border-strong bg-app-surface'
                }`}
              >
                {autoSchedule && <Check className="h-3 w-3" />}
              </span>
            </button>
          </div>

          <div className="h-px bg-app-border my-1" />

          {/* Logic Mode */}
          {project && (
            <label className="block px-2 space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                {isAr ? 'منطق حساب التقدم (P6)' : 'Progress Logic Mode'}
              </span>
              <select
                value={project.scheduleLogicMode ?? 'retained_logic'}
                data-testid="logic-mode-select"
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
                className="w-full h-7 px-2 rounded-md border border-app-border bg-app-surface-alt text-[11px] font-semibold text-text-primary cursor-pointer"
              >
                <option value="retained_logic">{isAr ? 'المنطق المحتفظ به' : 'Retained Logic'}</option>
                <option value="progress_override">{isAr ? 'تجاوز التقدم' : 'Progress Override'}</option>
                <option value="actual_dates">{isAr ? 'التواريخ الفعلية' : 'Actual Dates'}</option>
              </select>
            </label>
          )}

          {/* Float Paths */}
          <div className="px-2 space-y-1 pt-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
              {isAr ? 'مسارات السماح المتعددة' : 'Multiple Float Paths'}
            </span>
            <div className="flex gap-1.5">
              <select
                data-testid="float-paths-select"
                value={floatPathsMode === 'off' ? 'off' : floatPathsMode === 'all' ? 'all' : String(floatPathsMode)}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === 'off') setFloatPathsMode('off');
                  else if (v === 'all') setFloatPathsMode('all');
                  else setFloatPathsMode(Number(v));
                }}
                className="flex-1 h-7 px-2 rounded-md border border-app-border bg-app-surface-alt text-[11px] font-semibold text-text-primary cursor-pointer"
              >
                <option value="off">{isAr ? 'إيقاف' : 'Off'}</option>
                <option value="all">{isAr ? 'كل المسارات (P1–P5)' : 'All Paths (P1–P5)'}</option>
                <option value="1">{isAr ? 'مسار 1 (الحرج)' : 'Path 1 (Critical)'}</option>
                <option value="2">{isAr ? 'مسار 2' : 'Path 2'}</option>
                <option value="3">{isAr ? 'مسار 3' : 'Path 3'}</option>
                <option value="4">{isAr ? 'مسار 4' : 'Path 4'}</option>
                <option value="5">{isAr ? 'مسار 5' : 'Path 5'}</option>
              </select>
              <select
                data-testid="float-path-basis-select"
                value={floatPathBasis}
                disabled={floatPathsMode === 'off'}
                onChange={(e) => setFloatPathBasis(e.target.value as FloatPathBasis)}
                className="w-14 h-7 px-1 rounded-md border border-app-border bg-app-surface-alt text-[11px] font-mono font-semibold text-text-primary cursor-pointer disabled:opacity-40"
              >
                <option value="total_float">TF</option>
                <option value="free_float">FF</option>
              </select>
            </div>
          </div>

          <div className="h-px bg-app-border my-1" />

          <button
            type="button"
            onClick={() => {
              setDcmaTab('health');
              setActiveView('dcma');
              closeMenus();
            }}
            className="w-full h-8 px-2 rounded-md hover:bg-app-surface-alt flex items-center justify-between text-start font-medium text-text-primary cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
              <span>{isAr ? 'صحة الجدول (P6 F9)' : 'Schedule Health (P6 F9)'}</span>
            </span>
            {healthIssueCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-400 text-[10px] font-mono font-bold">
                {healthIssueCount}
              </span>
            )}
          </button>
        </ToolbarMenu>

        {/* Compact Amber Schedule Health Indicator (single-truth P6 F9 count) */}
        {healthIssueCount > 0 && (
          <button
            type="button"
            data-testid="oos-badge-btn"
            onClick={() => {
              setDcmaTab('health');
              setActiveView('dcma');
            }}
            title={
              isAr
                ? `صحة الجدول (P6 F9) — ${healthIssueCount} مشكلة قابلة للإصلاح`
                : `Schedule Health (P6 F9) — ${healthIssueCount} actionable issue${healthIssueCount === 1 ? '' : 's'}`
            }
            className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-400 text-[10.5px] font-mono font-bold cursor-pointer hover:bg-amber-500/25 transition-colors whitespace-nowrap"
          >
            <AlertTriangle className="h-3 w-3" />
            <span>{isAr ? `مشاكل:${healthIssueCount}` : `Health:${healthIssueCount}`}</span>
          </button>
        )}

        {/* Primary Action: Print / PDF */}
        <button
          type="button"
          data-testid="open-print-btn"
          onClick={() => setPrintModalOpen(true)}
          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-brand/40 bg-brand-soft hover:bg-brand hover:text-white text-[11px] font-semibold text-brand cursor-pointer transition-colors whitespace-nowrap"
        >
          <Printer className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{isAr ? 'طباعة / PDF' : 'Print / PDF'}</span>
        </button>
      </div>
    </div>
  );
}
