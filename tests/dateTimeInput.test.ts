import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { computeSchedule } from '@/engine/cpm';
import { formatDateForDisplay, formatDateWithTime } from '@/engine/dateFormat';
import {
  combineDateTime,
  extractDateOnly,
  parseISODate,
  splitDateTime,
} from '@/engine/dateUtils';
import { detectOutOfSequence } from '@/engine/outOfSequence';
import { exportXer, parseXer } from '@/engine/xerParser';
import type { Activity, Dependency, Project, WBSNode, WorkCalendar } from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

const CAL: WorkCalendar = {
  id: 'cal-1',
  projectId: 'p-dt',
  name: '6-Day Workweek',
  nameAr: '6 أيام عمل',
  workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};

describe('StartPlan v5.3 — P6 Date + Time (HH:mm) Helpers, Display & XER Round-Trip', () => {
  it('splitDateTime, combineDateTime, and extractDateOnly handle all valid & invalid inputs safely', () => {
    expect(splitDateTime('2026-12-27')).toEqual({ date: '2026-12-27', time: '' });
    expect(splitDateTime('2026-12-27 10:30')).toEqual({ date: '2026-12-27', time: '10:30' });
    expect(splitDateTime('2026-12-27T22:15')).toEqual({ date: '2026-12-27', time: '22:15' });
    expect(splitDateTime('2026-12-27 99:75')).toEqual({ date: '2026-12-27', time: '23:59' });
    expect(splitDateTime('')).toEqual({ date: '', time: '' });
    expect(splitDateTime('not-a-date')).toEqual({ date: '', time: '' });

    expect(combineDateTime('2026-12-27', '10:30')).toBe('2026-12-27 10:30');
    expect(combineDateTime('2026-12-27', '', '08:00')).toBe('2026-12-27 08:00');
    expect(combineDateTime('2026-12-27T14:45', '09:15')).toBe('2026-12-27 09:15');
    expect(combineDateTime('2026-12-27', '25:80')).toBe('2026-12-27 23:59');
    expect(combineDateTime('', '08:00')).toBe('');

    expect(extractDateOnly('2026-12-27 10:30')).toBe('2026-12-27');
    expect(extractDateOnly('2026-12-27T22:15')).toBe('2026-12-27');
    expect(extractDateOnly('2026-12-27')).toBe('2026-12-27');
    expect(extractDateOnly('invalid')).toBe('');
  });

  it('parseISODate, CPM, and OOS handle datetime strings seamlessly with zero exceptions', () => {
    expect(parseISODate('2026-01-04 08:00')).toBe(parseISODate('2026-01-04'));
    expect(parseISODate('2026-01-04T22:15')).toBe(parseISODate('2026-01-04'));
    expect(() => parseISODate('invalid-date')).toThrow();

    const project: Project = {
      id: 'p-dt',
      code: 'DT-1',
      name: 'DateTime Test',
      nameAr: 'اختبار الوقت',
      startDate: '2026-01-04',
      dataDate: '2026-01-12 10:30',
      defaultCalendarId: 'cal-1',
      baseCurrency: 'EGP',
      activeBaselineId: null,
      eacFormula: 'cpi',
      evBasis: 'physical',
      lagCalendarMode: 'predecessor',
      scheduleLogicMode: 'retained_logic',
      createdAt: '2026-01-04T00:00:00.000Z',
      updatedAt: '2026-01-04T00:00:00.000Z',
    };
    const wbs: WBSNode[] = [
      { id: 'w1', projectId: 'p-dt', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false },
    ];
    const acts: Activity[] = [
      {
        id: 'a1',
        projectId: 'p-dt',
        wbsId: 'w1',
        activityCode: 'A1',
        name: 'Task 1',
        nameAr: 'مهمة 1',
        nodeType: 'task',
        durationDays: 5,
        remainingDurationDays: 0,
        calendarId: null,
        durationPercentComplete: 100,
        physicalPercentComplete: 100,
        actualStart: '2026-01-04 10:30',
        actualFinish: '2026-01-08 17:45',
        fixedCost: 0,
        fixedCostCurrency: 'EGP',
        actualFixedCost: 0,
        constraintType: 'CS_MSOA',
        constraintDate: '2026-01-04 09:15',
        sortOrder: 1,
      },
      {
        id: 'a2',
        projectId: 'p-dt',
        wbsId: 'w1',
        activityCode: 'A2',
        name: 'Task 2',
        nameAr: 'مهمة 2',
        nodeType: 'task',
        durationDays: 3,
        remainingDurationDays: 3,
        calendarId: null,
        durationPercentComplete: 0,
        physicalPercentComplete: 0,
        fixedCost: 0,
        fixedCostCurrency: 'EGP',
        actualFixedCost: 0,
        constraintType: 'NONE',
        sortOrder: 2,
      },
    ];
    const deps: Dependency[] = [
      { id: 'd1', projectId: 'p-dt', predecessorId: 'a1', successorId: 'a2', type: 'FS', lagDays: 0 },
    ];
    const bundle: ProjectBundle = {
      project,
      calendars: [CAL],
      wbsNodes: wbs,
      activities: acts,
      dependencies: deps,
      resources: [],
      assignments: [],
      exchangeRates: [],
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
    };
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    expect(detectOutOfSequence(acts, deps, new CalendarEngine(CAL), project.dataDate)).toEqual([]);

    // XER round-trip preserves exact custom HH:mm times!
    const xer = exportXer(bundle, sched.ok ? sched : undefined);
    const parsed = parseXer(xer);
    expect(parsed.bundle.project.dataDate).toBe('2026-01-12 10:30');
    const a1 = parsed.bundle.activities.find((a) => a.activityCode === 'A1')!;
    expect(a1.actualStart).toBe('2026-01-04 10:30');
    expect(a1.actualFinish).toBe('2026-01-08 17:45');
    expect(a1.constraintDate).toBe('2026-01-04 09:15');
  });

  it('formatDateForDisplay renders exact stored custom HH:mm in 24h & 12h modes, and hides time in hidden mode', () => {
    const calEng = new CalendarEngine(CAL);
    expect(formatDateForDisplay('2026-12-27 10:30', 'start', 'hidden', calEng)).toBe('2026-12-27');
    expect(formatDateForDisplay('2026-12-27 10:30', 'start', '24h', calEng)).toBe('2026-12-27 10:30');
    expect(formatDateForDisplay('2026-12-27 10:30', 'start', '12h', calEng)).toBe('2026-12-27 10:30 AM');
    expect(formatDateForDisplay('2026-12-27T22:15', 'finish', '24h', calEng)).toBe('2026-12-27 22:15');
    expect(formatDateForDisplay('2026-12-27T22:15', 'finish', '12h', calEng)).toBe('2026-12-27 10:15 PM');
    // Plain date still falls back to calendar-derived 08:00 / 16:00
    expect(formatDateWithTime('2026-12-27', 'start', '24h', calEng)).toBe('2026-12-27 08:00');
    expect(formatDateWithTime('2026-12-27', 'finish', '24h', calEng)).toBe('2026-12-27 16:00');
  });
});