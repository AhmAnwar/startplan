import { useMemo } from 'react';
import {
  BarChart3,
  CalendarClock,
  Clock4,
  Diff,
  FileDown,
  GanttChartSquare,
  GitCompareArrows,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { CalendarEngine } from '@/engine/calendar';
import { detectOutOfSequence } from '@/engine/outOfSequence';
import type { ActiveView } from '@/types/domain';
import { getDictionary } from '@/i18n';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

const NAV_ITEMS: Array<{
  id: ActiveView;
  icon: typeof GanttChartSquare;
  labelKey: 'schedule' | 'resources' | 'leveling' | 'evm' | 'dcma' | 'compare' | 'tia' | 'calendars' | 'baselines' | 'io';
}> = [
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

export function SidebarNav() {
  const { locale, activeView, setActiveView } = useUIStore();
  const { project, calendars, activities, dependencies, schedule } = useProjectStore();
  const t = getDictionary(locale);
  const isAr = locale === 'ar';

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

  return (
    <aside className="w-64 shrink-0 border-e border-app-border bg-app-surface flex flex-col justify-between">
      <nav className="p-2.5 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          const showOosBadge = item.id === 'dcma' && oosCount > 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              data-testid={`nav-${item.id}`}
              title={
                showOosBadge
                  ? isAr
                    ? `${t.nav[item.labelKey]} — ${oosCount} تعارض تسلسل (OOS)`
                    : `${t.nav[item.labelKey]} — ${oosCount} Out-of-Sequence links`
                  : undefined
              }
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-brand text-white shadow-sm'
                  : 'text-text-secondary hover:bg-app-surface-alt hover:text-text-primary'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{t.nav[item.labelKey]}</span>
              </span>
              {showOosBadge && (
                <span
                  dir="ltr"
                  data-testid="sidebar-oos-badge"
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold leading-none shrink-0 ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30'
                  }`}
                >
                  {oosCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-app-border text-[11px] text-text-muted space-y-1.5">
        <div className="pb-1.5 border-b border-app-border/60">
          <div className="text-xs font-bold text-text-primary">{t.app.name}</div>
          <div className="text-[10px] text-text-muted leading-snug">{t.app.tagline}</div>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-positive inline-block" />
          <span className="font-medium text-text-secondary">{t.app.offlineReady}</span>
        </div>
        <p className="font-mono text-[10.5px] text-text-secondary/90">{t.status.dbName}</p>
      </div>
    </aside>
  );
}
