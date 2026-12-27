/**
 * Resource Diagram Exporters:
 * - Multi-sheet Excel (.xlsx): Summary, Periods
 * - Executive PDF Report (EN LTR & AR RTL using Canvas 2D HarfBuzz 300 DPI + NotoSansArabic-Regular.ttf)
 */

import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Project } from '@/types/domain';
import type { ResourceDiagramReport } from '@/engine/resourceDiagram';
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
      const face = new FontFace('StartPlanDiagramNotoArabic', buf);
      const loaded = await face.load();
      document.fonts.add(loaded);
      fontFamily = "'StartPlanDiagramNotoArabic', 'Cairo', sans-serif";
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

function fmt(v: number): string {
  return v.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

export function exportResourceDiagramExcel(
  report: ResourceDiagramReport,
  scopeTitle: string,
): Uint8Array {
  const wb = XLSX.utils.book_new();
  const wsSum = XLSX.utils.json_to_sheet([
    { Metric: 'Scope', Value: scopeTitle },
    { Metric: 'Unit / Currency', Value: report.unitLabel },
    { Metric: 'Granularity', Value: report.granularity },
    { Metric: 'Peak Demand', Value: report.peakDemand },
    { Metric: 'Total Planned', Value: report.totalPlanned },
    { Metric: 'Total Actual', Value: report.totalActual },
    { Metric: 'Total Remaining', Value: report.totalRemaining },
    { Metric: 'Over-Allocated Periods', Value: report.overAllocatedPeriods },
  ]);
  wsSum['!cols'] = [{ wch: 24 }, { wch: 26 }];
  XLSX.utils.book_append_sheet(wb, wsSum, 'Summary');

  const wsRows = XLSX.utils.json_to_sheet(
    report.buckets.map((b) => ({
      Period: b.label,
      Start: b.startDate,
      End: b.endDate,
      Planned: b.planned,
      Actual: b.actual,
      Remaining: b.remaining,
      Forecast: b.totalForecast,
      Limit: b.limit,
      'Cum Planned': b.plannedCum,
      'Cum Actual': b.actualCum,
      'Over-Allocated': b.overAllocated ? 'YES' : 'NO',
    })),
  );
  wsRows['!cols'] = [
    { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 },
    { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 13 }, { wch: 13 }, { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRows, 'Periods');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

export async function exportResourceDiagramPdf(
  project: Project,
  report: ResourceDiagramReport,
  scopeTitle: string,
  locale: 'en' | 'ar' = 'en',
): Promise<Uint8Array> {
  const isAr = locale === 'ar';
  await ensureFont();

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 297, 22, 'F');

  const title = isAr
    ? `تقرير مخطط الموارد — ${scopeTitle}`
    : `Resource Diagram Report — ${scopeTitle}`;
  const sub = isAr
    ? `${project.code}  |  تاريخ البيانات: \u2066${project.dataDate}\u2069  |  الوحدة: ${report.unitLabel}  |  الذروة: \u2066${fmt(report.peakDemand)}\u2069`
    : `${project.code}   |   Data Date: ${project.dataDate}   |   Unit: ${report.unitLabel}   |   Peak: ${fmt(report.peakDemand)}`;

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

  const arabicMap = new Map<string, { text: string; colorCss: string; bold: boolean; align: 'left' | 'center' | 'right' }>();
  const headRaw = isAr
    ? ['الفترة', 'البداية', 'النهاية', 'المخطط', 'الفعلي', 'المتبقي', 'الحد', 'تراكمي مخطط', 'تجاوز؟']
    : ['Period', 'Start', 'End', 'Planned', 'Actual', 'Remaining', 'Limit', 'Cum Planned', 'Over?'];
  const head = headRaw.map((h, ci) => {
    if (hasArabic(h)) {
      arabicMap.set(`head:0:${ci}`, { text: h, colorCss: '#ffffff', bold: true, align: 'center' });
      return '';
    }
    return h;
  });

  const body = report.buckets.map((b) => [
    b.label,
    b.startDate,
    b.endDate,
    fmt(b.planned),
    fmt(b.actual),
    fmt(b.remaining),
    fmt(b.limit),
    fmt(b.plannedCum),
    b.overAllocated ? 'OVER' : 'OK',
  ]);

  autoTable(doc, {
    startY: 28,
    head: [head],
    body,
    styles: { fontSize: 7.4, font: 'helvetica', cellPadding: 1.8, minCellHeight: 6.8 },
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    didDrawCell: (data) => {
      const entry = arabicMap.get(`${data.section}:${data.row.index}:${data.column.index}`);
      if (!entry) return;
      const png = renderTextPng(entry.text, data.cell.width, data.cell.height, {
        fontSizePt: 7.2,
        bold: entry.bold,
        align: entry.align,
        colorCss: entry.colorCss,
        isRtl: true,
      });
      if (png) {
        doc.addImage(png, 'PNG', data.cell.x, data.cell.y, data.cell.width, data.cell.height, undefined, 'FAST');
      }
    },
    margin: { left: 14, right: 14 },
  });

  return new Uint8Array(doc.output('arraybuffer'));
}
