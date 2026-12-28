/**
 * Pure Spreadsheet Activity Import & Upsert Engine (v3.0).
 * Supports Excel (.xlsx/.xls), CSV files (via SheetJS), and direct copy-paste
 * TSV/CSV from Microsoft Excel or Google Sheets.
 * Zero React / Dexie / DOM imports.
 */

import * as XLSX from 'xlsx';
import type { ActivityCodeType, ActivityCodeValue } from '@/types/codes';
import type {
  Activity,
  ConstraintType,
  Dependency,
  DependencyType,
  ISODateString,
  NodeType,
  Project,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';

export type ImportFieldKey =
  | 'ignore'
  | 'activityCode'
  | 'name'
  | 'nameAr'
  | 'wbs'
  | 'nodeType'
  | 'durationDays'
  | 'status'
  | 'actualStart'
  | 'actualFinish'
  | 'physicalPercentComplete'
  | 'remainingDurationDays'
  | 'predecessors'
  | 'calendar'
  | 'fixedCost'
  | 'fixedCostCurrency'
  | 'constraintType'
  | 'constraintDate'
  | 'notes'
  | `code:${string}`;

export type ImportMode = 'add_only' | 'upsert';

export interface ImportFieldDef {
  id: ImportFieldKey;
  labelEn: string;
  labelAr: string;
  required?: boolean;
}

export interface ParsedSheetData {
  sheetNames: string[];
  activeSheet: string;
  headers: string[];
  rows: string[][];
  detectedFormat: 'xlsx' | 'csv' | 'tsv';
}

export interface ParsedPredecessorToken {
  predecessorCode: string;
  type: DependencyType;
  lagDays: number;
}

export interface ImportRowPreview {
  rowIndex: number; // 1-based data row index (excluding header)
  status: 'new' | 'update' | 'skipped' | 'invalid';
  activityCode: string;
  name: string;
  nameAr: string;
  wbsRaw: string;
  durationDays: number | null;
  statusRaw: string;
  predecessorsRaw: string;
  errors: string[];
  warnings: string[];
  activity?: Activity;
  predecessors: ParsedPredecessorToken[];
}

export interface SpreadsheetImportPlan {
  rows: ImportRowPreview[];
  newWbsNodes: WBSNode[];
  newActivities: Activity[];
  updatedActivities: Activity[];
  newDependencies: Dependency[];
  counts: {
    total: number;
    new: number;
    update: number;
    skipped: number;
    invalid: number;
    newWbs: number;
    newLinks: number;
  };
}

export interface BuildImportPlanInput {
  headers: string[];
  rows: string[][];
  mapping: ImportFieldKey[];
  mode: ImportMode;
  autoCreateWbs: boolean;
  defaultParentWbsId: string | null;
  project: Project;
  calendars: WorkCalendar[];
  wbsNodes: WBSNode[];
  activities: Activity[];
  dependencies: Dependency[];
  codeTypes?: ActivityCodeType[];
  codeValues?: ActivityCodeValue[];
  /** Optional deterministic ID seed prefix for tests */
  idPrefix?: string;
}

export const STATIC_IMPORT_FIELDS: ImportFieldDef[] = [
  { id: 'ignore', labelEn: '— Ignore —', labelAr: '— تجاهل —' },
  { id: 'activityCode', labelEn: 'Activity ID *', labelAr: 'رمز النشاط (ID) *', required: true },
  { id: 'name', labelEn: 'Activity Name (EN) *', labelAr: 'اسم النشاط (EN) *', required: true },
  { id: 'nameAr', labelEn: 'Activity Name (AR)', labelAr: 'اسم النشاط (AR)' },
  { id: 'wbs', labelEn: 'WBS Code / Name', labelAr: 'رمز / اسم WBS' },
  { id: 'nodeType', labelEn: 'Activity Type', labelAr: 'نوع النشاط' },
  { id: 'durationDays', labelEn: 'Duration (OD days)', labelAr: 'المدة (OD أيام)' },
  { id: 'status', labelEn: 'Status', labelAr: 'الحالة' },
  { id: 'actualStart', labelEn: 'Actual Start (AS)', labelAr: 'البداية الفعلية (AS)' },
  { id: 'actualFinish', labelEn: 'Actual Finish (AF)', labelAr: 'النهاية الفعلية (AF)' },
  { id: 'physicalPercentComplete', labelEn: 'Physical % Complete', labelAr: 'نسبة الإنجاز الفعلي %' },
  { id: 'remainingDurationDays', labelEn: 'Remaining Duration (RD)', labelAr: 'المدة المتبقية (RD)' },
  { id: 'predecessors', labelEn: 'Predecessors', labelAr: 'الأنشطة السابقة' },
  { id: 'calendar', labelEn: 'Calendar', labelAr: 'التقويم' },
  { id: 'fixedCost', labelEn: 'Fixed Cost', labelAr: 'التكلفة الثابتة' },
  { id: 'fixedCostCurrency', labelEn: 'Cost Currency', labelAr: 'العملة' },
  { id: 'constraintType', labelEn: 'Constraint Type', labelAr: 'نوع القيد' },
  { id: 'constraintDate', labelEn: 'Constraint Date', labelAr: 'تاريخ القيد' },
  { id: 'notes', labelEn: 'Notes', labelAr: 'ملاحظات' },
];

export function getAllImportFields(codeTypes: ActivityCodeType[] = []): ImportFieldDef[] {
  const codeFields: ImportFieldDef[] = codeTypes.map((ct) => ({
    id: `code:${ct.id}` as ImportFieldKey,
    labelEn: `Code: ${ct.name}`,
    labelAr: `كود: ${ct.nameAr}`,
  }));
  return [...STATIC_IMPORT_FIELDS, ...codeFields];
}

const FIELD_SYNONYMS: Array<{ field: Exclude<ImportFieldKey, 'ignore' | `code:${string}`>; terms: string[] }> = [
  {
    field: 'activityCode',
    terms: ['activityid', 'taskid', 'taskcode', 'activitycode', 'id', 'code', 'الرمز', 'رمز', 'رمزالنشاط', 'كود', 'كودالنشاط', 'رقم'],
  },
  {
    field: 'nameAr',
    terms: ['namear', 'activitynamear', 'arabicname', 'الاسمبالعربية', 'الاسمعربي', 'اسمبالعربي'],
  },
  {
    field: 'name',
    terms: ['activityname', 'taskname', 'name', 'title', 'description', 'nameen', 'اسم', 'الاسم', 'اسمالنشاط', 'الوصف'],
  },
  {
    field: 'wbs',
    terms: ['wbscode', 'wbsname', 'wbs', 'phase', 'group', 'المرحلة', 'مرحلة', 'هيكلالتجزئة'],
  },
  {
    field: 'nodeType',
    terms: ['activitytype', 'nodetype', 'type', 'نوع', 'النوع', 'نوعالنشاط'],
  },
  {
    field: 'remainingDurationDays',
    terms: ['remainingduration', 'remdur', 'rd', 'remainingdays', 'المتبقية', 'المدةالمتبقية', 'متبقي'],
  },
  {
    field: 'durationDays',
    terms: ['originalduration', 'durationdays', 'duration', 'od', 'dur', 'days', 'المدة', 'مدة', 'المدةالأصلية', 'ايام'],
  },
  {
    field: 'status',
    terms: ['activitystatus', 'status', 'state', 'الحالة', 'حالة'],
  },
  {
    field: 'actualStart',
    terms: ['actualstart', 'as', 'actstart', 'البدايةالفعلية', 'بدايةفعلية', 'بفعلية'],
  },
  {
    field: 'actualFinish',
    terms: ['actualfinish', 'af', 'actfinish', 'النهايةالفعلية', 'نهايةفعلية', 'نفعلية'],
  },
  {
    field: 'physicalPercentComplete',
    terms: ['physicalpercent', 'physical%', 'percentcomplete', '%complete', 'progress', 'pct', 'physical', 'الإنجاز', 'نسبةالإنجاز', 'نسبة', 'انجاز'],
  },
  {
    field: 'predecessors',
    terms: ['predecessors', 'predecessor', 'preds', 'pred', 'links', 'السابق', 'الأنشطةالسابقة', 'سابق', 'العلاقات'],
  },
  {
    field: 'calendar',
    terms: ['calendar', 'cal', 'calendarname', 'التقويم', 'تقويم'],
  },
  {
    field: 'fixedCostCurrency',
    terms: ['currency', 'costcurrency', 'fx', 'العملة', 'عملة'],
  },
  {
    field: 'fixedCost',
    terms: ['fixedcost', 'cost', 'budget', 'budgetedcost', 'التكلفة', 'تكلفة', 'التكلفةالثابتة', 'الميزانية'],
  },
  {
    field: 'constraintType',
    terms: ['constrainttype', 'constraint', 'قيد', 'القيد', 'نوعالقيد'],
  },
  {
    field: 'constraintDate',
    terms: ['constraintdate', 'تاريخالقيد'],
  },
  {
    field: 'notes',
    terms: ['notes', 'note', 'comment', 'comments', 'ملاحظات', 'ملاحظة'],
  },
];

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_\-./()]+/g, '');
}

/**
 * Automatically maps header labels to StartPlan import fields using case-insensitive EN & AR synonyms.
 */
export function autoDetectColumnMapping(
  headers: string[],
  codeTypes: ActivityCodeType[] = [],
): ImportFieldKey[] {
  const used = new Set<ImportFieldKey>();
  return headers.map((rawHeader) => {
    const norm = normalizeHeader(rawHeader);
    if (!norm) return 'ignore';

    // Exact match against Activity Code types first
    for (const ct of codeTypes) {
      const candidates = [
        normalizeHeader(ct.name),
        normalizeHeader(ct.nameAr),
        normalizeHeader(`code:${ct.name}`),
        normalizeHeader(`code ${ct.name}`),
      ];
      if (candidates.includes(norm)) {
        const key: ImportFieldKey = `code:${ct.id}`;
        if (!used.has(key)) {
          used.add(key);
          return key;
        }
      }
    }

    // Exact synonym match
    for (const entry of FIELD_SYNONYMS) {
      if (used.has(entry.field)) continue;
      if (entry.terms.includes(norm)) {
        used.add(entry.field);
        return entry.field;
      }
    }

    // Partial contains match (for verbose headers like "Original Duration (days)")
    for (const entry of FIELD_SYNONYMS) {
      if (used.has(entry.field)) continue;
      if (
        entry.terms.some((term) => term.length >= 4 && norm.includes(term))
      ) {
        used.add(entry.field);
        return entry.field;
      }
    }

    return 'ignore';
  });
}

function splitDelimitedLine(line: string, delimiter: '\t' | ','): string[] {
  const result: string[] = [];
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
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

/**
 * Parses raw text pasted from Microsoft Excel / Google Sheets (TSV) or CSV.
 */
export function parsePastedText(rawText: string): ParsedSheetData {
  const clean = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = clean.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length === 0) {
    return { sheetNames: ['Paste'], activeSheet: 'Paste', headers: [], rows: [], detectedFormat: 'tsv' };
  }
  const first = lines[0]!;
  const tabCount = (first.match(/\t/g) ?? []).length;
  const commaCount = (first.match(/,/g) ?? []).length;
  const delimiter: '\t' | ',' = tabCount >= 1 || tabCount >= commaCount ? '\t' : ',';
  const parsedLines = lines.map((l) => splitDelimitedLine(l, delimiter));
  const headers = parsedLines[0] ?? [];
  const colCount = headers.length;
  const rows = parsedLines.slice(1).map((r) => {
    const out = r.slice(0, colCount);
    while (out.length < colCount) out.push('');
    return out;
  });
  return {
    sheetNames: ['Paste'],
    activeSheet: 'Paste',
    headers,
    rows,
    detectedFormat: delimiter === '\t' ? 'tsv' : 'csv',
  };
}

function formatCellValue(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return v.toISOString().slice(0, 10);
  }
  return String(v).trim();
}

/**
 * Parses an Excel (.xlsx / .xls) or CSV binary buffer using SheetJS.
 */
export function parseSpreadsheetBytes(
  data: ArrayBuffer | Uint8Array,
  sheetName?: string,
  filename?: string,
): ParsedSheetData {
  const wb = XLSX.read(data, { type: 'array', cellDates: true });
  const sheetNames = wb.SheetNames;
  const activeSheet =
    sheetName && sheetNames.includes(sheetName) ? sheetName : (sheetNames[0] ?? '');
  const ws = activeSheet ? wb.Sheets[activeSheet] : undefined;
  if (!ws) {
    return {
      sheetNames,
      activeSheet,
      headers: [],
      rows: [],
      detectedFormat: filename?.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx',
    };
  }
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: '',
    blankrows: false,
  });
  if (matrix.length === 0) {
    return {
      sheetNames,
      activeSheet,
      headers: [],
      rows: [],
      detectedFormat: filename?.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx',
    };
  }
  const headers = (matrix[0] ?? []).map((cell) => formatCellValue(cell));
  const colCount = headers.length;
  const rows = matrix
    .slice(1)
    .map((r) => {
      const cells = Array.from({ length: colCount }, (_, i) => formatCellValue(r[i]));
      return cells;
    })
    .filter((r) => r.some((c) => c.length > 0));

  return {
    sheetNames,
    activeSheet,
    headers,
    rows,
    detectedFormat: filename?.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx',
  };
}

/**
 * Converts ISO, D/M/YYYY, M/D/YYYY, or Excel serial numbers to strict YYYY-MM-DD.
 */
export function normalizeImportDate(raw: string): ISODateString | null {
  const s = raw.trim();
  if (!s) return null;

  // ISO YYYY-MM-DD (or YYYY/MM/DD or ISO datetime prefix)
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (
        dt.getUTCFullYear() === y &&
        dt.getUTCMonth() === m - 1 &&
        dt.getUTCDate() === d
      ) {
        return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
    }
    return null;
  }

  // Excel serial number (e.g., 46120)
  if (/^\d{4,6}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial > 20000 && serial < 80000) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86400000;
      const dt = new Date(utcMs);
      if (!Number.isNaN(dt.getTime())) {
        return dt.toISOString().slice(0, 10);
      }
    }
  }

  return null;
}

/**
 * Parses predecessor specification strings such as:
 * "A1010:FS+2; A1020:SS-1; A1030" (defaults to FS+0).
 */
export function parsePredecessorsString(raw: string): {
  tokens: ParsedPredecessorToken[];
  errors: string[];
} {
  const s = raw.trim();
  if (!s) return { tokens: [], errors: [] };
  const parts = s
    .split(/[;,\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const tokens: ParsedPredecessorToken[] = [];
  const errors: string[] = [];

  for (const part of parts) {
    // Supported: CODE | CODE:FS | CODE:FS+2 | CODE:SS-1 | CODE FS+2
    const m = part.match(/^([A-Za-z0-9._-]+)(?:[\s:]+(FS|SS|FF|SF)([+-]\d+)?)?$/i);
    if (!m) {
      errors.push(`Invalid predecessor syntax "${part}" (use e.g. A1010:FS+2)`);
      continue;
    }
    const predCode = m[1]!;
    const type = ((m[2] ?? 'FS').toUpperCase() as DependencyType);
    const lagDays = m[3] ? Number(m[3]) : 0;
    if (!Number.isFinite(lagDays)) {
      errors.push(`Invalid lag in predecessor "${part}"`);
      continue;
    }
    tokens.push({ predecessorCode: predCode, type, lagDays });
  }

  return { tokens, errors };
}

function parseNodeType(raw: string, durationDays: number): NodeType {
  const n = raw.trim().toLowerCase();
  if (n.includes('mile') || n.includes('معلم')) return 'milestone';
  if (n === 'loe' || n.includes('effort') || n.includes('جهد')) return 'loe';
  if (durationDays === 0) return 'milestone';
  return 'task';
}

function parseConstraintType(raw: string): ConstraintType | null {
  const n = raw.trim().toUpperCase();
  if (!n || n === 'NONE' || n === 'ASAP') return 'ASAP';
  if (n === 'SNET' || n === 'CS_MSOA' || n === 'STARTONORAFTER') return 'SNET';
  if (n === 'FNLT' || n === 'CS_MEOB' || n === 'FINISHONORBEFORE') return 'FNLT';
  if (n === 'MSO' || n === 'CS_MSO' || n === 'MUSTSTARTON') return 'MSO';
  if (n === 'MFO' || n === 'CS_MFO' || n === 'MUSTFINISHON') return 'MFO';
  return null;
}

function parseStatusToken(raw: string): 'not_started' | 'in_progress' | 'completed' | null {
  const n = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!n) return null;
  if (n === 'notstarted' || n === 'tknotstart' || n.includes('لميبدأ') || n.includes('لميبدا')) {
    return 'not_started';
  }
  if (n === 'inprogress' || n === 'tkactive' || n === 'active' || n.includes('قيدالتنفيذ')) {
    return 'in_progress';
  }
  if (n === 'completed' || n === 'complete' || n === 'tkcomplete' || n.includes('مكتمل')) {
    return 'completed';
  }
  return null;
}

function makeSlugCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9._-]+/g, '-').replace(/^-|-$/g, '');
  return cleaned || 'WBS';
}

/**
 * Validates all mapped rows and produces an atomic, non-destructive Import / Upsert plan.
 */
export function buildSpreadsheetImportPlan(input: BuildImportPlanInput): SpreadsheetImportPlan {
  const {
    rows,
    mapping,
    mode,
    autoCreateWbs,
    defaultParentWbsId,
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    codeValues = [],
    idPrefix = `imp-${Date.now()}`,
  } = input;

  const existingActByCode = new Map<string, Activity>();
  for (const a of activities) existingActByCode.set(a.activityCode.trim().toLowerCase(), a);

  const wbsByKey = new Map<string, WBSNode>();
  for (const w of wbsNodes) {
    wbsByKey.set(w.code.trim().toLowerCase(), w);
    wbsByKey.set(w.name.trim().toLowerCase(), w);
    wbsByKey.set(w.nameAr.trim().toLowerCase(), w);
    wbsByKey.set(w.id.toLowerCase(), w);
  }

  const calByKey = new Map<string, WorkCalendar>();
  for (const c of calendars) {
    calByKey.set(c.name.trim().toLowerCase(), c);
    calByKey.set(c.nameAr.trim().toLowerCase(), c);
    calByKey.set(c.id.toLowerCase(), c);
  }

  const codeValuesByType = new Map<string, ActivityCodeValue[]>();
  for (const cv of codeValues) {
    const arr = codeValuesByType.get(cv.codeTypeId) ?? [];
    arr.push(cv);
    codeValuesByType.set(cv.codeTypeId, arr);
  }

  const fallbackWbsId =
    defaultParentWbsId ?? wbsNodes.find((w) => w.parentId === null)?.id ?? wbsNodes[0]?.id ?? '';

  const newWbsNodes: WBSNode[] = [];
  const newActivities: Activity[] = [];
  const updatedActivities: Activity[] = [];
  const previewRows: ImportRowPreview[] = [];
  const seenCodesInBatch = new Set<string>();
  const resolvedCodeToActId = new Map<string, string>();
  for (const a of activities) resolvedCodeToActId.set(a.activityCode.trim().toLowerCase(), a.id);

  let nextSortOrder =
    activities.reduce((m, a) => Math.max(m, a.sortOrder), 0) + 1;
  let nextWbsSort =
    wbsNodes.reduce((m, w) => Math.max(m, w.sortOrder), 0) + 1;

  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const rawRow = rows[rIdx]!;
    const getVal = (field: ImportFieldKey): string => {
      const idx = mapping.indexOf(field);
      return idx >= 0 ? (rawRow[idx] ?? '').trim() : '';
    };

    const activityCode = getVal('activityCode');
    const nameInput = getVal('name');
    const nameArInput = getVal('nameAr');
    const wbsRaw = getVal('wbs');
    const nodeTypeRaw = getVal('nodeType');
    const durRaw = getVal('durationDays');
    const statusRaw = getVal('status');
    const asRaw = getVal('actualStart');
    const afRaw = getVal('actualFinish');
    const pctRaw = getVal('physicalPercentComplete');
    const rdRaw = getVal('remainingDurationDays');
    const predRaw = getVal('predecessors');
    const calRaw = getVal('calendar');
    const costRaw = getVal('fixedCost');
    const currRaw = getVal('fixedCostCurrency');
    const conTypeRaw = getVal('constraintType');
    const conDateRaw = getVal('constraintDate');
    const notesRaw = getVal('notes');

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!activityCode) {
      errors.push('Missing Activity ID');
    } else if (seenCodesInBatch.has(activityCode.toLowerCase())) {
      errors.push(`Duplicate Activity ID "${activityCode}" in import batch`);
    }

    const existing = activityCode
      ? existingActByCode.get(activityCode.toLowerCase())
      : undefined;

    if (existing && mode === 'add_only') {
      previewRows.push({
        rowIndex: rIdx + 1,
        status: 'skipped',
        activityCode,
        name: nameInput || existing.name,
        nameAr: nameArInput || existing.nameAr,
        wbsRaw,
        durationDays: durRaw ? Number(durRaw) : existing.durationDays,
        statusRaw,
        predecessorsRaw: predRaw,
        errors: [],
        warnings: ['Skipped: Activity ID already exists (Add New Only mode)'],
        predecessors: [],
      });
      continue;
    }

    if (!existing && !nameInput && !nameArInput) {
      errors.push('Missing Activity Name');
    }

    // Duration validation
    let durationDays: number | undefined;
    if (durRaw !== '') {
      const parsedDur = Number(durRaw.replace(/[^\d.-]/g, ''));
      if (!Number.isFinite(parsedDur) || parsedDur < 0) {
        errors.push(`Invalid duration "${durRaw}" (must be >= 0)`);
      } else {
        durationDays = Math.round(parsedDur);
      }
    }

    // Remaining duration validation
    let remainingDurationDays: number | undefined;
    if (rdRaw !== '') {
      const parsedRd = Number(rdRaw.replace(/[^\d.-]/g, ''));
      if (!Number.isFinite(parsedRd) || parsedRd < 0) {
        errors.push(`Invalid remaining duration "${rdRaw}"`);
      } else {
        remainingDurationDays = Math.round(parsedRd);
      }
    }

    // Physical % validation
    let physicalPct: number | undefined;
    if (pctRaw !== '') {
      const cleaned = pctRaw.replace(/%/g, '').trim();
      let parsedPct = Number(cleaned);
      if (!Number.isFinite(parsedPct)) {
        errors.push(`Invalid Physical % "${pctRaw}"`);
      } else {
        // Handle Excel percentage fraction (e.g., 0.5 formatted as 50%)
        if (pctRaw.includes('%') && parsedPct >= 0 && parsedPct <= 1 && !cleaned.includes('1.0') && parsedPct !== 1 && Number(cleaned) < 1 && Number(cleaned) > 0) {
          parsedPct = parsedPct * 100;
        }
        if (parsedPct < 0 || parsedPct > 100) {
          errors.push(`Physical % "${pctRaw}" out of 0–100 range`);
        } else {
          physicalPct = Math.round(parsedPct);
        }
      }
    }

    // Dates
    let actualStart: ISODateString | undefined;
    if (asRaw !== '') {
      const d = normalizeImportDate(asRaw);
      if (!d) errors.push(`Invalid Actual Start date "${asRaw}"`);
      else actualStart = d;
    }
    let actualFinish: ISODateString | undefined;
    if (afRaw !== '') {
      const d = normalizeImportDate(afRaw);
      if (!d) errors.push(`Invalid Actual Finish date "${afRaw}"`);
      else actualFinish = d;
    }
    if (actualStart && actualFinish && actualFinish < actualStart) {
      errors.push('Actual Finish cannot be earlier than Actual Start');
    }

    // Status
    let statusToken: 'not_started' | 'in_progress' | 'completed' | null = null;
    if (statusRaw !== '') {
      statusToken = parseStatusToken(statusRaw);
      if (!statusToken) warnings.push(`Unrecognized status "${statusRaw}" (ignored)`);
    }

    // Fixed cost
    let fixedCost: number | undefined;
    if (costRaw !== '') {
      const parsedCost = Number(costRaw.replace(/[,$\s]/g, ''));
      if (!Number.isFinite(parsedCost) || parsedCost < 0) {
        errors.push(`Invalid cost "${costRaw}"`);
      } else {
        fixedCost = parsedCost;
      }
    }

    // Constraint
    let constraintType: ConstraintType | undefined;
    if (conTypeRaw !== '') {
      const ct = parseConstraintType(conTypeRaw);
      if (!ct) errors.push(`Invalid constraint type "${conTypeRaw}"`);
      else constraintType = ct;
    }
    let constraintDate: ISODateString | undefined;
    if (conDateRaw !== '') {
      const d = normalizeImportDate(conDateRaw);
      if (!d) errors.push(`Invalid constraint date "${conDateRaw}"`);
      else constraintDate = d;
    }

    // Predecessors syntax
    const parsedPreds = parsePredecessorsString(predRaw);
    if (parsedPreds.errors.length > 0) errors.push(...parsedPreds.errors);

    // Calendar lookup
    let calendarId: string | null | undefined;
    if (calRaw !== '') {
      const matched = calByKey.get(calRaw.toLowerCase());
      if (matched) calendarId = matched.id;
      else warnings.push(`Calendar "${calRaw}" not found (using default)`);
    }

    if (errors.length > 0) {
      previewRows.push({
        rowIndex: rIdx + 1,
        status: 'invalid',
        activityCode,
        name: nameInput || nameArInput || '',
        nameAr: nameArInput || nameInput || '',
        wbsRaw,
        durationDays: durationDays ?? null,
        statusRaw,
        predecessorsRaw: predRaw,
        errors,
        warnings,
        predecessors: [],
      });
      continue;
    }

    seenCodesInBatch.add(activityCode.toLowerCase());

    // Resolve or auto-create WBS node
    let targetWbsId = existing?.wbsId ?? fallbackWbsId;
    if (wbsRaw) {
      const matchedWbs = wbsByKey.get(wbsRaw.toLowerCase());
      if (matchedWbs) {
        targetWbsId = matchedWbs.id;
      } else if (autoCreateWbs) {
        const wbsId = `${idPrefix}-wbs-${newWbsNodes.length + 1}`;
        const created: WBSNode = {
          id: wbsId,
          projectId: project.id,
          parentId: defaultParentWbsId ?? null,
          code: makeSlugCode(wbsRaw),
          name: wbsRaw,
          nameAr: wbsRaw,
          sortOrder: nextWbsSort++,
          isCollapsed: false,
        };
        newWbsNodes.push(created);
        wbsByKey.set(wbsRaw.toLowerCase(), created);
        wbsByKey.set(created.code.toLowerCase(), created);
        targetWbsId = created.id;
      } else {
        warnings.push(`WBS "${wbsRaw}" not found (assigned to default WBS)`);
      }
    }

    // Resolve Activity Code values
    const nextCodeValues: Record<string, string> = { ...(existing?.codeValues ?? {}) };
    for (let cIdx = 0; cIdx < mapping.length; cIdx++) {
      const field = mapping[cIdx]!;
      if (!field.startsWith('code:')) continue;
      const typeId = field.slice(5);
      const cellVal = (rawRow[cIdx] ?? '').trim();
      if (!cellVal) continue;
      const opts = codeValuesByType.get(typeId) ?? [];
      const matchedCv = opts.find(
        (cv) =>
          cv.code.toLowerCase() === cellVal.toLowerCase() ||
          cv.name.toLowerCase() === cellVal.toLowerCase() ||
          cv.nameAr.toLowerCase() === cellVal.toLowerCase(),
      );
      if (matchedCv) nextCodeValues[typeId] = matchedCv.id;
      else warnings.push(`Activity code value "${cellVal}" not found`);
    }

    // Build final Activity
    const effDuration = durationDays ?? existing?.durationDays ?? 5;
    const effNodeType: NodeType = nodeTypeRaw
      ? parseNodeType(nodeTypeRaw, effDuration)
      : (existing?.nodeType ?? (effDuration === 0 ? 'milestone' : 'task'));
    const finalDur = effNodeType === 'milestone' ? 0 : effDuration;

    let finalPct = physicalPct ?? existing?.physicalPercentComplete ?? 0;
    let finalActualStart = actualStart ?? existing?.actualStart;
    let finalActualFinish = actualFinish ?? existing?.actualFinish;
    let finalRemDur = remainingDurationDays ?? existing?.remainingDurationDays;

    if (statusToken === 'completed') {
      finalPct = 100;
      finalActualStart = finalActualStart ?? project.dataDate;
      finalActualFinish = finalActualFinish ?? finalActualStart;
      finalRemDur = 0;
    } else if (statusToken === 'not_started') {
      finalPct = 0;
      finalActualStart = undefined;
      finalActualFinish = undefined;
      finalRemDur = finalDur;
    } else if (statusToken === 'in_progress') {
      finalActualStart = finalActualStart ?? project.dataDate;
      finalActualFinish = undefined;
      if (finalPct >= 100) finalPct = 50;
      if (finalRemDur === undefined) finalRemDur = Math.max(1, Math.round(finalDur * (1 - finalPct / 100)));
    } else if (finalActualFinish) {
      finalPct = 100;
      finalActualStart = finalActualStart ?? finalActualFinish;
      finalRemDur = 0;
    }

    const act: Activity = existing
      ? {
          ...existing,
          wbsId: targetWbsId,
          name: nameInput || existing.name,
          nameAr: nameArInput || existing.nameAr,
          nodeType: effNodeType,
          durationDays: finalDur,
          calendarId: calendarId !== undefined ? calendarId : existing.calendarId,
          physicalPercentComplete: finalPct,
          durationPercentComplete:
            finalDur === 0
              ? finalPct
              : finalRemDur !== undefined
                ? Math.max(0, Math.min(100, Math.round((1 - finalRemDur / Math.max(1, finalDur)) * 100)))
                : finalPct,
          actualStart: finalActualStart,
          actualFinish: finalActualFinish,
          remainingDurationDays: finalRemDur,
          fixedCost: fixedCost ?? existing.fixedCost,
          fixedCostCurrency: currRaw || existing.fixedCostCurrency,
          constraintType: constraintType ?? existing.constraintType,
          constraintDate: constraintDate ?? existing.constraintDate,
          notes: notesRaw || existing.notes,
          codeValues: Object.keys(nextCodeValues).length > 0 ? nextCodeValues : existing.codeValues,
        }
      : {
          id: `${idPrefix}-act-${rIdx + 1}`,
          projectId: project.id,
          wbsId: targetWbsId,
          activityCode,
          name: nameInput || nameArInput,
          nameAr: nameArInput || nameInput,
          nodeType: effNodeType,
          milestoneType: effNodeType === 'milestone' ? 'finish' : undefined,
          durationDays: finalDur,
          calendarId: calendarId ?? null,
          durationPercentComplete:
            finalDur === 0
              ? finalPct
              : finalRemDur !== undefined
                ? Math.max(0, Math.min(100, Math.round((1 - finalRemDur / Math.max(1, finalDur)) * 100)))
                : finalPct,
          physicalPercentComplete: finalPct,
          actualStart: finalActualStart,
          actualFinish: finalActualFinish,
          remainingDurationDays: finalRemDur,
          fixedCost: fixedCost ?? 0,
          fixedCostCurrency: currRaw || project.baseCurrency,
          actualFixedCost: 0,
          constraintType: constraintType ?? 'ASAP',
          constraintDate,
          notes: notesRaw || undefined,
          codeValues: Object.keys(nextCodeValues).length > 0 ? nextCodeValues : undefined,
          sortOrder: nextSortOrder++,
        };

    resolvedCodeToActId.set(activityCode.toLowerCase(), act.id);

    if (existing) updatedActivities.push(act);
    else newActivities.push(act);

    previewRows.push({
      rowIndex: rIdx + 1,
      status: existing ? 'update' : 'new',
      activityCode: act.activityCode,
      name: act.name,
      nameAr: act.nameAr,
      wbsRaw: wbsRaw || (wbsNodes.find((w) => w.id === targetWbsId)?.code ?? ''),
      durationDays: act.durationDays,
      statusRaw: statusToken ?? (act.actualFinish ? 'completed' : act.actualStart ? 'in_progress' : 'not_started'),
      predecessorsRaw: predRaw,
      errors: [],
      warnings,
      activity: act,
      predecessors: parsedPreds.tokens,
    });
  }

  // Second pass: resolve predecessor relationships against existing + newly created activities
  const existingDepKeys = new Set(
    dependencies.map((d) => `${d.predecessorId}->${d.successorId}`),
  );
  const newDependencies: Dependency[] = [];

  for (const row of previewRows) {
    if ((row.status !== 'new' && row.status !== 'update') || !row.activity) continue;
    for (const token of row.predecessors) {
      const predId = resolvedCodeToActId.get(token.predecessorCode.toLowerCase());
      if (!predId) {
        row.warnings.push(`Predecessor "${token.predecessorCode}" not found (link skipped)`);
        continue;
      }
      if (predId === row.activity.id) {
        row.warnings.push(`Self-link ignored on "${row.activity.activityCode}"`);
        continue;
      }
      const key = `${predId}->${row.activity.id}`;
      if (existingDepKeys.has(key)) continue;
      existingDepKeys.add(key);
      newDependencies.push({
        id: `${idPrefix}-dep-${newDependencies.length + 1}`,
        projectId: project.id,
        predecessorId: predId,
        successorId: row.activity.id,
        type: token.type,
        lagDays: token.lagDays,
      });
    }
  }

  const counts = {
    total: previewRows.length,
    new: newActivities.length,
    update: updatedActivities.length,
    skipped: previewRows.filter((r) => r.status === 'skipped').length,
    invalid: previewRows.filter((r) => r.status === 'invalid').length,
    newWbs: newWbsNodes.length,
    newLinks: newDependencies.length,
  };

  return {
    rows: previewRows,
    newWbsNodes,
    newActivities,
    updatedActivities,
    newDependencies,
    counts,
  };
}

/**
 * Generates a downloadable .xlsx import template with bilingual-ready headers and 3 sample rows.
 */
export function buildImportTemplateXlsx(isAr = false): Uint8Array {
  const headers = isAr
    ? [
        'Activity ID',
        'Activity Name',
        'Activity Name (AR)',
        'WBS',
        'Type',
        'Duration',
        'Status',
        'Actual Start',
        'Actual Finish',
        'Physical %',
        'Remaining Duration',
        'Predecessors',
        'Fixed Cost',
        'Notes',
      ]
    : [
        'Activity ID',
        'Activity Name',
        'Activity Name (AR)',
        'WBS',
        'Type',
        'Duration',
        'Status',
        'Actual Start',
        'Actual Finish',
        'Physical %',
        'Remaining Duration',
        'Predecessors',
        'Fixed Cost',
        'Notes',
      ];

  const sampleRows = [
    [
      'IMP-1010',
      'Site Mobilization & Fencing',
      'تجهيز الموقع والتسوير',
      'WBS-IMP',
      'task',
      10,
      'Completed',
      '2026-06-01',
      '2026-06-14',
      100,
      0,
      '',
      12000,
      'Sample completed task',
    ],
    [
      'IMP-1020',
      'Excavation & Dewatering',
      'الحفر ونزح المياه',
      'WBS-IMP',
      'task',
      15,
      'In Progress',
      '2026-06-15',
      '',
      40,
      9,
      'IMP-1010:FS+0',
      25000,
      'Linked FS to IMP-1010',
    ],
    [
      'IMP-1030',
      'Blinding Concrete Pour',
      'صب خرسانة النظافة',
      'WBS-IMP',
      'task',
      5,
      'Not Started',
      '',
      '',
      0,
      5,
      'IMP-1020:FS+2',
      8500,
      'Linked FS+2 lag to IMP-1020',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(14, h.length + 4) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Activities');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(out);
}
