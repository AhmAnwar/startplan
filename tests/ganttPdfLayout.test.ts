import { describe, expect, it } from 'vitest';
import { getDefaultColumnConfig, getVisibleColumns } from '@/engine/columnDefs';
import {
  computeGanttPdfLayout,
  createDefaultPrintPreset,
  getPageDimensionsMm,
  normalizeZoneWidths,
  replacePrintTokens,
  updateZoneWidth,
} from '@/engine/exporters/ganttPdfLayout';

describe('Gantt PDF Layout, Zone Widths & Multi-Page Pagination (ganttPdfLayout.ts)', () => {
  it('normalizes 3-zone header/footer widths to always sum strictly to 100', () => {
    const cases: Array<[number, number, number]> = [
      [30, 40, 30],
      [1, 1, 1],
      [100, 200, 300],
      [0, -5, Number.NaN],
      [12, 37, 81],
    ];
    for (const c of cases) {
      const n = normalizeZoneWidths(c);
      expect(n[0] + n[1] + n[2]).toBe(100);
      expect(n[0]).toBeGreaterThanOrEqual(5);
      expect(n[1]).toBeGreaterThanOrEqual(5);
      expect(n[2]).toBeGreaterThanOrEqual(5);
    }

    const updated = updateZoneWidth([30, 40, 30], 0, 50);
    expect(updated[0]).toBe(50);
    expect(updated[0] + updated[1] + updated[2]).toBe(100);
  });

  it('replaces all dynamic inline tokens in EN and AR', () => {
    const template = '{ProjectName} ({ProjectCode}) | DD:{DataDate} | PD:{PrintDate} | {BaseCurrency} | BL:{ActiveBaseline} | {PageXofY}';
    const en = replacePrintTokens(template, {
      projectName: 'HQ Tower',
      projectCode: 'HQ-01',
      dataDate: '2026-01-15',
      printDate: '2026-12-24',
      pageNumber: 2,
      totalPages: 5,
      baseCurrency: 'SAR',
      activeBaseline: 'Baseline 1',
      locale: 'en',
    });
    expect(en).toContain('HQ Tower (HQ-01)');
    expect(en).toContain('DD:2026-01-15');
    expect(en).toContain('PD:2026-12-24');
    expect(en).toContain('SAR');
    expect(en).toContain('BL:Baseline 1');
    expect(en).toContain('Page 2 of 5');

    const ar = replacePrintTokens('{PageXofY}', {
      projectName: 'برج المقر',
      projectCode: 'HQ-01',
      dataDate: '2026-01-15',
      printDate: '2026-12-24',
      pageNumber: 1,
      totalPages: 3,
      baseCurrency: 'SAR',
      activeBaseline: 'أساس 1',
      locale: 'ar',
    });
    expect(ar).toBe('صفحة 1 من 3');
  });

  it('paginates rows across A4/A3/A1 portrait & landscape with zero dropped or duplicated rows', () => {
    const visibleCols = getVisibleColumns(getDefaultColumnConfig());
    const sizes = [
      ['A4', 'portrait'],
      ['A4', 'landscape'],
      ['A3', 'landscape'],
      ['A1', 'portrait'],
    ] as const;

    for (const [paperSize, orientation] of sizes) {
      const preset = {
        ...createDefaultPrintPreset('en'),
        paperSize,
        orientation,
        scaleMode: 'fit_1_page_wide' as const,
      };
      const dims = getPageDimensionsMm(paperSize, orientation);
      const rowCount = 123;
      const plan = computeGanttPdfLayout({
        preset,
        visibleColumns: visibleCols,
        locale: 'en',
        rowCount,
        rangeStartEpoch: 20400,
        rangeEndEpoch: 20580,
      });

      expect(plan.pageWidthMm).toBe(dims.width);
      expect(plan.pageHeightMm).toBe(dims.height);
      expect(plan.horizontalPages).toBe(1);
      expect(plan.pages.length).toBe(plan.verticalPages);

      const seen = new Set<number>();
      for (const slice of plan.pages) {
        for (let r = slice.rowStart; r < slice.rowEnd; r++) {
          expect(seen.has(r)).toBe(false);
          seen.add(r);
        }
      }
      expect(seen.size).toBe(rowCount);
    }
  });

  it('tiles horizontally across multiple pages in custom_zoom mode for long timelines', () => {
    const preset = {
      ...createDefaultPrintPreset('en'),
      paperSize: 'A4' as const,
      orientation: 'landscape' as const,
      scaleMode: 'custom_zoom' as const,
      zoom: 'day' as const,
    };
    const plan = computeGanttPdfLayout({
      preset,
      visibleColumns: getVisibleColumns(getDefaultColumnConfig()),
      locale: 'en',
      rowCount: 10,
      rangeStartEpoch: 20400,
      rangeEndEpoch: 20520, // 120 days @ 7.5 mm/day = 900mm timeline
    });
    expect(plan.horizontalPages).toBeGreaterThan(1);
    expect(plan.pages[0]!.includeGrid).toBe(true);
    expect(plan.pages[1]!.includeGrid).toBe(false);
  });
});
