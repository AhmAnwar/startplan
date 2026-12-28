import { describe, expect, it } from 'vitest';
import { RESOURCE_CURVES, distributeUnitsByCurve } from '@/engine/resourceCurves';
import { computeSchedule } from '@/engine/cpm';
import { computeEvm } from '@/engine/evm';
import { analyzeResourceDemand } from '@/engine/resourceLeveling';
import type { ProjectBundle } from '@/types/io';

describe('Standard P6 21-Point Resource Curves (v2.7)', () => {
  it('ships all 9 curves with 21 points each summing strictly to 100.0', () => {
    expect(RESOURCE_CURVES.length).toBe(9);
    for (const c of RESOURCE_CURVES) {
      expect(c.points.length).toBe(21);
      const sum = c.points.reduce((s, v) => s + v, 0);
      expect(sum).toBeCloseTo(100.0, 2);
    }
  });

  it('conserves exact total units across 1, 5, 10, and 37 days for every curve', () => {
    const durations = [1, 5, 10, 37];
    for (const c of RESOURCE_CURVES) {
      for (const d of durations) {
        const dist = distributeUnitsByCurve(1234.56, d, c.id);
        expect(dist.length).toBe(d);
        const total = dist.reduce((s, v) => s + v, 0);
        expect(total).toBeCloseTo(1234.56, 8);
      }
    }
  });

  it('bell_shaped peaks higher mid-activity than linear, and front_loaded > back_loaded in first half', () => {
    const linear = distributeUnitsByCurve(1000, 10, 'linear');
    const bell = distributeUnitsByCurve(1000, 10, 'bell_shaped');
    const front = distributeUnitsByCurve(1000, 10, 'front_loaded');
    const back = distributeUnitsByCurve(1000, 10, 'back_loaded');

    expect(Math.max(...bell)).toBeGreaterThan(Math.max(...linear));
    expect(bell[4]! + bell[5]!).toBeGreaterThan(bell[0]! + bell[9]!);

    const frontFirstHalf = front.slice(0, 5).reduce((s, v) => s + v, 0);
    const backFirstHalf = back.slice(0, 5).reduce((s, v) => s + v, 0);
    expect(frontFirstHalf).toBeGreaterThan(backFirstHalf);
    expect(frontFirstHalf).toBeGreaterThan(500);
  });

  it('shifts EVM PV accurately when switching resource curves (front_loaded > linear > back_loaded mid-task)', () => {
    const makeBundle = (curveId: 'linear' | 'front_loaded' | 'back_loaded'): ProjectBundle => ({
      project: {
        id: 'p-cv',
        code: 'CV',
        name: 'Curve Test',
        nameAr: 'اختبار المنحنيات',
        startDate: '2026-01-04',
        dataDate: '2026-01-08', // halfway through 10-day Sun-Thu task (5 working days elapsed)
        defaultCalendarId: 'c1',
        baseCurrency: 'USD',
        activeBaselineId: null,
        eacFormula: 'cpi',
        evBasis: 'physical',
        lagCalendarMode: 'predecessor',
        createdAt: '',
        updatedAt: '',
      },
      calendars: [
        {
          id: 'c1',
          projectId: 'p-cv',
          name: 'Sun-Thu',
          nameAr: 'Sun-Thu',
          workingDays: [true, true, true, true, true, false, false],
          hoursPerDay: 8,
          holidays: [],
          isDefault: true,
        },
      ],
      wbsNodes: [{ id: 'w1', projectId: 'p-cv', parentId: null, code: '1', name: 'W1', nameAr: 'W1', sortOrder: 1, isCollapsed: false }],
      activities: [
        {
          id: 'a1',
          projectId: 'p-cv',
          wbsId: 'w1',
          activityCode: 'A10',
          name: 'Task',
          nameAr: 'نشاط',
          nodeType: 'task',
          durationDays: 10,
          calendarId: null,
          durationPercentComplete: 50,
          physicalPercentComplete: 50,
          actualStart: '2026-01-04',
          fixedCost: 0,
          fixedCostCurrency: 'USD',
          actualFixedCost: 0,
          constraintType: 'ASAP',
          sortOrder: 1,
        },
      ],
      dependencies: [],
      resources: [
        {
          id: 'r1',
          projectId: 'p-cv',
          code: 'L1',
          name: 'Crew',
          nameAr: 'طاقم',
          type: 'labor',
          rateUnit: 'day',
          unitLabel: 'day',
          standardRate: 100,
          currency: 'USD',
          maxUnitsPerDay: 15,
        },
      ],
      assignments: [
        {
          id: 'as1',
          projectId: 'p-cv',
          activityId: 'a1',
          resourceId: 'r1',
          plannedUnits: 100,
          actualUnits: 0,
          remainingUnits: 100,
          curveId,
        },
      ],
      exchangeRates: [{ id: 'fx', projectId: 'p-cv', currencyCode: 'USD', rateToBase: 1, updatedAt: '' }],
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
    });

    const bLin = makeBundle('linear');
    const bFront = makeBundle('front_loaded');
    const bBack = makeBundle('back_loaded');

    const sLin = computeSchedule(bLin);
    const sFront = computeSchedule(bFront);
    const sBack = computeSchedule(bBack);
    expect(sLin.ok && sFront.ok && sBack.ok).toBe(true);
    if (!sLin.ok || !sFront.ok || !sBack.ok) return;

    const eLin = computeEvm({ ...bLin, schedule: sLin });
    const eFront = computeEvm({ ...bFront, schedule: sFront });
    const eBack = computeEvm({ ...bBack, schedule: sBack });

    expect(eLin.kpis.pv).toBeCloseTo(5000, 1);
    expect(eFront.kpis.pv).toBeGreaterThan(eLin.kpis.pv);
    expect(eBack.kpis.pv).toBeLessThan(eLin.kpis.pv);

    // Bell-shaped triggers over-allocation peak > linear on same 100u / 10d task (cap = 15)
    const bBell = makeBundle('bell_shaped' as 'linear');
    bBell.assignments[0]!.curveId = 'bell_shaped';
    const sBell = computeSchedule(bBell);
    if (!sBell.ok) return;
    const linDemand = analyzeResourceDemand(bLin, sLin);
    const bellDemand = analyzeResourceDemand(bBell, sBell);
    expect(linDemand.overAllocations.length).toBe(0);
    expect(bellDemand.overAllocations.length).toBeGreaterThan(0);
  });
});
