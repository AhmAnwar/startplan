import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS, CalendarEngine } from '@/engine/calendar';
import { formatDateWithTime } from '@/engine/dateFormat';

describe('Date/Time Formatter respecting CalendarEngine hours (v2.8)', () => {
  it('formats hidden, 24h, and 12h including Ramadan 6h/day finish time (14:00 / 02:00 PM)', () => {
    const cal = new CalendarEngine({
      id: 'c1',
      projectId: 'p1',
      name: 'MENA + Ramadan',
      nameAr: 'رمضان',
      workingDays: [...CALENDAR_PRESETS.MENA_5DAY],
      hoursPerDay: 8,
      holidays: [],
      seasonalExceptions: [
        { id: 'ram', name: 'Ramadan', startDate: '2026-02-18', endDate: '2026-03-19', hoursPerDay: 6 },
      ],
      isDefault: true,
    });

    expect(formatDateWithTime('2026-04-15', 'start', 'hidden', cal)).toBe('2026-04-15');
    expect(formatDateWithTime('2026-04-15', 'start', '24h', cal)).toBe('2026-04-15 08:00');
    expect(formatDateWithTime('2026-04-15', 'finish', '24h', cal)).toBe('2026-04-15 16:00');
    expect(formatDateWithTime('2026-04-15', 'start', '12h', cal)).toBe('2026-04-15 08:00 AM');
    expect(formatDateWithTime('2026-04-15', 'finish', '12h', cal)).toBe('2026-04-15 04:00 PM');

    // Ramadan 6h working day (Sun 2026-02-22): 08:00 -> 14:00 / 02:00 PM
    expect(formatDateWithTime('2026-02-22', 'finish', '24h', cal)).toBe('2026-02-22 14:00');
    expect(formatDateWithTime('2026-02-22', 'finish', '12h', cal)).toBe('2026-02-22 02:00 PM');
  });
});
