import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import {
  autoMapAssignmentHeaders,
  autoMapResourceHeaders,
  buildResourceImportPlan,
  generateResourceTemplateWorkbook,
  parseResourceTsv,
  parseResourceWorkbook,
} from '@/engine/resourceSpreadsheetImport';
import type { Activity, Project, Resource, ResourceAssignment, WorkCalendar } from '@/types/domain';

const project: Project = {
  id: 'p1',
  code: 'PRJ-01',
  name: 'Test Project',
  nameAr: 'مشروع اختبار',
  startDate: '2026-06-01',
  dataDate: '2026-06-01',
  defaultCalendarId: 'cal-1',
  baseCurrency: 'EGP',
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

const activities: Activity[] = [
  {
    id: 'act-1',
    projectId: 'p1',
    wbsId: 'w1',
    activityCode: 'A1010',
    name: 'Excavation',
    nameAr: 'حفر',
    nodeType: 'task',
    durationDays: 10,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'EGP',
    actualFixedCost: 0,
    constraintType: 'ASAP',
    sortOrder: 1,
  },
  {
    id: 'act-2',
    projectId: 'p1',
    wbsId: 'w1',
    activityCode: 'A1020',
    name: 'Foundation',
    nameAr: 'أساسات',
    nodeType: 'task',
    durationDays: 12,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'EGP',
    actualFixedCost: 0,
    constraintType: 'ASAP',
    sortOrder: 2,
  },
];

const existingResources: Resource[] = [
  {
    id: 'res-1',
    projectId: 'p1',
    code: 'L-MASON',
    name: 'Mason Crew',
    nameAr: 'طاقم مباني',
    type: 'labor',
    rateUnit: 'day',
    unitLabel: 'day',
    standardRate: 100,
    currency: 'EGP',
  },
];

const existingAssignments: ResourceAssignment[] = [
  {
    id: 'asg-1',
    projectId: 'p1',
    activityId: 'act-1',
    resourceId: 'res-1',
    plannedUnits: 10,
    actualUnits: 2,
    remainingUnits: 8,
    curveId: 'linear',
  },
];

describe('resourceSpreadsheetImport', () => {
  it('auto-detects multi-sheet P6 RSRC & TASKRSRC workbooks', () => {
    const wb = XLSX.utils.book_new();
    const wsRsrc = XLSX.utils.aoa_to_sheet([
      ['rsrc_short_name', 'rsrc_name', 'rsrc_type', 'cost_per_qty'],
      ['E-CRANE', 'Tower Crane', 'RT_Equip', 500],
    ]);
    const wsTaskRsrc = XLSX.utils.aoa_to_sheet([
      ['task_code', 'rsrc_short_name', 'target_qty', 'act_qty', 'remain_qty'],
      ['A1010', 'E-CRANE', 15, 0, 15],
    ]);
    XLSX.utils.book_append_sheet(wb, wsRsrc, 'RSRC');
    XLSX.utils.book_append_sheet(wb, wsTaskRsrc, 'TASKRSRC');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const parsed = parseResourceWorkbook(buf, 'p6_export.xlsx');
    expect(parsed.resourcesSheet?.rows).toHaveLength(1);
    expect(parsed.assignmentsSheet?.rows).toHaveLength(1);
    expect(autoMapResourceHeaders(parsed.resourcesSheet!.headers)).toEqual([
      'code',
      'name',
      'type',
      'rate',
    ]);
    expect(autoMapAssignmentHeaders(parsed.assignmentsSheet!.headers)).toEqual([
      'activityCode',
      'resourceCode',
      'budgetedUnits',
      'actualUnits',
      'remainingUnits',
    ]);
  });

  it('auto-maps Arabic headers and parses direct TSV copy-paste', () => {
    const resTsv = parseResourceTsv(
      'كود المورد\tاسم المورد\tالنوع\tالسعر\tالعملة\nM-REBAR\tحديد تسليح\tمواد\t950\tEGP',
      'resources',
    );
    expect(autoMapResourceHeaders(resTsv.headers)).toEqual([
      'code',
      'name',
      'type',
      'rate',
      'currency',
    ]);
    expect(resTsv.rows).toHaveLength(1);

    const asgTsv = parseResourceTsv(
      'كود النشاط\tكود المورد\tالوحدات المخططة\tمنحنى التوزيع\nA1010\tM-REBAR\t20\tناقوسي',
      'assignments',
    );
    expect(autoMapAssignmentHeaders(asgTsv.headers)).toEqual([
      'activityCode',
      'resourceCode',
      'budgetedUnits',
      'curve',
    ]);
  });

  it('supports cross-sheet new Resource resolution and upsert vs add_only vs replace_activity_assignments', () => {
    const resRows = [
      ['L-MASON', 'Senior Mason Crew', '', 'Labor', 'day', '140', 'EGP', '6', 'Standard 5d'],
      ['E-PUMP', 'Concrete Pump', '', 'Equipment', 'day', '450', 'USD', '2', 'Unknown Cal'],
    ];
    const resMap = ['code', 'name', 'nameAr', 'type', 'unit', 'rate', 'currency', 'maxUnitsPerDay', 'calendar'] as const;

    const asgRows = [
      ['A1010', 'L-MASON', '25', '5', '20', '', 'Bell-Shaped'],
      ['A1010', 'E-PUMP', '4', '0', '4', '1800', 'InvalidCurve'],
    ];
    const asgMap = ['activityCode', 'resourceCode', 'budgetedUnits', 'actualUnits', 'remainingUnits', 'budgetedCost', 'curve'] as const;

    // 1. Upsert
    const upsertPlan = buildResourceImportPlan({
      project,
      calendars,
      activities,
      existingResources,
      existingAssignments,
      conflictMode: 'upsert',
      resourcesRows: resRows,
      resourcesMapping: [...resMap],
      assignmentsRows: asgRows,
      assignmentsMapping: [...asgMap],
      idSeed: 'up',
    });
    expect(upsertPlan.counts.newResources).toBe(1);
    expect(upsertPlan.counts.updatedResources).toBe(1);
    expect(upsertPlan.counts.newAssignments).toBe(1);
    expect(upsertPlan.counts.updatedAssignments).toBe(1);
    expect(upsertPlan.updatedResources[0]?.standardRate).toBe(140);
    expect(upsertPlan.newAssignments[0]?.resourceId).toBe(upsertPlan.newResources[0]?.id);
    expect(upsertPlan.assignmentPreviews[1]?.curveId).toBe('linear');
    expect(upsertPlan.assignmentPreviews[1]?.warnings.length).toBeGreaterThan(0);
    expect(upsertPlan.resourcePreviews[1]?.warnings.length).toBeGreaterThan(0);

    // 2. Add Only
    const addOnlyPlan = buildResourceImportPlan({
      project,
      calendars,
      activities,
      existingResources,
      existingAssignments,
      conflictMode: 'add_only',
      resourcesRows: resRows,
      resourcesMapping: [...resMap],
      assignmentsRows: asgRows,
      assignmentsMapping: [...asgMap],
      idSeed: 'ao',
    });
    expect(addOnlyPlan.counts.skippedResources).toBe(1);
    expect(addOnlyPlan.counts.newResources).toBe(1);
    expect(addOnlyPlan.counts.skippedAssignments).toBe(1);
    expect(addOnlyPlan.counts.newAssignments).toBe(1);

    // 3. Replace Activity Assignments
    const replacePlan = buildResourceImportPlan({
      project,
      calendars,
      activities,
      existingResources,
      existingAssignments,
      conflictMode: 'replace_activity_assignments',
      resourcesRows: resRows,
      resourcesMapping: [...resMap],
      assignmentsRows: [['A1010', 'E-PUMP', '8', '0', '8', '', 'Front-Loaded']],
      assignmentsMapping: [...asgMap],
      idSeed: 'rp',
    });
    expect(replacePlan.counts.replacedActivities).toBe(1);
    expect(replacePlan.replaceActivityIds).toEqual(['act-1']);
    expect(replacePlan.newAssignments).toHaveLength(1);
  });

  it('rejects unknown Activity IDs, missing Resource IDs, and duplicate keys inside sheet', () => {
    const plan = buildResourceImportPlan({
      project,
      calendars,
      activities,
      existingResources,
      existingAssignments,
      conflictMode: 'upsert',
      assignmentsRows: [
        ['MISSING-ACT', 'L-MASON', '5', '0', '5'],
        ['A1010', 'UNKNOWN-RES', '5', '0', '5'],
        ['A1020', 'L-MASON', '5', '0', '5'],
        ['A1020', 'L-MASON', '8', '0', '8'],
      ],
      assignmentsMapping: ['activityCode', 'resourceCode', 'budgetedUnits', 'actualUnits', 'remainingUnits'],
    });
    expect(plan.counts.newAssignments).toBe(1);
    expect(plan.counts.errorAssignments).toBe(3);
  });

  it('generates a valid 2-sheet .xlsx template and round-trips it cleanly', () => {
    const bytes = generateResourceTemplateWorkbook(['A1010', 'A1020', 'A1030'], 'EGP');
    expect(bytes.byteLength).toBeGreaterThan(1000);
    const parsed = parseResourceWorkbook(bytes, 'StartPlan_Resources_Template.xlsx');
    expect(parsed.resourcesSheet?.rows).toHaveLength(3);
    expect(parsed.assignmentsSheet?.rows).toHaveLength(3);
    expect(parsed.assignmentsSheet?.rows[0]?.[0]).toBe('A1010');
  });
});
