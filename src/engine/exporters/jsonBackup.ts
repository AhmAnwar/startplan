/**
 * Full versioned JSON Backup / Restore serializer and strict validator.
 * Pure TypeScript — zero React/Dexie/DOM imports.
 */

import type { JsonBackupEnvelope, ProjectBundle } from '@/types/io';
import type { ScheduleLayout } from '@/types/codes';
import type { PrintPreset } from '@/types/print';
import type { UnitOfMeasure } from '@/utils/unitsOfMeasure';

export const BACKUP_APP_ID = 'StartPlan' as const;
export const BACKUP_SCHEMA_VERSION = 6 as const;

export function serializeJsonBackup(
  projects: ProjectBundle[],
  printPresets: PrintPreset[] = [],
  scheduleLayouts: ScheduleLayout[] = [],
  unitsOfMeasure?: UnitOfMeasure[],
): string {
  const envelope: JsonBackupEnvelope = {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    projects: projects.map((b) => ({
      ...b,
      delayEvents: b.delayEvents ?? [],
      activityCodeTypes: b.activityCodeTypes ?? [],
      activityCodeValues: b.activityCodeValues ?? [],
      financialPeriods: b.financialPeriods ?? [],
      periodSnapshots: b.periodSnapshots ?? [],
      activitySteps: b.activitySteps ?? [],
    })),
    printPresets,
    scheduleLayouts,
    ...(unitsOfMeasure && unitsOfMeasure.length > 0 ? { unitsOfMeasure } : {}),
  };
  return JSON.stringify(envelope, null, 2);
}

export type BackupParseResult =
  | { ok: true; envelope: JsonBackupEnvelope }
  | { ok: false; error: string };

function isArray(v: unknown): v is unknown[] {
  return Array.isArray(v);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Strictly validates a JSON backup string before touching IndexedDB.
 */
export function parseAndValidateJsonBackup(rawText: string): BackupParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON syntax: ${err instanceof Error ? err.message : 'parse error'}`,
    };
  }

  if (!isObject(parsed)) {
    return { ok: false, error: 'Backup root must be a JSON object.' };
  }
  if (parsed['app'] !== BACKUP_APP_ID) {
    return { ok: false, error: `Unsupported backup source (expected app="${BACKUP_APP_ID}").` };
  }
  const version = parsed['schemaVersion'];
  if (
    version !== 1 &&
    version !== 2 &&
    version !== 3 &&
    version !== 4 &&
    version !== 5 &&
    version !== 6
  ) {
    return {
      ok: false,
      error: `Unsupported schemaVersion "${String(version)}" (expected 1, 2, 3, 4, 5, or 6).`,
    };
  }
  if (typeof parsed['exportedAt'] !== 'string') {
    return { ok: false, error: 'Missing or invalid exportedAt timestamp.' };
  }

  if (parsed['printPresets'] !== undefined && !isArray(parsed['printPresets'])) {
    return { ok: false, error: 'Invalid "printPresets" field (expected an array).' };
  }
  if (parsed['printPresets'] === undefined) {
    parsed['printPresets'] = [];
  }
  if (parsed['scheduleLayouts'] !== undefined && !isArray(parsed['scheduleLayouts'])) {
    return { ok: false, error: 'Invalid "scheduleLayouts" field (expected an array).' };
  }
  if (parsed['scheduleLayouts'] === undefined) {
    parsed['scheduleLayouts'] = [];
  }
  if (parsed['unitsOfMeasure'] !== undefined && !isArray(parsed['unitsOfMeasure'])) {
    return { ok: false, error: 'Invalid "unitsOfMeasure" field (expected an array).' };
  }

  const projects = parsed['projects'];
  if (!isArray(projects) || projects.length === 0) {
    return { ok: false, error: 'Backup contains no projects to restore.' };
  }

  const requiredArrayKeys = [
    'calendars',
    'wbsNodes',
    'activities',
    'dependencies',
    'resources',
    'assignments',
    'exchangeRates',
    'baselines',
    'baselineActivities',
    'baselineAssignments',
  ] as const;

  for (let i = 0; i < projects.length; i++) {
    const bundle = projects[i];
    if (!isObject(bundle)) {
      return { ok: false, error: `Project bundle #${i + 1} is not an object.` };
    }
    const proj = bundle['project'];
    if (
      !isObject(proj) ||
      typeof proj['id'] !== 'string' ||
      typeof proj['name'] !== 'string' ||
      typeof proj['startDate'] !== 'string' ||
      typeof proj['dataDate'] !== 'string' ||
      typeof proj['baseCurrency'] !== 'string'
    ) {
      return { ok: false, error: `Project bundle #${i + 1} has invalid project metadata.` };
    }

    for (const key of requiredArrayKeys) {
      if (!isArray(bundle[key])) {
        return { ok: false, error: `Project bundle #${i + 1} is missing array "${key}".` };
      }
    }

    if ((bundle['calendars'] as unknown[]).length === 0) {
      return { ok: false, error: `Project bundle #${i + 1} must contain at least one WorkCalendar.` };
    }

    if (
      (version === 2 || version === 3 || version === 4 || version === 5 || version === 6) &&
      !isArray(bundle['delayEvents'])
    ) {
      return {
        ok: false,
        error: `Project bundle #${i + 1} is missing array "delayEvents" for schema v${version}.`,
      };
    }

    // Backward-compatible migration for v1/v2/v3/v4/v5 backups
    if (bundle['delayEvents'] === undefined) {
      bundle['delayEvents'] = [];
    }
    if (bundle['activityCodeTypes'] === undefined) {
      bundle['activityCodeTypes'] = [];
    }
    if (bundle['activityCodeValues'] === undefined) {
      bundle['activityCodeValues'] = [];
    }
    if (bundle['financialPeriods'] === undefined) {
      bundle['financialPeriods'] = [];
    }
    if (bundle['periodSnapshots'] === undefined) {
      bundle['periodSnapshots'] = [];
    }
    if (bundle['activitySteps'] === undefined) {
      bundle['activitySteps'] = [];
    }
    for (const act of bundle['activities'] as Array<Record<string, unknown>>) {
      if (act && act['priority'] === undefined) act['priority'] = 0;
    }
  }

  return { ok: true, envelope: parsed as unknown as JsonBackupEnvelope };
}

export function cloneProjectBundle(bundle: ProjectBundle): ProjectBundle {
  return structuredClone(bundle);
}
