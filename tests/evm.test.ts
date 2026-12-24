import { describe, expect, it } from 'vitest';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import { computeSchedule } from '@/engine/cpm';
import { createRateMap, toBaseCurrency } from '@/engine/currency';
import { computeEvm } from '@/engine/evm';
import { buildSeedProjectBundle } from '@/db/seed';
import type { Activity, ExchangeRate, Project, Resource, ResourceAssignment, WorkCalendar } from '@/types/domain';

const MENA_CAL: WorkCalendar = {
  id: 'cal-mena',
  projectId: 'p1',
  name: 'MENA',
  nameAr: 'الشرق الأوسط',
  workingDays: [...CALENDAR_PRESETS.MENA_5DAY],
  hoursPerDay: 8,
  holidays: [],
  isDefault: true,
};

const FX: ExchangeRate[] = [
  { id: 'fx-usd', projectId: 'p1', currencyCode: 'USD', rateToBase: 1, updatedAt: '' },
  { id: 'fx-eur', projectId: 'p1', currencyCode: 'EUR', rateToBase: 1.1, updatedAt: '' },
  { id: 'fx-egp', projectId: 'p1', currencyCode: 'EGP', rateToBase: 0.02, updatedAt: '' },
];

describe('Multi-Currency Engine', () => {
  it('converts foreign currencies accurately to Base Currency', () => {
    const rateMap = createRateMap('USD', FX);
    expect(toBaseCurrency(1000, 'USD', 'USD', rateMap)).toBeCloseTo(1000, 4);
    expect(toBaseCurrency(1000, 'EUR', 'USD', rateMap)).toBeCloseTo(1100, 4);
    expect(toBaseCurrency(50000, 'EGP', 'USD', rateMap)).toBeCloseTo(1000, 4);
    expect(() => toBaseCurrency(100, 'GBP', 'USD', rateMap)).toThrow(/GBP/);
  });
});

describe('EVM Engine — Exact Formula Verification', () => {
  it('computes exact BAC, PV, EV, AC, SV, CV, SPI, CPI, EAC, ETC, VAC, and TCPI for a known Data Date', () => {
    /*
     * Single 10-working-day activity starting Sun 2026-01-04 (Sun..Thu x2 -> finishes Thu 2026-01-15)
     * Planned Resource: 100 units @ $100 USD = $10,000
     * Fixed Cost: 10,000 EUR @ 1.1 = $11,000
     * Total BAC = $21,000? Let's keep super round numbers:
     *   Resource: 100 units @ $100 = $10,000 USD
     *   Data Date: 2026-01-08 (end of day 5 of 10 working days -> PV = 50% of $10,000 = $5,000!)
     *   Physical % Complete: 40% -> EV = $4,000
     *   Actual Cost (AC): 50 actual units @ $100 = $5,000
     *
     * Expected:
     *   BAC = 10,000
     *   PV  = 5,000
     *   EV  = 4,000
     *   AC  = 5,000
     *   SV  = 4,000 - 5,000 = -1,000
     *   CV  = 4,000 - 5,000 = -1,000
     *   SPI = 4,000 / 5,000 = 0.80
     *   CPI = 4,000 / 5,000 = 0.80
     *   EAC (cpi)      = 10,000 / 0.80 = 12,500
     *   EAC (atypical) = 5,000 + (10,000 - 4,000) = 11,000
     *   EAC (combined) = 5,000 + (10,000 - 4,000) / (0.8 * 0.8) = 5,000 + 9,375 = 14,375
     *   ETC (cpi)      = 12,500 - 5,000 = 7,500
     *   VAC (cpi)      = 10,000 - 12,500 = -2,500
     *   TCPI (BAC)     = (10,000 - 4,000) / (10,000 - 5,000) = 1.20
     *   TCPI (EAC cpi) = (10,000 - 4,000) / (12,500 - 5,000) = 0.80
     */
    const project: Project = {
      id: 'p1',
      code: 'EVM-1',
      name: 'EVM Test',
      nameAr: 'اختبار EVM',
      startDate: '2026-01-04',
      dataDate: '2026-01-08',
      defaultCalendarId: 'cal-mena',
      baseCurrency: 'USD',
      activeBaselineId: null,
      eacFormula: 'cpi',
      evBasis: 'physical',
      lagCalendarMode: 'predecessor',
      createdAt: '',
      updatedAt: '',
    };

    const resources: Resource[] = [
      { id: 'r1', projectId: 'p1', code: 'L1', name: 'Labor', nameAr: 'عمالة', type: 'labor', rateUnit: 'unit', unitLabel: 'hr', standardRate: 100, currency: 'USD' },
    ];
    const activities: Activity[] = [
      {
        id: 'a1',
        projectId: 'p1',
        wbsId: 'w1',
        activityCode: 'A1010',
        name: 'Structure',
        nameAr: 'هيكل',
        nodeType: 'task',
        durationDays: 10,
        calendarId: null,
        durationPercentComplete: 50,
        physicalPercentComplete: 40,
        actualStart: '2026-01-04',
        fixedCost: 0,
        fixedCostCurrency: 'USD',
        actualFixedCost: 0,
        constraintType: 'ASAP',
        sortOrder: 1,
      },
    ];
    const assignments: ResourceAssignment[] = [
      { id: 'asg1', projectId: 'p1', activityId: 'a1', resourceId: 'r1', plannedUnits: 100, actualUnits: 50, remainingUnits: 50 },
    ];

    const sched = computeSchedule({
      project,
      calendars: [MENA_CAL],
      wbsNodes: [{ id: 'w1', projectId: 'p1', parentId: null, code: '1', name: 'Root', nameAr: 'جذر', sortOrder: 1, isCollapsed: false }],
      activities,
      dependencies: [],
      resources,
      assignments,
      exchangeRates: FX,
    });
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const cpiReport = computeEvm({
      project,
      calendars: [MENA_CAL],
      activities,
      schedule: sched,
      baselineActivities: [],
      eacFormula: 'cpi',
      evBasis: 'physical',
      granularity: 'week',
    });

    expect(cpiReport.kpis.bac).toBeCloseTo(10_000, 2);
    expect(cpiReport.kpis.pv).toBeCloseTo(5_000, 2);
    expect(cpiReport.kpis.ev).toBeCloseTo(4_000, 2);
    expect(cpiReport.kpis.ac).toBeCloseTo(5_000, 2);
    expect(cpiReport.kpis.sv).toBeCloseTo(-1_000, 2);
    expect(cpiReport.kpis.cv).toBeCloseTo(-1_000, 2);
    expect(cpiReport.kpis.spi).toBeCloseTo(0.8, 4);
    expect(cpiReport.kpis.cpi).toBeCloseTo(0.8, 4);
    expect(cpiReport.kpis.eac).toBeCloseTo(12_500, 2);
    expect(cpiReport.kpis.etc).toBeCloseTo(7_500, 2);
    expect(cpiReport.kpis.vac).toBeCloseTo(-2_500, 2);
    expect(cpiReport.kpis.tcpiBac).toBeCloseTo(1.2, 4);
    expect(cpiReport.kpis.tcpiEac).toBeCloseTo(0.8, 4);

    // Check alternate EAC formulas
    const atyp = computeEvm({ project, calendars: [MENA_CAL], activities, schedule: sched, baselineActivities: [], eacFormula: 'atypical' });
    expect(atyp.kpis.eac).toBeCloseTo(11_000, 2);

    const comb = computeEvm({ project, calendars: [MENA_CAL], activities, schedule: sched, baselineActivities: [], eacFormula: 'combined' });
    expect(comb.kpis.eac).toBeCloseTo(14_375, 2);

    // Check Duration % EV basis (50% -> EV = 5,000 -> SPI = 1.0, CPI = 1.0)
    const durBasis = computeEvm({ project, calendars: [MENA_CAL], activities, schedule: sched, baselineActivities: [], evBasis: 'duration' });
    expect(durBasis.kpis.ev).toBeCloseTo(5_000, 2);
    expect(durBasis.kpis.spi).toBeCloseTo(1.0, 4);
    expect(durBasis.kpis.cpi).toBeCloseTo(1.0, 4);
  });

  it('handles zero PV / AC safely without returning NaN or Infinity', () => {
    const project: Project = {
      id: 'p1',
      code: 'ZERO',
      name: 'Zero Test',
      nameAr: 'صفر',
      startDate: '2026-06-01',
      dataDate: '2026-01-01', // Before project starts -> PV = 0, AC = 0
      defaultCalendarId: 'cal-mena',
      baseCurrency: 'USD',
      activeBaselineId: null,
      eacFormula: 'cpi',
      evBasis: 'physical',
      lagCalendarMode: 'predecessor',
      createdAt: '',
      updatedAt: '',
    };
    const activities: Activity[] = [
      {
        id: 'a1',
        projectId: 'p1',
        wbsId: 'w1',
        activityCode: 'A1010',
        name: 'Future Task',
        nameAr: 'مهمة مستقبلية',
        nodeType: 'task',
        durationDays: 5,
        calendarId: null,
        durationPercentComplete: 0,
        physicalPercentComplete: 0,
        fixedCost: 5000,
        fixedCostCurrency: 'EUR', // 5500 USD
        actualFixedCost: 0,
        constraintType: 'ASAP',
        sortOrder: 1,
      },
    ];
    const sched = computeSchedule({
      project,
      calendars: [MENA_CAL],
      wbsNodes: [],
      activities,
      dependencies: [],
      resources: [],
      assignments: [],
      exchangeRates: FX,
    });
    if (!sched.ok) throw new Error('Should succeed');

    const report = computeEvm({ project, calendars: [MENA_CAL], activities, schedule: sched, baselineActivities: [] });
    expect(report.kpis.bac).toBeCloseTo(5500, 2);
    expect(report.kpis.pv).toBe(0);
    expect(report.kpis.ac).toBe(0);
    expect(report.kpis.spi).toBeNull();
    expect(report.kpis.cpi).toBeNull();
    expect(report.kpis.eac).toBeNull();
  });

  it('produces valid multi-currency EVM & S-Curve series on Commercial Building seed project', () => {
    const seed = buildSeedProjectBundle();
    const sched = computeSchedule(seed);
    if (!sched.ok) throw new Error('Seed schedule failed');

    const report = computeEvm({
      project: seed.project,
      calendars: seed.calendars,
      activities: seed.activities,
      schedule: sched,
      baselineActivities: seed.baselineActivities,
      granularity: 'month',
    });

    expect(report.kpis.baselineActive).toBe(true);
    expect(report.kpis.bac).toBeGreaterThan(500_000);
    expect(report.kpis.pv).toBeGreaterThan(0);
    expect(report.kpis.ev).toBeGreaterThan(0);
    expect(report.kpis.ac).toBeGreaterThan(0);
    expect(report.kpis.spi).not.toBeNull();
    expect(report.kpis.cpi).not.toBeNull();
    expect(report.series.length).toBeGreaterThanOrEqual(6);

    // Cumulative PV at the final bucket equals BAC
    const last = report.series[report.series.length - 1]!;
    expect(last.cumulativePv).toBeCloseTo(report.kpis.bac, 0);
  });
});
