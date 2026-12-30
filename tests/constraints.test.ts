import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import { computeSchedule } from '@/engine/cpm';
import { DEFAULT_DCMA_THRESHOLDS, runDcmaAudit } from '@/engine/dcmaAudit';
import { exportXer, parseXer } from '@/engine/xerParser';
import {
  P6_CONSTRAINT_OPTIONS,
  constraintRequiresDate,
  isHardConstraint,
  isMandatoryConstraint,
  mspXmlConstraintToP6,
  normalizeConstraintType,
  parseConstraintTypeStrict,
  validateConstraintPair,
} from '@/utils/constraints';
import type { Activity, Dependency, ExchangeRate, Project, WBSNode, WorkCalendar } from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

const MENA_CAL: WorkCalendar = {
  id: 'cal-mena',
  projectId: 'p1',
  name: 'MENA Sun-Thu',
  nameAr: 'الأحد-الخميس',
  workingDays: [...CALENDAR_PRESETS.MENA_5DAY],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};

const FX: ExchangeRate[] = [
  { id: 'fx-usd', projectId: 'p1', currencyCode: 'USD', rateToBase: 1, updatedAt: '' },
];

const WBS: WBSNode[] = [
  { id: 'w1', projectId: 'p1', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false },
];

const PROJECT: Project = {
  id: 'p1',
  code: 'CSTR-V33',
  name: 'Constraint Fidelity Test',
  nameAr: 'اختبار قيود P6',
  startDate: '2026-01-04', // Sunday
  dataDate: '2026-01-04',
  defaultCalendarId: 'cal-mena',
  baseCurrency: 'USD',
  activeBaselineId: null,
  eacFormula: 'cpi',
  evBasis: 'physical',
  lagCalendarMode: 'predecessor',
  scheduleLogicMode: 'retained_logic',
  createdAt: '',
  updatedAt: '',
};

function makeAct(id: string, dur: number, extra: Partial<Activity> = {}): Activity {
  return {
    id,
    projectId: 'p1',
    wbsId: 'w1',
    activityCode: id.toUpperCase(),
    name: id,
    nameAr: id,
    nodeType: dur === 0 ? 'milestone' : 'task',
    milestoneType: dur === 0 ? 'finish' : undefined,
    durationDays: dur,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'USD',
    actualFixedCost: 0,
    constraintType: 'NONE',
    sortOrder: 1,
    ...extra,
  };
}

function makeBundle(activities: Activity[], dependencies: Dependency[] = []): ProjectBundle {
  return {
    project: PROJECT,
    calendars: [MENA_CAL],
    wbsNodes: WBS,
    activities,
    dependencies,
    resources: [],
    assignments: [],
    exchangeRates: FX,
    baselines: [],
    baselineActivities: [],
    baselineAssignments: [],
  };
}

function run(activities: Activity[], dependencies: Dependency[] = []) {
  const res = computeSchedule(makeBundle(activities, dependencies));
  if (!res.ok) throw new Error(res.error.message);
  return res;
}

describe('Primavera P6 Constraints Model & Migration (v3.3)', () => {
  it('defines all 9 standard P6 constraints + NONE and migrates legacy codes safely', () => {
    expect(P6_CONSTRAINT_OPTIONS.length).toBe(10);
    expect(normalizeConstraintType('ASAP')).toBe('NONE');
    expect(normalizeConstraintType('SNET')).toBe('CS_MSOA');
    expect(normalizeConstraintType('FNLT')).toBe('CS_MEOB');
    expect(normalizeConstraintType('MSO')).toBe('CS_MSO');
    expect(normalizeConstraintType('MFO')).toBe('CS_MEO');
    expect(normalizeConstraintType('CS_MANDSTART')).toBe('CS_MS');
    expect(normalizeConstraintType('CS_MANDFIN')).toBe('CS_MF');
    expect(normalizeConstraintType('CS_MSOB')).toBe('CS_MSOB');
    expect(normalizeConstraintType('CS_MEOA')).toBe('CS_MEOA');
    expect(normalizeConstraintType('CS_ALAP')).toBe('CS_ALAP');
    expect(parseConstraintTypeStrict('BOGUS')).toBeNull();

    expect(constraintRequiresDate('NONE')).toBe(false);
    expect(constraintRequiresDate('CS_ALAP')).toBe(false);
    expect(constraintRequiresDate('CS_MSOA')).toBe(true);
    expect(isHardConstraint('CS_MSO')).toBe(true);
    expect(isHardConstraint('CS_MEO')).toBe(true);
    expect(isHardConstraint('CS_MS')).toBe(true);
    expect(isHardConstraint('CS_MF')).toBe(true);
    expect(isHardConstraint('CS_MSOA')).toBe(false);
    expect(isMandatoryConstraint('CS_MS')).toBe(true);
    expect(isMandatoryConstraint('CS_MF')).toBe(true);
    expect(isMandatoryConstraint('CS_MSO')).toBe(false);

    expect(mspXmlConstraintToP6(0)).toBe('NONE');
    expect(mspXmlConstraintToP6(1)).toBe('CS_ALAP');
    expect(mspXmlConstraintToP6(2)).toBe('CS_MSO');
    expect(mspXmlConstraintToP6(3)).toBe('CS_MEO');
    expect(mspXmlConstraintToP6(4)).toBe('CS_MSOA');
    expect(mspXmlConstraintToP6(5)).toBe('CS_MSOB');
    expect(mspXmlConstraintToP6(6)).toBe('CS_MEOA');
    expect(mspXmlConstraintToP6(7)).toBe('CS_MEOB');

    expect(validateConstraintPair('CS_MSOA', 'CS_MEOB').ok).toBe(true);
    expect(validateConstraintPair('CS_MSOA', 'CS_MSOA').ok).toBe(false);
    expect(validateConstraintPair('CS_MSO', 'CS_ALAP').ok).toBe(false);
  });
});

describe('Primavera P6 CPM Constraint Logic — All 9 Types (v3.3)', () => {
  it('applies CS_MSOA, CS_MEOA, CS_MSOB, CS_MEOB, CS_MSO, CS_MEO correctly', () => {
    // Base single 5d task starting Sun Jan 4 -> finishes Thu Jan 8
    const msoa = run([makeAct('a', 5, { constraintType: 'CS_MSOA', constraintDate: '2026-01-11' })]);
    expect(msoa.activities['a']?.earlyStart).toBe('2026-01-11');
    expect(msoa.activities['a']?.earlyFinish).toBe('2026-01-15');

    // Finish On or After: 5d must finish >= Thu Jan 15 -> ES shifts to Sun Jan 11
    const meoa = run([makeAct('a', 5, { constraintType: 'CS_MEOA', constraintDate: '2026-01-15' })]);
    expect(meoa.activities['a']?.earlyStart).toBe('2026-01-11');
    expect(meoa.activities['a']?.earlyFinish).toBe('2026-01-15');

    // Start On or Before: A(5d) -> B(5d) where B has SNLT 2026-01-07 (2 working days before Sun Jan 11)
    const msob = run(
      [
        makeAct('a', 5, { sortOrder: 1 }),
        makeAct('b', 5, { sortOrder: 2, constraintType: 'CS_MSOB', constraintDate: '2026-01-07' }),
      ],
      [{ id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 }],
    );
    expect(msob.activities['b']?.earlyStart).toBe('2026-01-11'); // not pulled earlier in forward pass!
    expect(msob.activities['b']?.lateStart).toBe('2026-01-07');
    expect(msob.activities['b']?.totalFloat).toBe(-2);
    expect(msob.activities['a']?.totalFloat).toBe(-2);

    // Finish On or Before: B(5d) finishes Jan 15, FNLT Jan 12 => -3 working days
    const meob = run([
      makeAct('a', 5, { sortOrder: 1 }),
      makeAct('b', 5, { sortOrder: 2, constraintType: 'CS_MEOB', constraintDate: '2026-01-12' }),
    ], [{ id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 }]);
    expect(meob.activities['b']?.totalFloat).toBe(-3);

    // Start On (CS_MSO) pins start forward and backward
    const mso = run([makeAct('a', 5, { constraintType: 'CS_MSO', constraintDate: '2026-01-11' })]);
    expect(mso.activities['a']?.earlyStart).toBe('2026-01-11');
    expect(mso.activities['a']?.lateStart).toBe('2026-01-11');
    expect(mso.activities['a']?.totalFloat).toBe(0);

    // Finish On (CS_MEO) pins finish forward and backward
    const meo = run([makeAct('a', 5, { constraintType: 'CS_MEO', constraintDate: '2026-01-15' })]);
    expect(meo.activities['a']?.earlyFinish).toBe('2026-01-15');
    expect(meo.activities['a']?.lateFinish).toBe('2026-01-15');
    expect(meo.activities['a']?.totalFloat).toBe(0);
  });

  it('enforces Mandatory Start (CS_MS) and Mandatory Finish (CS_MF) overriding predecessor logic', () => {
    // A(10d: Jan 4..Jan 15) -> B(4d) with Mandatory Start = Jan 06 (earlier than A's finish!)
    const msRes = run(
      [
        makeAct('a', 10, { sortOrder: 1 }),
        makeAct('b', 4, { sortOrder: 2, constraintType: 'CS_MS', constraintDate: '2026-01-06' }),
      ],
      [{ id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 }],
    );
    // B ignores A and hard-starts on Jan 06 (4d: Tue 6, Wed 7, Thu 8, Sun 11)
    expect(msRes.activities['b']?.earlyStart).toBe('2026-01-06');
    expect(msRes.activities['b']?.earlyFinish).toBe('2026-01-11');
    expect(msRes.activities['b']?.lateStart).toBe('2026-01-06');
    expect(msRes.activities['b']?.totalFloat).toBe(0);
    // Upstream driving predecessor A gets negative float! (A finishes Jan 15, must finish before Jan 06 => -8 working days)
    expect(msRes.activities['a']?.totalFloat).toBeLessThan(0);
    expect(msRes.wbsRollups['w1']?.totalFloat).toBe(msRes.activities['a']?.totalFloat);

    // A(10d: Jan 4..Jan 15) -> B(3d) with Mandatory Finish = Jan 12
    const mfRes = run(
      [
        makeAct('a', 10, { sortOrder: 1 }),
        makeAct('b', 3, { sortOrder: 2, constraintType: 'CS_MF', constraintDate: '2026-01-12' }),
      ],
      [{ id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 }],
    );
    // B ignores A and hard-finishes on Mon Jan 12 (3d: Thu 8, Sun 11, Mon 12)
    expect(mfRes.activities['b']?.earlyFinish).toBe('2026-01-12');
    expect(mfRes.activities['b']?.earlyStart).toBe('2026-01-08');
    expect(mfRes.activities['b']?.lateFinish).toBe('2026-01-12');
    expect(mfRes.activities['a']?.totalFloat).toBeLessThan(0);
  });

  it('applies combined Primary + Secondary constraints (e.g. CS_MSOA + CS_MEOB)', () => {
    const res = run([
      makeAct('a', 5, {
        constraintType: 'CS_MSOA',
        constraintDate: '2026-01-11',
        secondaryConstraintType: 'CS_MEOB',
        secondaryConstraintDate: '2026-01-13',
      }),
    ]);
    // Must start >= Jan 11 (5d => finishes Jan 15), secondary FNLT Jan 13 => TF = -2!
    expect(res.activities['a']?.earlyStart).toBe('2026-01-11');
    expect(res.activities['a']?.earlyFinish).toBe('2026-01-15');
    expect(res.activities['a']?.lateFinish).toBe('2026-01-13');
    expect(res.activities['a']?.totalFloat).toBe(-2);
    expect(res.wbsRollups['w1']?.totalFloat).toBe(-2);
  });

  it('pushes CS_ALAP task to its late window without delaying project finish', () => {
    // Critical chain: long (10d: Jan 4..Jan 15)
    // Parallel ALAP task: alap (3d) -> normally Jan 4..6, pushed to Jan 13..15 (TF=0, FF=0)
    const res = run([
      makeAct('long', 10, { sortOrder: 1 }),
      makeAct('alap', 3, { sortOrder: 2, constraintType: 'CS_ALAP' }),
    ]);
    expect(res.projectFinish).toBe('2026-01-15');
    expect(res.activities['alap']?.earlyStart).toBe('2026-01-13');
    expect(res.activities['alap']?.earlyFinish).toBe('2026-01-15');
    expect(res.activities['alap']?.totalFloat).toBe(0);
    expect(res.activities['alap']?.freeFloat).toBe(0);
  });
});

describe('XER Round-Trip & DCMA #6 Integration (v3.3)', () => {
  it('round-trips Primary & Secondary constraints (cstr_type, cstr_date, cstr_type2, cstr_date2) in .xer', () => {
    const acts = [
      makeAct('a1', 5, {
        constraintType: 'CS_MSOA',
        constraintDate: '2026-01-11',
        secondaryConstraintType: 'CS_MEOB',
        secondaryConstraintDate: '2026-01-18',
      }),
      makeAct('a2', 4, {
        constraintType: 'CS_MF',
        constraintDate: '2026-01-20',
      }),
    ];
    const bundle = makeBundle(acts, []);
    const sched = run(acts, []);
    const xerText = exportXer(bundle, sched);
    expect(xerText).toContain('cstr_type2');
    expect(xerText).toContain('cstr_date2');
    expect(xerText).toContain('CS_MSOA');
    expect(xerText).toContain('CS_MEOB');
    expect(xerText).toContain('CS_MF');

    const reimported = parseXer(xerText);
    const r1 = reimported.bundle.activities.find((a) => a.activityCode === 'A1')!;
    const r2 = reimported.bundle.activities.find((a) => a.activityCode === 'A2')!;
    expect(r1.constraintType).toBe('CS_MSOA');
    expect(r1.constraintDate).toBe('2026-01-11');
    expect(r1.secondaryConstraintType).toBe('CS_MEOB');
    expect(r1.secondaryConstraintDate).toBe('2026-01-18');
    expect(r2.constraintType).toBe('CS_MF');
    expect(r2.constraintDate).toBe('2026-01-20');
    expect(r2.secondaryConstraintType).toBeUndefined();
  });

  it('flags BOTH Primary and Secondary hard/mandatory constraints in DCMA #6', () => {
    const acts = [
      makeAct('a1', 5, { constraintType: 'CS_MSOA', constraintDate: '2026-01-04' }), // soft only
      makeAct('a2', 5, { constraintType: 'CS_MSOA', constraintDate: '2026-01-04', secondaryConstraintType: 'CS_MF', secondaryConstraintDate: '2026-01-15' }), // secondary mandatory!
      makeAct('a3', 5, { constraintType: 'CS_MSO', constraintDate: '2026-01-04' }), // primary hard!
      makeAct('a4', 5, { constraintType: 'NONE' }),
    ];
    const bundle = makeBundle(acts, []);
    const sched = run(acts, []);
    const report = runDcmaAudit({ bundle, schedule: sched, thresholds: DEFAULT_DCMA_THRESHOLDS });
    const hc = report.checks.find((c) => c.id === 'hard_constraints')!;
    expect(hc.numerator).toBe(2);
    expect(hc.offendingItems.map((i) => i.code).sort()).toEqual(['A2', 'A3']);
    expect(hc.status).toBe('fail');
  });
});
