/**
 * DST-safe UTC epoch day arithmetic.
 * Pure TypeScript — zero DOM/React/Dexie dependencies.
 *
 * Every YYYY-MM-DD date maps to an integer epoch day (days since 1970-01-01 UTC).
 */

import type { ISODateString } from '@/types/domain';

const MS_PER_DAY = 86_400_000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse YYYY-MM-DD into integer UTC epoch day. Throws on invalid format. */
export function parseISODate(iso: ISODateString): number {
  const match = ISO_RE.exec(iso.trim());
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
