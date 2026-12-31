import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import type { Activity, Dependency, ExchangeRate, Project, WBSNode, WorkCalendar } from '@/types/domain';

vi.mock('@/db/repository', () => ({
  APP_SETTING_KEYS: {
    locale: 'locale',
    theme: 'theme',
    activeProjectId: 'activeProjectId',
  },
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

vi.mock('@/db/schema', () => ({
  db: {},
}));

import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

const CAL: WorkCalendar = {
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
  {
    id: 'wbs-1',
    projectId: 'p1',
    parentId: null,
    code: '1',
    name: 'Root',
    nameAr: 'جذر',
    sortOrder: 1,
    isCollapsed: false,
  },
];

const PROJECT: Project = {
  id: 'p1',
  code: 'STORE-TEST',
  name: 'Store CPM Test',
  nameAr: 'اختبار CPM',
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

function seedStore(activities: Activity[], dependencies: Dependency[]) {
  useUIStore.setState({ autoSchedule: true, scheduleDirty: false });
  useProjectStore.setState({
    loading: false,
    error: null,
    projectsList: [PROJECT],
    project: PROJECT,
    calendars: [CAL],
    wbsNodes: WBS,
    activities,
    dependencies,
    resources: [],
    assignments: [],
    exchangeRates: FX,
    baselines: [],
    baselineActivities: [],
    baselineAssignments: [],
    delayEvents: [],
    activityCodeTypes: [],
    activityCodeValues: [],
    financialPeriods: [],
    periodSnapshots: [],
    activitySteps: [],
    schedule: null,
  });
  useProjectStore.getState().recalculateSchedule();
}

describe('useProjectStore CPM Edit → Schedule (F9) pipeline (v3.2.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps scheduleDirty=true and dates frozen when Auto-Schedule is OFF, then cascades on Schedule (F9)', async () => {
    const acts: Activity[] = [
      {
        id: 'a',
        projectId: 'p1',
        wbsId: 'wbs-1',
        activityCode: 'A10',
        name: 'Task A',
        nameAr: 'نشاط أ',
        nodeType: 'task',
        durationDays: 5,
        remainingDurationDays: 5, // XER-style pre-populated RD
        calendarId: null,
        durationPercentComplete: 0,
        physicalPercentComplete: 0,
        fixedCost: 0,
        fixedCostCurrency: 'USD',
        actualFixedCost: 0,
        constraintType: 'ASAP',
        sortOrder: 1,
      },
      {
        id: 'b',
        projectId: 'p1',
        wbsId: 'wbs-1',
        activityCode: 'B20',
        name: 'Task B',
        nameAr: 'نشاط ب',
        nodeType: 'task',
        durationDays: 4,
        remainingDurationDays: 4,
        calendarId: null,
        durationPercentComplete: 0,
        physicalPercentComplete: 0,
        fixedCost: 0,
        fixedCostCurrency: 'USD',
        actualFixedCost: 0,
        constraintType: 'ASAP',
        sortOrder: 2,
      },
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p1', predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 },
    ];

    seedStore(acts, deps);
    const getStart = (id: string) => {
      const s = useProjectStore.getState().schedule;
      return s?.ok ? s.activities[id]?.earlyStart : '';
    };
    expect(getStart('b')).toBe('2026-01-11');

    // Turn Auto-Schedule OFF
    useUIStore.getState().setAutoSchedule(false);

    // Edit duration (+3d) and lag (+2d)
    await useProjectStore.getState().updateActivity('a', { durationDays: 8 });
    await useProjectStore.getState().updateDependency('d1', { lagDays: 2 });

    expect(useUIStore.getState().scheduleDirty).toBe(true);
    // Dates MUST stay frozen until F9 runs
    expect(getStart('b')).toBe('2026-01-11');

    // Now run Schedule (F9)
    const nextSched = await useProjectStore.getState().rescheduleF9('2026-01-04', 'retained_logic');
    expect(useUIStore.getState().scheduleDirty).toBe(false);
    expect(nextSched?.ok).toBe(true);
    if (!nextSched?.ok) return;

    // A: 8d starting Jan 4 -> finishes Tue Jan 13; +2d lag -> Wed Jan 14, Thu Jan 15 -> B starts Sun Jan 18
    expect(nextSched.activities['a']?.earlyFinish).toBe('2026-01-13');
    expect(nextSched.activities['b']?.earlyStart).toBe('2026-01-18');
    // WBS rollup updated too!
    expect(nextSched.wbsRollups['wbs-1']?.durationDays).toBe(14);

    // RD synced on not_started XER-style task!
    const updatedA = useProjectStore.getState().activities.find((x) => x.id === 'a')!;
    expect(updatedA.remainingDurationDays).toBe(8);
  });

  it('syncs remainingDurationDays on in_progress XER-style activities and rejects NaN lagDays', async () => {
    const acts: Activity[] = [
      {
        id: 'ip',
        projectId: 'p1',
        wbsId: 'wbs-1',
        activityCode: 'IP10',
        name: 'In Progress A',
        nameAr: 'نشاط جاري',
        nodeType: 'task',
        durationDays: 10,
        remainingDurationDays: 4, // 6 days worked
        durationPercentComplete: 60,
        physicalPercentComplete: 60,
        actualStart: '2026-01-04',
        calendarId: null,
        fixedCost: 0,
        fixedCostCurrency: 'USD',
        actualFixedCost: 0,
        constraintType: 'ASAP',
        sortOrder: 1,
      },
      {
        id: 'ns',
        projectId: 'p1',
        wbsId: 'wbs-1',
        activityCode: 'NS20',
        name: 'Successor B',
        nameAr: 'لاحق',
        nodeType: 'task',
        durationDays: 3,
        remainingDurationDays: 3,
        calendarId: null,
        durationPercentComplete: 0,
        physicalPercentComplete: 0,
        fixedCost: 0,
        fixedCostCurrency: 'USD',
        actualFixedCost: 0,
        constraintType: 'ASAP',
        sortOrder: 2,
      },
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p1', predecessorId: 'ip', successorId: 'ns', type: 'FS', lagDays: 0 },
    ];

    seedStore(acts, deps);
    const getStart = (id: string) => {
      const s = useProjectStore.getState().schedule;
      return s?.ok ? s.activities[id]?.earlyStart : '';
    };
    // DataDate is 2026-01-04 => remFloor is 2026-01-05 (Mon)
    expect(getStart('ns')).toBe('2026-01-11'); // Mon 5, Tue 6, Wed 7, Thu 8 => B starts Sun 11

    // Increase Original Duration from 10 -> 13 (+3d scope) on in_progress task
    await useProjectStore.getState().updateActivity('ip', { durationDays: 13 });
    const ipAfter = useProjectStore.getState().activities.find((x) => x.id === 'ip')!;
    expect(ipAfter.remainingDurationDays).toBe(7); // 4 + 3 = 7
    expect(getStart('ns')).toBe('2026-01-14'); // +3 working days: Sun 11, Mon 12, Tue 13 => Wed 14

    // Numeric string lag coerces cleanly; NaN lag leaves existing lag untouched
    await useProjectStore.getState().updateDependency('d1', { lagDays: '3' as unknown as number });
    expect(useProjectStore.getState().dependencies[0]?.lagDays).toBe(3);
    await useProjectStore.getState().updateDependency('d1', { lagDays: Number.NaN });
    expect(useProjectStore.getState().dependencies[0]?.lagDays).toBe(3);
  });
});
