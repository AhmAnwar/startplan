/**
 * Pure Work Calendar Engine using an O(1) prefix-sum lookup table over UTC epoch days.
 *
 * Coordinate System (half-open working intervals):
 * - A working day `d` spans index `cumWork[d]` to `cumWork[d] + 1`.
 * - Non-working days (weekends/holidays) share the same `cumWork` value as the next working day.
 * - Therefore:
 *     addWorkingDays(d, delta) === toCalendarStart(cumWork(d) + delta)
 *   which guarantees exact inverse symmetry:
 *     addWorkingDays(addWorkingDays(d, k), -k) === snapForward(d)
 *   for every integer k (positive, zero, or negative).
 */

import type { ISODateString, SeasonalException, WorkCalendar } from '@/types/domain';
import {
  endOfYearEpoch,
  epochDayToDayOfWeek,
  epochDayToYear,
  formatISODate,
  parseISODate,
  startOfYearEpoch,
} from './dateUtils';

export const CALENDAR_PRESETS = {
  MENA_5DAY: [true, true, true, true, true, false, false] as [
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
  ],
  WESTERN_5DAY: [false, true, true, true, true, true, false] as [
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
  ],
  SITE_6DAY_FRI_OFF: [true, true, true, true, true, false, true] as [
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
  ],
  CONTINUOUS_7DAY: [true, true, true, true, true, true, true] as [
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
  ],
};

export class CalendarEngine {
  readonly calendar: WorkCalendar;
  private readonly holidayEpochs: Set<number>;
  private minEpoch = 0;
  private maxEpoch = 0;
  private isWorkArr = new Uint8Array(0);
  /** Hours available per epoch day (0 for non-working days; supports weekdayHours & seasonal exceptions). */
  private hoursArr = new Float32Array(0);
  /** Pre-parsed seasonal exception date ranges. */
  private readonly compiledExceptions: Array<{
    startEpoch: number;
    endEpoch: number;
    exc: SeasonalException;
  }>;
  /** Prefix sum: number of working days strictly BEFORE epochDay (offset by minEpoch). */
  private cumWorkArr = new Int32Array(0);
  /** Inverse table: workingIndex -> epochDay of that working day. */
  private workIdxToEpoch = new Int32Array(0);
  private totalWorkDays = 0;

  constructor(calendar: WorkCalendar, minYear = 2000, maxYear = 2050) {
    this.calendar = calendar;
    this.holidayEpochs = new Set<number>();
    for (const h of calendar.holidays) {
      this.holidayEpochs.add(parseISODate(h.date));
    }
    this.compiledExceptions = (calendar.seasonalExceptions ?? []).map((exc) => ({
      startEpoch: parseISODate(exc.startDate),
      endEpoch: parseISODate(exc.endDate),
      exc,
    }));
    const hasWeekdayHours = Boolean(calendar.weekdayHours?.some((h) => Number.isFinite(h) && h > 0));
    const hasPositiveDefaultHours = Number.isFinite(calendar.hoursPerDay) && calendar.hoursPerDay > 0;
    const hasStandardWorkDay = calendar.workingDays.some(Boolean) && hasPositiveDefaultHours;
    if (!hasStandardWorkDay && !hasWeekdayHours) {
      throw new Error(`Calendar "${calendar.name}" must have at least one working day with positive hours per week.`);
    }
    this.buildTable(startOfYearEpoch(minYear), endOfYearEpoch(maxYear));
  }

  private resolveDayHours(epoch: number): number {
    const dow = epochDayToDayOfWeek(epoch);
    const baseHours = this.calendar.weekdayHours
      ? Math.max(0, Number(this.calendar.weekdayHours[dow]) || 0)
      : this.calendar.workingDays[dow] === true
        ? this.calendar.hoursPerDay
        : 0;

    // Seasonal exceptions evaluated in order (later entries override earlier ones)
    let matched: SeasonalException | null = null;
    for (const item of this.compiledExceptions) {
      if (epoch >= item.startEpoch && epoch <= item.endEpoch) {
        matched = item.exc;
      }
    }

    if (matched) {
      if (matched.isNonWorking === true) {
        return 0;
      }
      if (matched.isNonWorking === false) {
        // Overtime workday override: force working even on normal weekend/holiday
        if (matched.weekdayHours) {
          const wh = Number(matched.weekdayHours[dow]);
          return Number.isFinite(wh) && wh > 0 ? wh : (matched.hoursPerDay ?? this.calendar.hoursPerDay);
        }
        return matched.hoursPerDay ?? (baseHours > 0 ? baseHours : this.calendar.hoursPerDay);
      }
      // Seasonal hours adjustment (e.g. Ramadan 6h/day): still respects normal holidays & weekends
      if (this.holidayEpochs.has(epoch)) return 0;
      if (matched.weekdayHours) {
        return Math.max(0, Number(matched.weekdayHours[dow]) || 0);
      }
      if (baseHours <= 0) return 0;
      return matched.hoursPerDay !== undefined ? Math.max(0, matched.hoursPerDay) : baseHours;
    }

    if (this.holidayEpochs.has(epoch)) return 0;
    return baseHours;
  }

  private buildTable(minEpoch: number, maxEpoch: number): void {
    this.minEpoch = minEpoch;
    this.maxEpoch = maxEpoch;
    const len = maxEpoch - minEpoch + 1;
    this.isWorkArr = new Uint8Array(len);
    this.hoursArr = new Float32Array(len);
    this.cumWorkArr = new Int32Array(len + 1);

    let running = 0;
    const workingDaysList: number[] = [];

    for (let i = 0; i < len; i++) {
      const epoch = minEpoch + i;
      const hours = this.resolveDayHours(epoch);
      const isWork = hours > 0 ? 1 : 0;
      this.isWorkArr[i] = isWork;
      this.hoursArr[i] = hours;
      this.cumWorkArr[i] = running;
      if (isWork === 1) {
        workingDaysList.push(epoch);
        running++;
      }
    }
    this.cumWorkArr[len] = running;
    this.totalWorkDays = running;
    this.workIdxToEpoch = Int32Array.from(workingDaysList);
  }

  private ensureEpoch(epochDay: number): void {
    if (epochDay >= this.minEpoch && epochDay <= this.maxEpoch) return;
    const currentMinYear = epochDayToYear(this.minEpoch);
    const currentMaxYear = epochDayToYear(this.maxEpoch);
    const targetYear = epochDayToYear(epochDay);
    const nextMinYear = Math.min(currentMinYear, targetYear - 10);
    const nextMaxYear = Math.max(currentMaxYear, targetYear + 10);
    this.buildTable(startOfYearEpoch(nextMinYear), endOfYearEpoch(nextMaxYear));
  }

  private ensureWorkIndex(workIdx: number): void {
    if (!Number.isFinite(workIdx)) {
      throw new Error(`Invalid working day index: ${String(workIdx)}`);
    }
    if (workIdx >= 0 && workIdx < this.totalWorkDays) return;
    if (this.totalWorkDays === 0) {
      throw new Error(`Calendar "${this.calendar.name}" has zero working days in the searchable date range.`);
    }
    const currentMinYear = epochDayToYear(this.minEpoch);
    const currentMaxYear = epochDayToYear(this.maxEpoch);
    const expandYears = Math.min(200, Math.max(20, Math.ceil(Math.abs(workIdx) / 200)));
    const nextMinYear = Math.max(1900, workIdx < 0 ? currentMinYear - expandYears : currentMinYear);
    const nextMaxYear = Math.min(2200, workIdx >= this.totalWorkDays ? currentMaxYear + expandYears : currentMaxYear);
    if (nextMinYear === currentMinYear && nextMaxYear === currentMaxYear) {
      throw new Error(`Working day index out of bounds: ${workIdx}`);
    }
    this.buildTable(startOfYearEpoch(nextMinYear), endOfYearEpoch(nextMaxYear));
  }

  /** True if the given epoch day is a working day (not weekend and not holiday). */
  isWorkingDay(epochDay: number): boolean {
    this.ensureEpoch(epochDay);
    return this.isWorkArr[epochDay - this.minEpoch] === 1;
  }

  /** Working hours available on the given epoch day (0 if non-working). */
  getHoursForEpochDay(epochDay: number): number {
    this.ensureEpoch(epochDay);
    return this.hoursArr[epochDay - this.minEpoch] ?? 0;
  }

  /** Working hours available on the given ISO date YYYY-MM-DD (0 if non-working). */
  getHoursForISODate(iso: ISODateString): number {
    return this.getHoursForEpochDay(parseISODate(iso));
  }

  /** True if the given ISO date YYYY-MM-DD is a working day. */
  isWorkingISODate(iso: ISODateString): boolean {
    return this.isWorkingDay(parseISODate(iso));
  }

  /** Cumulative number of working days strictly BEFORE epochDay. */
  cumWorkBefore(epochDay: number): number {
    this.ensureEpoch(epochDay);
    return this.cumWorkArr[epochDay - this.minEpoch] ?? 0;
  }

  /** Return epoch day for a given zero-based working index inside the table. */
  toCalendarStart(workIdx: number): number {
    this.ensureWorkIndex(workIdx);
    const val = this.workIdxToEpoch[workIdx];
    if (val === undefined) {
      throw new Error(`Working day index out of bounds: ${workIdx}`);
    }
    return val;
  }

  /** Smallest working epoch day >= epochDay. */
  snapForward(epochDay: number): number {
    if (this.isWorkingDay(epochDay)) return epochDay;
    return this.toCalendarStart(this.cumWorkBefore(epochDay));
  }

  /** Largest working epoch day <= epochDay. */
  snapBackward(epochDay: number): number {
    if (this.isWorkingDay(epochDay)) return epochDay;
    return this.toCalendarStart(this.cumWorkBefore(epochDay) - 1);
  }

  /**
   * Align a half-open end boundary to the earliest working-day start >= the end of
   * the latest working day at or before `epochDay`.
   * Example (Sun-Thu): Thu -> Thu, Fri -> Sun, Sat -> Sun, Sun -> Sun.
   */
  snapBoundary(epochDay: number): number {
    return this.toCalendarStart(this.cumWorkBefore(epochDay));
  }

  /**
   * Shift a half-open working coordinate by `delta` working days (positive, zero, or negative).
   * Respects custom weekends and holidays.
   */
  addWorkingDays(epochDay: number, delta: number): number {
    if (!Number.isFinite(epochDay) || !Number.isFinite(delta)) {
      throw new Error(`Invalid addWorkingDays arguments: epochDay=${String(epochDay)}, delta=${String(delta)}`);
    }
    const startIdx = this.cumWorkBefore(epochDay);
    const targetIdx = startIdx + Math.round(delta);
    // Guarantee table bounds after dynamic rebuild shifts startIdx
    if (targetIdx < 0 || targetIdx >= this.totalWorkDays) {
      this.ensureWorkIndex(targetIdx);
      const rebuiltIdx = this.cumWorkBefore(epochDay) + Math.round(delta);
      return this.toCalendarStart(rebuiltIdx);
    }
    return this.toCalendarStart(targetIdx);
  }

  /**
   * Signed number of working days between two half-open boundaries: [fromEpoch, toEpoch).
   * Positive when toEpoch > fromEpoch, negative when toEpoch < fromEpoch.
   */
  workingDaysDelta(fromEpoch: number, toEpoch: number): number {
    this.ensureEpoch(Math.min(fromEpoch, toEpoch));
    this.ensureEpoch(Math.max(fromEpoch, toEpoch));
    return this.cumWorkBefore(toEpoch) - this.cumWorkBefore(fromEpoch);
  }

  /** Inclusive count of working days in [startEpoch, endEpoch]. Returns 0 if end < start. */
  workingDaysBetweenInclusive(startEpoch: number, endEpoch: number): number {
    if (endEpoch < startEpoch) return 0;
    return this.workingDaysDelta(startEpoch, endEpoch + 1);
  }

  /**
   * Convert a half-open [startEpoch, endEpoch) interval to inclusive display finish date.
   * For a task with duration > 0, display finish is the last working day <= endEpoch - 1.
   * For a start milestone (duration = 0, milestoneType='start'), returns startEpoch.
   * For a finish milestone (duration = 0, milestoneType='finish'), returns last working day before startEpoch if preceded by work.
   */
  toDisplayFinishEpoch(
    startEpoch: number,
    endEpoch: number,
    durationDays: number,
    milestoneType: 'start' | 'finish' = 'finish',
  ): number {
    if (durationDays > 0) {
      return this.snapBackward(endEpoch - 1);
    }
    if (milestoneType === 'start') {
      return this.snapForward(startEpoch);
    }
    // Finish milestone sits at the end of the preceding working day
    return this.snapBackward(startEpoch - 1);
  }

  /** Convert an inclusive display start/finish ISO pair to working days. */
  durationFromISODates(startISO: ISODateString, finishISO: ISODateString): number {
    return this.workingDaysBetweenInclusive(parseISODate(startISO), parseISODate(finishISO));
  }

  /** Compute inclusive finish ISO date from start ISO and working duration. */
  finishDateFromDuration(startISO: ISODateString, durationDays: number): ISODateString {
    const startEpoch = this.snapForward(parseISODate(startISO));
    if (durationDays <= 0) return formatISODate(startEpoch);
    const endEpoch = this.addWorkingDays(startEpoch, durationDays);
    return formatISODate(this.snapBackward(endEpoch - 1));
  }
}

export function buildCalendarMap(calendars: WorkCalendar[]): Map<string, CalendarEngine> {
  const map = new Map<string, CalendarEngine>();
  for (const cal of calendars) {
    map.set(cal.id, new CalendarEngine(cal));
  }
  return map;
}
