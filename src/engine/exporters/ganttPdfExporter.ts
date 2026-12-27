/**
 * High-DPI Multi-Page Schedule + Gantt PDF Exporter (jsPDF + Canvas HarfBuzz Arabic).
 * - Vector PDF bars, lines, grid cells, borders, milestones, baseline bars, and dependency arrows.
 * - Native vector Helvetica for pure Latin/numeric text; 300-DPI Canvas 2D with FontFace
 *   NotoSansArabic-Regular.ttf for flawless connected Arabic RTL shaping & ligatures.
 * - Synced strictly with active WBS column configuration from Column Chooser.
 */

import { jsPDF } from 'jspdf';
import { CalendarEngine } from '@/engine/calendar';
import {
  buildColumnFormatContext,
  formatActivityCell,
  formatWbsCell,
  type CellTone,
  type WbsColumnId,
  type WbsColumnState,
} from '@/engine/columnDefs';
import { epochDayToDayOfWeek, formatISODate, parseISODate } from '@/engine/dateUtils';
import {
  computeGanttPdfLayout,
  normalizeZoneWidths,
  replacePrintTokens,
  type PrintTokenValues,
} from '@/engine/exporters/ganttPdfLayout';
import type { ScheduleRow } from '@/components/schedule/scheduleRows';
import type {
  Activity,
  Baseline,
  BaselineActivitySnapshot,
  Dependency,
  Locale,
  Project,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ActivityCodeType, ActivityCodeValue } from '@/types/codes';
import type {
  GanttPdfLayoutPlan,
  GanttPdfPageSlice,
  PrintBandConfig,
  PrintPreset,
  PrintZoneConfig,
} from '@/types/print';
import type { ScheduleResult } from '@/types/schedule';
import { hasArabic } from '@/utils/arabicPdf';

const MONTH_NAMES_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

const MM_TO_PT = 2.83465;
const CANVAS_PX_PER_MM = 11.81; // ~300 DPI for crisp Arabic shaping

let fontLoadPromise: Promise<boolean> | null = null;
let loadedFontFamily = "'Cairo', 'Segoe UI', sans-serif";

async function ensureArabicCanvasFont(): Promise<boolean> {
  if (fontLoadPromise) return fontLoadPromise;
  fontLoadPromise = (async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}fonts/NotoSansArabic-Regular.ttf`);
      if (!res.ok) return false;
      const buf = await res.arrayBuffer();
      const face = new FontFace('StartPlanNotoArabic', buf);
      const loaded = await face.load();
      document.fonts.add(loaded);
      loadedFontFamily = "'StartPlanNotoArabic', 'Cairo', sans-serif";
      return true;
    } catch {
      return false;
    }
  })();
  return fontLoadPromise;
}

function hexToRgb(hex: string, fallback: [number, number, number] = [100, 116, 139]): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0]! + clean[0]!, 16);
    const g = parseInt(clean[1]! + clean[1]!, 16);
    const b = parseInt(clean[2]! + clean[2]!, 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return fallback;
}

function rgbToCss(rgb: [number, number, number]): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

function truncateAscii(doc: jsPDF, text: string, maxWidthMm: number): string {
  if (!text) return '';
  if (doc.getTextWidth(text) <= maxWidthMm) return text;
  let s = text;
  while (s.length > 1 && doc.getTextWidth(`${s}…`) > maxWidthMm) {
    s = s.slice(0, -1);
  }
  return `${s}…`;
}

/**
 * Renders Arabic (or mixed RTL) single/multiline text into a crisp transparent PNG data URL
 * using browser Canvas 2D HarfBuzz shaping.
 */
function renderArabicTextToPng(
  lines: string[],
  widthMm: number,
  heightMm: number,
  opts: {
    fontSizePt: number;
    bold: boolean;
    align: 'left' | 'center' | 'right';
    colorCss: string;
    isRtl: boolean;
    verticalCenter: boolean;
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
  const fontPx = Math.max(10, (opts.fontSizePt / MM_TO_PT) * CANVAS_PX_PER_MM);
  ctx.font = `${opts.bold ? '700' : '400'} ${fontPx.toFixed(1)}px ${loadedFontFamily}`;
  ctx.fillStyle = opts.colorCss;
  ctx.textBaseline = 'middle';
  ctx.direction = opts.isRtl ? 'rtl' : 'ltr';

  const padX = Math.max(3, Math.round(0.8 * CANVAS_PX_PER_MM));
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

  const lineHeightPx = fontPx * 1.32;
  const totalTextH = lines.length * lineHeightPx;
  let startY = opts.verticalCenter
    ? (hPx - totalTextH) / 2 + lineHeightPx / 2
    : Math.max(lineHeightPx / 2, padX + lineHeightPx / 2);

  const maxLineW = Math.max(4, wPx - padX * 2);
  for (let i = 0; i < lines.length; i++) {
    // Keep leading +/- signs bound to numbers in RTL cells (e.g. +2ي stays "+2" + "ي")
    const line = lines[i]!.replace(/^([+-]\d)/, '\u200E$1');
    if (startY - lineHeightPx / 2 > hPx) break;
    ctx.fillText(line, x, startY, maxLineW);
    startY += lineHeightPx;
  }
  return canvas.toDataURL('image/png');
}

function drawTextInBox(
  doc: jsPDF,
  rawText: string,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: {
    fontSizePt: number;
    bold?: boolean;
    align?: 'left' | 'center' | 'right';
    color?: [number, number, number];
    isRtl?: boolean;
    multiline?: boolean;
    verticalCenter?: boolean;
  },
): void {
  const text = rawText.trim();
  if (!text || w <= 1 || h <= 1) return;

  const fontSizePt = opts.fontSizePt;
  const bold = Boolean(opts.bold);
  const align = opts.align ?? 'left';
  const color: [number, number, number] = opts.color ?? [15, 23, 42];
  const isRtl = Boolean(opts.isRtl);
  const lines = opts.multiline ? text.split(/\r?\n/) : [text.replace(/\r?\n/g, ' ')];

  if (lines.some((l) => hasArabic(l))) {
    const dataUrl = renderArabicTextToPng(lines, w, h, {
      fontSizePt,
      bold,
      align,
      colorCss: rgbToCss(color),
      isRtl: true,
      verticalCenter: opts.verticalCenter !== false,
    });
    if (dataUrl) {
      doc.addImage(dataUrl, 'PNG', x, y, w, h, undefined, 'FAST');
    }
    return;
  }

  doc.setFont('helvetica', bold ? 'bold' : 'normal');
  doc.setFontSize(fontSizePt);
  doc.setTextColor(color[0], color[1], color[2]);

  const padX = 1.2;
  const maxW = Math.max(2, w - padX * 2);
  const lineHeightMm = (fontSizePt / MM_TO_PT) * 1.32;
  const totalH = lines.length * lineHeightMm;
  let curY =
    opts.verticalCenter !== false
      ? y + (h - totalH) / 2 + lineHeightMm * 0.72
      : y + padX + lineHeightMm * 0.72;

  const anchorX =
    align === 'center' ? x + w / 2 : align === 'right' ? x + w - padX : x + padX;
  const jsAlign = align === 'center' ? 'center' : align === 'right' ? 'right' : 'left';

  for (const line of lines) {
    if (curY > y + h + 0.5) break;
    const clipped = truncateAscii(doc, isRtl ? line : line, maxW);
    doc.text(clipped, anchorX, curY, { align: jsAlign });
    curY += lineHeightMm;
  }
}

function drawLegendStrip(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  locale: Locale,
  showBaseline: boolean,
): void {
  const isAr = locale === 'ar';
  const items: Array<{ label: string; color: [number, number, number]; shape: 'bar' | 'diamond' | 'line' }> = [
    { label: isAr ? 'حرج' : 'Critical', color: [220, 38, 38], shape: 'bar' },
    { label: isAr ? 'عادي' : 'Task', color: [37, 99, 235], shape: 'bar' },
    { label: isAr ? 'معلم' : 'Milestone', color: [245, 158, 11], shape: 'diamond' },
  ];
  if (showBaseline) {
    items.push({ label: isAr ? 'أساس' : 'Baseline', color: [100, 116, 139], shape: 'bar' });
  }
  items.push({ label: isAr ? 'تاريخ البيانات' : 'Data Date', color: [217, 119, 6], shape: 'line' });

  const itemW = Math.min(26, w / items.length);
  const totalW = itemW * items.length;
  let curX = x + Math.max(0, (w - totalW) / 2);
  const midY = y + h / 2;

  for (const item of items) {
    doc.setFillColor(item.color[0], item.color[1], item.color[2]);
    doc.setDrawColor(item.color[0], item.color[1], item.color[2]);
    if (item.shape === 'bar') {
      doc.rect(curX + 1, midY - 1.1, 4, 2.2, 'F');
    } else if (item.shape === 'diamond') {
      const cx = curX + 3;
      doc.setFillColor(item.color[0], item.color[1], item.color[2]);
      doc.triangle(cx, midY - 1.6, cx + 1.6, midY, cx, midY + 1.6, 'F');
      doc.triangle(cx, midY - 1.6, cx - 1.6, midY, cx, midY + 1.6, 'F');
    } else {
      doc.setLineWidth(0.45);
      doc.line(curX + 3, midY - 1.8, curX + 3, midY + 1.8);
    }
    drawTextInBox(doc, item.label, curX + 6, y, itemW - 6, h, {
      fontSizePt: 6.5,
      align: 'left',
      color: [51, 65, 85],
      isRtl: isAr,
    });
    curX += itemW;
  }
}

function getNaturalImageRatio(dataUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img.naturalWidth / img.naturalHeight);
      } else {
        resolve(2);
      }
    };
    img.onerror = () => resolve(2);
    img.src = dataUrl;
  });
}

async function drawZone(
  doc: jsPDF,
  zone: PrintZoneConfig,
  x: number,
  y: number,
  w: number,
  h: number,
  tokens: PrintTokenValues,
  showBaseline: boolean,
): Promise<void> {
  if (zone.type === 'empty') return;

  if (zone.type === 'legend') {
    drawLegendStrip(doc, x, y, w, h, tokens.locale, showBaseline);
    return;
  }

  if (zone.type === 'image' && zone.imageDataUrl) {
    try {
      const ratio = await getNaturalImageRatio(zone.imageDataUrl);
      const maxH = Math.min(h - 1.5, zone.imageHeightMm ?? h - 2);
      const maxW = Math.max(4, (w - 2) * ((zone.imageWidthPercent ?? 90) / 100));
      let drawW = maxW;
      let drawH = drawW / ratio;
      if (zone.objectFit !== 'fill' && drawH > maxH) {
        drawH = maxH;
        drawW = drawH * ratio;
      }
      if (zone.objectFit === 'fill') {
        drawW = maxW;
        drawH = maxH;
      }
      const imgX =
        zone.align === 'center'
          ? x + (w - drawW) / 2
          : zone.align === 'right'
            ? x + w - drawW - 1
            : x + 1;
      const imgY = y + (h - drawH) / 2;
      const format = zone.imageDataUrl.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG';
      doc.addImage(zone.imageDataUrl, format, imgX, imgY, drawW, drawH, undefined, 'FAST');
    } catch {
      // Ignore corrupt image silently
    }
    return;
  }

  const replaced = replacePrintTokens(zone.text || '', tokens);
  drawTextInBox(doc, replaced, x, y, w, h, {
    fontSizePt: zone.fontSize,
    bold: zone.bold,
    align: zone.align,
    color: [30, 41, 59],
    isRtl: tokens.locale === 'ar',
    multiline: true,
    verticalCenter: true,
  });
}

async function drawBand(
  doc: jsPDF,
  band: PrintBandConfig,
  x: number,
  y: number,
  totalW: number,
  heightMm: number,
  tokens: PrintTokenValues,
  showBaseline: boolean,
): Promise<void> {
  if (!band.enabled || heightMm <= 0) return;

  const borderRgb = hexToRgb(band.borderColor, [203, 213, 225]);
  const widths = normalizeZoneWidths([
    band.zones[0].widthPercent,
    band.zones[1].widthPercent,
    band.zones[2].widthPercent,
  ]);

  if (band.showBorders) {
    doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
    doc.setLineWidth(0.25);
    doc.rect(x, y, totalW, heightMm, 'S');
  }

  let curX = x;
  for (let i = 0; i < 3; i++) {
    const zw = (totalW * widths[i]!) / 100;
    if (band.showBorders && i > 0) {
      doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
      doc.setLineWidth(0.2);
      doc.line(curX, y, curX, y + heightMm);
    }
    await drawZone(doc, band.zones[i]!, curX + 0.8, y + 0.5, zw - 1.6, heightMm - 1, tokens, showBaseline);
    curX += zw;
  }
}

function toneRgb(tone: CellTone): [number, number, number] {
  if (tone === 'critical' || tone === 'negative') return [185, 28, 28];
  if (tone === 'positive') return [4, 120, 87];
  if (tone === 'muted') return [100, 116, 139];
  return [15, 23, 42];
}

function drawGanttTimelineHeader(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  slice: GanttPdfPageSlice,
  locale: Locale,
): void {
  const isAr = locale === 'ar';
  const monthNames = isAr ? MONTH_NAMES_AR : MONTH_NAMES_EN;
  const startE = slice.rangeStartEpoch;
  const endE = slice.rangeEndEpoch;
  const totalDays = Math.max(1, endE - startE);
  const pxScale = slice.timelineWidthMm / totalDays;

  doc.setFillColor(241, 245, 249);
  doc.rect(x, y, w, h, 'F');
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.rect(x, y, w, h, 'S');
  doc.line(x, y + h / 2, x + w, y + h / 2);

  // Month spans
  let cur = startE;
  while (cur < endE) {
    const d = new Date(cur * 86_400_000);
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth();
    const nextMonthEpoch = Math.floor(Date.UTC(year, month + 1, 1) / 86_400_000);
    const spanEnd = Math.min(endE, nextMonthEpoch);
    const sx = x + (cur - startE) * pxScale;
    const sw = (spanEnd - cur) * pxScale;

    doc.setDrawColor(203, 213, 225);
    doc.line(sx, y, sx, y + h / 2);
    if (sw >= 9) {
      drawTextInBox(doc, `${monthNames[month]} ${year}`, sx, y, sw, h / 2, {
        fontSizePt: 6.5,
        bold: true,
        align: 'center',
        color: [30, 41, 59],
        isRtl: isAr,
      });
    }
    cur = spanEnd;
  }

  // Sub-ticks (weekly or daily depending on density)
  const stepDays = pxScale >= 3.2 ? 1 : pxScale >= 0.85 ? 7 : 14;
  for (let e = startE; e < endE; e += stepDays) {
    const tx = x + (e - startE) * pxScale;
    doc.setDrawColor(226, 232, 240);
    doc.line(tx, y + h / 2, tx, y + h);
    const labelW = Math.min(stepDays * pxScale, x + w - tx);
    if (labelW >= 6.5) {
      const iso = formatISODate(e);
      const shortDate = `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
      drawTextInBox(doc, shortDate, tx, y + h / 2, labelW, h / 2, {
        fontSizePt: 5.5,
        align: 'center',
        color: [100, 116, 139],
      });
    }
  }
}

export interface GenerateGanttPdfInput {
  preset: PrintPreset;
  project: Project;
  calendars: WorkCalendar[];
  wbsNodes: WBSNode[];
  activities: Activity[];
  dependencies: Dependency[];
  baselineActivities: BaselineActivitySnapshot[];
  baselines: Baseline[];
  activityCodeTypes?: ActivityCodeType[];
  activityCodeValues?: ActivityCodeValue[];
  schedule: ScheduleResult;
  rows: ScheduleRow[];
  visibleColumns: WbsColumnState[];
  locale: Locale;
  onProgress?: (completedPages: number, totalPages: number) => void;
}

export function resolvePdfDateRange(
  preset: PrintPreset,
  schedule: ScheduleResult,
): { startEpoch: number; endEpoch: number } {
  if (preset.dateRange === 'custom' && preset.customStartDate && preset.customEndDate) {
    const s = parseISODate(preset.customStartDate);
    const e = parseISODate(preset.customEndDate) + 1;
    if (e > s) return { startEpoch: s, endEpoch: e };
  }
  return {
    startEpoch: schedule.projectStartEpoch - 3,
    endEpoch: schedule.projectFinishEpoch + 5,
  };
}

export function buildGanttPdfPlan(input: Omit<GenerateGanttPdfInput, 'onProgress'>): GanttPdfLayoutPlan {
  const { startEpoch, endEpoch } = resolvePdfDateRange(input.preset, input.schedule);
  return computeGanttPdfLayout({
    preset: input.preset,
    visibleColumns: input.visibleColumns,
    locale: input.locale,
    rowCount: input.rows.length,
    rangeStartEpoch: startEpoch,
    rangeEndEpoch: endEpoch,
    codeTypes: input.activityCodeTypes,
  });
}

export async function generateGanttPdf(input: GenerateGanttPdfInput): Promise<Uint8Array> {
  const {
    preset,
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    baselineActivities,
    baselines,
    schedule,
    rows,
    locale,
    onProgress,
  } = input;

  const isAr = locale === 'ar';
  await ensureArabicCanvasFont();

  const plan = buildGanttPdfPlan(input);
  const doc = new jsPDF({
    orientation: preset.orientation,
    unit: 'mm',
    format: [plan.pageWidthMm, plan.pageHeightMm],
    compress: true,
  });

  const activeBaselineObj = baselines.find((b) => b.id === project.activeBaselineId);
  const activeBaselineName = activeBaselineObj
    ? isAr
      ? activeBaselineObj.nameAr
      : activeBaselineObj.name
    : isAr
      ? 'لا يوجد'
      : 'None';

  const defaultCal = calendars.find((c) => c.id === project.defaultCalendarId) ?? calendars[0];
  const defaultEngine = defaultCal ? new CalendarEngine(defaultCal) : null;

  const baselineMap = new Map<string, { startEpoch: number; endEpoch: number }>();
  if (project.activeBaselineId) {
    for (const snap of baselineActivities) {
      if (snap.baselineId === project.activeBaselineId) {
        baselineMap.set(snap.activityId, {
          startEpoch: snap.startEpochDay,
          endEpoch: snap.endEpochDay,
        });
      }
    }
  }

  const fmtCtx = buildColumnFormatContext({
    locale,
    baseCurrency: project.baseCurrency,
    defaultCalendarId: project.defaultCalendarId,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    baselineActivities,
    activeBaselineId: project.activeBaselineId,
    scheduledActivities: schedule.activities,
    codeValues: input.activityCodeValues,
  });

  const printDate = formatISODate(Math.floor(Date.now() / 86_400_000));
  const dataDateEpoch = parseISODate(project.dataDate);

  for (let pIdx = 0; pIdx < plan.pages.length; pIdx++) {
    if (pIdx > 0) {
      doc.addPage([plan.pageWidthMm, plan.pageHeightMm], preset.orientation);
    }

    const slice = plan.pages[pIdx]!;
    const tokens: PrintTokenValues = {
      projectName: isAr ? project.nameAr : project.name,
      projectCode: project.code,
      dataDate: project.dataDate,
      printDate,
      pageNumber: slice.pageNumber,
      totalPages: slice.totalPages,
      baseCurrency: project.baseCurrency,
      activeBaseline: activeBaselineName,
      locale,
    };

    // Header
    if (preset.header.enabled && plan.headerHeightMm > 0) {
      await drawBand(
        doc,
        preset.header,
        plan.contentX,
        plan.contentY,
        plan.printableWidthMm,
        plan.headerHeightMm,
        tokens,
        preset.showBaselineBars,
      );
    }

    // Body area coordinates
    const bodyX = plan.bodyX;
    let bodyY = plan.bodyY;
    const hdrH = slice.showTableHeader ? plan.tableHeaderHeightMm : 0;

    // Logical side arrangement: in AR RTL, Grid on right & Gantt on left!
    const gridX = slice.includeGrid
      ? isAr
        ? bodyX + slice.timelineWidthMm
        : bodyX
      : 0;
    const timelineX = slice.includeGrid
      ? isAr
        ? bodyX
        : bodyX + slice.gridWidthMm
      : bodyX;

    const totalDays = Math.max(1, slice.rangeEndEpoch - slice.rangeStartEpoch);
    const mmPerDay = slice.timelineWidthMm / totalDays;

    const dateToX = (epoch: number): number => {
      const clamped = Math.max(slice.rangeStartEpoch, Math.min(slice.rangeEndEpoch, epoch));
      return timelineX + (clamped - slice.rangeStartEpoch) * mmPerDay;
    };

    // Table & Timeline Headers
    if (slice.showTableHeader) {
      if (slice.includeGrid) {
        doc.setFillColor(241, 245, 249);
        doc.rect(gridX, bodyY, slice.gridWidthMm, hdrH, 'F');
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.25);
        doc.rect(gridX, bodyY, slice.gridWidthMm, hdrH, 'S');

        let cx = isAr ? gridX + slice.gridWidthMm : gridX;
        for (const col of plan.columns) {
          const colX = isAr ? cx - col.widthMm : cx;
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.18);
          doc.line(colX, bodyY, colX, bodyY + hdrH);
          drawTextInBox(doc, col.label, colX, bodyY, col.widthMm, hdrH, {
            fontSizePt: 6.4,
            bold: true,
            align: 'center',
            color: [30, 41, 59],
            isRtl: isAr,
          });
          cx = isAr ? cx - col.widthMm : cx + col.widthMm;
        }
      }

      drawGanttTimelineHeader(doc, timelineX, bodyY, slice.timelineWidthMm, hdrH, slice, locale);
      bodyY += hdrH;
    }

    const sliceRows = rows.slice(slice.rowStart, slice.rowEnd);
    const sliceHeightMm = sliceRows.length * plan.rowHeightMm;

    // Weekend shading under bars
    if (defaultEngine && sliceHeightMm > 0) {
      doc.setFillColor(248, 250, 252);
      for (let e = slice.rangeStartEpoch; e < slice.rangeEndEpoch; e++) {
        const dow = epochDayToDayOfWeek(e);
        if (!defaultEngine.isWorkingDay(e) && (dow === 5 || dow === 6 || dow === 0 || mmPerDay >= 1.2)) {
          const wx = timelineX + (e - slice.rangeStartEpoch) * mmPerDay;
          const ww = Math.min(mmPerDay, timelineX + slice.timelineWidthMm - wx);
          if (ww > 0) doc.rect(wx, bodyY, ww, sliceHeightMm, 'F');
        }
      }
    }

    // Track bar geometry on this page for orthogonal dependency arrows
    const barGeo = new Map<string, { startX: number; endX: number; midY: number }>();

    // Draw rows
    for (let rIdx = 0; rIdx < sliceRows.length; rIdx++) {
      const row = sliceRows[rIdx]!;
      const ry = bodyY + rIdx * plan.rowHeightMm;
      const rh = plan.rowHeightMm;

      if (row.kind === 'wbs' || row.kind === 'group') {
        doc.setFillColor(row.kind === 'group' ? 241 : 239, row.kind === 'group' ? 245 : 246, row.kind === 'group' ? 249 : 255);
        if (slice.includeGrid) doc.rect(gridX, ry, slice.gridWidthMm, rh, 'F');
        doc.rect(timelineX, ry, slice.timelineWidthMm, rh, 'F');
      } else if (rIdx % 2 === 1) {
        doc.setFillColor(252, 253, 255);
        if (slice.includeGrid) doc.rect(gridX, ry, slice.gridWidthMm, rh, 'F');
      }

      // Grid lines
      if (preset.showGridLines) {
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.15);
        if (slice.includeGrid) doc.line(gridX, ry + rh, gridX + slice.gridWidthMm, ry + rh);
        doc.line(timelineX, ry + rh, timelineX + slice.timelineWidthMm, ry + rh);
      }

      // Grid cells (synced with active columns!)
      if (slice.includeGrid) {
        let cx = isAr ? gridX + slice.gridWidthMm : gridX;
        for (const col of plan.columns) {
          const colX = isAr ? cx - col.widthMm : cx;
          const colId = col.id as WbsColumnId;
          const cell =
            row.kind === 'wbs'
              ? formatWbsCell(colId, row.wbs, row.rollup, fmtCtx)
              : row.kind === 'group'
                ? {
                    text:
                      colId === 'name'
                        ? `${isAr ? row.labelAr : row.label} (${row.activityCount})`
                        : colId === 'duration'
                          ? `${row.rollup.durationDays}${isAr ? 'ي' : 'd'}`
                          : colId === 'start' || colId === 'earlyStart'
                            ? row.rollup.earlyStart
                            : colId === 'finish' || colId === 'earlyFinish'
                              ? row.rollup.earlyFinish
                              : colId === 'physicalPercent'
                                ? `${Math.round(row.rollup.physicalPercentComplete)}%`
                                : colId === 'totalFloat'
                                  ? String(row.rollup.totalFloat)
                                  : '',
                    tone: 'neutral' as CellTone,
                  }
                : formatActivityCell(colId, row.activity, row.scheduled, fmtCtx);

          if (preset.showGridLines) {
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.15);
            doc.line(colX, ry, colX, ry + rh);
          }

          const isSummaryRow = row.kind === 'wbs' || row.kind === 'group';
          if (colId === 'name') {
            const indentMm = Math.min(8, row.depth * 2.2);
            const nameX = isAr ? colX : colX + indentMm;
            const nameW = Math.max(4, col.widthMm - indentMm);
            drawTextInBox(doc, cell.text, nameX, ry, nameW, rh, {
              fontSizePt: isSummaryRow ? 6.5 : 6.1,
              bold: isSummaryRow,
              align: isAr ? 'right' : 'left',
              color: toneRgb(cell.tone),
              isRtl: isAr,
            });
          } else {
            drawTextInBox(doc, cell.text, colX, ry, col.widthMm, rh, {
              fontSizePt: 5.8,
              bold: isSummaryRow || colId === 'activityCode',
              align: isAr && col.align === 'left' ? 'right' : col.align,
              color: toneRgb(cell.tone),
              isRtl: isAr,
            });
          }
          cx = isAr ? cx - col.widthMm : cx + col.widthMm;
        }
      }

      // Gantt bar / diamond / rollup bracket
      if ((row.kind === 'wbs' || row.kind === 'group') && row.rollup) {
        const sE = row.rollup.esEpoch;
        const fE = row.rollup.efEpoch;
        if (fE >= slice.rangeStartEpoch && sE <= slice.rangeEndEpoch) {
          const bx = dateToX(sE);
          const bx2 = dateToX(fE);
          const bw = Math.max(1, bx2 - bx);
          const grpRgb = row.kind === 'group' && row.color ? hexToRgb(row.color, [30, 58, 138]) : [30, 58, 138] as [number, number, number];
          doc.setFillColor(grpRgb[0], grpRgb[1], grpRgb[2]);
          doc.rect(bx, ry + rh * 0.28, bw, rh * 0.22, 'F');
          doc.triangle(bx, ry + rh * 0.5, bx + 1.2, ry + rh * 0.5, bx, ry + rh * 0.72, 'F');
          doc.triangle(bx2, ry + rh * 0.5, bx2 - 1.2, ry + rh * 0.5, bx2, ry + rh * 0.72, 'F');
        }
      } else if (row.kind === 'activity' && row.scheduled) {
        const s = row.scheduled;
        const act = row.activity;
        const bl = baselineMap.get(act.id);

        // Baseline comparison bar
        if (preset.showBaselineBars && bl && bl.endEpoch >= slice.rangeStartEpoch && bl.startEpoch <= slice.rangeEndEpoch) {
          const blX1 = dateToX(bl.startEpoch);
          const blX2 = dateToX(bl.endEpoch);
          doc.setFillColor(148, 163, 184);
          doc.rect(blX1, ry + rh * 0.68, Math.max(1, blX2 - blX1), rh * 0.16, 'F');
        }

        if (s.efEpoch >= slice.rangeStartEpoch && s.esEpoch <= slice.rangeEndEpoch) {
          const bx1 = dateToX(s.esEpoch);
          const bx2 = dateToX(s.efEpoch);
          const midY = ry + rh * 0.42;

          if (act.nodeType === 'milestone' || act.durationDays === 0) {
            const cx = bx1;
            const r = Math.min(2.1, rh * 0.28);
            const col: [number, number, number] = s.isCritical ? [220, 38, 38] : [245, 158, 11];
            doc.setFillColor(col[0], col[1], col[2]);
            doc.triangle(cx, midY - r, cx + r, midY, cx, midY + r, 'F');
            doc.triangle(cx, midY - r, cx - r, midY, cx, midY + r, 'F');
            barGeo.set(act.id, { startX: cx - r, endX: cx + r, midY });
          } else if (act.nodeType === 'loe') {
            const bw = Math.max(1.2, bx2 - bx1);
            const loeRgb: [number, number, number] = [13, 148, 136];
            doc.setDrawColor(loeRgb[0], loeRgb[1], loeRgb[2]);
            doc.setLineWidth(0.55);
            doc.line(bx1, midY, bx1 + bw, midY);
            const r = Math.min(1.6, rh * 0.22);
            doc.setFillColor(255, 255, 255);
            for (const dx of [bx1, bx1 + bw]) {
              doc.line(dx, midY - r, dx + r, midY);
              doc.line(dx + r, midY, dx, midY + r);
              doc.line(dx, midY + r, dx - r, midY);
              doc.line(dx - r, midY, dx, midY - r);
            }
            barGeo.set(act.id, { startX: bx1, endX: bx1 + bw, midY });
          } else {
            const bw = Math.max(1.2, bx2 - bx1);
            const bh = rh * (preset.showBaselineBars ? 0.42 : 0.52);
            const by = ry + (preset.showBaselineBars ? rh * 0.18 : (rh - bh) / 2);
            const baseCol: [number, number, number] = s.isCritical ? [220, 38, 38] : [37, 99, 235];
            const progCol: [number, number, number] = s.isCritical ? [153, 27, 27] : [29, 78, 216];

            doc.setFillColor(baseCol[0], baseCol[1], baseCol[2]);
            doc.rect(bx1, by, bw, bh, 'F');
            if (act.physicalPercentComplete > 0) {
              const pw = (bw * Math.min(100, act.physicalPercentComplete)) / 100;
              doc.setFillColor(progCol[0], progCol[1], progCol[2]);
              doc.rect(bx1, by, pw, bh, 'F');
            }
            barGeo.set(act.id, { startX: bx1, endX: bx1 + bw, midY: by + bh / 2 });
          }
        }
      }
    }

    // Dependency arrows connecting bars visible on this page
    if (preset.showDependencyArrows) {
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.18);
      for (const dep of dependencies) {
        const from = barGeo.get(dep.predecessorId);
        const to = barGeo.get(dep.successorId);
        if (!from || !to) continue;
        const startX = dep.type === 'SS' || dep.type === 'SF' ? from.startX : from.endX;
        const endX = dep.type === 'FF' || dep.type === 'SF' ? to.endX : to.startX;
        const dir = endX >= startX ? 1 : -1;
        const elbowX = startX + dir * 1.6;
        doc.line(startX, from.midY, elbowX, from.midY);
        doc.line(elbowX, from.midY, elbowX, to.midY);
        doc.line(elbowX, to.midY, endX, to.midY);
        // Tiny arrowhead
        const ah = 0.85;
        doc.line(endX, to.midY, endX - dir * ah, to.midY - ah * 0.6);
        doc.line(endX, to.midY, endX - dir * ah, to.midY + ah * 0.6);
      }
    }

    // Data Date line
    if (
      preset.showDataDate &&
      dataDateEpoch >= slice.rangeStartEpoch &&
      dataDateEpoch <= slice.rangeEndEpoch &&
      sliceHeightMm > 0
    ) {
      const ddX = dateToX(dataDateEpoch);
      doc.setDrawColor(217, 119, 6);
      doc.setLineWidth(0.45);
      doc.setLineDashPattern([1.5, 1], 0);
      doc.line(ddX, bodyY, ddX, bodyY + sliceHeightMm);
      doc.setLineDashPattern([], 0);
    }

    // Outer frame for body section
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    if (slice.includeGrid) doc.rect(gridX, bodyY, slice.gridWidthMm, sliceHeightMm, 'S');
    doc.rect(timelineX, bodyY, slice.timelineWidthMm, sliceHeightMm, 'S');

    // Footer
    if (preset.footer.enabled && plan.footerHeightMm > 0) {
      const footerY = plan.pageHeightMm - preset.marginsMm.bottom - plan.footerHeightMm;
      await drawBand(
        doc,
        preset.footer,
        plan.contentX,
        footerY,
        plan.printableWidthMm,
        plan.footerHeightMm,
        tokens,
        preset.showBaselineBars,
      );
    }

    onProgress?.(pIdx + 1, plan.pages.length);
    if (plan.pages.length > 2 && pIdx % 2 === 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return new Uint8Array(doc.output('arraybuffer'));
}
