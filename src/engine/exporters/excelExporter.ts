/**
 * Multi-sheet Excel (.xlsx) exporter using SheetJS.
 * Sheets:
 * 1. WBS Schedule
 * 2. Resources & Assignments
 * 3. EVM Summary
 * 4. Cash Flow
 */

import * as XLSX from 'xlsx';
import type { ProjectBundle } from '@/types/io';
import type { ScheduleResult } from '@/types/schedule';
import type { EvmReport } from '@/types/evm';
import { computeAssignmentCost, createRateMap } from '../currency';

export function buildExcelWorkbook(
  bundle: ProjectBundle,
  schedule: ScheduleResult,
  evm: EvmReport,
  locale: 'en' | 'ar' = 'en',
): XLSX.WorkBook {
  const isAr = locale === 'ar';
  const { project, wbsNodes, activities, dependencies, resources, assignments, exchangeRates } =
    bundle;
  const base = project.baseCurrency;
  const rateMap = createRateMap(base, exchangeRates);
  const resMap = new Map(resources.map((r) => [r.id, r]));
  const actMap = new Map(activities.map((a) => [a.id, a]));

  const wb = XLSX.utils.book_new();

  // Sheet 1: WBS Schedule
  const codeById = new Map(activities.map((a) => [a.id, a.activityCode]));
  const predsBySucc = new Map<string, string[]>();
  for (const d of dependencies) {
    const code = codeById.get(d.predecessorId);
    if (!code) continue;
    const lag = d.lagDays === 0 ? '' : d.lagDays > 0 ? `+${d.lagDays}` : `${d.lagDays}`;
    const list = predsBySucc.get(d.successorId) ?? [];
    list.push(`${code}:${d.type}${lag}`);
    predsBySucc.set(d.successorId, list);
  }

  const schedRows: Array<Record<string, string | number>> = [];
  const childWbs = new Map<string | null, typeof wbsNodes>();
  const childActs = new Map<string, typeof activities>();
  for (const w of wbsNodes) {
    const l = childWbs.get(w.parentId) ?? [];
    l.push(w);
    childWbs.set(w.parentId, l);
  }
  for (const l of childWbs.values()) l.sort((a, b) => a.sortOrder - b.sortOrder);
  for (const a of activities) {
    const l = childActs.get(a.wbsId) ?? [];
    l.push(a);
    childActs.set(a.wbsId, l);
  }
  for (const l of childActs.values()) l.sort((a, b) => a.sortOrder - b.sortOrder);

  const pushWbs = (w: (typeof wbsNodes)[number], depth: number) => {
    const r = schedule.wbsRollups[w.id];
    const indent = '  '.repeat(depth);
    schedRows.push({
      ID: w.code,
      Name: `${indent}${isAr ? w.nameAr : w.name}`,
      Type: 'WBS',
      'Duration (d)': r?.durationDays ?? 0,
      'Early Start': r?.earlyStart ?? '',
      'Early Finish': r?.earlyFinish ?? '',
      'Late Start': r?.lateStart ?? '',
      'Late Finish': r?.lateFinish ?? '',
      'Total Float': r?.totalFloat ?? 0,
      'Free Float': '',
      Critical: r?.isCritical ? 'YES' : 'NO',
      'Physical %': Math.round(r?.physicalPercentComplete ?? 0),
      Predecessors: '',
      [`Planned Cost (${base})`]: Math.round(r?.plannedCostBase ?? 0),
      [`Actual Cost (${base})`]: Math.round(r?.actualCostBase ?? 0),
    });
    for (const sub of childWbs.get(w.id) ?? []) pushWbs(sub, depth + 1);
    for (const a of childActs.get(w.id) ?? []) {
      const s = schedule.activities[a.id];
      schedRows.push({
        ID: a.activityCode,
        Name: `${indent}  ${isAr ? a.nameAr : a.name}`,
        Type: a.nodeType === 'milestone' ? 'Milestone' : 'Task',
        'Duration (d)': a.durationDays,
        'Early Start': s?.earlyStart ?? '',
        'Early Finish': s?.earlyFinish ?? '',
        'Late Start': s?.lateStart ?? '',
        'Late Finish': s?.lateFinish ?? '',
        'Total Float': s?.totalFloat ?? 0,
        'Free Float': s?.freeFloat ?? 0,
        Critical: s?.isCritical ? 'YES' : 'NO',
        'Physical %': a.physicalPercentComplete,
        Predecessors: (predsBySucc.get(a.id) ?? []).join(', '),
        [`Planned Cost (${base})`]: Math.round(s?.plannedCostBase ?? 0),
        [`Actual Cost (${base})`]: Math.round(s?.actualCostBase ?? 0),
      });
    }
  };
  for (const root of childWbs.get(null) ?? []) pushWbs(root, 0);

  const wsSched = XLSX.utils.json_to_sheet(schedRows);
  wsSched['!cols'] = [
    { wch: 14 },
    { wch: 42 },
    { wch: 10 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 11 },
    { wch: 11 },
    { wch: 9 },
    { wch: 11 },
    { wch: 24 },
    { wch: 18 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSched, 'WBS Schedule');

  // Sheet 2: Resources & Assignments
  const resRows = assignments.map((asg) => {
    const r = resMap.get(asg.resourceId);
    const a = actMap.get(asg.activityId);
    if (!r || !a) return null;
    const cost = computeAssignmentCost(asg, r, base, rateMap);
    return {
      'Activity ID': a.activityCode,
      'Activity Name': isAr ? a.nameAr : a.name,
      'Resource Code': r.code,
      'Resource Name': isAr ? r.nameAr : r.name,
      Type: r.type,
      Unit: r.unitLabel,
      'Planned Units': asg.plannedUnits,
      'Actual Units': asg.actualUnits,
      'Remaining Units': asg.remainingUnits,
      Currency: cost.currency,
      'Planned Cost (Orig)': Math.round(cost.plannedCostOriginal),
      [`Planned Cost (${base})`]: Math.round(cost.plannedCostBase),
      [`Actual Cost (${base})`]: Math.round(cost.actualCostBase),
    };
  }).filter((row): row is NonNullable<typeof row> => row !== null);
  const wsRes = XLSX.utils.json_to_sheet(resRows);
  XLSX.utils.book_append_sheet(wb, wsRes, 'Resources & Assignments');

  // Sheet 3: EVM Summary
  const k = evm.kpis;
  const evmRows = [
    { Metric: 'Project Code', Value: project.code, Notes: project.name },
    { Metric: 'Data Date', Value: k.dataDate, Notes: `EV Basis: ${k.evBasis}` },
    { Metric: 'EAC Formula', Value: k.eacFormula, Notes: k.baselineActive ? 'Active Baseline' : 'Current Schedule' },
    { Metric: `BAC (${base})`, Value: Math.round(k.bac), Notes: 'Budget at Completion' },
    { Metric: `PV / BCWS (${base})`, Value: Math.round(k.pv), Notes: 'Planned Value' },
    { Metric: `EV / BCWP (${base})`, Value: Math.round(k.ev), Notes: 'Earned Value' },
    { Metric: `AC / ACWP (${base})`, Value: Math.round(k.ac), Notes: 'Actual Cost' },
    { Metric: `SV (${base})`, Value: Math.round(k.sv), Notes: 'EV - PV' },
    { Metric: `CV (${base})`, Value: Math.round(k.cv), Notes: 'EV - AC' },
    { Metric: 'SPI', Value: k.spi !== null ? Number(k.spi.toFixed(3)) : 'N/A', Notes: 'EV / PV' },
    { Metric: 'CPI', Value: k.cpi !== null ? Number(k.cpi.toFixed(3)) : 'N/A', Notes: 'EV / AC' },
    { Metric: `EAC (${base})`, Value: k.eac !== null ? Math.round(k.eac) : 'N/A', Notes: 'Estimate at Completion' },
    { Metric: `ETC (${base})`, Value: k.etc !== null ? Math.round(k.etc) : 'N/A', Notes: 'EAC - AC' },
    { Metric: `VAC (${base})`, Value: k.vac !== null ? Math.round(k.vac) : 'N/A', Notes: 'BAC - EAC' },
    { Metric: 'TCPI (to BAC)', Value: k.tcpiBac !== null ? Number(k.tcpiBac.toFixed(3)) : 'N/A', Notes: '(BAC - EV)/(BAC - AC)' },
  ];
  const wsEvm = XLSX.utils.json_to_sheet(evmRows);
  wsEvm['!cols'] = [{ wch: 24 }, { wch: 20 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, wsEvm, 'EVM Summary');

  // Sheet 4: Cash Flow
  const cfRows = evm.series.map((b) => ({
    Period: b.label,
    'Start Date': b.startDate,
    'End Date': b.endDate,
    [`Periodic PV (${base})`]: Math.round(b.periodicPv),
    [`Periodic AC (${base})`]: Math.round(b.periodicAc),
    [`Cumulative PV (${base})`]: Math.round(b.cumulativePv),
    [`Cumulative EV (${base})`]: b.cumulativeEv !== null ? Math.round(b.cumulativeEv) : '',
    [`Cumulative AC (${base})`]: b.cumulativeAc !== null ? Math.round(b.cumulativeAc) : '',
    [`Projected EAC (${base})`]: b.projectedEac !== null ? Math.round(b.projectedEac) : '',
  }));
  const wsCf = XLSX.utils.json_to_sheet(cfRows);
  XLSX.utils.book_append_sheet(wb, wsCf, 'Cash Flow');

  return wb;
}

export function exportExcelUint8Array(
  bundle: ProjectBundle,
  schedule: ScheduleResult,
  evm: EvmReport,
  locale: 'en' | 'ar' = 'en',
): Uint8Array {
  const wb = buildExcelWorkbook(bundle, schedule, evm, locale);
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}
