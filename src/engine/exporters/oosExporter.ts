/**
 * Out-of-Sequence (OOS) & 3-Mode Schedule Logic Comparison Exporters:
 * - Multi-sheet Excel (.xlsx): 3-Mode Summary, Out-of-Sequence Links, Shifted Activities
 * - Executive PDF Report (EN LTR & AR RTL using Canvas 2D HarfBuzz 300 DPI + NotoSansArabic-Regular.ttf)
 */

import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { LogicModeComparisonReport } from '@/engine/outOfSequence';
import type { ScheduleLogicMode } from '@/types/domain';
import { hasArabic } from '@/utils/arabicPdf';

const MM_TO_PT = 2.83465;
const CANVAS_PX_PER_MM = 11.81;

let fontPromise: Promise<boolean> | null = null;
let fontFamily = "'Cairo', 'Segoe UI', sans-serif";

async function ensureFont(): Promise<boolean> {
  if (fontPromise) return fontPromise;
  fontPromise = (async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}fonts/NotoSansArabic-Regular.ttf`);
      if (!res.ok) return false;
      const buf = await res.arrayBuffer();
      const face = new FontFace('StartPlanOosNotoArabic', buf);
      const loaded = await face.load();
      document.fonts.add(loaded);
      fontFamily = "'StartPlanOosNotoArabic', 'Cairo', sans-serif";
      return true;
    } catch {
      return false;
    }
  })();
  return fontPromise;
}

function renderTextPng(
  text: string,
  widthMm: number,
  heightMm: number,
  opts: { fontSizePt: number; bold?: boolean; align?: 'left' | 'center' | 'right'; colorCss: string; isRtl?: boolean },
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
  ctx.font = `${opts.bold ? '700' : '400'} ${fontPx.toFixed(1)}px ${fontFamily}`;
  ctx.fillStyle = opts.colorCss;
  ctx.textBaseline = 'middle';
  ctx.direction = opts.isRtl ? 'rtl' : 'ltr';
  const padX = Math.max(4, Math.round(0.9 * CANVAS_PX_PER_MM));
  const x = opts.align === 'center' ? wPx / 2 : opts.align === 'right' ? wPx - padX : padX;
  ctx.textAlign = opts.align ?? 'left';
  ctx.fillText(text, x, hPx / 2, Math.max(8, wPx - padX * 2));
  return canvas.toDataURL('image/png');
}

function modeLabel(mode: ScheduleLogicMode, isAr: boolean): string {
  if (mode === 'retained_logic') return isAr ? 'المنطق المحتفظ به' : 'Retained Logic';
  if (mode === 'progress_override') return isAr ? 'تجاوز التقدم' : 'Progress Override';
  return isAr ? 'التواريخ الفعلية' : 'Actual Dates';
}

export function exportOosExcel(
  report: LogicModeComparisonReport,
  locale: 'en' | 'ar' = 'en',
): Uint8Array {
  const isAr = locale === 'ar';
  const wb = XLSX.utils.book_new();

  const summaryRows = report.modes.map((m) => ({
    Mode: modeLabel(m.mode, isAr),
    'Project Finish': m.projectFinishDate,
    'Duration (Working Days)': m.workingDurationDays,
    'Δ Finish vs Retained (d)': m.deltaFinishDays,
    'Critical Count': m.criticalCount,
    'Negative Float Count': m.negativeFloatCount,
  }));
  const wsSum = XLSX.utils.json_to_sheet(summaryRows);
  wsSum['!cols'] = [{ wch: 24 }, { wch: 15 }, { wch: 22 }, { wch: 22 }, { wch: 15 }, { wch: 20 }];
  XLSX.utils.book_append_sheet(wb, wsSum, '3-Mode Summary');

  const oosRows = report.oosItems.map((item) => ({
    Predecessor: item.predecessorCode,
    'Pred Name': isAr ? item.predecessorNameAr : item.predecessorName,
    Successor: item.successorCode,
    'Succ Name': isAr ? item.successorNameAr : item.successorName,
    Type: `${item.type}${item.lagDays !== 0 ? (item.lagDays > 0 ? `+${item.lagDays}` : item.lagDays) : ''}`,
    'Pred Status': item.predecessorStatus,
    'Succ Status': item.successorStatus,
    'Overlap (d)': item.overlapDays,
    Severity: item.severity.toUpperCase(),
    Reason: isAr ? item.violationReasonAr : item.violationReasonEn,
  }));
  const wsOos = XLSX.utils.json_to_sheet(
    oosRows.length > 0 ? oosRows : [{ Predecessor: isAr ? 'لا توجد تعارضات تسلسل' : 'No Out-of-Sequence violations detected' }],
  );
  wsOos['!cols'] = [{ wch: 12 }, { wch: 28 }, { wch: 12 }, { wch: 28 }, { wch: 10 }, { wch: 13 }, { wch: 13 }, { wch: 11 }, { wch: 10 }, { wch: 44 }];
  XLSX.utils.book_append_sheet(wb, wsOos, 'Out-of-Sequence Links');

  const shiftRows = report.shiftedActivities.map((a) => ({
    'Activity ID': a.activityCode,
    Name: isAr ? a.nameAr : a.name,
    'Retained Start': a.retainedStart,
    'Retained Finish': a.retainedFinish,
    'Override Start': a.overrideStart,
    'Override Finish': a.overrideFinish,
    'Δ Finish (Override)': a.deltaFinishOverrideDays,
    'Actual Dates Finish': a.actualDatesFinish,
  }));
  const wsShift = XLSX.utils.json_to_sheet(
    shiftRows.length > 0 ? shiftRows : [{ 'Activity ID': isAr ? 'لا توجد أنشطة متأثرة' : 'No activities shifted across modes' }],
  );
  XLSX.utils.book_append_sheet(wb, wsShift, 'Shifted Activities');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

export async function exportOosPdf(
  report: LogicModeComparisonReport,
  locale: 'en' | 'ar' = 'en',
): Promise<Uint8Array> {
  const isAr = locale === 'ar';
  await ensureFont();

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 297, 22, 'F');

  const title = isAr
    ? `تقرير تعارضات التسلسل ومقارنة أوضاع الجدولة — ${report.projectNameAr}`
    : `Out-of-Sequence & 3-Mode Logic Comparison — ${report.projectName}`;
  const sub = isAr
    ? `${report.projectCode}  |  تاريخ البيانات: ${report.dataDate}  |  تعارضات التسلسل: ${report.oosItems.length}`
    : `${report.projectCode}   |   Data Date: ${report.dataDate}   |   OOS Links: ${report.oosItems.length}`;

  if (isAr) {
    const tPng = renderTextPng(title, 269, 8.5, { fontSizePt: 12, bold: true, align: 'right', colorCss: '#ffffff', isRtl: true });
    const sPng = renderTextPng(sub, 269, 6, { fontSizePt: 8, align: 'right', colorCss: '#dbeafe', isRtl: true });
    if (tPng) doc.addImage(tPng, 'PNG', 14, 3, 269, 8.5, undefined, 'FAST');
    if (sPng) doc.addImage(sPng, 'PNG', 14, 13, 269, 6, undefined, 'FAST');
  } else {
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(title, 14, 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(sub, 14, 17);
  }

  // 3-Mode Summary Cards
  const cardW = 86;
  const gap = 5.5;
  report.modes.forEach((m, i) => {
    const x = 14 + i * (cardW + gap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(x, 28, cardW, 24, 2, 2, 'FD');
    if (isAr) {
      const lbl = renderTextPng(modeLabel(m.mode, true), cardW - 6, 7, { fontSizePt: 9, bold: true, align: 'right', colorCss: '#1e3a8a', isRtl: true });
      if (lbl) doc.addImage(lbl, 'PNG', x + 3, 30, cardW - 6, 7, undefined, 'FAST');
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(30, 58, 138);
      doc.text(modeLabel(m.mode, false), x + 4, 35);
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(`Finish: ${m.projectFinishDate}   (Delta: ${m.deltaFinishDays >= 0 ? '+' : ''}${m.deltaFinishDays}d)`, x + 4, 42);
    doc.setTextColor(100, 116, 139);
    doc.text(`Duration: ${m.workingDurationDays}d   |   Critical: ${m.criticalCount}   |   Neg Float: ${m.negativeFloatCount}`, x + 4, 48);
  });

  // OOS Table
  const arabicMap = new Map<string, { text: string; colorCss: string; bold: boolean; align: 'left' | 'center' | 'right' }>();
  const headRaw = isAr
    ? ['السابق', 'اللاحق', 'النوع', 'التداخل (ي)', 'الخطورة', 'السبب']
    : ['Predecessor', 'Successor', 'Type', 'Overlap (d)', 'Severity', 'Reason'];
  const head = headRaw.map((h, ci) => {
    if (hasArabic(h)) {
      arabicMap.set(`head:0:${ci}`, { text: h, colorCss: '#ffffff', bold: true, align: 'center' });
      return '';
    }
    return h;
  });

  const body =
    report.oosItems.length > 0
      ? report.oosItems.map((item, ri) => {
          const reason = isAr ? item.violationReasonAr : item.violationReasonEn;
          if (hasArabic(reason)) {
            arabicMap.set(`body:${ri}:5`, { text: reason, colorCss: '#b91c1c', bold: false, align: 'right' });
          }
          return [
            item.predecessorCode,
            item.successorCode,
            `${item.type}${item.lagDays !== 0 ? (item.lagDays > 0 ? `+${item.lagDays}` : item.lagDays) : ''}`,
            item.overlapDays,
            item.severity.toUpperCase(),
            hasArabic(reason) ? '' : reason,
          ];
        })
      : [['—', '—', '—', '0', 'PASS', isAr ? '' : 'No Out-of-Sequence violations detected']];

  if (report.oosItems.length === 0 && isAr) {
    arabicMap.set('body:0:5', { text: 'لا توجد تعارضات تسلسل في الجدول الحالي', colorCss: '#047857', bold: false, align: 'right' });
  }

  autoTable(doc, {
    startY: 58,
    head: [head],
    body,
    styles: { fontSize: 7.4, font: 'helvetica', cellPadding: 2, minCellHeight: 7.5 },
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 26, halign: 'center' },
      1: { cellWidth: 26, halign: 'center' },
      2: { cellWidth: 18, halign: 'center' },
      3: { cellWidth: 22, halign: 'center' },
      4: { cellWidth: 20, halign: 'center' },
      5: { halign: isAr ? 'right' : 'left' },
    },
    didDrawCell: (data) => {
      const entry = arabicMap.get(`${data.section}:${data.row.index}:${data.column.index}`);
      if (!entry) return;
      const png = renderTextPng(entry.text, data.cell.width, data.cell.height, {
        fontSizePt: data.section === 'head' ? 7.2 : 6.9,
        bold: entry.bold,
        align: entry.align,
        colorCss: entry.colorCss,
        isRtl: true,
      });
      if (png) doc.addImage(png, 'PNG', data.cell.x, data.cell.y, data.cell.width, data.cell.height, undefined, 'FAST');
    },
    margin: { left: 14, right: 14 },
  });

  return new Uint8Array(doc.output('arraybuffer'));
}
