import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  CalendarDays,
  ChevronDown,
  Database,
  FolderKanban,
  GitBranch,
  HardHat,
  Keyboard,
  Languages,
  Layers,
  Moon,
  Play,
  Redo2,
  Search,
  Sun,
  Undo2,
} from 'lucide-react';
import { getDictionary } from '@/i18n';
import { useUIStore } from '@/store/useUIStore';
import { useProjectStore } from '@/store/useProjectStore';
import { useHistoryStore } from '@/store/useHistoryStore';

export function RibbonBar() {
  const {
    locale,
    theme,
    toggleLocale,
    toggleTheme,
    showToast,
    setShortcutsOpen,
    setScheduleF9Open,
    setActiveView,
    autoSchedule,
    scheduleDirty,
  } = useUIStore();
  const { project, baselines, projectSummaries, openProject, undo, redo } = useProjectStore();
  const pastCount = useHistoryStore((s) => s.past.length);
  const futureCount = useHistoryStore((s) => s.future.length);
  const t = getDictionary(locale);
  const isAr = locale === 'ar';

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherQuery, setSwitcherQuery] = useState('');
  const switcherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!switcherOpen) return;
    const onDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [switcherOpen]);

  const filteredSummaries = useMemo(() => {
    const q = switcherQuery.trim().toLowerCase();
    if (!q) return projectSummaries;
    return projectSummaries.filter(
      (p) =>
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.nameAr ?? '').toLowerCase().includes(q),
    );
  }, [projectSummaries, switcherQuery]);

  const activeBaseline = baselines.find((b) => b.id === project?.activeBaselineId);

  const handleUndo = async () => {
    const ok = await undo();
    if (ok) showToast(isAr ? 'تم التراجع عن آخر تعديل' : 'Undid last change', 'info');
  };

  const handleRedo = async () => {
    const ok = await redo();
    if (ok) showToast(isAr ? 'تمت إعادة التعديل' : 'Redid change', 'info');
  };

  return (
    <header className="h-14 shrink-0 border-b border-app-border bg-app-surface px-4 flex items-center justify-between gap-3">
      {/* Brand Identity (strict flex containment so long .xer project IDs never touch the divider) */}
      <div className="flex items-center gap-2.5 min-w-0 max-w-[270px] xl:max-w-[310px] pe-3 border-e border-app-border/70 shrink-0">
        <div className="h-9 w-9 shrink-0 rounded-lg bg-brand text-white flex items-center justify-center shadow-sm">
          <HardHat className="h-5 w-5" />
        </div>
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-bold text-sm tracking-tight text-text-primary whitespace-nowrap shrink-0">
            {t.app.name}
          </span>
          {project && (
            <div ref={switcherRef} className="relative min-w-0 hidden sm:block">
              <button
                type="button"
                title={`${project.code} — ${isAr ? 'تبديل المشروع' : 'Switch project'}`}
                data-testid="ribbon-project-code"
                onClick={() => {
                  setSwitcherQuery('');
                  setSwitcherOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono font-medium bg-brand-soft text-brand border border-brand/20 hover:border-brand/50 whitespace-nowrap max-w-[148px] cursor-pointer transition-colors"
              >
                <span className="truncate">{project.code}</span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </button>

              {switcherOpen && (
                <div
                  data-testid="ribbon-project-switcher"
                  className="fixed sm:absolute top-full start-0 mt-1.5 w-72 rounded-xl border border-app-border-strong bg-app-surface shadow-2xl z-50 overflow-hidden text-xs"
                >
                  <div className="p-2 border-b border-app-border bg-app-surface-alt">
                    <label className="relative block">
                      <Search className="h-3.5 w-3.5 text-text-muted absolute start-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        autoFocus
                        value={switcherQuery}
                        onChange={(e) => setSwitcherQuery(e.target.value)}
                        placeholder={isAr ? 'بحث في المشاريع...' : 'Switch project...'}
                        className="w-full h-7 ps-7 pe-2 rounded border border-app-border-strong bg-app-surface text-xs focus:outline-none focus:ring-1 focus:ring-brand"
                      />
                    </label>
                  </div>
                  <div className="max-h-60 overflow-y-auto divide-y divide-app-border/60">
                    {filteredSummaries.map((p) => {
                      const isCurr = p.id === project.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setSwitcherOpen(false);
                            if (!isCurr) {
                              void openProject(p.id).then((ok) => {
                                if (ok) {
                                  showToast(
                                    isAr ? `تم فتح ${p.code}` : `Switched to ${p.code}`,
                                    'success',
                                  );
                                }
                              });
                            }
                          }}
                          className={`w-full px-3 py-2 flex items-center gap-2 text-start cursor-pointer transition-colors ${
                            isCurr
                              ? 'bg-brand-soft text-brand font-semibold'
                              : 'hover:bg-app-surface-alt text-text-primary'
                          }`}
                        >
                          <Briefcase className="h-3.5 w-3.5 shrink-0 opacity-75" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span dir="ltr" className="font-mono font-bold truncate">{p.code}</span>
                              <span className="text-[10px] font-mono text-text-muted shrink-0">
                                {p.activityCount}
                              </span>
                            </div>
                            <div className="text-[11px] text-text-muted truncate">
                              {isAr ? (p.nameAr || p.name) : p.name}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                    {filteredSummaries.length === 0 && (
                      <div className="p-3 text-center text-text-muted text-[11px]">
                        {isAr ? 'لا توجد مشاريع مطابقة' : 'No matching projects'}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="switcher-open-eps-view"
                    onClick={() => {
                      setSwitcherOpen(false);
                      setActiveView('projects');
                    }}
                    className="w-full px-3 py-2 border-t border-app-border bg-app-surface-alt hover:bg-brand hover:text-white flex items-center justify-center gap-1.5 font-semibold text-brand transition-colors cursor-pointer"
                  >
                    <FolderKanban className="h-3.5 w-3.5" />
                    <span>{isAr ? 'إدارة كل المشاريع (EPS)' : 'Open Projects Portfolio (EPS)'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center Project Metadata Pills */}
      {project && (
        <div className="hidden lg:flex items-center gap-1.5 text-[11px] min-w-0 shrink">
          <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-app-surface-alt border border-app-border whitespace-nowrap shrink-0">
            <CalendarDays className="h-3.5 w-3.5 text-brand shrink-0" />
            <span className="text-text-muted hidden xl:inline">{t.ribbon.dataDate}:</span>
            <span dir="ltr" className="font-mono font-semibold text-text-primary tabular-nums">
              {project.dataDate}
            </span>
          </div>
          <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-app-surface-alt border border-app-border whitespace-nowrap min-w-0">
            <GitBranch className="h-3.5 w-3.5 text-baseline shrink-0" />
            <span className="text-text-muted hidden xl:inline">{t.ribbon.baseline}:</span>
            <span
              className="font-medium text-text-primary truncate max-w-[105px] xl:max-w-[175px]"
              title={
                activeBaseline
                  ? locale === 'ar'
                    ? activeBaseline.nameAr
                    : activeBaseline.name
                  : t.ribbon.noBaseline
              }
            >
              {activeBaseline
                ? locale === 'ar'
                  ? activeBaseline.nameAr
                  : activeBaseline.name
                : t.ribbon.noBaseline}
            </span>
          </div>
          <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-app-surface-alt border border-app-border whitespace-nowrap shrink-0">
            <Layers className="h-3.5 w-3.5 text-positive shrink-0" />
            <span className="text-text-muted hidden xl:inline">{t.ribbon.baseCurrency}:</span>
            <span className="font-mono font-semibold text-text-primary">
              {project.baseCurrency}
            </span>
          </div>
        </div>
      )}

      {/* Right Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Primavera P6 Schedule (F9) Button */}
        {project && (
          <button
            type="button"
            data-testid="ribbon-schedule-f9-btn"
            data-dirty={scheduleDirty ? 'true' : 'false'}
            onClick={() => setScheduleF9Open(true)}
            title={
              !autoSchedule && scheduleDirty
                ? `${t.ribbon.pendingF9} — ${isAr ? 'تعديلات غير مجدولة بانتظار F9' : 'Unscheduled edits waiting for F9'}`
                : !autoSchedule
                  ? isAr
                    ? 'إعادة الجدولة التلقائية متوقفة — اضغط F9 عند الانتهاء'
                    : 'Auto-Schedule is OFF — press F9 when ready'
                  : isAr
                    ? 'إعادة جدولة المشروع (F9)'
                    : 'Reschedule Project (F9)'
            }
            className={`relative inline-flex items-center gap-1 h-8 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              !autoSchedule
                ? 'bg-amber-500 hover:bg-amber-600 text-slate-950'
                : 'bg-brand hover:bg-brand-hover text-white'
            }`}
          >
            <Play className="h-3.5 w-3.5" />
            <span>{t.ribbon.scheduleF9}</span>
            {!autoSchedule && scheduleDirty && (
              <span
                data-testid="ribbon-f9-dirty-dot"
                className="h-2 w-2 rounded-full bg-critical ring-2 ring-white/80 shrink-0"
              />
            )}
          </button>
        )}

        {/* Live Undo / Redo */}
        <button
          type="button"
          disabled={pastCount === 0}
          onClick={() => void handleUndo()}
          data-testid="undo-btn"
          title={`${t.ribbon.undo} (Ctrl+Z)${pastCount > 0 ? ` · ${pastCount}` : ''}`}
          className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:bg-brand-soft hover:border-brand/40 text-text-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-app-surface-alt disabled:hover:border-app-border"
        >
          <Undo2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          disabled={futureCount === 0}
          onClick={() => void handleRedo()}
          data-testid="redo-btn"
          title={`${t.ribbon.redo} (Ctrl+Y)${futureCount > 0 ? ` · ${futureCount}` : ''}`}
          className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:bg-brand-soft hover:border-brand/40 text-text-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-app-surface-alt disabled:hover:border-app-border"
        >
          <Redo2 className="h-4 w-4" />
        </button>

        {/* Keyboard Shortcuts Guide */}
        <button
          type="button"
          onClick={() => setShortcutsOpen(true)}
          data-testid="shortcuts-btn"
          title={isAr ? 'اختصارات لوحة المفاتيح (?)' : 'Keyboard Shortcuts (?)'}
          className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/50 text-text-secondary transition-colors cursor-pointer"
        >
          <Keyboard className="h-4 w-4" />
        </button>

        <div className="h-5 w-px bg-app-border mx-1 hidden sm:block" />

        {/* Language Toggle (RTL / LTR) */}
        <button
          type="button"
          onClick={toggleLocale}
          data-testid="toggle-locale"
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:bg-brand-soft hover:border-brand/40 text-xs font-semibold text-text-primary transition-colors cursor-pointer"
        >
          <Languages className="h-3.5 w-3.5 text-brand" />
          <span>{t.ribbon.language}</span>
        </button>

        {/* Dark / Light Theme Toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          data-testid="toggle-theme"
          aria-label={theme === 'light' ? t.ribbon.themeDark : t.ribbon.themeLight}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:bg-app-border/50 text-xs font-medium text-text-primary transition-colors cursor-pointer"
        >
          {theme === 'light' ? (
            <>
              <Moon className="h-3.5 w-3.5 text-text-secondary" />
              <span className="hidden md:inline">{t.ribbon.themeDark}</span>
            </>
          ) : (
            <>
              <Sun className="h-3.5 w-3.5 text-amber-400" />
              <span className="hidden md:inline">{t.ribbon.themeLight}</span>
            </>
          )}
        </button>

        {/* Quick DB status indicator */}
        <div
          title={t.app.offlineReady}
          className="hidden 2xl:inline-flex items-center gap-1 ms-1 px-2 py-1 rounded-full bg-positive/10 text-positive text-[11px] font-medium"
        >
          <Database className="h-3 w-3" />
          <span>DB</span>
        </div>
      </div>
    </header>
  );
}
