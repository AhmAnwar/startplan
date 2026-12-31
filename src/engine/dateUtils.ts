/**
 * DST-safe UTC epoch day arithmetic.
 * Pure TypeScript — zero DOM/React/Dexie dependencies.
 *
 * Every YYYY-MM-DD date maps to an integer epoch day (days since 1970-01-01 UTC).
 */

import type { ISODateString } from '@/types/domain';

const MS_PER_DAY = 86_400_000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_OR_DT_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?)?$/;
const TIME_RE = /^(\d{1,2}):(\d{2})/;

function clampTime(hh: number, mm: number): string {
  const ch = Number.isFinite(hh) ? Math.max(0, Math.min(23, Math.floor(hh))) : 0;
  const cm = Number.isFinite(mm) ? Math.max(0, Math.min(59, Math.floor(mm))) : 0;
  return `${String(ch).padStart(2, '0')}:${String(cm).padStart(2, '0')}`;
}

/**
 * Splits `'YYYY-MM-DD'`, `'YYYY-MM-DD HH:mm'`, or `'YYYY-MM-DDTHH:mm'` into
 * `{ date, time }`. Returns `{ date: '', time: '' }` safely for empty/invalid inputs.
 */
export function splitDateTime(value?: string | null): { date: string; time: string } {
  if (!value || typeof value !== 'string') return { date: '', time: '' };
  const trimmed = value.trim();
  const match = ISO_OR_DT_RE.exec(trimmed);
  if (!match) return { date: '', time: '' };
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  if (match[4] !== undefined && match[5] !== undefined) {
    return { date, time: clampTime(Number(match[4]), Number(match[5])) };
  }
  return { date, time: '' };
}

/**
 * Combines a date (`YYYY-MM-DD`) and optional time (`HH:mm`, clamped `00:00..23:59`).
 * Returns `''` if `date` is empty or invalid.
 */
export function combineDateTime(date: string, time?: string, defaultTime?: string): string {
  const dateOnly = extractDateOnly(date);
  if (!dateOnly) return '';
  const candidate = (time ?? '').trim() || (defaultTime ?? '').trim();
  const tm = TIME_RE.exec(candidate);
  if (tm) {
    return `${dateOnly} ${clampTime(Number(tm[1]), Number(tm[2]))}`;
  }
  return dateOnly;
}

/**
 * Extracts `'YYYY-MM-DD'` safely from date or datetime strings (`''` if empty/invalid).
 */
export function extractDateOnly(value?: string | null): string {
  return splitDateTime(value).date;
}

/** Parse YYYY-MM-DD (or YYYY-MM-DD HH:mm / YYYY-MM-DDTHH:mm) into integer UTC epoch day. Throws on invalid format. */
export function parseISODate(iso: ISODateString): number {
  const match = ISO_OR_DT_RE.exec(iso.trim());
  if (!match) {
    throw new Error(`Invalid ISO date string: "${iso}" (expected YYYY-MM-DD)`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  return Math.floor(ms / MS_PER_DAY);
}

/** Format integer UTC epoch day back to YYYY-MM-DD. */
export function formatISODate(epochDay: number): ISODateString {
  const d = new Date(epochDay * MS_PER_DAY);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Day of week for epoch day: 0 = Sunday, 1 = Monday, ..., 6 = Saturday. */
export function epochDayToDayOfWeek(epochDay: number): number {
  // 1970-01-01 (epoch 0) was Thursday (4)
  return (((epochDay + 4) % 7) + 7) % 7;
}

/** UTC year for an epoch day. */
export function epochDayToYear(epochDay: number): number {
  return new Date(epochDay * MS_PER_DAY).getUTCFullYear();
}

/** Extract YYYY-MM-DD safely from ISO timestamp or date string. */
export function extractISODate(value: string): ISODateString {
  const prefix = value.slice(0, 10);
  if (ISO_RE.test(prefix)) return prefix;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Cannot parse date value: "${value}"`);
  }
  return formatISODate(Math.floor(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()) / MS_PER_DAY));
}

/** First day of year as epoch day. */
export function startOfYearEpoch(year: number): number {
  return Math.floor(Date.UTC(year, 0, 1) / MS_PER_DAY);
}

/** Last day (Dec 31) of year as epoch day. */
export function endOfYearEpoch(year: number): number {
  return Math.floor(Date.UTC(year, 11, 31) / MS_PER_DAY);
}
