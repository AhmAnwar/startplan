/**
 * Financial Periods & Store Period Performance Exporters:
 * - Multi-sheet Excel (.xlsx): Periods Summary, Activity Deltas, Resource Deltas
 * - Executive PDF Report (EN LTR & AR RTL using Canvas 2D HarfBuzz 300 DPI + NotoSansArabic-Regular.ttf)
 */

import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Project } from '@/types/domain';
import type { FinancialPeriod, PeriodPerformanceSnapshot } from '@/types/financialPeriods';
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
      const face = new FontFace('StartPlanPeriodNotoArabic', buf);
      const loaded = await face.load();
      document.fonts.add(loaded);
      fontFamily = "'StartPlanPeriodNotoArabic', 'Cairo', sans-serif";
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

function fmtNum(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function exportPeriodPerformanceExcel(
  periods: FinancialPeriod[],
  snapshots: PeriodPerformanceSnapshot[],
  baseCurrency: string,
  locale: 'en' | 'ar' = 'en',
): Uint8Array {
  const isAr = locale === 'ar';
  const wb = XLSX.utils.book_new();
  const snapMap = new Map(snapshots.map((s) => [s.periodId, s]));
  const sortedPeriods = [...periods].sort((a, b) => a.startDate.localeCompare(b.startDate));

  // Sheet 1: Periods Summary
  const summaryRows = sortedPeriods.map((p) => {
    const snap = snapMap.get(p.id);
    return {
      Period: p.name,
      Start: p.startDate,
      End: p.endDate,
      Status: p.status.toUpperCase(),
      Currency: snap?.baseCurrency ?? baseCurrency,
      'This Period PV': snap ? snap.pvPeriod : '',
      'This Period EV': snap ? snap.evPeriod : '',
      'This Period AC': snap ? snap.acPeriod : '',
      'Cum PV': snap ? snap.pvCum : '',
      'Cum EV': snap ? snap.evCum : '',
      'Cum AC': snap ? snap.acCum : '',
      'Cum SPI': snap?.spiCum !== null && snap?.spiCum !== undefined ? Number(snap.spiCum.toFixed(3)) : '',
      'Cum CPI': snap?.cpiCum !== null && snap?.cpiCum !== undefined ? Number(snap.cpiCum.toFixed(3)) : '',
      'Stored At': p.storedAt ?? '',
      Notes: p.notes ?? '',
    };
  });
  const wsSum = XLSX.utils.json_to_sheet(
    summaryRows.length > 0
      ? summaryRows
      : [{ Period: isAr ? 'لا توجد فترات مالية' : 'No financial periods defined' }],
  );
  wsSum['!cols'] = [
    { wch: 28 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 9 },
    { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 15 },
    { wch: 15 }, { wch: 10 }, { wch: 10 }, { wch: 22 }, { wch: 26 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSum, 'Periods Summary');

  // Sheet 2: Activity Deltas
  const actRows: Record<string, string | number>[] = [];
  for (const p of sortedPeriods) {
    const snap = snapMap.get(p.id);
    if (!snap) continue;
    for (const a of snap.activitySnapshots) {
      if (a.evCum === 0 && a.acCum === 0 && a.evThisPeriod === 0 && a.acThisPeriod === 0) continue;
      actRows.push({
        Period: p.name,
        'Activity ID': a.activityCode,
        Name: isAr ? a.nameAr : a.name,
        'This Period EV': a.evThisPeriod,
        'This Period AC': a.acThisPeriod,
        'Cum EV': a.evCum,
        'Cum AC': a.acCum,
        'Physical %': a.physicalPercentAtClose,
      });
    }
  }
  const wsAct = XLSX.utils.json_to_sheet(
    actRows.length > 0
      ? actRows
      : [{ Period: isAr ? 'لا توجد لقطات أنشطة مغلقة' : 'No closed activity snapshots stored yet' }],
  );
  wsAct['!cols'] = [{ wch: 26 }, { wch: 12 }, { wch: 30 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, wsAct, 'Activity Deltas');

  // Sheet 3: Resource Deltas
  const resRows: Record<string, string | number>[] = [];
  for (const p of sortedPeriods) {
    const snap = snapMap.get(p.id);
    if (!snap) continue;
    for (const r of snap.resourceSnapshots) {
      if (r.actualCostCum === 0 && r.actualUnitsThisPeriod === 0 && r.actualCostThisPeriod === 0) continue;
      resRows.push({
        Period: p.name,
        'Resource Code': r.resourceCode,
        Name: isAr ? r.nameAr : r.name,
        'Units This Period': r.actualUnitsThisPeriod,
        'Cost This Period': r.actualCostThisPeriod,
        'Cum Cost': r.actualCostCum,
      });
    }
  }
  const wsRes = XLSX.utils.json_to_sheet(
    resRows.length > 0
      ? resRows
      : [{ Period: isAr ? 'لا توجد لقطات موارد مغلقة' : 'No closed resource snapshots stored yet' }],
  );
  wsRes['!cols'] = [{ wch: 26 }, { wch: 14 }, { wch: 28 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, wsRes, 'Resource Deltas');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

export async function exportPeriodPerformancePdf(
  project: Project,
  periods: FinancialPeriod[],
  snapshots: PeriodPerformanceSnapshot[],
  locale: 'en' | 'ar' = 'en',
): Promise<Uint8Array> {
  const isAr = locale === 'ar';
  await ensureFont();

  const snapMap = new Map(snapshots.map((s) => [s.periodId, s]));
  const sortedPeriods = [...periods].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const closedCount = sortedPeriods.filter((p) => p.status === 'closed').length;

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 297, 22, 'F');

  const title = isAr
    ? `تقرير أداء الفترات المالية (Store Period Performance) — ${project.nameAr}`
    : `Financial Periods & Store Period Performance — ${project.name}`;
  const sub = isAr
    ? `${project.code}  |  تاريخ البيانات: \u2066${project.dataDate}\u2069  |  العملة: ${project.baseCurrency}  |  المغلقة: \u2066${closedCount} / ${sortedPeriods.length}\u2069`
    : `${project.code}   |   Data Date: ${project.dataDate}   |   Currency: ${project.baseCurrency}   |   Closed: ${closedCount} / ${sortedPeriods.length}`;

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
    ? ['الفترة', 'البداية', 'النهاية', 'الحالة', 'AC الفترة', 'EV الفترة', 'AC التراكمي', 'EV التراكمي', 'ملاحظات']
    : ['Period', 'Start', 'End', 'Status', 'Period AC', 'Period EV', 'Cum AC', 'Cum EV', 'Notes'];

  const head = headRaw.map((h, ci) => {
    if (hasArabic(h)) {
      arabicMap.set(`head:0:${ci}`, { text: h, colorCss: '#ffffff', bold: true, align: 'center' });
      return '';
    }
    return h;
  });

  const body =
    sortedPeriods.length > 0
      ? sortedPeriods.map((p, ri) => {
          const snap = snapMap.get(p.id);
          const statusText = isAr ? (p.status === 'closed' ? 'مغلقة' : 'مفتوحة') : p.status.toUpperCase();
          if (hasArabic(p.name)) {
            arabicMap.set(`body:${ri}:0`, { text: p.name, colorCss: '#0f172a', bold: true, align: 'right' });
          }
          if (hasArabic(statusText)) {
            arabicMap.set(`body:${ri}:3`, {
              text: statusText,
              colorCss: p.status === 'closed' ? '#047857' : '#1d4ed8',
              bold: true,
              align: 'center',
            });
          }
          if (p.notes && hasArabic(p.notes)) {
            arabicMap.set(`body:${ri}:8`, { text: p.notes, colorCss: '#334155', bold: false, align: 'right' });
          }
          return [
            hasArabic(p.name) ? '' : p.name,
            p.startDate,
            p.endDate,
            hasArabic(statusText) ? '' : statusText,
            snap ? fmtNum(snap.acPeriod) : '—',
            snap ? fmtNum(snap.evPeriod) : '—',
            snap ? fmtNum(snap.acCum) : '—',
            snap ? fmtNum(snap.evCum) : '—',
            p.notes && hasArabic(p.notes) ? '' : (p.notes ?? ''),
          ];
        })
      : [[isAr ? '' : 'No financial periods defined', '—', '—', '—', '—', '—', '—', '—', '']];

  if (sortedPeriods.length === 0 && isAr) {
    arabicMap.set('body:0:0', { text: 'لا توجد فترات مالية', colorCss: '#64748b', bold: false, align: 'right' });
  }

  autoTable(doc, {
    startY: 28,
    head: [head],
    body,
    styles: { fontSize: 7.4, font: 'helvetica', cellPadding: 2, minCellHeight: 7.5 },
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 50, halign: isAr ? 'right' : 'left' },
      1: { cellWidth: 22, halign: 'center' },
      2: { cellWidth: 22, halign: 'center' },
      3: { cellWidth: 20, halign: 'center' },
      4: { cellWidth: 26, halign: 'right' },
      5: { cellWidth: 26, halign: 'right' },
      6: { cellWidth: 28, halign: 'right' },
      7: { cellWidth: 28, halign: 'right' },
      8: { halign: isAr ? 'right' : 'left' },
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
      if (png) {
        doc.addImage(png, 'PNG', data.cell.x, data.cell.y, data.cell.width, data.cell.height, undefined, 'FAST');
      }
    },
    margin: { left: 14, right: 14 },
  });

  return new Uint8Array(doc.output('arraybuffer'));
}
