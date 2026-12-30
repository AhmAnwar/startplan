/**
 * Pure Print Layout, 3-Zone Header/Footer Normalization, Token Replacement,
 * and Multi-Page Pagination Math for StartPlan Gantt PDF Export.
 * Zero React/Dexie/DOM imports.
 */

import type { GanttZoom, Locale } from '@/types/domain';
import type { ActivityCodeType } from '@/types/codes';
import type {
  GanttPdfLayoutPlan,
  GanttPdfPageSlice,
  PaperSize,
  PdfColumnSlice,
  PrintBandConfig,
  PrintOrientation,
  PrintPreset,
  PrintZoneConfig,
} from '@/types/print';
import {
  getColumnDef,
  resolveColumnAlign,
  resolveColumnHeaderLabel,
  resolveColumnWidth,
  type WbsColumnState,
} from '@/engine/columnDefs';

/** Standard portrait dimensions in millimeters */
export const PAPER_DIMENSIONS_MM: Record<PaperSize, { width: number; height: number }> = {
  A4: { width: 210, height: 297 },
  A3: { width: 297, height: 420 },
  A2: { width: 420, height: 594 },
  A1: { width: 594, height: 841 },
  Tabloid: { width: 279.4, height: 431.8 },
};

/** Default PDF horizontal zoom scales in mm per calendar day */
export const ZOOM_MM_PER_DAY: Record<GanttZoom, number> = {
  day: 7.5,
  week: 3.4,
  month: 1.5,
  quarter: 0.72,
};

export const PRINT_TOKENS = [
  '{ProjectName}',
  '{ProjectCode}',
  '{DataDate}',
  '{PrintDate}',
  '{PageXofY}',
  '{BaseCurrency}',
  '{ActiveBaseline}',
] as const;

export interface PrintTokenValues {
  projectName: string;
  projectCode: string;
  dataDate: string;
  printDate: string;
  pageNumber: number;
  totalPages: number;
  baseCurrency: string;
  activeBaseline: string;
  locale: Locale;
}

export function getPageDimensionsMm(
  paperSize: PaperSize,
  orientation: PrintOrientation,
): { width: number; height: number } {
  const base = PAPER_DIMENSIONS_MM[paperSize];
  if (orientation === 'landscape') {
    return { width: base.height, height: base.width };
  }
  return { width: base.width, height: base.height };
}

/**
 * Normalizes any 3-zone width tuple so all values are finite integers >= 5
 * and sum strictly to 100.
 */
export function normalizeZoneWidths(
  widths: [number, number, number],
): [number, number, number] {
  const cleaned = widths.map((w) => (Number.isFinite(w) && w > 0 ? Math.max(5, w) : 33));
  const sum = cleaned[0]! + cleaned[1]! + cleaned[2]!;
  if (sum <= 0) return [33, 34, 33];

  const scaled = cleaned.map((w) => Math.max(5, Math.round((w / sum) * 100))) as [
    number,
    number,
    number,
  ];
  const diff = 100 - (scaled[0] + scaled[1] + scaled[2]);
  if (diff !== 0) {
    // Assign rounding residual to the widest zone so small zones stay >= 5
    let maxIdx = 0;
    if (scaled[1] > scaled[maxIdx]!) maxIdx = 1;
    if (scaled[2] > scaled[maxIdx]!) maxIdx = 2;
    scaled[maxIdx] = Math.max(5, scaled[maxIdx]! + diff);
  }
  return scaled;
}

/**
 * Updates one zone's width to `newWidth` (clamped 5..90) and scales the other two
 * proportionally so the tuple always sums to 100.
 */
export function updateZoneWidth(
  widths: [number, number, number],
  targetIndex: 0 | 1 | 2,
  newWidth: number,
): [number, number, number] {
  const current = normalizeZoneWidths(widths);
  const clamped = Math.max(5, Math.min(90, Math.round(newWidth)));
  const remaining = 100 - clamped;
  const others = ([0, 1, 2] as const).filter((i) => i !== targetIndex);
  const iA = others[0]!;
  const iB = others[1]!;
  const sumOthers = current[iA] + current[iB];

  let nextA =
    sumOthers > 0 ? Math.round((current[iA] / sumOthers) * remaining) : Math.round(remaining / 2);
  nextA = Math.max(5, Math.min(remaining - 5, nextA));
  const nextB = remaining - nextA;

  const result: [number, number, number] = [current[0], current[1], current[2]];
  result[targetIndex] = clamped;
  result[iA] = nextA;
  result[iB] = nextB;
  return result;
}

/** Replaces supported dynamic inline tokens inside header/footer text. */
export function replacePrintTokens(template: string, values: PrintTokenValues): string {
  const pageLabel =
    values.locale === 'ar'
      ? `صفحة ${values.pageNumber} من ${values.totalPages}`
      : `Page ${values.pageNumber} of ${values.totalPages}`;

  return template
    .replaceAll('{ProjectName}', values.projectName)
    .replaceAll('{ProjectCode}', values.projectCode)
    .replaceAll('{DataDate}', values.dataDate)
    .replaceAll('{PrintDate}', values.printDate)
    .replaceAll('{PageXofY}', pageLabel)
    .replaceAll('{BaseCurrency}', values.baseCurrency)
    .replaceAll('{ActiveBaseline}', values.activeBaseline);
}

function defaultZone(partial: Partial<PrintZoneConfig>): PrintZoneConfig {
  return {
    widthPercent: 33,
    type: 'empty',
    text: '',
    fontSize: 8.5,
    align: 'left',
    bold: false,
    imageHeightMm: 10,
    imageWidthPercent: 90,
    objectFit: 'contain',
    ...partial,
  };
}

export function createDefaultPrintBand(
  role: 'header' | 'footer',
  locale: Locale = 'en',
): PrintBandConfig {
  const isAr = locale === 'ar';
  if (role === 'header') {
    return {
      enabled: true,
      heightMm: 18,
      borderColor: '#cbd5e1',
      showBorders: true,
      zones: [
        defaultZone({
          widthPercent: 30,
          type: 'text',
          text: isAr ? 'StartPlan\nبرنامج التخطيط وتحليل التأخيرات' : 'StartPlan\nPlanning & Delay Analysis',
          fontSize: 8,
          align: isAr ? 'right' : 'left',
          bold: true,
        }),
        defaultZone({
          widthPercent: 40,
          type: 'text',
          text: '{ProjectName}\n{ProjectCode}',
          fontSize: 10.5,
          align: 'center',
          bold: true,
        }),
        defaultZone({
          widthPercent: 30,
          type: 'text',
          text: isAr
            ? 'تاريخ البيانات: {DataDate}\nخط الأساس: {ActiveBaseline}'
            : 'Data Date: {DataDate}\nBaseline: {ActiveBaseline}',
          fontSize: 7.5,
          align: isAr ? 'left' : 'right',
          bold: false,
        }),
      ],
    };
  }

  return {
    enabled: true,
    heightMm: 14,
    borderColor: '#cbd5e1',
    showBorders: true,
    zones: [
      defaultZone({
        widthPercent: 25,
        type: 'text',
        text: isAr ? 'تاريخ الطباعة: {PrintDate}' : 'Printed: {PrintDate}',
        fontSize: 7.5,
        align: isAr ? 'right' : 'left',
      }),
      defaultZone({
        widthPercent: 50,
        type: 'legend',
        text: '',
        fontSize: 7,
        align: 'center',
      }),
      defaultZone({
        widthPercent: 25,
        type: 'variable',
        text: '{PageXofY}',
        fontSize: 8,
        align: isAr ? 'left' : 'right',
        bold: true,
      }),
    ],
  };
}

export function createDefaultPrintPreset(locale: Locale = 'en'): PrintPreset {
  return {
    id: 'preset-default-a3',
    name: locale === 'ar' ? 'الافتراضي — A3 أفقي' : 'Default — A3 Landscape',
    paperSize: 'A3',
    orientation: 'landscape',
    marginsMm: { top: 8, right: 8, bottom: 8, left: 8 },
    scaleMode: 'fit_1_page_wide',
    zoom: 'week',
    showBaselineBars: true,
    showDependencyArrows: true,
    showDataDate: true,
    showLegend: true,
    showGridLines: true,
    repeatHeaders: true,
    dateRange: 'full_project',
    header: createDefaultPrintBand('header', locale),
    footer: createDefaultPrintBand('footer', locale),
    updatedAt: new Date().toISOString(),
  };
}

export interface ComputeLayoutParams {
  preset: PrintPreset;
  visibleColumns: WbsColumnState[];
  locale: Locale;
  rowCount: number;
  rangeStartEpoch: number;
  rangeEndEpoch: number; // exclusive
  rowHeightMm?: number;
  tableHeaderHeightMm?: number;
  codeTypes?: ActivityCodeType[];
}

/**
 * Pure multi-page layout planner.
 * Guarantees:
 * - No row is ever sliced mid-height.
 * - Every row index [0..rowCount) appears on exact vertical page slice(s) with zero drops or duplicates.
 * - Horizontal pages tile contiguously across [rangeStartEpoch, rangeEndEpoch).
 */
export function computeGanttPdfLayout(params: ComputeLayoutParams): GanttPdfLayoutPlan {
  const { preset, visibleColumns, locale, rowCount } = params;
  const page = getPageDimensionsMm(preset.paperSize, preset.orientation);

  const mTop = Math.max(0, Math.min(40, preset.marginsMm.top));
  const mRight = Math.max(0, Math.min(40, preset.marginsMm.right));
  const mBottom = Math.max(0, Math.min(40, preset.marginsMm.bottom));
  const mLeft = Math.max(0, Math.min(40, preset.marginsMm.left));

  const headerHeightMm = preset.header.enabled ? Math.max(12, Math.min(60, preset.header.heightMm)) : 0;
  const footerHeightMm = preset.footer.enabled ? Math.max(12, Math.min(60, preset.footer.heightMm)) : 0;
  const headerGap = headerHeightMm > 0 ? 2 : 0;
  const footerGap = footerHeightMm > 0 ? 2 : 0;

  const printableWidthMm = Math.max(60, page.width - mLeft - mRight);
  const printableHeightMm = Math.max(
    40,
    page.height - mTop - mBottom - headerHeightMm - footerHeightMm - headerGap - footerGap,
  );

  const rowHeightMm = params.rowHeightMm ?? (page.width >= 380 ? 6.6 : 5.8);
  const tableHeaderHeightMm = params.tableHeaderHeightMm ?? 11;

  // Convert active pixel column widths to mm (1px ≈ 0.22mm compact print scale)
  const pxToMm = 0.21;
  const rawColumns: PdfColumnSlice[] = visibleColumns.map((col) => {
    const def = getColumnDef(col.id, params.codeTypes ?? []);
    const label = def
      ? resolveColumnHeaderLabel(col, def, locale)
      : col.override?.customTitle?.trim() || col.id.replace(/^(ac:|code:)/, '');
    return {
      id: col.id,
      label,
      widthMm: Math.max(9, (def ? resolveColumnWidth(col, def) : col.width) * pxToMm),
      align: def ? resolveColumnAlign(col, def) : (col.override?.align ?? 'left'),
    };
  });

  const rawGridTotal = rawColumns.reduce((sum, c) => sum + c.widthMm, 0);
  const totalDays = Math.max(7, params.rangeEndEpoch - params.rangeStartEpoch);

  let columns = rawColumns;
  let gridWidthMm = rawGridTotal;
  let horizontalPages = 1;
  let mmPerDay = ZOOM_MM_PER_DAY[preset.zoom];

  if (preset.scaleMode === 'fit_1_page_wide' || preset.scaleMode === 'fit_width') {
    const maxGridRatio = preset.scaleMode === 'fit_1_page_wide' ? 0.52 : 0.46;
    const maxGridWidth = printableWidthMm * maxGridRatio;
    if (gridWidthMm > maxGridWidth && rawGridTotal > 0) {
      const scale = maxGridWidth / rawGridTotal;
      columns = rawColumns.map((c) => ({ ...c, widthMm: c.widthMm * scale }));
      gridWidthMm = maxGridWidth;
    }
    const availableTimeline = Math.max(40, printableWidthMm - gridWidthMm);
    const fitMmPerDay = availableTimeline / totalDays;

    if (preset.scaleMode === 'fit_1_page_wide') {
      mmPerDay = fitMmPerDay;
      horizontalPages = 1;
    } else {
      // fit_width keeps readable density (minimum 0.45 mm/day) and tiles if very long
      mmPerDay = Math.max(fitMmPerDay, Math.min(ZOOM_MM_PER_DAY[preset.zoom], 0.65));
      const fullTimelineMm = totalDays * mmPerDay;
      if (fullTimelineMm <= availableTimeline + 1) {
        mmPerDay = fitMmPerDay;
        horizontalPages = 1;
      } else {
        const remainingMm = Math.max(0, fullTimelineMm - availableTimeline);
        horizontalPages = 1 + Math.ceil(remainingMm / printableWidthMm);
      }
    }
  } else {
    // custom_zoom: strict user zoom scale, tile horizontally when exceeding printableWidth
    const maxGridWidth = printableWidthMm * 0.6;
    if (gridWidthMm > maxGridWidth && rawGridTotal > 0) {
      const scale = maxGridWidth / rawGridTotal;
      columns = rawColumns.map((c) => ({ ...c, widthMm: c.widthMm * scale }));
      gridWidthMm = maxGridWidth;
    }
    const firstPageTimeline = Math.max(30, printableWidthMm - gridWidthMm);
    const fullTimelineMm = totalDays * mmPerDay;
    if (fullTimelineMm <= firstPageTimeline + 0.5) {
      horizontalPages = 1;
    } else {
      const remainingMm = fullTimelineMm - firstPageTimeline;
      horizontalPages = 1 + Math.ceil(remainingMm / printableWidthMm);
    }
  }

  // Vertical pagination math (never splits a row)
  const firstPageBody = Math.max(rowHeightMm, printableHeightMm - tableHeaderHeightMm);
  const rowsPerPage = Math.max(1, Math.floor(firstPageBody / rowHeightMm));
  const verticalPages = Math.max(1, Math.ceil(Math.max(1, rowCount) / rowsPerPage));

  const bodyX = mLeft;
  const bodyY = mTop + headerHeightMm + headerGap;
  const totalPages = verticalPages * horizontalPages;

  // Build exact horizontal tile boundaries
  const hTiles: Array<{
    includeGrid: boolean;
    gridWidthMm: number;
    timelineWidthMm: number;
    startEpoch: number;
    endEpoch: number;
  }> = [];

  let cursorEpoch = params.rangeStartEpoch;
  for (let h = 0; h < horizontalPages; h++) {
    const includeGrid = h === 0;
    const tileGridW = includeGrid ? gridWidthMm : 0;
    const tileTimelineW = Math.max(20, printableWidthMm - tileGridW);
    const daysFit = Math.max(1, Math.round(tileTimelineW / mmPerDay));
    const endEpoch =
      h === horizontalPages - 1
        ? params.rangeEndEpoch
        : Math.min(params.rangeEndEpoch, cursorEpoch + daysFit);

    hTiles.push({
      includeGrid,
      gridWidthMm: tileGridW,
      timelineWidthMm: tileTimelineW,
      startEpoch: cursorEpoch,
      endEpoch: Math.max(cursorEpoch + 1, endEpoch),
    });
    cursorEpoch = endEpoch;
  }

  const pages: GanttPdfPageSlice[] = [];
  let pageIndex = 0;

  for (let v = 0; v < verticalPages; v++) {
    const rowStart = v * rowsPerPage;
    const rowEnd = Math.min(rowCount, rowStart + rowsPerPage);
    const showTableHeader = v === 0 || preset.repeatHeaders;

    for (let h = 0; h < horizontalPages; h++) {
      const tile = hTiles[h]!;
      pages.push({
        pageIndex,
        pageNumber: pageIndex + 1,
        totalPages,
        vPage: v,
        hPage: h,
        rowStart,
        rowEnd,
        includeGrid: tile.includeGrid,
        rangeStartEpoch: tile.startEpoch,
        rangeEndEpoch: tile.endEpoch,
        mmPerDay,
        gridWidthMm: tile.gridWidthMm,
        timelineWidthMm: tile.timelineWidthMm,
        showTableHeader,
      });
      pageIndex++;
    }
  }

  return {
    pageWidthMm: page.width,
    pageHeightMm: page.height,
    contentX: mLeft,
    contentY: mTop,
    printableWidthMm,
    printableHeightMm,
    headerHeightMm,
    footerHeightMm,
    tableHeaderHeightMm,
    rowHeightMm,
    bodyX,
    bodyY,
    bodyHeightMm: printableHeightMm,
    verticalPages,
    horizontalPages,
    totalPages,
    rowsPerPage,
    columns,
    pages,
  };
}
