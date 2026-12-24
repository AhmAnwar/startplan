import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import {
  BACKUP_APP_ID,
  BACKUP_SCHEMA_VERSION,
  parseAndValidateJsonBackup,
  serializeJsonBackup,
} from '@/engine/exporters/jsonBackup';

describe('JSON Backup & Restore (v1 backward compatibility + v2 full round-trip)', () => {
  it('round-trips a full v2 ProjectBundle envelope preserving delayEvents and maxUnitsPerDay', () => {
    const seed = buildSeedProjectBundle();
    const json = serializeJsonBackup([seed]);
    const parsed = parseAndValidateJsonBackup(json);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.envelope.app).toBe(BACKUP_APP_ID);
    expect(parsed.envelope.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(BACKUP_SCHEMA_VERSION).toBe(2);
    expect(parsed.envelope.projects.length).toBe(1);

    const restored = parsed.envelope.projects[0]!;
    expect(restored.project.code).toBe(seed.project.code);
    expect(restored.wbsNodes.length).toBe(seed.wbsNodes.length);
    expect(restored.activities.length).toBe(seed.activities.length);
    expect(restored.dependencies.length).toBe(seed.dependencies.length);
    expect(restored.resources.length).toBe(seed.resources.length);
    expect(restored.assignments.length).toBe(seed.assignments.length);
    expect(restored.baselines.length).toBe(seed.baselines.length);
    expect(restored.baselineActivities.length).toBe(seed.baselineActivities.length);
    expect(restored.delayEvents?.length).toBe(seed.delayEvents?.length);

    // Verify maxUnitsPerDay preserved on material, labor, and equipment
    const rebar = restored.resources.find((r) => r.code === 'M-RBR')!;
    expect(rebar.maxUnitsPerDay).toBe(20);
    const mep = restored.resources.find((r) => r.code === 'L-MEP')!;
    expect(mep.maxUnitsPerDay).toBe(16);

    const s1 = computeSchedule(seed);
    const s2 = computeSchedule(restored);
    expect(s1.ok && s2.ok).toBe(true);
    if (s1.ok && s2.ok) {
      expect(s2.projectFinish).toBe(s1.projectFinish);
      expect(s2.projectDurationDays).toBe(s1.projectDurationDays);
    }
  });

  it('restores legacy v1 JSON backups cleanly with safe defaults', () => {
    const seed = buildSeedProjectBundle();
    const { delayEvents: _omit, ...v1Bundle } = seed;
    const v1Json = JSON.stringify({
      app: 'StartPlan',
      schemaVersion: 1,
      exportedAt: '2026-12-24T00:00:00.000Z',
      projects: [v1Bundle],
    });

    const parsed = parseAndValidateJsonBackup(v1Json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const restored = parsed.envelope.projects[0]!;
    expect(restored.delayEvents).toEqual([]);
    expect(restored.activities[0]?.priority).toBe(0);
  });

  it('rejects corrupted JSON, wrong app identifier, wrong schemaVersion, or missing calendars', () => {
    expect(parseAndValidateJsonBackup('{not valid json').ok).toBe(false);
    expect(parseAndValidateJsonBackup('[]').ok).toBe(false);
    expect(
      parseAndValidateJsonBackup(
        JSON.stringify({ app: 'OtherApp', schemaVersion: 2, exportedAt: '', projects: [] }),
      ).ok,
    ).toBe(false);
    expect(
      parseAndValidateJsonBackup(
        JSON.stringify({ app: 'StartPlan', schemaVersion: 99, exportedAt: '', projects: [] }),
      ).ok,
    ).toBe(false);
    expect(
      parseAndValidateJsonBackup(
        JSON.stringify({ app: 'StartPlan', schemaVersion: 2, exportedAt: '2026-01-01', projects: [] }),
      ).ok,
    ).toBe(false);

    const seed = buildSeedProjectBundle();
    const noCalendars = { ...seed, calendars: [] };
    const invalidRes = parseAndValidateJsonBackup(serializeJsonBackup([noCalendars]));
    expect(invalidRes.ok).toBe(false);
    if (!invalidRes.ok) {
      expect(invalidRes.error).toContain('WorkCalendar');
    }
  });
});
