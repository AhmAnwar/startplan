import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { WBS_COLUMN_DEFS, type WbsColumnState } from '@/engine/columnDefs';
import { computeSchedule, detectCycle } from '@/engine/cpm';
import { DEFAULT_DCMA_THRESHOLDS, runDcmaAudit } from '@/engine/dcmaAudit';
import { computeEvm } from '@/engine/evm';
import { computeGanttPdfLayout, createDefaultPrintPreset } from '@/engine/exporters/ganttPdfLayout';
import { parseAndValidateJsonBackup, serializeJsonBackup } from '@/engine/exporters/jsonBackup';
import { generateFinancialPeriods, storePeriodPerformance } from '@/engine/financialPeriods';
import { applyOOSResolutions, buildOOSResolutionPlans } from '@/engine/oosResolver';
import { detectOutOfSequence } from '@/engine/outOfSequence';
import { compareSchedules } from '@/engine/scheduleDiff';
import { computePhysicalPercentFromSteps } from '@/engine/steps';
import { runTimeImpactAnalysis } from '@/engine/tia';
import { exportXer, parseXer } from '@/engine/xerParser';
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
import type { PeriodPerformanceSnapshot } from '@/types/financialPeriods';
import type { ProjectBundle } from '@/types/io';
import type { ActivityStep } from '@/types/steps';
import { getActivityDurationType, getActivityP6Type } from '@/utils/activityTypes';
import { getDefaultUnitsOfMeasure } from '@/utils/unitsOfMeasure';

const PROJECT_ID = 'proj-crescent';
const START = '2026-01-03'; // Saturday (working day on MENA 6-day Fri-off calendar)

function cloneBundle(b: ProjectBundle): ProjectBundle {
  return JSON.parse(JSON.stringify(b)) as ProjectBundle;
}

function buildCrescentRetailHub(): {
  bundle: ProjectBundle;
  spineIds: string[];
  excavationId: string;
  permitSuspendId: string;
  rsrcInstallId: string;
  oos1PredId: string;
  oos1SuccId: string;
  oos2PredId: string;
  oos2SuccId: string;
  voAnchorPredId: string;
  voAnchorSuccId: string;
  startMileId: string;
  finishMileId: string;
  loeId: string;
  wbsSummaryId: string;
  stepsActId: string;
} {
  const cal6d: WorkCalendar = {
    id: 'cal-6d',
    projectId: PROJECT_ID,
    name: 'MENA 6-Day + Ramadan 6h',
    nameAr: '6 أيام (الجمعة إجازة) + رمضان 6 ساعات',
    workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
    hoursPerDay: 8,
    holidays: [{ date: '2026-03-20', name: 'Eid Al-Fitr', nameAr: 'عيد الفطر' }],
    seasonalExceptions: [
      {
        id: 'exc-ramadan',
        name: 'Ramadan 6h/day',
        startDate: '2026-02-18',
        endDate: '2026-03-19',
        hoursPerDay: 6,
      },
    ],
    isDefault: true,
  };
  const cal7d: WorkCalendar = {
    id: 'cal-7d',
    projectId: PROJECT_ID,
    name: '7-Day Delivery & Install',
    nameAr: '7 أيام توريد وتركيب',
    workingDays: [...CALENDAR_PRESETS.CONTINUOUS_7DAY],
    hoursPerDay: 8,
    holidays: [],
    isDefault: false,
  };

  const project: Project = {
    id: PROJECT_ID,
    code: 'CRH-2026',
    name: 'Crescent Retail Hub',
    nameAr: 'مركز الهلال التجاري',
    startDate: START,
    dataDate: START,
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

  // 4-Level WBS
  const wbsNodes: WBSNode[] = [
    { id: 'w-root', projectId: PROJECT_ID, parentId: null, code: '1', name: 'Crescent Retail Hub', nameAr: 'مركز الهلال', sortOrder: 1, isCollapsed: false },
    { id: 'w-mil', projectId: PROJECT_ID, parentId: 'w-root', code: '1.1', name: 'Milestones', nameAr: 'المعالم', sortOrder: 2, isCollapsed: false },
    { id: 'w-sub', projectId: PROJECT_ID, parentId: 'w-root', code: '1.2', name: 'Enabling & Substructure', nameAr: 'التمهيد والأساسات', sortOrder: 3, isCollapsed: false },
    { id: 'w-sup', projectId: PROJECT_ID, parentId: 'w-root', code: '1.3', name: 'Superstructure', nameAr: 'الهيكل', sortOrder: 4, isCollapsed: false },
    { id: 'w-sup-z1', projectId: PROJECT_ID, parentId: 'w-sup', code: '1.3.1', name: 'Zone 1 Podium', nameAr: 'منطقة 1 بوديوم', sortOrder: 5, isCollapsed: false },
    { id: 'w-sup-z1-rc', projectId: PROJECT_ID, parentId: 'w-sup-z1', code: '1.3.1.1', name: 'RC Frame', nameAr: 'إطار خرساني', sortOrder: 6, isCollapsed: false },
    { id: 'w-mep', projectId: PROJECT_ID, parentId: 'w-root', code: '1.4', name: 'MEP & Imported Equip', nameAr: 'الكهروميكانيك والمعدات', sortOrder: 7, isCollapsed: false },
    { id: 'w-fin', projectId: PROJECT_ID, parentId: 'w-root', code: '1.5', name: 'Finishes & Handover', nameAr: 'التشطيبات والتسليم', sortOrder: 8, isCollapsed: false },
  ];

  // Activity Codes: Zone, Discipline, Responsibility
  const activityCodeTypes: ActivityCodeType[] = [
    { id: 'ct-zone', projectId: PROJECT_ID, name: 'Zone', nameAr: 'المنطقة', order: 1 },
    { id: 'ct-disc', projectId: PROJECT_ID, name: 'Discipline', nameAr: 'التخصص', order: 2 },
    { id: 'ct-resp', projectId: PROJECT_ID, name: 'Responsibility', nameAr: 'المسؤولية', order: 3 },
  ];
  const activityCodeValues: ActivityCodeValue[] = [
    { id: 'cv-z1', projectId: PROJECT_ID, codeTypeId: 'ct-zone', code: 'Z1', name: 'Zone 1', nameAr: 'منطقة 1', color: '#0ea5e9', order: 1 },
    { id: 'cv-dciv', projectId: PROJECT_ID, codeTypeId: 'ct-disc', code: 'CIV', name: 'Civil', nameAr: 'مدني', color: '#2563eb', order: 1 },
    { id: 'cv-dmep', projectId: PROJECT_ID, codeTypeId: 'ct-disc', code: 'MEP', name: 'MEP', nameAr: 'كهروميكانيك', color: '#10b981', order: 2 },
    { id: 'cv-remp', projectId: PROJECT_ID, codeTypeId: 'ct-resp', code: 'EMP', name: 'Employer', nameAr: 'المالك', color: '#ef4444', order: 1 },
    { id: 'cv-rcon', projectId: PROJECT_ID, codeTypeId: 'ct-resp', code: 'CON', name: 'Contractor', nameAr: 'المقاول', color: '#f59e0b', order: 2 },
  ];

  const resources: Resource[] = [
    { id: 'res-lab', projectId: PROJECT_ID, code: 'L-CIV', name: 'Civil Crew', nameAr: 'فريق مدني', type: 'labor', rateUnit: 'day', unitLabel: 'day', standardRate: 1200, currency: 'EGP', maxUnitsPerDay: 8 },
    { id: 'res-mep', projectId: PROJECT_ID, code: 'L-MEP', name: 'MEP Crew', nameAr: 'فريق كهروميكانيك', type: 'labor', rateUnit: 'day', unitLabel: 'day', standardRate: 1500, currency: 'EGP', maxUnitsPerDay: 8 },
    { id: 'res-eq-usd', projectId: PROJECT_ID, code: 'E-CHILL', name: 'Imported Chiller Install', nameAr: 'تركيب شيلر مستورد', type: 'equipment', rateUnit: 'unit', unitLabel: 'unit', standardRate: 400, currency: 'USD', calendarId: cal7d.id, maxUnitsPerDay: 4 },
  ];

  const activities: Activity[] = [];
  const dependencies: Dependency[] = [];
  const assignments: ResourceAssignment[] = [];
  const curves: ResourceCurveId[] = ['linear', 'bell_shaped', 'front_loaded'];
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
  const makeA = (id: string, code: string, wbsId: string, dur: number, sortOrder: number, extra: Partial<Activity> = {}): Activity => ({
    id,
    projectId: PROJECT_ID,
    wbsId,
    activityCode: code,
    name: `Crescent ${code}`,
    nameAr: `بند الهلال ${code}`,
    nodeType: dur === 0 ? 'milestone' : 'task',
    p6ActivityType: dur === 0 ? 'TT_FinMile' : 'TT_Task',
    durationType: 'DT_FixedDrtn',
    percentCompleteType: 'CP_Phys',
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

  // Start Milestone (TT_Mile)
  const startMileId = 'm-start';
  activities.push(makeA(startMileId, 'M-START', 'w-mil', 0, 1, {
    p6ActivityType: 'TT_Mile',
    milestoneType: 'start',
    codeValues: { 'ct-zone': 'cv-z1', 'ct-disc': 'cv-dciv', 'ct-resp': 'cv-remp' },
  }));

  // Critical Spine (24 activities across Sub -> Superstructure/Ramadan -> MEP -> Finishes)
  const spineIds: string[] = [];
  for (let i = 1; i <= 24; i++) {
    const id = `sp-${i}`;
    const wbs = i <= 6 ? 'w-sub' : i <= 14 ? 'w-sup-z1-rc' : i <= 19 ? 'w-mep' : 'w-fin';
    const dur = i === 3 ? 8 : i % 4 === 0 ? 7 : 6;
    const expenses =
      i === 1
        ? [{ id: 'exp-permit', name: 'Building Permit', category: 'permits' as const, budgetedCost: 25000, actualCost: 0, remainingCost: 25000 }]
        : i === 6
          ? [{ id: 'exp-test', name: 'Pile Load Testing', category: 'testing' as const, budgetedCost: 15000, actualCost: 0, remainingCost: 15000 }]
          : i === 15
            ? [{ id: 'exp-sub', name: 'Facade Subcontract Deposit', category: 'subcontract' as const, budgetedCost: 40000, actualCost: 0, remainingCost: 40000 }]
            : undefined;
    activities.push(makeA(id, `SP-${String(i).padStart(2, '0')}`, wbs, dur, 10 + i, {
      expenses,
      codeValues: {
        'ct-zone': 'cv-z1',
        'ct-disc': i <= 14 ? 'cv-dciv' : 'cv-dmep',
        'ct-resp': i === 11 ? 'cv-remp' : 'cv-rcon',
      },
    }));
    assignments.push({
      id: `asg-sp-${i}`,
      projectId: PROJECT_ID,
      activityId: id,
      resourceId: i <= 14 ? 'res-lab' : 'res-mep',
      plannedUnits: dur,
      actualUnits: 0,
      remainingUnits: dur,
      curveId: curves[i % curves.length]!,
    });
    spineIds.push(id);
  }
  link(startMileId, spineIds[0]!, 'FS', 0);
  for (let i = 0; i < spineIds.length - 1; i++) {
    link(spineIds[i]!, spineIds[i + 1]!, i === 9 ? 'SS' : 'FS', i === 9 ? 2 : 0);
  }

  // Parallel Branch 1 (18 activities) — includes TT_Rsrc driven by primaryResourceId (USD 7-day calendar!)
  const branch1: string[] = [];
  for (let i = 1; i <= 18; i++) {
    const id = `b1-${i}`;
    const isRsrc = i === 10;
    activities.push(makeA(id, `B1-${String(i).padStart(2, '0')}`, i <= 9 ? 'w-sub' : 'w-mep', 5, 40 + i, {
      p6ActivityType: isRsrc ? 'TT_Rsrc' : 'TT_Task',
      primaryResourceId: isRsrc ? 'res-eq-usd' : undefined,
      durationType: isRsrc ? 'DT_FixedQty' : 'DT_FixedDrtn',
      codeValues: { 'ct-zone': 'cv-z1', 'ct-disc': 'cv-dmep', 'ct-resp': 'cv-rcon' },
    }));
    if (isRsrc) {
      assignments.push({
        id: 'asg-b1-usd',
        projectId: PROJECT_ID,
        activityId: id,
        resourceId: 'res-eq-usd',
        plannedUnits: 5,
        actualUnits: 0,
        remainingUnits: 5,
        curveId: 'bell_shaped',
      });
    }
    branch1.push(id);
  }
  link(startMileId, branch1[0]!, 'FS', 0);
  for (let i = 0; i < branch1.length - 1; i++) {
    const t = i === 5 ? 'FF' : i === 11 ? 'SF' : 'FS';
    link(branch1[i]!, branch1[i + 1]!, t, i === 5 ? 1 : 0);
  }

  // Parallel Branch 2 (16 activities — Procurement & Fit-out)
  const branch2: string[] = [];
  for (let i = 1; i <= 16; i++) {
    const id = `b2-${i}`;
    activities.push(makeA(id, `B2-${String(i).padStart(2, '0')}`, 'w-fin', 4, 70 + i, {
      codeValues: { 'ct-zone': 'cv-z1', 'ct-disc': 'cv-dciv', 'ct-resp': 'cv-rcon' },
    }));
    branch2.push(id);
  }
  link(startMileId, branch2[0]!, 'FS', 0);
  for (let i = 0; i < branch2.length - 1; i++) {
    link(branch2[i]!, branch2[i + 1]!, 'FS', 0);
  }

  // Finish Milestone (TT_FinMile)
  const finishMileId = 'm-finish';
  activities.push(makeA(finishMileId, 'M-FINISH', 'w-mil', 0, 100, {
    p6ActivityType: 'TT_FinMile',
    milestoneType: 'finish',
  }));
  link(spineIds[spineIds.length - 1]!, finishMileId, 'FS', 0);
  link(branch1[branch1.length - 1]!, finishMileId, 'FS', 0);
  link(branch2[branch2.length - 1]!, finishMileId, 'FS', 0);

  // TT_LOE (Site Supervision) + TT_WBS (Superstructure Summary)
  const loeId = 'act-loe';
  activities.push(makeA(loeId, 'LOE-SUP', 'w-root', 10, 101, {
    nodeType: 'loe',
    p6ActivityType: 'TT_LOE',
  }));
  link(startMileId, loeId, 'SS', 0);
  link(loeId, finishMileId, 'FF', 0);

  const wbsSummaryId = 'act-wbs-sum';
  activities.push(makeA(wbsSummaryId, 'WBS-SUP', 'w-sup-z1-rc', 1, 102, {
    nodeType: 'loe',
    p6ActivityType: 'TT_WBS',
  }));

  // Weighted Activity Steps on spineIds[4]
  const stepsActId = spineIds[4]!;
  const activitySteps: ActivityStep[] = [
    { id: 'st-1', activityId: stepsActId, order: 1, name: 'Rebar', weight: 40, percentComplete: 0, completed: false },
    { id: 'st-2', activityId: stepsActId, order: 2, name: 'Formwork', weight: 30, percentComplete: 0, completed: false },
    { id: 'st-3', activityId: stepsActId, order: 3, name: 'Pour', weight: 30, percentComplete: 0, completed: false },
  ];

  // Ensure 60+ activities total
  expect(activities.length).toBeGreaterThanOrEqual(60);

  const bundle: ProjectBundle = {
    project,
    calendars: [cal6d, cal7d],
    wbsNodes,
    activities,
    dependencies,
    resources,
    assignments,
    exchangeRates,
    baselines: [],
    baselineActivities: [],
    baselineAssignments: [],
    activityCodeTypes,
    activityCodeValues,
    activitySteps,
  };

  return {
    bundle,
    spineIds,
    excavationId: spineIds[2]!,       // SP-03 (8d)
    permitSuspendId: spineIds[5]!,    // SP-06
    rsrcInstallId: branch1[9]!,       // B1-10 (TT_Rsrc on 7d USD resource)
    oos1PredId: branch1[1]!,          // B1-02 (in_progress)
    oos1SuccId: branch1[2]!,          // B1-03 (started later while B1-02 in_progress)
    oos2PredId: branch2[3]!,          // B2-04 (not_started)
    oos2SuccId: branch2[4]!,          // B2-05 (started BEFORE B2-04!)
    voAnchorPredId: spineIds[10]!,    // SP-11
    voAnchorSuccId: spineIds[11]!,    // SP-12
    startMileId,
    finishMileId,
    loeId,
    wbsSummaryId,
    stepsActId,
  };
}

describe('Forensic Delay Analysis & Claims E2E — Crescent Retail Hub (v4.3)', () => {
  it('executes full BL-00 -> U1 -> U2 (Ramadan + TIA + OOS) -> U3 (CS_MF + Mitigation + Round-Trip) lifecycle', () => {
    const setup = buildCrescentRetailHub();
    const { bundle: bl00, spineIds, excavationId, permitSuspendId, oos1PredId, oos1SuccId, oos2PredId, oos2SuccId, voAnchorPredId, voAnchorSuccId, finishMileId, stepsActId } = setup;

    // ── STAGE 0: BASELINE (BL-00) ─────────────────────────────────────────
    const blSched = computeSchedule(bl00);
    expect(blSched.ok).toBe(true);
    if (!blSched.ok) return;

    const blFinish = blSched.activities[finishMileId]!.earlyFinish;
    expect(blSched.activities[finishMileId]!.totalFloat).toBeGreaterThanOrEqual(0);
    const blDcma = runDcmaAudit({ bundle: bl00, schedule: blSched, thresholds: DEFAULT_DCMA_THRESHOLDS });
    expect(blDcma.checks.find((c) => c.index === 1)?.numerator).toBe(0); // zero open ends

    const cal6d = bl00.calendars[0]!;
    const cal6dEng = new CalendarEngine(cal6d);
    expect(detectOutOfSequence(bl00.activities, bl00.dependencies, cal6dEng, bl00.project.dataDate)).toHaveLength(0);

    // Expenses MUST be included in CPM plannedCostBase & EVM BAC!
    const sp1 = bl00.activities.find((a) => a.id === spineIds[0]!)!;
    const sp1ExpBudget = sp1.expenses!.reduce((s, e) => s + e.budgetedCost, 0);
    expect(blSched.activities[sp1.id]!.plannedCostBase).toBeGreaterThanOrEqual(sp1ExpBudget);

    // Save BL-00 snapshot
    const baseline: Baseline = {
      id: 'bl-00',
      projectId: PROJECT_ID,
      name: 'Contract Baseline BL-00',
      nameAr: 'خط الأساس التعاقدي BL-00',
      dataDate: START,
      createdAt: '2026-01-03T00:00:00.000Z',
      isActive: true,
    };
    const blSnaps: BaselineActivitySnapshot[] = bl00.activities.map((a) => {
      const s = blSched.activities[a.id]!;
      return {
        id: `bls-${a.id}`,
        baselineId: baseline.id,
        activityId: a.id,
        startDate: s.earlyStart,
        finishDate: s.earlyFinish,
        startEpochDay: s.esEpoch,
        endEpochDay: s.efEpoch,
        durationDays: a.durationDays,
        plannedCostBase: s.plannedCostBase,
      };
    });
    bl00.project.activeBaselineId = baseline.id;
    bl00.baselines = [baseline];
    bl00.baselineActivities = blSnaps;

    // ── STAGE 1: UPDATE 1 (U1 — Contractor Slip, Suspend/Resume, 2 OOS) ───
    const u1 = cloneBundle(bl00);
    u1.project.dataDate = '2026-02-01'; // ~25 working days later
    const findU1 = (id: string) => u1.activities.find((a) => a.id === id)!;

    // Complete SP-01 and SP-02
    const u1sp1 = findU1(spineIds[0]!);
    u1sp1.actualStart = '2026-01-03';
    u1sp1.actualFinish = '2026-01-10';
    u1sp1.physicalPercentComplete = 100;
    u1sp1.durationPercentComplete = 100;
    u1sp1.remainingDurationDays = 0;
    u1sp1.expenses![0]!.actualCost = 25000;
    u1sp1.expenses![0]!.remainingCost = 0;

    const u1sp2 = findU1(spineIds[1]!);
    u1sp2.actualStart = '2026-01-11';
    u1sp2.actualFinish = '2026-01-18';
    u1sp2.physicalPercentComplete = 100;
    u1sp2.durationPercentComplete = 100;
    u1sp2.remainingDurationDays = 0;

    // Delay excavation (SP-03) remainingDuration +8d
    const u1exc = findU1(excavationId);
    u1exc.actualStart = '2026-01-19';
    u1exc.physicalPercentComplete = 25;
    u1exc.durationPercentComplete = 25;
    u1exc.remainingDurationDays = u1exc.durationDays + 8;

    // Record 10-day permit stop-work suspend/resume on SP-06
    const u1sus = findU1(permitSuspendId);
    u1sus.suspendDate = '2026-02-10';
    u1sus.resumeDate = '2026-02-20';

    // Weighted steps update on SP-05
    u1.activitySteps = u1.activitySteps!.map((s) =>
      s.id === 'st-1' ? { ...s, completed: true, percentComplete: 100 } : s,
    );
    findU1(stepsActId).physicalPercentComplete = computePhysicalPercentFromSteps(
      u1.activitySteps.filter((s) => s.activityId === stepsActId),
    );

    // Inject OOS #1: FS where B1-02 is in_progress & B1-03 started later
    findU1(oos1PredId).actualStart = '2026-01-10';
    findU1(oos1PredId).physicalPercentComplete = 40;
    findU1(oos1PredId).remainingDurationDays = 3;
    findU1(oos1SuccId).actualStart = '2026-01-14';
    findU1(oos1SuccId).physicalPercentComplete = 20;
    findU1(oos1SuccId).remainingDurationDays = 4;

    // Inject OOS #2: FS where B2-05 started BEFORE B2-04 (not_started)
    findU1(oos2SuccId).actualStart = '2026-01-20';
    findU1(oos2SuccId).physicalPercentComplete = 30;
    findU1(oos2SuccId).remainingDurationDays = 3;

    const u1Retained = computeSchedule({ ...u1, mode: 'retained_logic' });
    const u1Override = computeSchedule({ ...u1, mode: 'progress_override' });
    expect(u1Retained.ok && u1Override.ok).toBe(true);
    if (!u1Retained.ok || !u1Override.ok) return;

    const u1Finish = u1Retained.activities[finishMileId]!.earlyFinish;
    expect(u1Finish > blFinish).toBe(true);

    const oosU1 = detectOutOfSequence(u1.activities, u1.dependencies, cal6dEng, u1.project.dataDate);
    expect(oosU1.length).toBeGreaterThanOrEqual(2);
    expect(oosU1.some((o) => o.predecessorId === oos1PredId && o.successorId === oos1SuccId)).toBe(true);
    expect(oosU1.some((o) => o.predecessorId === oos2PredId && o.successorId === oos2SuccId)).toBe(true);

    // Financial Period 1 (IPC-01) — lock!
    const fpGen = generateFinancialPeriods({
      projectId: PROJECT_ID,
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      cadence: 'calendar_monthly',
    });
    expect(fpGen.ok).toBe(true);
    if (!fpGen.ok) return;
    const [fp1, fp2] = fpGen.periods;
    const u1Evm = computeEvm({
      project: u1.project,
      calendars: u1.calendars,
      activities: u1.activities,
      schedule: u1Retained,
      baselineActivities: u1.baselineActivities,
      resources: u1.resources,
      assignments: u1.assignments,
      exchangeRates: u1.exchangeRates,
      dataDate: u1.project.dataDate,
    });
    const store1 = storePeriodPerformance({
      period: fp1!,
      bundle: u1,
      evmReport: u1Evm,
      existingPeriods: fpGen.periods,
      existingSnapshots: [],
      notes: 'IPC-01 Monthly Valuation',
    });
    expect(store1.ok).toBe(true);
    if (!store1.ok) return;
    const lockedFp1 = store1.updatedPeriod;
    const snap1: PeriodPerformanceSnapshot = store1.snapshot;

    const cmp1 = compareSchedules(bl00, u1, { baselineSchedule: blSched, updateSchedule: u1Retained });
    expect(cmp1.summary.projectFinishSlipDays).toBeGreaterThan(0);

    // ── STAGE 2: UPDATE 2 (U2 — Ramadan, Employer TIA, OOS Resolution) ────
    const u2 = cloneBundle(u1);
    u2.project.dataDate = '2026-02-25'; // Inside Ramadan 6h/day seasonal window!
    expect(cal6dEng.getHoursForISODate(u2.project.dataDate)).toBe(6);

    const u2Before = computeSchedule(u2);
    expect(u2Before.ok).toBe(true);
    if (!u2Before.ok) return;

    // Employer 12-day Variation Order via TIA
    const voEvent: DelayEvent = {
      id: 'ev-vo-12d',
      projectId: PROJECT_ID,
      title: 'Employer Redesign of Podium Slab',
      titleAr: 'تعديل تصميم سقف البوديوم من المالك',
      category: 'excusable_compensable',
      startDate: '2026-03-01',
      durationDays: 12,
      calendarId: null,
      status: 'active',
      links: [
        { id: 'tl-1', direction: 'predecessor', activityId: voAnchorPredId, type: 'FS', lagDays: 0 },
        { id: 'tl-2', direction: 'successor', activityId: voAnchorSuccId, type: 'FS', lagDays: 0 },
      ],
      createdAt: '2026-02-25T00:00:00.000Z',
    };
    const tia = runTimeImpactAnalysis(u2, [voEvent]);
    expect(tia.ok).toBe(true);
    if (!tia.ok) return;
    expect(tia.netEotWorkingDays).toBeGreaterThan(0);
    expect(tia.afterFinish >= tia.beforeFinish).toBe(true);

    // Resolve ALL OOS links safely (Lag >= 0, cycle-free)
    const oosPlans = buildOOSResolutionPlans(oosU1, u2.activities, u2.dependencies, u2.calendars, {
      defaultCalendarId: cal6d.id,
    });
    const oosSels = oosPlans.map((p) => ({
      dependencyId: p.item.dependencyId,
      option: p.options.find((o) => o.id === p.recommendedOptionId)!,
    }));
    const oosApplied = applyOOSResolutions(u2.activities, u2.dependencies, oosSels);
    expect(detectCycle(u2.activities, oosApplied.updatedDependencies)).toBeNull();
    u2.dependencies = oosApplied.updatedDependencies;
    for (const d of u2.dependencies) {
      expect(d.lagDays).toBeGreaterThanOrEqual(0);
    }
    expect(oosApplied.logEntries.length).toBe(oosSels.length);
    const oosAfterU2 = detectOutOfSequence(u2.activities, u2.dependencies, cal6dEng, u2.project.dataDate);
    expect(oosAfterU2.length).toBe(0);

    // EVM mathematical identities (tolerance < 0.01) including Expenses!
    const u2Sched = computeSchedule(u2);
    expect(u2Sched.ok).toBe(true);
    if (!u2Sched.ok) return;
    const u2Evm = computeEvm({
      project: u2.project,
      calendars: u2.calendars,
      activities: u2.activities,
      schedule: u2Sched,
      baselineActivities: u2.baselineActivities,
      resources: u2.resources,
      assignments: u2.assignments,
      exchangeRates: u2.exchangeRates,
      dataDate: u2.project.dataDate,
    });
    const k = u2Evm.kpis;
    expect(Math.abs(k.sv - (k.ev - k.pv))).toBeLessThan(0.01);
    expect(Math.abs(k.cv - (k.ev - k.ac))).toBeLessThan(0.01);
    if (k.spi !== null) expect(Math.abs(k.spi - k.ev / k.pv)).toBeLessThan(0.01);
    if (k.cpi !== null) expect(Math.abs(k.cpi - k.ev / k.ac)).toBeLessThan(0.01);
    if (k.eac !== null && k.vac !== null) expect(Math.abs(k.vac - (k.bac - k.eac))).toBeLessThan(0.01);
    expect(k.bac).toBeGreaterThan(80000); // includes permits + testing + subcontract expenses!

    // Lock Financial Period 2 (IPC-02) & confirm Period 1 remains untouched
    const periodsList = [lockedFp1, fp2!];
    const store2 = storePeriodPerformance({
      period: fp2!,
      bundle: u2,
      evmReport: u2Evm,
      existingPeriods: periodsList,
      existingSnapshots: [snap1],
      notes: 'IPC-02 Ramadan Period',
    });
    expect(store2.ok).toBe(true);
    if (!store2.ok) return;
    expect(lockedFp1.status).toBe('closed');
    expect(snap1.periodId).toBe(fp1!.id);

    // ── STAGE 3: UPDATE 3 (U3 — CS_MF Deadline, Mitigation, Notebook, Round-Trip) ─
    const u3 = cloneBundle(u2);
    u3.project.dataDate = '2026-03-10';
    const u3FinMile = u3.activities.find((a) => a.id === finishMileId)!;
    u3FinMile.constraintType = 'CS_MF';
    u3FinMile.constraintDate = blFinish; // Contractual deadline!
    u3FinMile.expectedFinish = u2Sched.activities[finishMileId]!.earlyFinish;
    u3FinMile.notebookEntries = [
      {
        id: 'nb-claim-1',
        topic: 'delay_claim',
        content: 'Employer VO-01 caused critical path impact during Ramadan 6h window.',
        updatedAt: '2026-03-10T08:00:00.000Z',
      },
    ];

    const u3BeforeMit = computeSchedule(u3);
    expect(u3BeforeMit.ok).toBe(true);
    if (!u3BeforeMit.ok) return;

    // Negative Total Float must appear on driving tasks AND root WBS Summary rolls up min negative TF!
    expect(u3BeforeMit.wbsRollups['w-root']!.totalFloat).toBeLessThan(0);

    // Mitigation: crash remaining durations on remaining critical spine tasks
    for (let i = 14; i <= 21; i++) {
      const a = u3.activities.find((x) => x.id === spineIds[i]!)!;
      a.durationDays = 3;
      a.remainingDurationDays = 3;
    }
    const u3AfterMit = computeSchedule(u3);
    expect(u3AfterMit.ok).toBe(true);
    if (!u3AfterMit.ok) return;
    expect(u3AfterMit.wbsRollups['w-root']!.totalFloat).toBeGreaterThan(
      u3BeforeMit.wbsRollups['w-root']!.totalFloat,
    );

    // DCMA 14-Point Audit — #6 Hard Constraints flags CS_MF!
    const u3Dcma = runDcmaAudit({ bundle: u3, schedule: u3AfterMit, thresholds: DEFAULT_DCMA_THRESHOLDS });
    const hardCheck = u3Dcma.checks.find((c) => c.id === 'hard_constraints');
    expect(hardCheck?.numerator).toBeGreaterThanOrEqual(1);

    // .xer Round-Trip preserving all v3.7–v4.0 fields
    const xer = exportXer(u3, u3AfterMit);
    const parsedXer = parseXer(xer);
    const finXer = parsedXer.bundle.activities.find((a) => a.activityCode === 'M-FINISH')!;
    expect(getActivityP6Type(finXer)).toBe('TT_FinMile');
    expect(finXer.constraintType).toBe('CS_MF');
    expect(finXer.constraintDate).toBe(blFinish);
    expect(finXer.expectedFinish).toBe(u3FinMile.expectedFinish);
    const susXer = parsedXer.bundle.activities.find((a) => a.activityCode === 'SP-06')!;
    expect(susXer.suspendDate).toBe('2026-02-10');
    expect(susXer.resumeDate).toBe('2026-02-20');
    const rsrcXer = parsedXer.bundle.activities.find((a) => a.activityCode === 'B1-10')!;
    expect(getActivityP6Type(rsrcXer)).toBe('TT_Rsrc');
    expect(getActivityDurationType(rsrcXer)).toBe('DT_FixedQty');

    // JSON Backup Round-Trip preserving expenses, notebookEntries, baselines, financialPeriods, unitsOfMeasure
    u3.financialPeriods = [lockedFp1, store2.updatedPeriod];
    u3.periodSnapshots = [snap1, store2.snapshot];
    const json = serializeJsonBackup([u3], [], [], getDefaultUnitsOfMeasure());
    const validatedJson = parseAndValidateJsonBackup(json);
    expect(validatedJson.ok).toBe(true);
    if (!validatedJson.ok) return;
    expect(validatedJson.envelope.unitsOfMeasure?.length).toBeGreaterThan(5);
    expect(validatedJson.envelope.projects[0]!.baselines).toHaveLength(1);
    expect(validatedJson.envelope.projects[0]!.financialPeriods).toHaveLength(2);
    const jFin = validatedJson.envelope.projects[0]!.activities.find((a) => a.activityCode === 'M-FINISH')!;
    expect(jFin.notebookEntries?.[0]?.topic).toBe('delay_claim');
    const jSp1 = validatedJson.envelope.projects[0]!.activities.find((a) => a.activityCode === 'SP-01')!;
    expect(jSp1.expenses?.[0]?.budgetedCost).toBe(25000);

    // Multi-page PDF Claim Export geometry (EN & AR with full names & customTitle override)
    const pdfCols: WbsColumnState[] = WBS_COLUMN_DEFS.slice(0, 12).map((d, i) => ({
      id: d.id,
      visible: true,
      width: d.defaultWidth,
      override: i === 0 ? { customTitle: 'Claim ID' } : undefined,
    }));
    for (const locale of ['en', 'ar'] as const) {
      const layout = computeGanttPdfLayout({
        preset: createDefaultPrintPreset(locale),
        visibleColumns: pdfCols,
        locale,
        rowCount: u3.activities.length + u3.wbsNodes.length,
        rangeStartEpoch: u3AfterMit.projectStartEpoch,
        rangeEndEpoch: u3AfterMit.projectFinishEpoch,
        codeTypes: u3.activityCodeTypes,
      });
      expect(layout.totalPages).toBeGreaterThanOrEqual(1);
      expect(layout.columns[0]!.label).toBe('Claim ID');
    }

    console.log(
      JSON.stringify({
        blFinish,
        u1Finish,
        u1VarWorkingDays: cmp1.summary.projectFinishSlipDays,
        u1OosCount: oosU1.length,
        u2Finish: u2Sched.activities[finishMileId]!.earlyFinish,
        u2OosAfterResolve: oosAfterU2.length,
        tiaNetEotWorkingDays: tia.netEotWorkingDays,
        u2Spi: k.spi ? Number(k.spi.toFixed(3)) : null,
        u2Cpi: k.cpi ? Number(k.cpi.toFixed(3)) : null,
        u2Bac: Math.round(k.bac),
        u3MinTfBeforeMit: u3BeforeMit.wbsRollups['w-root']!.totalFloat,
        u3MinTfAfterMit: u3AfterMit.wbsRollups['w-root']!.totalFloat,
        u3DcmaScore: u3Dcma.overallScore,
        u3HardConstraintsFlagged: hardCheck?.numerator ?? 0,
      }),
    );
  });
});
