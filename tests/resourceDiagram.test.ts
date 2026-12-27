import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import { buildResourceDiagram } from '@/engine/resourceDiagram';
import { exportResourceDiagramExcel } from '@/engine/exporters/resourceDiagramExporter';

describe('Resource Diagram Aggregation (v2.8)', () => {
  it('aggregates all_labor, all_equipment, all_material, and single_resource accurately', () => {
    const bundle = buildSeedProjectBundle();
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const labor = buildResourceDiagram({
      bundle,
      schedule: sched,
      scope: 'all_labor',
      metric: 'units',
      granularity: 'month',
    });
    expect(labor.buckets.length).toBeGreaterThan(0);
    expect(labor.totalPlanned).toBeGreaterThan(0);
    expect(labor.buckets[labor.buckets.length - 1]?.plannedCum).toBeCloseTo(labor.totalPlanned, 1);

    const equip = buildResourceDiagram({
      bundle,
      schedule: sched,
      scope: 'all_equipment',
      metric: 'cost',
      granularity: 'month',
    });
    expect(equip.totalPlanned).toBeGreaterThan(0);

    const mat = buildResourceDiagram({
      bundle,
      schedule: sched,
      scope: 'all_material',
      metric: 'cost',
      granularity: 'month',
    });
    expect(mat.totalPlanned).toBeGreaterThan(0);

    const crane = bundle.resources.find((r) => r.code === 'E-CRN')!;
    const single = buildResourceDiagram({
      bundle,
      schedule: sched,
      scope: 'single_resource',
      resourceId: crane.id,
      metric: 'units',
      granularity: 'week',
    });
    expect(single.unitLabel).toBe(crane.unitLabel);
    expect(single.totalPlanned).toBeGreaterThan(0);

    // Verify Excel export generates 2 sheets
    const xlsxBytes = exportResourceDiagramExcel(labor, 'All Labor');
    const wb = XLSX.read(xlsxBytes, { type: 'array' });
    expect(wb.SheetNames).toEqual(['Summary', 'Periods']);
  });
});
