import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { computeSchedule } from '@/engine/cpm';
import { epochDayToDayOfWeek, formatISODate, parseISODate } from '@/engine/dateUtils';
import { analyzeResourceDemand } from '@/engine/resourceLeveling';
import type { WorkCalendar } from '@/types/domain';
import type { ProjectBundle } from '@/types/io';

function makeMenaCalendar(holidays: Array<{ date: string; name: string }> = []): WorkCalendar {
  return {
    id: 'cal-mena',
    projectId: 'p1',
    name: 'MENA Sun-Thu',
    nameAr: 'الأحد-الخميس',
    workingDays: [...CALENDAR_PRESETS.MENA_5DAY],
    hoursPerDay: 8,
    holidays,
    isDefault: true,
  };
}

function makeWesternCalendar(holidays: Array<{ date: string; name: string }> = []): WorkCalendar {
  return {
    id: 'cal-west',
    projectId: 'p1',
    name: 'Western Mon-Fri',
    nameAr: 'الإثنين-الجمعة',
    workingDays: [...CALENDAR_PRESETS.WESTERN_5DAY],
    hoursPerDay: 8,
    holidays,
    isDefault: false,
  };
}

describe('dateUtils', () => {
  it('round-trips ISO dates accurately with zero DST drift', () => {
    const dates = ['2026-01-01', '2026-03-08', '2026-03-29', '2026-10-25', '2026-11-01', '2026-12-31'];
    for (const d of dates) {
      expect(formatISODate(parseISODate(d))).toBe(d);
    }
    // 2026-01-04 is Sunday (0), 2026-01-09 is Friday (5), 2026-01-10 is Saturday (6)
    expect(epochDayToDayOfWeek(parseISODate('2026-01-04'))).toBe(0);
    expect(epochDayToDayOfWeek(parseISODate('2026-01-09'))).toBe(5);
    expect(epochDayToDayOfWeek(parseISODate('2026-01-10'))).toBe(6);
  });
});

describe('CalendarEngine', () => {
  it('respects MENA Fri-Sat weekend correctly', () => {
    const cal = new CalendarEngine(makeMenaCalendar());
    expect(cal.isWorkingISODate('2026-01-04')).toBe(true); // Sun
    expect(cal.isWorkingISODate('2026-01-08')).toBe(true); // Thu
    expect(cal.isWorkingISODate('2026-01-09')).toBe(false); // Fri
    expect(cal.isWorkingISODate('2026-01-10')).toBe(false); // Sat
    expect(cal.isWorkingISODate('2026-01-11')).toBe(true); // Sun

    // 5 working days starting Sun Jan 4 ends on Thu Jan 8 (inclusive)
    expect(cal.finishDateFromDuration('2026-01-04', 5)).toBe('2026-01-08');
    // 6 working days starting Sun Jan 4 skips Fri-Sat and finishes Sun Jan 11
    expect(cal.finishDateFromDuration('2026-01-04', 6)).toBe('2026-01-11');
    // Start date on Friday snaps forward to Sunday Jan 11
    expect(formatISODate(cal.snapForward(parseISODate('2026-01-09')))).toBe('2026-01-11');
    // Snap backward from Saturday returns Thursday Jan 8
    expect(formatISODate(cal.snapBackward(parseISODate('2026-01-10')))).toBe('2026-01-08');
  });

  it('respects Western Sat-Sun weekend correctly', () => {
    const cal = new CalendarEngine(makeWesternCalendar());
    expect(cal.isWorkingISODate('2026-01-04')).toBe(false); // Sun
    expect(cal.isWorkingISODate('2026-01-05')).toBe(true); // Mon
    expect(cal.isWorkingISODate('2026-01-09')).toBe(true); // Fri
    expect(cal.isWorkingISODate('2026-01-10')).toBe(false); // Sat
    expect(cal.finishDateFromDuration('2026-01-05', 5)).toBe('2026-01-09');
    expect(cal.finishDateFromDuration('2026-01-05', 6)).toBe('2026-01-12');
  });

  it('skips official holidays and multi-day Eid blocks', () => {
    const cal = new CalendarEngine(
      makeMenaCalendar([
        { date: '2026-01-07', name: 'Coptic Christmas' }, // Wed
        { date: '2026-01-11', name: 'Special Holiday' }, // Sun
        { date: '2026-01-12', name: 'Special Holiday 2' }, // Mon
      ]),
    );
    expect(cal.isWorkingISODate('2026-01-07')).toBe(false);
    // Sun 4, Mon 5, Tue 6, [Wed 7 off], Thu 8, [Fri 9, Sat 10, Sun 11, Mon 12 off], Tue 13
    expect(cal.finishDateFromDuration('2026-01-04', 5)).toBe('2026-01-13');
    expect(cal.durationFromISODates('2026-01-04', '2026-01-13')).toBe(5);
  });

  it('guarantees exact inverse symmetry for addWorkingDays(+k) and (-k)', () => {
    const cal = new CalendarEngine(
      makeMenaCalendar([
        { date: '2026-03-20', name: 'Eid 1' },
        { date: '2026-03-22', name: 'Eid 2' },
        { date: '2026-03-23', name: 'Eid 3' },
      ]),
    );
    const start = cal.snapForward(parseISODate('2026-03-15'));
    for (const k of [-15, -7, -1, 0, 1, 5, 10, 25, 100]) {
      const moved = cal.addWorkingDays(start, k);
      const back = cal.addWorkingDays(moved, -k);
      expect(back).toBe(start);
      expect(cal.workingDaysDelta(start, moved)).toBe(k);
    }
  });

  it('dynamically expands lookup horizon beyond default 2000-2050 range', () => {
    const cal = new CalendarEngine(makeMenaCalendar());
    const farFuture = parseISODate('2065-06-01');
    expect(cal.isWorkingDay(farFuture)).toBe(true); // Monday
    expect(formatISODate(cal.addWorkingDays(farFuture, 5))).toBe('2065-06-08');
  });

  it('throws on calendar with zero working days per week', () => {
    expect(
      () =>
        new CalendarEngine({
          id: 'bad',
          projectId: 'p1',
          name: 'Invalid',
          nameAr: 'غير صالح',
          workingDays: [false, false, false, false, false, false, false],
          hoursPerDay: 8,
          holidays: [],
          isDefault: false,
        }),
    ).toThrow();
  });

  it('supports variable weekdayHours (shorter Thursday), Ramadan 6h exception, and weekend overtime override', () => {
    const cal = new CalendarEngine({
      ...makeMenaCalendar(),
      weekdayHours: [8, 8, 8, 8, 6, 0, 0], // shorter Thursday (6h)
      seasonalExceptions: [
        {
          id: 'ramadan',
          name: 'Ramadan 6h',
          startDate: '2026-02-18',
          endDate: '2026-03-19',
          hoursPerDay: 6,
        },
        {
          id: 'ot-fri',
          name: 'Overtime Friday',
          startDate: '2026-01-09',
          endDate: '2026-01-09',
          isNonWorking: false,
          hoursPerDay: 8,
        },
      ],
    });

    expect(cal.getHoursForISODate('2026-01-04')).toBe(8); // Sun
    expect(cal.getHoursForISODate('2026-01-08')).toBe(6); // Shorter Thu
    expect(cal.getHoursForISODate('2026-01-09')).toBe(8); // Overtime Friday forced working!
    expect(cal.isWorkingISODate('2026-01-09')).toBe(true);
    expect(cal.getHoursForISODate('2026-01-10')).toBe(0); // Normal Saturday still off

    // Ramadan seasonal exception reduces working day hours to 6h while preserving Fri-Sat off
    expect(cal.getHoursForISODate('2026-02-22')).toBe(6); // Sun in Ramadan
    expect(cal.getHoursForISODate('2026-02-27')).toBe(0); // Fri in Ramadan still off
  });

  it('honors per-resource calendarId in analyzeResourceDemand (7-day crane vs 5-day crew)', () => {
    const cal5 = makeMenaCalendar();
    const cal7: WorkCalendar = {
      id: 'cal-7day',
      projectId: 'p1',
      name: '7-Day Crane',
      nameAr: 'ونش 7 أيام',
      workingDays: [...CALENDAR_PRESETS.CONTINUOUS_7DAY],
      hoursPerDay: 8,
      holidays: [],
      isDefault: false,
    };

    const bundle: ProjectBundle = {
      project: {
        id: 'p1',
        code: 'RC',
        name: 'ResCal Test',
        nameAr: 'اختبار تقويم الموارد',
        startDate: '2026-01-04',
        dataDate: '2026-01-04',
        defaultCalendarId: cal5.id,
        baseCurrency: 'USD',
        activeBaselineId: null,
        eacFormula: 'cpi',
        evBasis: 'physical',
        lagCalendarMode: 'predecessor',
        createdAt: '',
        updatedAt: '',
      },
      calendars: [cal5, cal7],
      wbsNodes: [{ id: 'w1', projectId: 'p1', parentId: null, code: '1', name: 'W1', nameAr: 'W1', sortOrder: 1, isCollapsed: false }],
      activities: [
        {
          id: 'a1',
          projectId: 'p1',
          wbsId: 'w1',
          activityCode: 'A1',
          name: 'Work',
          nameAr: 'عمل',
          nodeType: 'task',
          durationDays: 10, // spans Sun Jan 4 -> Thu Jan 15 (includes Fri 9 & Sat 10!)
          calendarId: null,
          durationPercentComplete: 0,
          physicalPercentComplete: 0,
          fixedCost: 0,
          fixedCostCurrency: 'USD',
          actualFixedCost: 0,
          constraintType: 'ASAP',
          sortOrder: 1,
        },
      ],
      dependencies: [],
      resources: [
        { id: 'r5', projectId: 'p1', code: 'ENG', name: 'Engineer', nameAr: 'مهندس', type: 'labor', rateUnit: 'day', unitLabel: 'day', standardRate: 100, currency: 'USD', maxUnitsPerDay: 10 },
        { id: 'r7', projectId: 'p1', code: 'CRN', name: 'Crane', nameAr: 'ونش', type: 'equipment', rateUnit: 'day', unitLabel: 'day', standardRate: 500, currency: 'USD', maxUnitsPerDay: 1, calendarId: cal7.id },
      ],
      assignments: [
        { id: 'as5', projectId: 'p1', activityId: 'a1', resourceId: 'r5', plannedUnits: 10, actualUnits: 0, remainingUnits: 10 },
        { id: 'as7', projectId: 'p1', activityId: 'a1', resourceId: 'r7', plannedUnits: 12, actualUnits: 0, remainingUnits: 12 },
      ],
      exchangeRates: [{ id: 'fx', projectId: 'p1', currencyCode: 'USD', rateToBase: 1, updatedAt: '' }],
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
    };

    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const analysis = analyzeResourceDemand(bundle, sched);
    expect(analysis.daily['r5']?.length).toBe(10); // Sun-Thu x2
    expect(analysis.daily['r7']?.length).toBe(14); // 7-day calendar spans half-open [Jan 4, Jan 18) including weekends
    expect(analysis.daily['r7']?.some((p) => p.date === '2026-01-09')).toBe(true);
    expect(analysis.daily['r5']?.some((p) => p.date === '2026-01-09')).toBe(false);
  });
});
