/**
 * Pure Date/Time formatter respecting CalendarEngine variable daily hours
 * (including shorter weekdays and Ramadan 6h/day seasonal exceptions).
 *
 * Zero React/Dexie/DOM imports.
 */

import type { CalendarEngine } from './calendar';

export type TimeDisplayMode = 'hidden' | '24h' | '12h';

const DEFAULT_START_HOUR = 8; // 08:00 AM

function formatTime24(hoursFromMidnight: number): string {
  const clamped = Math.max(0, Math.min(23.99, hoursFromMidnight));
  const h = Math.floor(clamped);
  const m = Math.round((clamped - h) * 60);
  const finalH = m === 60 ? (h + 1) % 24 : h;
  const finalM = m === 60 ? 0 : m;
  return `${String(finalH).padStart(2, '0')}:${String(finalM).padStart(2, '0')}`;
}

function formatTime12(hoursFromMidnight: number): string {
  const clamped = Math.max(0, Math.min(23.99, hoursFromMidnight));
  const h24 = Math.floor(clamped);
  const m = Math.round((clamped - h24) * 60);
  const finalH24 = m === 60 ? (h24 + 1) % 24 : h24;
  const finalM = m === 60 ? 0 : m;
  const suffix = finalH24 >= 12 ? 'PM' : 'AM';
  const h12 = finalH24 % 12 === 0 ? 12 : finalH24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(finalM).padStart(2, '0')} ${suffix}`;
}

/**
 * Formats an ISO date (YYYY-MM-DD) optionally appending start/finish working hours
 * derived from `calendarEngine.getHoursForISODate(date)`.
 */
export function formatDateWithTime(
  isoDate: string | undefined | null,
  role: 'start' | 'finish',
  mode: TimeDisplayMode,
  calendarEngine?: CalendarEngine,
): string {
  if (!isoDate) return '—';
  if (mode === 'hidden') return isoDate;

  const dayHours = calendarEngine ? calendarEngine.getHoursForISODate(isoDate) : 8;
  const effectiveHours = dayHours > 0 ? dayHours : (calendarEngine?.calendar.hoursPerDay ?? 8);
  const timeOfDay = role === 'start' ? DEFAULT_START_HOUR : Math.min(23, DEFAULT_START_HOUR + effectiveHours);
  const timeStr = mode === '12h' ? formatTime12(timeOfDay) : formatTime24(timeOfDay);
  return `${isoDate} ${timeStr}`;
}
