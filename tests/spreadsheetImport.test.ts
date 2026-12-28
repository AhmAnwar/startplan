import { describe, expect, it } from 'vitest';
import {
  autoDetectColumnMapping,
  buildImportTemplateXlsx,
  buildSpreadsheetImportPlan,
  normalizeImportDate,
  parsePastedText,
  parsePredecessorsString,
  parseSpreadsheetBytes,
} from '@/engine/spreadsheetImport';
import type { Activity, Dependency, Project, WBSNode, WorkCalendar } from '@/types/domain';

const project: Project = {
  id: 'p1',
  code: 'PRJ-01',
  name: 'Test Project',
  nameAr: 'مشروع اختبار',
  startDate: '2026-06-01',
  dataDate: '2026-06-01',
  defaultCalendarId: 'cal-1',
  baseCurrency: 'USD',
  activeBaselineId: null,
  eacFormula: 'cpi',
  evBasis: 'physical',
  lagCalendarMode: 'predecessor',
  createdAt: '2026-06-01T00:00:00Z',
  updatedAt: '2026-06-01T00:00:00Z',
};

const calendars: WorkCalendar[] = [
  {
    id: 'cal-1',
    projectId: 'p1',
    name: 'Standard 5d',
    nameAr: 'قياسي 5 أيام',
    workingDays: [true, true, true, true, true, false, false],
    hoursPerDay: 8,
    holidays: [],
    isDefault: true,
  },
];

const wbsNodes: WBSNode[] = [
  {
    id: 'wbs-1',
    projectId: 'p1',
    parentId: null,
    code: 'WBS-1',
    name: 'Main',
    nameAr: 'رئيسي',
    sortOrder: 1,
    isCollapsed: false,
  },
];

const existingActivities: Activity[] = [
  {
    id: 'a1',
    projectId: 'p1',
    wbsId: 'wbs-1',
    activityCode: 'A1010',
    name: 'Existing Task',
    nameAr: 'نشاط موجود',
    nodeType: 'task',
    durationDays: 5,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 1000,
    fixedCostCurrency: 'USD',
    actualFixedCost: 0,
    constraintType: 'ASAP',
    sortOrder: 1,
  },
];

const dependencies: Dependency[] = [];

describe('spreadsheetImport', () => {
  it('parses Excel/Google Sheets TSV paste and auto-detects EN & AR headers', () => {
    const tsv = [
      'Activity ID\tActivity Name\tWBS\tOD\tPredecessors\tStatus',
      'A1010\tUpdated Task\tWBS-1\t8\t\tIn Progress',
      'A1020\tNew Foundation\tNEW-WBS\t12\tA1010:FS+2\tNot Started',
    ].join('\n');

    const parsed = parsePastedText(tsv);
    expect(parsed.detectedFormat).toBe('tsv');
    expect(parsed.rows).toHaveLength(2);

    const enMap = autoDetectColumnMapping(parsed.headers);
    expect(enMap).toEqual([
      'activityCode',
      'name',
      'wbs',
      'durationDays',
      'predecessors',
      'status',
    ]);

    const arMap = autoDetectColumnMapping(['الرمز', 'الاسم', 'المدة', 'الحالة', 'السابق']);
    expect(arMap).toEqual([
      'activityCode',
      'name',
      'durationDays',
      'status',
      'predecessors',
    ]);
  });

  it('parses predecessor syntax including FS/SS/FF/SF with lags and leads', () => {
    const res = parsePredecessorsString('A1010:FS+2; A1020:SS-1; A1030');
    expect(res.errors).toHaveLength(0);
    expect(res.tokens).toEqual([
      { predecessorCode: 'A1010', type: 'FS', lagDays: 2 },
      { predecessorCode: 'A1020', type: 'SS', lagDays: -1 },
      { predecessorCode: 'A1030', type: 'FS', lagDays: 0 },
    ]);

    const bad = parsePredecessorsString('BAD LINK!!');
    expect(bad.errors.length).toBeGreaterThan(0);
  });

  it('handles upsert matching, missing WBS auto-creation, predecessor resolution, and invalid row rejection', () => {
    const tsv = [
      'ID\tName\tWBS\tOD\tAS\tAF\tPredecessors',
      'A1010\tExisting Updated\tWBS-1\t10\t2026-06-02\t\t',
      'A1020\tNew Concrete\tPHASE-NEW\t7\t\t\tA1010:FS+2',
      'A1030\tBad Duration\tWBS-1\t-5\t\t\t',
      'A1040\tBad Dates\tWBS-1\t4\t2026-06-10\t2026-06-05\t',
    ].join('\n');

    const parsed = parsePastedText(tsv);
    const mapping = autoDetectColumnMapping(parsed.headers);

    // Upsert mode
    const plan = buildSpreadsheetImportPlan({
      headers: parsed.headers,
      rows: parsed.rows,
      mapping,
      mode: 'upsert',
      autoCreateWbs: true,
      defaultParentWbsId: 'wbs-1',
      project,
      calendars,
      wbsNodes,
      activities: existingActivities,
      dependencies,
      idPrefix: 't1',
    });

    expect(plan.counts.new).toBe(1);
    expect(plan.counts.update).toBe(1);
    expect(plan.counts.invalid).toBe(2);
    expect(plan.counts.newWbs).toBe(1);
    expect(plan.newWbsNodes[0]?.code).toBe('PHASE-NEW');
    expect(plan.updatedActivities[0]?.durationDays).toBe(10);
    expect(plan.newActivities[0]?.wbsId).toBe(plan.newWbsNodes[0]?.id);
    expect(plan.newDependencies).toHaveLength(1);
    expect(plan.newDependencies[0]).toMatchObject({
      predecessorId: 'a1',
      successorId: plan.newActivities[0]?.id,
      type: 'FS',
      lagDays: 2,
    });

    // Add-only mode skips existing A1010
    const addOnlyPlan = buildSpreadsheetImportPlan({
      headers: parsed.headers,
      rows: parsed.rows,
      mapping,
      mode: 'add_only',
      autoCreateWbs: false,
      defaultParentWbsId: 'wbs-1',
      project,
      calendars,
      wbsNodes,
      activities: existingActivities,
      dependencies,
      idPrefix: 't2',
    });
    expect(addOnlyPlan.counts.skipped).toBe(1);
    expect(addOnlyPlan.counts.newWbs).toBe(0);
    expect(addOnlyPlan.newActivities[0]?.wbsId).toBe('wbs-1');
  });

  it('normalizes ISO and Excel serial dates and round-trips the downloadable .xlsx template', () => {
    expect(normalizeImportDate('2026-06-15')).toBe('2026-06-15');
    expect(normalizeImportDate('46174')).toBe('2026-06-01');
    expect(normalizeImportDate('invalid')).toBeNull();

    const bytes = buildImportTemplateXlsx(false);
    expect(bytes.byteLength).toBeGreaterThan(1000);
    const parsed = parseSpreadsheetBytes(bytes, undefined, 'template.xlsx');
    expect(parsed.rows).toHaveLength(3);
    expect(autoDetectColumnMapping(parsed.headers)).toContain('activityCode');
    expect(autoDetectColumnMapping(parsed.headers)).toContain('predecessors');
  });
});
