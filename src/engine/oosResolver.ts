/**
 * Pure Out-of-Sequence (OOS) Resolution Engine & Audit Change Log Exporter (StartPlan v3.5).
 *
 * Strictly enforces consultant-grade planning rules:
 * - NEVER recommends automatic negative Lags (Lag >= 0 always, DCMA #2 compliance)
 * - Guards against circular dependencies (cycle check before enabling reverse_link)
 * - Flags open ends created by link removal (DCMA #1 warning)
 * - Prevents duplicate (predecessorId, successorId) relationships
 *
 * Zero React / Dexie / DOM imports.
 */

import * as XLSX from 'xlsx';
import type { Activity, Dependency, DependencyType, WorkCalendar } from '@/types/domain';
import { CalendarEngine, buildCalendarMap } from './calendar';
import { detectCycle } from './cpm';
import { parseISODate } from './dateUtils';
import type { OutOfSequenceItem } from './outOfSequence';

export type OOSFsStrategy = 'ss_actual_lag' | 'ss_zero_lag';

export type OOSResolutionActionKind =
  | 'convert_link'
  | 'adjust_lag'
  | 'reverse_link'
  | 'remove_link';

export interface OOSResolutionOption {
  id: string;
  kind: OOSResolutionActionKind;
  dependencyId: string;
  predecessorId: string;
  successorId: string;
  type?: DependencyType;
  /** Strictly >= 0 for all link modifications */
  lagDays?: number;
  labelEn: string;
  labelAr: string;
  reasonEn: string;
  reasonAr: string;
  recommended: boolean;
  disabled?: boolean;
  disabledReasonEn?: string;
  disabledReasonAr?: string;
  createsOpenEnd?: boolean;
  isDuplicate?: boolean;
}

export interface OOSResolutionPlan {
  item: OutOfSequenceItem;
  options: OOSResolutionOption[];
  recommendedOptionId: string;
}

export interface OOSResolutionSelection {
  dependencyId: string;
  option: OOSResolutionOption;
}

export interface OOSResolutionLogEntry {
  id: string;
  dependencyId: string;
  predCode: string;
  succCode: string;
  before: string;
  after: string;
  action: OOSResolutionActionKind;
  reasonEn: string;
  reasonAr: string;
  timestamp: string;
}

export interface BuildOOSPlansOptions {
  defaultFsStrategy?: OOSFsStrategy;
  defaultCalendarId?: string;
}

function fmtLink(type: DependencyType, lagDays: number): string {
  const lag = Math.round(lagDays);
  if (lag === 0) return `${type} +0d`;
  return `${type} ${lag > 0 ? `+${lag}d` : `${lag}d`}`;
}

function safeNonNegLag(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.round(val));
}

function isNoOpLinkChange(dep: Dependency, opt: OOSResolutionOption): boolean {
  if (opt.kind === 'remove_link') return false;
  const nextPred = opt.kind === 'reverse_link' ? dep.successorId : dep.predecessorId;
  const nextSucc = opt.kind === 'reverse_link' ? dep.predecessorId : dep.successorId;
  const nextType: DependencyType = opt.type ?? dep.type;
  const nextLag = safeNonNegLag(opt.lagDays ?? 0);
  return (
    nextPred === dep.predecessorId &&
    nextSucc === dep.successorId &&
    nextType === dep.type &&
    nextLag === Math.round(dep.lagDays)
  );
}

function safeParseISODate(iso: string | undefined): number | null {
  if (!iso) return null;
  try {
    return parseISODate(iso);
  } catch {
    return null;
  }
}

function resolveCalendar(
  act: Activity | undefined,
  calMap: Map<string, CalendarEngine>,
  defaultCal: CalendarEngine,
): CalendarEngine {
  if (act?.calendarId && calMap.has(act.calendarId)) return calMap.get(act.calendarId)!;
  return defaultCal;
}

function wouldCreateOpenEnd(
  dep: Dependency,
  allActivities: readonly Activity[],
  allDeps: readonly Dependency[],
): boolean {
  const actMap = new Map(allActivities.map((a) => [a.id, a]));
  const pred = actMap.get(dep.predecessorId);
  const succ = actMap.get(dep.successorId);
  if (!pred || !succ) return false;

  const remainingOutPred = allDeps.filter(
    (d) => d.id !== dep.id && d.predecessorId === dep.predecessorId,
  ).length;
  const remainingInSucc = allDeps.filter(
    (d) => d.id !== dep.id && d.successorId === dep.successorId,
  ).length;

  const predIsFinishMilestone = pred.nodeType === 'milestone' && pred.milestoneType === 'finish';
  const succIsStartMilestone = succ.nodeType === 'milestone' && succ.milestoneType === 'start';

  const predOpens = remainingOutPred === 0 && !predIsFinishMilestone;
  const succOpens = remainingInSucc === 0 && !succIsStartMilestone;
  return predOpens || succOpens;
}

function canReverseSafely(
  dep: Dependency,
  allActivities: readonly Activity[],
  allDeps: readonly Dependency[],
): { safe: boolean; isDuplicate: boolean; isCycle: boolean } {
  const isDuplicate = allDeps.some(
    (d) =>
      d.id !== dep.id &&
      d.predecessorId === dep.successorId &&
      d.successorId === dep.predecessorId,
  );
  if (isDuplicate) return { safe: false, isDuplicate: true, isCycle: false };

  const swappedDeps = allDeps.map((d) =>
    d.id === dep.id
      ? { ...d, predecessorId: dep.successorId, successorId: dep.predecessorId }
      : d,
  );
  const cycleErr = detectCycle([...allActivities], swappedDeps);
  if (cycleErr) return { safe: false, isDuplicate: false, isCycle: true };
  return { safe: true, isDuplicate: false, isCycle: false };
}

/**
 * Generates safe, consultant-grade resolution options for each Out-of-Sequence link.
 * Strictly prohibits negative lags (`lagDays >= 0`).
 */
export function buildOOSResolutionPlans(
  items: readonly OutOfSequenceItem[],
  activities: readonly Activity[],
  dependencies: readonly Dependency[],
  calendars: readonly WorkCalendar[],
  opts: BuildOOSPlansOptions = {},
): OOSResolutionPlan[] {
  const strategy: OOSFsStrategy = opts.defaultFsStrategy ?? 'ss_actual_lag';
  const calMap = buildCalendarMap([...calendars]);
  const defaultCal =
    (opts.defaultCalendarId ? calMap.get(opts.defaultCalendarId) : undefined) ??
    calMap.values().next().value;
  if (!defaultCal) return [];

  const actMap = new Map(activities.map((a) => [a.id, a]));
  const depMap = new Map(dependencies.map((d) => [d.id, d]));

  const plans: OOSResolutionPlan[] = [];

  for (const item of items) {
    const dep = depMap.get(item.dependencyId);
    const pred = actMap.get(item.predecessorId);
    const succ = actMap.get(item.successorId);
    if (!dep || !pred || !succ) continue;

    const cal = resolveCalendar(pred, calMap, defaultCal);
    const options: OOSResolutionOption[] = [];
    const openEndIfRemoved = wouldCreateOpenEnd(dep, activities, dependencies);
    const reverseCheck = canReverseSafely(dep, activities, dependencies);

    const hasBothAS = Boolean(pred.actualStart && succ.actualStart);
    const hasBothAF = Boolean(pred.actualFinish && succ.actualFinish);
    const predAS = safeParseISODate(pred.actualStart);
    const succAS = safeParseISODate(succ.actualStart);
    const predAF = safeParseISODate(pred.actualFinish);
    const succAF = safeParseISODate(succ.actualFinish);

    const actualStartLag =
      predAS !== null && succAS !== null && succAS >= predAS
        ? safeNonNegLag(cal.workingDaysDelta(predAS, succAS))
        : null;
    const actualFinishLag =
      predAF !== null && succAF !== null && succAF >= predAF
        ? safeNonNegLag(cal.workingDaysDelta(predAF, succAF))
        : null;

    const makeRemoveOption = (recommended: boolean, reasonEn?: string, reasonAr?: string): OOSResolutionOption => ({
      id: `${dep.id}:remove`,
      kind: 'remove_link',
      dependencyId: dep.id,
      predecessorId: dep.predecessorId,
      successorId: dep.successorId,
      labelEn: openEndIfRemoved ? 'Remove link (Open End!)' : 'Remove link',
      labelAr: openEndIfRemoved ? 'حذف العلاقة (نهاية مفتوحة!)' : 'حذف العلاقة',
      reasonEn:
        reasonEn ??
        (openEndIfRemoved
          ? 'Removes the out-of-sequence link, but creates a DCMA #1 open end.'
          : 'Removes the out-of-sequence relationship safely (no open end created).'),
      reasonAr:
        reasonAr ??
        (openEndIfRemoved
          ? 'يحذف العلاقة المتعارضة ولكن يُنشئ نشاطاً بدون سابق/لاحق (DCMA #1).'
          : 'يحذف العلاقة المتعارضة بأمان دون إنشاء نهاية مفتوحة.'),
      recommended,
      createsOpenEnd: openEndIfRemoved,
    });

    const makeReverseOption = (
      type: 'SS' | 'FS',
      recommended: boolean,
      reasonEn: string,
      reasonAr: string,
    ): OOSResolutionOption => ({
      id: `${dep.id}:reverse:${type}`,
      kind: 'reverse_link',
      dependencyId: dep.id,
      predecessorId: dep.successorId,
      successorId: dep.predecessorId,
      type,
      lagDays: 0,
      labelEn: `Reverse → ${succ.activityCode} (${type} +0d) ${pred.activityCode}`,
      labelAr: `عكس الاتجاه → ${succ.activityCode} (${type} +0d) ${pred.activityCode}`,
      reasonEn: reverseCheck.safe
        ? reasonEn
        : reverseCheck.isDuplicate
          ? `Disabled: ${succ.activityCode} → ${pred.activityCode} already exists.`
          : 'Disabled: reversing this link would introduce a circular dependency.',
      reasonAr: reverseCheck.safe
        ? reasonAr
        : reverseCheck.isDuplicate
          ? `معطّل: توجد بالفعل علاقة ${succ.activityCode} → ${pred.activityCode}.`
          : 'معطّل: عكس اتجاه هذه العلاقة سيُنشئ حلقة دائرية.',
      recommended: recommended && reverseCheck.safe,
      disabled: !reverseCheck.safe,
      disabledReasonEn: reverseCheck.isDuplicate
        ? 'Duplicate relationship already exists'
        : reverseCheck.isCycle
          ? 'Creates circular dependency (cycle)'
          : undefined,
      disabledReasonAr: reverseCheck.isDuplicate
        ? 'توجد علاقة مطابقة بالفعل'
        : reverseCheck.isCycle
          ? 'يُنشئ حلقة منطقية دائرية'
          : undefined,
      isDuplicate: reverseCheck.isDuplicate,
    });

    if (dep.type === 'FS') {
      if (item.predecessorStatus === 'not_started') {
        // Pred not started while succ already started/completed
        const preferRemove = !openEndIfRemoved || !reverseCheck.safe;
        options.push(
          makeReverseOption(
            'SS',
            !preferRemove,
            'Work started in opposite order; reversing to SS +0d matches field execution.',
            'بدأ التنفيذ بالترتيب العكسي؛ عكس العلاقة إلى SS +0d يطابق الواقع.',
          ),
        );
        options.push(
          makeReverseOption(
            'FS',
            false,
            'Reverses direction as FS +0d when predecessor genuinely depends on successor completion.',
            'يعكس الاتجاه إلى FS +0d إذا كان السابق يعتمد فعلياً على انتهاء اللاحق.',
          ),
        );
        options.push(makeRemoveOption(preferRemove));
      } else if (hasBothAS && succAS !== null && predAS !== null && succAS < predAS) {
        // Successor actually started BEFORE predecessor started! Never emit negative lag.
        options.push(
          makeReverseOption(
            'SS',
            reverseCheck.safe,
            `Successor started (${succ.actualStart}) before Predecessor (${pred.actualStart}); reverse to SS +0d (no negative lag).`,
            `بدأ اللاحق (${succ.actualStart}) قبل السابق (${pred.actualStart})؛ اعكس العلاقة إلى SS +0d دون تأخير سالب.`,
          ),
        );
        options.push(
          makeRemoveOption(
            !reverseCheck.safe,
            'Successor started earlier than Predecessor; remove link because reversal is unsafe.',
            'بدأ اللاحق قبل السابق؛ يُنصح بحذف العلاقة لأن العكس غير آمن.',
          ),
        );
      } else {
        // Standard FS overlap (pred in_progress or completed, succ started on/after pred.AS)
        const lag = actualStartLag ?? 0;
        const recActual = strategy === 'ss_actual_lag';
        options.push({
          id: `${dep.id}:convert:SS:${lag}`,
          kind: 'convert_link',
          dependencyId: dep.id,
          predecessorId: dep.predecessorId,
          successorId: dep.successorId,
          type: 'SS',
          lagDays: lag,
          labelEn: `Convert → SS +${lag}d`,
          labelAr: `تحويل إلى SS +${lag}ي`,
          reasonEn:
            actualStartLag !== null
              ? `Reflects actual start offset between ${pred.actualStart} and ${succ.actualStart} (non-negative lag).`
              : 'Converts overlapping FS link to concurrent SS +0d.',
          reasonAr:
            actualStartLag !== null
              ? `يعكس الفارق الفعلي بين بداية السابق (${pred.actualStart}) واللاحق (${succ.actualStart}) دون تأخير سالب.`
              : 'يحول العلاقة المتداخلة إلى SS +0ي متزامنة.',
          recommended: recActual || lag === 0,
        });
        if (lag > 0) {
          options.push({
            id: `${dep.id}:convert:SS:0`,
            kind: 'convert_link',
            dependencyId: dep.id,
            predecessorId: dep.predecessorId,
            successorId: dep.successorId,
            type: 'SS',
            lagDays: 0,
            labelEn: 'Convert → SS +0d',
            labelAr: 'تحويل إلى SS +0ي',
            reasonEn: 'Clean concurrent SS relationship with zero lag (DCMA #2 friendly).',
            reasonAr: 'علاقة SS متزامنة بدون تأخير (متوافقة مع معيار DCMA #2).',
            recommended: !recActual,
          });
        }
        if (item.successorStatus === 'completed' || item.predecessorStatus === 'in_progress') {
          options.push({
            id: `${dep.id}:convert:FF:0`,
            kind: 'convert_link',
            dependencyId: dep.id,
            predecessorId: dep.predecessorId,
            successorId: dep.successorId,
            type: 'FF',
            lagDays: 0,
            labelEn: 'Convert → FF +0d',
            labelAr: 'تحويل إلى FF +0ي',
            reasonEn: 'Links completion dates when successor finishes alongside predecessor.',
            reasonAr: 'يربط تاريخي الانتهاء عندما ينتهي اللاحق بالتزامن مع السابق.',
            recommended: false,
          });
        }
        options.push(makeRemoveOption(false));
      }
    } else if (dep.type === 'SS') {
      const targetLag = actualStartLag ?? 0;
      const isSameLink = targetLag === Math.round(dep.lagDays);
      if (
        (hasBothAS && succAS !== null && predAS !== null && succAS < predAS) ||
        isSameLink
      ) {
        options.push(
          makeReverseOption(
            'SS',
            reverseCheck.safe,
            hasBothAS && succAS !== null && predAS !== null && succAS < predAS
              ? `Successor started (${succ.actualStart}) before Predecessor (${pred.actualStart}); reverse to SS +0d (no negative lag).`
              : `Link is already ${fmtLink(dep.type, dep.lagDays)}; reverse to SS +0d to match actual sequence (no negative lag).`,
            hasBothAS && succAS !== null && predAS !== null && succAS < predAS
              ? `بدأ اللاحق (${succ.actualStart}) قبل السابق (${pred.actualStart})؛ اعكس إلى SS +0ي دون تأخير سالب.`
              : `العلاقة مضبوطة بالفعل على ${fmtLink(dep.type, dep.lagDays)}؛ اعكس الاتجاه إلى SS +0ي لمطابقة التسلسل الفعلي.`,
          ),
        );
        options.push(
          makeRemoveOption(
            !reverseCheck.safe,
            !reverseCheck.safe
              ? `Link is already ${fmtLink(dep.type, dep.lagDays)} and reversal is unsafe; remove link${openEndIfRemoved ? ' (creates DCMA #1 open end).' : '.'}`
              : undefined,
            !reverseCheck.safe
              ? `العلاقة مضبوطة بالفعل على ${fmtLink(dep.type, dep.lagDays)} والعكس غير آمن؛ احذف العلاقة${openEndIfRemoved ? ' (تُنشئ نهاية مفتوحة DCMA #1).' : '.'}`
              : undefined,
          ),
        );
      } else {
        options.push({
          id: `${dep.id}:adjust:SS:${targetLag}`,
          kind: 'adjust_lag',
          dependencyId: dep.id,
          predecessorId: dep.predecessorId,
          successorId: dep.successorId,
          type: 'SS',
          lagDays: targetLag,
          labelEn: `Adjust Lag → SS +${targetLag}d`,
          labelAr: `تعديل التأخير إلى SS +${targetLag}ي`,
          reasonEn: `Matches actual start offset (${targetLag}d, clamped ≥ 0).`,
          reasonAr: `يطابق الفارق الفعلي بين البدايتين (${targetLag}ي، بدون سالب).`,
          recommended: true,
        });
        options.push(makeRemoveOption(false));
      }
    } else if (dep.type === 'FF') {
      if (
        hasBothAF &&
        actualFinishLag !== null &&
        actualFinishLag !== Math.round(dep.lagDays)
      ) {
        options.push({
          id: `${dep.id}:adjust:FF:${actualFinishLag}`,
          kind: 'adjust_lag',
          dependencyId: dep.id,
          predecessorId: dep.predecessorId,
          successorId: dep.successorId,
          type: 'FF',
          lagDays: actualFinishLag,
          labelEn: `Adjust Lag → FF +${actualFinishLag}d`,
          labelAr: `تعديل التأخير إلى FF +${actualFinishLag}ي`,
          reasonEn: `Matches actual finish offset (${actualFinishLag}d, clamped ≥ 0).`,
          reasonAr: `يطابق الفارق الفعلي بين النهايتين (${actualFinishLag}ي، بدون سالب).`,
          recommended: true,
        });
      }
      if (actualStartLag !== null) {
        options.push({
          id: `${dep.id}:convert:SS:${actualStartLag}`,
          kind: 'convert_link',
          dependencyId: dep.id,
          predecessorId: dep.predecessorId,
          successorId: dep.successorId,
          type: 'SS',
          lagDays: actualStartLag,
          labelEn: `Convert → SS +${actualStartLag}d`,
          labelAr: `تحويل إلى SS +${actualStartLag}ي`,
          reasonEn: 'Replaces violated FF link with observed concurrent SS offset (≥ 0).',
          reasonAr: 'يستبدل علاقة FF المتعارضة بعلاقة SS متزامنة فعلية (≥ 0).',
          recommended: options.length === 0,
        });
      }
      const hasEffectiveChange = options.some((o) => !isNoOpLinkChange(dep, o) && !o.disabled);
      if (!hasEffectiveChange) {
        options.push(
          makeReverseOption(
            'SS',
            reverseCheck.safe,
            `Link is already ${fmtLink(dep.type, dep.lagDays)} with no valid non-negative lag change; reverse to SS +0d.`,
            `العلاقة مضبوطة بالفعل على ${fmtLink(dep.type, dep.lagDays)} ولا يوجد تعديل تأخير غير سالب فعّال؛ اعكس إلى SS +0ي.`,
          ),
        );
      }
      const anyRec = options.some((o) => o.recommended && !o.disabled);
      options.push(makeRemoveOption(!anyRec));
    } else {
      // SF
      if (dep.lagDays > 0) {
        options.push({
          id: `${dep.id}:adjust:SF:0`,
          kind: 'adjust_lag',
          dependencyId: dep.id,
          predecessorId: dep.predecessorId,
          successorId: dep.successorId,
          type: 'SF',
          lagDays: 0,
          labelEn: 'Adjust Lag → SF +0d',
          labelAr: 'تعديل التأخير إلى SF +0ي',
          reasonEn: 'Reduces SF lag to zero (non-negative).',
          reasonAr: 'يخفض تأخير SF إلى صفر (دون سالب).',
          recommended: true,
        });
        options.push(makeRemoveOption(false));
      } else {
        options.push(
          makeReverseOption(
            'SS',
            reverseCheck.safe,
            `Link is already ${fmtLink(dep.type, dep.lagDays)}; reverse to SS +0d to match field sequence.`,
            `العلاقة مضبوطة بالفعل على ${fmtLink(dep.type, dep.lagDays)}؛ اعكس إلى SS +0ي لمطابقة الواقع.`,
          ),
        );
        options.push(makeRemoveOption(!reverseCheck.safe));
      }
    }

    // Never emit any no-op option where type, direction, and lag remain identical
    const effectiveOptions = options.filter((o) => !isNoOpLinkChange(dep, o));
    if (effectiveOptions.length === 0) {
      effectiveOptions.push(makeRemoveOption(true));
    }

    // Guarantee exactly one enabled recommended option when possible
    let rec = effectiveOptions.find((o) => o.recommended && !o.disabled);
    if (!rec) {
      rec = effectiveOptions.find((o) => !o.disabled) ?? effectiveOptions[0]!;
      for (const o of effectiveOptions) o.recommended = o.id === rec.id;
    } else {
      for (const o of effectiveOptions) o.recommended = o.id === rec.id;
    }

    plans.push({
      item,
      options: effectiveOptions,
      recommendedOptionId: rec.id,
    });
  }

  return plans;
}

export interface ApplyOOSResolutionsResult {
  updatedDependencies: Dependency[];
  modifiedDeps: Dependency[];
  removedIds: string[];
  logEntries: OOSResolutionLogEntry[];
}

/**
 * Applies chosen OOS resolutions atomically in a single pure pass.
 * Strictly clamps any modified lagDays to >= 0 and skips disabled options.
 */
export function applyOOSResolutions(
  activities: readonly Activity[],
  dependencies: readonly Dependency[],
  selections: readonly OOSResolutionSelection[],
  timestamp = new Date().toISOString(),
): ApplyOOSResolutionsResult {
  const actMap = new Map(activities.map((a) => [a.id, a]));
  const selMap = new Map<string, OOSResolutionOption>();
  for (const sel of selections) {
    if (!sel.option.disabled) selMap.set(sel.dependencyId, sel.option);
  }

  const updatedDependencies: Dependency[] = [];
  const modifiedDeps: Dependency[] = [];
  const removedIds: string[] = [];
  const logEntries: OOSResolutionLogEntry[] = [];

  for (const dep of dependencies) {
    const opt = selMap.get(dep.id);
    if (!opt) {
      updatedDependencies.push(dep);
      continue;
    }

    const pred = actMap.get(dep.predecessorId);
    const succ = actMap.get(dep.successorId);
    const before = fmtLink(dep.type, dep.lagDays);

    if (opt.kind === 'remove_link') {
      removedIds.push(dep.id);
      logEntries.push({
        id: `ooslog-${dep.id}-${Date.now()}-${logEntries.length}`,
        dependencyId: dep.id,
        predCode: pred?.activityCode ?? dep.predecessorId,
        succCode: succ?.activityCode ?? dep.successorId,
        before,
        after: 'REMOVED',
        action: opt.kind,
        reasonEn: opt.reasonEn,
        reasonAr: opt.reasonAr,
        timestamp,
      });
      continue;
    }

    const safeLag = safeNonNegLag(opt.lagDays ?? 0);
    const nextType: DependencyType = opt.type ?? dep.type;

    if (opt.kind === 'reverse_link') {
      const nextDep: Dependency = {
        ...dep,
        predecessorId: dep.successorId,
        successorId: dep.predecessorId,
        type: nextType,
        lagDays: safeLag,
      };
      updatedDependencies.push(nextDep);
      modifiedDeps.push(nextDep);
      logEntries.push({
        id: `ooslog-${dep.id}-${Date.now()}-${logEntries.length}`,
        dependencyId: dep.id,
        predCode: pred?.activityCode ?? dep.predecessorId,
        succCode: succ?.activityCode ?? dep.successorId,
        before,
        after: `REVERSED (${fmtLink(nextType, safeLag)})`,
        action: opt.kind,
        reasonEn: opt.reasonEn,
        reasonAr: opt.reasonAr,
        timestamp,
      });
      continue;
    }

    // convert_link or adjust_lag — strictly skip no-ops (no fake Change Log entries!)
    if (isNoOpLinkChange(dep, opt)) {
      updatedDependencies.push(dep);
      continue;
    }
    const nextDep: Dependency = {
      ...dep,
      type: nextType,
      lagDays: safeLag,
    };
    updatedDependencies.push(nextDep);
    modifiedDeps.push(nextDep);
    logEntries.push({
      id: `ooslog-${dep.id}-${Date.now()}-${logEntries.length}`,
      dependencyId: dep.id,
      predCode: pred?.activityCode ?? dep.predecessorId,
      succCode: succ?.activityCode ?? dep.successorId,
      before,
      after: fmtLink(nextType, safeLag),
      action: opt.kind,
      reasonEn: opt.reasonEn,
      reasonAr: opt.reasonAr,
      timestamp,
    });
  }

  return { updatedDependencies, modifiedDeps, removedIds, logEntries };
}

/**
 * Exports the session OOS Resolution audit trail to `StartPlan_OOS_Resolution_Log.xlsx`.
 */
export function exportOOSResolutionLog(
  entries: readonly OOSResolutionLogEntry[],
  locale: 'en' | 'ar' = 'en',
): Uint8Array {
  const headers = [
    'Predecessor',
    'Successor',
    'Before',
    'After',
    'Action',
    'Rationale',
    'Applied At',
  ];
  const rows = entries.map((e) => [
    e.predCode,
    e.succCode,
    e.before,
    e.after,
    e.action,
    locale === 'ar' ? e.reasonAr : e.reasonEn,
    e.timestamp,
  ]);
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws['!cols'] = [
    { wch: 16 },
    { wch: 16 },
    { wch: 12 },
    { wch: 20 },
    { wch: 15 },
    { wch: 52 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'OOS Resolution Log');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(buf);
}
