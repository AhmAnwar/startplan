import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Play,
  ShieldAlert,
  X,
} from 'lucide-react';
import { DateTimeInput } from '@/components/common/DateTimeInput';
import { CalendarEngine } from '@/engine/calendar';
import { combineDateTime, parseISODate, formatISODate, splitDateTime } from '@/engine/dateUtils';
import { DEFAULT_DCMA_THRESHOLDS, runDcmaAudit } from '@/engine/dcmaAudit';
import { detectOutOfSequence, summarizeOosCounts } from '@/engine/outOfSequence';
import { buildP6ScheduleLog } from '@/engine/p6ScheduleLog';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { ScheduleLogicMode } from '@/types/domain';
import type { ScheduleComputation } from '@/types/schedule';

interface ScheduleLogMetrics {
  dataDate: string;
  logicMode: ScheduleLogicMode;
  projectFinish: string;
  criticalCount: number;
  negativeFloatCount: number;
  oosCount: number;
  oosActiveActs: number;
  oosTotalActs: number;
  noPredAll: number;
  noSuccAll: number;
  invalidDatesCount: number;
}

interface ScheduleLogResult {
  ranAt: string;
  before: ScheduleLogMetrics;
  after: ScheduleLogMetrics;
  deltaWorkingDays: number;
}

function addCalendarDays(isoDate: string, days: number): string {
  const { date, time } = splitDateTime(isoDate);
  const nextDate = formatISODate(parseISODate(date) + days);
  return time ? combineDateTime(nextDate, time) : nextDate;
}

function addCalendarMonths(isoDate: string, months: number): string {
  const { date, time } = splitDateTime(isoDate);
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1 + months, 1));
  const lastDay = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d ?? 1, lastDay));
  const nextDate = dt.toISOString().slice(0, 10);
  return time ? combineDateTime(nextDate, time) : nextDate;
}

export function ScheduleF9Modal() {
  const {
    locale,
    scheduleF9Open,
    setScheduleF9Open,
    setActiveView,
    setDcmaTab,
    autoSchedule,
    scheduleDirty,
    setAutoSchedule,
    showToast,
  } = useUIStore();
  const {
    project,
    calendars,
    activities,
    dependencies,
    baselines,
    schedule,
    getProjectBundle,
    rescheduleF9,
    recalculateSchedule,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [newDataDate, setNewDataDate] = useState('');
  const [logicMode, setLogicMode] = useState<ScheduleLogicMode>('retained_logic');
  const [log, setLog] = useState<ScheduleLogResult | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (scheduleF9Open && project) {
      setNewDataDate(project.dataDate);
      setLogicMode(project.scheduleLogicMode ?? 'retained_logic');
      setLog(null);
    }
  }, [scheduleF9Open, project?.id]);

  const counts = useMemo(() => {
    let inProgress = 0;
    let completed = 0;
    for (const a of activities) {
      if (a.actualFinish || a.physicalPercentComplete >= 100) completed += 1;
      else if (a.actualStart || a.physicalPercentComplete > 0) inProgress += 1;
    }
    return { inProgress, completed };
  }, [activities]);

  if (!scheduleF9Open || !project) return null;

  const computeMetrics = (
    sched: ScheduleComputation | null,
    dataDate: string,
    mode: ScheduleLogicMode,
    bundleOverride?: ReturnType<typeof getProjectBundle>,
  ): ScheduleLogMetrics => {
    const cal = calendars.find((c) => c.id === project.defaultCalendarId) ?? calendars[0];
    if (!sched?.ok || !cal) {
      return {
        dataDate,
        logicMode: mode,
        projectFinish: '—',
        criticalCount: 0,
        negativeFloatCount: 0,
        oosCount: 0,
        oosActiveActs: 0,
        oosTotalActs: 0,
        noPredAll: 0,
        noSuccAll: 0,
        invalidDatesCount: 0,
      };
    }
    const calEngine = new CalendarEngine(cal);
    const critSet = new Set(sched.criticalActivityIds);
    let negativeFloatCount = 0;
    for (const act of Object.values(sched.activities)) {
      if (act.totalFloat < 0) negativeFloatCount += 1;
    }
    const oosItems = detectOutOfSequence(
      activities,
      dependencies,
      calEngine,
      dataDate,
      critSet,
    );
    const oosSum = summarizeOosCounts(oosItems);
    const oosCount = oosItems.length;

    const bundle = bundleOverride ?? getProjectBundle();
    let invalidDatesCount = 0;
    let noPredAll = 0;
    let noSuccAll = 0;
    if (bundle) {
      const dcma = runDcmaAudit({
        bundle,
        schedule: sched,
        thresholds: DEFAULT_DCMA_THRESHOLDS,
        baselines,
      });
      invalidDatesCount = dcma.checks.find((c) => c.id === 'invalid_dates')?.numerator ?? 0;
      const f9 = buildP6ScheduleLog(bundle, sched);
      noPredAll = f9.withoutPredecessors.all.length;
      noSuccAll = f9.withoutSuccessors.all.length;
    }

    return {
      dataDate,
      logicMode: mode,
      projectFinish: sched.projectFinish,
      criticalCount: sched.criticalActivityIds.length,
      negativeFloatCount,
      oosCount,
      oosActiveActs: oosSum.activeActivities,
      oosTotalActs: oosSum.totalActivities,
      noPredAll,
      noSuccAll,
      invalidDatesCount,
    };
  };

  const handleRun = async () => {
    if (!newDataDate) return;
    setRunning(true);
    try {
      const before = computeMetrics(
        schedule,
        project.dataDate,
        project.scheduleLogicMode ?? 'retained_logic',
      );
      const nextSchedule = await rescheduleF9(newDataDate, logicMode);
      const updatedBundle = getProjectBundle();
      const after = computeMetrics(nextSchedule, newDataDate, logicMode, updatedBundle);

      let deltaWorkingDays = 0;
      const cal = calendars.find((c) => c.id === project.defaultCalendarId) ?? calendars[0];
      if (cal && before.projectFinish !== '—' && after.projectFinish !== '—') {
        const eng = new CalendarEngine(cal);
        deltaWorkingDays = eng.workingDaysDelta(
          parseISODate(before.projectFinish),
          parseISODate(after.projectFinish),
        );
      }

      setLog({
        ranAt: new Date().toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        before,
        after,
        deltaWorkingDays,
      });

      showToast(
        isAr
          ? `تمت إعادة الجدولة بتاريخ بيانات \u2066${newDataDate}\u2069`
          : `Rescheduled to Data Date ${newDataDate}`,
        'success',
      );
    } finally {
      setRunning(false);
    }
  };

  const modeLabel = (m: ScheduleLogicMode) =>
    m === 'retained_logic'
      ? isAr
        ? 'المنطق المحتفظ به'
        : 'Retained Logic'
      : m === 'progress_override'
        ? isAr
          ? 'تجاوز التقدم'
          : 'Progress Override'
        : isAr
          ? 'التواريخ الفعلية'
          : 'Actual Dates';

  const modeDesc = (m: ScheduleLogicMode) =>
    m === 'retained_logic'
      ? isAr
        ? 'الافتراضي في P6: يُبقي العلاقات المنطقية على العمل المتبقي.'
        : 'P6 default: honors unsatisfied predecessors on remaining work.'
      : m === 'progress_override'
        ? isAr
          ? 'يتجاهل العلاقات غير المكتملة ويستكمل من تاريخ البيانات.'
          : 'Bypasses unsatisfied predecessors from Data Date.'
        : isAr
          ? 'يثبّت التواريخ الفعلية كحدود صلبة في المسار الزمني.'
          : 'Treats actual dates as hard boundaries in both passes.';

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
      onClick={() => setScheduleF9Open(false)}
      data-testid="schedule-f9-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3 border-b border-app-border bg-app-surface-alt flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4.5 w-4.5 text-brand" />
            <h2 className="text-sm font-bold text-text-primary">
              {isAr ? 'إعادة جدولة المشروع (Schedule — F9)' : 'Schedule (F9) — Reschedule Project'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setScheduleF9Open(false)}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-text-muted hover:text-text-primary cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
          {/* Data Date Input + Quick Buttons */}
          <div className="space-y-2">
            <label className="block font-bold text-text-primary">
              {isAr ? 'تاريخ البيانات الجديد (New Data Date)' : 'New Data Date'}
            </label>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <DateTimeInput
                testId="f9-data-date-input"
                defaultTime="08:00"
                value={newDataDate}
                onChange={setNewDataDate}
                className="w-auto min-w-[272px] max-w-[340px]"
                inputClassName="h-8 text-xs px-2.5 bg-app-surface-alt"
              />
              <button
                type="button"
                data-testid="f9-dd-today"
                onClick={() => {
                  const { time } = splitDateTime(newDataDate);
                  setNewDataDate(time ? combineDateTime(todayIso, time) : todayIso);
                }}
                className="h-8 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand font-medium cursor-pointer"
              >
                {isAr ? 'اليوم' : 'Today'}
              </button>
              <button
                type="button"
                data-testid="f9-dd-plus-1w"
                onClick={() => setNewDataDate(addCalendarDays(newDataDate || project.dataDate, 7))}
                className="h-8 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand font-medium cursor-pointer"
              >
                {isAr ? '+1 أسبوع' : '+1 Week'}
              </button>
              <button
                type="button"
                data-testid="f9-dd-plus-1m"
                onClick={() => setNewDataDate(addCalendarMonths(newDataDate || project.dataDate, 1))}
                className="h-8 px-2.5 rounded-md border border-app-border bg-app-surface-alt hover:border-brand hover:text-brand font-medium cursor-pointer"
              >
                {isAr ? '+1 شهر' : '+1 Month'}
              </button>
            </div>
            <p className="text-[11px] text-text-muted">
              {isAr ? 'تاريخ البيانات الحالي:' : 'Current Data Date:'}{' '}
              <span dir="ltr" className="font-mono font-semibold text-text-secondary">
                {project.dataDate}
              </span>
            </p>
            {log && log.before.dataDate === log.after.dataDate && (
              <p
                data-testid="f9-dd-unchanged-note"
                className="text-[11px] text-amber-600 dark:text-amber-400 font-medium"
              >
                {isAr
                  ? `لم يتغير تاريخ البيانات عن \u2066${log.after.dataDate}\u2069 — قم بتقديمه إذا كنت تُدخل تحديث فترة جديدة.`
                  : `Data Date unchanged from ${log.after.dataDate} — advance it if entering a new update period.`}
              </p>
            )}
          </div>

          {/* Schedule Logic Mode */}
          <div className="space-y-2">
            <div className="font-bold text-text-primary">
              {isAr ? 'منطق حساب التقدم (Schedule Logic Mode)' : 'Schedule Logic Mode'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              {(['retained_logic', 'progress_override', 'actual_dates'] as ScheduleLogicMode[]).map(
                (m) => {
                  const active = logicMode === m;
                  return (
                    <label
                      key={m}
                      data-testid={`f9-mode-${m}`}
                      className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                        active
                          ? 'border-brand bg-brand-soft/60'
                          : 'border-app-border bg-app-surface-alt hover:border-brand/50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="f9-logic-mode"
                        checked={active}
                        onChange={() => setLogicMode(m)}
                        className="mt-0.5 accent-blue-600 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-text-primary">{modeLabel(m)}</div>
                        <div className="text-[10.5px] leading-snug text-text-muted">{modeDesc(m)}</div>
                      </div>
                    </label>
                  );
                },
              )}
            </div>
          </div>

          {/* Progress Status Note */}
          <div className="rounded-lg border border-app-border bg-app-surface-alt px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-text-secondary">
              {isAr
                ? 'حالة الأنشطة الحالية:'
                : 'Current Progress Snapshot:'}
            </span>
            <div className="flex items-center gap-3 font-mono font-semibold">
              <span className="text-amber-600 dark:text-amber-400">
                {isAr ? `قيد التنفيذ: ${counts.inProgress}` : `In Progress: ${counts.inProgress}`}
              </span>
              <span className="text-positive">
                {isAr ? `مكتمل: ${counts.completed}` : `Completed: ${counts.completed}`}
              </span>
            </div>
          </div>

          {/* Primavera P6 Auto-Schedule Option */}
          <label
            data-testid="auto-schedule-toggle-f9-label"
            className="flex items-start justify-between gap-3 rounded-lg border border-app-border bg-app-surface-alt px-3 py-2.5 cursor-pointer hover:border-brand/50 transition-colors"
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold text-text-primary">
                {isAr ? 'إعادة الجدولة تلقائياً عند التعديل' : 'Auto-Schedule on edits'}
              </div>
              <div className="text-[11px] text-text-muted">
                {isAr
                  ? 'أوقفها لإدخال تحديثات الموقع كاملة قبل ضغط F9.'
                  : 'Turn OFF to enter batch progress updates before pressing F9.'}
              </div>
            </div>
            <input
              type="checkbox"
              data-testid="auto-schedule-toggle-f9"
              checked={autoSchedule}
              onChange={(e) => {
                const next = e.target.checked;
                setAutoSchedule(next);
                if (next && scheduleDirty) {
                  recalculateSchedule();
                  showToast(
                    isAr
                      ? 'تم تفعيل الجدولة التلقائية وإعادة الحساب'
                      : 'Auto-Schedule enabled & schedule recalculated',
                    'success',
                  );
                }
              }}
              className="mt-0.5 h-4 w-4 accent-blue-600 shrink-0 cursor-pointer"
            />
          </label>

          {/* Inline Schedule Log (shown after running F9) */}
          {log && (
            <div
              data-testid="f9-schedule-log"
              className="rounded-xl border border-brand/40 bg-brand-soft/25 p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-text-primary flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-positive shrink-0" />
                  <span>{isAr ? 'سجل الجدولة (Schedule Log)' : 'Schedule Log'}</span>
                </h3>
                <span className="text-[10.5px] font-mono text-text-muted" dir="ltr">
                  {log.ranAt}
                </span>
              </div>

              <div className="divide-y divide-app-border/70 rounded-lg border border-app-border bg-app-surface overflow-hidden">
                {/* Project Finish */}
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-text-secondary font-medium">
                    {isAr ? 'تاريخ نهاية المشروع' : 'Project Finish'}
                  </span>
                  <div className="flex items-center gap-1.5 font-mono text-[11px]" dir="ltr">
                    <span className="text-text-muted">{log.before.projectFinish}</span>
                    <ArrowRight className="h-3 w-3 text-text-muted" />
                    <span className="font-bold text-text-primary">{log.after.projectFinish}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold ${
                        log.deltaWorkingDays > 0
                          ? 'bg-critical-soft text-critical'
                          : log.deltaWorkingDays < 0
                            ? 'bg-emerald-500/15 text-positive'
                            : 'bg-app-surface-alt text-text-muted'
                      }`}
                    >
                      {log.deltaWorkingDays > 0
                        ? `+${log.deltaWorkingDays}d`
                        : `${log.deltaWorkingDays}d`}
                    </span>
                  </div>
                </div>

                {/* Critical Activities */}
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-text-secondary font-medium">
                    {isAr ? 'الأنشطة الحرجة' : 'Critical Activities'}
                  </span>
                  <div className="flex items-center gap-1.5 font-mono text-[11px]" dir="ltr">
                    <span className="text-text-muted">{log.before.criticalCount}</span>
                    <ArrowRight className="h-3 w-3 text-text-muted" />
                    <span className="font-bold text-critical">{log.after.criticalCount}</span>
                  </div>
                </div>

                {/* Negative Float */}
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-text-secondary font-medium">
                    {isAr ? 'الأنشطة ذات السماح السالب' : 'Negative Float Tasks'}
                  </span>
                  <div className="flex items-center gap-1.5 font-mono text-[11px]" dir="ltr">
                    <span className="text-text-muted">{log.before.negativeFloatCount}</span>
                    <ArrowRight className="h-3 w-3 text-text-muted" />
                    <span
                      className={`font-bold ${
                        log.after.negativeFloatCount > 0 ? 'text-critical' : 'text-positive'
                      }`}
                    >
                      {log.after.negativeFloatCount}
                    </span>
                  </div>
                </div>

                {/* Out-of-Sequence */}
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-text-secondary font-medium inline-flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                    <span>{isAr ? 'تعارضات التسلسل (OOS — P6 F9)' : 'Out-of-Sequence (P6 F9)'}</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span
                      dir="ltr"
                      className={`font-mono font-bold ${
                        log.after.oosTotalActs > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-positive'
                      }`}
                    >
                      {log.after.oosTotalActs} {isAr ? 'نشاط' : 'acts'} ({log.after.oosActiveActs} {isAr ? 'نشط' : 'active'})
                    </span>
                    <button
                      type="button"
                      data-testid="f9-jump-oos"
                      onClick={() => {
                        setDcmaTab('oos');
                        setActiveView('dcma');
                        setScheduleF9Open(false);
                      }}
                      className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-brand hover:underline cursor-pointer"
                    >
                      <span>{isAr ? 'عرض' : 'Inspect'}</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {/* Open Ends (All P6 F9) */}
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-text-secondary font-medium">
                    {isAr ? 'نهايات مفتوحة (P6 F9 — الكل)' : 'Open Ends (P6 F9 — All)'}
                  </span>
                  <div className="flex items-center gap-2">
                    <span dir="ltr" className="font-mono text-[11px] font-semibold text-text-primary">
                      {isAr ? 'بدون سابق:' : 'No Pred:'} {log.after.noPredAll} · {isAr ? 'بدون لاحق:' : 'No Succ:'} {log.after.noSuccAll}
                    </span>
                    <button
                      type="button"
                      data-testid="f9-jump-f9log"
                      onClick={() => {
                        setDcmaTab('f9log');
                        setActiveView('dcma');
                        setScheduleF9Open(false);
                      }}
                      className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-brand hover:underline cursor-pointer"
                    >
                      <span>{isAr ? 'سجل P6' : 'P6 Log'}</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {/* Invalid Dates (DCMA #9) */}
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-text-secondary font-medium inline-flex items-center gap-1.5">
                    <ShieldAlert className="h-3.5 w-3.5 text-critical shrink-0" />
                    <span>{isAr ? 'تواريخ غير صالحة (DCMA #9)' : 'Invalid Dates (DCMA #9)'}</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span
                      dir="ltr"
                      className={`font-mono font-bold ${
                        log.after.invalidDatesCount > 0 ? 'text-critical' : 'text-positive'
                      }`}
                    >
                      {log.after.invalidDatesCount}
                    </span>
                    <button
                      type="button"
                      data-testid="f9-jump-dcma"
                      onClick={() => {
                        setDcmaTab('dcma');
                        setActiveView('dcma');
                        setScheduleF9Open(false);
                      }}
                      className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-brand hover:underline cursor-pointer"
                    >
                      <span>{isAr ? 'فحص' : 'Audit'}</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-app-border bg-app-surface-alt flex items-center justify-between gap-2">
          <span className="text-[11px] text-text-muted">
            {isAr ? 'يمكن التراجع عن التغيير عبر Ctrl+Z' : 'Reversible via Undo (Ctrl+Z)'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setScheduleF9Open(false)}
              className="h-8 px-3 rounded-md border border-app-border bg-app-surface text-xs font-medium text-text-primary cursor-pointer"
            >
              {isAr ? 'إغلاق' : 'Close'}
            </button>
            <button
              type="button"
              disabled={running || !newDataDate}
              data-testid="f9-run-schedule-btn"
              onClick={() => void handleRun()}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{running ? '...' : isAr ? 'تنفيذ الجدولة' : 'Schedule'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
