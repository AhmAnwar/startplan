/**
 * Pure TypeScript Primavera P6 (.xer) Parser & Serializer.
 *
 * Supports:
 * - Standard tab-delimited %T / %F / %R / %E blocks & ERMHDR header
 * - Full P6 `clndr_data` S-expression codec for DaysOfWeek (1=Sun..7=Sat) & Exceptions (holidays vs work overrides)
 * - Mapping for CURRTYPE, PROJECT, CALENDAR, PROJWBS, TASK, TASKPRED, RSRC, RSRCRATE, TASKRSRC
 * - Real-world P6 quirks: EPS parent_wbs_id -> root, external pred_task_id diagnostics,
 *   TASKRSRC target_cost/act_reg_cost/remain_cost overrides when RSRCRATE is 0.
 *
 * Zero React/Dexie/DOM imports.
 */

import type {
  Activity,
  Baseline,
  Dependency,
  DependencyType,
  ExchangeRate,
  HolidayException,
  Project,
  Resource,
  ResourceAssignment,
  ResourceType,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import {
  constraintRequiresDate,
  normalizeConstraintType,
  toXerConstraintCode,
} from '@/utils/constraints';
import {
  getActivityDurationType,
  getActivityP6Type,
  isMilestoneType,
  normalizeActivityType,
  normalizeDurationType,
} from '@/utils/activityTypes';
import { normalizePercentCompleteType } from '@/utils/activityDetails';
import type { ActivityCodeType, ActivityCodeValue } from '@/types/codes';
import type { ActivityStep } from '@/types/steps';
import type { ImportDiagnostic, ImportResult, ProjectBundle } from '@/types/io';
import type { ScheduleResult } from '@/types/schedule';
import { combineDateTime, extractISODate, formatISODate, parseISODate, splitDateTime } from './dateUtils';

// Excel/P6 serial date epoch: 1899-12-30 (epoch day -25569 relative to 1970-01-01)
const EXCEL_EPOCH_OFFSET = -25569;

function excelSerialToISO(serial: number): string {
  return formatISODate(Math.round(serial) + EXCEL_EPOCH_OFFSET);
}

function isoToExcelSerial(iso: string): number {
  return parseISODate(iso) - EXCEL_EPOCH_OFFSET;
}

function parseXerDate(value: string | undefined, defaultTime?: string): string | undefined {
  if (!value || !value.trim()) return undefined;
  const trimmed = value.trim();
  try {
    const parts = splitDateTime(trimmed);
    if (parts.date) {
      // Preserve explicit custom HH:mm timestamps while keeping default 08:00/16:00 as clean YYYY-MM-DD
      if (parts.time && (!defaultTime || parts.time !== defaultTime)) {
        return combineDateTime(parts.date, parts.time);
      }
      return parts.date;
    }
    return extractISODate(trimmed);
  } catch {
    return undefined;
  }
}

function formatXerDateTime(value: string | undefined, defaultTime: string): string {
  if (!value || !value.trim()) return '';
  const parts = splitDateTime(value);
  if (!parts.date) return '';
  return combineDateTime(parts.date, parts.time || undefined, defaultTime);
}

function toNum(value: string | undefined, fallback = 0): number {
  if (!value || !value.trim()) return fallback;
  const n = Number(value.trim());
  return Number.isFinite(n) ? n : fallback;
}

function cleanField(value: string | undefined): string {
  return (value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}

/**
 * Parse Primavera P6 `clndr_data` S-expression for weekly working days and non-working holiday exceptions.
 */
export function parseP6CalendarData(clndrData: string | undefined): {
  workingDays: [boolean, boolean, boolean, boolean, boolean, boolean, boolean];
  holidays: HolidayException[];
} {
  // Default Sun-Thu (MENA) if clndr_data absent
  const workingDays: [boolean, boolean, boolean, boolean, boolean, boolean, boolean] = [
    true, true, true, true, true, false, false,
  ];
  const holidays: HolidayException[] = [];
  if (!clndrData || !clndrData.includes('CalendarData')) {
    return { workingDays, holidays };
  }

  // Extract DaysOfWeek blocks: (0||1()((0||0(s|08:00|f|16:00)()))) vs (0||6()())
  const dowSectionMatch = /\(0\|\|DaysOfWeek\(\)\(([\s\S]*?)\)\)\s*\(0\|\|VIEW/.exec(clndrData);
  const dowSource = dowSectionMatch?.[1] ?? clndrData;
  for (let p6Day = 1; p6Day <= 7; p6Day++) {
    const dayPattern = new RegExp(`\\(0\\|\\|${p6Day}\\(\\)\\(([^)]*)\\)`);
    const match = dayPattern.exec(dowSource);
    if (match) {
      // Check if there is a start/finish shift inside the day block
      const blockStart = match.index;
      const slice = dowSource.slice(blockStart, blockStart + 120);
      const isEmpty = slice.startsWith(`(0||${p6Day}()())`);
      workingDays[p6Day - 1] = !isEmpty && slice.includes('s|');
    }
  }

  // Extract Exceptions: (0||N(d|SERIAL)()) -> holiday; (0||N(d|SERIAL)((0||0(s|...)))) -> working override (ignore)
  const excIdx = clndrData.indexOf('Exceptions()(');
  if (excIdx >= 0) {
    const excSlice = clndrData.slice(excIdx);
    const excRe = /\(0\|\|\d+\(d\|(\d+)\)\(\s*(\)?)/g;
    let m: RegExpExecArray | null;
    const seen = new Set<string>();
    while ((m = excRe.exec(excSlice)) !== null) {
      const serial = Number(m[1]);
      const trailingClose = m[2];
      // If empty parens `()` immediately follow `(d|SERIAL)`, it's a non-working holiday!
      if (trailingClose === ')' && Number.isFinite(serial) && serial > 20000 && serial < 90000) {
        const iso = excelSerialToISO(serial);
        if (!seen.has(iso)) {
          seen.add(iso);
          holidays.push({ date: iso, name: 'Calendar Exception', nameAr: 'عطلة تقويم' });
        }
      }
    }
  }

  return { workingDays, holidays };
}

/**
 * Serialize WorkCalendar into standard Primavera P6 `clndr_data` S-expression.
 */
export function serializeP6CalendarData(calendar: WorkCalendar): string {
  const hrs = Math.max(1, Math.min(24, Math.round(calendar.hoursPerDay)));
  const endHour = String(Math.min(23, 8 + hrs)).padStart(2, '0');

  const dowBlocks: string[] = [];
  for (let i = 0; i < 7; i++) {
    const p6Day = i + 1;
    if (calendar.workingDays[i]) {
      dowBlocks.push(`(0||${p6Day}()((0||0(s|08:00|f|${endHour}:00)())))`);
    } else {
      dowBlocks.push(`(0||${p6Day}()())`);
    }
  }

  const excBlocks = calendar.holidays.map(
    (h, idx) => `(0||${idx}(d|${isoToExcelSerial(h.date)})())`,
  );

  return `(0||CalendarData()((0||DaysOfWeek()(${dowBlocks.join('')}))(0||VIEW(ShowTotal|Y)())(0||Exceptions()(${excBlocks.join('')}))))`;
}

interface RawXerTable {
  fields: string[];
  rows: Array<Record<string, string>>;
}

function tokenizeXer(content: string): {
  header: string[];
  tables: Map<string, RawXerTable>;
} {
  const lines = content.split(/\r?\n/);
  let header: string[] = [];
  const tables = new Map<string, RawXerTable>();
  let currentName: string | null = null;
  let currentFields: string[] = [];

  for (const rawLine of lines) {
    if (!rawLine) continue;
    if (rawLine.startsWith('ERMHDR\t')) {
      header = rawLine.split('\t');
    } else if (rawLine.startsWith('%T\t')) {
      currentName = rawLine.slice(3).trim();
      if (!tables.has(currentName)) {
        tables.set(currentName, { fields: [], rows: [] });
      }
      currentFields = [];
    } else if (rawLine.startsWith('%F\t') && currentName) {
      currentFields = rawLine.slice(3).split('\t').map((f) => f.trim());
      tables.get(currentName)!.fields = currentFields;
    } else if (rawLine.startsWith('%R\t') && currentName) {
      const vals = rawLine.slice(3).split('\t');
      const row: Record<string, string> = {};
      for (let i = 0; i < currentFields.length; i++) {
        const key = currentFields[i];
        if (key) row[key] = vals[i] ?? '';
      }
      tables.get(currentName)!.rows.push(row);
    } else if (rawLine.startsWith('%E')) {
      break;
    }
  }

  return { header, tables };
}

function mapP6PredType(p6Type: string | undefined): DependencyType {
  switch (p6Type) {
    case 'PR_SS':
      return 'SS';
    case 'PR_FF':
      return 'FF';
    case 'PR_SF':
      return 'SF';
    default:
      return 'FS';
  }
}

function toP6PredType(type: DependencyType): string {
  switch (type) {
    case 'SS':
      return 'PR_SS';
    case 'FF':
      return 'PR_FF';
    case 'SF':
      return 'PR_SF';
    default:
      return 'PR_FS';
  }
}

function mapP6RsrcType(p6Type: string | undefined): ResourceType {
  switch (p6Type) {
    case 'RT_Equip':
      return 'equipment';
    case 'RT_Mat':
      return 'material';
    case 'RT_Cost':
      return 'fixed';
    default:
      return 'labor';
  }
}

function toP6RsrcType(type: ResourceType): string {
  switch (type) {
    case 'equipment':
      return 'RT_Equip';
    case 'material':
      return 'RT_Mat';
    case 'fixed':
      return 'RT_Cost';
    default:
      return 'RT_Labor';
  }
}

function toP6Constraint(cstrType: string | undefined): string {
  return toXerConstraintCode(cstrType);
}

/**
 * Parse a Primavera P6 `.xer` text string into a StartPlan `ProjectBundle`.
 */
export function parseXer(content: string): ImportResult {
  const diagnostics: ImportDiagnostic[] = [];
  const { header, tables } = tokenizeXer(content);

  const projRows = tables.get('PROJECT')?.rows ?? [];
  if (projRows.length === 0) {
    throw new Error('Invalid XER file: missing %T PROJECT table.');
  }
  const projRow = projRows[0]!;
  const origProjId = projRow['proj_id'] ?? '1';
  const now = new Date().toISOString();
  const projectId = `proj-xer-${origProjId}-${Date.now()}`;

  // Currency table (CURRTYPE)
  const headerCurrency = header[8]?.trim().toUpperCase();
  const currRows = tables.get('CURRTYPE')?.rows ?? [];
  const currIdToCode = new Map<string, string>();
  const exchangeRates: ExchangeRate[] = [];
  let baseCurrency = headerCurrency && headerCurrency.length >= 3 ? headerCurrency : 'USD';

  for (const cr of currRows) {
    const code = (cr['curr_short_name'] || cr['curr_symbol'] || '').toUpperCase().trim();
    if (!code) continue;
    currIdToCode.set(cr['curr_id'] ?? '', code);
    const p6Rate = toNum(cr['base_exch_rate'], 1);
    const rateToBase = code === baseCurrency ? 1.0 : p6Rate > 0 ? 1 / p6Rate : 1.0;
    if (!exchangeRates.some((fx) => fx.currencyCode === code)) {
      exchangeRates.push({
        id: `fx-${code.toLowerCase()}-${Date.now()}`,
        projectId,
        currencyCode: code,
        rateToBase,
        updatedAt: now,
      });
    }
  }
  if (!exchangeRates.some((fx) => fx.currencyCode === baseCurrency)) {
    exchangeRates.unshift({
      id: `fx-${baseCurrency.toLowerCase()}-${Date.now()}`,
      projectId,
      currencyCode: baseCurrency,
      rateToBase: 1.0,
      updatedAt: now,
    });
  }

  // Calendars
  const calRows = tables.get('CALENDAR')?.rows ?? [];
  const calIdMap = new Map<string, string>();
  const calHoursMap = new Map<string, number>();
  const calendars: WorkCalendar[] = [];

  for (const cr of calRows) {
    const origId = cr['clndr_id'] ?? String(calendars.length + 1);
    const id = `cal-xer-${origId}`;
    const hours = Math.max(1, toNum(cr['day_hr_cnt'], 8));
    const parsed = parseP6CalendarData(cr['clndr_data']);
    calIdMap.set(origId, id);
    calHoursMap.set(origId, hours);
    calendars.push({
      id,
      projectId,
      name: cr['clndr_name']?.trim() || `Calendar ${origId}`,
      nameAr: cr['clndr_name']?.trim() || `تقويم ${origId}`,
      workingDays: parsed.workingDays,
      hoursPerDay: hours,
      holidays: parsed.holidays,
      isDefault: cr['default_flag'] === 'Y' || origId === projRow['clndr_id'],
    });
  }

  if (calendars.length === 0) {
    const fallbackId = `cal-xer-default`;
    calendars.push({
      id: fallbackId,
      projectId,
      name: 'Default P6 Calendar (Sun–Thu, 8h)',
      nameAr: 'التقويم الافتراضي (الأحد–الخميس، 8 ساعات)',
      workingDays: [true, true, true, true, true, false, false],
      hoursPerDay: 8,
      holidays: [],
      isDefault: true,
    });
  }

  const defaultCalendarId =
    (projRow['clndr_id'] ? calIdMap.get(projRow['clndr_id']) : undefined) ??
    calendars.find((c) => c.isDefault)?.id ??
    calendars[0]!.id;
  for (const c of calendars) c.isDefault = c.id === defaultCalendarId;

  const defaultHoursPerDay = calendars.find((c) => c.id === defaultCalendarId)?.hoursPerDay ?? 8;

  // WBS Nodes (PROJWBS)
  const wbsRows = (tables.get('PROJWBS')?.rows ?? []).filter(
    (r) => !r['proj_id'] || r['proj_id'] === origProjId,
  );
  const wbsIdMap = new Map<string, string>();
  const origWbsSet = new Set<string>(wbsRows.map((r) => r['wbs_id'] ?? ''));

  for (const wr of wbsRows) {
    const origId = wr['wbs_id'] ?? '';
    if (!origId) continue;
    wbsIdMap.set(origId, `wbs-xer-${origId}`);
  }

  const wbsNodes: WBSNode[] = wbsRows.map((wr, idx) => {
    const origId = wr['wbs_id'] ?? String(idx + 1);
    const parentOrig = wr['parent_wbs_id'] ?? '';
    // Handle EPS root nodes cleanly: if parent not inside PROJWBS, treat as root (null)
    const parentId =
      wr['proj_node_flag'] === 'Y' || !origWbsSet.has(parentOrig)
        ? null
        : (wbsIdMap.get(parentOrig) ?? null);
    return {
      id: wbsIdMap.get(origId) ?? `wbs-xer-${origId}`,
      projectId,
      parentId,
      code: wr['wbs_short_name']?.trim() || String(idx + 1),
      name: wr['wbs_name']?.trim() || wr['wbs_short_name']?.trim() || `WBS ${idx + 1}`,
      nameAr: wr['wbs_name']?.trim() || wr['wbs_short_name']?.trim() || `مرحلة ${idx + 1}`,
      sortOrder: toNum(wr['seq_num'], (idx + 1) * 10),
      isCollapsed: false,
    };
  });

  if (wbsNodes.length === 0) {
    wbsNodes.push({
      id: `wbs-xer-root`,
      projectId,
      parentId: null,
      code: '1',
      name: projRow['proj_short_name'] || 'Project Root',
      nameAr: projRow['proj_short_name'] || 'جذر المشروع',
      sortOrder: 10,
      isCollapsed: false,
    });
  }
  const fallbackWbsId = wbsNodes[0]!.id;

  // Tasks (TASK)
  const taskRows = (tables.get('TASK')?.rows ?? []).filter(
    (r) => !r['proj_id'] || r['proj_id'] === origProjId,
  );
  const taskIdMap = new Map<string, string>();
  const taskHoursMap = new Map<string, number>();

  const activities: Activity[] = taskRows.map((tr, idx) => {
    const origId = tr['task_id'] ?? String(idx + 1);
    const id = `act-xer-${origId}`;
    taskIdMap.set(origId, id);

    const origCalId = tr['clndr_id'] ?? '';
    const calHours = calHoursMap.get(origCalId) ?? defaultHoursPerDay;
    taskHoursMap.set(origId, calHours);

    const p6Type = normalizeActivityType(tr['task_type']);
    const p6DurationType = normalizeDurationType(tr['duration_type']);
    const isMilestone = isMilestoneType(p6Type);
    const isLoe = p6Type === 'TT_LOE' || p6Type === 'TT_WBS';
    const targetHrs = toNum(tr['target_drtn_hr_cnt'], 0);
    const remainHrs = toNum(tr['remain_drtn_hr_cnt'], targetHrs);
    const durationDays = isMilestone ? 0 : Math.max(0, Math.round(targetHrs / calHours));
    const status = tr['status_code'] ?? '';

    const durationPct =
      status === 'TK_Complete'
        ? 100
        : targetHrs > 0
          ? Math.max(0, Math.min(100, Math.round((1 - remainHrs / targetHrs) * 100)))
          : 0;
    const hasRawPhys = tr['phys_complete_pct'] !== undefined && tr['phys_complete_pct'].trim() !== '';
    const rawPhys = toNum(tr['phys_complete_pct'], 0);
    const pctType = normalizePercentCompleteType(tr['complete_pct_type']);
    const physicalPct =
      status === 'TK_Complete'
        ? 100
        : hasRawPhys
          ? Math.max(0, Math.min(100, Math.round(rawPhys * 100) / 100))
          : pctType === 'CP_Drtn'
            ? durationPct
            : 0;

    const rawPrimary = normalizeConstraintType(tr['cstr_type']);
    const cstrDate = parseXerDate(tr['cstr_date'], '08:00');
    const primaryType =
      !constraintRequiresDate(rawPrimary) || cstrDate ? rawPrimary : 'NONE';

    const rawSecondary = normalizeConstraintType(tr['cstr_type2']);
    const cstrDate2 = parseXerDate(tr['cstr_date2'], '08:00');
    const secondaryType =
      rawSecondary !== 'NONE' && (!constraintRequiresDate(rawSecondary) || cstrDate2)
        ? rawSecondary
        : undefined;

    return {
      id,
      projectId,
      wbsId: wbsIdMap.get(tr['wbs_id'] ?? '') ?? fallbackWbsId,
      activityCode: tr['task_code']?.trim() || `A${idx + 1}`,
      name: tr['task_name']?.trim() || tr['task_code']?.trim() || `Task ${idx + 1}`,
      nameAr: tr['task_name']?.trim() || tr['task_code']?.trim() || `نشاط ${idx + 1}`,
      nodeType: isMilestone ? 'milestone' : isLoe ? 'loe' : 'task',
      p6ActivityType: p6Type,
      durationType: p6DurationType,
      milestoneType: isMilestone ? (p6Type === 'TT_Mile' ? 'start' : 'finish') : undefined,
      durationDays,
      calendarId: origCalId ? (calIdMap.get(origCalId) ?? null) : null,
      durationPercentComplete: durationPct,
      physicalPercentComplete: physicalPct,
      actualStart:
        p6Type === 'TT_FinMile'
          ? undefined
          : p6Type === 'TT_Mile'
            ? parseXerDate(tr['act_start_date'] || tr['act_end_date'], '08:00')
            : parseXerDate(tr['act_start_date'], '08:00'),
      actualFinish:
        p6Type === 'TT_Mile'
          ? undefined
          : p6Type === 'TT_FinMile'
            ? parseXerDate(tr['act_end_date'] || tr['act_start_date'], '16:00')
            : parseXerDate(tr['act_end_date'], '16:00'),
      remainingDurationDays: Math.max(0, Math.round(remainHrs / calHours)),
      fixedCost: 0,
      fixedCostCurrency: baseCurrency,
      actualFixedCost: 0,
      constraintType: primaryType,
      constraintDate: constraintRequiresDate(primaryType) ? cstrDate : undefined,
      secondaryConstraintType: secondaryType,
      secondaryConstraintDate:
        secondaryType && constraintRequiresDate(secondaryType) ? cstrDate2 : undefined,
      percentCompleteType: normalizePercentCompleteType(tr['complete_pct_type']),
      expectedFinish: parseXerDate(tr['expect_end_date'], '16:00'),
      suspendDate: parseXerDate(tr['suspend_date'], '16:00'),
      resumeDate: parseXerDate(tr['resume_date'], '08:00'),
      sortOrder: (idx + 1) * 10,
    };
  });

  // Dependencies (TASKPRED)
  const predRows = tables.get('TASKPRED')?.rows ?? [];
  const dependencies: Dependency[] = [];
  let skippedExternalLinks = 0;

  for (const pr of predRows) {
    const predOrig = pr['pred_task_id'] ?? '';
    const succOrig = pr['task_id'] ?? '';
    const predId = taskIdMap.get(predOrig);
    const succId = taskIdMap.get(succOrig);
    if (!predId || !succId) {
      skippedExternalLinks++;
      continue;
    }
    const lagHrs = toNum(pr['lag_hr_cnt'], 0);
    const predHrs = taskHoursMap.get(predOrig) ?? defaultHoursPerDay;
    dependencies.push({
      id: `dep-xer-${pr['task_pred_id'] || dependencies.length + 1}`,
      projectId,
      predecessorId: predId,
      successorId: succId,
      type: mapP6PredType(pr['pred_type']),
      lagDays: Math.round(lagHrs / predHrs),
    });
  }

  if (skippedExternalLinks > 0) {
    diagnostics.push({
      level: 'info',
      code: 'XER_SKIPPED_EXT_LINKS',
      message: `Skipped ${skippedExternalLinks} cross-project or dangling relationship(s).`,
    });
  }

  // Resource Rates (RSRCRATE) — pick first/latest non-zero rate per rsrc_id
  const rateRows = tables.get('RSRCRATE')?.rows ?? [];
  const rsrcRateMap = new Map<string, number>();
  for (const rr of rateRows) {
    const rid = rr['rsrc_id'] ?? '';
    if (!rid) continue;
    const cost = toNum(rr['cost_per_qty'], 0);
    if (!rsrcRateMap.has(rid) || cost > 0) {
      rsrcRateMap.set(rid, cost);
    }
  }

  // Resources (RSRC)
  const rsrcRows = tables.get('RSRC')?.rows ?? [];
  const rsrcIdMap = new Map<string, string>();
  const resources: Resource[] = rsrcRows.map((rr, idx) => {
    const origId = rr['rsrc_id'] ?? String(idx + 1);
    const id = `res-xer-${origId}`;
    rsrcIdMap.set(origId, id);
    const type = mapP6RsrcType(rr['rsrc_type']);
    const currency = currIdToCode.get(rr['curr_id'] ?? '') ?? baseCurrency;
    const rate = rsrcRateMap.get(origId) ?? 0;

    return {
      id,
      projectId,
      code: rr['rsrc_short_name']?.trim() || `R${idx + 1}`,
      name: rr['rsrc_name']?.trim() || rr['rsrc_short_name']?.trim() || `Resource ${idx + 1}`,
      nameAr: rr['rsrc_name']?.trim() || rr['rsrc_short_name']?.trim() || `مورد ${idx + 1}`,
      type,
      rateUnit: type === 'material' ? 'unit' : type === 'fixed' ? 'lump_sum' : 'hour',
      unitLabel: type === 'material' ? 'unit' : type === 'fixed' ? 'lot' : 'hr',
      standardRate: rate,
      currency,
    };
  });

  // Resource Assignments (TASKRSRC)
  const trsrcRows = tables.get('TASKRSRC')?.rows ?? [];
  const assignments: ResourceAssignment[] = [];
  for (const tr of trsrcRows) {
    const actId = taskIdMap.get(tr['task_id'] ?? '');
    const resId = rsrcIdMap.get(tr['rsrc_id'] ?? '');
    if (!actId || !resId) continue;

    const plannedUnits = toNum(tr['target_qty'], 0);
    const actualUnits = toNum(tr['act_reg_qty'], 0) + toNum(tr['act_ot_qty'], 0);
    const remainingUnits = toNum(tr['remain_qty'], Math.max(0, plannedUnits - actualUnits));
    const targetCost = toNum(tr['target_cost'], 0);
    const actualCost = toNum(tr['act_reg_cost'], 0) + toNum(tr['act_ot_cost'], 0);
    const remainCost = toNum(tr['remain_cost'], 0);

    assignments.push({
      id: `asg-xer-${tr['taskrsrc_id'] || assignments.length + 1}`,
      projectId,
      activityId: actId,
      resourceId: resId,
      plannedUnits,
      actualUnits,
      remainingUnits,
      plannedCostOverride: targetCost > 0 || tr['target_cost'] !== undefined ? targetCost : undefined,
      actualCostOverride: actualCost > 0 || tr['act_reg_cost'] !== undefined ? actualCost : undefined,
      remainingCostOverride: remainCost > 0 || tr['remain_cost'] !== undefined ? remainCost : undefined,
    });
  }

  // Derive project start & data date
  const projectStart =
    parseXerDate(projRow['plan_start_date']) ??
    activities.find((a) => a.actualStart)?.actualStart ??
    formatISODate(parseISODate('2026-01-01'));
  const dataDate =
    parseXerDate(projRow['last_recalc_date'], '08:00') ??
    parseXerDate(header[2], '08:00') ??
    projectStart;

  const rootWbs = wbsNodes.find((w) => w.parentId === null);
  const projectName = rootWbs?.name || projRow['proj_short_name']?.trim() || 'Imported P6 Project';

  const schedOptRow = tables.get('SCHEDOPTIONS')?.rows[0];
  const parsedLagMode =
    schedOptRow?.['sched_calendar_on_relationship_lag'] === 'rcal_Successor'
      ? 'successor'
      : schedOptRow?.['sched_calendar_on_relationship_lag'] === 'rcal_24Hour'
        ? '24h'
        : schedOptRow?.['sched_calendar_on_relationship_lag'] === 'rcal_ProjDefault'
          ? 'project'
          : 'predecessor';
  const parsedLogicMode =
    schedOptRow?.['sched_progress_override'] === 'Y'
      ? 'progress_override'
      : 'retained_logic';
  const parsedFloatType =
    schedOptRow?.['sched_float_type'] === 'FT_Start' || schedOptRow?.['sched_float_type'] === 'FT_SF'
      ? 'start_float'
      : schedOptRow?.['sched_float_type'] === 'FT_SS' || schedOptRow?.['sched_float_type'] === 'FT_MostCrit'
        ? 'most_critical'
        : 'finish_float';
  const parsedScheduleOptions = schedOptRow
    ? {
        useExpectedFinish: schedOptRow['sched_use_expect_end_flag'] !== 'N',
        openEndCritical: schedOptRow['sched_open_critical_flag'] === 'Y',
        ssLagFrom: (schedOptRow['sched_lag_early_start_flag'] === 'N' ? 'actual_start' : 'early_start') as
          | 'early_start'
          | 'actual_start',
        criticalDefinition: (schedOptRow['sched_use_project_end_date_for_float'] === 'N'
          ? 'longest_path'
          : 'total_float') as 'total_float' | 'longest_path',
        criticalFloatThreshold: 0,
        totalFloatType: parsedFloatType as 'finish_float' | 'start_float' | 'most_critical',
      }
    : undefined;

  const project: Project = {
    id: projectId,
    code: projRow['proj_short_name']?.trim() || 'P6-IMP',
    name: projectName,
    nameAr: projectName,
    startDate: projectStart,
    dataDate,
    defaultCalendarId,
    baseCurrency,
    activeBaselineId: null,
    eacFormula: 'cpi',
    evBasis: projRow['def_complete_pct_type'] === 'CP_Drtn' ? 'duration' : 'physical',
    lagCalendarMode: parsedLagMode,
    scheduleLogicMode: parsedLogicMode,
    ...(parsedScheduleOptions ? { scheduleOptions: parsedScheduleOptions } : {}),
    createdAt: now,
    updatedAt: now,
  };

  // Parse Primavera P6 Activity Codes (ACTVTYPE / ACTVCODE / TASKACTV)
  const actvTypeRows = tables.get('ACTVTYPE')?.rows ?? [];
  const actvCodeRows = tables.get('ACTVCODE')?.rows ?? [];
  const taskActvRows = tables.get('TASKACTV')?.rows ?? [];

  const activityCodeTypes: ActivityCodeType[] = [];
  const actvTypeIdMap = new Map<string, string>();
  actvTypeRows.forEach((row, i) => {
    const p6TypeId = row['actv_code_type_id']?.trim();
    const typeName = row['actv_code_type']?.trim();
    if (!p6TypeId || !typeName) return;
    const localId = `ct-xer-${p6TypeId}`;
    actvTypeIdMap.set(p6TypeId, localId);
    activityCodeTypes.push({
      id: localId,
      projectId,
      name: typeName,
      nameAr: typeName,
      order: Number(row['seq_num']) || i + 1,
    });
  });

  const activityCodeValues: ActivityCodeValue[] = [];
  const actvCodeIdMap = new Map<string, { typeId: string; valueId: string }>();
  actvCodeRows.forEach((row, i) => {
    const p6CodeId = row['actv_code_id']?.trim();
    const p6TypeId = row['actv_code_type_id']?.trim();
    const localTypeId = p6TypeId ? actvTypeIdMap.get(p6TypeId) : undefined;
    if (!p6CodeId || !localTypeId) return;
    const shortName = row['short_name']?.trim() || p6CodeId;
    const longName = row['actv_code_name']?.trim() || shortName;
    const localValId = `cv-xer-${p6CodeId}`;
    actvCodeIdMap.set(p6CodeId, { typeId: localTypeId, valueId: localValId });
    activityCodeValues.push({
      id: localValId,
      projectId,
      codeTypeId: localTypeId,
      code: shortName,
      name: longName,
      nameAr: longName,
      color: row['color']?.trim() || undefined,
      order: Number(row['seq_num']) || i + 1,
    });
  });

  if (taskActvRows.length > 0) {
    const actByLocalId = new Map(activities.map((a) => [a.id, a]));
    for (const row of taskActvRows) {
      const p6TaskId = row['task_id']?.trim();
      const p6CodeId = row['actv_code_id']?.trim();
      if (!p6TaskId || !p6CodeId) continue;
      const mapped = actvCodeIdMap.get(p6CodeId);
      const localActId = taskIdMap.get(p6TaskId);
      if (!mapped || !localActId) continue;
      const act = actByLocalId.get(localActId);
      if (!act) continue;
      if (!act.codeValues) act.codeValues = {};
      act.codeValues[mapped.typeId] = mapped.valueId;
    }
  }

  // Parse Primavera P6 Activity Steps (TASKPROC)
  const procRows = tables.get('TASKPROC')?.rows ?? [];
  const activitySteps: ActivityStep[] = [];
  procRows.forEach((row, i) => {
    const p6TaskId = row['task_id']?.trim();
    const localActId = p6TaskId ? taskIdMap.get(p6TaskId) : undefined;
    if (!localActId) return;
    const pct = Math.max(0, Math.min(100, toNum(row['complete_pct'], row['complete_flag'] === 'Y' ? 100 : 0)));
    const completed = row['complete_flag'] === 'Y' || pct >= 100;
    activitySteps.push({
      id: `step-xer-${row['proc_id']?.trim() || i + 1}`,
      activityId: localActId,
      order: toNum(row['seq_num'], i + 1),
      name: row['proc_name']?.trim() || `Step ${i + 1}`,
      weight: Math.max(0, toNum(row['proc_wt'], 1)),
      percentComplete: completed ? 100 : pct,
      completed,
    });
  });

  diagnostics.push({
    level: 'info',
    code: 'XER_SUMMARY',
    message: `Imported ${wbsNodes.length} WBS nodes, ${activities.length} tasks, ${dependencies.length} relationships, ${resources.length} resources, ${assignments.length} assignments, ${activityCodeTypes.length} activity code types, and ${activitySteps.length} activity steps (${baseCurrency}).`,
  });

  const baselines: Baseline[] = [];
  return {
    bundle: {
      project,
      calendars,
      wbsNodes,
      activities,
      dependencies,
      resources,
      assignments,
      exchangeRates,
      baselines,
      baselineActivities: [],
      baselineAssignments: [],
      activityCodeTypes,
      activityCodeValues,
      activitySteps,
    },
    diagnostics,
  };
}

export interface ExportXerOptions {
  /** Optional override for `PROJECT.proj_short_name` and root `PROJWBS.wbs_short_name` (<= 40 chars). */
  projShortName?: string;
  /** Optional override for root `PROJWBS.wbs_name`. */
  projectName?: string;
}

export interface XerValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  projectCount: number;
  tableCounts: Record<string, number>;
}

function sanitizeProjShortName(raw: string | undefined): string {
  const cleaned = cleanField(raw).replace(/\s+/g, '-').slice(0, 40);
  return cleaned || 'PROJECT-1';
}

function safeRequiredXerDateTime(value: string | undefined, defaultTime: string, fallbackISO = '2026-01-01'): string {
  const formatted = formatXerDateTime(value, defaultTime);
  if (formatted && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(formatted)) {
    const year = Number(formatted.slice(0, 4));
    if (year >= 1990 && year <= 2100) return formatted;
  }
  return `${fallbackISO} ${defaultTime}`;
}

function safeHeaderDate(value: string | undefined, fallbackISO = '2026-01-01'): string {
  const parts = splitDateTime(value);
  if (parts.date && /^\d{4}-\d{2}-\d{2}$/.test(parts.date)) {
    const year = Number(parts.date.slice(0, 4));
    if (year >= 1990 && year <= 2100) return parts.date;
  }
  return fallbackISO;
}

function hasBalancedParens(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * Pure deterministic 22-char URL-safe base64 UUID-like GUID matching Primavera P6 `.xer` format.
 * Zero Node/DOM/crypto dependencies.
 */
function makeXerGuid(seed: string): string {
  // Four independent 32-bit FNV-1a-style hashes -> 16 bytes -> 22 base64url chars
  const seeds = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  const bytes: number[] = [];
  for (let sIdx = 0; sIdx < 4; sIdx++) {
    let h = seeds[sIdx]! ^ (sIdx * 0x27d4eb2d);
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    bytes.push((h >>> 24) & 0xff, (h >>> 16) & 0xff, (h >>> 8) & 0xff, h & 0xff);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    out += B64URL[(b0 >> 2) & 63];
    out += B64URL[((b0 & 3) << 4) | ((b1 >> 4) & 15)];
    if (i + 1 < bytes.length) out += B64URL[((b1 & 15) << 2) | ((b2 >> 6) & 3)];
    if (i + 2 < bytes.length) out += B64URL[b2 & 63];
  }
  return out.slice(0, 22);
}

/**
 * Pure validator checking a serialized `.xer` string against strict Primavera P6 Professional 23 import requirements.
 */
export function validateXerForP6Import(xerText: string): XerValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const tableCounts: Record<string, number> = {};

  if (xerText.startsWith('\uFEFF')) {
    errors.push('UTF-8 BOM detected at start of file.');
  }
  if (!xerText.endsWith('\r\n')) {
    errors.push('File must terminate with CRLF (\\r\\n).');
  }
  // Check for lone LF or lone CR
  const strippedCrlf = xerText.replace(/\r\n/g, '');
  if (strippedCrlf.includes('\n') || strippedCrlf.includes('\r')) {
    errors.push('Mixed or non-CRLF line endings detected.');
  }

  const rawLines = xerText.split('\r\n');
  // Remove trailing empty element produced by final CRLF
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') rawLines.pop();
  if (rawLines.length === 0) {
    errors.push('Empty XER file.');
    return { ok: false, errors, warnings, projectCount: 0, tableCounts };
  }

  const ermhdr = rawLines[0] ?? '';
  const headerFields = ermhdr.split('\t');
  if (!ermhdr.startsWith('ERMHDR\t') || headerFields.length !== 9) {
    errors.push(`Invalid ERMHDR line (expected 9 tab-separated fields, got ${headerFields.length}).`);
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(headerFields[2] ?? '')) {
      errors.push(`Invalid ERMHDR date "${headerFields[2]}".`);
    }
    if (!headerFields[8]?.trim()) {
      errors.push('ERMHDR base currency field is empty.');
    }
  }

  if (rawLines[rawLines.length - 1] !== '%E') {
    errors.push('Missing %E trailer line.');
  }

  interface ParsedTable {
    fields: string[];
    rows: Record<string, string>[];
  }
  const tables = new Map<string, ParsedTable>();
  let curTable: string | null = null;
  let curFields: string[] = [];

  for (let idx = 1; idx < rawLines.length; idx++) {
    const line = rawLines[idx]!;
    if (line === '%E') break;
    if (line.startsWith('%T\t')) {
      curTable = line.slice(3).trim();
      if (!curTable) {
        errors.push(`Empty table name at line ${idx + 1}.`);
        continue;
      }
      tables.set(curTable, { fields: [], rows: [] });
      curFields = [];
    } else if (line.startsWith('%F\t') && curTable) {
      curFields = line.slice(3).split('\t');
      tables.get(curTable)!.fields = curFields;
    } else if (line.startsWith('%R\t') && curTable) {
      const vals = line.slice(3).split('\t');
      if (vals.length !== curFields.length) {
        errors.push(
          `Column count mismatch in ${curTable} row ${tables.get(curTable)!.rows.length + 1}: expected ${curFields.length}, got ${vals.length}.`,
        );
      }
      const rec: Record<string, string> = {};
      for (let c = 0; c < curFields.length; c++) {
        rec[curFields[c]!] = vals[c] ?? '';
      }
      tables.get(curTable)!.rows.push(rec);
    }
  }

  const tableOrder: string[] = [];
  for (const [name, t] of tables.entries()) {
    tableOrder.push(name);
    tableCounts[name] = t.rows.length;
  }

  const requiredSeq = ['CURRTYPE', 'FINTMPL', 'OBS', 'PROJECT', 'CALENDAR', 'SCHEDOPTIONS', 'PROJWBS'];
  let prevPos = -1;
  for (const reqName of requiredSeq) {
    const pos = tableOrder.indexOf(reqName);
    if (pos < 0) {
      errors.push(`Missing required table "${reqName}".`);
    } else if (pos < prevPos) {
      errors.push(`Table "${reqName}" is out of strict P6 order.`);
    } else {
      prevPos = pos;
    }
  }

  const isInt = (s: string | undefined): boolean => Boolean(s && /^\d+$/.test(s));
  const isValidXerDate = (s: string | undefined): boolean =>
    Boolean(s && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s) && Number(s.slice(0, 4)) >= 1990);

  // CURRTYPE
  const currIds = new Set<string>();
  const currTable = tables.get('CURRTYPE');
  const currRows = currTable?.rows ?? [];
  if (currRows.length === 0) {
    errors.push('Missing CURRTYPE table rows.');
  } else {
    const currFields = new Set(currTable?.fields ?? []);
    for (const req of ['pos_curr_fmt_type', 'neg_curr_fmt_type', 'group_digit_cnt']) {
      if (!currFields.has(req)) errors.push(`CURRTYPE is missing required column "${req}".`);
    }
    for (const r of currRows) {
      if (!isInt(r['curr_id'])) errors.push(`Non-numeric CURRTYPE.curr_id "${r['curr_id']}".`);
      else currIds.add(r['curr_id']!);
    }
  }

  // FINTMPL
  const finTmplIds = new Set<string>();
  const finRows = tables.get('FINTMPL')?.rows ?? [];
  if (finRows.length === 0) {
    errors.push('Missing FINTMPL table rows.');
  } else {
    for (const f of finRows) {
      if (!isInt(f['fintmpl_id'])) errors.push(`Non-numeric FINTMPL.fintmpl_id "${f['fintmpl_id']}".`);
      else finTmplIds.add(f['fintmpl_id']!);
    }
  }

  // OBS
  const obsIds = new Set<string>();
  const obsRows = tables.get('OBS')?.rows ?? [];
  if (obsRows.length === 0) {
    errors.push('Missing OBS table rows.');
  } else {
    for (const o of obsRows) {
      if (!isInt(o['obs_id'])) errors.push(`Non-numeric OBS.obs_id "${o['obs_id']}".`);
      else obsIds.add(o['obs_id']!);
    }
  }

  // CALENDAR
  const calIds = new Set<string>();
  const calTable = tables.get('CALENDAR');
  const calRows = calTable?.rows ?? [];
  if (calRows.length === 0) {
    errors.push('Missing CALENDAR table rows.');
  } else {
    const calFields = new Set(calTable?.fields ?? []);
    for (const req of ['rsrc_private', 'month_hr_cnt', 'year_hr_cnt']) {
      if (!calFields.has(req)) errors.push(`CALENDAR is missing required column "${req}".`);
    }
    for (const r of calRows) {
      if (!isInt(r['clndr_id'])) errors.push(`Non-numeric CALENDAR.clndr_id "${r['clndr_id']}".`);
      else calIds.add(r['clndr_id']!);
      if (!hasBalancedParens(r['clndr_data'] ?? '')) {
        errors.push(`Unbalanced parentheses in CALENDAR.clndr_data for "${r['clndr_name']}".`);
      }
    }
  }

  // PROJECT
  const projTable = tables.get('PROJECT');
  const projRows = projTable?.rows ?? [];
  const projIds = new Set<string>();
  let flaggedProjects = 0;
  if (projRows.length === 0) {
    errors.push('Missing PROJECT table rows.');
  } else {
    const projFields = new Set(projTable?.fields ?? []);
    if (projFields.has('curr_id')) {
      errors.push('PROJECT table must NOT contain invalid column "curr_id".');
    }
    for (const req of ['fintmpl_id', 'guid', 'loaded_scope_level']) {
      if (!projFields.has(req)) errors.push(`PROJECT is missing required column "${req}".`);
    }
    for (const p of projRows) {
      if (!isInt(p['proj_id'])) errors.push(`Non-numeric PROJECT.proj_id "${p['proj_id']}".`);
      else projIds.add(p['proj_id']!);
      if (p['project_flag'] === 'Y') flaggedProjects++;
      else errors.push(`PROJECT "${p['proj_short_name']}" is missing project_flag='Y'.`);
      if (!p['proj_short_name']?.trim()) errors.push('PROJECT.proj_short_name is empty.');
      else if (p['proj_short_name'].length > 40) warnings.push('PROJECT.proj_short_name exceeds 40 chars.');
      if (!calIds.has(p['clndr_id'] ?? '')) errors.push(`PROJECT.clndr_id "${p['clndr_id']}" not found in CALENDAR.`);
      if (p['fintmpl_id'] && !finTmplIds.has(p['fintmpl_id'])) {
        errors.push(`PROJECT.fintmpl_id "${p['fintmpl_id']}" not found in FINTMPL.`);
      }
      if (!p['guid']?.trim()) errors.push('PROJECT.guid is empty.');
      if (!p['loaded_scope_level']?.trim()) errors.push('PROJECT.loaded_scope_level is empty.');
      if (!isValidXerDate(p['plan_start_date'])) errors.push(`Invalid PROJECT.plan_start_date "${p['plan_start_date']}".`);
      if (!isValidXerDate(p['last_recalc_date'])) errors.push(`Invalid PROJECT.last_recalc_date "${p['last_recalc_date']}".`);
    }
  }

  // SCHEDOPTIONS
  const schedOptRows = tables.get('SCHEDOPTIONS')?.rows ?? [];
  if (schedOptRows.length === 0) {
    errors.push('Missing SCHEDOPTIONS table rows.');
  } else {
    for (const s of schedOptRows) {
      if (!projIds.has(s['proj_id'] ?? '')) {
        errors.push(`SCHEDOPTIONS.proj_id "${s['proj_id']}" missing in PROJECT.`);
      }
    }
  }

  // PROJWBS (strict root at index 0 + parent-before-child topological ordering!)
  const wbsTable = tables.get('PROJWBS');
  const wbsRows = wbsTable?.rows ?? [];
  const wbsIds = new Set<string>();
  const seenWbsOrder = new Set<string>();
  let rootWbsCount = 0;
  if (wbsRows.length === 0) {
    errors.push('Missing PROJWBS table rows.');
  } else {
    const wbsFields = new Set(wbsTable?.fields ?? []);
    for (const req of ['status_code', 'obs_id', 'est_wt', 'guid']) {
      if (!wbsFields.has(req)) errors.push(`PROJWBS is missing required column "${req}".`);
    }
    if (wbsRows[0]?.['proj_node_flag'] !== 'Y') {
      errors.push('Root PROJWBS row (proj_node_flag="Y") must be at index 0.');
    }
    for (let wi = 0; wi < wbsRows.length; wi++) {
      const w = wbsRows[wi]!;
      const wid = w['wbs_id'] ?? '';
      if (!isInt(wid)) errors.push(`Non-numeric PROJWBS.wbs_id "${wid}".`);
      else wbsIds.add(wid);
      if (!projIds.has(w['proj_id'] ?? '')) errors.push(`PROJWBS.proj_id "${w['proj_id']}" missing in PROJECT.`);
      if (w['obs_id'] && !obsIds.has(w['obs_id'])) {
        errors.push(`PROJWBS.obs_id "${w['obs_id']}" missing in OBS.`);
      }
      if (!w['guid']?.trim()) errors.push(`PROJWBS "${w['wbs_short_name']}" is missing guid.`);
      if (w['proj_node_flag'] === 'Y') {
        rootWbsCount++;
        if (w['parent_wbs_id']) errors.push('Root PROJWBS row must have empty parent_wbs_id.');
      } else {
        const pid = w['parent_wbs_id'] ?? '';
        if (!seenWbsOrder.has(pid)) {
          errors.push(`PROJWBS child "${w['wbs_short_name']}" (row ${wi}) appears before its parent_wbs_id "${pid}".`);
        }
      }
      seenWbsOrder.add(wid);
    }
    if (rootWbsCount !== projRows.length) {
      errors.push(`Expected ${projRows.length} root PROJWBS row(s) with proj_node_flag='Y', got ${rootWbsCount}.`);
    }
    for (const w of wbsRows) {
      if (w['proj_node_flag'] !== 'Y' && !wbsIds.has(w['parent_wbs_id'] ?? '')) {
        errors.push(`PROJWBS "${w['wbs_short_name']}" has dangling parent_wbs_id "${w['parent_wbs_id']}".`);
      }
    }
  }

  // TASK
  const taskIds = new Set<string>();
  const taskCodes = new Set<string>();
  for (const t of tables.get('TASK')?.rows ?? []) {
    if (!isInt(t['task_id'])) errors.push(`Non-numeric TASK.task_id "${t['task_id']}".`);
    else taskIds.add(t['task_id']!);
    if (!wbsIds.has(t['wbs_id'] ?? '')) errors.push(`TASK "${t['task_code']}" references missing wbs_id "${t['wbs_id']}".`);
    if (!calIds.has(t['clndr_id'] ?? '')) errors.push(`TASK "${t['task_code']}" references missing clndr_id "${t['clndr_id']}".`);
    const code = t['task_code'] ?? '';
    if (!code) errors.push(`TASK.task_code empty for task_id "${t['task_id']}".`);
    else if (taskCodes.has(code)) errors.push(`Duplicate TASK.task_code "${code}".`);
    else taskCodes.add(code);
    if (
      t['status_code'] === 'TK_Complete' &&
      (t['task_type'] === 'TT_Mile' || t['task_type'] === 'TT_FinMile')
    ) {
      const mStart = (t['act_start_date'] ?? '').trim();
      const mEnd = (t['act_end_date'] ?? '').trim();
      if (!mStart || !mEnd) {
        errors.push(`Completed milestone "${code}" (${t['task_type']}) must have both act_start_date and act_end_date.`);
      } else if (mStart !== mEnd) {
        errors.push(`Completed milestone "${code}" (${t['task_type']}) has mismatched act_start_date ("${mStart}") and act_end_date ("${mEnd}").`);
      }
    }
  }

  // TASKPRED
  for (const d of tables.get('TASKPRED')?.rows ?? []) {
    if (!taskIds.has(d['task_id'] ?? '') || !taskIds.has(d['pred_task_id'] ?? '')) {
      errors.push(`TASKPRED references missing task_id (${d['pred_task_id']} -> ${d['task_id']}).`);
    }
  }

  // RSRC & TASKRSRC
  const rsrcIds = new Set<string>();
  for (const r of tables.get('RSRC')?.rows ?? []) {
    if (!isInt(r['rsrc_id'])) errors.push(`Non-numeric RSRC.rsrc_id "${r['rsrc_id']}".`);
    else rsrcIds.add(r['rsrc_id']!);
  }
  for (const a of tables.get('TASKRSRC')?.rows ?? []) {
    if (!taskIds.has(a['task_id'] ?? '')) errors.push(`TASKRSRC references missing task_id "${a['task_id']}".`);
    if (!rsrcIds.has(a['rsrc_id'] ?? '')) errors.push(`TASKRSRC references missing rsrc_id "${a['rsrc_id']}".`);
  }

  // ACTVTYPE / ACTVCODE / TASKACTV
  const actvTypeIds = new Set<string>((tables.get('ACTVTYPE')?.rows ?? []).map((r) => r['actv_code_type_id'] ?? ''));
  const actvCodeIds = new Set<string>((tables.get('ACTVCODE')?.rows ?? []).map((r) => r['actv_code_id'] ?? ''));
  for (const ta of tables.get('TASKACTV')?.rows ?? []) {
    if (!taskIds.has(ta['task_id'] ?? '')) errors.push(`TASKACTV references missing task_id "${ta['task_id']}".`);
    if (!actvTypeIds.has(ta['actv_code_type_id'] ?? '')) errors.push(`TASKACTV references missing actv_code_type_id "${ta['actv_code_type_id']}".`);
    if (!actvCodeIds.has(ta['actv_code_id'] ?? '')) errors.push(`TASKACTV references missing actv_code_id "${ta['actv_code_id']}".`);
  }

  // TASKPROC
  for (const p of tables.get('TASKPROC')?.rows ?? []) {
    if (!taskIds.has(p['task_id'] ?? '')) errors.push(`TASKPROC references missing task_id "${p['task_id']}".`);
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    projectCount: flaggedProjects,
    tableCounts,
  };
}

/**
 * Serialize a StartPlan `ProjectBundle` to Primavera P6 Professional 23 `.xer` format.
 */
export function exportXer(
  bundle: ProjectBundle,
  schedule?: ScheduleResult | null,
  options?: ExportXerOptions,
): string {
  const { project, calendars, wbsNodes, activities, dependencies, resources, assignments, exchangeRates } =
    bundle;

  const lines: string[] = [];
  const pushTable = (name: string, fields: string[], rows: string[][]) => {
    if (rows.length === 0) return;
    lines.push(`%T\t${name}`);
    lines.push(`%F\t${fields.join('\t')}`);
    for (const r of rows) {
      if (r.length !== fields.length) {
        throw new Error(`Internal XER export column mismatch in table ${name}: expected ${fields.length}, got ${r.length}.`);
      }
      lines.push(`%R\t${r.map(cleanField).join('\t')}`);
    }
  };

  const baseCurr = cleanField(project.baseCurrency).toUpperCase() || 'USD';
  const safeProjShortName = sanitizeProjShortName(options?.projShortName ?? project.code);
  const safeProjectName = cleanField(options?.projectName ?? project.name) || safeProjShortName;
  const headerDate = safeHeaderDate(project.dataDate);
  const planStartDT = safeRequiredXerDateTime(project.startDate, '08:00', headerDate);
  const lastRecalcDT = safeRequiredXerDateTime(project.dataDate, '08:00', headerDate);
  const planEndDT = safeRequiredXerDateTime(schedule?.projectFinish ?? project.dataDate, '16:00', headerDate);

  // Header — universal ERMHDR 8.1 accepted across P6 8.1 through P6 24+, exact 9 fields, zero BOM
  lines.push(
    `ERMHDR\t8.1\t${headerDate}\tProject\tADMIN\tADMIN\tdbxDatabaseNoName\tProject Management\t${baseCurr}`,
  );

  // 1. CURRTYPE (full standard P6 columns, guarantee base currency exists!)
  const projNumId = '1';
  const currCodeToId = new Map<string, string>();
  const currRows: string[][] = [];
  let nextCurrId = 1;
  const hasBaseInFx = exchangeRates.some((fx) => cleanField(fx.currencyCode).toUpperCase() === baseCurr);
  if (!hasBaseInFx) {
    const id = String(nextCurrId++);
    currCodeToId.set(baseCurr, id);
    currRows.push([id, '2', baseCurr, '.', ',', '#1.1', '(#1.1)', baseCurr, baseCurr, '3', '1.000000']);
  }
  exchangeRates.forEach((fx) => {
    const code = cleanField(fx.currencyCode).toUpperCase();
    if (!code || currCodeToId.has(code)) return;
    const id = String(nextCurrId++);
    currCodeToId.set(code, id);
    const p6Rate = code === baseCurr ? 1 : (fx.rateToBase > 0 ? 1 / fx.rateToBase : 1);
    currRows.push([id, '2', code, '.', ',', '#1.1', '(#1.1)', code, code, '3', p6Rate.toFixed(6)]);
  });
  const baseCurrId = currCodeToId.get(baseCurr) ?? '1';
  pushTable(
    'CURRTYPE',
    [
      'curr_id',
      'decimal_digit_cnt',
      'curr_symbol',
      'decimal_symbol',
      'digit_group_symbol',
      'pos_curr_fmt_type',
      'neg_curr_fmt_type',
      'curr_type',
      'curr_short_name',
      'group_digit_cnt',
      'base_exch_rate',
    ],
    currRows,
  );

  // 2. FINTMPL (Financial Period Template referenced by PROJECT.fintmpl_id)
  pushTable('FINTMPL', ['fintmpl_id', 'fintmpl_name', 'default_flag'], [['1', 'Calendar', 'Y']]);

  // 3. OBS (required root Enterprise node referenced by PROJWBS.obs_id)
  const rootObsId = '1';
  pushTable(
    'OBS',
    ['obs_id', 'parent_obs_id', 'guid', 'seq_num', 'obs_name', 'obs_descr'],
    [[rootObsId, '', makeXerGuid('obs-enterprise-1'), '0', 'Enterprise', '']],
  );

  // Precompute deterministic calendar IDs so PROJECT.clndr_id is emitted before CALENDAR
  const effectiveCalendars: WorkCalendar[] =
    calendars.length > 0
      ? calendars
      : [
          {
            id: 'cal-default',
            projectId: project.id,
            name: 'Standard 5-Day',
            nameAr: 'قياسي 5 أيام',
            workingDays: [true, true, true, true, true, false, false],
            hoursPerDay: 8,
            holidays: [],
            isDefault: true,
          },
        ];
  const calIdToNum = new Map<string, string>();
  const calHoursById = new Map<string, number>();
  const defaultCalIdx = Math.max(
    0,
    effectiveCalendars.findIndex((c) => c.id === project.defaultCalendarId || c.isDefault),
  );
  const calRows: string[][] = effectiveCalendars.map((c, i) => {
    const numId = String(100 + i);
    const hrs = Number.isFinite(c.hoursPerDay) && c.hoursPerDay > 0 ? c.hoursPerDay : 8;
    calIdToNum.set(c.id, numId);
    calHoursById.set(c.id, hrs);
    return [
      numId,
      i === defaultCalIdx ? 'Y' : 'N',
      cleanField(c.name) || `Calendar ${i + 1}`,
      projNumId,
      '',
      `${headerDate} 00:00`,
      'CA_Project',
      String(hrs),
      String(hrs * Math.max(1, c.workingDays.filter(Boolean).length)),
      String(hrs * 26),
      String(hrs * 312),
      'N',
      serializeP6CalendarData({ ...c, hoursPerDay: hrs }),
    ];
  });
  const defCalNum = calIdToNum.get(project.defaultCalendarId) ?? String(100 + defaultCalIdx);
  const defHours = calHoursById.get(project.defaultCalendarId) ?? effectiveCalendars[defaultCalIdx]?.hoursPerDay ?? 8;

  // 4. PROJECT (1-for-1 real P6 columns — NO `curr_id`, `project_flag = 'Y'`, `plan_end_date = ''`!)
  pushTable(
    'PROJECT',
    [
      'proj_id',
      'fy_start_month_num',
      'rsrc_self_add_flag',
      'allow_complete_flag',
      'rsrc_multi_assign_flag',
      'checkout_flag',
      'project_flag',
      'step_complete_flag',
      'cost_qty_recalc_flag',
      'batch_sum_flag',
      'name_sep_char',
      'def_complete_pct_type',
      'proj_short_name',
      'acct_id',
      'orig_proj_id',
      'source_proj_id',
      'base_type_id',
      'clndr_id',
      'sum_base_proj_id',
      'task_code_base',
      'task_code_step',
      'priority_num',
      'wbs_max_sum_level',
      'strgy_priority_num',
      'last_checksum',
      'critical_drtn_hr_cnt',
      'def_cost_per_qty',
      'last_recalc_date',
      'plan_start_date',
      'plan_end_date',
      'scd_end_date',
      'add_date',
      'last_tasksum_date',
      'fcst_start_date',
      'def_duration_type',
      'task_code_prefix',
      'guid',
      'def_qty_type',
      'add_by_name',
      'web_local_root_path',
      'proj_url',
      'def_rate_type',
      'add_act_remain_flag',
      'act_this_per_link_flag',
      'def_task_type',
      'act_pct_link_flag',
      'critical_path_type',
      'task_code_prefix_flag',
      'def_rollup_dates_flag',
      'use_project_baseline_flag',
      'rem_target_link_flag',
      'reset_planned_flag',
      'allow_neg_act_flag',
      'sum_assign_level',
      'last_fin_dates_id',
      'fintmpl_id',
      'last_baseline_update_date',
      'cr_external_key',
      'apply_actuals_date',
      'loaded_scope_level',
      'export_flag',
      'last_schedule_date',
    ],
    [
      [
        projNumId,
        '1',
        'Y',
        'Y',
        'Y',
        'N',
        'Y',
        'N',
        'Y',
        'Y',
        '.',
        project.evBasis === 'duration' ? 'CP_Drtn' : 'CP_Phys',
        safeProjShortName,
        '',
        '',
        '',
        '',
        defCalNum,
        '',
        '1000',
        '10',
        '10',
        '2',
        '500',
        '',
        '0',
        '0.0000',
        lastRecalcDT,
        planStartDT,
        '',
        planEndDT,
        planStartDT,
        '',
        '',
        'DT_FixedDrtn',
        'A',
        makeXerGuid(`proj-${project.id}-${safeProjShortName}`),
        'QT_Hour',
        'ADMIN',
        '',
        '',
        'COST_PER_QTY',
        'N',
        'Y',
        'TT_Task',
        'Y',
        'CT_TotFloat',
        'Y',
        'Y',
        'Y',
        'Y',
        'N',
        'N',
        'SL_Taskrsrc',
        '',
        '1',
        '',
        '',
        '',
        '7',
        'Y',
        lastRecalcDT,
      ],
    ],
  );

  // 5. CALENDAR (after PROJECT per real P6 order)
  pushTable(
    'CALENDAR',
    [
      'clndr_id',
      'default_flag',
      'clndr_name',
      'proj_id',
      'base_clndr_id',
      'last_chng_date',
      'clndr_type',
      'day_hr_cnt',
      'week_hr_cnt',
      'month_hr_cnt',
      'year_hr_cnt',
      'rsrc_private',
      'clndr_data',
    ],
    calRows,
  );

  // 6. SCHEDOPTIONS (after CALENDAR per real P6 order, synced with project.scheduleOptions)
  const isProgOverride = project.scheduleLogicMode === 'progress_override';
  const so = project.scheduleOptions;
  const xerLagCal =
    project.lagCalendarMode === 'successor'
      ? 'rcal_Successor'
      : project.lagCalendarMode === '24h'
        ? 'rcal_24Hour'
        : project.lagCalendarMode === 'project'
          ? 'rcal_ProjDefault'
          : 'rcal_Predecessor';
  const xerFloatType =
    so?.totalFloatType === 'start_float'
      ? 'FT_Start'
      : so?.totalFloatType === 'most_critical'
        ? 'FT_MostCrit'
        : 'FT_FF';
  pushTable(
    'SCHEDOPTIONS',
    [
      'schedoptions_id',
      'proj_id',
      'sched_outer_depend_type',
      'sched_open_critical_flag',
      'sched_lag_early_start_flag',
      'sched_retained_logic',
      'sched_setplantoforecast',
      'sched_float_type',
      'sched_calendar_on_relationship_lag',
      'sched_use_expect_end_flag',
      'sched_progress_override',
      'level_float_thrs_cnt',
      'level_outer_assign_flag',
      'level_outer_assign_priority',
      'level_over_alloc_pct',
      'level_within_float_flag',
      'level_keep_sched_date_flag',
      'level_all_rsrc_flag',
      'sched_use_project_end_date_for_float',
      'enable_multiple_longest_path_calc',
      'limit_multiple_longest_path_calc',
      'max_multiple_longest_path',
      'use_total_float_multiple_longest_paths',
      'key_activity_for_multiple_longest_paths',
      'LevelPriorityList',
    ],
    [
      [
        '1',
        projNumId,
        'SD_Both',
        so?.openEndCritical ? 'Y' : 'N',
        so?.ssLagFrom === 'actual_start' ? 'N' : 'Y',
        isProgOverride ? 'N' : 'Y',
        'N',
        xerFloatType,
        xerLagCal,
        so?.useExpectedFinish === false ? 'N' : 'Y',
        isProgOverride ? 'Y' : 'N',
        '0',
        'N',
        '5',
        '25',
        'N',
        'Y',
        'Y',
        so?.criticalDefinition === 'longest_path' ? 'N' : 'Y',
        'N',
        'Y',
        '10',
        'Y',
        '',
        'priority_type,ASC_BY_FIELD/ASC',
      ],
    ],
  );

  // 7. PROJWBS (strict topological BFS: root at index 0, EVERY parent before ALL children!)
  const wbsIdToNum = new Map<string, string>();
  const wbsById = new Map(wbsNodes.map((w) => [w.id, w]));
  let effectiveRootNode = wbsNodes.find((w) => w.parentId === null) ?? wbsNodes[0];
  let wbsList: WBSNode[] = [...wbsNodes];
  if (!effectiveRootNode) {
    effectiveRootNode = {
      id: '__root__',
      projectId: project.id,
      parentId: null,
      code: safeProjShortName,
      name: safeProjectName,
      nameAr: safeProjectName,
      sortOrder: 10,
      isCollapsed: false,
    };
    wbsList = [effectiveRootNode];
  }
  const rootOrigId = effectiveRootNode.id;

  // Normalize every non-root node's parentId to a valid acyclic ancestor (or rootOrigId)
  const resolvedParentOrigId = new Map<string, string>();
  for (const w of wbsList) {
    if (w.id === rootOrigId) continue;
    let candidate = w.parentId;
    if (!candidate || !wbsById.has(candidate) || candidate === w.id) {
      resolvedParentOrigId.set(w.id, rootOrigId);
      continue;
    }
    const seen = new Set<string>([w.id]);
    let cur: string | null = candidate;
    let cyclic = false;
    while (cur && cur !== rootOrigId) {
      if (seen.has(cur)) {
        cyclic = true;
        break;
      }
      seen.add(cur);
      const next: string | null = wbsById.get(cur)?.parentId ?? null;
      cur = next && wbsById.has(next) ? next : null;
    }
    resolvedParentOrigId.set(w.id, cyclic ? rootOrigId : candidate);
  }

  // Group children by normalized parent and sort siblings by sortOrder
  const childrenByParent = new Map<string, WBSNode[]>();
  for (const w of wbsList) {
    if (w.id === rootOrigId) continue;
    const pid = resolvedParentOrigId.get(w.id) ?? rootOrigId;
    const arr = childrenByParent.get(pid);
    if (arr) arr.push(w);
    else childrenByParent.set(pid, [w]);
  }
  for (const arr of childrenByParent.values()) {
    arr.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }

  // BFS topological order starting strictly with root at index 0
  const orderedWbs: WBSNode[] = [];
  const emittedWbs = new Set<string>();
  const queue: WBSNode[] = [effectiveRootNode];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (emittedWbs.has(cur.id)) continue;
    emittedWbs.add(cur.id);
    orderedWbs.push(cur);
    for (const child of childrenByParent.get(cur.id) ?? []) {
      if (!emittedWbs.has(child.id)) queue.push(child);
    }
  }
  // Safety sweep for any disconnected remainder (reattached to root)
  for (const w of wbsList) {
    if (!emittedWbs.has(w.id)) {
      resolvedParentOrigId.set(w.id, rootOrigId);
      emittedWbs.add(w.id);
      orderedWbs.push(w);
    }
  }

  orderedWbs.forEach((w, i) => wbsIdToNum.set(w.id, String(200 + i)));
  const rootWbsNumId = wbsIdToNum.get(rootOrigId)!;

  const wbsRows: string[][] = orderedWbs.map((w, i) => {
    const isRoot = w.id === rootOrigId;
    const parentOrig = resolvedParentOrigId.get(w.id);
    const shortName = isRoot ? safeProjShortName : (cleanField(w.code) || `WBS-${i + 1}`);
    return [
      wbsIdToNum.get(w.id)!,
      projNumId,
      rootObsId,
      String(w.sortOrder || (i + 1) * 10),
      '1',
      isRoot ? 'Y' : 'N',
      'N',
      'WS_Open',
      shortName,
      isRoot ? safeProjectName : (cleanField(w.name) || cleanField(w.code) || `WBS ${i + 1}`),
      '',
      isRoot ? '' : (parentOrig ? (wbsIdToNum.get(parentOrig) ?? rootWbsNumId) : rootWbsNumId),
      '6',
      '0.88',
      '0.0000',
      '0.0000',
      '',
      '',
      '0',
      '',
      '',
      'EC_Cmp_pct',
      'EE_Rem_hr',
      makeXerGuid(`wbs-${project.id}-${w.id}-${shortName}`),
      '',
      '',
    ];
  });
  pushTable(
    'PROJWBS',
    [
      'wbs_id',
      'proj_id',
      'obs_id',
      'seq_num',
      'est_wt',
      'proj_node_flag',
      'sum_data_flag',
      'status_code',
      'wbs_short_name',
      'wbs_name',
      'phase_id',
      'parent_wbs_id',
      'ev_user_pct',
      'ev_etc_user_value',
      'orig_cost',
      'indep_remain_total_cost',
      'ann_dscnt_rate_pct',
      'dscnt_period_type',
      'indep_remain_work_qty',
      'anticip_start_date',
      'anticip_end_date',
      'ev_compute_type',
      'ev_etc_compute_type',
      'guid',
      'tmpl_guid',
      'plan_open_state',
    ],
    wbsRows,
  );

  // 5. Resources (RSRC + RSRCRATE) — placed before TASK/TASKRSRC per P6 order
  const rsrcIdToNum = new Map<string, string>();
  const rsrcRows: string[][] = [];
  const rateRows: string[][] = [];
  const usedRsrcCodes = new Set<string>();
  resources.forEach((r, i) => {
    const numId = String(8000 + i);
    rsrcIdToNum.set(r.id, numId);
    let rCode = cleanField(r.code) || `R${i + 1}`;
    if (usedRsrcCodes.has(rCode)) {
      let n = 2;
      while (usedRsrcCodes.has(`${rCode}-${n}`)) n++;
      rCode = `${rCode}-${n}`;
    }
    usedRsrcCodes.add(rCode);
    const rate = Number.isFinite(r.standardRate) ? r.standardRate : 0;
    rsrcRows.push([
      numId,
      rCode,
      cleanField(r.name) || rCode,
      toP6RsrcType(r.type),
      currCodeToId.get(cleanField(r.currency).toUpperCase()) ?? baseCurrId,
      'Y',
    ]);
    rateRows.push([String(9000 + i), numId, rate.toFixed(4), `${safeHeaderDate(project.startDate, headerDate)} 00:00`]);
  });
  pushTable('RSRC', ['rsrc_id', 'rsrc_short_name', 'rsrc_name', 'rsrc_type', 'curr_id', 'active_flag'], rsrcRows);
  pushTable('RSRCRATE', ['rsrc_rate_id', 'rsrc_id', 'cost_per_qty', 'start_date'], rateRows);

  // 6. Activity Code Definitions (ACTVTYPE / ACTVCODE) — placed before TASKACTV
  const codeTypes = bundle.activityCodeTypes ?? [];
  const codeValues = bundle.activityCodeValues ?? [];
  const typeIdToNum = new Map<string, string>();
  const valIdToNum = new Map<string, { numId: string; numTypeId: string }>();
  if (codeTypes.length > 0) {
    const typeRows: string[][] = [];
    codeTypes.forEach((ct, i) => {
      const numId = String(3000 + i);
      typeIdToNum.set(ct.id, numId);
      typeRows.push([numId, String(ct.order || i + 1), cleanField(ct.name) || `CodeType${i + 1}`, 'AS_Global']);
    });
    pushTable('ACTVTYPE', ['actv_code_type_id', 'seq_num', 'actv_code_type', 'actv_code_type_scope'], typeRows);

    const codeRows: string[][] = [];
    codeValues.forEach((cv, i) => {
      const numTypeId = typeIdToNum.get(cv.codeTypeId);
      if (!numTypeId) return;
      const numId = String(4000 + i);
      valIdToNum.set(cv.id, { numId, numTypeId });
      codeRows.push([
        numId,
        numTypeId,
        String(cv.order || i + 1),
        cleanField(cv.code) || `V${i + 1}`,
        cleanField(cv.name) || cleanField(cv.code) || `Value ${i + 1}`,
        cleanField(cv.color),
      ]);
    });
    pushTable(
      'ACTVCODE',
      ['actv_code_id', 'actv_code_type_id', 'seq_num', 'short_name', 'actv_code_name', 'color'],
      codeRows,
    );
  }

  // 7. TASK (unique non-empty task_code, valid numeric wbs_id & clndr_id)
  const actIdToNum = new Map<string, string>();
  const usedTaskCodes = new Set<string>();
  activities.forEach((a, i) => actIdToNum.set(a.id, String(1000 + i)));
  const taskRows: string[][] = activities.map((a, i) => {
    const hrs = (a.calendarId ? calHoursById.get(a.calendarId) : undefined) ?? defHours;
    const taskType = getActivityP6Type(a);
    const durationType = getActivityDurationType(a);
    const isMile = isMilestoneType(taskType);
    const targetHrs = isMile ? 0 : Math.max(0, Number.isFinite(a.durationDays) ? a.durationDays : 0) * hrs;
    const isStartMile = taskType === 'TT_Mile';
    const isFinishMile = taskType === 'TT_FinMile';
    const mileCompleted = isStartMile
      ? Boolean(a.actualStart)
      : isFinishMile
        ? Boolean(a.actualFinish)
        : false;
    const isCompleted = isMile ? mileCompleted : Boolean(a.actualFinish);
    const remainDays =
      isMile || isCompleted
        ? 0
        : a.remainingDurationDays !== undefined && Number.isFinite(a.remainingDurationDays)
          ? Math.max(0, a.remainingDurationDays)
          : Math.max(0, a.durationDays * (1 - Math.min(100, Math.max(0, a.durationPercentComplete)) / 100));
    const remainHrs = isMile || isCompleted ? 0 : remainDays * hrs;
    const sched = schedule?.activities[a.id];
    const status = isCompleted
      ? 'TK_Complete'
      : a.actualStart
        ? 'TK_Active'
        : 'TK_NotStart';

    let tCode = cleanField(a.activityCode) || `A${1000 + i * 10}`;
    if (usedTaskCodes.has(tCode)) {
      let suffix = 2;
      while (usedTaskCodes.has(`${tCode}-${suffix}`)) suffix++;
      tCode = `${tCode}-${suffix}`;
    }
    usedTaskCodes.add(tCode);

    // Real Primavera P6 23 ALWAYS mirrors identical timestamps on BOTH act_start_date & act_end_date
    // (and target_start_date / target_end_date) for completed milestones (TK_Complete).
    // Leaving act_end_date blank on TT_Mile causes P6 to flag all downstream FS links as OOS!
    let exportTargetStart = sched ? formatXerDateTime(sched.earlyStart, '08:00') : '';
    let exportTargetEnd = sched ? formatXerDateTime(sched.earlyFinish, '16:00') : '';
    let exportActStart = formatXerDateTime(a.actualStart, '08:00');
    let exportActEnd = formatXerDateTime(a.actualFinish, '16:00');
    if (isMile) {
      if (isCompleted) {
        const mileTS = isStartMile
          ? formatXerDateTime(a.actualStart || a.actualFinish, '08:00')
          : formatXerDateTime(a.actualFinish || a.actualStart, '16:00');
        exportActStart = mileTS;
        exportActEnd = mileTS;
        if (mileTS) {
          exportTargetStart = mileTS;
          exportTargetEnd = mileTS;
        }
      } else {
        exportActStart = '';
        exportActEnd = '';
      }
    }
    const physPct = Number.isFinite(a.physicalPercentComplete)
      ? Math.max(0, Math.min(100, a.physicalPercentComplete))
      : 0;

    return [
      actIdToNum.get(a.id)!,
      projNumId,
      wbsIdToNum.get(a.wbsId) ?? rootWbsNumId,
      a.calendarId ? (calIdToNum.get(a.calendarId) ?? defCalNum) : defCalNum,
      String(physPct),
      taskType,
      durationType,
      status,
      tCode,
      cleanField(a.name) || tCode,
      String(targetHrs),
      String(remainHrs),
      exportTargetStart,
      exportTargetEnd,
      exportActStart,
      exportActEnd,
      toP6Constraint(a.constraintType),
      constraintRequiresDate(a.constraintType) ? formatXerDateTime(a.constraintDate, '08:00') : '',
      toP6Constraint(a.secondaryConstraintType),
      a.secondaryConstraintType &&
      constraintRequiresDate(a.secondaryConstraintType)
        ? formatXerDateTime(a.secondaryConstraintDate, '08:00')
        : '',
      a.percentCompleteType ?? 'CP_Phys',
      formatXerDateTime(a.expectedFinish, '16:00'),
      formatXerDateTime(a.suspendDate, '16:00'),
      formatXerDateTime(a.resumeDate, '08:00'),
    ];
  });
  pushTable(
    'TASK',
    [
      'task_id',
      'proj_id',
      'wbs_id',
      'clndr_id',
      'phys_complete_pct',
      'task_type',
      'duration_type',
      'status_code',
      'task_code',
      'task_name',
      'target_drtn_hr_cnt',
      'remain_drtn_hr_cnt',
      'target_start_date',
      'target_end_date',
      'act_start_date',
      'act_end_date',
      'cstr_type',
      'cstr_date',
      'cstr_type2',
      'cstr_date2',
      'complete_pct_type',
      'expect_end_date',
      'suspend_date',
      'resume_date',
    ],
    taskRows,
  );

  // 8. Activity Steps (TASKPROC)
  const steps = bundle.activitySteps ?? [];
  if (steps.length > 0) {
    const procRows: string[][] = [];
    steps.forEach((st, i) => {
      const numTaskId = actIdToNum.get(st.activityId);
      if (!numTaskId) return;
      procRows.push([
        String(15000 + i),
        numTaskId,
        projNumId,
        String(st.order || i + 1),
        cleanField(st.name) || `Step ${i + 1}`,
        st.completed ? 'Y' : 'N',
        String(Number.isFinite(st.weight) ? st.weight : 0),
        String(st.completed ? 100 : (Number.isFinite(st.percentComplete) ? st.percentComplete : 0)),
      ]);
    });
    pushTable(
      'TASKPROC',
      ['proc_id', 'task_id', 'proj_id', 'seq_num', 'proc_name', 'complete_flag', 'proc_wt', 'complete_pct'],
      procRows,
    );
  }

  // 9. Dependencies (TASKPRED)
  const actMap = new Map(activities.map((a) => [a.id, a]));
  const predRows: string[][] = dependencies
    .filter((d) => actIdToNum.has(d.predecessorId) && actIdToNum.has(d.successorId))
    .map((d, i) => {
      const predAct = actMap.get(d.predecessorId);
      const predHrs =
        (predAct?.calendarId ? calHoursById.get(predAct.calendarId) : undefined) ?? defHours;
      const lag = Number.isFinite(d.lagDays) ? d.lagDays : 0;
      return [
        String(5000 + i),
        actIdToNum.get(d.successorId)!,
        actIdToNum.get(d.predecessorId)!,
        projNumId,
        projNumId,
        toP6PredType(d.type),
        String(lag * predHrs),
      ];
    });
  pushTable(
    'TASKPRED',
    ['task_pred_id', 'task_id', 'pred_task_id', 'proj_id', 'pred_proj_id', 'pred_type', 'lag_hr_cnt'],
    predRows,
  );

  // 10. Resource Assignments (TASKRSRC)
  const resMap = new Map(resources.map((r) => [r.id, r]));
  const asgRows: string[][] = assignments
    .filter((a) => actIdToNum.has(a.activityId) && rsrcIdToNum.has(a.resourceId))
    .map((a, i) => {
      const r = resMap.get(a.resourceId)!;
      const rate = Number.isFinite(r.standardRate) ? r.standardRate : 0;
      const plannedU = Number.isFinite(a.plannedUnits) ? a.plannedUnits : 0;
      const actualU = Number.isFinite(a.actualUnits) ? a.actualUnits : 0;
      const remU = Number.isFinite(a.remainingUnits) ? a.remainingUnits : 0;
      const targetCost = a.plannedCostOverride ?? plannedU * rate;
      const actCost = a.actualCostOverride ?? actualU * rate;
      const remCost = a.remainingCostOverride ?? remU * rate;
      return [
        String(12000 + i),
        actIdToNum.get(a.activityId)!,
        projNumId,
        rsrcIdToNum.get(a.resourceId)!,
        String(plannedU),
        String(actualU),
        String(remU),
        rate.toFixed(4),
        (Number.isFinite(targetCost) ? targetCost : 0).toFixed(4),
        (Number.isFinite(actCost) ? actCost : 0).toFixed(4),
        (Number.isFinite(remCost) ? remCost : 0).toFixed(4),
        toP6RsrcType(r.type),
      ];
    });
  pushTable(
    'TASKRSRC',
    [
      'taskrsrc_id',
      'task_id',
      'proj_id',
      'rsrc_id',
      'target_qty',
      'act_reg_qty',
      'remain_qty',
      'cost_per_qty',
      'target_cost',
      'act_reg_cost',
      'remain_cost',
      'rsrc_type',
    ],
    asgRows,
  );

  // 11. Activity Code Assignments (TASKACTV)
  if (valIdToNum.size > 0) {
    const taskActvRows: string[][] = [];
    for (const a of activities) {
      const numTaskId = actIdToNum.get(a.id);
      if (!numTaskId || !a.codeValues) continue;
      for (const [typeId, valId] of Object.entries(a.codeValues)) {
        const mappedVal = valIdToNum.get(valId);
        const mappedType = typeIdToNum.get(typeId);
        if (!mappedVal || !mappedType) continue;
        taskActvRows.push([numTaskId, mappedType, mappedVal.numId, projNumId]);
      }
    }
    pushTable('TASKACTV', ['task_id', 'actv_code_type_id', 'actv_code_id', 'proj_id'], taskActvRows);
  }

  lines.push('%E');
  return `${lines.join('\r\n')}\r\n`;
}
