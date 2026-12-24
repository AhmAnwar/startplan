/**
 * Schedule Comparison Exporters:
 * - Multi-sheet Excel (.xlsx): Summary, Activity Variances, Logic Changes, Cost Variances
 * - Executive PDF Report (AR RTL & EN LTR using bundled offline NotoSansArabic-Regular.ttf)
 */

import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ScheduleDiffReport } from '@/types/analysis';
import { hasArabic, shapeArabicForPdf } from '@/utils/arabicPdf';

let cachedFontB64: string | null = null;
let fontAttempted = false;

async function loadArabicFont(): Promise<string | null> {
  if (fontAttempted) return cachedFontB64;
  fontAttempted = true;
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}fonts/NotoSansArabic-Regular.ttf`);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
    cachedFontB64 = btoa(bin);
    return cachedFontB64;
  } catch {
    return null;
  }
}

export function exportComparisonExcel(
  report: ScheduleDiffReport,
  locale: 'en' | 'ar' = 'en',
): Uint8Array {
  const isAr = locale === 'ar';
  const s = report.summary;
  const wb = XLSX.utils.book_new();

  // Sheet 1: Summary
  const summaryRows = [
    { Metric: 'Baseline Schedule', Value: s.baselineLabel },
    { Metric: 'Update Schedule', Value: s.updateLabel },
    { Metric: 'Baseline Data Date', Value: s.baseDataDate },
    { Metric: 'Update Data Date', Value: s.updateDataDate },
    { Metric: 'Data Date Shift (Working Days)', Value: s.dataDateShiftDays },
    { Metric: 'Baseline Finish Date', Value: s.baseFinishDate },
    { Metric: 'Update Finish Date', Value: s.updateFinishDate },
    { Metric: 'Project Finish Slip (Working Days)', Value: s.projectFinishSlipDays },
    { Metric: 'Added Activities', Value: s.addedCount },
    { Metric: 'Deleted Activities', Value: s.deletedCount },
    { Metric: 'Modified Activities', Value: s.modifiedCount },
    { Metric: 'Delayed Activities (ΔFinish > 0)', Value: s.delayedCount },
    { Metric: 'Improved Activities (ΔFinish < 0)', Value: s.improvedCount },
    { Metric: 'Critical Path Flips', Value: s.criticalFlipsCount },
    { Metric: 'Logic Changes', Value: s.logicChangesCount },
    { Metric: `Baseline Total Cost (${s.baseCurrency})`, Value: Math.round(s.baseTotalCost) },
    { Metric: `Update Total Cost (${s.baseCurrency})`, Value: Math.round(s.updateTotalCost) },
    { Metric: `Total Cost Variance (${s.baseCurrency})`, Value: Math.round(s.totalCostDelta) },
  ];
  const wsSum = XLSX.utils.json_to_sheet(summaryRows);
  wsSum['!cols'] = [{ wch: 36 }, { wch: 32 }];
  XLSX.utils.book_append_sheet(wb, wsSum, 'Summary');

  // Sheet 2: Activity Variances
  const actRows = report.activities.map((a) => ({
    'Activity ID': a.activityCode,
    Name: isAr ? a.nameAr : a.name,
    Status: a.status.toUpperCase(),
    'Base Start': a.baseStart ?? '',
    'Upd Start': a.updateStart ?? '',
    'ΔStart (d)': a.deltaStartDays ?? '',
    'Base Finish': a.baseFinish ?? '',
    'Upd Finish': a.updateFinish ?? '',
    'ΔFinish (d)': a.deltaFinishDays ?? '',
    'Base Dur': a.baseDurationDays ?? '',
    'Upd Dur': a.updateDurationDays ?? '',
    'ΔDur (d)': a.deltaDurationDays ?? '',
    'ΔPhys %': a.deltaPhysicalPct ?? '',
    'Critical Flip': a.criticalFlip,
    'Logic Changed': a.hasLogicChange ? 'YES' : 'NO',
  }));
  const wsAct = XLSX.utils.json_to_sheet(actRows);
  wsAct['!cols'] = [
    { wch: 14 }, { wch: 36 }, { wch: 11 },
    { wch: 12 }, { wch: 12 }, { wch: 10 },
    { wch: 12 }, { wch: 12 }, { wch: 10 },
    { wch: 10 }, { wch: 10 }, { wch: 10 },
    { wch: 10 }, { wch: 16 }, { wch: 13 },
  ];
  XLSX.utils.book_append_sheet(wb, wsAct, 'Activity Variances');

  // Sheet 3: Logic Changes
  const depRows = report.dependencies.map((d) => ({
    Relationship: d.key,
    Predecessor: d.predCode,
    Successor: d.succCode,
    Status: d.status.toUpperCase(),
    'Base Type': d.baseType ?? '',
    'Upd Type': d.updateType ?? '',
    'Base Lag': d.baseLagDays ?? '',
    'Upd Lag': d.updateLagDays ?? '',
    'ΔLag': d.deltaLagDays ?? '',
  }));
  const wsDep = XLSX.utils.json_to_sheet(
    depRows.length > 0 ? depRows : [{ Relationship: 'No logic changes detected' }],
  );
  XLSX.utils.book_append_sheet(wb, wsDep, 'Logic Changes');

  // Sheet 4: Cost Variances
  const costRows = report.activities
    .filter((a) => Math.abs(a.deltaCostBase) > 0.01 || (a.baseCostBase ?? 0) > 0 || (a.updateCostBase ?? 0) > 0)
    .map((a) => ({
      'Activity ID': a.activityCode,
      Name: isAr ? a.nameAr : a.name,
      [`Base Cost (${s.baseCurrency})`]: Math.round(a.baseCostBase ?? 0),
      [`Update Cost (${s.baseCurrency})`]: Math.round(a.updateCostBase ?? 0),
      [`Cost Delta (${s.baseCurrency})`]: Math.round(a.deltaCostBase),
    }));
  const wsCost = XLSX.utils.json_to_sheet(
    costRows.length > 0 ? costRows : [{ 'Activity ID': 'No cost variances' }],
  );
  XLSX.utils.book_append_sheet(wb, wsCost, 'Cost Variances');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

export async function exportComparisonPdf(
  report: ScheduleDiffReport,
  locale: 'en' | 'ar' = 'en',
): Promise<Uint8Array> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const fontB64 = await loadArabicFont();
  const useAr = locale === 'ar' && Boolean(fontB64);

  if (fontB64) {
    doc.addFileToVFS('NotoSansArabic-Regular.ttf', fontB64);
    doc.addFont('NotoSansArabic-Regular.ttf', 'NotoArabic', 'normal');
  }
  const fmt = (txt: string) => (useAr && hasArabic(txt) ? shapeArabicForPdf(txt) : txt);
  const s = report.summary;

  // Header
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 297, 23, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont(useAr ? 'NotoArabic' : 'helvetica', useAr ? 'normal' : 'bold');
  doc.setFontSize(14);
  doc.text(
    fmt(useAr ? 'تقرير مقارنة الجداول الزمنية وتدقيق التحديث' : 'Schedule Comparison & Update Audit Report'),
    useAr ? 283 : 14,
    10.5,
    { align: useAr ? 'right' : 'left' },
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `${s.baselineLabel}  vs  ${s.updateLabel}   |   Finish: ${s.baseFinishDate} -> ${s.updateFinishDate} (${s.projectFinishSlipDays >= 0 ? '+' : ''}${s.projectFinishSlipDays}d)`,
    14,
    17.5,
  );

  // KPI cards
  const cards: Array<[string, string]> = [
    ['Finish Slip', `${s.projectFinishSlipDays > 0 ? '+' : ''}${s.projectFinishSlipDays}d`],
    ['Delayed', String(s.delayedCount)],
    ['Improved', String(s.improvedCount)],
    ['Added / Del', `${s.addedCount} / ${s.deletedCount}`],
    ['Critical Flips', String(s.criticalFlipsCount)],
    ['Logic Changes', String(s.logicChangesCount)],
    ['Cost Delta', `${Math.round(s.totalCostDelta).toLocaleString()} ${s.baseCurrency}`],
  ];
  const cw = 36;
  const gap = 2.8;
  cards.forEach(([label, val], i) => {
    const x = 14 + i * (cw + gap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, 28, cw, 16, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(label, x + 3, 33.5);
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(val, x + 3, 40.5);
  });

  // Table (show changed activities first, cap nicely to keep PDF readable)
  const changed = report.activities.filter((a) => a.status !== 'unchanged');
  const rowsToShow = (changed.length > 0 ? changed : report.activities).slice(0, 120);

  autoTable(doc, {
    startY: 50,
    head: [[
      'ID',
      'Activity Name',
      'Status',
      'Base Finish',
      'Upd Finish',
      'dFin',
      'dDur',
      'Crit Flip',
      'Logic',
      `dCost (${s.baseCurrency})`,
    ]],
    body: rowsToShow.map((a) => [
      a.activityCode,
      fmt(useAr ? a.nameAr : a.name),
      a.status.toUpperCase(),
      a.baseFinish ?? '-',
      a.updateFinish ?? '-',
      a.deltaFinishDays !== null ? `${a.deltaFinishDays > 0 ? '+' : ''}${a.deltaFinishDays}d` : '-',
      a.deltaDurationDays !== null ? `${a.deltaDurationDays > 0 ? '+' : ''}${a.deltaDurationDays}d` : '-',
      a.criticalFlip === 'unchanged' ? '-' : a.criticalFlip,
      a.hasLogicChange ? 'YES' : '-',
      Math.round(a.deltaCostBase).toLocaleString(),
    ]),
    styles: {
      fontSize: 7.5,
      font: useAr ? 'NotoArabic' : 'helvetica',
      cellPadding: 2,
    },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });

  return new Uint8Array(doc.output('arraybuffer'));
}
