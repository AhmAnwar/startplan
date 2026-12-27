import { useEffect, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  Database,
  Diamond,
  FolderTree,
  GitFork,
  Layers,
  Save,
  Users,
} from 'lucide-react';
import { getDictionary } from '@/i18n';
import { useUIStore } from '@/store/useUIStore';
import { useProjectStore } from '@/store/useProjectStore';

export function Phase1Overview() {
  const { locale, showToast } = useUIStore();
  const {
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    resources,
    assignments,
    exchangeRates,
    updateProjectFields,
  } = useProjectStore();
  const t = getDictionary(locale);

  const [nameInput, setNameInput] = useState('');
  const [nameArInput, setNameArInput] = useState('');
  const [dataDateInput, setDataDateInput] = useState('');
  const [currencyInput, setCurrencyInput] = useState('USD');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!project) return;
    setNameInput(project.name);
    setNameArInput(project.nameAr);
    setDataDateInput(project.dataDate);
    setCurrencyInput(project.baseCurrency);
  }, [project]);

  if (!project) return null;

  const milestonesCount = activities.filter((a) => a.nodeType === 'milestone').length;
  const tasksCount = activities.length - milestonesCount;

  const depCounts = {
    FS: dependencies.filter((d) => d.type === 'FS').length,
    SS: dependencies.filter((d) => d.type === 'SS').length,
    FF: dependencies.filter((d) => d.type === 'FF').length,
    SF: dependencies.filter((d) => d.type === 'SF').length,
  };

  const resCounts = {
    labor: resources.filter((r) => r.type === 'labor').length,
    equipment: resources.filter((r) => r.type === 'equipment').length,
    material: resources.filter((r) => r.type === 'material').length,
    fixed: resources.filter((r) => r.type === 'fixed').length,
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateProjectFields({
        name: nameInput.trim() || project.name,
        nameAr: nameArInput.trim() || project.nameAr,
        dataDate: dataDateInput || project.dataDate,
        baseCurrency: currencyInput,
      });
      showToast(t.app.savedLocally, 'success');
    } finally {
      setSaving(false);
    }
  };

  const statCards = [
    { label: t.metrics.wbsPhases, value: wbsNodes.length, icon: FolderTree, color: 'text-brand' },
    { label: t.metrics.activities, value: tasksCount, icon: Layers, color: 'text-sky-600 dark:text-sky-400' },
    { label: t.metrics.milestones, value: milestonesCount, icon: Diamond, color: 'text-amber-600 dark:text-amber-400' },
    { label: t.metrics.dependencies, value: dependencies.length, icon: GitFork, color: 'text-baseline' },
    { label: t.metrics.resources, value: resources.length, icon: Users, color: 'text-positive' },
    { label: t.metrics.assignments, value: assignments.length, icon: CheckCircle2, color: 'text-teal-600 dark:text-teal-400' },
    { label: t.metrics.calendars, value: calendars.length, icon: CalendarDays, color: 'text-purple-600 dark:text-purple-400' },
    { label: t.metrics.currencies, value: exchangeRates.length, icon: Database, color: 'text-rose-600 dark:text-rose-400' },
  ];

  const calendarMap = new Map(calendars.map((c) => [c.id, c]));

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      {/* Header Banner */}
      <div className="rounded-xl border border-app-border bg-app-surface p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-positive/10 text-positive border border-positive/20">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{t.status.phase1Badge}</span>
          </div>
          <h1 className="text-xl font-bold text-text-primary">{t.overview.title}</h1>
          <p className="text-sm text-text-muted max-w-3xl">{t.overview.subtitle}</p>
        </div>
      </div>

      {/* KPI Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-lg border border-app-border bg-app-surface p-3 flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-text-muted truncate">{card.label}</span>
                <Icon className={`h-3.5 w-3.5 shrink-0 ${card.color}`} />
              </div>
              <span className="text-2xl font-bold font-mono tabular-nums text-text-primary">
                {card.value}
              </span>
            </div>
          );
        })}
      </div>

      {/* Persistence Verification Form + Breakdown Cards */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <form
          onSubmit={handleSave}
          className="xl:col-span-2 rounded-xl border border-app-border bg-app-surface p-5 space-y-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-text-primary">
                {t.overview.persistenceTestTitle}
              </h2>
              <p className="text-xs text-text-muted mt-0.5">{t.overview.persistenceTestDesc}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-secondary">
                {t.overview.projectName} ({locale === 'ar' ? 'AR' : 'EN'})
              </span>
              <input
                type="text"
                data-testid="project-name-input"
                value={locale === 'ar' ? nameArInput : nameInput}
                onChange={(e) =>
                  locale === 'ar'
                    ? setNameArInput(e.target.value)
                    : setNameInput(e.target.value)
                }
                className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brand"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-secondary">
                {t.overview.dataDate}
              </span>
              <input
                type="date"
                data-testid="data-date-input"
                value={dataDateInput}
                onChange={(e) => setDataDateInput(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt text-sm font-mono text-text-primary focus:outline-none focus:ring-2 focus:ring-brand"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-secondary">
                {t.overview.projectCode}
              </span>
              <input
                type="text"
                value={project.code}
                readOnly
                className="w-full h-9 px-3 rounded-md border border-app-border bg-app-canvas text-sm font-mono text-text-muted"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-secondary">
                {t.overview.baseCurrency}
              </span>
              <select
                data-testid="base-currency-select"
                value={currencyInput}
                onChange={(e) => setCurrencyInput(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt text-sm font-mono text-text-primary focus:outline-none focus:ring-2 focus:ring-brand"
              >
                {exchangeRates.map((fx) => (
                  <option key={fx.currencyCode} value={fx.currencyCode}>
                    {fx.currencyCode}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="submit"
              disabled={saving}
              data-testid="save-project-btn"
              className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-brand hover:bg-brand-hover text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              <span>{t.overview.saveChanges}</span>
            </button>
          </div>
        </form>

        {/* Breakdown Column */}
        <div className="space-y-4">
          <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t.overview.depBreakdown}
            </h3>
            <div className="grid grid-cols-4 gap-2 text-center">
              {(['FS', 'SS', 'FF', 'SF'] as const).map((type) => (
                <div key={type} className="rounded-md bg-app-surface-alt border border-app-border py-2">
                  <div className="text-[11px] font-mono font-semibold text-brand">{type}</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-text-primary">
                    {depCounts[type]}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t.overview.resourceMix}
            </h3>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="flex justify-between px-2.5 py-1.5 rounded bg-app-surface-alt border border-app-border">
                <span className="text-text-secondary">{t.overview.labor}</span>
                <span className="font-mono font-semibold">{resCounts.labor}</span>
              </div>
              <div className="flex justify-between px-2.5 py-1.5 rounded bg-app-surface-alt border border-app-border">
                <span className="text-text-secondary">{t.overview.equipment}</span>
                <span className="font-mono font-semibold">{resCounts.equipment}</span>
              </div>
              <div className="flex justify-between px-2.5 py-1.5 rounded bg-app-surface-alt border border-app-border">
                <span className="text-text-secondary">{t.overview.material}</span>
                <span className="font-mono font-semibold">{resCounts.material}</span>
              </div>
              <div className="flex justify-between px-2.5 py-1.5 rounded bg-app-surface-alt border border-app-border">
                <span className="text-text-secondary">{t.overview.fixed}</span>
                <span className="font-mono font-semibold">{resCounts.fixed}</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t.overview.calendarSummary}
            </h3>
            {calendars.map((cal) => {
              const offDays = cal.workingDays
                .map((w, idx) => (w ? null : t.daysShort[idx]))
                .filter(Boolean)
                .join(' / ');
              return (
                <div
                  key={cal.id}
                  className="text-xs p-2.5 rounded-md bg-app-surface-alt border border-app-border space-y-1"
                >
                  <div className="font-semibold text-text-primary">
                    {locale === 'ar' ? cal.nameAr : cal.name}
                  </div>
                  <div className="text-text-muted flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                    <span>
                      {cal.hoursPerDay} {t.overview.hoursPerDay}
                    </span>
                    <span>
                      {t.overview.offDays}: {offDays}
                    </span>
                    <span>
                      {cal.holidays.length} {t.overview.holidaysCount}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* WBS & Activities Seed Preview Table */}
      <div className="rounded-xl border border-app-border bg-app-surface overflow-hidden">
        <div className="px-4 py-3 border-b border-app-border flex items-center justify-between">
          <h2 className="text-sm font-bold text-text-primary">{t.overview.wbsPreviewTitle}</h2>
          <span className="text-xs font-mono text-text-muted tabular-nums">
            {wbsNodes.length} WBS · {activities.length} items
          </span>
        </div>
        <div className="overflow-x-auto max-h-[380px]">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-app-surface-alt sticky top-0 z-10 border-b border-app-border">
              <tr className="text-text-muted font-semibold">
                <th className="py-2 px-3 text-start w-24">{t.overview.colCode}</th>
                <th className="py-2 px-3 text-start">{t.overview.colName}</th>
                <th className="py-2 px-3 text-start w-24">{t.overview.colType}</th>
                <th className="py-2 px-3 text-end w-24">{t.overview.colDuration}</th>
                <th className="py-2 px-3 text-end w-28">{t.overview.colProgress}</th>
                <th className="py-2 px-3 text-start w-44">{t.overview.colCalendar}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {wbsNodes.map((wbs) => {
                const children = activities.filter((a) => a.wbsId === wbs.id);
                return (
                  <WbsPreviewGroup
                    key={wbs.id}
                    wbsCode={wbs.code}
                    wbsName={locale === 'ar' ? wbs.nameAr : wbs.name}
                    childrenActivities={children}
                    locale={locale}
                    calendarMap={calendarMap}
                    t={t}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface WbsPreviewGroupProps {
  wbsCode: string;
  wbsName: string;
  childrenActivities: Array<{
    id: string;
    activityCode: string;
    name: string;
    nameAr: string;
    nodeType: 'task' | 'milestone' | 'loe';
    durationDays: number;
    physicalPercentComplete: number;
    calendarId: string | null;
  }>;
  locale: 'en' | 'ar';
  calendarMap: Map<string, { name: string; nameAr: string }>;
  t: ReturnType<typeof getDictionary>;
}

function WbsPreviewGroup({
  wbsCode,
  wbsName,
  childrenActivities,
  locale,
  calendarMap,
  t,
}: WbsPreviewGroupProps) {
  return (
    <>
      <tr className="bg-brand-soft/60 font-bold text-text-primary">
        <td className="py-2 px-3 font-mono">{wbsCode}</td>
        <td className="py-2 px-3" colSpan={5}>
          {wbsName}
        </td>
      </tr>
      {childrenActivities.map((act) => {
        const cal = act.calendarId ? calendarMap.get(act.calendarId) : undefined;
        return (
          <tr
            key={act.id}
            className="hover:bg-app-surface-alt/80 transition-colors text-text-secondary"
          >
            <td className="py-1.5 px-3 font-mono ps-6 text-text-primary">{act.activityCode}</td>
            <td className="py-1.5 px-3 ps-6">
              {locale === 'ar' ? act.nameAr : act.name}
            </td>
            <td className="py-1.5 px-3">
              {act.nodeType === 'milestone' ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">
                  ◆ {t.overview.typeMilestone}
                </span>
              ) : act.nodeType === 'loe' ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 font-mono font-semibold">
                  LOE
                </span>
              ) : (
                <span className="text-text-muted">{t.overview.typeTask}</span>
              )}
            </td>
            <td className="py-1.5 px-3 text-end font-mono tabular-nums">
              {act.durationDays}
              {t.overview.days}
            </td>
            <td className="py-1.5 px-3 text-end font-mono tabular-nums">
              {act.physicalPercentComplete}%
            </td>
            <td className="py-1.5 px-3 text-text-muted truncate max-w-[180px]">
              {cal ? (locale === 'ar' ? cal.nameAr : cal.name) : t.overview.defaultCal}
            </td>
          </tr>
        );
      })}
    </>
  );
}
