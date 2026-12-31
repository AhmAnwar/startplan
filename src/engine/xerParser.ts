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
      actualStart: parseXerDate(tr['act_start_date'], '08:00'),
      actualFinish: parseXerDate(tr['act_end_date'], '16:00'),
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
    lagCalendarMode: 'predecessor',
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

/**
 * Serialize a StartPlan `ProjectBundle` to Primavera P6 `.xer` format.
 */
export function exportXer(bundle: ProjectBundle, schedule?: ScheduleResult | null): string {
  const { project, calendars, wbsNodes, activities, dependencies, resources, assignments, exchangeRates } =
    bundle;

  const lines: string[] = [];
  const pushTable = (name: string, fields: string[], rows: string[][]) => {
    lines.push(`%T\t${name}`);
    lines.push(`%F\t${fields.join('\t')}`);
    for (const r of rows) {
      lines.push(`%R\t${r.map(cleanField).join('\t')}`);
    }
  };

  // Header
  lines.push(
    `ERMHDR\t23.12\t${project.dataDate}\tProject\tADMIN\tStartPlan\tStartPlanDB\tProject Management\t${project.baseCurrency}`,
  );

  // Assign numeric P6 IDs deterministically
  const projNumId = '1';
  const currCodeToId = new Map<string, string>();
  const currRows: string[][] = [];
  exchangeRates.forEach((fx, i) => {
    const id = String(i + 1);
    currCodeToId.set(fx.currencyCode.toUpperCase(), id);
    const p6Rate = fx.rateToBase > 0 ? 1 / fx.rateToBase : 1;
    currRows.push([id, '2', fx.currencyCode, '.', ',', fx.currencyCode, fx.currencyCode, p6Rate.toFixed(6)]);
  });
  pushTable(
    'CURRTYPE',
    ['curr_id', 'decimal_digit_cnt', 'curr_symbol', 'decimal_symbol', 'digit_group_symbol', 'curr_type', 'curr_short_name', 'base_exch_rate'],
    currRows,
  );

  const calIdToNum = new Map<string, string>();
  const calHoursById = new Map<string, number>();
  const calRows: string[][] = calendars.map((c, i) => {
    const numId = String(100 + i);
    calIdToNum.set(c.id, numId);
    calHoursById.set(c.id, c.hoursPerDay);
    return [
      numId,
      c.isDefault ? 'Y' : 'N',
      c.name,
      projNumId,
      'CA_Project',
      String(c.hoursPerDay),
      String(c.hoursPerDay * c.workingDays.filter(Boolean).length),
      serializeP6CalendarData(c),
    ];
  });
  pushTable(
    'CALENDAR',
    ['clndr_id', 'default_flag', 'clndr_name', 'proj_id', 'clndr_type', 'day_hr_cnt', 'week_hr_cnt', 'clndr_data'],
    calRows,
  );

  const defCalNum = calIdToNum.get(project.defaultCalendarId) ?? '100';
  const defHours = calHoursById.get(project.defaultCalendarId) ?? 8;

  pushTable(
    'PROJECT',
    [
      'proj_id',
      'proj_short_name',
      'clndr_id',
      'plan_start_date',
      'last_recalc_date',
      'def_complete_pct_type',
      'export_flag',
    ],
    [
      [
        projNumId,
        project.code,
        defCalNum,
        formatXerDateTime(project.startDate, '08:00'),
        formatXerDateTime(project.dataDate, '08:00'),
        project.evBasis === 'duration' ? 'CP_Drtn' : 'CP_Phys',
        'Y',
      ],
    ],
  );

  // WBS
  const wbsIdToNum = new Map<string, string>();
  wbsNodes.forEach((w, i) => wbsIdToNum.set(w.id, String(200 + i)));
  const wbsRows: string[][] = wbsNodes.map((w, i) => [
    wbsIdToNum.get(w.id)!,
    projNumId,
    String(w.sortOrder || (i + 1) * 10),
    w.parentId === null ? 'Y' : 'N',
    w.code,
    w.name,
    w.parentId ? (wbsIdToNum.get(w.parentId) ?? '') : '',
  ]);
  pushTable(
    'PROJWBS',
    ['wbs_id', 'proj_id', 'seq_num', 'proj_node_flag', 'wbs_short_name', 'wbs_name', 'parent_wbs_id'],
    wbsRows,
  );

  // Tasks
  const actIdToNum = new Map<string, string>();
  activities.forEach((a, i) => actIdToNum.set(a.id, String(1000 + i)));
  const taskRows: string[][] = activities.map((a) => {
    const hrs = (a.calendarId ? calHoursById.get(a.calendarId) : undefined) ?? defHours;
    const taskType = getActivityP6Type(a);
    const durationType = getActivityDurationType(a);
    const isMile = isMilestoneType(taskType);
    const targetHrs = isMile ? 0 : a.durationDays * hrs;
    const isStartMile = taskType === 'TT_Mile';
    const isFinishMile = taskType === 'TT_FinMile';
    const mileCompleted = isStartMile
      ? Boolean(a.actualStart)
      : isFinishMile
        ? Boolean(a.actualFinish)
        : false;
    const isCompleted = isMile
      ? mileCompleted
      : Boolean(a.actualFinish);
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

    // Real Primavera P6 .xer leaves act_end_date empty for TT_Mile and act_start_date empty for TT_FinMile.
    const exportActStart = isFinishMile ? '' : formatXerDateTime(a.actualStart, '08:00');
    const exportActEnd = isStartMile ? '' : formatXerDateTime(a.actualFinish, '16:00');

    return [
      actIdToNum.get(a.id)!,
      projNumId,
      wbsIdToNum.get(a.wbsId) ?? '200',
      a.calendarId ? (calIdToNum.get(a.calendarId) ?? defCalNum) : defCalNum,
      String(a.physicalPercentComplete),
      taskType,
      durationType,
      status,
      a.activityCode,
      a.name,
      String(targetHrs),
      String(remainHrs),
      sched ? `${sched.earlyStart} 08:00` : '',
      sched ? `${sched.earlyFinish} 16:00` : '',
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

  // Dependencies (TASKPRED)
  const actMap = new Map(activities.map((a) => [a.id, a]));
  const predRows: string[][] = dependencies
    .filter((d) => actIdToNum.has(d.predecessorId) && actIdToNum.has(d.successorId))
    .map((d, i) => {
      const predAct = actMap.get(d.predecessorId);
      const predHrs =
        (predAct?.calendarId ? calHoursById.get(predAct.calendarId) : undefined) ?? defHours;
      return [
        String(5000 + i),
        actIdToNum.get(d.successorId)!,
        actIdToNum.get(d.predecessorId)!,
        projNumId,
        projNumId,
        toP6PredType(d.type),
        String(d.lagDays * predHrs),
      ];
    });
  pushTable(
    'TASKPRED',
    ['task_pred_id', 'task_id', 'pred_task_id', 'proj_id', 'pred_proj_id', 'pred_type', 'lag_hr_cnt'],
    predRows,
  );

  // Resources (RSRC + RSRCRATE)
  const rsrcIdToNum = new Map<string, string>();
  const rsrcRows: string[][] = [];
  const rateRows: string[][] = [];
  resources.forEach((r, i) => {
    const numId = String(8000 + i);
    rsrcIdToNum.set(r.id, numId);
    rsrcRows.push([
      numId,
      r.code,
      r.name,
      toP6RsrcType(r.type),
      currCodeToId.get(r.currency.toUpperCase()) ?? '1',
      'Y',
    ]);
    rateRows.push([String(9000 + i), numId, r.standardRate.toFixed(4), `${project.startDate} 00:00`]);
  });
  pushTable('RSRC', ['rsrc_id', 'rsrc_short_name', 'rsrc_name', 'rsrc_type', 'curr_id', 'active_flag'], rsrcRows);
  pushTable('RSRCRATE', ['rsrc_rate_id', 'rsrc_id', 'cost_per_qty', 'start_date'], rateRows);

  // Resource Assignments (TASKRSRC)
  const resMap = new Map(resources.map((r) => [r.id, r]));
  const asgRows: string[][] = assignments
    .filter((a) => actIdToNum.has(a.activityId) && rsrcIdToNum.has(a.resourceId))
    .map((a, i) => {
      const r = resMap.get(a.resourceId)!;
      const targetCost = a.plannedCostOverride ?? a.plannedUnits * r.standardRate;
      const actCost = a.actualCostOverride ?? a.actualUnits * r.standardRate;
      const remCost = a.remainingCostOverride ?? a.remainingUnits * r.standardRate;
      return [
        String(12000 + i),
        actIdToNum.get(a.activityId)!,
        projNumId,
        rsrcIdToNum.get(a.resourceId)!,
        String(a.plannedUnits),
        String(a.actualUnits),
        String(a.remainingUnits),
        r.standardRate.toFixed(4),
        targetCost.toFixed(4),
        actCost.toFixed(4),
        remCost.toFixed(4),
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

  // Activity Codes (ACTVTYPE / ACTVCODE / TASKACTV)
  const codeTypes = bundle.activityCodeTypes ?? [];
  const codeValues = bundle.activityCodeValues ?? [];
  if (codeTypes.length > 0) {
    const typeIdToNum = new Map<string, string>();
    const typeRows: string[][] = [];
    codeTypes.forEach((ct, i) => {
      const numId = String(3000 + i);
      typeIdToNum.set(ct.id, numId);
      typeRows.push([numId, String(ct.order || i + 1), ct.name, 'AS_Global']);
    });
    pushTable('ACTVTYPE', ['actv_code_type_id', 'seq_num', 'actv_code_type', 'actv_code_type_scope'], typeRows);

    const valIdToNum = new Map<string, { numId: string; numTypeId: string }>();
    const codeRows: string[][] = [];
    codeValues.forEach((cv, i) => {
      const numTypeId = typeIdToNum.get(cv.codeTypeId);
      if (!numTypeId) return;
      const numId = String(4000 + i);
      valIdToNum.set(cv.id, { numId, numTypeId });
      codeRows.push([numId, numTypeId, String(cv.order || i + 1), cv.code, cv.name, cv.color ?? '']);
    });
    pushTable(
      'ACTVCODE',
      ['actv_code_id', 'actv_code_type_id', 'seq_num', 'short_name', 'actv_code_name', 'color'],
      codeRows,
    );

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
    if (taskActvRows.length > 0) {
      pushTable('TASKACTV', ['task_id', 'actv_code_type_id', 'actv_code_id', 'proj_id'], taskActvRows);
    }
  }

  // Activity Steps (TASKPROC)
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
        st.name,
        st.completed ? 'Y' : 'N',
        String(st.weight),
        String(st.completed ? 100 : st.percentComplete),
      ]);
    });
    if (procRows.length > 0) {
      pushTable(
        'TASKPROC',
        ['proc_id', 'task_id', 'proj_id', 'seq_num', 'proc_name', 'complete_flag', 'proc_wt', 'complete_pct'],
        procRows,
      );
    }
  }

  lines.push('%E');
  return lines.join('\r\n');
}
