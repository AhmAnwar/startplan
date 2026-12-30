import { useEffect, useMemo, useState, type RefObject } from 'react';
import { CalendarEngine } from '@/engine/calendar';
import { epochDayToDayOfWeek, formatISODate, parseISODate } from '@/engine/dateUtils';
import { getFloatPathColor } from '@/engine/multipleFloatPaths';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { GanttZoom } from '@/types/domain';
import { HEADER_HEIGHT, ROW_HEIGHT, type ScheduleRow } from './scheduleRows';

const PX_PER_DAY: Record<GanttZoom, number> = {
  day: 34,
  week: 16,
  month: 7,
  quarter: 3.5,
};

const MONTH_NAMES_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

interface GanttChartProps {
  rows: ScheduleRow[];
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  hoveredId: string | null;
  onHoverId: (id: string | null) => void;
  fitTrigger: number;
  activityFloatPaths?: Record<string, number>;
}

interface DragState {
  activityId: string;
  mode: 'move' | 'resize';
  startClientX: number;
  deltaDays: number;
  initialEsEpoch: number;
  initialEfEpoch: number;
  initialDuration: number;
}

export function GanttChart({
  rows,
  scrollRef,
  onScroll,
  hoveredId,
  onHoverId,
  fitTrigger,
  activityFloatPaths,
}: GanttChartProps) {
  const {
    locale,
    zoom,
    showCritical,
    showBaseline,
    showLinks,
    showDataDate,
    floatPathsMode,
    scheduleViewMode,
    selectedActivityId,
    setSelectedActivityId,
    setInspectorActivityId,
    showToast,
  } = useUIStore();
  const {
    project,
    calendars,
    dependencies,
    baselineActivities,
    schedule,
    updateActivity,
  } = useProjectStore();

  const isAr = locale === 'ar';
  const isRtl = isAr;
  const pxPerDay = PX_PER_DAY[zoom];
  const monthNames = isAr ? MONTH_NAMES_AR : MONTH_NAMES_EN;

  const [drag, setDrag] = useState<DragState | null>(null);

  const defaultCalendar = useMemo(() => {
    const cal = calendars.find((c) => c.id === project?.defaultCalendarId) ?? calendars[0];
    return cal ? new CalendarEngine(cal) : null;
  }, [calendars, project?.defaultCalendarId]);

  // Baseline map for active baseline
  const baselineMap = useMemo(() => {
    const map = new Map<string, { startEpoch: number; endEpoch: number }>();
    if (!project?.activeBaselineId) return map;
    for (const snap of baselineActivities) {
      if (snap.baselineId === project.activeBaselineId) {
        map.set(snap.activityId, {
          startEpoch: snap.startEpochDay,
          endEpoch: snap.endEpochDay,
        });
      }
    }
    return map;
  }, [baselineActivities, project?.activeBaselineId]);

  // Timeline bounds with padding
  const { startEpoch, endEpoch, chartWidth } = useMemo(() => {
    if (!schedule?.ok || !project) {
      const today = parseISODate('2026-01-01');
      return { startEpoch: today, endEpoch: today + 90, chartWidth: 91 * pxPerDay };
    }
    const padBefore = zoom === 'day' ? 7 : 14;
    const padAfter = zoom === 'day' ? 21 : 35;
    let minE = schedule.projectStartEpoch;
    let maxE = schedule.projectFinishEpoch;
    const ddEpoch = parseISODate(project.dataDate);
    if (ddEpoch < minE) minE = ddEpoch;
    if (ddEpoch > maxE) maxE = ddEpoch;
    for (const bl of baselineMap.values()) {
      if (bl.startEpoch < minE) minE = bl.startEpoch;
      if (bl.endEpoch > maxE) maxE = bl.endEpoch;
    }
    const s = minE - padBefore;
    const e = maxE + padAfter;
    const days = Math.max(30, e - s + 1);
    return { startEpoch: s, endEpoch: e, chartWidth: Math.ceil(days * pxPerDay) };
  }, [schedule, project, zoom, pxPerDay, baselineMap]);

  const bodyHeight = Math.max(rows.length * ROW_HEIGHT, 320);

  // Coordinate mappers (exact RTL mirroring!)
  const epochToX = (epoch: number): number => {
    const offset = (epoch - startEpoch) * pxPerDay;
    return isRtl ? chartWidth - offset : offset;
  };

  const intervalToRect = (sEpoch: number, eEpoch: number): { x: number; width: number } => {
    const rawW = (eEpoch - sEpoch) * pxPerDay;
    const width = Math.max(6, rawW);
    if (isRtl) {
      const rightX = chartWidth - (sEpoch - startEpoch) * pxPerDay;
      return { x: rightX - width, width };
    }
    return { x: (sEpoch - startEpoch) * pxPerDay, width };
  };

  // Scroll to start edge on RTL flip, zoom change, or Fit button
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      if (isRtl) {
        el.scrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
      } else {
        el.scrollLeft = 0;
      }
    });
  }, [isRtl, zoom, fitTrigger, chartWidth, scrollRef]);

  // Global window drag listeners
  useEffect(() => {
    if (!drag) return;

    const onMove = (e: PointerEvent) => {
      const dxPx = e.clientX - drag.startClientX;
      const logicalDx = isRtl ? -dxPx : dxPx;
      const deltaDays = Math.round(logicalDx / pxPerDay);
      setDrag((prev) => (prev ? { ...prev, deltaDays } : null));
    };

    const onUp = () => {
      const current = drag;
      setDrag(null);
      if (!current || current.deltaDays === 0 || !defaultCalendar) return;

      if (current.mode === 'resize') {
        const nextDur = Math.max(1, current.initialDuration + current.deltaDays);
        void updateActivity(current.activityId, {
          durationDays: nextDur,
          nodeType: 'task',
        }).then(() => {
          showToast(
            isAr
              ? `تم تعديل المدة إلى ${nextDur} يوم عمل وإعادة حساب CPM`
              : `Duration updated to ${nextDur}d & CPM recalculated`,
            'success',
          );
        });
      } else {
        const rawNewStart = current.initialEsEpoch + current.deltaDays;
        const snappedStart = defaultCalendar.snapForward(rawNewStart);
        void updateActivity(current.activityId, {
          constraintType: 'CS_MSOA',
          constraintDate: formatISODate(snappedStart),
        }).then(() => {
          showToast(
            isAr
              ? `تم تحريك النشاط إلى ${formatISODate(snappedStart)} (البدء في أو بعد)`
              : `Moved start constraint (Start On or After) to ${formatISODate(snappedStart)}`,
            'success',
          );
        });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [drag, isRtl, pxPerDay, defaultCalendar, updateActivity, showToast, isAr]);

  // Build Month/Quarter top header bands + lower ticks
  const { topBands, subTicks, weekendRects } = useMemo(() => {
    const months: Array<{ label: string; x: number; w: number; key: string }> = [];
    const subs: Array<{ label: string; x: number; w: number; key: string }> = [];
    const weekends: Array<{ x: number; w: number; key: string }> = [];

    let curMonthKey = '';
    let curMonthStart = startEpoch;
    let curMonthLabel = '';

    for (let e = startEpoch; e <= endEpoch; e++) {
      const d = new Date(e * 86_400_000);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth();
      const dom = d.getUTCDate();
      const dow = epochDayToDayOfWeek(e);

      const mKey = zoom === 'quarter' ? `${y}-Q${Math.floor(m / 3) + 1}` : `${y}-${m}`;
      const mLabel =
        zoom === 'quarter' ? `Q${Math.floor(m / 3) + 1} ${y}` : `${monthNames[m]} ${y}`;

      if (mKey !== curMonthKey) {
        if (curMonthKey) {
          const r = intervalToRect(curMonthStart, e);
          months.push({ label: curMonthLabel, x: r.x, w: r.width, key: curMonthKey });
        }
        curMonthKey = mKey;
        curMonthStart = e;
        curMonthLabel = mLabel;
      }

      if (zoom === 'day') {
        const r = intervalToRect(e, e + 1);
        subs.push({ label: String(dom), x: r.x, w: r.width, key: `d-${e}` });
      } else if (zoom === 'week' && (dow === 0 || e === startEpoch)) {
        const segEnd = Math.min(endEpoch + 1, e + 7);
        const r = intervalToRect(e, segEnd);
        subs.push({ label: `${dom}/${m + 1}`, x: r.x, w: r.width, key: `w-${e}` });
      } else if ((zoom === 'month' || zoom === 'quarter') && dom === 1 && zoom === 'quarter') {
        const r = intervalToRect(e, Math.min(endEpoch + 1, e + 30));
        subs.push({ label: monthNames[m] ?? '', x: r.x, w: r.width, key: `mq-${e}` });
      }

      if (defaultCalendar && (zoom === 'day' || zoom === 'week') && !defaultCalendar.isWorkingDay(e)) {
        const r = intervalToRect(e, e + 1);
        weekends.push({ x: r.x, w: r.width, key: `wk-${e}` });
      }
    }

    if (curMonthKey) {
      const r = intervalToRect(curMonthStart, endEpoch + 1);
      months.push({ label: curMonthLabel, x: r.x, w: r.width, key: curMonthKey });
    }

    if (zoom === 'month') {
      // Sub-ticks per 15 days (1st & 15th)
      for (let e = startEpoch; e <= endEpoch; e++) {
        const dom = new Date(e * 86_400_000).getUTCDate();
        if (dom === 1 || dom === 15) {
          const r = intervalToRect(e, Math.min(endEpoch + 1, e + 14));
          subs.push({ label: String(dom), x: r.x, w: r.width, key: `m-${e}` });
        }
      }
    }

    return { topBands: months, subTicks: subs, weekendRects: weekends };
  }, [startEpoch, endEpoch, zoom, pxPerDay, isRtl, chartWidth, defaultCalendar, monthNames]);

  // Row center map for dependency arrows
  const barGeometry = useMemo(() => {
    const map = new Map<
      string,
      { x: number; width: number; cy: number; isMilestone: boolean; startX: number; finishX: number }
    >();
    rows.forEach((row, idx) => {
      if (row.kind !== 'activity' || !row.scheduled) return;
      const cy = idx * ROW_HEIGHT + ROW_HEIGHT / 2;
      const isMilestone = row.activity.nodeType === 'milestone';

      let sE = row.scheduled.esEpoch;
      let eE = row.scheduled.efEpoch;
      if (drag && drag.activityId === row.id) {
        if (drag.mode === 'move') {
          sE += drag.deltaDays;
          eE += drag.deltaDays;
        } else {
          eE = Math.max(sE + 1, eE + drag.deltaDays);
        }
      }

      if (isMilestone) {
        const mx = epochToX(sE);
        map.set(row.id, { x: mx, width: 0, cy, isMilestone: true, startX: mx, finishX: mx });
      } else {
        const r = intervalToRect(sE, eE);
        const startX = isRtl ? r.x + r.width : r.x;
        const finishX = isRtl ? r.x : r.x + r.width;
        map.set(row.id, { x: r.x, width: r.width, cy, isMilestone: false, startX, finishX });
      }
    });
    return map;
  }, [rows, startEpoch, pxPerDay, isRtl, chartWidth, drag]);

  if (!project || !schedule?.ok) return null;

  const dataDateX = epochToX(parseISODate(project.dataDate));
  const dirSign = isRtl ? -1 : 1;

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      dir="ltr"
      data-testid="gantt-chart"
      className="h-full overflow-auto bg-app-surface select-none relative"
    >
      <div style={{ width: chartWidth, minHeight: HEADER_HEIGHT + bodyHeight }} className="relative">
        {/* Sticky Timeline Header locked to HEADER_HEIGHT (56px) */}
        <svg
          width={chartWidth}
          height={HEADER_HEIGHT}
          className="sticky top-0 z-20 block border-b border-app-border-strong bg-app-surface-alt"
        >
          {/* Top Month / Quarter Bands */}
          {topBands.map((b) => (
            <g key={b.key}>
              <rect
                x={b.x}
                y={0}
                width={b.w}
                height={28}
                fill="transparent"
                className="stroke-app-border"
                strokeWidth={1}
              />
              {b.w > 34 && (
                <text
                  x={b.x + b.w / 2}
                  y={18}
                  textAnchor="middle"
                  className="fill-text-primary text-[11px] font-bold"
                >
                  {b.label}
                </text>
              )}
            </g>
          ))}
          <line x1={0} y1={28} x2={chartWidth} y2={28} className="stroke-app-border" strokeWidth={1} />

          {/* Sub Ticks */}
          {subTicks.map((t) => (
            <g key={t.key}>
              <line
                x1={isRtl ? t.x + t.w : t.x}
                y1={28}
                x2={isRtl ? t.x + t.w : t.x}
                y2={HEADER_HEIGHT}
                className="stroke-app-border"
                strokeWidth={1}
              />
              <text
                x={t.x + t.w / 2}
                y={46}
                textAnchor="middle"
                className="fill-text-muted text-[10px] font-mono"
              >
                {t.label}
              </text>
            </g>
          ))}
        </svg>

        {/* Main Gantt SVG Canvas */}
        <svg width={chartWidth} height={bodyHeight} className="block">
          <defs>
            <marker
              id="arrow-normal"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 7 4 L 0 7 z" className="fill-text-muted" />
            </marker>
            <marker
              id="arrow-critical"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 7 4 L 0 7 z" fill="#dc2626" />
            </marker>
          </defs>

          {/* Non-working weekend & holiday shading */}
          {weekendRects.map((wk) => (
            <rect
              key={wk.key}
              x={wk.x}
              y={0}
              width={wk.w}
              height={bodyHeight}
              className="fill-app-canvas/90"
            />
          ))}

          {/* Horizontal Row Stripes & Dividers locked to ROW_HEIGHT (36px) */}
          {rows.map((row, idx) => {
            const y = idx * ROW_HEIGHT;
            const isHovered = hoveredId === row.id;
            const isSelected = selectedActivityId === row.id;
            return (
              <g key={`bg-${row.id}`}>
                <rect
                  x={0}
                  y={y}
                  width={chartWidth}
                  height={ROW_HEIGHT}
                  onMouseEnter={() => onHoverId(row.id)}
                  onMouseLeave={() => onHoverId(null)}
                  onClick={() => row.kind === 'activity' && setSelectedActivityId(row.id)}
                  className={
                    isSelected
                      ? 'fill-brand/10'
                      : row.kind === 'wbs' || row.kind === 'group'
                        ? isHovered
                          ? 'fill-brand-soft/85'
                          : 'fill-brand-soft/35'
                        : isHovered
                          ? 'fill-app-surface-alt'
                          : 'fill-transparent'
                  }
                />
                <line
                  x1={0}
                  y1={y + ROW_HEIGHT}
                  x2={chartWidth}
                  y2={y + ROW_HEIGHT}
                  className="stroke-app-border"
                  strokeWidth={1}
                />
              </g>
            );
          })}

          {/* Vertical Sub-grid lines */}
          {subTicks.map((t) => (
            <line
              key={`vl-${t.key}`}
              x1={isRtl ? t.x + t.w : t.x}
              y1={0}
              x2={isRtl ? t.x + t.w : t.x}
              y2={bodyHeight}
              className="stroke-app-border/45"
              strokeWidth={1}
            />
          ))}

          {/* Dependency Elbow Arrows */}
          {showLinks &&
            dependencies.map((d) => {
              const from = barGeometry.get(d.predecessorId);
              const to = barGeometry.get(d.successorId);
              if (!from || !to) return null;

              const schedPred = schedule.activities[d.predecessorId];
              const schedSucc = schedule.activities[d.successorId];
              const schedDep = schedule.dependencies[d.id];
              const isCritLink =
                showCritical &&
                Boolean(schedDep?.isDriving) &&
                Boolean(schedPred?.isCritical) &&
                Boolean(schedSucc?.isCritical);

              const x1 = d.type === 'SS' || d.type === 'SF' ? from.startX : from.finishX;
              const y1 = from.cy;
              const x2 = d.type === 'FF' || d.type === 'SF' ? to.finishX : to.startX;
              const y2 = to.cy;

              const stub = 10 * dirSign;
              const exitDir = d.type === 'SS' || d.type === 'SF' ? -stub : stub;
              const enterDir = d.type === 'FF' || d.type === 'SF' ? stub : -stub;

              let pathD: string;
              const approachX = x2 + enterDir;
              const startOutX = x1 + exitDir;
              const goesForward = isRtl ? startOutX >= approachX : startOutX <= approachX;

              if (goesForward && Math.abs(y2 - y1) >= ROW_HEIGHT * 0.5) {
                const elbowX = startOutX;
                pathD = `M ${x1} ${y1} L ${elbowX} ${y1} L ${elbowX} ${y2} L ${x2} ${y2}`;
              } else {
                const midY = y1 + (y2 >= y1 ? ROW_HEIGHT / 2 : -ROW_HEIGHT / 2);
                pathD = `M ${x1} ${y1} L ${startOutX} ${y1} L ${startOutX} ${midY} L ${approachX} ${midY} L ${approachX} ${y2} L ${x2} ${y2}`;
              }

              return (
                <path
                  key={d.id}
                  d={pathD}
                  fill="none"
                  stroke={isCritLink ? '#dc2626' : 'var(--text-muted)'}
                  strokeWidth={isCritLink ? 1.6 : 1}
                  strokeOpacity={isCritLink ? 0.9 : 0.55}
                  markerEnd={isCritLink ? 'url(#arrow-critical)' : 'url(#arrow-normal)'}
                />
              );
            })}

          {/* Data Date Vertical Line */}
          {showDataDate && (
            <g>
              <line
                x1={dataDateX}
                y1={0}
                x2={dataDateX}
                y2={bodyHeight}
                stroke="#f59e0b"
                strokeWidth={2}
                strokeDasharray="5 4"
              />
              <rect x={dataDateX - 28} y={2} width={56} height={14} rx={3} fill="#f59e0b" />
              <text
                x={dataDateX}
                y={12}
                textAnchor="middle"
                fill="#0f172a"
                className="text-[9px] font-bold font-mono"
              >
                DD {project.dataDate.slice(5)}
              </text>
            </g>
          )}

          {/* Bars (WBS Summary, Tasks, Milestones, Baselines) */}
          {rows.map((row, idx) => {
            const y = idx * ROW_HEIGHT;
            const cy = y + ROW_HEIGHT / 2;

            if (row.kind === 'wbs' || row.kind === 'group') {
              const r = row.rollup;
              if (!r || r.activityCount === 0) return null;
              const rect = intervalToRect(r.esEpoch, r.efEpoch);
              const pctW = rect.width * (Math.min(100, Math.max(0, r.physicalPercentComplete)) / 100);
              const pctX = isRtl ? rect.x + rect.width - pctW : rect.x;
              const fillColor =
                row.kind === 'group' && row.color
                  ? row.color
                  : showCritical && r.isCritical
                    ? '#991b1b'
                    : '#1e3a8a';

              return (
                <g key={`bar-${row.id}`} onMouseEnter={() => onHoverId(row.id)} onMouseLeave={() => onHoverId(null)}>
                  <rect x={rect.x} y={y + 11} width={rect.width} height={7} rx={1} fill={fillColor} opacity={0.45} />
                  <rect x={pctX} y={y + 11} width={pctW} height={7} rx={1} fill={fillColor} />
                  {/* Summary bracket end ticks */}
                  <polygon
                    points={`${rect.x},${y + 11} ${rect.x + 6},${y + 18} ${rect.x},${y + 23}`}
                    fill={fillColor}
                  />
                  <polygon
                    points={`${rect.x + rect.width},${y + 11} ${rect.x + rect.width - 6},${y + 18} ${rect.x + rect.width},${y + 23}`}
                    fill={fillColor}
                  />
                </g>
              );
            }

            const act = row.activity;
            const s = row.scheduled;
            if (!s) return null;

            const isCrit = showCritical && s.isCritical;
            const isDraggingThis = drag?.activityId === act.id;
            const bl = baselineMap.get(act.id);

            // Milestone Diamond
            if (act.nodeType === 'milestone') {
              const mx = epochToX(isDraggingThis ? s.esEpoch + (drag?.deltaDays ?? 0) : s.esEpoch);
              const blX = bl ? epochToX(bl.startEpoch) : null;
              const color = isCrit ? '#dc2626' : '#f59e0b';
              return (
                <g
                  key={`bar-${row.id}`}
                  onClick={() => setSelectedActivityId(act.id)}
                  onDoubleClick={() => setInspectorActivityId(act.id)}
                  onMouseEnter={() => onHoverId(row.id)}
                  onMouseLeave={() => onHoverId(null)}
                  className="cursor-pointer"
                >
                  {showBaseline && blX !== null && (
                    <polygon
                      points={`${blX},${cy + 4} ${blX + 5},${cy + 9} ${blX},${cy + 14} ${blX - 5},${cy + 9}`}
                      fill="#6366f1"
                      opacity={0.55}
                    />
                  )}
                  <polygon
                    points={`${mx},${cy - 7} ${mx + 7},${cy} ${mx},${cy + 7} ${mx - 7},${cy}`}
                    fill={color}
                    stroke="#ffffff"
                    strokeWidth={1}
                  />
                  <text
                    x={isRtl ? mx - 12 : mx + 12}
                    y={cy + 4}
                    textAnchor={isRtl ? 'end' : 'start'}
                    className="fill-text-secondary text-[10px] font-medium"
                  >
                    {act.activityCode}
                  </text>
                </g>
              );
            }

            // Level of Effort (LOE) Hammock Bar: thin teal bar + hollow diamonds at endpoints
            if (act.nodeType === 'loe') {
              const rect = intervalToRect(s.esEpoch, s.efEpoch);
              const startX = isRtl ? rect.x + rect.width : rect.x;
              const endX = isRtl ? rect.x : rect.x + rect.width;
              const loeColor = '#0d9488';
              return (
                <g
                  key={`bar-${row.id}`}
                  data-testid={`gantt-loe-${act.activityCode}`}
                  onClick={() => setSelectedActivityId(act.id)}
                  onDoubleClick={() => setInspectorActivityId(act.id)}
                  onMouseEnter={() => onHoverId(row.id)}
                  onMouseLeave={() => onHoverId(null)}
                  className="cursor-pointer"
                >
                  <line
                    x1={rect.x}
                    y1={cy}
                    x2={rect.x + rect.width}
                    y2={cy}
                    stroke={loeColor}
                    strokeWidth={3}
                    strokeDasharray="6 3"
                  />
                  {/* Hollow start diamond */}
                  <polygon
                    points={`${startX},${cy - 5.5} ${startX + 5.5},${cy} ${startX},${cy + 5.5} ${startX - 5.5},${cy}`}
                    fill="var(--app-surface)"
                    stroke={loeColor}
                    strokeWidth={1.8}
                  />
                  {/* Hollow finish diamond */}
                  <polygon
                    points={`${endX},${cy - 5.5} ${endX + 5.5},${cy} ${endX},${cy + 5.5} ${endX - 5.5},${cy}`}
                    fill="var(--app-surface)"
                    stroke={loeColor}
                    strokeWidth={1.8}
                  />
                  <text
                    x={isRtl ? rect.x - 10 : rect.x + rect.width + 10}
                    y={cy + 4}
                    textAnchor={isRtl ? 'end' : 'start'}
                    className="fill-teal-600 dark:fill-teal-400 text-[10px] font-mono font-bold"
                  >
                    {act.activityCode} (LOE)
                  </text>
                </g>
              );
            }

            // Regular Activity Bar
            let sE = s.esEpoch;
            let eE = s.efEpoch;
            if (isDraggingThis && drag) {
              if (drag.mode === 'move') {
                sE += drag.deltaDays;
                eE += drag.deltaDays;
              } else {
                eE = Math.max(sE + 1, eE + drag.deltaDays);
              }
            }

            const rect = intervalToRect(sE, eE);
            const blRect = bl ? intervalToRect(bl.startEpoch, bl.endEpoch) : null;
            const barY = showBaseline && blRect ? y + 6 : y + 9;
            const barH = showBaseline && blRect ? 16 : 18;
            const fpNum = activityFloatPaths?.[act.id];
            const fpActive = floatPathsMode !== 'off' && Boolean(activityFloatPaths);
            const fpHighlighted =
              fpActive &&
              fpNum !== undefined &&
              (floatPathsMode === 'all' || floatPathsMode === fpNum);
            const fpColor = fpHighlighted && fpNum ? getFloatPathColor(fpNum) : null;
            const baseColor = fpColor ?? (isCrit ? '#ef4444' : '#3b82f6');
            const darkColor = fpColor ?? (isCrit ? '#991b1b' : '#1d4ed8');
            const barOpacity = isDraggingThis ? 0.85 : fpActive && !fpHighlighted ? 0.25 : 1;
            const pct = Math.min(100, Math.max(0, act.physicalPercentComplete));
            const pctW = rect.width * (pct / 100);
            const pctX = isRtl ? rect.x + rect.width - pctW : rect.x;
            const resizeHandleX = isRtl ? rect.x - 2 : rect.x + rect.width - 5;

            return (
              <g
                key={`bar-${row.id}`}
                onMouseEnter={() => onHoverId(row.id)}
                onMouseLeave={() => onHoverId(null)}
              >
                {/* Baseline Ghost Comparison Bar */}
                {showBaseline && blRect && (
                  <rect
                    x={blRect.x}
                    y={barY + barH + 3}
                    width={blRect.width}
                    height={5}
                    rx={2}
                    fill="#6366f1"
                    opacity={0.55}
                  />
                )}

                {/* Main Interactive Bar (drag to shift start date) */}
                <g
                  className="cursor-grab active:cursor-grabbing"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedActivityId(act.id);
                    setDrag({
                      activityId: act.id,
                      mode: 'move',
                      startClientX: e.clientX,
                      deltaDays: 0,
                      initialEsEpoch: s.esEpoch,
                      initialEfEpoch: s.efEpoch,
                      initialDuration: act.durationDays,
                    });
                  }}
                  onDoubleClick={() => setInspectorActivityId(act.id)}
                >
                  <rect
                    x={rect.x}
                    y={barY}
                    width={rect.width}
                    height={barH}
                    rx={3}
                    fill={baseColor}
                    opacity={barOpacity}
                    stroke={selectedActivityId === act.id ? '#0f172a' : 'none'}
                    strokeWidth={selectedActivityId === act.id ? 1.5 : 0}
                  />
                  {/* Progress Fill */}
                  {pctW > 0 && (
                    <rect
                      x={pctX}
                      y={barY}
                      width={pctW}
                      height={barH}
                      rx={3}
                      fill={darkColor}
                      opacity={barOpacity}
                    />
                  )}
                </g>

                {/* Duration Resize Handle on Finish Edge */}
                <rect
                  x={resizeHandleX}
                  y={barY}
                  width={7}
                  height={barH}
                  fill="transparent"
                  className="cursor-ew-resize"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedActivityId(act.id);
                    setDrag({
                      activityId: act.id,
                      mode: 'resize',
                      startClientX: e.clientX,
                      deltaDays: 0,
                      initialEsEpoch: s.esEpoch,
                      initialEfEpoch: s.efEpoch,
                      initialDuration: act.durationDays,
                    });
                  }}
                />

                {/* Activity Code Label beside bar */}
                <text
                  x={isRtl ? rect.x - 6 : rect.x + rect.width + 6}
                  y={barY + barH - 4}
                  textAnchor={isRtl ? 'end' : 'start'}
                  className={`text-[10px] font-mono ${
                    isDraggingThis ? 'fill-brand font-bold' : 'fill-text-muted'
                  }`}
                >
                  {isDraggingThis && drag
                    ? drag.mode === 'resize'
                      ? `${Math.max(1, drag.initialDuration + drag.deltaDays)}d`
                      : formatISODate(drag.initialEsEpoch + drag.deltaDays)
                    : scheduleViewMode === 'gantt_only'
                      ? `${act.activityCode} — ${isAr ? act.nameAr : act.name}`
                      : act.activityCode}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
