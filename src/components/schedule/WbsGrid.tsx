import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Columns3,
  Copy,
  Diamond,
  FileSpreadsheet,
  Filter,
  GitFork,
  Hash,
  IndentDecrease,
  IndentIncrease,
  Layers,
  Link2,
  ListOrdered,
  Plus,
  Scissors,
  SquarePen,
  Tags,
  Trash2,
  Unlink2,
  Users,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { computeEvm } from '@/engine/evm';
import { exportExcelUint8Array } from '@/engine/exporters/excelExporter';
import { getDissolveSummary } from '@/engine/p6ContextOps';
import { downloadBinaryFile } from '@/utils/download';
import {
  buildColumnFormatContext,
  formatActivityCell,
  formatGroupCell,
  formatWbsCell,
  getColumnDef,
  getColumnMaxWidth,
  getVisibleColumns,
  resolveColumnAlign,
  resolveColumnHeaderLabel,
  resolveColumnWidth,
  type CellTone,
  type WbsColumnId,
} from '@/engine/columnDefs';
import {
  computeCollapsedGroupIdsForLevel,
  computeCollapsedWbsIdsForLevel,
  computeMaxHierarchyLevel,
  isDefaultWbsGrouping,
} from '@/engine/groupSortFilter';
import { getFloatPathColor } from '@/engine/multipleFloatPaths';
import { canMoveWbsNode } from '@/engine/wbsOrder';
import { getDictionary } from '@/i18n';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { HEADER_HEIGHT, ROW_HEIGHT, type ScheduleRow } from './scheduleRows';

interface WbsGridProps {
  rows: ScheduleRow[];
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  hoveredId: string | null;
  onHoverId: (id: string | null) => void;
  activityFloatPaths?: Record<string, number>;
}

const ACTIONS_COL_WIDTH = 88;
const LINE_NUM_COL_WIDTH = 36;

export function WbsGrid({
  rows,
  scrollRef,
  onScroll,
  hoveredId,
  onHoverId,
  activityFloatPaths,
}: WbsGridProps) {
  const {
    locale,
    selectedActivityId,
    selectedActivityIds,
    selectionAnchorId,
    selectedWbsId,
    clipboard,
    setSelectedActivityId,
    toggleSelectedActivityId,
    setSelectedActivityIds,
    setSelectedWbsId,
    setClipboard,
    setPasteModalTargetWbsId,
    setQuickAssignMode,
    setRenumberModalOpen,
    setFillDownModalOpen,
    setColumnChooserOpen,
    setGroupFilterModalOpen,
    showLineNumbers,
    toggleShowLineNumbers,
    tcpiBasis,
    setInspectorActivityId,
    columnConfig,
    resizeColumn,
    toggleGroupCollapse,
    groupBy,
    sortBy,
    filterConfig,
    collapsedGroupIds,
    setCollapsedGroupIds,
    timeDisplayMode,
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
    activitySteps,
    resources,
    assignments,
    exchangeRates,
    schedule,
    toggleWbsCollapse,
    setAllWbsCollapsed,
    addActivity,
    moveActivitiesToWbs,
    dissolveActivityById,
    linkSelectedActivities,
    getProjectBundle,
    updateActivity,
    updateWbsNode,
    deleteActivity,
    deleteWbsNode,
    indentWbsNode,
    outdentWbsNode,
    moveWbsNode,
  } = useProjectStore();
  const isAr = locale === 'ar';
  const t = getDictionary(locale);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    kind: 'activity' | 'wbs' | 'group';
    id: string;
    wbsId: string;
  } | null>(null);
  const [assignSubmenuOpen, setAssignSubmenuOpen] = useState(false);
  const [dissolveTargetId, setDissolveTargetId] = useState<string | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  const maxLevel = useMemo(
    () => computeMaxHierarchyLevel(groupBy, wbsNodes),
    [groupBy, wbsNodes],
  );

  // Measure actual rendered context menu dimensions so it flips upward cleanly near bottom edge
  useLayoutEffect(() => {
    if (!contextMenu || !contextMenuRef.current) return;
    const rect = contextMenuRef.current.getBoundingClientRect();
    let nextX = contextMenu.x;
    let nextY = contextMenu.y;
    const pad = 8;
    if (rect.right > window.innerWidth - pad) {
      nextX = Math.max(pad, window.innerWidth - rect.width - pad);
    }
    if (rect.bottom > window.innerHeight - pad) {
      nextY = Math.max(pad, contextMenu.y - rect.height);
      if (nextY + rect.height > window.innerHeight - pad) {
        nextY = Math.max(pad, window.innerHeight - rect.height - pad);
      }
    }
    if (nextX !== contextMenu.x || nextY !== contextMenu.y) {
      setContextMenu((prev) => (prev ? { ...prev, x: nextX, y: nextY } : null));
    }
  }, [contextMenu]);

  const handleCtxExpandAll = async () => {
    setContextMenu(null);
    if (isDefaultWbsGrouping(groupBy)) {
      await setAllWbsCollapsed(new Set());
    } else {
      setCollapsedGroupIds([]);
    }
  };

  const handleCtxCollapseToLevel = async (level: number) => {
    setContextMenu(null);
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
  };

  const handleCtxToggleBranch = async (kind: 'wbs' | 'group', id: string) => {
    setContextMenu(null);
    if (kind === 'group') {
      toggleGroupCollapse(id);
      return;
    }
    // Toggle target WBS and all descendant WBS branches cleanly
    const target = wbsNodes.find((w) => w.id === id);
    if (!target) return;
    const branchIds = new Set<string>([id]);
    const queue = [id];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const w of wbsNodes) {
        if (w.parentId === cur && !branchIds.has(w.id)) {
          branchIds.add(w.id);
          queue.push(w.id);
        }
      }
    }
    const nextCollapsed = new Set(wbsNodes.filter((w) => w.isCollapsed).map((w) => w.id));
    if (target.isCollapsed) {
      for (const bid of branchIds) nextCollapsed.delete(bid);
    } else {
      for (const bid of branchIds) nextCollapsed.add(bid);
    }
    await setAllWbsCollapsed(nextCollapsed);
  };

  useEffect(() => {
    if (!contextMenu) return;
    const onClose = () => {
      setContextMenu(null);
      setAssignSubmenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setAssignSubmenuOpen(false);
      }
    };
    window.addEventListener('click', onClose);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', onClose);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const visibleActivityIds = useMemo(
    () => rows.filter((r) => r.kind === 'activity').map((r) => r.id),
    [rows],
  );

  const selectedSet = useMemo(() => new Set(selectedActivityIds), [selectedActivityIds]);
  const cutSet = useMemo(
    () => new Set(clipboard?.mode === 'cut' ? clipboard.activityIds : []),
    [clipboard],
  );

  const handleActivityRowClick = (e: React.MouseEvent, actId: string) => {
    if (e.shiftKey && selectionAnchorId) {
      const a = visibleActivityIds.indexOf(selectionAnchorId);
      const b = visibleActivityIds.indexOf(actId);
      if (a >= 0 && b >= 0) {
        const [start, end] = a <= b ? [a, b] : [b, a];
        setSelectedActivityIds(visibleActivityIds.slice(start, end + 1), selectionAnchorId);
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      toggleSelectedActivityId(actId);
      return;
    }
    setSelectedActivityId(actId);
  };

  const openContextMenu = (
    e: React.MouseEvent,
    kind: 'activity' | 'wbs' | 'group',
    id: string,
    wbsId: string,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (kind === 'activity' && !selectedSet.has(id)) {
      setSelectedActivityId(id);
    } else if (kind === 'wbs') {
      setSelectedWbsId(id);
    }
    // Initial estimate; useLayoutEffect refines using exact rendered bounds (flipping upward near bottom)
    const menuW = 248;
    const estH = kind === 'activity' ? 480 : kind === 'wbs' ? 320 : 210;
    const x = Math.min(Math.max(8, e.clientX), Math.max(8, window.innerWidth - menuW - 8));
    const y =
      e.clientY + estH > window.innerHeight - 8
        ? Math.max(8, e.clientY - estH)
        : Math.max(8, e.clientY);
    setAssignSubmenuOpen(false);
    setContextMenu({ x, y, kind, id, wbsId });
  };

  const handlePasteIntoWbs = async (targetWbsId: string) => {
    setContextMenu(null);
    if (!clipboard || clipboard.activityIds.length === 0) return;
    if (clipboard.mode === 'cut') {
      const count = await moveActivitiesToWbs(clipboard.activityIds, targetWbsId);
      if (count > 0) {
        showToast(
          isAr ? `تم نقل ${count} نشاط بنجاح` : `Moved ${count} activity(s) to target WBS`,
          'success',
        );
      }
      setClipboard(null);
    } else {
      setPasteModalTargetWbsId(targetWbsId);
    }
  };

  const [editingCell, setEditingCell] = useState<{
    id: string;
    field: 'name' | 'duration' | 'percent' | 'priority';
  } | null>(null);
  const [draftValue, setDraftValue] = useState('');
  const committingEditRef = useRef(false);

  const visibleCols = useMemo(
    () => getVisibleColumns(columnConfig, activityCodeTypes),
    [columnConfig, activityCodeTypes],
  );

  const stepStatsByAct = useMemo(() => {
    const map = new Map<string, { total: number; done: number }>();
    for (const st of activitySteps) {
      const cur = map.get(st.activityId) ?? { total: 0, done: 0 };
      cur.total += 1;
      if (st.completed || st.percentComplete >= 100) cur.done += 1;
      map.set(st.activityId, cur);
    }
    return map;
  }, [activitySteps]);

  const totalWidth = useMemo(
    () =>
      visibleCols.reduce((sum, c) => {
        const def = getColumnDef(c.id, activityCodeTypes);
        return sum + (def ? resolveColumnWidth(c, def) : c.width);
      }, 0) +
      ACTIONS_COL_WIDTH +
      (showLineNumbers ? LINE_NUM_COL_WIDTH : 0),
    [visibleCols, showLineNumbers, activityCodeTypes],
  );

  const selectedIdsInDisplayOrder = useMemo(() => {
    const selSet = new Set(selectedActivityIds);
    return visibleActivityIds.filter((id) => selSet.has(id));
  }, [visibleActivityIds, selectedActivityIds]);

  const dissolveTargetAct = useMemo(
    () => (dissolveTargetId ? activities.find((a) => a.id === dissolveTargetId) ?? null : null),
    [activities, dissolveTargetId],
  );

  const dissolveInfo = useMemo(
    () => (dissolveTargetId ? getDissolveSummary(dependencies, dissolveTargetId) : null),
    [dependencies, dissolveTargetId],
  );

  const handleExportExcelQuick = () => {
    setContextMenu(null);
    const bundle = getProjectBundle();
    if (!bundle || !project || !schedule?.ok) return;
    const evm = computeEvm({
      project,
      calendars,
      activities,
      schedule,
      baselineActivities,
      tcpiBasis,
    });
    const bytes = exportExcelUint8Array(bundle, schedule, evm, locale);
    downloadBinaryFile(
      `${project.code}.xlsx`,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(isAr ? 'تم تصدير مصنف Excel (.xlsx)' : 'Exported Excel workbook (.xlsx)', 'success');
  };

  const fmtCtx = useMemo(
    () =>
      buildColumnFormatContext({
        locale,
        baseCurrency: project?.baseCurrency ?? 'USD',
        defaultCalendarId: project?.defaultCalendarId ?? calendars[0]?.id ?? '',
        dataDate: project?.dataDate,
        calendars,
        wbsNodes,
        activities,
        dependencies,
        baselineActivities,
        activeBaselineId: project?.activeBaselineId ?? null,
        scheduledActivities: schedule?.ok ? schedule.activities : {},
        resources,
        assignments,
        activitySteps,
        exchangeRates,
        codeValues: activityCodeValues,
        activityFloatPaths,
        timeDisplayMode,
      }),
    [
      locale,
      project?.baseCurrency,
      project?.defaultCalendarId,
      project?.dataDate,
      project?.activeBaselineId,
      calendars,
      wbsNodes,
      activities,
      dependencies,
      baselineActivities,
      resources,
      assignments,
      activitySteps,
      exchangeRates,
      activityCodeValues,
      schedule,
      activityFloatPaths,
      timeDisplayMode,
    ],
  );

  const startEdit = (
    id: string,
    field: 'name' | 'duration' | 'percent' | 'priority',
    initial: string,
  ) => {
    setEditingCell({ id, field });
    setDraftValue(initial);
  };

  const commitEdit = async (row: ScheduleRow) => {
    if (!editingCell || committingEditRef.current) return;
    committingEditRef.current = true;
    const { field } = editingCell;
    const raw = draftValue.trim();
    setEditingCell(null);

    try {
      if (row.kind === 'wbs' && field === 'name' && raw) {
        await updateWbsNode(row.id, isAr ? { nameAr: raw } : { name: raw });
        return;
      }

      if (row.kind === 'activity') {
        if (field === 'name' && raw) {
          await updateActivity(row.id, isAr ? { nameAr: raw } : { name: raw });
        } else if (field === 'duration') {
          if (raw === '') return;
          const parsed = Number(raw);
          if (Number.isFinite(parsed) && parsed >= 0) {
            const dur = Math.round(parsed);
            await updateActivity(row.id, {
              durationDays: dur,
              nodeType: dur === 0 ? 'milestone' : 'task',
            });
          }
        } else if (field === 'percent') {
          if (raw === '') return;
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) {
            await updateActivity(row.id, {
              physicalPercentComplete: Math.max(0, Math.min(100, Math.round(parsed))),
            });
          }
        } else if (field === 'priority') {
          if (raw === '') return;
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) {
            await updateActivity(row.id, { priority: Math.round(parsed) });
          }
        }
      }
    } finally {
      committingEditRef.current = false;
    }
  };

  const handleDeleteRow = async (row: ScheduleRow) => {
    if (row.kind === 'activity') {
      await deleteActivity(row.id);
      if (selectedActivityId === row.id) setSelectedActivityId(null);
      showToast(isAr ? 'تم حذف النشاط' : 'Activity deleted', 'info');
    } else {
      const res = await deleteWbsNode(row.id);
      if (!res.ok) {
        showToast(
          isAr ? 'احذف الأنشطة والمراحل الفرعية أولاً' : (res.reason ?? 'Cannot delete WBS'),
          'error',
        );
      } else {
        showToast(isAr ? 'تم حذف المرحلة' : 'WBS phase deleted', 'info');
      }
    }
  };

  const autoFitColumn = (colId: WbsColumnId) => {
    const def = getColumnDef(colId, activityCodeTypes);
    if (!def) return;
    const maxW = getColumnMaxWidth(colId);
    const headerLen = (isAr ? def.labelAr : def.labelEn).length;
    let bestPx = Math.max(def.defaultWidth, headerLen * 6.5 + 24);
    for (const row of rows) {
      if (row.kind === 'activity') {
        const cellText = formatActivityCell(colId, row.activity, schedule?.ok ? schedule.activities[row.activity.id] : undefined, fmtCtx).text;
        const extraPx = colId === 'name' ? 8 + row.depth * 14 + 54 : 24;
        bestPx = Math.max(bestPx, cellText.length * 6.8 + extraPx);
      } else if (row.kind === 'wbs' && colId === 'name') {
        const wbsText = isAr ? row.wbs.nameAr : row.wbs.name;
        bestPx = Math.max(bestPx, wbsText.length * 7.2 + 8 + row.depth * 14 + 44);
      }
    }
    resizeColumn(colId, Math.max(def.minWidth, Math.min(maxW, Math.round(bestPx))));
  };

  const startResizeColumn = (e: React.PointerEvent, colId: WbsColumnId, initialWidth: number) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const onMove = (ev: PointerEvent) => {
      const delta = isAr ? startX - ev.clientX : ev.clientX - startX;
      resizeColumn(colId, initialWidth + delta);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const CollapseChevron = isAr ? ChevronLeft : ChevronRight;

  const toneClass = (tone: CellTone, isVariance?: boolean): string => {
    if (tone === 'critical') return 'text-critical font-semibold';
    if (tone === 'negative')
      return isVariance
        ? 'text-critical bg-critical-soft/50 font-semibold'
        : 'text-critical font-semibold';
    if (tone === 'positive')
      return isVariance
        ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 font-semibold'
        : 'text-emerald-600 dark:text-emerald-400 font-semibold';
    if (tone === 'muted') return 'text-text-muted';
    return 'text-text-primary';
  };

  const alignClass = (align: 'left' | 'center' | 'right'): string => {
    if (align === 'center') return 'justify-center text-center';
    if (align === 'right') return 'justify-end text-end';
    return 'justify-start text-start';
  };

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      className="h-full overflow-auto bg-app-surface select-none"
      data-testid="wbs-grid"
    >
      <div style={{ width: totalWidth, minWidth: '100%' }}>
        {/* Sticky Header locked to HEADER_HEIGHT (56px) */}
        <div
          style={{ height: HEADER_HEIGHT }}
          className="sticky top-0 z-20 flex items-center border-b border-app-border-strong bg-app-surface-alt text-[11px] font-bold text-text-muted uppercase tracking-wide"
        >
          {showLineNumbers && (
            <div
              data-testid="col-header-line-num"
              style={{ width: LINE_NUM_COL_WIDTH }}
              title={isAr ? 'رقم السطر' : 'Line Number'}
              className="shrink-0 h-full flex items-center justify-center border-e border-app-border font-mono text-[10px] text-text-muted bg-app-surface-alt sticky start-0 z-30"
            >
              #
            </div>
          )}
          {visibleCols.map((col) => {
            const def = getColumnDef(col.id, activityCodeTypes);
            if (!def) return null;
            const colW = resolveColumnWidth(col, def);
            const colAlign = resolveColumnAlign(col, def);
            const headerLabel = resolveColumnHeaderLabel(col, def, locale);
            const colPad = col.id === 'activityCode' ? 'ps-2.5 pe-2' : 'px-1.5';
            return (
              <div
                key={col.id}
                data-testid={`col-header-${col.id}`}
                style={{ width: colW }}
                title={col.override?.customTitle || (isAr ? def.labelAr : def.labelEn)}
                className={`relative shrink-0 ${colPad} border-e border-app-border h-full flex items-center overflow-hidden ${alignClass(
                  colAlign,
                )}`}
              >
                <span className="line-clamp-2 leading-tight whitespace-normal break-words">{headerLabel}</span>
                {/* Resize Handle (drag to resize, double-click to auto-fit) */}
                <div
                  onPointerDown={(e) => startResizeColumn(e, col.id, colW)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    autoFitColumn(col.id);
                  }}
                  title={isAr ? 'اسحب لتغيير العرض أو انقر مرتين للاحتواء التلقائي' : 'Drag to resize · Double-click to auto-fit'}
                  className="absolute top-0 bottom-0 end-0 w-1.5 cursor-col-resize hover:bg-brand/60 transition-colors"
                />
              </div>
            );
          })}
          <div
            style={{ width: ACTIONS_COL_WIDTH }}
            className="shrink-0 px-1 h-full flex items-center justify-center"
          >
            {isAr ? 'أدوات' : 'Act'}
          </div>
        </div>

        {/* Rows strictly locked to ROW_HEIGHT (36px) */}
        <div>
          {rows.map((row, rowIndex) => {
            const isSelected = selectedActivityId === row.id;
            const isHovered = hoveredId === row.id;
            const indentPx = row.depth * 14;

            if (row.kind === 'group') {
              const r = row.rollup;
              return (
                <div
                  key={row.id}
                  data-testid={`group-row-${row.id}`}
                  style={{ height: ROW_HEIGHT }}
                  onContextMenu={(e) => openContextMenu(e, 'group', row.id, '')}
                  onMouseEnter={() => onHoverId(row.id)}
                  onMouseLeave={() => onHoverId(null)}
                  className={`flex items-center border-b border-app-border text-xs font-bold transition-colors ${
                    isHovered ? 'bg-brand-soft/90' : 'bg-app-surface-alt'
                  } text-text-primary`}
                >
                  {showLineNumbers && (
                    <div
                      style={{ width: LINE_NUM_COL_WIDTH }}
                      className="shrink-0 h-full flex items-center justify-center border-e border-app-border/60 font-mono text-[10px] text-text-muted bg-app-surface-alt sticky start-0 z-10 tabular-nums"
                    >
                      {rowIndex + 1}
                    </div>
                  )}
                  {visibleCols.map((col) => {
                    const def = getColumnDef(col.id, activityCodeTypes);
                    if (!def) return null;

                    if (col.id === 'name') {
                      return (
                        <div
                          key={col.id}
                          style={{ width: resolveColumnWidth(col, def), paddingInlineStart: `${8 + indentPx}px` }}
                          className="shrink-0 px-2 border-e border-app-border/60 h-full flex items-center gap-1.5 overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() => toggleGroupCollapse(row.id)}
                            className="h-5 w-5 shrink-0 inline-flex items-center justify-center rounded hover:bg-brand/15 cursor-pointer"
                          >
                            {row.isCollapsed ? (
                              <CollapseChevron className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {row.color && (
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: row.color }}
                            />
                          )}
                          <span className="truncate" title={isAr ? row.labelAr : row.label}>{isAr ? row.labelAr : row.label}</span>
                          <span className="text-[10px] font-mono text-text-muted shrink-0">
                            ({row.activityCount})
                          </span>
                        </div>
                      );
                    }

                    const cell = formatGroupCell(
                      col.id,
                      isAr ? row.labelAr : row.label,
                      r,
                      fmtCtx,
                    );

                    return (
                      <div
                        key={col.id}
                        style={{ width: resolveColumnWidth(col, def) }}
                        title={cell.text || undefined}
                        className={`shrink-0 px-1.5 border-e border-app-border/60 h-full flex items-center overflow-hidden ${alignClass(
                          resolveColumnAlign(col, def),
                        )} ${def.mono ? 'font-mono text-[10.5px] tabular-nums' : 'text-[11px]'} ${toneClass(
                          cell.tone,
                          def.isVariance,
                        )}`}
                      >
                        <span className="truncate">{cell.text}</span>
                      </div>
                    );
                  })}
                  <div style={{ width: ACTIONS_COL_WIDTH }} className="shrink-0 h-full" />
                </div>
              );
            }

            if (row.kind === 'wbs') {
              return (
                <div
                  key={row.id}
                  data-testid={`wbs-row-${row.wbs.code}`}
                  style={{ height: ROW_HEIGHT }}
                  onClick={() => setSelectedWbsId(row.id)}
                  onContextMenu={(e) => openContextMenu(e, 'wbs', row.id, row.id)}
                  onMouseEnter={() => onHoverId(row.id)}
                  onMouseLeave={() => onHoverId(null)}
                  className={`flex items-center border-b border-app-border text-xs font-bold transition-colors cursor-pointer ${
                    selectedWbsId === row.id
                      ? 'bg-brand-soft ring-1 ring-inset ring-brand/40'
                      : isHovered
                        ? 'bg-brand-soft/90'
                        : 'bg-brand-soft/55'
                  } text-text-primary`}
                >
                  {showLineNumbers && (
                    <div
                      style={{ width: LINE_NUM_COL_WIDTH }}
                      className="shrink-0 h-full flex items-center justify-center border-e border-app-border/60 font-mono text-[10px] text-text-muted bg-app-surface sticky start-0 z-10 tabular-nums"
                    >
                      {rowIndex + 1}
                    </div>
                  )}
                  {visibleCols.map((col) => {
                    const def = getColumnDef(col.id, activityCodeTypes);
                    if (!def) return null;
                    const cell = formatWbsCell(col.id, row.wbs, row.rollup, fmtCtx);

                    if (col.id === 'name') {
                      return (
                        <div
                          key={col.id}
                          style={{ width: resolveColumnWidth(col, def), paddingInlineStart: `${8 + indentPx}px` }}
                          className="shrink-0 px-2 border-e border-app-border/60 h-full flex items-center gap-1 overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() => void toggleWbsCollapse(row.id)}
                            className="h-5 w-5 shrink-0 inline-flex items-center justify-center rounded hover:bg-brand/15 cursor-pointer"
                          >
                            {row.wbs.isCollapsed ? (
                              <CollapseChevron className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {editingCell?.id === row.id && editingCell.field === 'name' ? (
                            <input
                              autoFocus
                              value={draftValue}
                              onChange={(e) => setDraftValue(e.target.value)}
                              onBlur={() => void commitEdit(row)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void commitEdit(row);
                                if (e.key === 'Escape') setEditingCell(null);
                              }}
                              className="w-full h-6 px-1.5 rounded border border-brand bg-app-surface text-xs font-semibold focus:outline-none"
                            />
                          ) : (
                            <span
                              onDoubleClick={() =>
                                startEdit(row.id, 'name', isAr ? row.wbs.nameAr : row.wbs.name)
                              }
                              className="truncate cursor-text"
                              title={cell.text}
                            >
                              {cell.text}
                            </span>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div
                        key={col.id}
                        style={{ width: resolveColumnWidth(col, def) }}
                        title={cell.text}
                        className={`shrink-0 ${
                          col.id === 'activityCode' ? 'ps-2.5 pe-2' : 'px-1.5'
                        } border-e border-app-border/60 h-full flex items-center overflow-hidden ${alignClass(
                          resolveColumnAlign(col, def),
                        )} ${def.mono ? 'font-mono text-[10.5px] tabular-nums' : 'text-[11px]'} ${toneClass(
                          cell.tone,
                          def.isVariance,
                        )}`}
                      >
                        <span className="truncate">{cell.text}</span>
                      </div>
                    );
                  })}

                  <div
                    style={{ width: ACTIONS_COL_WIDTH }}
                    className="shrink-0 px-1 flex items-center justify-center gap-0.5 h-full"
                  >
                    <button
                      type="button"
                      data-testid={`wbs-move-up-${row.wbs.code}`}
                      disabled={!canMoveWbsNode(wbsNodes, row.id, 'up')}
                      onClick={() => void moveWbsNode(row.id, 'up')}
                      title={isAr ? 'تحريك WBS للأعلى' : 'Move WBS Up'}
                      className="p-0.5 text-text-muted hover:text-brand cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:text-text-muted"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      data-testid={`wbs-move-down-${row.wbs.code}`}
                      disabled={!canMoveWbsNode(wbsNodes, row.id, 'down')}
                      onClick={() => void moveWbsNode(row.id, 'down')}
                      title={isAr ? 'تحريك WBS للأسفل' : 'Move WBS Down'}
                      className="p-0.5 text-text-muted hover:text-brand cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:text-text-muted"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void outdentWbsNode(row.id)}
                      title={isAr ? 'إلغاء الإزاحة' : 'Outdent WBS'}
                      className="p-0.5 text-text-muted hover:text-brand cursor-pointer"
                    >
                      <IndentDecrease className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void indentWbsNode(row.id)}
                      title={isAr ? 'إزاحة للداخل' : 'Indent WBS'}
                      className="p-0.5 text-text-muted hover:text-brand cursor-pointer"
                    >
                      <IndentIncrease className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteRow(row)}
                      title={isAr ? 'حذف المرحلة' : 'Delete WBS'}
                      className="p-0.5 text-text-muted hover:text-critical cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            }

            // Activity / Milestone Row
            const act = row.activity;
            const s = row.scheduled;
            const isCrit = s?.isCritical ?? false;
            const isMultiSelected = selectedSet.has(act.id) || isSelected;
            const isCutPending = cutSet.has(act.id);

            return (
              <div
                key={row.id}
                data-testid={`row-${act.activityCode}`}
                style={{ height: ROW_HEIGHT }}
                onClick={(e) => handleActivityRowClick(e, act.id)}
                onContextMenu={(e) => openContextMenu(e, 'activity', act.id, act.wbsId)}
                onDoubleClick={() => setInspectorActivityId(act.id, 'details')}
                onMouseEnter={() => onHoverId(row.id)}
                onMouseLeave={() => onHoverId(null)}
                className={`group flex items-center border-b text-xs transition-colors cursor-pointer ${
                  isCutPending
                    ? 'border-dashed border-amber-500/70 bg-amber-500/10 opacity-65'
                    : isMultiSelected
                      ? 'border-app-border bg-brand/12'
                      : isHovered
                        ? 'border-app-border bg-app-surface-alt'
                        : 'border-app-border bg-app-surface'
                }`}
              >
                {showLineNumbers && (
                  <div
                    data-testid={`line-num-${act.activityCode}`}
                    style={{ width: LINE_NUM_COL_WIDTH }}
                    className="shrink-0 h-full flex items-center justify-center border-e border-app-border font-mono text-[10px] text-text-muted bg-app-surface-alt sticky start-0 z-10 tabular-nums"
                  >
                    {rowIndex + 1}
                  </div>
                )}
                {visibleCols.map((col) => {
                  const def = getColumnDef(col.id, activityCodeTypes);
                  if (!def) return null;
                  const cell = formatActivityCell(col.id, act, s, fmtCtx);

                  // Inline-editable Name with inline quick Status/Details & Relationships icons
                  if (col.id === 'name') {
                    const isEditingName = editingCell?.id === act.id && editingCell.field === 'name';
                    return (
                      <div
                        key={col.id}
                        style={{ width: resolveColumnWidth(col, def), paddingInlineStart: `${8 + indentPx}px` }}
                        className="shrink-0 px-2 border-e border-app-border h-full flex items-center justify-between gap-1.5 min-w-0 overflow-hidden"
                      >
                        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                          {act.nodeType === 'milestone' && (
                            <span
                              className={`inline-block text-[10px] shrink-0 ${
                                isCrit ? 'text-critical' : 'text-amber-500'
                              }`}
                            >
                              ◆
                            </span>
                          )}
                          {act.nodeType === 'loe' && (
                            <span
                              data-testid={`loe-badge-${act.activityCode}`}
                              title={isAr ? 'نشاط جهدي (Level of Effort)' : 'Level of Effort (LOE)'}
                              className="shrink-0 px-1 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-[9px] font-mono font-bold"
                            >
                              LOE
                            </span>
                          )}
                          {isEditingName ? (
                            <input
                              autoFocus
                              value={draftValue}
                              onClick={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => e.stopPropagation()}
                              onChange={(e) => setDraftValue(e.target.value)}
                              onBlur={() => void commitEdit(row)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void commitEdit(row);
                                if (e.key === 'Escape') setEditingCell(null);
                              }}
                              className="w-full h-6 px-1.5 rounded border border-brand bg-app-surface text-xs focus:outline-none"
                            />
                          ) : (
                            <span
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                startEdit(act.id, 'name', isAr ? act.nameAr : act.name);
                              }}
                              className="min-w-0 truncate text-text-secondary"
                              title={cell.text}
                            >
                              {cell.text}
                            </span>
                          )}
                          {!isEditingName && (() => {
                            const fp = activityFloatPaths?.[act.id];
                            if (!fp) return null;
                            const color = getFloatPathColor(fp);
                            return (
                              <span
                                data-testid={`fp-badge-${act.activityCode}`}
                                style={{ backgroundColor: `${color}22`, color, borderColor: `${color}55` }}
                                className="shrink-0 px-1 py-0.5 rounded border text-[9px] font-mono font-bold"
                                title={isAr ? `مسار السماح ${fp}` : `Float Path ${fp}`}
                              >
                                P{fp}
                              </span>
                            );
                          })()}
                          {!isEditingName && s?.waitingOnPred && (
                            <span
                              title={
                                isAr
                                  ? 'تعارض تسلسل (OOS): ينتظر اكتمال النشاط السابق (Retained Logic)'
                                  : 'Out-of-Sequence: Waiting on unfinished predecessor (Retained Logic)'
                              }
                              className="shrink-0 px-1 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-400 text-[9px] font-mono font-bold"
                            >
                              OOS
                            </span>
                          )}
                          {!isEditingName && (() => {
                            const st = stepStatsByAct.get(act.id);
                            if (!st || st.total === 0) return null;
                            return (
                              <span
                                data-testid={`steps-badge-${act.activityCode}`}
                                title={
                                  isAr
                                    ? `خطوات النشاط: ${st.done} / ${st.total}`
                                    : `Activity Steps: ${st.done} / ${st.total}`
                                }
                                className="shrink-0 px-1 py-0.5 rounded bg-brand/10 text-brand text-[9px] font-mono font-semibold"
                              >
                                {st.done}/{st.total}
                              </span>
                            );
                          })()}
                        </div>

                        {!isEditingName && (
                          <button
                            type="button"
                            data-testid={`quick-details-${act.activityCode}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setInspectorActivityId(act.id, 'details');
                            }}
                            onDoubleClick={(e) => e.stopPropagation()}
                            title={isAr ? 'عرض وتعديل النشاط' : 'Edit / Inspect Activity'}
                            className={`shrink-0 h-6 w-6 inline-flex items-center justify-center rounded text-text-muted hover:text-brand hover:bg-brand-soft transition-opacity cursor-pointer focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand ${
                              isSelected || isHovered ? 'opacity-100' : 'opacity-40 group-hover:opacity-100'
                            }`}
                          >
                            <SquarePen className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  }

                  // Inline-editable numeric fields
                  const editableField = def.editable;
                  const canInlineEdit =
                    editableField &&
                    editableField !== 'name' &&
                    !(editableField === 'duration' && act.nodeType === 'loe') &&
                    !(editableField === 'percent' && act.drivePhysicalFromSteps);
                  if (canInlineEdit && editableField) {
                    const initialVal =
                      editableField === 'duration'
                        ? String(act.durationDays)
                        : editableField === 'percent'
                          ? String(act.physicalPercentComplete)
                          : String(act.priority ?? 0);
                    const isEditing =
                      editingCell?.id === act.id && editingCell.field === editableField;

                    return (
                      <div
                        key={col.id}
                        style={{ width: resolveColumnWidth(col, def) }}
                        title={cell.text}
                        data-testid={
                          editableField === 'duration' ? `dur-${act.activityCode}` : undefined
                        }
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          startEdit(act.id, editableField, initialVal);
                        }}
                        className={`shrink-0 px-1 border-e border-app-border h-full flex items-center overflow-hidden ${alignClass(
                          resolveColumnAlign(col, def),
                        )} font-mono text-[11px] tabular-nums`}
                      >
                        {isEditing ? (
                          <input
                            autoFocus
                            type="number"
                            min={editableField === 'priority' ? undefined : 0}
                            max={editableField === 'percent' ? 100 : undefined}
                            data-testid={
                              editableField === 'duration'
                                ? `dur-input-${act.activityCode}`
                                : undefined
                            }
                            value={draftValue}
                            onChange={(e) => setDraftValue(e.target.value)}
                            onBlur={() => void commitEdit(row)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitEdit(row);
                              if (e.key === 'Escape') setEditingCell(null);
                            }}
                            className="w-full h-6 px-1 text-center rounded border border-brand bg-app-surface text-[11px] font-mono focus:outline-none"
                          />
                        ) : (
                          <span className="truncate hover:text-brand underline decoration-dotted decoration-app-border-strong underline-offset-2">
                            {cell.text}
                          </span>
                        )}
                      </div>
                    );
                  }

                  // Clickable Activity Code (ID) opens Task Inspector directly on Details
                  if (col.id === 'activityCode') {
                    return (
                      <div
                        key={col.id}
                        style={{ width: resolveColumnWidth(col, def) }}
                        title={isAr ? `فتح تفاصيل ${cell.text}` : `Open details for ${cell.text}`}
                        className={`shrink-0 ps-2.5 pe-2 border-e border-app-border h-full flex items-center overflow-hidden ${alignClass(
                          resolveColumnAlign(col, def),
                        )} font-mono text-[10.5px] tabular-nums font-semibold`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedActivityId(act.id);
                            setInspectorActivityId(act.id, 'details');
                          }}
                          className="min-w-0 truncate text-text-primary hover:text-brand hover:underline cursor-pointer text-start"
                        >
                          {cell.text}
                        </button>
                      </div>
                    );
                  }

                  // Read-only formatted cell
                  const testId =
                    col.id === 'start'
                      ? `start-${act.activityCode}`
                      : col.id === 'finish'
                        ? `finish-${act.activityCode}`
                        : col.id === 'totalFloat'
                          ? `tf-${act.activityCode}`
                          : col.id === 'finishVariance'
                            ? `fvar-${act.activityCode}`
                            : col.id === 'baselineStart'
                              ? `bls-${act.activityCode}`
                              : col.id === 'baselineFinish'
                                ? `blf-${act.activityCode}`
                                : undefined;

                  return (
                    <div
                      key={col.id}
                      style={{ width: resolveColumnWidth(col, def) }}
                      data-testid={testId}
                      title={cell.text}
                      onDoubleClick={
                        col.id === 'actualStart' || col.id === 'actualFinish' || col.id === 'status'
                          ? (e) => {
                              e.stopPropagation();
                              setInspectorActivityId(act.id, 'details');
                            }
                          : undefined
                      }
                      className={`shrink-0 px-1.5 border-e border-app-border h-full flex items-center overflow-hidden ${alignClass(
                        resolveColumnAlign(col, def),
                      )} ${def.mono ? 'font-mono text-[10.5px] tabular-nums' : 'text-[11px]'} ${
                        col.id === 'totalFloat' && isCrit
                          ? 'text-critical bg-critical-soft/60 font-semibold'
                          : toneClass(cell.tone, def.isVariance)
                      }`}
                    >
                      <span className="truncate">{cell.text}</span>
                    </div>
                  );
                })}

                <div
                  style={{ width: ACTIONS_COL_WIDTH }}
                  className="shrink-0 px-1 flex items-center justify-center gap-1 h-full"
                >
                  <button
                    type="button"
                    data-testid={`inspect-${act.activityCode}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setInspectorActivityId(act.id, 'relationships');
                    }}
                    title={isAr ? 'عرض وتعديل العلاقات (Predecessors / Successors)' : 'View & edit Relationships (Predecessors / Successors)'}
                    className="p-1 rounded text-text-muted hover:text-brand hover:bg-brand-soft cursor-pointer"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteRow(row);
                    }}
                    title={isAr ? 'حذف النشاط' : 'Delete Activity'}
                    className="p-1 rounded text-text-muted hover:text-critical hover:bg-critical-soft cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Viewport-edge-safe, RTL-safe Right-Click Context Menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          role="menu"
          data-testid="wbs-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-64 max-h-[85vh] overflow-y-auto rounded-xl border border-app-border-strong bg-app-surface shadow-2xl p-1.5 text-xs space-y-0.5"
        >
          {contextMenu.kind === 'activity' && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setInspectorActivityId(contextMenu.id, 'details');
                  setContextMenu(null);
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
              >
                <SquarePen className="h-3.5 w-3.5 text-brand" />
                <span>{isAr ? 'فتح التفاصيل' : 'Open Details'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setInspectorActivityId(contextMenu.id, 'relationships');
                  setContextMenu(null);
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5 text-brand" />
                <span>{isAr ? 'فتح العلاقات' : 'Open Relationships'}</span>
              </button>
              <div className="my-1 border-t border-app-border" />
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-cut-btn"
                onClick={() => {
                  const ids = selectedActivityIds.length > 0 ? selectedActivityIds : [contextMenu.id];
                  setClipboard({ mode: 'cut', activityIds: [...ids] });
                  setContextMenu(null);
                  showToast(
                    isAr ? `تم قص ${ids.length} نشاط للنقل` : `Cut ${ids.length} activity(s) ready to move`,
                    'info',
                  );
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center justify-between text-start text-text-primary cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Scissors className="h-3.5 w-3.5 text-amber-500" />
                  <span>{isAr ? 'قص' : 'Cut'}</span>
                </span>
                <kbd dir="ltr" className="text-[10px] font-mono text-text-muted">Ctrl+X</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-copy-btn"
                onClick={() => {
                  const ids = selectedActivityIds.length > 0 ? selectedActivityIds : [contextMenu.id];
                  setClipboard({ mode: 'copy', activityIds: [...ids] });
                  setContextMenu(null);
                  showToast(
                    isAr ? `تم نسخ ${ids.length} نشاط إلى الحافظة` : `Copied ${ids.length} activity(s) to clipboard`,
                    'info',
                  );
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center justify-between text-start text-text-primary cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Copy className="h-3.5 w-3.5 text-brand" />
                  <span>{isAr ? 'نسخ' : 'Copy'}</span>
                </span>
                <kbd dir="ltr" className="text-[10px] font-mono text-text-muted">Ctrl+C</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-paste-btn"
                disabled={!clipboard || clipboard.activityIds.length === 0}
                onClick={() => void handlePasteIntoWbs(contextMenu.wbsId)}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt disabled:opacity-40 flex items-center justify-between text-start text-text-primary cursor-pointer disabled:cursor-not-allowed"
              >
                <span className="inline-flex items-center gap-2">
                  <ClipboardPaste className="h-3.5 w-3.5 text-emerald-500" />
                  <span>
                    {isAr ? 'لصق في WBS' : 'Paste into WBS'}
                    {clipboard && clipboard.activityIds.length > 0 ? ` (${clipboard.activityIds.length})` : ''}
                  </span>
                </span>
                <kbd dir="ltr" className="text-[10px] font-mono text-text-muted">Ctrl+V</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-fill-down-btn"
                disabled={selectedActivityIds.length < 2}
                onClick={() => {
                  setContextMenu(null);
                  setFillDownModalOpen(true);
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt disabled:opacity-40 flex items-center justify-between text-start text-text-primary cursor-pointer disabled:cursor-not-allowed"
              >
                <span className="inline-flex items-center gap-2">
                  <ArrowDownToLine className="h-3.5 w-3.5 text-brand" />
                  <span>{isAr ? 'تعبئة للأسفل' : 'Fill Down'}</span>
                </span>
                <kbd dir="ltr" className="text-[10px] font-mono text-text-muted">Ctrl+E</kbd>
              </button>

              <div className="my-1 border-t border-app-border" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const wId = contextMenu.wbsId;
                  setContextMenu(null);
                  void addActivity(wId, 'task');
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-brand" />
                <span>{isAr ? 'إضافة نشاط' : 'Add Activity'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-dissolve-btn"
                onClick={() => {
                  const targetId = contextMenu.id;
                  setContextMenu(null);
                  setDissolveTargetId(targetId);
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-amber-500/10 flex items-center gap-2 text-start text-amber-700 dark:text-amber-300 cursor-pointer"
              >
                <Unlink2 className="h-3.5 w-3.5" />
                <span>{isAr ? 'إذابة النشاط (Dissolve)' : 'Dissolve'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targetRow = rows.find((r) => r.id === contextMenu.id);
                  setContextMenu(null);
                  if (targetRow) void handleDeleteRow(targetRow);
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-critical-soft flex items-center gap-2 text-start text-critical cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{isAr ? 'حذف النشاط' : 'Delete Activity'}</span>
              </button>

              <div className="my-1 border-t border-app-border" />
              {/* Assign ▸ Inline Expandable Submenu (never clips outside viewport) */}
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-assign-toggle"
                onClick={() => setAssignSubmenuOpen((v) => !v)}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center justify-between text-start font-semibold text-text-primary cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Users className="h-3.5 w-3.5 text-brand" />
                  <span>{isAr ? 'تعيين (Assign)' : 'Assign'}</span>
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-text-muted transition-transform ${
                    assignSubmenuOpen ? 'rotate-180' : isAr ? 'rotate-90' : '-rotate-90'
                  }`}
                />
              </button>
              {assignSubmenuOpen && (
                <div className="ms-3 ps-2 border-s border-app-border space-y-0.5 py-0.5">
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="ctx-assign-resources"
                    onClick={() => {
                      setContextMenu(null);
                      setAssignSubmenuOpen(false);
                      setQuickAssignMode('resources');
                    }}
                    className="w-full h-7 px-2 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
                  >
                    <Users className="h-3 w-3 text-brand" />
                    <span>{isAr ? 'الموارد...' : 'Resources...'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="ctx-assign-preds"
                    onClick={() => {
                      const singleId = selectedActivityIds.length <= 1 ? contextMenu.id : null;
                      setContextMenu(null);
                      setAssignSubmenuOpen(false);
                      if (singleId) setInspectorActivityId(singleId, 'relationships');
                      else setQuickAssignMode('predecessors');
                    }}
                    className="w-full h-7 px-2 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
                  >
                    <Link2 className="h-3 w-3 text-brand" />
                    <span>{isAr ? 'السابق...' : 'Predecessors...'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="ctx-assign-succs"
                    onClick={() => {
                      const singleId = selectedActivityIds.length <= 1 ? contextMenu.id : null;
                      setContextMenu(null);
                      setAssignSubmenuOpen(false);
                      if (singleId) setInspectorActivityId(singleId, 'relationships');
                      else setQuickAssignMode('successors');
                    }}
                    className="w-full h-7 px-2 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
                  >
                    <GitFork className="h-3 w-3 text-brand" />
                    <span>{isAr ? 'اللاحق...' : 'Successors...'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="ctx-assign-codes"
                    onClick={() => {
                      setContextMenu(null);
                      setAssignSubmenuOpen(false);
                      setQuickAssignMode('codes');
                    }}
                    className="w-full h-7 px-2 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
                  >
                    <Tags className="h-3 w-3 text-brand" />
                    <span>{isAr ? 'أكواد الأنشطة...' : 'Activity Codes...'}</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                role="menuitem"
                data-testid="ctx-link-activities-btn"
                disabled={selectedIdsInDisplayOrder.length < 2}
                onClick={() => {
                  const ids = [...selectedIdsInDisplayOrder];
                  setContextMenu(null);
                  void linkSelectedActivities(ids).then((res) => {
                    showToast(
                      isAr
                        ? `تم ربط ${res.addedCount} علاقة متسلسلة (FS 0)${res.cycleSkipped > 0 ? ` — تم تخطي ${res.cycleSkipped} بسبب دورة` : ''}`
                        : `Linked ${res.addedCount} sequential FS(0) edge(s)${res.cycleSkipped > 0 ? ` (${res.cycleSkipped} cycle skipped)` : ''}`,
                      res.addedCount > 0 ? 'success' : 'info',
                    );
                  });
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt disabled:opacity-40 flex items-center gap-2 text-start text-text-primary cursor-pointer disabled:cursor-not-allowed"
              >
                <GitFork className="h-3.5 w-3.5 text-emerald-500" />
                <span>
                  {isAr ? 'ربط الأنشطة بالتسلسل' : 'Link Activities'}
                  {selectedIdsInDisplayOrder.length >= 2 ? ` (${selectedIdsInDisplayOrder.length})` : ''}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-renumber-btn"
                onClick={() => {
                  setContextMenu(null);
                  setRenumberModalOpen(true);
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
              >
                <Hash className="h-3.5 w-3.5 text-brand" />
                <span>{isAr ? 'إعادة ترقيم الرموز...' : 'Renumber Activity IDs...'}</span>
              </button>
            </>
          )}

          {contextMenu.kind === 'wbs' && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const wId = contextMenu.id;
                  setContextMenu(null);
                  void addActivity(wId, 'task');
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-brand" />
                <span>{isAr ? 'إضافة نشاط' : 'Add Activity'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const wId = contextMenu.id;
                  setContextMenu(null);
                  void addActivity(wId, 'milestone');
                }}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
              >
                <Diamond className="h-3.5 w-3.5 text-amber-500" />
                <span>{isAr ? 'إضافة معلم رئيسي' : 'Add Milestone'}</span>
              </button>
              <div className="my-1 border-t border-app-border" />
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-paste-wbs-btn"
                disabled={!clipboard || clipboard.activityIds.length === 0}
                onClick={() => void handlePasteIntoWbs(contextMenu.id)}
                className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt disabled:opacity-40 flex items-center justify-between text-start text-text-primary cursor-pointer disabled:cursor-not-allowed"
              >
                <span className="inline-flex items-center gap-2">
                  <ClipboardPaste className="h-3.5 w-3.5 text-emerald-500" />
                  <span>
                    {isAr ? 'لصق الأنشطة هنا' : 'Paste Activities Here'}
                    {clipboard && clipboard.activityIds.length > 0 ? ` (${clipboard.activityIds.length})` : ''}
                  </span>
                </span>
                <kbd dir="ltr" className="text-[10px] font-mono text-text-muted">Ctrl+V</kbd>
              </button>
            </>
          )}

          {/* Quick View / Columns / Filters / Export / Line Numbers Section */}
          <div className="mt-1 pt-1 border-t border-app-border space-y-0.5">
            <button
              type="button"
              role="menuitem"
              data-testid="ctx-export-excel-btn"
              onClick={handleExportExcelQuick}
              className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center gap-2 text-start text-text-primary cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>{isAr ? 'تصدير إلى Excel (.xlsx)' : 'Export to Excel'}</span>
            </button>
            <div className="grid grid-cols-3 gap-1 px-1 py-0.5">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setContextMenu(null);
                  setColumnChooserOpen(true);
                }}
                className="h-6 px-1 rounded border border-app-border bg-app-surface-alt hover:border-brand inline-flex items-center justify-center gap-1 text-[10px] font-medium cursor-pointer"
              >
                <Columns3 className="h-3 w-3 text-brand" />
                <span>{isAr ? 'الأعمدة' : 'Cols'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setContextMenu(null);
                  setGroupFilterModalOpen(true);
                }}
                className="h-6 px-1 rounded border border-app-border bg-app-surface-alt hover:border-brand inline-flex items-center justify-center gap-1 text-[10px] font-medium cursor-pointer"
              >
                <Filter className="h-3 w-3 text-brand" />
                <span>{isAr ? 'تصفية' : 'Filters'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setContextMenu(null);
                  setGroupFilterModalOpen(true);
                }}
                className="h-6 px-1 rounded border border-app-border bg-app-surface-alt hover:border-brand inline-flex items-center justify-center gap-1 text-[10px] font-medium cursor-pointer"
              >
                <Layers className="h-3 w-3 text-brand" />
                <span>{isAr ? 'تجميع' : 'Group'}</span>
              </button>
            </div>
            <button
              type="button"
              role="menuitem"
              data-testid="ctx-toggle-line-numbers"
              onClick={() => {
                toggleShowLineNumbers();
                setContextMenu(null);
              }}
              className="w-full h-7 px-2.5 rounded-md hover:bg-app-surface-alt flex items-center justify-between text-start text-text-primary cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <ListOrdered className="h-3.5 w-3.5 text-brand" />
                <span>{isAr ? 'أرقام الأسطر (#)' : 'Line Numbers (#)'}</span>
              </span>
              <span
                className={`h-4 w-4 rounded border inline-flex items-center justify-center ${
                  showLineNumbers
                    ? 'border-brand bg-brand text-white'
                    : 'border-app-border-strong bg-app-surface'
                }`}
              >
                {showLineNumbers && <Check className="h-3 w-3" />}
              </span>
            </button>
          </div>

          {/* Hierarchy Section (Expand All / Collapse All / Level 1..N + Branch Toggle) */}
          <div className="mt-1 pt-1.5 border-t border-app-border space-y-1.5 px-1 pb-0.5">
            <div className="px-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-text-muted">
              <Layers className="h-3 w-3" />
              <span>{isAr ? 'التسلسل الهرمي' : 'Hierarchy'}</span>
            </div>

            {(contextMenu.kind === 'wbs' || contextMenu.kind === 'group') && (() => {
              const isCollapsed =
                contextMenu.kind === 'wbs'
                  ? Boolean(wbsNodes.find((w) => w.id === contextMenu.id)?.isCollapsed)
                  : collapsedGroupIds.includes(contextMenu.id);
              return (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="ctx-toggle-branch-btn"
                  onClick={() => void handleCtxToggleBranch(contextMenu.kind as 'wbs' | 'group', contextMenu.id)}
                  className="w-full h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand flex items-center gap-1.5 text-[11px] font-medium text-text-primary cursor-pointer"
                >
                  {isCollapsed ? (
                    <ChevronsUpDown className="h-3 w-3 text-brand shrink-0" />
                  ) : (
                    <ChevronsDownUp className="h-3 w-3 text-brand shrink-0" />
                  )}
                  <span>
                    {isCollapsed
                      ? isAr
                        ? 'توسيع هذا الفرع'
                        : 'Expand This Branch'
                      : isAr
                        ? 'طي هذا الفرع'
                        : 'Collapse This Branch'}
                  </span>
                </button>
              );
            })()}

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-expand-all-btn"
                onClick={() => void handleCtxExpandAll()}
                className="h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand inline-flex items-center justify-center gap-1 text-[11px] font-medium text-text-primary cursor-pointer whitespace-nowrap"
              >
                <ChevronsUpDown className="h-3 w-3 text-brand shrink-0" />
                <span>{t.toolbar.expandAll}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-collapse-all-btn"
                onClick={() => void handleCtxCollapseToLevel(1)}
                className="h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand inline-flex items-center justify-center gap-1 text-[11px] font-medium text-text-primary cursor-pointer whitespace-nowrap"
              >
                <ChevronsDownUp className="h-3 w-3 text-text-muted shrink-0" />
                <span>{t.toolbar.collapseAll}</span>
              </button>
            </div>

            {maxLevel > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {Array.from({ length: maxLevel }, (_, i) => i + 1).map((lv) => (
                  <button
                    key={lv}
                    type="button"
                    role="menuitem"
                    data-testid={`ctx-level-${lv}`}
                    onClick={() => void handleCtxCollapseToLevel(lv)}
                    className="h-6 px-2 rounded-full border border-app-border bg-app-surface hover:border-brand hover:bg-brand-soft hover:text-brand text-[10.5px] font-semibold text-text-secondary cursor-pointer whitespace-nowrap transition-colors"
                  >
                    {isAr ? `مستوى ${lv}` : `Level ${lv}`}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dissolve Activity Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(dissolveTargetAct && dissolveInfo)}
        danger
        title={isAr ? `إذابة النشاط ${dissolveTargetAct?.activityCode ?? ''}` : `Dissolve ${dissolveTargetAct?.activityCode ?? ''}`}
        message={
          dissolveInfo
            ? isAr
              ? `سيتم حذف هذا النشاط وربط ${dissolveInfo.predIds.length} نشاط سابق مع ${dissolveInfo.succIds.length} نشاط لاحق بعلاقات FS (Lag=0) بدون تكرار أو دورات.`
              : `Deletes this activity and bridges ${dissolveInfo.predIds.length} predecessor(s) → ${dissolveInfo.succIds.length} successor(s) with FS Lag=0 (skipping duplicates/cycles).`
            : ''
        }
        confirmLabel={isAr ? 'تأكيد الإذابة' : 'Dissolve'}
        cancelLabel={isAr ? 'إلغاء' : 'Cancel'}
        onCancel={() => setDissolveTargetId(null)}
        onConfirm={() => {
          const targetId = dissolveTargetId;
          setDissolveTargetId(null);
          if (!targetId) return;
          void dissolveActivityById(targetId).then((res) => {
            if (!res) return;
            showToast(
              isAr
                ? `تمت إذابة ${res.removedActivityCode} وإنشاء ${res.addedLinksCount} علاقة جسر (FS 0)`
                : `Dissolved ${res.removedActivityCode} — bridged ${res.addedLinksCount} FS(0) link(s)`,
              'success',
            );
          });
        }}
      />
    </div>
  );
}
