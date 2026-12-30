/**
 * Pure Excel / CSV / Google Sheets Resource & Assignment Import Engine (StartPlan v3.2).
 * Modeled after Primavera P6 (RSRC + TASKRSRC).
 * Supports multi-sheet .xlsx auto-detection, single-sheet fallback, direct TSV Copy/Paste,
 * EN/AR/P6 header auto-mapping, 3 conflict modes, cross-batch Resource ID resolution,
 * row-level diagnostics, and downloadable 2-sheet .xlsx template generation.
 *
 * Zero React / Dexie / DOM imports.
 */

import * as XLSX from 'xlsx';
import { RESOURCE_CURVES } from '@/engine/resourceCurves';
import {
  findMissingUnits,
  findUnitByAbbreviation,
  normalizeUnitAbbreviation,
  type UnitOfMeasure,
} from '@/utils/unitsOfMeasure';
import type {
  Activity,
  Project,
  RateUnit,
  Resource,
  ResourceAssignment,
  ResourceCurveId,
  ResourceType,
  WorkCalendar,
} from '@/types/domain';

export type ResourceFieldKey =
  | 'ignore'
  | 'code'
  | 'name'
  | 'nameAr'
  | 'type'
  | 'unit'
  | 'rate'
  | 'currency'
  | 'maxUnitsPerDay'
  | 'calendar';

export type AssignmentFieldKey =
  | 'ignore'
  | 'activityCode'
  | 'resourceCode'
  | 'budgetedUnits'
  | 'actualUnits'
  | 'remainingUnits'
  | 'budgetedCost'
  | 'curve';

export type ResourceConflictMode =
  | 'upsert'
  | 'add_only'
  | 'replace_activity_assignments';

export interface ParsedTableSheet {
  sheetName: string;
  headers: string[];
  rows: string[][];
}

export interface ParsedResourceWorkbook {
  sheetNames: string[];
  resourcesSheet: ParsedTableSheet | null;
  assignmentsSheet: ParsedTableSheet | null;
  detectedFormat: 'xlsx' | 'csv' | 'tsv';
}

export interface ResourceFieldDef {
  id: ResourceFieldKey;
  labelEn: string;
  labelAr: string;
  required?: boolean;
}

export interface AssignmentFieldDef {
  id: AssignmentFieldKey;
  labelEn: string;
  labelAr: string;
  required?: boolean;
}

export const RESOURCE_IMPORT_FIELDS: readonly ResourceFieldDef[] = [
  { id: 'ignore', labelEn: '— Ignore —', labelAr: '— تجاهل —' },
  { id: 'code', labelEn: 'Resource ID *', labelAr: 'كود المورد *', required: true },
  { id: 'name', labelEn: 'Resource Name *', labelAr: 'اسم المورد *', required: true },
  { id: 'nameAr', labelEn: 'Resource Name (AR)', labelAr: 'اسم المورد (AR)' },
  { id: 'type', labelEn: 'Resource Type', labelAr: 'نوع المورد' },
  { id: 'unit', labelEn: 'Unit of Measure', labelAr: 'وحدة القياس' },
  { id: 'rate', labelEn: 'Standard Rate', labelAr: 'السعر القياسي' },
  { id: 'currency', labelEn: 'Currency', labelAr: 'العملة' },
  { id: 'maxUnitsPerDay', labelEn: 'Max Units/Day', labelAr: 'الحد الأقصى يومياً' },
  { id: 'calendar', labelEn: 'Calendar', labelAr: 'التقويم' },
];

export const ASSIGNMENT_IMPORT_FIELDS: readonly AssignmentFieldDef[] = [
  { id: 'ignore', labelEn: '— Ignore —', labelAr: '— تجاهل —' },
  { id: 'activityCode', labelEn: 'Activity ID *', labelAr: 'كود النشاط *', required: true },
  { id: 'resourceCode', labelEn: 'Resource ID *', labelAr: 'كود المورد *', required: true },
  { id: 'budgetedUnits', labelEn: 'Budgeted Units', labelAr: 'الوحدات المخططة' },
  { id: 'actualUnits', labelEn: 'Actual Units', labelAr: 'الوحدات الفعلية' },
  { id: 'remainingUnits', labelEn: 'Remaining Units', labelAr: 'الوحدات المتبقية' },
  { id: 'budgetedCost', labelEn: 'Budgeted Cost', labelAr: 'التكلفة المخططة' },
  { id: 'curve', labelEn: 'Resource Curve', labelAr: 'منحنى التوزيع' },
];

function norm(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_\-./()]+/g, '');
}

const RESOURCE_SYNONYMS: Array<{ field: Exclude<ResourceFieldKey, 'ignore'>; terms: string[] }> = [
  {
    field: 'code',
    terms: ['resourceid', 'rsrcshortname', 'rsrcid', 'code', 'rescode', 'id', 'كودالمورد', 'رمزالمورد', 'الكود', 'الرمز'],
  },
  {
    field: 'nameAr',
    terms: ['resourcenamear', 'namear', 'arabicname', 'اسمالموردبالعربية', 'الاسمعربي'],
  },
  {
    field: 'name',
    terms: ['resourcename', 'rsrcname', 'name', 'title', 'اسمالمورد', 'الاسم'],
  },
  {
    field: 'type',
    terms: ['resourcetype', 'rsrctype', 'type', 'النوع', 'نوعالمورد', 'نوع'],
  },
  {
    field: 'unit',
    terms: ['unitofmeasure', 'unitlabel', 'unit', 'uom', 'وحدةالقياس', 'الوحدة', 'وحدة'],
  },
  {
    field: 'rate',
    terms: ['standardrate', 'unitcost', 'costperqty', 'rate', 'price', 'cost', 'السعر', 'السعرالقياسي', 'التكلفة'],
  },
  {
    field: 'currency',
    terms: ['currency', 'curr', 'fx', 'العملة', 'عملة'],
  },
  {
    field: 'maxUnitsPerDay',
    terms: ['maxunitsperday', 'maxunits', 'maxqtyperhr', 'dailylimit', 'الحدالأقصىيومياً', 'الحدالاقصىيوميا', 'الحدالأقصى'],
  },
  {
    field: 'calendar',
    terms: ['calendar', 'clndr', 'calendarname', 'التقويم', 'تقويم'],
  },
];

const ASSIGNMENT_SYNONYMS: Array<{ field: Exclude<AssignmentFieldKey, 'ignore'>; terms: string[] }> = [
  {
    field: 'activityCode',
    terms: ['activityid', 'taskcode', 'activitycode', 'taskid', 'كودالنشاط', 'رمزالنشاط'],
  },
  {
    field: 'resourceCode',
    terms: ['resourceid', 'rsrcshortname', 'resourcecode', 'rsrcid', 'كودالمورد', 'رمزالمورد'],
  },
  {
    field: 'budgetedUnits',
    terms: ['budgetedunits', 'plannedunits', 'targetqty', 'budgetedqty', 'units', 'الوحداتالمخططة', 'وحداتمخططة'],
  },
  {
    field: 'actualUnits',
    terms: ['actualunits', 'actqty', 'actualqty', 'الوحداتالفعلية', 'وحداتفعلية'],
  },
  {
    field: 'remainingUnits',
    terms: ['remainingunits', 'remainqty', 'remunits', 'remainingqty', 'الوحداتالمتبقية', 'وحداتمتبقية'],
  },
  {
    field: 'budgetedCost',
    terms: ['budgetedcost', 'plannedcost', 'targetcost', 'cost', 'التكلفةالمخططة', 'تكلفةمخططة', 'التكلفة'],
  },
  {
    field: 'curve',
    terms: ['resourcecurve', 'curve', 'distributioncurve', 'curvename', 'curvid', 'منحنىالتوزيع', 'المنحنى'],
  },
];

function autoMapWithSynonyms<K extends string>(
  headers: string[],
  synonyms: Array<{ field: K; terms: string[] }>,
): Array<K | 'ignore'> {
  const used = new Set<string>();
  return headers.map((raw) => {
    const n = norm(raw);
    if (!n) return 'ignore';
    for (const s of synonyms) {
      if (used.has(s.field)) continue;
      if (s.terms.includes(n)) {
        used.add(s.field);
        return s.field;
      }
    }
    for (const s of synonyms) {
      if (used.has(s.field)) continue;
      if (s.terms.some((t) => t.length >= 4 && n.includes(t))) {
        used.add(s.field);
        return s.field;
      }
    }
    return 'ignore';
  });
}

export function autoMapResourceHeaders(headers: string[]): ResourceFieldKey[] {
  return autoMapWithSynonyms(headers, RESOURCE_SYNONYMS);
}

export function autoMapAssignmentHeaders(headers: string[]): AssignmentFieldKey[] {
  return autoMapWithSynonyms(headers, ASSIGNMENT_SYNONYMS);
}

function splitDelimitedLine(line: string, delimiter: '\t' | ','): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * Parses direct Copy/Paste TSV/CSV text from Excel or Google Sheets.
 */
export function parseResourceTsv(
  rawText: string,
  targetKind: 'resources' | 'assignments',
): ParsedTableSheet {
  const clean = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = clean.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length === 0) {
    return { sheetName: targetKind === 'resources' ? 'Resources' : 'Assignments', headers: [], rows: [] };
  }
  const first = lines[0]!;
  const tabs = (first.match(/\t/g) ?? []).length;
  const commas = (first.match(/,/g) ?? []).length;
  const delim: '\t' | ',' = tabs >= 1 || tabs >= commas ? '\t' : ',';
  const matrix = lines.map((l) => splitDelimitedLine(l, delim));
  const headers = matrix[0] ?? [];
  const colCount = headers.length;
  const rows = matrix.slice(1).map((r) => {
    const padded = r.slice(0, colCount);
    while (padded.length < colCount) padded.push('');
    return padded;
  });
  return {
    sheetName: targetKind === 'resources' ? 'Resources' : 'Assignments',
    headers,
    rows,
  };
}

function sheetToParsed(ws: XLSX.WorkSheet, sheetName: string): ParsedTableSheet | null {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: '',
    blankrows: false,
  });
  if (matrix.length === 0) return null;
  const headers = (matrix[0] ?? []).map((c) => String(c ?? '').trim());
  const colCount = headers.length;
  const rows = matrix
    .slice(1)
    .map((r) => Array.from({ length: colCount }, (_, i) => String(r[i] ?? '').trim()))
    .filter((r) => r.some((c) => c.length > 0));
  return { sheetName, headers, rows };
}

function classifySheetKind(name: string, headers: string[]): 'resources' | 'assignments' | null {
  const sn = norm(name);
  if (
    sn === 'assignments' ||
    sn === 'taskrsrc' ||
    sn === 'resourceassignments' ||
    sn.includes('assign') ||
    sn.includes('تعيين')
  ) {
    return 'assignments';
  }
  if (sn === 'resources' || sn === 'rsrc' || sn.includes('resource') || sn.includes('مورد') || sn.includes('موارد')) {
    return 'resources';
  }

  // Header-based fallback for single-sheet .xlsx / .csv uploads
  const asgMap = autoMapAssignmentHeaders(headers);
  if (asgMap.includes('activityCode') && asgMap.includes('resourceCode')) {
    return 'assignments';
  }
  const resMap = autoMapResourceHeaders(headers);
  if (resMap.includes('code') && (resMap.includes('name') || resMap.includes('rate') || resMap.includes('type'))) {
    return 'resources';
  }
  return null;
}

/**
 * Parses an Excel (.xlsx / .xls) or CSV buffer and auto-detects both Resources (RSRC)
 * and Assignments (TASKRSRC) sheets inside a single workbook.
 */
export function parseResourceWorkbook(
  data: ArrayBuffer | Uint8Array,
  filename?: string,
): ParsedResourceWorkbook {
  const wb = XLSX.read(data, { type: 'array' });
  let resourcesSheet: ParsedTableSheet | null = null;
  let assignmentsSheet: ParsedTableSheet | null = null;

  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const parsed = sheetToParsed(ws, name);
    if (!parsed || parsed.headers.length === 0) continue;
    const kind = classifySheetKind(name, parsed.headers);
    if (kind === 'resources' && !resourcesSheet) resourcesSheet = parsed;
    else if (kind === 'assignments' && !assignmentsSheet) assignmentsSheet = parsed;
  }

  // If single unclassified sheet exists, default to resources when code/name found
  if (!resourcesSheet && !assignmentsSheet && wb.SheetNames.length === 1) {
    const name = wb.SheetNames[0]!;
    const ws = wb.Sheets[name];
    if (ws) {
      const parsed = sheetToParsed(ws, name);
      if (parsed && parsed.headers.length > 0) resourcesSheet = parsed;
    }
  }

  return {
    sheetNames: wb.SheetNames,
    resourcesSheet,
    assignmentsSheet,
    detectedFormat: filename?.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx',
  };
}

function parseResourceType(raw: string): { type: ResourceType; warning?: string } {
  const n = raw.trim().toLowerCase();
  if (!n) return { type: 'labor' };
  if (n.includes('labor') || n.includes('labour') || n === 'rt_labor' || n.includes('عمالة') || n.includes('عمل')) {
    return { type: 'labor' };
  }
  if (n.includes('equip') || n === 'rt_equip' || n.includes('معد')) {
    return { type: 'equipment' };
  }
  if (n.includes('mat') || n === 'rt_mat' || n.includes('مواد') || n.includes('خام')) {
    return { type: 'material' };
  }
  if (n.includes('fix') || n.includes('ثابت')) {
    return { type: 'fixed' };
  }
  return { type: 'labor', warning: `Unknown type "${raw}" (defaulted to Labor)` };
}

function inferRateUnit(type: ResourceType, unitRaw: string): RateUnit {
  const u = unitRaw.trim().toLowerCase();
  if (u.includes('hr') || u.includes('hour') || u.includes('ساع')) return 'hour';
  if (u.includes('day') || u.includes('يوم')) return 'day';
  if (type === 'fixed') return 'lump_sum';
  if (type === 'material') return 'unit';
  return 'day';
}

function parseCurveId(raw: string): { curveId: ResourceCurveId; warning?: string } {
  const n = norm(raw);
  if (!n) return { curveId: 'linear' };
  for (const c of RESOURCE_CURVES) {
    if (norm(c.id) === n || norm(c.labelEn) === n || norm(c.labelAr) === n) {
      return { curveId: c.id };
    }
  }
  if (n.includes('bell') || n.includes('ناقوس')) return { curveId: 'bell_shaped' };
  if (n.includes('front') || n.includes('بداية')) return { curveId: 'front_loaded' };
  if (n.includes('back') || n.includes('نهاية')) return { curveId: 'back_loaded' };
  if (n.includes('tri') || n.includes('مثلث')) return { curveId: 'triangular' };
  if (n.includes('trap') || n.includes('منحرف')) return { curveId: 'trapezoidal' };
  if (n.includes('double') || n.includes('ذروتان')) return { curveId: 'double_peak' };
  if (n.includes('early') || n.includes('مبكرة')) return { curveId: 'early_peak' };
  if (n.includes('late') || n.includes('متأخرة')) return { curveId: 'late_peak' };
  return { curveId: 'linear', warning: `Unknown curve "${raw}" (defaulted to Linear)` };
}

function parseNumberStrict(raw: string): number | null {
  const cleaned = raw.replace(/[,$\s]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export interface ResourceRowPreview {
  rowIndex: number;
  action: 'new' | 'update' | 'skip' | 'error';
  code: string;
  name: string;
  type: ResourceType;
  unitLabel?: string;
  rate: number;
  currency: string;
  errors: string[];
  warnings: string[];
  resource?: Resource;
}

export interface AssignmentRowPreview {
  rowIndex: number;
  action: 'new' | 'update' | 'replace' | 'skip' | 'error';
  activityCode: string;
  resourceCode: string;
  budgetedUnits: number;
  actualUnits: number;
  remainingUnits: number;
  budgetedCost: number | null;
  curveId: ResourceCurveId;
  errors: string[];
  warnings: string[];
  assignment?: ResourceAssignment;
}

export interface ResourceImportPlan {
  resourcePreviews: ResourceRowPreview[];
  assignmentPreviews: AssignmentRowPreview[];
  newResources: Resource[];
  updatedResources: Resource[];
  newAssignments: ResourceAssignment[];
  updatedAssignments: ResourceAssignment[];
  /** Activity IDs whose existing assignments should be deleted before inserting imported ones */
  replaceActivityIds: string[];
  /** Brand-new unit abbreviations not currently in the managed Units of Measure list */
  missingUnits: string[];
  counts: {
    newResources: number;
    updatedResources: number;
    skippedResources: number;
    errorResources: number;
    newAssignments: number;
    updatedAssignments: number;
    replacedActivities: number;
    skippedAssignments: number;
    errorAssignments: number;
  };
}

export interface BuildResourceImportPlanInput {
  project: Project;
  calendars: WorkCalendar[];
  activities: Activity[];
  existingResources: Resource[];
  existingAssignments: ResourceAssignment[];
  unitsOfMeasure?: readonly UnitOfMeasure[];
  conflictMode: ResourceConflictMode;
  resourcesRows?: string[][];
  resourcesMapping?: ResourceFieldKey[];
  assignmentsRows?: string[][];
  assignmentsMapping?: AssignmentFieldKey[];
  idSeed?: string;
}

const VALID_CURRENCIES = new Set(['EGP', 'USD', 'SAR', 'AED', 'EUR', 'GBP', 'KWD', 'QAR', 'OMR', 'JOD']);

/**
 * Validates and constructs a unified, atomic Resource + Assignment import plan.
 * Assignments can safely reference new Resources introduced in the same batch!
 */
export function buildResourceImportPlan(
  input: BuildResourceImportPlanInput,
): ResourceImportPlan {
  const {
    project,
    calendars,
    activities,
    existingResources,
    existingAssignments,
    unitsOfMeasure,
    conflictMode,
    resourcesRows = [],
    resourcesMapping = [],
    assignmentsRows = [],
    assignmentsMapping = [],
    idSeed = `rimp-${Date.now()}`,
  } = input;

  const existingResByCode = new Map<string, Resource>();
  for (const r of existingResources) existingResByCode.set(r.code.trim().toLowerCase(), r);

  const calByKey = new Map<string, WorkCalendar>();
  for (const c of calendars) {
    calByKey.set(c.id.toLowerCase(), c);
    calByKey.set(c.name.trim().toLowerCase(), c);
    calByKey.set(c.nameAr.trim().toLowerCase(), c);
  }

  const actByCode = new Map<string, Activity>();
  for (const a of activities) actByCode.set(a.activityCode.trim().toLowerCase(), a);

  const resourcePreviews: ResourceRowPreview[] = [];
  const newResources: Resource[] = [];
  const updatedResources: Resource[] = [];
  const seenResCodes = new Set<string>();
  const resolvedResByCode = new Map<string, Resource>(existingResByCode);
  const candidateNewUnits: string[] = [];

  // ---------- 1. RESOURCES ----------
  for (let i = 0; i < resourcesRows.length; i++) {
    const row = resourcesRows[i]!;
    const get = (field: ResourceFieldKey): string => {
      const idx = resourcesMapping.indexOf(field);
      return idx >= 0 ? (row[idx] ?? '').trim() : '';
    };

    const code = get('code');
    const name = get('name');
    const nameAr = get('nameAr');
    const typeRaw = get('type');
    const unitRaw = get('unit');
    const rateRaw = get('rate');
    const currRaw = get('currency').toUpperCase();
    const maxRaw = get('maxUnitsPerDay');
    const calRaw = get('calendar');

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!code) errors.push('Missing Resource ID');
    else if (seenResCodes.has(code.toLowerCase())) {
      errors.push(`Duplicate Resource ID "${code}" in sheet`);
    }

    const existing = code ? existingResByCode.get(code.toLowerCase()) : undefined;

    if (existing && conflictMode === 'add_only') {
      seenResCodes.add(code.toLowerCase());
      resourcePreviews.push({
        rowIndex: i + 1,
        action: 'skip',
        code,
        name: name || existing.name,
        type: existing.type,
        rate: existing.standardRate,
        currency: existing.currency,
        errors: [],
        warnings: ['Skipped: Resource ID already exists (Add New Only)'],
      });
      continue;
    }

    if (!existing && !name && !nameAr) {
      errors.push('Missing Resource Name');
    }

    const parsedType = typeRaw
      ? parseResourceType(typeRaw)
      : { type: existing?.type ?? ('labor' as ResourceType) };
    if (parsedType.warning) warnings.push(parsedType.warning);

    let rate = existing?.standardRate ?? 0;
    if (rateRaw !== '') {
      const num = parseNumberStrict(rateRaw);
      if (num === null || num < 0) errors.push(`Invalid rate "${rateRaw}"`);
      else rate = num;
    }

    let maxUnitsPerDay = existing?.maxUnitsPerDay;
    if (maxRaw !== '') {
      const num = parseNumberStrict(maxRaw);
      if (num === null || num < 0) errors.push(`Invalid Max Units/Day "${maxRaw}"`);
      else maxUnitsPerDay = num;
    }

    let currency = existing?.currency ?? project.baseCurrency;
    if (currRaw) {
      if (VALID_CURRENCIES.has(currRaw) || currRaw === project.baseCurrency.toUpperCase()) {
        currency = currRaw;
      } else {
        currency = project.baseCurrency;
        warnings.push(`Unknown currency "${currRaw}" (defaulted to ${project.baseCurrency})`);
      }
    }

    let calendarId = existing?.calendarId;
    if (calRaw) {
      const cal = calByKey.get(calRaw.toLowerCase());
      if (cal) calendarId = cal.id;
      else warnings.push(`Calendar "${calRaw}" not found (using default)`);
    }

    if (errors.length > 0) {
      resourcePreviews.push({
        rowIndex: i + 1,
        action: 'error',
        code,
        name: name || nameAr || '',
        type: parsedType.type,
        rate,
        currency,
        errors,
        warnings,
      });
      continue;
    }

    seenResCodes.add(code.toLowerCase());
    let finalUnitLabel =
      unitRaw || existing?.unitLabel || (parsedType.type === 'material' ? 'unit' : 'day');
    if (unitRaw && unitsOfMeasure) {
      const matchedUnit = findUnitByAbbreviation(unitRaw, unitsOfMeasure);
      if (matchedUnit) {
        finalUnitLabel = normalizeUnitAbbreviation(unitRaw, unitsOfMeasure);
      } else {
        finalUnitLabel = unitRaw;
        candidateNewUnits.push(unitRaw);
        warnings.push('New unit will be added to Units of Measure');
      }
    }
    const resObj: Resource = existing
      ? {
          ...existing,
          name: name || existing.name,
          nameAr: nameAr || existing.nameAr,
          type: parsedType.type,
          rateUnit: unitRaw ? inferRateUnit(parsedType.type, unitRaw) : existing.rateUnit,
          unitLabel: finalUnitLabel,
          standardRate: rate,
          currency,
          maxUnitsPerDay,
          calendarId,
        }
      : {
          id: `${idSeed}-res-${newResources.length + 1}`,
          projectId: project.id,
          code,
          name: name || nameAr,
          nameAr: nameAr || name,
          type: parsedType.type,
          rateUnit: inferRateUnit(parsedType.type, finalUnitLabel),
          unitLabel: finalUnitLabel,
          standardRate: rate,
          currency,
          maxUnitsPerDay,
          calendarId,
        };

    resolvedResByCode.set(code.toLowerCase(), resObj);
    if (existing) updatedResources.push(resObj);
    else newResources.push(resObj);

    resourcePreviews.push({
      rowIndex: i + 1,
      action: existing ? 'update' : 'new',
      code: resObj.code,
      name: resObj.name,
      type: resObj.type,
      unitLabel: resObj.unitLabel,
      rate: resObj.standardRate,
      currency: resObj.currency,
      errors: [],
      warnings,
      resource: resObj,
    });
  }

  // ---------- 2. ASSIGNMENTS ----------
  const existingAsgByKey = new Map<string, ResourceAssignment>();
  for (const a of existingAssignments) {
    existingAsgByKey.set(`${a.activityId}::${a.resourceId}`, a);
  }

  const assignmentPreviews: AssignmentRowPreview[] = [];
  const newAssignments: ResourceAssignment[] = [];
  const updatedAssignments: ResourceAssignment[] = [];
  const seenAsgKeys = new Set<string>();
  const replaceActivityIdSet = new Set<string>();

  for (let i = 0; i < assignmentsRows.length; i++) {
    const row = assignmentsRows[i]!;
    const get = (field: AssignmentFieldKey): string => {
      const idx = assignmentsMapping.indexOf(field);
      return idx >= 0 ? (row[idx] ?? '').trim() : '';
    };

    const activityCode = get('activityCode');
    const resourceCode = get('resourceCode');
    const budUnitsRaw = get('budgetedUnits');
    const actUnitsRaw = get('actualUnits');
    const remUnitsRaw = get('remainingUnits');
    const budCostRaw = get('budgetedCost');
    const curveRaw = get('curve');

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!activityCode) errors.push('Missing Activity ID');
    if (!resourceCode) errors.push('Missing Resource ID');

    const act = activityCode ? actByCode.get(activityCode.toLowerCase()) : undefined;
    if (activityCode && !act) errors.push(`Unknown Activity ID "${activityCode}"`);

    const res = resourceCode ? resolvedResByCode.get(resourceCode.toLowerCase()) : undefined;
    if (resourceCode && !res) {
      errors.push(`Resource ID "${resourceCode}" not found in project or Resources sheet`);
    }

    const pairKey = act && res ? `${act.id}::${res.id}` : '';
    if (pairKey && seenAsgKeys.has(pairKey)) {
      errors.push(`Duplicate assignment (${activityCode}, ${resourceCode}) in sheet`);
    }

    const existingAsg = pairKey ? existingAsgByKey.get(pairKey) : undefined;

    if (act && conflictMode === 'replace_activity_assignments') {
      replaceActivityIdSet.add(act.id);
    }

    if (existingAsg && conflictMode === 'add_only') {
      seenAsgKeys.add(pairKey);
      assignmentPreviews.push({
        rowIndex: i + 1,
        action: 'skip',
        activityCode,
        resourceCode,
        budgetedUnits: existingAsg.plannedUnits,
        actualUnits: existingAsg.actualUnits,
        remainingUnits: existingAsg.remainingUnits,
        budgetedCost: existingAsg.plannedCostOverride ?? null,
        curveId: existingAsg.curveId ?? 'linear',
        errors: [],
        warnings: ['Skipped: Assignment already exists (Add New Only)'],
      });
      continue;
    }

    let budgetedUnits = existingAsg && conflictMode === 'upsert' ? existingAsg.plannedUnits : 0;
    if (budUnitsRaw !== '') {
      const n = parseNumberStrict(budUnitsRaw);
      if (n === null || n < 0) errors.push(`Invalid Budgeted Units "${budUnitsRaw}"`);
      else budgetedUnits = n;
    }

    let actualUnits = existingAsg && conflictMode === 'upsert' ? existingAsg.actualUnits : 0;
    if (actUnitsRaw !== '') {
      const n = parseNumberStrict(actUnitsRaw);
      if (n === null || n < 0) errors.push(`Invalid Actual Units "${actUnitsRaw}"`);
      else actualUnits = n;
    }

    let remainingUnits = Math.max(0, budgetedUnits - actualUnits);
    if (remUnitsRaw !== '') {
      const n = parseNumberStrict(remUnitsRaw);
      if (n === null || n < 0) errors.push(`Invalid Remaining Units "${remUnitsRaw}"`);
      else remainingUnits = n;
    }

    let budgetedCost: number | null = null;
    if (budCostRaw !== '') {
      const n = parseNumberStrict(budCostRaw);
      if (n === null || n < 0) errors.push(`Invalid Budgeted Cost "${budCostRaw}"`);
      else budgetedCost = n;
    }

    const curveRes = curveRaw
      ? parseCurveId(curveRaw)
      : { curveId: existingAsg?.curveId ?? ('linear' as ResourceCurveId) };
    if (curveRes.warning) warnings.push(curveRes.warning);

    if (errors.length > 0 || !act || !res) {
      assignmentPreviews.push({
        rowIndex: i + 1,
        action: 'error',
        activityCode,
        resourceCode,
        budgetedUnits,
        actualUnits,
        remainingUnits,
        budgetedCost,
        curveId: curveRes.curveId,
        errors,
        warnings,
      });
      continue;
    }

    seenAsgKeys.add(pairKey);

    const isUpdate = conflictMode === 'upsert' && Boolean(existingAsg);
    const asgObj: ResourceAssignment = isUpdate && existingAsg
      ? {
          ...existingAsg,
          plannedUnits: budgetedUnits,
          actualUnits,
          remainingUnits,
          plannedCostOverride: budgetedCost !== null ? budgetedCost : existingAsg.plannedCostOverride,
          curveId: curveRes.curveId,
        }
      : {
          id: `${idSeed}-asg-${newAssignments.length + 1}`,
          projectId: project.id,
          activityId: act.id,
          resourceId: res.id,
          plannedUnits: budgetedUnits,
          actualUnits,
          remainingUnits,
          plannedCostOverride: budgetedCost !== null ? budgetedCost : undefined,
          curveId: curveRes.curveId,
        };

    if (isUpdate) updatedAssignments.push(asgObj);
    else newAssignments.push(asgObj);

    const action =
      conflictMode === 'replace_activity_assignments'
        ? 'replace'
        : isUpdate
          ? 'update'
          : 'new';

    assignmentPreviews.push({
      rowIndex: i + 1,
      action,
      activityCode: act.activityCode,
      resourceCode: res.code,
      budgetedUnits,
      actualUnits,
      remainingUnits,
      budgetedCost,
      curveId: curveRes.curveId,
      errors: [],
      warnings,
      assignment: asgObj,
    });
  }

  const missingUnits = unitsOfMeasure ? findMissingUnits(candidateNewUnits, unitsOfMeasure) : [];

  return {
    resourcePreviews,
    assignmentPreviews,
    newResources,
    updatedResources,
    newAssignments,
    updatedAssignments,
    replaceActivityIds: [...replaceActivityIdSet],
    missingUnits,
    counts: {
      newResources: newResources.length,
      updatedResources: updatedResources.length,
      skippedResources: resourcePreviews.filter((r) => r.action === 'skip').length,
      errorResources: resourcePreviews.filter((r) => r.action === 'error').length,
      newAssignments: newAssignments.length,
      updatedAssignments: updatedAssignments.length,
      replacedActivities: replaceActivityIdSet.size,
      skippedAssignments: assignmentPreviews.filter((a) => a.action === 'skip').length,
      errorAssignments: assignmentPreviews.filter((a) => a.action === 'error').length,
    },
  };
}

/**
 * Generates a downloadable 2-sheet Excel template (`Resources` + `Assignments`).
 * Populates realistic example rows referencing actual project Activity IDs when provided.
 */
export function generateResourceTemplateWorkbook(
  sampleActivityCodes: string[] = [],
  baseCurrency = 'USD',
): Uint8Array {
  const a1 = sampleActivityCodes[0] ?? 'A1010';
  const a2 = sampleActivityCodes[1] ?? sampleActivityCodes[0] ?? 'A1020';
  const a3 = sampleActivityCodes[2] ?? sampleActivityCodes[0] ?? 'A1030';

  const resHeaders = [
    'Resource ID',
    'Resource Name',
    'Resource Name (AR)',
    'Resource Type',
    'Unit of Measure',
    'Standard Rate',
    'Currency',
    'Max Units/Day',
    'Calendar',
  ];
  const resRows = [
    ['L-TPL-CARP', 'Formwork Carpenter Crew', 'طاقم نجارة مسلحة', 'Labor', 'day', 120, baseCurrency, 4, ''],
    ['E-TPL-EXC', 'Hydraulic Excavator 20T', 'حفار هيدروليكي 20 طن', 'Equipment', 'day', 350, baseCurrency, 2, ''],
    ['M-TPL-CONC', 'Ready-Mix Concrete C40', 'خرسانة جاهزة C40', 'Material', 'm3', 85, baseCurrency, 200, ''],
  ];

  const asgHeaders = [
    'Activity ID',
    'Resource ID',
    'Budgeted Units',
    'Actual Units',
    'Remaining Units',
    'Budgeted Cost',
    'Resource Curve',
  ];
  const asgRows = [
    [a1, 'L-TPL-CARP', 24, 0, 24, '', 'Bell-Shaped'],
    [a2, 'E-TPL-EXC', 10, 0, 10, '', 'Front-Loaded'],
    [a3, 'M-TPL-CONC', 150, 0, 150, 12750, 'Linear'],
  ];

  const wb = XLSX.utils.book_new();
  const wsRes = XLSX.utils.aoa_to_sheet([resHeaders, ...resRows]);
  wsRes['!cols'] = resHeaders.map((h) => ({ wch: Math.max(15, h.length + 4) }));
  const wsAsg = XLSX.utils.aoa_to_sheet([asgHeaders, ...asgRows]);
  wsAsg['!cols'] = asgHeaders.map((h) => ({ wch: Math.max(15, h.length + 4) }));

  XLSX.utils.book_append_sheet(wb, wsRes, 'Resources');
  XLSX.utils.book_append_sheet(wb, wsAsg, 'Assignments');

  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(out);
}
