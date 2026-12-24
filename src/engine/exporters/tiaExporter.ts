/**
 * Time Impact Analysis (TIA) Claim Report Exporters:
 * - Multi-sheet Excel (.xlsx): EOT Summary, Sequential Window, Category Breakdown, Impacted Activities
 * - Executive PDF Claim Report (AR RTL & EN LTR using bundled offline NotoSansArabic-Regular.ttf)
 */

import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { TiaSuccessReport } from '@/types/analysis';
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

export function exportTiaExcel(
  projectCode: string,
  report: TiaSuccessReport,
  locale: 'en' | 'ar' = 'en',
): Uint8Array {
  const isAr = locale === 'ar';
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    { Metric: 'Project Code', Value: projectCode },
    { Metric: 'Before-Impact Finish Date', Value: report.beforeFinish },
    { Metric: 'After-Impact Finish Date', Value: report.afterFinish },
    { Metric: 'Before Duration (Working Days)', Value: report.beforeDurationDays },
    { Metric: 'After Duration (Working Days)', Value: report.afterDurationDays },
    { Metric: 'Net EOT (Working Days)', Value: report.netEotWorkingDays },
    { Metric: 'Net EOT (Calendar Days)', Value: report.netEotCalendarDays },
    { Metric: 'Impacted Activities Count', Value: report.impactedActivities.length },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'EOT Summary');

  const seqRows = report.sequentialSteps.map((s) => ({
    'Event ID': s.eventId,
    Title: isAr ? s.titleAr : s.title,
    Category: s.category,
    'Start Date': s.startDate,
    'Duration (d)': s.durationDays,
    'Finish Before': s.finishBefore,
    'Finish After': s.finishAfter,
    'Incremental EOT (w/d)': s.incrementalEotWorkingDays,
    'Incremental EOT (c/d)': s.incrementalEotCalendarDays,
    'Cumulative EOT (w/d)': s.cumulativeEotWorkingDays,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(seqRows.length ? seqRows : [{ Title: 'No delay events selected' }]),
    'Sequential Window',
  );

  const catRows = report.categoryBreakdown.map((c) => ({
    Category: c.category,
    'Events Count': c.eventCount,
    'Attributed EOT (Working Days)': c.workingDays,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catRows), 'Category Breakdown');

  const impRows = report.impactedActivities.map((a) => ({
    'Activity ID': a.activityCode,
    Name: isAr ? a.nameAr : a.name,
    'Old Start': a.oldStart,
    'New Start': a.newStart,
    'Old Finish': a.oldFinish,
    'New Finish': a.newFinish,
    'ΔStart (d)': a.deltaStartDays,
    'ΔFinish (d)': a.deltaFinishDays,
    'Became Critical': a.becameCritical ? 'YES' : 'NO',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(impRows.length ? impRows : [{ 'Activity ID': 'No impacted activities' }]),
    'Impacted Activities',
  );

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

export async function exportTiaPdf(
  projectCode: string,
  projectName: string,
  report: TiaSuccessReport,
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

  doc.setFillColor(127, 29, 29);
  doc.rect(0, 0, 297, 23, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont(useAr ? 'NotoArabic' : 'helvetica', useAr ? 'normal' : 'bold');
  doc.setFontSize(14);
  doc.text(
    fmt(useAr ? `تقرير تحليل الأثر الزمني ومطالبات التأخير — ${projectName}` : `Time Impact Analysis (TIA) Claim Report — ${projectName}`),
    useAr ? 283 : 14,
    10.5,
    { align: useAr ? 'right' : 'left' },
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `${projectCode}   |   Before: ${report.beforeFinish}   |   After: ${report.afterFinish}   |   Net EOT: +${report.netEotWorkingDays} w/d (${report.netEotCalendarDays} c/d)`,
    14,
    17.5,
  );

  // Sequential Window Table
  autoTable(doc, {
    startY: 30,
    head: [['Delay Event', 'Category', 'Start', 'Dur', 'Finish Before', 'Finish After', 'Inc EOT (w/d)', 'Cum EOT (w/d)']],
    body: report.sequentialSteps.map((s) => [
      fmt(useAr ? s.titleAr : s.title),
      s.category,
      s.startDate,
      `${s.durationDays}d`,
      s.finishBefore,
      s.finishAfter,
      `${s.incrementalEotWorkingDays >= 0 ? '+' : ''}${s.incrementalEotWorkingDays}d`,
      `${s.cumulativeEotWorkingDays >= 0 ? '+' : ''}${s.cumulativeEotWorkingDays}d`,
    ]),
    styles: { fontSize: 8, font: useAr ? 'NotoArabic' : 'helvetica', cellPadding: 2.5 },
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });

  // Impacted Activities Table
  const lastY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 70;
  autoTable(doc, {
    startY: lastY + 8,
    head: [['ID', 'Activity Name', 'Old Finish', 'New Finish', 'dFinish', 'Became Critical']],
    body: report.impactedActivities.slice(0, 60).map((a) => [
      a.activityCode,
      fmt(useAr ? a.nameAr : a.name),
      a.oldFinish,
      a.newFinish,
      `${a.deltaFinishDays >= 0 ? '+' : ''}${a.deltaFinishDays}d`,
      a.becameCritical ? 'YES' : 'NO',
    ]),
    styles: { fontSize: 7.5, font: useAr ? 'NotoArabic' : 'helvetica', cellPadding: 2 },
    headStyles: { fillColor: [153, 27, 27], textColor: 255, fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });

  return new Uint8Array(doc.output('arraybuffer'));
}
