/**
 * Consultant-ready DCMA 14-Point Exporters:
 * - Multi-sheet Excel (.xlsx): DCMA 14-Point Summary, Offending Items, Thresholds Used
 * - Executive PDF Report (EN LTR & AR RTL using bundled offline NotoSansArabic-Regular.ttf
 *   rendered via Canvas 2D HarfBuzz shaping for 100% connected Arabic & zero mojibake).
 */

import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { DEFAULT_DCMA_THRESHOLDS } from '@/engine/dcmaAudit';
import type { DcmaAuditReport, DcmaCheckResult } from '@/types/dcma';
import { hasArabic } from '@/utils/arabicPdf';

const MM_TO_PT = 2.83465;
const CANVAS_PX_PER_MM = 11.81; // ~300 DPI

let fontLoadPromise: Promise<boolean> | null = null;
let loadedFontFamily = "'Cairo', 'Segoe UI', sans-serif";

async function ensureArabicCanvasFont(): Promise<boolean> {
  if (fontLoadPromise) return fontLoadPromise;
  fontLoadPromise = (async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}fonts/NotoSansArabic-Regular.ttf`);
      if (!res.ok) return false;
      const buf = await res.arrayBuffer();
      const face = new FontFace('StartPlanDcmaNotoArabic', buf);
      const loaded = await face.load();
      document.fonts.add(loaded);
      loadedFontFamily = "'StartPlanDcmaNotoArabic', 'Cairo', sans-serif";
      return true;
    } catch {
      return false;
    }
  })();
  return fontLoadPromise;
}

function asciiSafe(s: string): string {
  return s
    .replaceAll('≤', '<=')
    .replaceAll('≥', '>=')
    .replaceAll('Δ', 'Delta ')
    .replaceAll('→', '->');
}

function renderTextToPng(
  text: string,
  widthMm: number,
  heightMm: number,
  opts: {
    fontSizePt: number;
    bold?: boolean;
    align?: 'left' | 'center' | 'right';
    colorCss: string;
    isRtl?: boolean;
  },
): string {
  const wPx = Math.max(8, Math.round(widthMm * CANVAS_PX_PER_MM));
  const hPx = Math.max(8, Math.round(heightMm * CANVAS_PX_PER_MM));
  const canvas = document.createElement('canvas');
  canvas.width = wPx;
  canvas.height = hPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, wPx, hPx);
  const fontPx = Math.max(11, (opts.fontSizePt / MM_TO_PT) * CANVAS_PX_PER_MM);
  ctx.font = `${opts.bold ? '700' : '400'} ${fontPx.toFixed(1)}px ${loadedFontFamily}`;
  ctx.fillStyle = opts.colorCss;
  ctx.textBaseline = 'middle';
  ctx.direction = opts.isRtl ? 'rtl' : 'ltr';

  const padX = Math.max(4, Math.round(0.9 * CANVAS_PX_PER_MM));
  let x = padX;
  if (opts.align === 'center') {
    ctx.textAlign = 'center';
    x = wPx / 2;
  } else if (opts.align === 'right') {
    ctx.textAlign = 'right';
    x = wPx - padX;
  } else {
    ctx.textAlign = 'left';
    x = padX;
  }

  ctx.fillText(text, x, hPx / 2, Math.max(8, wPx - padX * 2));
  return canvas.toDataURL('image/png');
}

export function formatDcmaValue(c: DcmaCheckResult): string {
  if (c.value === null || !Number.isFinite(c.value)) return 'N/A';
  if (c.unit === 'percent') return `${c.value.toFixed(1)}%`;
  if (c.unit === 'ratio') return c.value.toFixed(2);
  if (c.unit === 'days') return `${c.value >= 0 ? '+' : ''}${Math.round(c.value)}d`;
  return String(Math.round(c.value));
}

export function exportDcmaExcel(
  report: DcmaAuditReport,
  locale: 'en' | 'ar' = 'en',
): Uint8Array {
  const isAr = locale === 'ar';
  const wb = XLSX.utils.book_new();

  // Sheet 1: DCMA 14-Point Summary
  const summaryRows: Array<Record<string, string | number>> = [
    { '#': '', Check: 'Project', Actual: report.projectCode, Target: isAr ? report.projectNameAr : report.projectName, Count: '', Status: '', Formula: `Data Date: ${report.dataDate}` },
    { '#': '', Check: 'Active Baseline', Actual: isAr ? report.activeBaselineNameAr : report.activeBaselineName, Target: '', Count: '', Status: '', Formula: '' },
    { '#': '', Check: 'Overall Health Score', Actual: `${report.overallScore}%`, Target: `${report.passedCount} Passed / ${report.failedCount} Failed / ${report.naCount} N/A`, Count: '', Status: report.failedCount === 0 ? 'PASS' : 'REVIEW', Formula: 'Passed / Applicable checks' },
    { '#': '', Check: '', Actual: '', Target: '', Count: '', Status: '', Formula: '' },
    ...report.checks.map((c) => ({
      '#': c.index,
      Check: isAr ? c.titleAr : c.titleEn,
      Actual: formatDcmaValue(c),
      Target: c.thresholdLabel,
      Count: c.denominator > 0 ? `${c.numerator} / ${c.denominator}` : `${c.numerator}`,
      Status: c.status.toUpperCase(),
      Formula: c.formulaNote,
    })),
  ];
  const wsSum = XLSX.utils.json_to_sheet(summaryRows);
  wsSum['!cols'] = [{ wch: 5 }, { wch: 38 }, { wch: 16 }, { wch: 24 }, { wch: 14 }, { wch: 10 }, { wch: 42 }];
  XLSX.utils.book_append_sheet(wb, wsSum, 'DCMA 14-Point Summary');

  // Sheet 2: Offending Items
  const offRows: Array<Record<string, string | number>> = [];
  for (const c of report.checks) {
    for (const item of c.offendingItems) {
      offRows.push({
        'Check #': c.index,
        Check: isAr ? c.titleAr : c.titleEn,
        Type: item.kind === 'dependency' ? 'Relationship' : 'Activity',
        Code: item.code,
        Name: isAr ? item.nameAr : item.name,
        Reason: isAr ? item.reasonAr : item.reasonEn,
        Value: item.metricValue ?? '',
      });
    }
  }
  const wsOff = XLSX.utils.json_to_sheet(
    offRows.length > 0
      ? offRows
      : [{ 'Check #': '', Check: isAr ? 'لا توجد مخالفات' : 'No offending items detected', Type: '', Code: '', Name: '', Reason: '', Value: '' }],
  );
  wsOff['!cols'] = [{ wch: 9 }, { wch: 34 }, { wch: 13 }, { wch: 20 }, { wch: 34 }, { wch: 42 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, wsOff, 'Offending Items');

  // Sheet 3: Thresholds Used
  const t = report.thresholds;
  const d = DEFAULT_DCMA_THRESHOLDS;
  const thrRows = [
    { Parameter: 'Logic Missing Max (%)', Active: t.logicMaxPct, 'Official DCMA Default': d.logicMaxPct },
    { Parameter: 'Leads Max (%)', Active: t.leadsMaxPct, 'Official DCMA Default': d.leadsMaxPct },
    { Parameter: 'Lags Max (%)', Active: t.lagsMaxPct, 'Official DCMA Default': d.lagsMaxPct },
    { Parameter: 'Non-FS Relationships Max (%)', Active: t.nonFsMaxPct, 'Official DCMA Default': d.nonFsMaxPct },
    { Parameter: 'Hard Constraints Max (%)', Active: t.hardConstraintsMaxPct, 'Official DCMA Default': d.hardConstraintsMaxPct },
    { Parameter: 'High Float Days', Active: t.highFloatDays, 'Official DCMA Default': d.highFloatDays },
    { Parameter: 'High Float Max (%)', Active: t.highFloatMaxPct, 'Official DCMA Default': d.highFloatMaxPct },
    { Parameter: 'Negative Float Max (%)', Active: t.negativeFloatMaxPct, 'Official DCMA Default': d.negativeFloatMaxPct },
    { Parameter: 'High Duration Days', Active: t.highDurationDays, 'Official DCMA Default': d.highDurationDays },
    { Parameter: 'High Duration Max (%)', Active: t.highDurationMaxPct, 'Official DCMA Default': d.highDurationMaxPct },
    { Parameter: 'Invalid Dates Max Count', Active: t.invalidDatesMaxCount, 'Official DCMA Default': d.invalidDatesMaxCount },
    { Parameter: 'Missing Resources Max (%)', Active: t.missingResourcesMaxPct, 'Official DCMA Default': d.missingResourcesMaxPct },
    { Parameter: 'Missed Tasks Max (%)', Active: t.missedTasksMaxPct, 'Official DCMA Default': d.missedTasksMaxPct },
    { Parameter: 'Critical Path Test Extension (d)', Active: t.criticalPathTestDays, 'Official DCMA Default': d.criticalPathTestDays },
    { Parameter: 'CPLI Minimum Ratio', Active: t.cpliMin, 'Official DCMA Default': d.cpliMin },
    { Parameter: 'BEI Minimum Ratio', Active: t.beiMin, 'Official DCMA Default': d.beiMin },
  ];
  const wsThr = XLSX.utils.json_to_sheet(thrRows);
  wsThr['!cols'] = [{ wch: 34 }, { wch: 14 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, wsThr, 'Thresholds Used');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

export async function exportDcmaPdf(
  report: DcmaAuditReport,
  locale: 'en' | 'ar' = 'en',
): Promise<Uint8Array> {
  const isAr = locale === 'ar';
  await ensureArabicCanvasFont();

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });

  // Header Banner (white HarfBuzz-shaped Arabic when Arabic locale)
  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 297, 24, 'F');
  const titleStr = isAr
    ? `تقرير تقييم جودة الجدول الزمني (DCMA 14-Point) — ${report.projectNameAr}`
    : `DCMA 14-Point Schedule Quality Assessment — ${report.projectName}`;
  const subStr = isAr
    ? `${report.projectCode}  |  تاريخ البيانات: ${report.dataDate}  |  خط الأساس: ${report.activeBaselineNameAr}`
    : `${report.projectCode}   |   Data Date: ${report.dataDate}   |   Baseline: ${report.activeBaselineName}`;

  if (isAr) {
    const titlePng = renderTextToPng(titleStr, 269, 9, { fontSizePt: 12.5, bold: true, align: 'right', colorCss: '#ffffff', isRtl: true });
    const subPng = renderTextToPng(subStr, 269, 6.5, { fontSizePt: 8, align: 'right', colorCss: '#dbeafe', isRtl: true });
    if (titlePng) doc.addImage(titlePng, 'PNG', 14, 3.5, 269, 9, undefined, 'FAST');
    if (subPng) doc.addImage(subPng, 'PNG', 14, 14, 269, 6.5, undefined, 'FAST');
  } else {
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.text(titleStr, 14, 10.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(subStr, 14, 18);
  }

  // Score Summary Cards
  const scoreColor: [number, number, number] =
    report.overallScore >= 85 ? [5, 150, 105] : report.overallScore >= 65 ? [217, 119, 6] : [220, 38, 38];
  const cards: Array<[string, string, [number, number, number]]> = [
    ['Overall Score', `${report.overallScore}%`, scoreColor],
    ['Passed', `${report.passedCount} / ${report.passedCount + report.failedCount}`, [5, 150, 105]],
    ['Failed', `${report.failedCount}`, [220, 38, 38]],
    ['N/A', `${report.naCount}`, [100, 116, 139]],
    [
      'Critical Path Test',
      report.criticalPathTest.passed === null
        ? 'N/A'
        : `${report.criticalPathTest.passed ? 'PASS' : 'FAIL'} (+${report.criticalPathTest.deltaWorkingDays ?? 0}d)`,
      report.criticalPathTest.passed ? [5, 150, 105] : [220, 38, 38],
    ],
    ['CPLI', report.cpliDetails.value !== null ? report.cpliDetails.value.toFixed(2) : 'N/A', [15, 23, 42]],
    ['BEI', report.beiDetails.value !== null ? report.beiDetails.value.toFixed(2) : 'N/A', [15, 23, 42]],
  ];

  const cardW = 36.5;
  const gap = 2.25;
  cards.forEach(([label, val, rgb], i) => {
    const x = 14 + i * (cardW + gap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, 29, cardW, 17, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(label, x + 2.5, 34.5);
    doc.setFontSize(9.5);
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    doc.text(val, x + 2.5, 42);
  });

  // Helper to draw crisp Canvas Arabic inside autoTable cells (zero mojibake!)
  const renderCellArabicOverlays = (
    data: Parameters<NonNullable<Parameters<typeof autoTable>[1]['didDrawCell']>>[0],
    arabicTextMap: Map<string, { text: string; colorCss: string; bold: boolean; align: 'left' | 'center' | 'right' }>,
  ) => {
    const key = `${data.section}:${data.row.index}:${data.column.index}`;
    const entry = arabicTextMap.get(key);
    if (!entry) return;
    const png = renderTextToPng(entry.text, data.cell.width, data.cell.height, {
      fontSizePt: data.section === 'head' ? 7.2 : 6.9,
      bold: entry.bold,
      align: entry.align,
      colorCss: entry.colorCss,
      isRtl: true,
    });
    if (png) {
      doc.addImage(png, 'PNG', data.cell.x, data.cell.y, data.cell.width, data.cell.height, undefined, 'FAST');
    }
  };

  // Page 1: 14-Point Scorecard Table
  const p1Arabic = new Map<string, { text: string; colorCss: string; bold: boolean; align: 'left' | 'center' | 'right' }>();
  const p1HeadRaw = isAr
    ? ['#', 'الفحص', 'القيمة الفعلية', 'الحد المستهدف', 'العدد', 'الحالة', 'المعادلة / الملاحظة']
    : ['#', 'Check Name', 'Actual', 'Target', 'Count', 'Status', 'Formula / Note'];
  const p1Head = p1HeadRaw.map((h, colIdx) => {
    if (hasArabic(h)) {
      p1Arabic.set(`head:0:${colIdx}`, { text: h, colorCss: '#ffffff', bold: true, align: 'center' });
      return '';
    }
    return h;
  });

  const p1Body = report.checks.map((c, rIdx) => {
    const title = isAr ? c.titleAr : c.titleEn;
    if (hasArabic(title)) {
      p1Arabic.set(`body:${rIdx}:1`, { text: title, colorCss: '#0f172a', bold: false, align: 'right' });
    }
    return [
      c.index,
      hasArabic(title) ? '' : title,
      formatDcmaValue(c),
      asciiSafe(c.thresholdLabel),
      c.denominator > 0 ? `${c.numerator}/${c.denominator}` : String(c.numerator),
      c.status.toUpperCase(),
      asciiSafe(c.formulaNote),
    ];
  });

  autoTable(doc, {
    startY: 51,
    head: [p1Head],
    body: p1Body,
    styles: {
      fontSize: 7.2,
      font: 'helvetica',
      cellPadding: 2.1,
      minCellHeight: 7.4,
    },
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold', minCellHeight: 8 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 70, halign: isAr ? 'right' : 'left' },
      2: { cellWidth: 20, halign: 'center' },
      3: { cellWidth: 32, halign: 'center' },
      4: { cellWidth: 20, halign: 'center' },
      5: { cellWidth: 16, halign: 'center' },
      6: { halign: 'left' },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 5) {
        const val = String(data.cell.raw);
        if (val === 'PASS') data.cell.styles.textColor = [5, 150, 105];
        else if (val === 'FAIL') data.cell.styles.textColor = [220, 38, 38];
        else data.cell.styles.textColor = [100, 116, 139];
        data.cell.styles.fontStyle = 'bold';
      }
    },
    didDrawCell: (data) => renderCellArabicOverlays(data, p1Arabic),
    margin: { left: 14, right: 14 },
  });

  // Page 2: Offending Items Summary
  const allOffending: Array<{ idx: number; check: string; code: string; name: string; reason: string }> = [];
  for (const c of report.checks) {
    for (const item of c.offendingItems.slice(0, 60)) {
      allOffending.push({
        idx: c.index,
        check: isAr ? c.titleAr : c.titleEn,
        code: asciiSafe(item.code),
        name: isAr ? item.nameAr : item.name,
        reason: isAr ? item.reasonAr : asciiSafe(item.reasonEn),
      });
    }
  }
  if (allOffending.length > 0) {
    doc.addPage('a4', 'landscape');
    doc.setFillColor(29, 78, 216);
    doc.rect(0, 0, 297, 15, 'F');
    const p2Title = isAr
      ? 'قائمة العناصر المخالفة لمعايير DCMA'
      : 'DCMA Offending Activities & Relationships';
    if (isAr) {
      const p2Png = renderTextToPng(p2Title, 269, 9, { fontSizePt: 11, bold: true, align: 'right', colorCss: '#ffffff', isRtl: true });
      if (p2Png) doc.addImage(p2Png, 'PNG', 14, 3, 269, 9, undefined, 'FAST');
    } else {
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text(p2Title, 14, 10);
    }

    const p2Arabic = new Map<string, { text: string; colorCss: string; bold: boolean; align: 'left' | 'center' | 'right' }>();
    const p2HeadRaw = isAr
      ? ['#', 'الفحص', 'الرمز', 'النشاط', 'سبب المخالفة']
      : ['#', 'Check', 'Code', 'Name', 'Reason'];
    const p2Head = p2HeadRaw.map((h, colIdx) => {
      if (hasArabic(h)) {
        p2Arabic.set(`head:0:${colIdx}`, { text: h, colorCss: '#ffffff', bold: true, align: 'center' });
        return '';
      }
      return h;
    });

    const p2Body = allOffending.slice(0, 120).map((row, rIdx) => {
      if (hasArabic(row.check)) {
        p2Arabic.set(`body:${rIdx}:1`, { text: row.check, colorCss: '#0f172a', bold: false, align: 'right' });
      }
      if (hasArabic(row.name)) {
        p2Arabic.set(`body:${rIdx}:3`, { text: row.name, colorCss: '#0f172a', bold: false, align: 'right' });
      }
      if (hasArabic(row.reason)) {
        p2Arabic.set(`body:${rIdx}:4`, { text: row.reason, colorCss: '#b91c1c', bold: false, align: 'right' });
      }
      return [
        row.idx,
        hasArabic(row.check) ? '' : row.check,
        row.code,
        hasArabic(row.name) ? '' : row.name,
        hasArabic(row.reason) ? '' : row.reason,
      ];
    });

    autoTable(doc, {
      startY: 20,
      head: [p2Head],
      body: p2Body,
      styles: {
        fontSize: 6.9,
        font: 'helvetica',
        cellPadding: 1.9,
        minCellHeight: 6.8,
      },
      headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold', minCellHeight: 7.5 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 8, halign: 'center' },
        1: { cellWidth: 62 },
        2: { cellWidth: 28, halign: 'center' },
        3: { cellWidth: 72 },
        4: { halign: isAr ? 'right' : 'left' },
      },
      didDrawCell: (data) => renderCellArabicOverlays(data, p2Arabic),
      margin: { left: 14, right: 14 },
    });
  }

  return new Uint8Array(doc.output('arraybuffer'));
}
