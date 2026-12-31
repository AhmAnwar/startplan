/**
 * Excel & PDF Exporters for the Primavera P6 F9 Schedule Log.
 * Uses SheetJS (`xlsx`) for Excel and jsPDF + Canvas 2D HarfBuzz Arabic shaping for PDF.
 */

import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import type { Locale } from '@/types/domain';
import type { P6LogOffender, P6ScheduleLogReport } from '../p6ScheduleLog';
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
      const face = new FontFace('StartPlanF9NotoArabic', buf);
      const loaded = await face.load();
      document.fonts.add(loaded);
      fontFamily = "'StartPlanF9NotoArabic', 'Cairo', sans-serif";
      return true;
    } catch {
      return false;
    }
  })();
  return fontPromise;
}

function renderArabicPng(
  text: string,
  widthMm: number,
  heightMm: number,
  opts: { fontSizePt: number; bold?: boolean; align?: 'left' | 'right'; colorCss: string; isRtl?: boolean },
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
  const align = opts.align ?? 'left';
  ctx.textAlign = align;
  ctx.fillText(text, align === 'right' ? wPx - 8 : 8, hPx / 2);
  return canvas.toDataURL('image/png');
}

export function exportP6LogExcel(
  report: P6ScheduleLogReport,
  projectCode: string,
  locale: Locale,
): Uint8Array {
  const isAr = locale === 'ar';
  const wb = XLSX.utils.book_new();

  const s = report.statistics;
  const summaryRows = [
    { Metric: isAr ? 'المشروع' : 'Project', Value: projectCode },
    { Metric: isAr ? 'تاريخ البيانات' : 'Data Date', Value: report.dataDate },
    { Metric: isAr ? 'المشاريع' : 'Projects', Value: s.projects },
    { Metric: isAr ? 'إجمالي الأنشطة' : 'Total Activities', Value: s.totalActivities },
    { Metric: isAr ? 'لم يبدأ' : 'Not Started', Value: s.notStarted },
    { Metric: isAr ? 'قيد التنفيذ' : 'In Progress', Value: s.inProgress },
    { Metric: isAr ? 'مكتمل' : 'Completed', Value: s.completed },
    { Metric: isAr ? 'إجمالي العلاقات' : 'Relationships', Value: s.totalRelationships },
    { Metric: isAr ? 'الأنشطة المقيدة' : 'Constrained Activities', Value: s.constrainedActivities },
    { Metric: isAr ? 'خارج التسلسل — الإجمالي (P6)' : 'OOS Activities (Total P6)', Value: report.outOfSequence.totalActivities },
    { Metric: isAr ? 'خارج التسلسل — نشط' : 'OOS Activities (Active)', Value: report.outOfSequence.activeActivities },
    { Metric: isAr ? 'خارج التسلسل — تاريخي' : 'OOS Activities (Historical)', Value: report.outOfSequence.historicalActivities },
    { Metric: isAr ? 'بدون سابقات (الكل / غير مكتمل)' : 'Without Predecessors (All / Inc)', Value: `${report.withoutPredecessors.all.length} / ${report.withoutPredecessors.incomplete.length}` },
    { Metric: isAr ? 'بدون لاحقات (الكل / غير مكتمل)' : 'Without Successors (All / Inc)', Value: `${report.withoutSuccessors.all.length} / ${report.withoutSuccessors.incomplete.length}` },
    { Metric: isAr ? 'معالم بعلاقات غير قياسية' : 'Milestones w/ Invalid Links', Value: report.invalidMilestoneLinks.length },
    { Metric: isAr ? 'تواريخ فعلية > تاريخ البيانات' : 'Actual Dates > Data Date', Value: report.actualDatesAfterDataDate.length },
    { Metric: isAr ? 'قيود غير متحققة' : 'Unsatisfied Constraints', Value: report.unsatisfiedConstraints.length },
    { Metric: isAr ? 'علاقات غير متحققة' : 'Unsatisfied Relationships', Value: report.unsatisfiedRelationships.length },
    { Metric: isAr ? 'الأنشطة الحرجة' : 'Critical Activities', Value: report.criticalActivities.length },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'F9 Summary');

  const toSheetRows = (category: string, list: P6LogOffender[]) =>
    list.map((x) => ({
      Category: category,
      ActivityID: x.activityCode,
      Name: isAr ? x.nameAr : x.name,
      Status: x.status,
      Detail: isAr ? x.reasonAr : x.reasonEn,
    }));

  const detailRows = [
    ...toSheetRows('OOS', report.outOfSequence.activities),
    ...toSheetRows('No Predecessor (All)', report.withoutPredecessors.all),
    ...toSheetRows('No Successor (All)', report.withoutSuccessors.all),
    ...toSheetRows('Invalid Milestone Link', report.invalidMilestoneLinks),
    ...toSheetRows('Actual > Data Date', report.actualDatesAfterDataDate),
    ...toSheetRows('Unsatisfied Constraint', report.unsatisfiedConstraints),
    ...toSheetRows('Unsatisfied Relationship', report.unsatisfiedRelationships),
    ...toSheetRows('Critical', report.criticalActivities),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'F9 Details');

  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(buf);
}

export async function exportP6LogPdf(
  report: P6ScheduleLogReport,
  projectCode: string,
  locale: Locale,
): Promise<Uint8Array> {
  const isAr = locale === 'ar';
  if (isAr) await ensureFont();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  let y = 16;

  const drawLine = (text: string, x: number, size: number, bold = false, color: [number, number, number] = [30, 41, 59]) => {
    if (hasArabic(text) && typeof document !== 'undefined') {
      const boxW = 140;
      const boxH = Math.max(6, size * 0.52);
      const png = renderArabicPng(text, boxW, boxH, {
        fontSizePt: size,
        bold,
        align: isAr ? 'right' : 'left',
        colorCss: `rgb(${color[0]},${color[1]},${color[2]})`,
        isRtl: isAr,
      });
      if (png) {
        doc.addImage(png, 'PNG', isAr ? x - boxW : x, y - boxH * 0.65, boxW, boxH);
        return;
      }
    }
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(color[0], color[1], color[2]);
    doc.text(text, x, y, { align: isAr ? 'right' : 'left' });
  };

  const title = isAr
    ? `سجل جدولة Primavera P6 (F9 Log) — ${projectCode}`
    : `Primavera P6 Schedule Log (F9) — ${projectCode}`;
  drawLine(title, isAr ? pageW - 14 : 14, 14, true, [15, 23, 42]);
  y += 7;
  drawLine(
    `${isAr ? 'تاريخ البيانات:' : 'Data Date:'} ${report.dataDate}`,
    isAr ? pageW - 14 : 14,
    9.5,
    false,
    [100, 116, 139],
  );
  y += 10;

  const rows: Array<[string, string]> = [
    [isAr ? 'المشاريع' : 'Projects', String(report.statistics.projects)],
    [isAr ? 'إجمالي الأنشطة' : 'Total Activities', `${report.statistics.totalActivities} (NS:${report.statistics.notStarted} / IP:${report.statistics.inProgress} / C:${report.statistics.completed})`],
    [isAr ? 'العلاقات المنطقية' : 'Relationships', String(report.statistics.totalRelationships)],
    [isAr ? 'الأنشطة المقيدة' : 'Constrained Activities', String(report.statistics.constrainedActivities)],
    [isAr ? 'الأنشطة الخارجة عن التسلسل (OOS)' : 'Out-of-Sequence Activities (All P6)', `${report.outOfSequence.totalActivities} (${report.outOfSequence.activeActivities} active / ${report.outOfSequence.historicalActivities} historical)`],
    [isAr ? 'بدون سابقات (الكل / غير مكتمل)' : 'Without Predecessors (All / Inc)', `${report.withoutPredecessors.all.length} / ${report.withoutPredecessors.incomplete.length}`],
    [isAr ? 'بدون لاحقات (الكل / غير مكتمل)' : 'Without Successors (All / Inc)', `${report.withoutSuccessors.all.length} / ${report.withoutSuccessors.incomplete.length}`],
    [isAr ? 'معالم بعلاقات غير قياسية' : 'Milestones w/ Invalid Links', String(report.invalidMilestoneLinks.length)],
    [isAr ? 'تواريخ فعلية > تاريخ البيانات' : 'Actual Dates > Data Date', String(report.actualDatesAfterDataDate.length)],
    [isAr ? 'قيود غير متحققة' : 'Unsatisfied Constraints', String(report.unsatisfiedConstraints.length)],
    [isAr ? 'علاقات غير متحققة' : 'Unsatisfied Relationships', String(report.unsatisfiedRelationships.length)],
    [isAr ? 'الأنشطة الحرجة' : 'Critical Activities', String(report.criticalActivities.length)],
  ];

  for (const [label, val] of rows) {
    doc.setFillColor(248, 250, 252);
    doc.rect(14, y - 4.5, pageW - 28, 7.5, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.line(14, y + 3, pageW - 14, y + 3);
    drawLine(label, isAr ? pageW - 16 : 16, 9, true, [30, 41, 59]);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(val, isAr ? 16 : pageW - 16, y, { align: isAr ? 'left' : 'right' });
    y += 8.5;
  }

  return new Uint8Array(doc.output('arraybuffer'));
}
