import { describe, expect, it, vi } from 'vitest';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { computeSchedule, detectCycle } from '@/engine/cpm';
import { DEFAULT_DCMA_THRESHOLDS, runDcmaAudit } from '@/engine/dcmaAudit';
import { computeEvm } from '@/engine/evm';
import { parseAndValidateJsonBackup, serializeJsonBackup } from '@/engine/exporters/jsonBackup';
import { computePeriodDeltaPreview, generateFinancialPeriods, storePeriodPerformance } from '@/engine/financialPeriods';
import { detectOutOfSequence } from '@/engine/outOfSequence';
import { levelResources } from '@/engine/resourceLeveling';
import { compareSchedules } from '@/engine/scheduleDiff';
import { computePhysicalPercentFromSteps } from '@/engine/steps';
import { runTimeImpactAnalysis } from '@/engine/tia';
import { exportXer, parseXer } from '@/engine/xerParser';
import { getDefaultUnitsOfMeasure } from '@/utils/unitsOfMeasure';
import type { ActivityCodeType, ActivityCodeValue } from '@/types/codes';
import type {
  Activity,
  Baseline,
  BaselineActivitySnapshot,
  DelayEvent,
  Dependency,
  ExchangeRate,
  Project,
  Resource,
  ResourceAssignment,
  ResourceCurveId,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ProjectBundle } from '@/types/io';
import type { ActivityStep } from '@/types/steps';

vi.mock('@/db/repository', () => ({
  APP_SETTING_KEYS: { locale: 'locale', theme: 'theme', activeProjectId: 'activeProjectId' },
  loadUIPreferences: vi.fn(async () => ({})),
  setSetting: vi.fn(async () => undefined),
  getSetting: vi.fn(async () => null),
  listProjects: vi.fn(async () => []),
  listPrintPresets: vi.fn(async () => []),
  listScheduleLayouts: vi.fn(async () => []),
  loadProjectBundle: vi.fn(async () => null),
  saveProjectBundle: vi.fn(async () => undefined),
  saveActivitiesBulk: vi.fn(async () => undefined),
  saveDependenciesBulk: vi.fn(async () => undefined),
  saveWbsNodesBulk: vi.fn(async () => undefined),
  saveCalendarsBulk: vi.fn(async () => undefined),
  saveResourcesBulk: vi.fn(async () => undefined),
  saveAssignmentsBulk: vi.fn(async () => undefined),
  saveExchangeRatesBulk: vi.fn(async () => undefined),
  saveDelayEventsBulk: vi.fn(async () => undefined),
  saveActivityCodeTypesBulk: vi.fn(async () => undefined),
  saveActivityCodeValuesBulk: vi.fn(async () => undefined),
  saveActivityStepsBulk: vi.fn(async () => undefined),
  saveFinancialPeriodsBulk: vi.fn(async () => undefined),
  savePeriodSnapshotRecord: vi.fn(async () => undefined),
  deleteActivityCodeTypeRecord: vi.fn(async () => undefined),
  deleteActivityCodeValueRecord: vi.fn(async () => undefined),
  deleteFinancialPeriodRecord: vi.fn(async () => undefined),
  reopenFinancialPeriodRecord: vi.fn(async () => undefined),
  replaceActivityStepsForActivity: vi.fn(async () => undefined),
  replacePrintPresets: vi.fn(async () => undefined),
  replaceScheduleLayouts: vi.fn(async () => undefined),
  updateProjectMeta: vi.fn(async () => undefined),
  listEpsNodes: vi.fn(async () => []),
  replaceEpsNodes: vi.fn(async () => undefined),
  listProjectRecords: vi.fn(async () => []),
  getProjectRecord: vi.fn(async () => undefined),
  saveProjectRecord: vi.fn(async () => undefined),
  deleteProjectRecordById: vi.fn(async () => undefined),
  replaceAllProjectRecords: vi.fn(async () => undefined),
}));

vi.mock('@/db/schema', () => ({ db: {} }));

import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

const PROJECT_ID = 'proj-alnoor';
const START_DATE = '2026-01-03'; // Saturday (working day on 6-day MENA Fri-off calendar)

function buildAlNoorPlazaBundle(): {
  bundle: ProjectBundle;
  critChainIds: string[];
  parallelBranchIds: string[];
  overallocIds: string[];
  oosPredId: string;
  oosSuccId: string;
  startMileId: string;
  finishMileId: string;
  loeId: string;
  constrainedPrimaryId: string;
  constrainedHardId: string;
} {
  const cal6d: WorkCalendar = {
    id: 'cal-6d',
    projectId: PROJECT_ID,
    name: 'MENA 6-Day (Fri Off)',
    nameAr: '6 أيام (الجمعة إجازة)',
    workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
    hoursPerDay: 8,
    holidays: [{ date: '2026-04-25', name: 'Sinai Liberation Day', nameAr: 'عيد تحرير سيناء' }],
    isDefault: true,
  };
  const cal7d: WorkCalendar = {
    id: 'cal-7d',
    projectId: PROJECT_ID,
    name: '7-Day Curing & Delivery',
    nameAr: '7 أيام معالجة وتوريد',
    workingDays: [...CALENDAR_PRESETS.CONTINUOUS_7DAY],
    hoursPerDay: 8,
    holidays: [],
    isDefault: false,
  };
  const calRamadan: WorkCalendar = {
    id: 'cal-ramadan',
    projectId: PROJECT_ID,
    name: 'MENA 6-Day + Ramadan 6h',
    nameAr: '6 أيام + رمضان 6 ساعات',
    workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
    hoursPerDay: 8,
    seasonalExceptions: [
      {
        id: 'exc-ramadan',
        name: 'Ramadan 6h/day',
        startDate: '2026-02-18',
        endDate: '2026-03-19',
        hoursPerDay: 6,
      },
    ],
    holidays: [],
    isDefault: false,
  };

  const project: Project = {
    id: PROJECT_ID,
    code: 'ANP-2026',
    name: 'Al-Noor Commercial Plaza',
    nameAr: 'بلازا النور التجارية',
    startDate: START_DATE,
    dataDate: START_DATE,
    defaultCalendarId: cal6d.id,
    baseCurrency: 'EGP',
    activeBaselineId: null,
    eacFormula: 'cpi',
    evBasis: 'physical',
    lagCalendarMode: 'predecessor',
    scheduleLogicMode: 'retained_logic',
    createdAt: '2026-01-03T00:00:00.000Z',
    updatedAt: '2026-01-03T00:00:00.000Z',
  };

  const exchangeRates: ExchangeRate[] = [
    { id: 'fx-egp', projectId: PROJECT_ID, currencyCode: 'EGP', rateToBase: 1, updatedAt: '' },
    { id: 'fx-usd', projectId: PROJECT_ID, currencyCode: 'USD', rateToBase: 50, updatedAt: '' },
  ];

  // 4-Level WBS: Level 1 (Root) -> Level 2 (Phase) -> Level 3 (Zone) -> Level 4 (Trade)
  const wbsNodes: WBSNode[] = [
    { id: 'w-root', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Al-Noor Plaza', nameAr: 'بلازا النور', sortOrder: 10, isCollapsed: false },
    { id: 'w-mil', projectId: PROJECT_ID, parentId: 'w-root', code: '1.1', name: 'Milestones', nameAr: 'المعالم الرئيسية', sortOrder: 20, isCollapsed: false },
    { id: 'w-mob', projectId: PROJECT_ID, parentId: 'w-root', code: '1.2', name: 'Mobilization & Enabling', nameAr: 'التجهيز والتمهيد', sortOrder: 30, isCollapsed: false },
    { id: 'w-sub', projectId: PROJECT_ID, parentId: 'w-root', code: '1.3', name: 'Substructure', nameAr: 'الأساسات', sortOrder: 40, isCollapsed: false },
    { id: 'w-sup', projectId: PROJECT_ID, parentId: 'w-root', code: '1.4', name: 'Superstructure', nameAr: 'الهيكل الخرساني', sortOrder: 50, isCollapsed: false },
    { id: 'w-sup-za', projectId: PROJECT_ID, parentId: 'w-sup', code: '1.4.1', name: 'Zone A Tower', nameAr: 'منطقة أ', sortOrder: 51, isCollapsed: false },
    { id: 'w-sup-za-rc', projectId: PROJECT_ID, parentId: 'w-sup-za', code: '1.4.1.1', name: 'Concrete Works', nameAr: 'أعمال الخرسانة', sortOrder: 52, isCollapsed: false },
    { id: 'w-mep', projectId: PROJECT_ID, parentId: 'w-root', code: '1.5', name: 'MEP Systems', nameAr: 'الكهروميكانيك', sortOrder: 60, isCollapsed: false },
    { id: 'w-fin', projectId: PROJECT_ID, parentId: 'w-root', code: '1.6', name: 'Finishes', nameAr: 'التشطيبات', sortOrder: 70, isCollapsed: false },
    { id: 'w-com', projectId: PROJECT_ID, parentId: 'w-root', code: '1.7', name: 'Commissioning & Handover', nameAr: 'الاختبارات والتسليم', sortOrder: 80, isCollapsed: false },
  ];

  // Activity Codes (Phase, Zone, Discipline)
  const activityCodeTypes: ActivityCodeType[] = [
    { id: 'ct-phase', projectId: PROJECT_ID, name: 'Phase', nameAr: 'المرحلة', order: 1 },
    { id: 'ct-zone', projectId: PROJECT_ID, name: 'Zone', nameAr: 'المنطقة', order: 2 },
    { id: 'ct-disc', projectId: PROJECT_ID, name: 'Discipline', nameAr: 'التخصص', order: 3 },
  ];
  const activityCodeValues: ActivityCodeValue[] = [
    { id: 'cv-ph-1', projectId: PROJECT_ID, codeTypeId: 'ct-phase', code: 'PH1', name: 'Enabling & Sub', nameAr: 'تمهيد وأساسات', color: '#0ea5e9', order: 1 },
    { id: 'cv-ph-2', projectId: PROJECT_ID, codeTypeId: 'ct-phase', code: 'PH2', name: 'Core & Shell', nameAr: 'هيكل', color: '#6366f1', order: 2 },
    { id: 'cv-ph-3', projectId: PROJECT_ID, codeTypeId: 'ct-phase', code: 'PH3', name: 'MEP & Finishes', nameAr: 'كهروميكانيك وتشطيبات', color: '#10b981', order: 3 },
    { id: 'cv-z-a', projectId: PROJECT_ID, codeTypeId: 'ct-zone', code: 'ZA', name: 'Zone A', nameAr: 'منطقة أ', color: '#f59e0b', order: 1 },
    { id: 'cv-z-b', projectId: PROJECT_ID, codeTypeId: 'ct-zone', code: 'ZB', name: 'Zone B', nameAr: 'منطقة ب', color: '#ec4899', order: 2 },
    { id: 'cv-d-civ', projectId: PROJECT_ID, codeTypeId: 'ct-disc', code: 'CIV', name: 'Civil', nameAr: 'مدني', color: '#2563eb', order: 1 },
    { id: 'cv-d-mep', projectId: PROJECT_ID, codeTypeId: 'ct-disc', code: 'MEP', name: 'MEP', nameAr: 'كهروميكانيك', color: '#16a34a', order: 2 },
    { id: 'cv-d-arc', projectId: PROJECT_ID, codeTypeId: 'ct-disc', code: 'ARC', name: 'Architectural', nameAr: 'معماري', color: '#9333ea', order: 3 },
  ];

  const activities: Activity[] = [];
  const dependencies: Dependency[] = [];
  const addAct = (a: Activity) => {
    activities.push(a);
    return a.id;
  };
  let depSeq = 1;
  const link = (pred: string, succ: string, type: Dependency['type'] = 'FS', lagDays = 0) => {
    dependencies.push({
      id: `dep-${depSeq++}`,
      projectId: PROJECT_ID,
      predecessorId: pred,
      successorId: succ,
      type,
      lagDays,
    });
  };

  const baseAct = (
    id: string,
    code: string,
    wbsId: string,
    name: string,
    dur: number,
    sortOrder: number,
    extra: Partial<Activity> = {},
  ): Activity => ({
    id,
    projectId: PROJECT_ID,
    wbsId,
    activityCode: code,
    name,
    nameAr: name,
    nodeType: dur === 0 ? 'milestone' : 'task',
    milestoneType: dur === 0 ? 'finish' : undefined,
    durationDays: dur,
    remainingDurationDays: dur,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'EGP',
    actualFixedCost: 0,
    constraintType: 'NONE',
    sortOrder,
    ...extra,
  });

  // Start Milestone (no pred)
  const startMileId = addAct(
    baseAct('act-start', 'M-START', 'w-mil', 'Project NTP / Start', 0, 1, {
      milestoneType: 'start',
      codeValues: { 'ct-phase': 'cv-ph-1', 'ct-zone': 'cv-z-a', 'ct-disc': 'cv-d-civ' },
    }),
  );

  // Critical spine: 36 sequential activities across Mobilization -> Substructure -> Superstructure -> MEP -> Finishes -> Commissioning
  const critChainIds: string[] = [];
  for (let i = 1; i <= 36; i++) {
    const wbs =
      i <= 6 ? 'w-mob' :
      i <= 12 ? 'w-sub' :
      i <= 20 ? 'w-sup-za-rc' :
      i <= 26 ? 'w-mep' :
      i <= 32 ? 'w-fin' :
      'w-com';
    const phase = i <= 12 ? 'cv-ph-1' : i <= 20 ? 'cv-ph-2' : 'cv-ph-3';
    const disc = i <= 20 ? 'cv-d-civ' : i <= 26 ? 'cv-d-mep' : 'cv-d-arc';
    const dur = i % 5 === 0 ? 7 : i % 3 === 0 ? 6 : 5;
    const cal = i === 10 || i === 16 ? cal7d.id : i === 14 ? calRamadan.id : null;
    const id = addAct(
      baseAct(`act-c${i}`, `C${1000 + i * 10}`, wbs, `Critical Package ${i}`, dur, 10 + i, {
        calendarId: cal,
        fixedCost: i % 4 === 0 ? 25000 : 0,
        codeValues: { 'ct-phase': phase, 'ct-zone': 'cv-z-a', 'ct-disc': disc },
      }),
    );
    critChainIds.push(id);
    if (i === 1) link(startMileId, id, 'FS', 0);
    else if (i === 12) link(critChainIds[i - 2]!, id, 'SS', 2); // SS +2d (after C7/C8/C9 so OOS C8->C9 is cleanly FS)
    else if (i === 18) link(critChainIds[i - 2]!, id, 'FS', 2); // FS +2d
    else if (i === 24) link(critChainIds[i - 2]!, id, 'FS', -2); // FS -2d lead
    else link(critChainIds[i - 2]!, id, 'FS', 0);
  }

  // Add non-negative Primary + Secondary P6 constraints on C1010 (start >= Jan 03, finish <= Dec 31)
  const constrainedPrimaryId = critChainIds[0]!;
  const c1 = activities.find((a) => a.id === constrainedPrimaryId)!;
  c1.constraintType = 'CS_MSOA';
  c1.constraintDate = START_DATE;
  c1.secondaryConstraintType = 'CS_MEOB';
  c1.secondaryConstraintDate = '2027-06-30';

  // Parallel branches (72 tasks total: 3 branches × 24 tasks) => zero open ends, all connected from Start/early spine to Finish/late spine
  const parallelBranchIds: string[] = [];
  for (let b = 1; b <= 3; b++) {
    let prev = critChainIds[b]!;
    for (let j = 1; j <= 24; j++) {
      const wbs =
        j <= 5 ? 'w-mob' :
        j <= 10 ? 'w-sub' :
        j <= 16 ? 'w-sup' :
        j <= 20 ? 'w-mep' :
        'w-fin';
      const id = addAct(
        baseAct(`act-b${b}-${j}`, `B${b}${String(j).padStart(2, '0')}0`, wbs, `Branch ${b} Task ${j}`, j % 4 === 0 ? 4 : 3, 100 + b * 30 + j, {
          calendarId: j === 12 ? calRamadan.id : null,
          codeValues: {
            'ct-phase': j <= 10 ? 'cv-ph-1' : j <= 16 ? 'cv-ph-2' : 'cv-ph-3',
            'ct-zone': b % 2 === 0 ? 'cv-z-b' : 'cv-z-a',
            'ct-disc': j <= 16 ? 'cv-d-civ' : j <= 20 ? 'cv-d-mep' : 'cv-d-arc',
          },
        }),
      );
      parallelBranchIds.push(id);
      if (j === 1) link(prev, id, b === 2 ? 'SS' : 'FS', b === 2 ? 2 : 0);
      else if (j === 10 && b === 1) link(prev, id, 'FF', 2); // FF +2d
      else if (j === 15 && b === 3) link(prev, id, 'FS', 5); // FS +5d
      else if (j === 18 && b === 2) link(prev, id, 'SF', 4); // SF +4d
      else link(prev, id, 'FS', 0);
      prev = id;
    }
    // Tie end of every branch back into late spine (Commissioning) so zero open ends!
    link(prev, critChainIds[33 + (b % 3)]!, 'FS', 0);
  }

  // Ensure every single task has a successor — add soft extra tasks (2 more => total = 1 start + 36 crit + 72 branch + 2 extra + 1 LOE + 1 finish = 113 activities!)
  const extra1 = addAct(
    baseAct('act-ex1', 'X1010', 'w-com', 'Authority Final Sign-Off', 4, 300, {
      codeValues: { 'ct-phase': 'cv-ph-3', 'ct-zone': 'cv-z-a', 'ct-disc': 'cv-d-arc' },
    }),
  );
  const extra2 = addAct(
    baseAct('act-ex2', 'X1020', 'w-com', 'As-Built Drawings Submission', 3, 301, {
      codeValues: { 'ct-phase': 'cv-ph-3', 'ct-zone': 'cv-z-b', 'ct-disc': 'cv-d-arc' },
    }),
  );
  // Intentional non-negative Hard constraint (CS_MSO) on X1010 to verify DCMA #6 flags it (actually start date = early baseline date, wait: let's set it later after checking or on an independent non-driving task)
  link(critChainIds[30]!, extra1, 'FS', 0);
  link(extra1, extra2, 'FS', 0);

  // LOE (Level of Effort) spanning entire project
  const loeId = addAct(
    baseAct('act-loe', 'LOE-100', 'w-mob', 'Site Management & Security', 1, 310, {
      nodeType: 'loe',
      codeValues: { 'ct-phase': 'cv-ph-1', 'ct-zone': 'cv-z-a', 'ct-disc': 'cv-d-civ' },
    }),
  );

  // Finish Milestone (no succ)
  const finishMileId = addAct(
    baseAct('act-finish', 'M-FINISH', 'w-mil', 'Substantial Completion & Handover', 0, 999, {
      milestoneType: 'finish',
      codeValues: { 'ct-phase': 'cv-ph-3', 'ct-zone': 'cv-z-a', 'ct-disc': 'cv-d-civ' },
    }),
  );
  link(critChainIds[35]!, finishMileId, 'FS', 0);
  link(extra2, finishMileId, 'FS', 0);
  link(startMileId, loeId, 'SS', 0);
  link(loeId, finishMileId, 'FF', 0);

  // Intentional over-allocation: 3 parallel tasks starting at same time sharing L-STEEL (maxUnitsPerDay = 2)
  const overallocIds = [parallelBranchIds[0]!, parallelBranchIds[24]!, parallelBranchIds[48]!];

  // Resources (EGP + USD equipment)
  const resources: Resource[] = [
    { id: 'r-steel', projectId: PROJECT_ID, code: 'L-STEEL', name: 'Steel Fixer Crew', nameAr: 'طاقم حدادة', type: 'labor', rateUnit: 'day', unitLabel: 'day', standardRate: 1200, currency: 'EGP', maxUnitsPerDay: 2 },
    { id: 'r-mep', projectId: PROJECT_ID, code: 'L-MEP', name: 'MEP Crew', nameAr: 'طاقم كهروميكانيك', type: 'labor', rateUnit: 'day', unitLabel: 'day', standardRate: 1500, currency: 'EGP', maxUnitsPerDay: 8 },
    { id: 'r-crane', projectId: PROJECT_ID, code: 'E-CRANE', name: 'Tower Crane', nameAr: 'ونش برجي', type: 'equipment', rateUnit: 'day', unitLabel: 'day', standardRate: 400, currency: 'USD', maxUnitsPerDay: 1 },
    { id: 'r-conc', projectId: PROJECT_ID, code: 'M-CONC', name: 'Ready-Mix Concrete', nameAr: 'خرسانة جاهزة', type: 'material', rateUnit: 'unit', unitLabel: 'm3', standardRate: 2400, currency: 'EGP', maxUnitsPerDay: 200 },
  ];

  const curves: ResourceCurveId[] = ['linear', 'bell_shaped', 'front_loaded', 'back_loaded', 'trapezoidal'];
  const assignments: ResourceAssignment[] = [];
  let asgSeq = 1;
  // Assign resources across critical spine using all 5 curves
  for (let i = 0; i < critChainIds.length; i++) {
    const actId = critChainIds[i]!;
    const res = i < 20 ? resources[0]! : resources[1]!;
    assignments.push({
      id: `asg-${asgSeq++}`,
      projectId: PROJECT_ID,
      activityId: actId,
      resourceId: res.id,
      plannedUnits: 10,
      actualUnits: 0,
      remainingUnits: 10,
      curveId: curves[i % curves.length],
    });
    if (i % 6 === 0) {
      assignments.push({
        id: `asg-${asgSeq++}`,
        projectId: PROJECT_ID,
        activityId: actId,
        resourceId: resources[2]!.id, // USD tower crane
        plannedUnits: 2,
        actualUnits: 0,
        remainingUnits: 2,
        curveId: 'bell_shaped',
      });
    }
    if (i >= 6 && i <= 18) {
      assignments.push({
        id: `asg-${asgSeq++}`,
        projectId: PROJECT_ID,
        activityId: actId,
        resourceId: resources[3]!.id, // Concrete m3
        plannedUnits: 40,
        actualUnits: 0,
        remainingUnits: 40,
        curveId: 'front_loaded',
      });
    }
  }
  // Intentional over-allocation on L-STEEL (maxUnitsPerDay=2) across 3 concurrent tasks:
  // 6 units over 3 days = 2 units/day EACH (individually feasible, 6/day combined >> 2/day cap!)
  for (const oid of overallocIds) {
    assignments.push({
      id: `asg-${asgSeq++}`,
      projectId: PROJECT_ID,
      activityId: oid,
      resourceId: resources[0]!.id,
      plannedUnits: 6,
      actualUnits: 0,
      remainingUnits: 6,
      curveId: 'linear',
    });
  }

  // Weighted Activity Steps on 6 activities
  const activitySteps: ActivityStep[] = [];
  for (let s = 0; s < 6; s++) {
    const aid = critChainIds[s]!;
    activitySteps.push(
      { id: `stp-${s}-1`, activityId: aid, order: 1, name: 'Shop Drawings', weight: 30, percentComplete: 0, completed: false },
      { id: `stp-${s}-2`, activityId: aid, order: 2, name: 'Material Delivery', weight: 30, percentComplete: 0, completed: false },
      { id: `stp-${s}-3`, activityId: aid, order: 3, name: 'Installation & QA', weight: 40, percentComplete: 0, completed: false },
    );
  }

  const bundle: ProjectBundle = {
    project,
    calendars: [cal6d, cal7d, calRamadan],
    wbsNodes,
    activities,
    dependencies,
    resources,
    assignments,
    exchangeRates,
    baselines: [],
    baselineActivities: [],
    baselineAssignments: [],
    delayEvents: [],
    activityCodeTypes,
    activityCodeValues,
    financialPeriods: [],
    periodSnapshots: [],
    activitySteps,
  };

  return {
    bundle,
    critChainIds,
    parallelBranchIds,
    overallocIds,
    oosPredId: critChainIds[7]!, // C1080 (index 7) -> C1090 (index 8) is FS link
    oosSuccId: critChainIds[8]!,
    startMileId,
    finishMileId,
    loeId,
    constrainedPrimaryId,
    constrainedHardId: extra1,
  };
}

function makeBaselineSnapshot(bundle: ProjectBundle, blId: string): {
  baseline: Baseline;
  snapshots: BaselineActivitySnapshot[];
} {
  const sched = computeSchedule(bundle);
  if (!sched.ok) throw new Error(sched.error.message);
  const baseline: Baseline = {
    id: blId,
    projectId: bundle.project.id,
    name: 'BL-00 Ideal Baseline',
    nameAr: 'خط الأساس المثالي BL-00',
    dataDate: bundle.project.dataDate,
    createdAt: '2026-01-03T00:00:00.000Z',
    isActive: true,
  };
  const snapshots: BaselineActivitySnapshot[] = bundle.activities.map((a) => {
    const s = sched.activities[a.id]!;
    return {
      id: `bla-${blId}-${a.id}`,
      baselineId: blId,
      activityId: a.id,
      startDate: s.earlyStart,
      finishDate: s.earlyFinish,
      startEpochDay: s.esEpoch,
      endEpochDay: s.efEpoch,
      durationDays: a.nodeType === 'milestone' ? 0 : a.durationDays,
      plannedCostBase: s.plannedCostBase,
    };
  });
  return { baseline, snapshots };
}

describe('Full-Lifecycle Stress Test — Al-Noor Commercial Plaza (113 Activities, v3.4)', () => {
  it('executes Baseline -> Progress Update -> Recovery -> Round-Trip across every engine', async () => {
    const built = buildAlNoorPlazaBundle();
    const {
      bundle,
      critChainIds,
      oosPredId,
      oosSuccId,
      startMileId,
      finishMileId,
      loeId,
      constrainedPrimaryId,
      constrainedHardId,
    } = built;

    expect(bundle.activities.length).toBeGreaterThanOrEqual(110);
    expect(detectCycle(bundle.activities, bundle.dependencies)).toBeNull();

    // Ensure exactly 1 start open end (M-START) and 1 finish open end (M-FINISH) among core tasks
    const coreNonLoe = bundle.activities.filter((a) => a.nodeType !== 'loe');
    const coreIds = new Set(coreNonLoe.map((a) => a.id));
    const coreDeps = bundle.dependencies.filter((d) => coreIds.has(d.predecessorId) && coreIds.has(d.successorId));
    const predsCount = new Map<string, number>();
    const succsCount = new Map<string, number>();
    for (const d of coreDeps) {
      predsCount.set(d.successorId, (predsCount.get(d.successorId) ?? 0) + 1);
      succsCount.set(d.predecessorId, (succsCount.get(d.predecessorId) ?? 0) + 1);
    }
    const noPred = coreNonLoe.filter((a) => !predsCount.get(a.id)).map((a) => a.id);
    const noSucc = coreNonLoe.filter((a) => !succsCount.get(a.id)).map((a) => a.id);
    expect(noPred).toEqual([startMileId]);
    expect(noSucc).toEqual([finishMileId]);

    // ================== STAGE A: IDEAL BASELINE (BL-00) ==================
    const tCpm0 = performance.now();
    const blSched = computeSchedule(bundle);
    const cpmMs = performance.now() - tCpm0;
    expect(blSched.ok).toBe(true);
    if (!blSched.ok) return;
    expect(cpmMs).toBeLessThan(500);

    const blFinish = blSched.activities[finishMileId]!.earlyFinish;
    // All activities in ideal baseline have TF >= 0
    for (const a of bundle.activities) {
      expect(blSched.activities[a.id]!.totalFloat).toBeGreaterThanOrEqual(0);
    }

    // Duration +5d cascading regression check on critical predecessor C1010
    const durBumpActs = bundle.activities.map((a) =>
      a.id === critChainIds[0]
        ? { ...a, durationDays: a.durationDays + 5, remainingDurationDays: a.durationDays + 5 }
        : a,
    );
    const durBumpSched = computeSchedule({ ...bundle, activities: durBumpActs });
    expect(durBumpSched.ok).toBe(true);
    if (!durBumpSched.ok) return;
    const calEng = new CalendarEngine(bundle.calendars[0]!);
    expect(durBumpSched.projectFinish > blFinish).toBe(true);
    expect(durBumpSched.projectDurationDays - blSched.projectDurationDays).toBe(5);

    // Lag +3d and -2d cascading check on critical FS link C1020 -> C1030
    const targetDep = bundle.dependencies.find(
      (d) => d.predecessorId === critChainIds[1] && d.successorId === critChainIds[2],
    )!;
    const lagPlus3 = computeSchedule({
      ...bundle,
      dependencies: bundle.dependencies.map((d) => (d.id === targetDep.id ? { ...d, lagDays: 3 } : d)),
    });
    const lagMinus2 = computeSchedule({
      ...bundle,
      dependencies: bundle.dependencies.map((d) => (d.id === targetDep.id ? { ...d, lagDays: -2 } : d)),
    });
    expect(lagPlus3.ok && lagMinus2.ok).toBe(true);
    if (!lagPlus3.ok || !lagMinus2.ok) return;
    // Exact +3 / -2 working-day shift on C1030 itself (on 6-day calendar)
    const baseC3Start = calEng.cumWorkBefore(Date.parse(blSched.activities[critChainIds[2]!]!.earlyStart) / 86400000);
    const plus3C3Start = calEng.cumWorkBefore(Date.parse(lagPlus3.activities[critChainIds[2]!]!.earlyStart) / 86400000);
    const minus2C3Start = calEng.cumWorkBefore(Date.parse(lagMinus2.activities[critChainIds[2]!]!.earlyStart) / 86400000);
    expect(plus3C3Start - baseC3Start).toBe(3);
    expect(minus2C3Start - baseC3Start).toBe(-2);
    expect(lagPlus3.projectDurationDays).toBeGreaterThan(blSched.projectDurationDays);
    expect(lagMinus2.projectDurationDays).toBeLessThan(blSched.projectDurationDays);

    // Store-level Auto-Schedule OFF -> edit duration & lag -> scheduleDirty === true -> rescheduleF9
    useUIStore.setState({ autoSchedule: false, scheduleDirty: false });
    useProjectStore.setState({
      loading: false,
      error: null,
      projectsList: [bundle.project],
      project: bundle.project,
      calendars: bundle.calendars,
      wbsNodes: bundle.wbsNodes,
      activities: structuredClone(bundle.activities),
      dependencies: structuredClone(bundle.dependencies),
      resources: bundle.resources,
      assignments: bundle.assignments,
      exchangeRates: bundle.exchangeRates,
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
      delayEvents: [],
      activityCodeTypes: bundle.activityCodeTypes ?? [],
      activityCodeValues: bundle.activityCodeValues ?? [],
      financialPeriods: [],
      periodSnapshots: [],
      activitySteps: bundle.activitySteps ?? [],
      schedule: blSched,
    });
    await useProjectStore.getState().updateActivity(critChainIds[0]!, { durationDays: 10 });
    await useProjectStore.getState().updateDependency(targetDep.id, { lagDays: 2 });
    expect(useUIStore.getState().scheduleDirty).toBe(true);
    const frozenSched = useProjectStore.getState().schedule;
    expect(frozenSched?.ok ? frozenSched.projectFinish : '').toBe(blSched.projectFinish);
    const postF9 = await useProjectStore.getState().rescheduleF9(START_DATE, 'retained_logic');
    expect(useUIStore.getState().scheduleDirty).toBe(false);
    expect(postF9?.ok).toBe(true);
    if (!postF9?.ok) return;
    expect(postF9.projectFinish > blSched.projectFinish).toBe(true);
    useUIStore.setState({ autoSchedule: true, scheduleDirty: false });

    // Save clean BL-00 snapshot
    const { baseline: bl00, snapshots: bl00Snaps } = makeBaselineSnapshot(bundle, 'bl-00');
    const blBundle: ProjectBundle = {
      ...bundle,
      project: { ...bundle.project, activeBaselineId: bl00.id },
      baselines: [bl00],
      baselineActivities: bl00Snaps,
    };

    // DCMA 14-Point Audit on BL-00 (also place a Secondary Hard constraint on extra1? Actually test with 1 non-driving Secondary CS_MSO on extra1)
    const dcmaTestBundle: ProjectBundle = {
      ...blBundle,
      activities: blBundle.activities.map((a) =>
        a.id === constrainedHardId
          ? {
              ...a,
              constraintType: 'CS_MSOA',
              constraintDate: START_DATE,
              secondaryConstraintType: 'CS_MSO',
              secondaryConstraintDate: blSched.activities[a.id]!.earlyStart,
            }
          : a,
      ),
    };
    const tDcma0 = performance.now();
    const dcmaReport = runDcmaAudit({
      bundle: dcmaTestBundle,
      schedule: blSched,
      thresholds: DEFAULT_DCMA_THRESHOLDS,
      baselines: [bl00],
    });
    const dcmaMs = performance.now() - tDcma0;
    const logicCheck = dcmaReport.checks.find((c) => c.id === 'logic')!;
    const hcCheck = dcmaReport.checks.find((c) => c.id === 'hard_constraints')!;
    expect(logicCheck.numerator).toBe(0);
    expect(hcCheck.numerator).toBe(1);
    expect(hcCheck.offendingItems[0]?.activityId).toBe(constrainedHardId);

    // ================== STAGE B: PROGRESS UPDATE (DD = Start + 35 working days) ==================
    const startEpochDay = Math.floor(Date.parse(START_DATE) / 86400000);
    const ddEpoch = calEng.addWorkingDays(calEng.snapForward(startEpochDay), 35);
    const dataDateISO = new Date(ddEpoch * 86400000).toISOString().slice(0, 10);

    const updActs = structuredClone(blBundle.activities);
    const updAsgs = structuredClone(blBundle.assignments);
    const updSteps = structuredClone(blBundle.activitySteps ?? []);

    // Mark weighted steps 100% on first 4 completed activities
    for (const st of updSteps) {
      if (critChainIds.slice(0, 4).includes(st.activityId)) {
        st.completed = true;
        st.percentComplete = 100;
      }
    }
    expect(computePhysicalPercentFromSteps(updSteps.filter((s) => s.activityId === critChainIds[0]))).toBe(100);

    // Completed: Start Milestone + C1..C6 (actual dates from BL-00)
    const startMile = updActs.find((a) => a.id === startMileId)!;
    startMile.actualStart = START_DATE;
    startMile.actualFinish = START_DATE;
    startMile.durationPercentComplete = 100;
    startMile.physicalPercentComplete = 100;
    startMile.remainingDurationDays = 0;

    for (let i = 0; i < 6; i++) {
      const a = updActs.find((x) => x.id === critChainIds[i]!)!;
      const s = blSched.activities[a.id]!;
      a.actualStart = s.earlyStart;
      a.actualFinish = s.earlyFinish;
      a.durationPercentComplete = 100;
      a.physicalPercentComplete = 100;
      a.remainingDurationDays = 0;
      for (const asg of updAsgs) {
        if (asg.activityId === a.id) {
          asg.actualUnits = asg.plannedUnits * 1.05; // slight 5% cost overrun
          asg.remainingUnits = 0;
        }
      }
    }

    // In-progress critical task C7 (index 6): started on time, deliberately delayed +12d remaining!
    const c7 = updActs.find((x) => x.id === critChainIds[6]!)!;
    const c7Bl = blSched.activities[c7.id]!;
    c7.actualStart = c7Bl.earlyStart;
    c7.remainingDurationDays = 14; // +12d delay beyond normal remaining
    c7.durationPercentComplete = 20;
    c7.physicalPercentComplete = 25;
    for (const asg of updAsgs) {
      if (asg.activityId === c7.id) {
        asg.actualUnits = 3;
        asg.remainingUnits = 9;
      }
    }

    // Deliberate Out-of-Sequence: C8 (oosPredId) NOT finished, while C9 (oosSuccId, FS succ) started!
    const c8 = updActs.find((x) => x.id === oosPredId)!;
    c8.actualStart = dataDateISO;
    c8.remainingDurationDays = 6;
    c8.durationPercentComplete = 10;
    c8.physicalPercentComplete = 10;

    const c9 = updActs.find((x) => x.id === oosSuccId)!;
    c9.actualStart = dataDateISO;
    c9.remainingDurationDays = 10; // delayed
    c9.durationPercentComplete = 20;
    c9.physicalPercentComplete = 20;

    const updBundle: ProjectBundle = {
      ...blBundle,
      project: { ...blBundle.project, dataDate: dataDateISO, scheduleLogicMode: 'retained_logic' },
      activities: updActs,
      assignments: updAsgs,
      activitySteps: updSteps,
    };

    const updRetained = computeSchedule({ ...updBundle, mode: 'retained_logic' });
    const updOverride = computeSchedule({ ...updBundle, mode: 'progress_override' });
    expect(updRetained.ok && updOverride.ok).toBe(true);
    if (!updRetained.ok || !updOverride.ok) return;

    // Finish Milestone slips past BL-00
    const updFinish = updRetained.activities[finishMileId]!.earlyFinish;
    expect(updFinish > blFinish).toBe(true);

    // OOS Detector flags exact C8 -> C9 link
    const oosItems = detectOutOfSequence(
      updBundle.activities,
      updBundle.dependencies,
      calEng,
      dataDateISO,
      new Set(updRetained.criticalActivityIds),
    );
    expect(oosItems.some((x) => x.predecessorCode === c8.activityCode && x.successorCode === c9.activityCode)).toBe(true);

    // Apply Mandatory Finish (CS_MF) at BL-00 Finish Date -> negative Total Float on driving chain & WBS rollups!
    const mfBundle: ProjectBundle = {
      ...updBundle,
      activities: updBundle.activities.map((a) =>
        a.id === finishMileId
          ? { ...a, constraintType: 'CS_MF', constraintDate: blFinish }
          : a,
      ),
    };
    const mfSched = computeSchedule(mfBundle);
    expect(mfSched.ok).toBe(true);
    if (!mfSched.ok) return;
    expect(mfSched.activities[c7.id]!.totalFloat).toBeLessThan(0);
    expect(mfSched.wbsRollups['w-root']!.totalFloat).toBeLessThan(0);
    expect(mfSched.wbsRollups['w-sub']!.totalFloat).toBeLessThan(0);

    // EVM Identities Verification (< 0.01 tolerance)
    const tEvm0 = performance.now();
    const evm = computeEvm({
      project: updBundle.project,
      calendars: updBundle.calendars,
      activities: updBundle.activities,
      schedule: updRetained,
      baselineActivities: bl00Snaps,
      resources: updBundle.resources,
      assignments: updBundle.assignments,
      exchangeRates: updBundle.exchangeRates,
      dataDate: dataDateISO,
      evBasis: 'physical',
      eacFormula: 'cpi',
      tcpiBasis: 'bac',
    });
    const evmMs = performance.now() - tEvm0;
    const { bac, pv, ev, ac, sv, cv, spi, cpi, eac, vac, tcpi } = evm.kpis;
    expect(bac).toBeGreaterThan(0);
    expect(Math.abs(sv - (ev - pv))).toBeLessThan(0.01);
    expect(Math.abs(cv - (ev - ac))).toBeLessThan(0.01);
    if (pv > 0) expect(Math.abs((spi ?? 0) - ev / pv)).toBeLessThan(0.01);
    if (ac > 0) expect(Math.abs((cpi ?? 0) - ev / ac)).toBeLessThan(0.01);
    if (eac !== null && vac !== null) expect(Math.abs(vac - (bac - eac))).toBeLessThan(0.01);
    if (tcpi !== null && Math.abs(bac - ac) > 1e-6) {
      expect(Math.abs(tcpi - (bac - ev) / (bac - ac))).toBeLessThan(0.01);
    }

    const evmEacBasis = computeEvm({
      project: updBundle.project,
      calendars: updBundle.calendars,
      activities: updBundle.activities,
      schedule: updRetained,
      baselineActivities: bl00Snaps,
      resources: updBundle.resources,
      assignments: updBundle.assignments,
      exchangeRates: updBundle.exchangeRates,
      dataDate: dataDateISO,
      evBasis: 'physical',
      eacFormula: 'cpi',
      tcpiBasis: 'eac',
    });
    if (evmEacBasis.kpis.tcpi !== null && evmEacBasis.kpis.eac !== null && Math.abs(evmEacBasis.kpis.eac - ac) > 1e-6) {
      expect(
        Math.abs(evmEacBasis.kpis.tcpi - (bac - ev) / (evmEacBasis.kpis.eac - ac)),
      ).toBeLessThan(0.01);
    }

    // S-Curve / Cash Flow cumulative totals match BAC and AC
    const lastBucket = evm.series[evm.series.length - 1];
    expect(lastBucket).toBeDefined();
    expect(Math.abs((lastBucket?.cumulativePv ?? 0) - bac)).toBeLessThan(1);
    const lastPastBucket = [...evm.series].reverse().find((b) => !b.isFuture);
    expect(lastPastBucket).toBeDefined();
    expect(Math.abs((lastPastBucket?.cumulativeAc ?? 0) - ac)).toBeLessThan(1);

    // Financial Period Performance: generate, preview deltas, store snapshot
    const genRes = generateFinancialPeriods({
      projectId: PROJECT_ID,
      startDate: START_DATE,
      endDate: updRetained.projectFinish,
      cadence: 'monthly_cutoff',
      cutoffDay: 25,
    });
    expect(genRes.ok).toBe(true);
    if (!genRes.ok) return;
    const p1 = genRes.periods[0]!;
    const deltaPreview = computePeriodDeltaPreview({
      period: p1,
      bundle: updBundle,
      evmReport: evm,
      existingSnapshots: [],
      existingPeriods: genRes.periods,
    });
    expect(deltaPreview.evPeriod).toBeGreaterThanOrEqual(0);
    const stored = storePeriodPerformance({
      period: p1,
      bundle: updBundle,
      evmReport: evm,
      existingPeriods: genRes.periods,
      existingSnapshots: [],
    });
    expect(stored.ok).toBe(true);
    if (stored.ok) {
      expect(stored.updatedPeriod.status).toBe('closed');
      expect(Math.abs(stored.snapshot.evCum - ev)).toBeLessThan(0.01);
    }

    // Schedule Compare (BL-00 vs Progress Update)
    const tCmp0 = performance.now();
    const diff = compareSchedules(blBundle, updBundle, {
      baselineSchedule: blSched,
      updateSchedule: updRetained,
    });
    const compareMs = performance.now() - tCmp0;
    expect(diff.summary.projectFinishSlipDays).toBeGreaterThan(0);

    // TIA: insert a 10d delay fragnet directly between critical spine tasks C16 and C17
    const delayEvt: DelayEvent = {
      id: 'de-1',
      projectId: PROJECT_ID,
      title: 'Owner Permit Suspension',
      titleAr: 'تعليق تصريح المالك',
      category: 'excusable_compensable',
      startDate: updRetained.activities[critChainIds[15]!]!.earlyFinish,
      durationDays: 10,
      calendarId: null,
      status: 'active',
      links: [
        { id: 'ln-p', direction: 'predecessor', activityId: critChainIds[15]!, type: 'FS', lagDays: 0 },
        { id: 'ln-s', direction: 'successor', activityId: critChainIds[16]!, type: 'FS', lagDays: 0 },
      ],
      createdAt: '2026-02-12T00:00:00.000Z',
    };
    const tia = runTimeImpactAnalysis(updBundle, [delayEvt]);
    expect(tia.ok).toBe(true);
    if (tia.ok) {
      expect(tia.netEotWorkingDays).toBeGreaterThanOrEqual(8);
    }

    // Resource Leveling resolves intentional over-allocation without moving completed tasks
    const tLvl0 = performance.now();
    const lvl = levelResources(updBundle, updRetained, {
      mode: 'allow_slip',
      includeTypes: ['labor'],
    });
    const levelingMs = performance.now() - tLvl0;
    expect(lvl.overAllocationsBefore.length).toBeGreaterThan(0);
    expect(lvl.overAllocationsAfter.length).toBeLessThan(lvl.overAllocationsBefore.length);
    expect(lvl.shiftedActivities.length).toBeGreaterThan(0);
    for (const moved of lvl.shiftedActivities) {
      const orig = updBundle.activities.find((a) => a.id === moved.activityId)!;
      expect(orig.actualFinish).toBeUndefined();
    }

    // ================== STAGE C: RECOVERY SCHEDULE & ROUND-TRIP ==================
    const recActs = structuredClone(mfBundle.activities);
    const recDeps = structuredClone(mfBundle.dependencies);

    // 1. Fix injected OOS cleanly via logic correction (convert FS C1070->C1080 and C1080->C1090 to SS 0d,
    // matching real-world recovery planning when concurrent site work has already started)
    for (const d of recDeps) {
      if (
        (d.predecessorId === critChainIds[6] && d.successorId === oosPredId) ||
        (d.predecessorId === oosPredId && d.successorId === oosSuccId)
      ) {
        d.type = 'SS';
        d.lagDays = 0;
      }
    }

    // 2. Crash remaining durations on critical tasks C7 + C10..C19
    for (const id of [critChainIds[6]!, ...critChainIds.slice(9, 19)]) {
      const a = recActs.find((x) => x.id === id)!;
      if (!a.actualFinish) {
        a.remainingDurationDays = Math.max(1, Math.round((a.remainingDurationDays ?? a.durationDays) * 0.5));
        a.durationDays = Math.max(a.remainingDurationDays, Math.round(a.durationDays * 0.5));
      }
    }
    // 3. Fast-track 4 critical FS links to SS+2
    for (let i = 20; i <= 23; i++) {
      const d = recDeps.find((x) => x.predecessorId === critChainIds[i] && x.successorId === critChainIds[i + 1]);
      if (d) {
        d.type = 'SS';
        d.lagDays = 2;
      }
    }

    const recBundle: ProjectBundle = { ...mfBundle, activities: recActs, dependencies: recDeps };
    const recSched = computeSchedule(recBundle);
    expect(recSched.ok).toBe(true);
    if (!recSched.ok) return;

    const oosAfterRec = detectOutOfSequence(
      recBundle.activities,
      recBundle.dependencies,
      calEng,
      dataDateISO,
      new Set(recSched.criticalActivityIds),
    );
    expect(oosAfterRec.length).toBe(0);
    expect(recSched.activities[finishMileId]!.earlyFinish <= blFinish).toBe(true);
    expect(recSched.activities[finishMileId]!.totalFloat).toBeGreaterThanOrEqual(0);
    expect(recSched.wbsRollups['w-root']!.totalFloat).toBeGreaterThanOrEqual(0);

    // .XER Round-Trip Serialization
    const tXer0 = performance.now();
    const xerText = exportXer(recBundle, recSched);
    const reimported = parseXer(xerText);
    const xerMs = performance.now() - tXer0;
    expect(reimported.bundle.activities.length).toBe(recBundle.activities.length);
    expect(reimported.bundle.resources.length).toBe(recBundle.resources.length);
    expect(reimported.bundle.activities.some((a) => a.nodeType === 'loe' && a.activityCode === 'LOE-100')).toBe(true);
    const c1Code = recBundle.activities.find((a) => a.id === constrainedPrimaryId)!.activityCode;
    const reC1 = reimported.bundle.activities.find((a) => a.activityCode === c1Code)!;
    expect(reC1.constraintType).toBe('CS_MSOA');
    expect(reC1.constraintDate).toBe(START_DATE);
    expect(reC1.secondaryConstraintType).toBe('CS_MEOB');
    expect(reC1.secondaryConstraintDate).toBe('2027-06-30');
    const reFin = reimported.bundle.activities.find((a) => a.activityCode === 'M-FINISH')!;
    expect(reFin.constraintType).toBe('CS_MF');
    expect(reFin.constraintDate).toBe(blFinish);
    expect((reimported.bundle.activityCodeTypes ?? []).length).toBe((recBundle.activityCodeTypes ?? []).length);

    // JSON Backup Round-Trip (including unitsOfMeasure)
    const uomList = [
      ...getDefaultUnitsOfMeasure(),
      { id: 'uom-gal', abbreviation: 'gal', nameEn: 'Gallon', nameAr: 'جالون' },
    ];
    const json = serializeJsonBackup([recBundle], [], [], uomList);
    const parsedJson = parseAndValidateJsonBackup(json);
    expect(parsedJson.ok).toBe(true);
    if (parsedJson.ok) {
      expect(parsedJson.envelope.projects[0]?.activities.length).toBe(recBundle.activities.length);
      expect(parsedJson.envelope.projects[0]?.baselines.length).toBe(1);
      expect(parsedJson.envelope.unitsOfMeasure?.length).toBe(uomList.length);
    }

    // Print clear benchmark & lifecycle summary for QA report
    console.log(
      JSON.stringify(
        {
          activities: bundle.activities.length,
          dependencies: bundle.dependencies.length,
          timingsMs: {
            cpm: Number(cpmMs.toFixed(2)),
            dcma: Number(dcmaMs.toFixed(2)),
            evm: Number(evmMs.toFixed(2)),
            compare: Number(compareMs.toFixed(2)),
            leveling: Number(levelingMs.toFixed(2)),
            xerRoundTrip: Number(xerMs.toFixed(2)),
          },
          stages: {
            baselineFinish: blFinish,
            baselineDurDays: blSched.projectDurationDays,
            updateDataDate: dataDateISO,
            updateFinish: updRetained.activities[finishMileId]!.earlyFinish,
            updateFinishDeltaDays: diff.summary.projectFinishSlipDays,
            updateMinWbsTF: mfSched.wbsRollups['w-root']!.totalFloat,
            oosFoundInUpdate: oosItems.length,
            recoveryFinish: recSched.activities[finishMileId]!.earlyFinish,
            recoveryOosCount: oosAfterRec.length,
            recoveryRootTF: recSched.wbsRollups['w-root']!.totalFloat,
            tiaNetEotWorkingDays: tia.ok ? tia.netEotWorkingDays : null,
            loeId,
          },
          evm: {
            bac: Math.round(bac),
            pv: Math.round(pv),
            ev: Math.round(ev),
            ac: Math.round(ac),
            spi: spi !== null ? Number(spi.toFixed(3)) : null,
            cpi: cpi !== null ? Number(cpi.toFixed(3)) : null,
          },
          leveling: {
            beforeOverAllocs: lvl.overAllocationsBefore.length,
            afterOverAllocs: lvl.overAllocationsAfter.length,
            movedCount: lvl.shiftedActivities.length,
          },
        },
        null,
        2,
      ),
    );
  });
});
