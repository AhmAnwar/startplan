/**
 * Types for Primavera P6-style Print Setup, 3-Zone Header/Footer Designer,
 * Persistent Print Presets, and Multi-Page Schedule + Gantt PDF Layout.
 */

import type { GanttZoom, ISODateString } from './domain';

export type PaperSize = 'A4' | 'A3' | 'A2' | 'A1' | 'Tabloid';

export type PrintOrientation = 'landscape' | 'portrait';

export type PrintScaleMode = 'fit_width' | 'fit_1_page_wide' | 'custom_zoom';

export type PrintDateRange = 'full_project' | 'custom';

export type PrintZoneType = 'empty' | 'text' | 'image' | 'variable' | 'legend';

export type PrintAlign = 'left' | 'center' | 'right';

export type PrintImageFit = 'contain' | 'cover' | 'fill';

export interface PrintMarginsMm {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PrintZoneConfig {
  /** Adjusted width percentage; zones in a band always normalize to 100 */
  widthPercent: number;
  type: PrintZoneType;
  /** Free multiline text supporting tokens: {ProjectName}, {ProjectCode}, {DataDate}, {PrintDate}, {PageXofY}, {BaseCurrency}, {ActiveBaseline} */
  text: string;
  fontSize: number;
  align: PrintAlign;
  bold: boolean;
  /** Optional rasterized PNG/JPEG data URL (SVGs converted to PNG on upload) */
  imageDataUrl?: string;
  imageHeightMm?: number;
  imageWidthPercent?: number;
  objectFit?: PrintImageFit;
}

export interface PrintBandConfig {
  enabled: boolean;
  /** Height in millimeters (12..60mm) */
  heightMm: number;
  borderColor: string;
  showBorders: boolean;
  zones: [PrintZoneConfig, PrintZoneConfig, PrintZoneConfig];
}

export interface PrintPreset {
  id: string;
  name: string;
  paperSize: PaperSize;
  orientation: PrintOrientation;
  marginsMm: PrintMarginsMm;
  scaleMode: PrintScaleMode;
  zoom: GanttZoom;
  showBaselineBars: boolean;
  showDependencyArrows: boolean;
  showDataDate: boolean;
  showLegend: boolean;
  showGridLines: boolean;
  repeatHeaders: boolean;
  dateRange: PrintDateRange;
  customStartDate?: ISODateString;
  customEndDate?: ISODateString;
  header: PrintBandConfig;
  footer: PrintBandConfig;
  updatedAt: string;
}

export interface PdfColumnSlice {
  id: string;
  label: string;
  widthMm: number;
  align: PrintAlign;
}

export interface GanttPdfPageSlice {
  pageIndex: number; // 0-based
  pageNumber: number; // 1-based
  totalPages: number;
  vPage: number; // 0-based vertical row page
  hPage: number; // 0-based horizontal timeline page
  rowStart: number; // inclusive
  rowEnd: number; // exclusive
  includeGrid: boolean;
  rangeStartEpoch: number; // half-open start epoch day on this tile
  rangeEndEpoch: number; // half-open end epoch day on this tile
  mmPerDay: number;
  gridWidthMm: number;
  timelineWidthMm: number;
  showTableHeader: boolean;
}

export interface GanttPdfLayoutPlan {
  pageWidthMm: number;
  pageHeightMm: number;
  contentX: number;
  contentY: number;
  printableWidthMm: number;
  printableHeightMm: number;
  headerHeightMm: number;
  footerHeightMm: number;
  tableHeaderHeightMm: number;
  rowHeightMm: number;
  bodyX: number;
  bodyY: number;
  bodyHeightMm: number;
  verticalPages: number;
  horizontalPages: number;
  totalPages: number;
  rowsPerPage: number;
  columns: PdfColumnSlice[];
  pages: GanttPdfPageSlice[];
}
