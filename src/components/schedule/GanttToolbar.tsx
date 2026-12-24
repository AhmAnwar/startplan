import {
  Columns3,
  Diamond,
  Flame,
  FolderPlus,
  GitCommitHorizontal,
  GitFork,
  Plus,
  Printer,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { GanttZoom } from '@/types/domain';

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
  } = useUIStore();
  const { schedule } = useProjectStore();
  const isAr = locale === 'ar';

  const zoomLabels: Record<GanttZoom, string> = isAr
    ? { day: 'يوم', week: 'أسبوع', month: 'شهر', quarter: 'ربع سنة' }
    : { day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter' };

  const zoomIdx = ZOOM_LEVELS.indexOf(zoom);

  return (
    <div className="h-11 shrink-0 border-b border-app-border bg-app-surface px-3 flex items-center justify-between gap-2 overflow-x-auto">
      {/* Add Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onAddActivity}
          data-testid="add-activity-btn"
          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{isAr ? 'نشاط' : 'Activity'}</span>
        </button>
        <button
          type="button"
          onClick={onAddMilestone}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/60 text-xs font-medium text-text-primary cursor-pointer transition-colors"
        >
          <Diamond className="h-3 w-3 text-amber-500" />
          <span>{isAr ? 'معلم' : 'Milestone'}</span>
        </button>
        <button
          type="button"
          onClick={onAddWbs}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/60 text-xs font-medium text-text-primary cursor-pointer transition-colors"
        >
          <FolderPlus className="h-3.5 w-3.5 text-brand" />
          <span>{isAr ? 'مرحلة WBS' : 'WBS'}</span>
        </button>

        <div className="h-4 w-px bg-app-border mx-1" />

        {/* Live Schedule Summary Pill */}
        {schedule?.ok && (
          <div className="hidden xl:flex items-center gap-2 text-[11px] px-2.5 py-1 rounded bg-app-surface-alt border border-app-border text-text-secondary tabular-nums">
            <span className="font-mono font-semibold text-text-primary">
              {schedule.projectStart}
            </span>
            <span>→</span>
            <span className="font-mono font-semibold text-brand">
              {schedule.projectFinish}
            </span>
            <span className="text-text-muted">·</span>
            <span className="font-mono font-bold text-text-primary">
              {schedule.projectDurationDays}
              {isAr ? 'ي' : 'd'}
            </span>
            <span className="text-text-muted">·</span>
            <span className="text-critical font-semibold">
              {schedule.criticalActivityIds.length} {isAr ? 'حرج' : 'crit'}
            </span>
          </div>
        )}
      </div>

      {/* Overlay Toggles + Zoom */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={toggleShowCritical}
          className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
            showCritical
              ? 'bg-critical/10 text-critical border-critical/30'
              : 'bg-app-surface-alt text-text-muted border-app-border'
          }`}
        >
          <Flame className="h-3 w-3" />
          <span className="hidden sm:inline">{isAr ? 'المسار الحرج' : 'Critical'}</span>
        </button>

        <button
          type="button"
          onClick={toggleShowBaseline}
          className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
            showBaseline
              ? 'bg-baseline/10 text-baseline border-baseline/30'
              : 'bg-app-surface-alt text-text-muted border-app-border'
          }`}
        >
          <GitCommitHorizontal className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{isAr ? 'خط الأساس' : 'Baseline'}</span>
        </button>

        <button
          type="button"
          onClick={toggleShowLinks}
          className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
            showLinks
              ? 'bg-brand-soft text-brand border-brand/30'
              : 'bg-app-surface-alt text-text-muted border-app-border'
          }`}
        >
          <GitFork className="h-3 w-3" />
          <span className="hidden md:inline">{isAr ? 'العلاقات' : 'Links'}</span>
        </button>

        <button
          type="button"
          onClick={toggleShowDataDate}
          className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
            showDataDate
              ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
              : 'bg-app-surface-alt text-text-muted border-app-border'
          }`}
        >
          <span className="hidden md:inline">{isAr ? 'تاريخ البيانات' : 'Data Date'}</span>
          <span className="md:hidden">DD</span>
        </button>

        <div className="h-4 w-px bg-app-border mx-1" />

        {/* Zoom Controls */}
        <button
          type="button"
          onClick={() => zoomIdx > 0 && setZoom(ZOOM_LEVELS[zoomIdx - 1]!)}
          disabled={zoomIdx <= 0}
          title={isAr ? 'تكبير' : 'Zoom In'}
          className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/60 disabled:opacity-40 cursor-pointer"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>

        <div className="flex items-center rounded-md border border-app-border overflow-hidden">
          {ZOOM_LEVELS.map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => setZoom(z)}
              data-testid={`zoom-${z}`}
              className={`h-7 px-2 text-[11px] font-medium cursor-pointer transition-colors ${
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
          title={isAr ? 'تصغير' : 'Zoom Out'}
          className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/60 disabled:opacity-40 cursor-pointer"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={onFitView}
          className="h-7 px-2 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/60 text-[11px] font-medium text-text-secondary cursor-pointer hidden lg:inline-flex items-center"
        >
          {isAr ? 'ملاءمة' : 'Fit'}
        </button>

        <div className="h-4 w-px bg-app-border mx-1" />

        <button
          type="button"
          data-testid="open-columns-btn"
          onClick={() => setColumnChooserOpen(true)}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-[11px] font-semibold text-text-primary cursor-pointer transition-colors"
        >
          <Columns3 className="h-3.5 w-3.5" />
          <span>{isAr ? 'الأعمدة' : 'Columns'}</span>
        </button>

        <button
          type="button"
          data-testid="open-print-btn"
          onClick={() => setPrintModalOpen(true)}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-brand/40 bg-brand-soft hover:bg-brand hover:text-white text-[11px] font-semibold text-brand cursor-pointer transition-colors"
        >
          <Printer className="h-3.5 w-3.5" />
          <span>{isAr ? 'طباعة / PDF' : 'Print / PDF'}</span>
        </button>
      </div>
    </div>
  );
}
