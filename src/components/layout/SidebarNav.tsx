import { useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  Clock4,
  Diff,
  FileDown,
  FolderKanban,
  GanttChartSquare,
  GitCompareArrows,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { buildP6ScheduleLog, countP6HealthIssues } from '@/engine/p6ScheduleLog';
import type { ActiveView } from '@/types/domain';
import { getDictionary } from '@/i18n';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

const NAV_ITEMS: Array<{
  id: ActiveView;
  icon: typeof GanttChartSquare;
  labelKey: 'projects' | 'schedule' | 'resources' | 'leveling' | 'evm' | 'dcma' | 'compare' | 'tia' | 'calendars' | 'baselines' | 'io';
}> = [
  { id: 'projects', icon: FolderKanban, labelKey: 'projects' },
  { id: 'schedule', icon: GanttChartSquare, labelKey: 'schedule' },
  { id: 'resources', icon: Users, labelKey: 'resources' },
  { id: 'leveling', icon: SlidersHorizontal, labelKey: 'leveling' },
  { id: 'evm', icon: BarChart3, labelKey: 'evm' },
  { id: 'dcma', icon: ShieldCheck, labelKey: 'dcma' },
  { id: 'compare', icon: Diff, labelKey: 'compare' },
  { id: 'tia', icon: Clock4, labelKey: 'tia' },
  { id: 'calendars', icon: CalendarClock, labelKey: 'calendars' },
  { id: 'baselines', icon: GitCompareArrows, labelKey: 'baselines' },
  { id: 'io', icon: FileDown, labelKey: 'io' },
];

interface FloatingTooltipState {
  label: string;
  top: number;
  left?: number;
  right?: number;
}

export function SidebarNav() {
  const { locale, activeView, setActiveView, sidebarCollapsed, toggleSidebarCollapsed } =
    useUIStore();
  const { project, calendars, activities, dependencies, schedule, getProjectBundle } = useProjectStore();
  const t = getDictionary(locale);
  const isAr = locale === 'ar';
  const [tooltip, setTooltip] = useState<FloatingTooltipState | null>(null);

  const healthIssueCount = useMemo(() => {
    if (!project || !schedule?.ok) return 0;
    const bundle = getProjectBundle();
    if (!bundle) return 0;
    return countP6HealthIssues(buildP6ScheduleLog(bundle, schedule));
  }, [project, calendars, activities, dependencies, schedule, getProjectBundle]);

  const showFloatingTooltip = (el: HTMLElement, label: string) => {
    if (!sidebarCollapsed) return;
    const rect = el.getBoundingClientRect();
    const top = Math.round(rect.top + rect.height / 2);
    if (isAr) {
      setTooltip({ label, top, right: Math.round(window.innerWidth - rect.left + 10) });
    } else {
      setTooltip({ label, top, left: Math.round(rect.right + 10) });
    }
  };

  const hideTooltip = () => setTooltip(null);

  const handleToggle = () => {
    setTooltip(null);
    toggleSidebarCollapsed();
  };

  const toggleLabel = sidebarCollapsed
    ? isAr
      ? 'توسيع القائمة الجانبية (Ctrl+B)'
      : 'Expand Sidebar (Ctrl+B)'
    : isAr
      ? 'طي القائمة الجانبية (Ctrl+B)'
      : 'Collapse Sidebar (Ctrl+B)';

  return (
    <aside
      data-testid="sidebar-nav"
      data-collapsed={sidebarCollapsed ? 'true' : 'false'}
      className={`${
        sidebarCollapsed ? 'w-[60px]' : 'w-60'
      } shrink-0 border-e border-app-border bg-app-surface flex flex-col justify-between transition-[width] duration-200 ease-out overflow-x-hidden`}
    >
      <nav className="p-2 space-y-1 flex-1 overflow-y-auto overflow-x-hidden">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          const showHealthBadge = item.id === 'dcma' && healthIssueCount > 0;
          const tooltipText = showHealthBadge
            ? isAr
              ? `${t.nav[item.labelKey]} · ${healthIssueCount} مشكلة`
              : `${t.nav[item.labelKey]} · ${healthIssueCount} issue${healthIssueCount === 1 ? '' : 's'}`
            : t.nav[item.labelKey];

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              onMouseEnter={(e) => showFloatingTooltip(e.currentTarget, tooltipText)}
              onMouseLeave={hideTooltip}
              onFocus={(e) => showFloatingTooltip(e.currentTarget, tooltipText)}
              onBlur={hideTooltip}
              data-testid={`nav-${item.id}`}
              aria-label={tooltipText}
              title={
                !sidebarCollapsed && showHealthBadge
                  ? isAr
                    ? `${t.nav[item.labelKey]} — ${healthIssueCount} مشكلة قابلة للإصلاح (P6 F9)`
                    : `${t.nav[item.labelKey]} — ${healthIssueCount} actionable P6 F9 issue${healthIssueCount === 1 ? '' : 's'}`
                  : undefined
              }
              className={`relative w-full flex items-center ${
                sidebarCollapsed ? 'justify-center px-0 py-2.5' : 'justify-between gap-2 px-3 py-2'
              } rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-brand text-white shadow-sm'
                  : 'text-text-secondary hover:bg-app-surface-alt hover:text-text-primary'
              }`}
            >
              <span
                className={`relative flex items-center ${
                  sidebarCollapsed ? 'justify-center' : 'gap-2.5 min-w-0'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!sidebarCollapsed && (
                  <span className="truncate">{t.nav[item.labelKey]}</span>
                )}
                {sidebarCollapsed && showHealthBadge && (
                  <span
                    data-testid="sidebar-oos-dot"
                    className={`absolute -top-1 -end-1.5 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ${
                      active ? 'ring-brand' : 'ring-app-surface'
                    }`}
                  />
                )}
              </span>

              {!sidebarCollapsed && showHealthBadge && (
                <span
                  dir="ltr"
                  data-testid="sidebar-oos-badge"
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold leading-none shrink-0 ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30'
                  }`}
                >
                  {healthIssueCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer: Expanded info vs Collapsed green DB dot + mirror-safe collapse toggle */}
      <div className="p-2.5 border-t border-app-border text-[11px] text-text-muted space-y-2 shrink-0">
        {!sidebarCollapsed ? (
          <>
            <div className="pb-1.5 border-b border-app-border/60">
              <div className="text-xs font-bold text-text-primary truncate">{t.app.name}</div>
              <div className="text-[10px] text-text-muted leading-snug line-clamp-2">
                {t.app.tagline}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-positive inline-block shrink-0" />
                  <span className="font-medium text-text-secondary truncate">
                    {t.app.offlineReady}
                  </span>
                </div>
                <p className="font-mono text-[10.5px] text-text-secondary/90 truncate">
                  {t.status.dbName}
                </p>
              </div>
              <button
                type="button"
                data-testid="sidebar-toggle"
                onClick={handleToggle}
                aria-label={toggleLabel}
                title={toggleLabel}
                className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-text-secondary transition-colors cursor-pointer"
              >
                <PanelLeftClose className="h-4 w-4 rtl:-scale-x-100" />
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              tabIndex={0}
              aria-label={t.app.offlineReady}
              onMouseEnter={(e) =>
                showFloatingTooltip(e.currentTarget, `${t.app.offlineReady} (${t.status.dbName})`)
              }
              onMouseLeave={hideTooltip}
              onFocus={(e) =>
                showFloatingTooltip(e.currentTarget, `${t.app.offlineReady} (${t.status.dbName})`)
              }
              onBlur={hideTooltip}
              className="h-6 w-6 inline-flex items-center justify-center rounded-full hover:bg-app-surface-alt cursor-default"
            >
              <span className="h-2.5 w-2.5 rounded-full bg-positive ring-2 ring-positive/25" />
            </button>
            <button
              type="button"
              data-testid="sidebar-toggle"
              onClick={handleToggle}
              onMouseEnter={(e) => showFloatingTooltip(e.currentTarget, toggleLabel)}
              onMouseLeave={hideTooltip}
              onFocus={(e) => showFloatingTooltip(e.currentTarget, toggleLabel)}
              onBlur={hideTooltip}
              aria-label={toggleLabel}
              className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-text-secondary transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="h-4 w-4 rtl:-scale-x-100" />
            </button>
          </div>
        )}
      </div>

      {/* Floating Fixed Tooltip (never clipped by overflow-hidden) */}
      {sidebarCollapsed && tooltip && (
        <div
          role="tooltip"
          data-testid="sidebar-floating-tooltip"
          style={{
            top: tooltip.top,
            left: tooltip.left,
            right: tooltip.right,
            transform: 'translateY(-50%)',
          }}
          className="fixed z-50 pointer-events-none px-2.5 py-1.5 rounded-lg border border-app-border-strong bg-app-surface text-text-primary text-xs font-semibold shadow-xl whitespace-nowrap"
        >
          {tooltip.label}
        </div>
      )}
    </aside>
  );
}
