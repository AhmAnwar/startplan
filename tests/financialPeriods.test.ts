import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import { computeEvm } from '@/engine/evm';
import {
  buildSplicedEvmSeries,
  detectPeriodReconciliationWarnings,
  generateFinancialPeriods,
  storePeriodPerformance,
} from '@/engine/financialPeriods';
import { exportPeriodPerformanceExcel } from '@/engine/exporters/periodPerformanceExporter';
import type { EvmReport } from '@/types/evm';
import type { FinancialPeriod } from '@/types/financialPeriods';

function makeSyntheticEvm(params: {
  ac: number;
  ev: number;
  pv: number;
  actId: string;
  actCode: string;
  actAc: number;
  actEv: number;
}): EvmReport {
  return {
    kpis: {
      dataDate: '2026-04-30',
      evBasis: 'physical',
      eacFormula: 'cpi',
      tcpiBasis: 'bac',
      baselineActive: true,
      bac: 500_000,
      pv: params.pv,
      ev: params.ev,
      ac: params.ac,
      sv: params.ev - params.pv,
      cv: params.ev - params.ac,
      svPercent: null,
      cvPercent: null,
      spi: params.pv > 0 ? params.ev / params.pv : null,
      cpi: params.ac > 0 ? params.ev / params.ac : null,
      eac: null,
      etc: null,
      vac: null,
      tcpiBac: null,
      tcpiEac: null,
      tcpi: null,
      percentScheduled: null,
      percentComplete: null,
      percentSpent: null,
    },
    series: [
      {
        periodKey: '2026-01',
        label: 'Jan 26',
        startDate: '2026-01-01',
        endDate: '2026-01-31',
        periodicPv: 100_000,
        periodicEv: params.ev,
        periodicAc: params.ac,
        cumulativePv: 100_000,
        cumulativeEv: params.ev,
        cumulativeAc: params.ac,
        projectedEac: null,
        isFuture: false,
      },
      {
        periodKey: '2026-02',
        label: 'Feb 26',
        startDate: '2026-02-01',
        endDate: '2026-02-28',
        periodicPv: 150_000,
        periodicEv: 0,
        periodicAc: 0,
        cumulativePv: 250_000,
        cumulativeEv: params.ev,
        cumulativeAc: params.ac,
        projectedEac: null,
        isFuture: false,
      },
    ],
    activities: [
      {
        activityId: params.actId,
        activityCode: params.actCode,
        name: 'Foundation Works',
        nameAr: 'أعمال الأساسات',
        bac: 500_000,
        pv: params.pv,
        ev: params.actEv,
        ac: params.actAc,
        sv: params.actEv - params.pv,
        cv: params.actEv - params.actAc,
        spi: null,
        cpi: null,
        eac: null,
        etc: null,
        vac: null,
        tcpiBac: null,
        tcpiEac: null,
        tcpi: null,
        isCompleted: false,
        percentComplete: Math.round((params.actEv / 500_000) * 100),
      },
    ],
  };
}

describe('Financial Periods & Store Period Performance (v2.5)', () => {
  it('generates calendar_monthly, monthly_cutoff (day 25), weekly, and rejects overlapping custom periods', () => {
    const cm = generateFinancialPeriods({
      projectId: 'p1',
      startDate: '2026-01-10',
      endDate: '2026-03-15',
      cadence: 'calendar_monthly',
    });
    expect(cm.ok).toBe(true);
    if (cm.ok) {
      expect(cm.periods.length).toBe(3);
      expect(cm.periods[0]?.startDate).toBe('2026-01-01');
      expect(cm.periods[0]?.endDate).toBe('2026-01-31');
      expect(cm.periods[1]?.startDate).toBe('2026-02-01');
      expect(cm.periods[1]?.endDate).toBe('2026-02-28');
    }

    const mc = generateFinancialPeriods({
      projectId: 'p1',
      startDate: '2026-01-05',
      endDate: '2026-03-20',
      cadence: 'monthly_cutoff',
      cutoffDay: 25,
    });
    expect(mc.ok).toBe(true);
    if (mc.ok) {
      expect(mc.periods[0]?.startDate).toBe('2025-12-26');
      expect(mc.periods[0]?.endDate).toBe('2026-01-25');
      expect(mc.periods[1]?.startDate).toBe('2026-01-26');
      expect(mc.periods[1]?.endDate).toBe('2026-02-25');
      expect(mc.periods[2]?.startDate).toBe('2026-02-26');
      expect(mc.periods[2]?.endDate).toBe('2026-03-25');
    }

    const wk = generateFinancialPeriods({
      projectId: 'p1',
      startDate: '2026-01-01',
      endDate: '2026-01-15',
      cadence: 'weekly',
    });
    expect(wk.ok).toBe(true);
    if (wk.ok) {
      expect(wk.periods.length).toBe(3);
      expect(wk.periods[0]?.endDate).toBe('2026-01-07');
    }

    const existing: FinancialPeriod[] = cm.ok ? cm.periods : [];
    const overlap = generateFinancialPeriods({
      projectId: 'p1',
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      cadence: 'custom',
      existingPeriods: existing,
      customPeriod: { name: 'Bad', startDate: '2026-02-10', endDate: '2026-02-20' },
    });
    expect(overlap.ok).toBe(false);

    const validCustom = generateFinancialPeriods({
      projectId: 'p1',
      startDate: '2026-01-01',
      endDate: '2026-06-30',
      cadence: 'custom',
      existingPeriods: existing,
      customPeriod: { name: 'IPC-Apr', startDate: '2026-04-01', endDate: '2026-04-30' },
    });
    expect(validCustom.ok).toBe(true);
  });

  it('computes exact P6 period deltas (P1=100k, P2 live=250k -> P2 delta=150k) without mutating P1', () => {
    const bundle = buildSeedProjectBundle();
    const act = bundle.activities[0]!;
    const p1: FinancialPeriod = {
      id: 'fp-1',
      projectId: bundle.project.id,
      name: 'Jan 2026',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      cadence: 'calendar_monthly',
      status: 'open',
    };
    const p2: FinancialPeriod = {
      id: 'fp-2',
      projectId: bundle.project.id,
      name: 'Feb 2026',
      startDate: '2026-02-01',
      endDate: '2026-02-28',
      cadence: 'calendar_monthly',
      status: 'open',
    };

    const evm1 = makeSyntheticEvm({
      ac: 100_000,
      ev: 80_000,
      pv: 90_000,
      actId: act.id,
      actCode: act.activityCode,
      actAc: 100_000,
      actEv: 80_000,
    });
    const res1 = storePeriodPerformance({
      period: p1,
      bundle,
      evmReport: evm1,
      existingPeriods: [p1, p2],
      existingSnapshots: [],
      notes: 'IPC #01',
    });
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;

    expect(res1.updatedPeriod.status).toBe('closed');
    expect(res1.updatedPeriod.notes).toBe('IPC #01');
    expect(res1.snapshot.acPeriod).toBe(100_000);
    expect(res1.snapshot.evPeriod).toBe(80_000);

    // Block out-of-order close if p1 were open
    const outOfOrder = storePeriodPerformance({
      period: p2,
      bundle,
      evmReport: evm1,
      existingPeriods: [p1, p2],
      existingSnapshots: [],
    });
    expect(outOfOrder.ok).toBe(false);
    if (!outOfOrder.ok) expect(outOfOrder.reason).toBe('earlier_open');

    // Now close P2 when live cumulative reaches 250k AC / 200k EV
    const evm2 = makeSyntheticEvm({
      ac: 250_000,
      ev: 200_000,
      pv: 240_000,
      actId: act.id,
      actCode: act.activityCode,
      actAc: 250_000,
      actEv: 200_000,
    });
    const res2 = storePeriodPerformance({
      period: p2,
      bundle,
      evmReport: evm2,
      existingPeriods: [res1.updatedPeriod, p2],
      existingSnapshots: [res1.snapshot],
      notes: 'IPC #02',
    });
    expect(res2.ok).toBe(true);
    if (!res2.ok) return;

    expect(res2.snapshot.acPeriod).toBe(150_000);
    expect(res2.snapshot.evPeriod).toBe(120_000);
    expect(res2.snapshot.acCum).toBe(250_000);
    expect(res2.snapshot.activitySnapshots[0]?.acThisPeriod).toBe(150_000);
    // P1 snapshot stays untouched
    expect(res1.snapshot.acPeriod).toBe(100_000);
    expect(res1.snapshot.acCum).toBe(100_000);

    // Splice locked P1 into a mutated live series where live Jan AC was changed to 999k
    const mutatedLive = makeSyntheticEvm({
      ac: 999_000,
      ev: 400_000,
      pv: 250_000,
      actId: act.id,
      actCode: act.activityCode,
      actAc: 999_000,
      actEv: 400_000,
    });
    const spliced = buildSplicedEvmSeries({
      liveSeries: mutatedLive.series,
      closedPeriods: [res1.updatedPeriod],
      snapshots: [res1.snapshot],
    });
    expect(spliced[0]?.periodicAc).toBe(100_000);
    expect(spliced[0]?.cumulativeAc).toBe(100_000);
    expect(spliced[0]?.periodicEv).toBe(80_000);
    expect(spliced[0]?.cumulativeEv).toBe(80_000);
  });

  it('detects reconciliation warnings when live cumulative drops below stored closed total', () => {
    const bundle = buildSeedProjectBundle();
    const act = bundle.activities[0]!;
    const p1: FinancialPeriod = {
      id: 'fp-rec',
      projectId: bundle.project.id,
      name: 'Jan 2026',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      cadence: 'calendar_monthly',
      status: 'open',
    };
    const highEvm = makeSyntheticEvm({
      ac: 200_000,
      ev: 180_000,
      pv: 150_000,
      actId: act.id,
      actCode: act.activityCode,
      actAc: 200_000,
      actEv: 180_000,
    });
    const res = storePeriodPerformance({
      period: p1,
      bundle,
      evmReport: highEvm,
      existingPeriods: [p1],
      existingSnapshots: [],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const loweredEvm = makeSyntheticEvm({
      ac: 120_000,
      ev: 100_000,
      pv: 150_000,
      actId: act.id,
      actCode: act.activityCode,
      actAc: 120_000,
      actEv: 100_000,
    });
    const warnings = detectPeriodReconciliationWarnings({
      evmReport: loweredEvm,
      closedPeriods: [res.updatedPeriod],
      snapshots: [res.snapshot],
    });
    expect(warnings.some((w) => w.scope === 'project' && w.metric === 'ac')).toBe(true);
    expect(warnings.some((w) => w.scope === 'project' && w.metric === 'ev')).toBe(true);
    expect(warnings.some((w) => w.scope === 'activity' && w.activityCode === act.activityCode)).toBe(true);
  });

  it('exports 3-sheet Excel workbook from seed project snapshots', () => {
    const bundle = buildSeedProjectBundle();
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;
    const evm = computeEvm({
      project: bundle.project,
      calendars: bundle.calendars,
      activities: bundle.activities,
      schedule: sched,
      baselineActivities: bundle.baselineActivities,
    });
    const p1: FinancialPeriod = {
      id: 'fp-seed-1',
      projectId: bundle.project.id,
      name: 'IPC-01',
      startDate: '2026-01-01',
      endDate: '2026-01-25',
      cadence: 'monthly_cutoff',
      status: 'open',
    };
    const res = storePeriodPerformance({
      period: p1,
      bundle,
      evmReport: evm,
      existingPeriods: [p1],
      existingSnapshots: [],
      notes: 'Seed IPC #01',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const bytes = exportPeriodPerformanceExcel(
      [res.updatedPeriod],
      [res.snapshot],
      bundle.project.baseCurrency,
      'en',
    );
    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toEqual(['Periods Summary', 'Activity Deltas', 'Resource Deltas']);
  });
});
