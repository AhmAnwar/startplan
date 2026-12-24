import { useState, type RefObject } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  IndentDecrease,
  IndentIncrease,
  Link2,
  Trash2,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { HEADER_HEIGHT, ROW_HEIGHT, type ScheduleRow } from './scheduleRows';

interface WbsGridProps {
  rows: ScheduleRow[];
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  hoveredId: string | null;
  onHoverId: (id: string | null) => void;
}

export function WbsGrid({ rows, scrollRef, onScroll, hoveredId, onHoverId }: WbsGridProps) {
  const { locale, selectedActivityId, setSelectedActivityId, setInspectorActivityId, showToast } =
    useUIStore();
  const {
    activities,
    dependencies,
    toggleWbsCollapse,
    updateActivity,
    updateWbsNode,
    deleteActivity,
    deleteWbsNode,
    indentWbsNode,
    outdentWbsNode,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [editingCell, setEditingCell] = useState<{
    id: string;
    field: 'name' | 'duration' | 'percent';
  } | null>(null);
  const [draftValue, setDraftValue] = useState('');

  const codeById = new Map(activities.map((a) => [a.id, a.activityCode]));
  const predsBySucc = new Map<string, string[]>();
  for (const d of dependencies) {
    const code = codeById.get(d.predecessorId);
    if (!code) continue;
    const lagStr = d.lagDays === 0 ? '' : d.lagDays > 0 ? `+${d.lagDays}` : `${d.lagDays}`;
    const label = `${code}${d.type !== 'FS' || lagStr ? `:${d.type}${lagStr}` : ''}`;
    const list = predsBySucc.get(d.successorId);
    if (list) list.push(label);
    else predsBySucc.set(d.successorId, [label]);
  }

  const startEdit = (id: string, field: 'name' | 'duration' | 'percent', initial: string) => {
    setEditingCell({ id, field });
    setDraftValue(initial);
  };

  const commitEdit = async (row: ScheduleRow) => {
    if (!editingCell) return;
    const { field } = editingCell;
    const raw = draftValue.trim();
    setEditingCell(null);

    if (row.kind === 'wbs' && field === 'name' && raw) {
      await updateWbsNode(row.id, isAr ? { nameAr: raw } : { name: raw });
      return;
    }

    if (row.kind === 'activity') {
      if (field === 'name' && raw) {
        await updateActivity(row.id, isAr ? { nameAr: raw } : { name: raw });
      } else if (field === 'duration') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= 0) {
          await updateActivity(row.id, {
            durationDays: Math.round(parsed),
            nodeType: Math.round(parsed) === 0 ? 'milestone' : 'task',
          });
        }
      } else if (field === 'percent') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          await updateActivity(row.id, {
            physicalPercentComplete: Math.max(0, Math.min(100, Math.round(parsed))),
          });
        }
      }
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

  const CollapseChevron = isAr ? ChevronLeft : ChevronRight;

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      className="h-full overflow-auto bg-app-surface select-none"
      data-testid="wbs-grid"
    >
      <div className="min-w-[680px]">
        {/* Sticky Header locked to HEADER_HEIGHT (56px) */}
        <div
          style={{ height: HEADER_HEIGHT }}
          className="sticky top-0 z-20 flex items-center border-b border-app-border-strong bg-app-surface-alt text-[11px] font-bold text-text-muted uppercase tracking-wide"
        >
          <div className="w-[74px] shrink-0 px-2 border-e border-app-border">
            {isAr ? 'الرمز' : 'ID'}
          </div>
          <div className="flex-1 min-w-[200px] px-2 border-e border-app-border">
            {isAr ? 'هيكل تجزئة العمل / النشاط' : 'WBS / Activity Name'}
          </div>
          <div className="w-[54px] shrink-0 px-1.5 text-center border-e border-app-border">
            {isAr ? 'المدة' : 'Dur'}
          </div>
          <div className="w-[82px] shrink-0 px-1.5 text-center border-e border-app-border">
            {isAr ? 'البداية' : 'Start'}
          </div>
          <div className="w-[82px] shrink-0 px-1.5 text-center border-e border-app-border">
            {isAr ? 'النهاية' : 'Finish'}
          </div>
          <div className="w-[46px] shrink-0 px-1 text-center border-e border-app-border" title={isAr ? 'السماح الكلي' : 'Total Float'}>
            {isAr ? 'سماح' : 'TF'}
          </div>
          <div className="w-[48px] shrink-0 px-1 text-center border-e border-app-border">
            %
          </div>
          <div className="w-[80px] shrink-0 px-1.5 text-center border-e border-app-border">
            {isAr ? 'السابق' : 'Preds'}
          </div>
          <div className="w-[56px] shrink-0 px-1 text-center">
            {isAr ? 'أدوات' : 'Act'}
          </div>
        </div>

        {/* Rows strictly locked to ROW_HEIGHT (36px) */}
        <div>
          {rows.map((row) => {
            const isSelected = selectedActivityId === row.id;
            const isHovered = hoveredId === row.id;
            const indentPx = row.depth * 14;

            if (row.kind === 'wbs') {
              const r = row.rollup;
              return (
                <div
                  key={row.id}
                  style={{ height: ROW_HEIGHT }}
                  onMouseEnter={() => onHoverId(row.id)}
                  onMouseLeave={() => onHoverId(null)}
                  className={`flex items-center border-b border-app-border text-xs font-bold transition-colors ${
                    isHovered ? 'bg-brand-soft/90' : 'bg-brand-soft/55'
                  } text-text-primary`}
                >
                  <div className="w-[74px] shrink-0 px-2 font-mono text-[11px] truncate border-e border-app-border/60 h-full flex items-center">
                    {row.wbs.code}
                  </div>
                  <div
                    className="flex-1 min-w-[200px] px-2 border-e border-app-border/60 h-full flex items-center gap-1 overflow-hidden"
                    style={{ paddingInlineStart: `${8 + indentPx}px` }}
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
                        title={isAr ? row.wbs.nameAr : row.wbs.name}
                      >
                        {isAr ? row.wbs.nameAr : row.wbs.name}
                      </span>
                    )}
                  </div>
                  <div className="w-[54px] shrink-0 px-1.5 text-center font-mono text-[11px] tabular-nums border-e border-app-border/60 h-full flex items-center justify-center">
                    {r?.durationDays ?? 0}
                    {isAr ? 'ي' : 'd'}
                  </div>
                  <div className="w-[82px] shrink-0 px-1 text-center font-mono text-[10px] tabular-nums text-text-secondary border-e border-app-border/60 h-full flex items-center justify-center">
                    {r?.earlyStart ?? '—'}
                  </div>
                  <div className="w-[82px] shrink-0 px-1 text-center font-mono text-[10px] tabular-nums text-text-secondary border-e border-app-border/60 h-full flex items-center justify-center">
                    {r?.earlyFinish ?? '—'}
                  </div>
                  <div className="w-[46px] shrink-0 px-1 text-center font-mono text-[11px] tabular-nums border-e border-app-border/60 h-full flex items-center justify-center">
                    <span className={r?.isCritical ? 'text-critical' : 'text-text-muted'}>
                      {r?.totalFloat ?? 0}
                    </span>
                  </div>
                  <div className="w-[48px] shrink-0 px-1 text-center font-mono text-[11px] tabular-nums border-e border-app-border/60 h-full flex items-center justify-center">
                    {Math.round(r?.physicalPercentComplete ?? 0)}%
                  </div>
                  <div className="w-[80px] shrink-0 px-1 border-e border-app-border/60 h-full" />
                  <div className="w-[56px] shrink-0 px-1 flex items-center justify-center gap-0.5 h-full">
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
            const preds = predsBySucc.get(act.id)?.join(', ') ?? '';
            const isCrit = s?.isCritical ?? false;

            return (
              <div
                key={row.id}
                data-testid={`row-${act.activityCode}`}
                style={{ height: ROW_HEIGHT }}
                onClick={() => setSelectedActivityId(act.id)}
                onMouseEnter={() => onHoverId(row.id)}
                onMouseLeave={() => onHoverId(null)}
                className={`flex items-center border-b border-app-border text-xs transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-brand/10'
                    : isHovered
                      ? 'bg-app-surface-alt'
                      : 'bg-app-surface'
                }`}
              >
                <div
                  className={`w-[74px] shrink-0 px-2 font-mono text-[11px] font-semibold truncate border-e border-app-border h-full flex items-center ${
                    isCrit ? 'text-critical' : 'text-text-primary'
                  }`}
                >
                  {act.activityCode}
                </div>

                {/* Activity Name (Double click inline edit) */}
                <div
                  className="flex-1 min-w-[200px] px-2 border-e border-app-border h-full flex items-center gap-1.5 overflow-hidden"
                  style={{ paddingInlineStart: `${8 + indentPx}px` }}
                >
                  {act.nodeType === 'milestone' && (
                    <span
                      className={`inline-block text-[10px] shrink-0 ${
                        isCrit ? 'text-critical' : 'text-amber-500'
                      }`}
                    >
                      ◆
                    </span>
                  )}
                  {editingCell?.id === act.id && editingCell.field === 'name' ? (
                    <input
                      autoFocus
                      value={draftValue}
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
                      onDoubleClick={() =>
                        startEdit(act.id, 'name', isAr ? act.nameAr : act.name)
                      }
                      className="truncate text-text-secondary"
                      title={isAr ? act.nameAr : act.name}
                    >
                      {isAr ? act.nameAr : act.name}
                    </span>
                  )}
                </div>

                {/* Inline Editable Duration */}
                <div
                  className="w-[54px] shrink-0 px-1 text-center font-mono text-[11px] tabular-nums border-e border-app-border h-full flex items-center justify-center"
                  data-testid={`dur-${act.activityCode}`}
                  onDoubleClick={() =>
                    startEdit(act.id, 'duration', String(act.durationDays))
                  }
                  onClick={(e) => {
                    if (e.detail === 2) {
                      startEdit(act.id, 'duration', String(act.durationDays));
                    }
                  }}
                >
                  {editingCell?.id === act.id && editingCell.field === 'duration' ? (
                    <input
                      autoFocus
                      type="number"
                      min={0}
                      data-testid={`dur-input-${act.activityCode}`}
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
                    <span className="text-text-primary hover:text-brand underline decoration-dotted decoration-app-border-strong underline-offset-2">
                      {act.durationDays}
                      {isAr ? 'ي' : 'd'}
                    </span>
                  )}
                </div>

                <div
                  data-testid={`start-${act.activityCode}`}
                  className="w-[82px] shrink-0 px-1 text-center font-mono text-[10px] tabular-nums text-text-secondary border-e border-app-border h-full flex items-center justify-center"
                >
                  {s?.earlyStart ?? '—'}
                </div>

                <div
                  data-testid={`finish-${act.activityCode}`}
                  className="w-[82px] shrink-0 px-1 text-center font-mono text-[10px] tabular-nums text-text-secondary border-e border-app-border h-full flex items-center justify-center"
                >
                  {s?.earlyFinish ?? '—'}
                </div>

                <div
                  data-testid={`tf-${act.activityCode}`}
                  className={`w-[46px] shrink-0 px-1 text-center font-mono text-[11px] font-semibold tabular-nums border-e border-app-border h-full flex items-center justify-center ${
                    isCrit ? 'text-critical bg-critical-soft/60' : 'text-text-muted'
                  }`}
                >
                  {s?.totalFloat ?? 0}
                </div>

                {/* Inline Editable Physical % */}
                <div
                  className="w-[48px] shrink-0 px-1 text-center font-mono text-[11px] tabular-nums border-e border-app-border h-full flex items-center justify-center"
                  onDoubleClick={() =>
                    startEdit(act.id, 'percent', String(act.physicalPercentComplete))
                  }
                >
                  {editingCell?.id === act.id && editingCell.field === 'percent' ? (
                    <input
                      autoFocus
                      type="number"
                      min={0}
                      max={100}
                      value={draftValue}
                      onChange={(e) => setDraftValue(e.target.value)}
                      onBlur={() => void commitEdit(row)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitEdit(row);
                        if (e.key === 'Escape') setEditingCell(null);
                      }}
                      className="w-full h-6 px-0.5 text-center rounded border border-brand bg-app-surface text-[11px] font-mono focus:outline-none"
                    />
                  ) : (
                    <span>{act.physicalPercentComplete}%</span>
                  )}
                </div>

                <div
                  className="w-[80px] shrink-0 px-1.5 font-mono text-[10px] text-text-muted truncate border-e border-app-border h-full flex items-center"
                  title={preds}
                >
                  {preds || '—'}
                </div>

                <div className="w-[56px] shrink-0 px-1 flex items-center justify-center gap-1 h-full">
                  <button
                    type="button"
                    data-testid={`inspect-${act.activityCode}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setInspectorActivityId(act.id);
                    }}
                    title={isAr ? 'تفاصيل النشاط والعلاقات' : 'Inspect & Link Predecessors'}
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
    </div>
  );
}
