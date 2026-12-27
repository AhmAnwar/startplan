import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import {
  BACKUP_APP_ID,
  BACKUP_SCHEMA_VERSION,
  parseAndValidateJsonBackup,
  serializeJsonBackup,
} from '@/engine/exporters/jsonBackup';
import { createDefaultPrintPreset } from '@/engine/exporters/ganttPdfLayout';

describe('JSON Backup & Restore (v1/v2/v3/v4/v5 backward compatibility + v6 full round-trip)', () => {
  it('round-trips a full v6 ProjectBundle envelope preserving delayEvents, maxUnitsPerDay, printPresets, activityCodes, scheduleLayouts, financialPeriods, and activitySteps', () => {
    const seed = buildSeedProjectBundle();
    seed.financialPeriods = [
      {
        id: 'fp-t1',
        projectId: seed.project.id,
        name: 'IPC-01',
        startDate: '2026-01-01',
        endDate: '2026-01-25',
        cadence: 'monthly_cutoff',
        status: 'closed',
        storedAt: '2026-01-26T00:00:00.000Z',
        notes: 'Approved',
      },
    ];
    seed.periodSnapshots = [
      {
        periodId: 'fp-t1',
        projectId: seed.project.id,
        dataDateAtClose: '2026-01-25',
        baseCurrency: seed.project.baseCurrency,
        pvPeriod: 10000,
        evPeriod: 9000,
        acPeriod: 9500,
        pvCum: 10000,
        evCum: 9000,
        acCum: 9500,
        spiCum: 0.9,
        cpiCum: 0.947,
        activitySnapshots: [],
        resourceSnapshots: [],
      },
    ];
    const preset = { ...createDefaultPrintPreset('en'), id: 'p-test-1', name: 'Company A3' };
    const layout = {
      id: 'ly-test-1',
      name: 'Critical Civil',
      visibleColumns: ['activityCode', 'name', 'code:ct-disc'],
      columnWidths: { activityCode: 80, name: 220, 'code:ct-disc': 110 },
      groupBy: [{ field: 'code:ct-disc' as const, direction: 'asc' as const }],
      sortBy: [],
      filterConfig: { logic: 'AND' as const, rules: [], quickPreset: 'critical' as const },
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
    };
    const json = serializeJsonBackup([seed], [preset], [layout]);
    const parsed = parseAndValidateJsonBackup(json);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.envelope.app).toBe(BACKUP_APP_ID);
    expect(parsed.envelope.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(BACKUP_SCHEMA_VERSION).toBe(6);
    expect(parsed.envelope.projects[0]?.activitySteps?.length).toBe(seed.activitySteps?.length);
    expect(parsed.envelope.projects[0]?.activities.some((a) => a.nodeType === 'loe')).toBe(true);
    expect(parsed.envelope.projects[0]?.financialPeriods?.length).toBe(1);
    expect(parsed.envelope.projects[0]?.financialPeriods?.[0]?.notes).toBe('Approved');
    expect(parsed.envelope.projects[0]?.periodSnapshots?.length).toBe(1);
    expect(parsed.envelope.projects[0]?.periodSnapshots?.[0]?.acPeriod).toBe(9500);
    expect(parsed.envelope.projects.length).toBe(1);
    expect(parsed.envelope.printPresets?.length).toBe(1);
    expect(parsed.envelope.printPresets?.[0]?.name).toBe('Company A3');
    expect(parsed.envelope.scheduleLayouts?.length).toBe(1);
    expect(parsed.envelope.scheduleLayouts?.[0]?.name).toBe('Critical Civil');
    expect(parsed.envelope.projects[0]?.activityCodeTypes?.length).toBe(4);
    expect(parsed.envelope.projects[0]?.activityCodeValues?.length).toBeGreaterThanOrEqual(10);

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
    expect(parsed.envelope.printPresets).toEqual([]);
  });

  it('restores legacy v2 JSON backups cleanly with empty printPresets', () => {
    const seed = buildSeedProjectBundle();
    const v2Json = JSON.stringify({
      app: 'StartPlan',
      schemaVersion: 2,
      exportedAt: '2026-12-24T00:00:00.000Z',
      projects: [{ ...seed, delayEvents: [] }],
    });
    const parsed = parseAndValidateJsonBackup(v2Json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.envelope.printPresets).toEqual([]);
    expect(parsed.envelope.scheduleLayouts).toEqual([]);
  });

  it('restores legacy v3 JSON backups cleanly with empty activityCodes and scheduleLayouts', () => {
    const seed = buildSeedProjectBundle();
    const { activityCodeTypes: _t, activityCodeValues: _v, ...v3Bundle } = seed;
    const v3Json = JSON.stringify({
      app: 'StartPlan',
      schemaVersion: 3,
      exportedAt: '2026-12-24T00:00:00.000Z',
      projects: [{ ...v3Bundle, delayEvents: [] }],
      printPresets: [],
    });
    const parsed = parseAndValidateJsonBackup(v3Json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.envelope.projects[0]?.activityCodeTypes).toEqual([]);
    expect(parsed.envelope.projects[0]?.activityCodeValues).toEqual([]);
    expect(parsed.envelope.scheduleLayouts).toEqual([]);
  });

  it('restores legacy v4 JSON backups cleanly with empty financialPeriods and periodSnapshots', () => {
    const seed = buildSeedProjectBundle();
    const { financialPeriods: _fp, periodSnapshots: _ps, ...v4Bundle } = seed;
    const v4Json = JSON.stringify({
      app: 'StartPlan',
      schemaVersion: 4,
      exportedAt: '2026-12-27T00:00:00.000Z',
      projects: [{ ...v4Bundle, delayEvents: [] }],
      printPresets: [],
      scheduleLayouts: [],
    });
    const parsed = parseAndValidateJsonBackup(v4Json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.envelope.projects[0]?.financialPeriods).toEqual([]);
    expect(parsed.envelope.projects[0]?.periodSnapshots).toEqual([]);
  });

  it('restores legacy v5 JSON backups cleanly with empty activitySteps', () => {
    const seed = buildSeedProjectBundle();
    const { activitySteps: _as, ...v5Bundle } = seed;
    const v5Json = JSON.stringify({
      app: 'StartPlan',
      schemaVersion: 5,
      exportedAt: '2026-12-27T00:00:00.000Z',
      projects: [{ ...v5Bundle, delayEvents: [], financialPeriods: [], periodSnapshots: [] }],
      printPresets: [],
      scheduleLayouts: [],
    });
    const parsed = parseAndValidateJsonBackup(v5Json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.envelope.projects[0]?.activitySteps).toEqual([]);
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
