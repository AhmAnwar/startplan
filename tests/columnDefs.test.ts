import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import {
  WBS_COLUMN_DEFS,
  WBS_COLUMN_GROUP_ORDER,
  WBS_COLUMN_PRESETS,
  buildColumnConfigFromPreset,
  buildColumnFormatContext,
  clampColumnOverride,
  formatActivityCell,
  formatWbsCell,
  getColumnDef,
  getDefaultColumnConfig,
  normalizeColumnConfig,
  resolveColumnAlign,
  resolveColumnHeaderLabel,
  resolveColumnWidth,
} from '@/engine/columnDefs';

describe('WBS Column Registry & Pure Value Formatters (columnDefs.ts — v4.1)', () => {
  it('defines 60+ (79) static P6 columns across 10 categories with locked name column', () => {
    expect(WBS_COLUMN_DEFS.length).toBeGreaterThanOrEqual(60);
    expect(WBS_COLUMN_DEFS.length).toBe(79);
    expect(WBS_COLUMN_GROUP_ORDER.length).toBeGreaterThanOrEqual(10);
    expect(WBS_COLUMN_PRESETS.length).toBe(6);

    const nameDef = WBS_COLUMN_DEFS.find((d) => d.id === 'name');
    expect(nameDef?.locked).toBe(true);

    // Even if persisted state tries to hide `name`, normalization keeps it visible
    const normalized = normalizeColumnConfig([{ id: 'name', visible: false, width: 10 }]);
    const nameState = normalized.find((c) => c.id === 'name');
    expect(nameState?.visible).toBe(true);
    expect(nameState!.width).toBeGreaterThanOrEqual(40);
  });

  it('supports dynamic Activity Codes (ac:*) & legacy (code:*) and ColumnOverride clamping', () => {
    const codeTypes = [
      { id: 'phase', projectId: 'p1', name: 'Phase', nameAr: 'المرحلة', order: 1 },
    ];
    const dynDef = getColumnDef('ac:phase', codeTypes);
    expect(dynDef?.labelEn).toBe('Phase');
    expect(getColumnDef('code:phase', codeTypes)?.labelEn).toBe('Phase');

    // Backward-compatible loading adds ac:phase when missing
    const loaded = normalizeColumnConfig(
      [
        {
          id: 'activityCode',
          visible: true,
          width: 110,
          override: { customTitle: '  Task Code  ', widthPx: 999, align: 'center' },
        },
      ],
      codeTypes,
    );
    expect(loaded.some((c) => c.id === 'ac:phase')).toBe(true);

    const actCodeState = loaded.find((c) => c.id === 'activityCode')!;
    const actCodeDef = getColumnDef('activityCode', codeTypes)!;
    expect(resolveColumnHeaderLabel(actCodeState, actCodeDef, 'en')).toBe('Task Code');
    expect(resolveColumnWidth(actCodeState, actCodeDef)).toBe(420); // clamped max
    expect(resolveColumnAlign(actCodeState, actCodeDef)).toBe('center');
    expect(clampColumnOverride({ widthPx: 5 })?.widthPx).toBe(40); // clamped min
    expect(clampColumnOverride({ customTitle: '   ' })).toBeUndefined();

    // v4.3.1: Per-column max width caps (900px for Activity Name, 600px for Lists, 420px default)
    expect(clampColumnOverride({ widthPx: 750 }, 'name')?.widthPx).toBe(750);
    expect(clampColumnOverride({ widthPx: 1500 }, 'name')?.widthPx).toBe(900);
    expect(clampColumnOverride({ widthPx: 550 }, 'predecessors')?.widthPx).toBe(550);
    expect(clampColumnOverride({ widthPx: 900 }, 'predecessors')?.widthPx).toBe(600);
    expect(clampColumnOverride({ widthPx: 900 }, 'duration')?.widthPx).toBe(420);
    expect(clampColumnOverride({ widthPx: -50 }, 'name')?.widthPx).toBe(40);
    expect(clampColumnOverride({ widthPx: Number.NaN }, 'name')).toBeUndefined();

    // v4.1.1: Default labels MUST be full unambiguous Primavera P6 names (no short codes)
    const fullNameChecks: Array<[string, string]> = [
      ['duration', 'Original Duration'],
      ['totalFloat', 'Total Float'],
      ['baselineFinish', 'Baseline Finish'],
      ['startVariance', 'Start Variance'],
      ['finishVariance', 'Finish Variance'],
      ['durationVariance', 'Duration Variance'],
      ['calendar', 'Calendar'],
      ['constraintDate', 'Constraint Date'],
      ['physicalPercent', 'Physical % Complete'],
    ];
    for (const [id, expected] of fullNameChecks) {
      const def = getColumnDef(id as 'duration', codeTypes)!;
      expect(resolveColumnHeaderLabel({ id: def.id, visible: true, width: def.defaultWidth }, def, 'en')).toBe(expected);
    }
    // Every static column must have a non-empty full Arabic label
    for (const def of WBS_COLUMN_DEFS) {
      expect(def.labelAr.trim().length).toBeGreaterThan(0);
    }
  });

  it('formats Number of Activities, Costs, Units, EVM, Expected/Suspend/Resume, and Lists without NaN', () => {
    const bundle = buildSeedProjectBundle();
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const act = {
      ...bundle.activities[0]!,
      expectedFinish: '2026-06-15',
      suspendDate: '2026-06-01',
      resumeDate: '2026-06-05',
      expenses: [
        { id: 'e1', name: 'Permit', category: 'permits' as const, budgetedCost: 2500, actualCost: 1000, remainingCost: 1500 },
      ],
    };
    const ctx = buildColumnFormatContext({
      locale: 'en',
      baseCurrency: bundle.project.baseCurrency,
      defaultCalendarId: bundle.project.defaultCalendarId,
      dataDate: bundle.project.dataDate,
      calendars: bundle.calendars,
      wbsNodes: bundle.wbsNodes,
      activities: [act, ...bundle.activities.slice(1)],
      dependencies: bundle.dependencies,
      baselineActivities: bundle.baselineActivities,
      activeBaselineId: bundle.project.activeBaselineId,
      scheduledActivities: sched.activities,
      resources: bundle.resources,
      assignments: bundle.assignments,
      exchangeRates: bundle.exchangeRates,
      activitySteps: bundle.activitySteps,
      codeValues: bundle.activityCodeValues,
    });
    const sa = sched.activities[act.id]!;

    expect(formatActivityCell('activityCount', act, sa, ctx).text).toBe('1');
    expect(formatActivityCell('expectedFinish', act, sa, ctx).text).toBe('2026-06-15');
    expect(formatActivityCell('suspendDate', act, sa, ctx).text).toBe('2026-06-01');
    expect(formatActivityCell('resumeDate', act, sa, ctx).text).toBe('2026-06-05');
    expect(formatActivityCell('expensesCount', act, sa, ctx).text).toBe('1');

    const checkCols = [
      'budgetedLaborCost', 'budgetedEquipmentCost', 'budgetedMaterialCost', 'budgetedExpenseCost',
      'atCompleteCost', 'budgetedLaborUnits', 'actualLaborUnits', 'remainingLaborUnits',
      'atCompleteLaborUnits', 'budgetedNonlaborUnits', 'actualNonlaborUnits',
      'remainingNonlaborUnits', 'atCompleteNonlaborUnits',
      'evmPv', 'evmEv', 'evmAc', 'evmSv', 'evmCv', 'evmSpi', 'evmCpi',
      'evmBac', 'evmEac', 'evmEtc', 'evmVac', 'evmTcpi',
      'resourcesList', 'stepsPercent', 'stepsCount',
    ] as const;
    for (const cid of checkCols) {
      const cell = formatActivityCell(cid, act, sa, ctx);
      expect(cell.text).not.toContain('NaN');
      expect(cell.text).not.toContain('Infinity');
    }

    const root = bundle.wbsNodes[0]!;
    const rootRoll = sched.wbsRollups[root.id]!;
    expect(formatWbsCell('activityCount', root, rootRoll, ctx).numericValue).toBeGreaterThan(0);
    expect(formatWbsCell('evmBac', root, rootRoll, ctx).text).not.toContain('NaN');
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
