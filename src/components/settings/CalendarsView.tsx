import { useState } from 'react';
import { CalendarDays, Plus, Star, Trash2 } from 'lucide-react';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import { getDictionary } from '@/i18n';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { WorkCalendar } from '@/types/domain';
import { CurrenciesSection } from './CurrenciesSection';

export function CalendarsView() {
  const { locale, showToast } = useUIStore();
  const { project, calendars, schedule, upsertCalendar, deleteCalendar } = useProjectStore();
  const t = getDictionary(locale);
  const isAr = locale === 'ar';

  const [selectedId, setSelectedId] = useState<string>(calendars[0]?.id ?? '');
  const [newHolidayDate, setNewHolidayDate] = useState('');
  const [newHolidayName, setNewHolidayName] = useState('');

  const activeCal = calendars.find((c) => c.id === selectedId) ?? calendars[0];

  if (!project || !activeCal) return null;

  const handleToggleDay = async (idx: number) => {
    const nextDays = [...activeCal.workingDays] as WorkCalendar['workingDays'];
    nextDays[idx] = !nextDays[idx];
    if (!nextDays.some(Boolean)) {
      showToast(
        isAr ? 'يجب أن يحتوي التقويم على يوم عمل واحد على الأقل' : 'At least one working day is required',
        'error',
      );
      return;
    }
    await upsertCalendar({ ...activeCal, workingDays: nextDays });
    showToast(isAr ? 'تم تحديث التقويم وإعادة حساب CPM' : 'Calendar updated & CPM recalculated', 'success');
  };

  const handlePreset = async (preset: WorkCalendar['workingDays']) => {
    await upsertCalendar({ ...activeCal, workingDays: [...preset] as WorkCalendar['workingDays'] });
    showToast(isAr ? 'تم تطبيق نمط العمل وإعادة حساب CPM' : 'Workweek preset applied & CPM recalculated', 'success');
  };

  const handleHoursChange = async (hours: number) => {
    if (!Number.isFinite(hours) || hours < 1 || hours > 24) return;
    await upsertCalendar({ ...activeCal, hoursPerDay: hours });
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHolidayDate) return;
    if (activeCal.holidays.some((h) => h.date === newHolidayDate)) {
      showToast(isAr ? 'هذا التاريخ مضاف بالفعل' : 'Holiday date already exists', 'error');
      return;
    }
    const name = newHolidayName.trim() || (isAr ? 'عطلة رسمية' : 'Official Holiday');
    const nextHolidays = [...activeCal.holidays, { date: newHolidayDate, name, nameAr: name }].sort(
      (a, b) => a.date.localeCompare(b.date),
    );
    await upsertCalendar({ ...activeCal, holidays: nextHolidays });
    setNewHolidayDate('');
    setNewHolidayName('');
    showToast(isAr ? 'تمت إضافة العطلة وإعادة حساب الجدول' : 'Holiday added & schedule recalculated', 'success');
  };

  const handleRemoveHoliday = async (date: string) => {
    const nextHolidays = activeCal.holidays.filter((h) => h.date !== date);
    await upsertCalendar({ ...activeCal, holidays: nextHolidays });
    showToast(isAr ? 'تم حذف العطلة وإعادة حساب الجدول' : 'Holiday removed & schedule recalculated', 'success');
  };

  const handleCreateCalendar = async () => {
    const id = `cal-${Date.now()}`;
    const created: WorkCalendar = {
      id,
      projectId: project.id,
      name: `Custom Calendar ${calendars.length + 1}`,
      nameAr: `تقويم مخصص ${calendars.length + 1}`,
      workingDays: [...CALENDAR_PRESETS.MENA_5DAY],
      hoursPerDay: 8,
      holidays: [],
      isDefault: false,
    };
    await upsertCalendar(created);
    setSelectedId(id);
    showToast(isAr ? 'تم إنشاء تقويم جديد' : 'New calendar created', 'success');
  };

  const handleSetDefault = async () => {
    await upsertCalendar({ ...activeCal, isDefault: true });
    showToast(isAr ? 'تم تعيينه كالتقويم الافتراضي للمشروع' : 'Set as default project calendar', 'success');
  };

  const handleDelete = async () => {
    const res = await deleteCalendar(activeCal.id);
    if (!res.ok) {
      showToast(res.reason ?? 'Cannot delete calendar', 'error');
      return;
    }
    setSelectedId(calendars.find((c) => c.id !== activeCal.id)?.id ?? '');
    showToast(isAr ? 'تم حذف التقويم' : 'Calendar deleted', 'success');
  };

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-brand" />
            <span>{isAr ? 'تقاويم العمل والعطلات الرسمية' : 'Work Calendars & Holidays'}</span>
          </h1>
          <p className="text-xs text-text-muted mt-0.5">
            {isAr
              ? 'أي تعديل على أيام العمل أو العطلات يعيد حساب المسار الحرج (CPM) تلقائيًا.'
              : 'Changes to workweek days or holidays immediately recalculate the CPM schedule.'}
          </p>
        </div>

        {schedule?.ok && (
          <div className="flex items-center gap-2 text-xs px-3 py-2 rounded-lg bg-app-surface border border-app-border">
            <span className="text-text-muted">{isAr ? 'نهاية المشروع:' : 'Project Finish:'}</span>
            <span className="font-mono font-bold text-brand tabular-nums">
              {schedule.projectFinish}
            </span>
            <span className="text-text-muted">·</span>
            <span className="font-mono font-semibold text-text-primary tabular-nums">
              {schedule.projectDurationDays}
              {t.overview.days}
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Calendar List */}
        <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {isAr ? 'التقاويم المتاحة' : 'Project Calendars'}
            </h2>
            <button
              type="button"
              onClick={handleCreateCalendar}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isAr ? 'إضافة' : 'New'}</span>
            </button>
          </div>
          <div className="space-y-2">
            {calendars.map((cal) => {
              const selected = cal.id === activeCal.id;
              return (
                <button
                  key={cal.id}
                  type="button"
                  onClick={() => setSelectedId(cal.id)}
                  className={`w-full text-start p-3 rounded-lg border transition-colors cursor-pointer ${
                    selected
                      ? 'border-brand bg-brand-soft'
                      : 'border-app-border bg-app-surface-alt hover:border-app-border-strong'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-text-primary truncate">
                      {isAr ? cal.nameAr : cal.name}
                    </span>
                    {cal.isDefault && (
                      <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-positive/15 text-positive text-[10px] font-semibold">
                        <Star className="h-3 w-3" />
                        {isAr ? 'افتراضي' : 'Default'}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-text-muted mt-1 tabular-nums">
                    {cal.workingDays.filter(Boolean).length} {isAr ? 'أيام/أسبوع' : 'days/wk'} ·{' '}
                    {cal.hoursPerDay} {t.overview.hoursPerDay} · {cal.holidays.length}{' '}
                    {t.overview.holidaysCount}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Calendar Editor */}
        <div className="lg:col-span-2 rounded-xl border border-app-border bg-app-surface p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-app-border">
            <div>
              <h2 className="text-base font-bold text-text-primary">
                {isAr ? activeCal.nameAr : activeCal.name}
              </h2>
              <p className="text-xs font-mono text-text-muted">{activeCal.id}</p>
            </div>
            <div className="flex items-center gap-2">
              {!activeCal.isDefault && (
                <button
                  type="button"
                  onClick={handleSetDefault}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-app-border bg-app-surface-alt hover:bg-brand-soft text-xs font-medium text-text-primary cursor-pointer"
                >
                  <Star className="h-3.5 w-3.5 text-amber-500" />
                  <span>{isAr ? 'تعيين كافتراضي' : 'Set Default'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleDelete}
                disabled={activeCal.isDefault}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-critical/30 text-critical hover:bg-critical-soft text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{isAr ? 'حذف' : 'Delete'}</span>
              </button>
            </div>
          </div>

          {/* Presets */}
          <div className="space-y-2">
            <span className="text-xs font-semibold text-text-secondary">
              {isAr ? 'أنماط العمل الجاهزة' : 'Workweek Presets'}
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handlePreset(CALENDAR_PRESETS.MENA_5DAY)}
                className="px-3 py-1.5 rounded-md text-xs font-medium border border-app-border bg-app-surface-alt hover:bg-brand-soft hover:border-brand/40 cursor-pointer"
              >
                {isAr ? 'الشرق الأوسط (جمعة-سبت عطلة)' : 'MENA (Fri–Sat off)'}
              </button>
              <button
                type="button"
                onClick={() => handlePreset(CALENDAR_PRESETS.WESTERN_5DAY)}
                className="px-3 py-1.5 rounded-md text-xs font-medium border border-app-border bg-app-surface-alt hover:bg-brand-soft hover:border-brand/40 cursor-pointer"
              >
                {isAr ? 'عالمي (سبت-أحد عطلة)' : 'Standard (Sat–Sun off)'}
              </button>
              <button
                type="button"
                onClick={() => handlePreset(CALENDAR_PRESETS.SITE_6DAY_FRI_OFF)}
                className="px-3 py-1.5 rounded-md text-xs font-medium border border-app-border bg-app-surface-alt hover:bg-brand-soft hover:border-brand/40 cursor-pointer"
              >
                {isAr ? '6 أيام عمل (جمعة عطلة)' : '6-Day Site (Fri off)'}
              </button>
              <button
                type="button"
                onClick={() => handlePreset(CALENDAR_PRESETS.CONTINUOUS_7DAY)}
                className="px-3 py-1.5 rounded-md text-xs font-medium border border-app-border bg-app-surface-alt hover:bg-brand-soft hover:border-brand/40 cursor-pointer"
              >
                {isAr ? '7 أيام متواصلة' : '7-Day Continuous'}
              </button>
            </div>
          </div>

          {/* Weekly Day Toggles + Hours */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div className="md:col-span-2 space-y-2">
              <span className="text-xs font-semibold text-text-secondary">
                {isAr ? 'أيام العمل الأسبوعية' : 'Weekly Working Days'}
              </span>
              <div className="grid grid-cols-7 gap-1.5">
                {activeCal.workingDays.map((isWork, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleToggleDay(idx)}
                    className={`py-2 rounded-md text-xs font-semibold border transition-colors cursor-pointer ${
                      isWork
                        ? 'bg-brand text-white border-brand'
                        : 'bg-app-canvas text-text-muted border-app-border line-through'
                    }`}
                  >
                    {t.daysShort[idx]}
                  </button>
                ))}
              </div>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-text-secondary">
                {isAr ? 'ساعات العمل اليومية' : 'Hours per Day'}
              </span>
              <input
                type="number"
                min={1}
                max={24}
                value={activeCal.hoursPerDay}
                onChange={(e) => handleHoursChange(Number(e.target.value))}
                className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt text-sm font-mono text-text-primary"
              />
            </label>
          </div>

          {/* Holidays Manager */}
          <div className="space-y-3 pt-2 border-t border-app-border">
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {isAr ? 'العطلات الرسمية والمناسبات' : 'Public & Official Holidays'}
            </h3>
            <form onSubmit={handleAddHoliday} className="flex flex-wrap gap-2">
              <input
                type="date"
                required
                value={newHolidayDate}
                onChange={(e) => setNewHolidayDate(e.target.value)}
                className="h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt text-sm font-mono"
              />
              <input
                type="text"
                placeholder={isAr ? 'اسم العطلة (اختياري)' : 'Holiday name (optional)'}
                value={newHolidayName}
                onChange={(e) => setNewHolidayName(e.target.value)}
                className="flex-1 min-w-[180px] h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt text-sm"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-brand hover:bg-brand-hover text-white text-sm font-semibold cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>{isAr ? 'إضافة عطلة' : 'Add Holiday'}</span>
              </button>
            </form>

            <div className="max-h-56 overflow-y-auto divide-y divide-app-border rounded-lg border border-app-border">
              {activeCal.holidays.length === 0 ? (
                <div className="p-4 text-center text-xs text-text-muted">
                  {isAr ? 'لا توجد عطلات مضافة لهذا التقويم' : 'No holidays configured for this calendar'}
                </div>
              ) : (
                activeCal.holidays.map((h) => (
                  <div
                    key={h.date}
                    className="flex items-center justify-between px-3 py-2 text-xs bg-app-surface-alt/50"
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold text-text-primary tabular-nums">
                        {h.date}
                      </span>
                      <span className="text-text-secondary">
                        {isAr ? h.nameAr ?? h.name : h.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveHoliday(h.date)}
                      className="text-text-muted hover:text-critical cursor-pointer p-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      <CurrenciesSection />
    </div>
  );
}
