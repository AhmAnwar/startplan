import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { epochDayToDayOfWeek, formatISODate, parseISODate } from '@/engine/dateUtils';
import type { WorkCalendar } from '@/types/domain';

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
});
