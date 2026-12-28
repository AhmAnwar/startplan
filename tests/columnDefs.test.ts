import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import {
  WBS_COLUMN_DEFS,
  buildColumnConfigFromPreset,
  buildColumnFormatContext,
  formatActivityCell,
  formatWbsCell,
  getDefaultColumnConfig,
  normalizeColumnConfig,
} from '@/engine/columnDefs';

describe('WBS Column Registry & Pure Value Formatters (columnDefs.ts)', () => {
  it('defines all 34 P6-style columns with locked name column', () => {
    expect(WBS_COLUMN_DEFS.length).toBe(34);
    const nameDef = WBS_COLUMN_DEFS.find((d) => d.id === 'name');
    expect(nameDef?.locked).toBe(true);

    // Even if persisted state tries to hide `name`, normalization keeps it visible
    const normalized = normalizeColumnConfig([{ id: 'name', visible: false, width: 10 }]);
    const nameState = normalized.find((c) => c.id === 'name');
    expect(nameState?.visible).toBe(true);
    expect(nameState!.width).toBeGreaterThanOrEqual(nameDef!.minWidth);
  });

  it('builds valid presets and drops unknown ids on normalize', () => {
    const blPreset = buildColumnConfigFromPreset('baseline_variance');
    const visIds = blPreset.filter((c) => c.visible).map((c) => c.id);
    expect(visIds).toContain('baselineStart');
    expect(visIds).toContain('baselineFinish');
    expect(visIds).toContain('startVariance');
    expect(visIds).toContain('finishVariance');

    const cleaned = normalizeColumnConfig([
      { id: 'bogus_col', visible: true, width: 100 },
      { id: 'activityCode', visible: true, width: 90 },
    ]);
    expect(cleaned.some((c) => (c.id as string) === 'bogus_col')).toBe(false);
    expect(cleaned.length).toBe(WBS_COLUMN_DEFS.length);
  });

  it('formats baseline dates, working-day variances, cost variance, and preds/succs accurately', () => {
    const bundle = buildSeedProjectBundle();
    const targetAct = bundle.activities.find((a) => a.activityCode === 'A3030')!;
    const schedBefore = computeSchedule(bundle);
    expect(schedBefore.ok).toBe(true);
    if (!schedBefore.ok) return;

    // Make activity 5 days longer and +1000 cost relative to baseline snapshot
    const blSnap = bundle.baselineActivities.find(
      (b) => b.baselineId === bundle.project.activeBaselineId && b.activityId === targetAct.id,
    )!;
    const modifiedAct = {
      ...targetAct,
      durationDays: blSnap.durationDays + 5,
      fixedCost: targetAct.fixedCost + 1000,
    };
    const nextBundle = {
      ...bundle,
      activities: bundle.activities.map((a) => (a.id === targetAct.id ? modifiedAct : a)),
    };
    const schedAfter = computeSchedule(nextBundle);
    expect(schedAfter.ok).toBe(true);
    if (!schedAfter.ok) return;

    const ctxEn = buildColumnFormatContext({
      locale: 'en',
      baseCurrency: nextBundle.project.baseCurrency,
      defaultCalendarId: nextBundle.project.defaultCalendarId,
      calendars: nextBundle.calendars,
      wbsNodes: nextBundle.wbsNodes,
      activities: nextBundle.activities,
      dependencies: nextBundle.dependencies,
      baselineActivities: nextBundle.baselineActivities,
      activeBaselineId: nextBundle.project.activeBaselineId,
      scheduledActivities: schedAfter.activities,
    });

    const scheduled = schedAfter.activities[targetAct.id]!;
    expect(formatActivityCell('baselineStart', modifiedAct, scheduled, ctxEn).text).toBe(blSnap.startDate);
    expect(formatActivityCell('baselineFinish', modifiedAct, scheduled, ctxEn).text).toBe(blSnap.finishDate);

    const durVar = formatActivityCell('durationVariance', modifiedAct, scheduled, ctxEn);
    expect(durVar.text).toBe('+5d');
    expect(durVar.tone).toBe('negative');

    const finVar = formatActivityCell('finishVariance', modifiedAct, scheduled, ctxEn);
    expect(finVar.numericValue).toBeGreaterThan(0);
    expect(finVar.tone).toBe('negative');

    const startVar = formatActivityCell('startVariance', modifiedAct, scheduled, ctxEn);
    expect(startVar.numericValue).toBe(1);
    expect(startVar.tone).toBe('negative');

    // Verify a completed activity matches its actual start/finish in `start`/`finish` columns
    const completedAct = nextBundle.activities.find((a) => a.activityCode === 'A2010')!;
    const completedSched = schedAfter.activities[completedAct.id]!;
    expect(formatActivityCell('start', completedAct, completedSched, ctxEn).text).toBe(completedAct.actualStart);
    expect(formatActivityCell('finish', completedAct, completedSched, ctxEn).text).toBe(completedAct.actualFinish);

    const costVar = formatActivityCell('costVariance', modifiedAct, scheduled, ctxEn);
    expect(costVar.numericValue).toBeLessThan(0);
    expect(costVar.tone).toBe('negative');

    const preds = formatActivityCell('predecessors', modifiedAct, scheduled, ctxEn);
    const succs = formatActivityCell('successors', modifiedAct, scheduled, ctxEn);
    expect(preds.text).not.toBe('');
    expect(succs.text).not.toBe('');

    // Arabic locale formatting check
    const ctxAr = { ...ctxEn, locale: 'ar' as const };
    expect(formatActivityCell('durationVariance', modifiedAct, scheduled, ctxAr).text).toBe('+5ي');
    const rootWbs = nextBundle.wbsNodes[0]!;
    expect(formatWbsCell('name', rootWbs, schedAfter.wbsRollups[rootWbs.id], ctxAr).text).toBe(
      rootWbs.nameAr,
    );
    expect(getDefaultColumnConfig().filter((c) => c.visible).map((c) => c.id)).toContain('name');

    // Verify full P6 WBS rollup formatting (AS, AF, BL START/FIN, VAR S/F, status)
    const wbs2 = nextBundle.wbsNodes.find((w) => w.id === 'wbs-2')!;
    const wbs2Roll = schedAfter.wbsRollups['wbs-2']!;
    expect(formatWbsCell('actualStart', wbs2, wbs2Roll, ctxEn).text).toBe(wbs2Roll.actualStart);
    expect(formatWbsCell('actualFinish', wbs2, wbs2Roll, ctxEn).text).toBe(wbs2Roll.actualFinish);
    expect(formatWbsCell('status', wbs2, wbs2Roll, ctxEn).text).toBe('Completed');

    const wbs3 = nextBundle.wbsNodes.find((w) => w.id === 'wbs-3')!;
    const wbs3Roll = schedAfter.wbsRollups['wbs-3']!;
    expect(formatWbsCell('actualStart', wbs3, wbs3Roll, ctxEn).text).toBe(wbs3Roll.actualStart);
    expect(formatWbsCell('actualFinish', wbs3, wbs3Roll, ctxEn).text).toBe('—'); // incomplete WBS has no AF
    expect(formatWbsCell('status', wbs3, wbs3Roll, ctxEn).text).toBe('In Progress');
    expect(formatWbsCell('baselineStart', wbs3, wbs3Roll, ctxEn).text).not.toBe('—');
    expect(formatWbsCell('baselineFinish', wbs3, wbs3Roll, ctxEn).text).not.toBe('—');
    expect(formatWbsCell('finishVariance', wbs3, wbs3Roll, ctxEn).numericValue).toBeGreaterThan(0);
  });
});
