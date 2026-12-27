import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { buildBaselineFromXerPreview } from '@/engine/baselineFromXer';
import { computeSchedule } from '@/engine/cpm';
import { exportXer } from '@/engine/xerParser';

describe('Import Baseline from External .XER (v2.8)', () => {
  it('matches activities by activityCode, reports unmatched codes, and never mutates active schedule', () => {
    const active = buildSeedProjectBundle();
    const activeSchedBefore = computeSchedule(active);
    expect(activeSchedBefore.ok).toBe(true);
    if (!activeSchedBefore.ok) return;

    // Build a modified XER baseline (remove A1020, lengthen A3020 by +5d, add extra task X9999)
    const xerBundle = structuredClone(active);
    xerBundle.activities = xerBundle.activities
      .filter((a) => a.activityCode !== 'A1020')
      .map((a) => (a.activityCode === 'A3020' ? { ...a, durationDays: a.durationDays + 5 } : a));
    xerBundle.activities.push({
      ...xerBundle.activities[0]!,
      id: 'extra-x',
      activityCode: 'X9999',
      name: 'Extra XER Activity',
      nameAr: 'نشاط إضافي',
      nodeType: 'task',
      durationDays: 5,
    });
    const xerText = exportXer(xerBundle, computeSchedule(xerBundle) as never);

    const res = buildBaselineFromXerPreview({
      xerText,
      fileName: 'Contract-BL0.xer',
      activeProject: active.project,
      activeActivities: active.activities,
      activeExchangeRates: active.exchangeRates,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const p = res.preview;
    expect(p.baselineName).toBe('Contract-BL0');
    expect(p.matchedCount).toBe(active.activities.length - 1);
    expect(p.unmatchedInCurrentCodes).toEqual(['A1020']);
    expect(p.unmatchedInXerCodes).toEqual(['X9999']);
    expect(p.baselineTotalCost).toBeGreaterThan(0);
    // Active bundle & dates remain completely untouched
    expect(active.activities.find((a) => a.activityCode === 'A3020')?.durationDays).toBe(10);
  });

  it('rejects malformed XER text cleanly', () => {
    const active = buildSeedProjectBundle();
    const bad = buildBaselineFromXerPreview({
      xerText: 'not an xer file',
      activeProject: active.project,
      activeActivities: active.activities,
      activeExchangeRates: active.exchangeRates,
    });
    expect(bad.ok).toBe(false);
  });
});
