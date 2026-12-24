/**
 * Executive PDF Report Generator (jsPDF + jspdf-autotable).
 * Supports offline Arabic TTF font registration (using bundled public/fonts/NotoSansArabic-Regular.ttf)
 * and renders a crisp vector S-Curve directly into the executive summary.
 */

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ProjectBundle } from '@/types/io';
import type { ScheduleResult } from '@/types/schedule';
import type { EvmReport } from '@/types/evm';
import { hasArabic, shapeArabicForPdf } from '@/utils/arabicPdf';

let cachedArabicFontBase64: string | null = null;
let arabicFontLoadAttempted = false;

async function tryLoadArabicFont(): Promise<string | null> {
  if (arabicFontLoadAttempted) return cachedArabicFontBase64;
  arabicFontLoadAttempted = true;
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}fonts/NotoSansArabic-Regular.ttf`);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
    cachedArabicFontBase64 = btoa(binary);
    return cachedArabicFontBase64;
  } catch {
    return null;
  }
}

export async function generateExecutivePdf(
  bundle: ProjectBundle,
  schedule: ScheduleResult,
  evm: EvmReport,
  locale: 'en' | 'ar' = 'en',
): Promise<Uint8Array> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const fontB64 = await tryLoadArabicFont();
  const hasArabicFont = Boolean(fontB64);

  if (fontB64) {
    doc.addFileToVFS('NotoSansArabic-Regular.ttf', fontB64);
    doc.addFont('NotoSansArabic-Regular.ttf', 'NotoArabic', 'normal');
  }

  const fmtText = (txt: string): string => {
    if (hasArabicFont && hasArabic(txt)) return shapeArabicForPdf(txt);
    return txt;
  };

  const { project } = bundle;
  const k = evm.kpis;
  const base = project.baseCurrency;
  const useAr = locale === 'ar' && hasArabicFont;

  const setFont = (bold = false) => {
    if (hasArabicFont && useAr) doc.setFont('NotoArabic', 'normal');
    else doc.setFont('helvetica', bold ? 'bold' : 'normal');
  };

  // Header Banner
  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 297, 24, 'F');
  doc.setTextColor(255, 255, 255);
  setFont(true);
  doc.setFontSize(15);
  doc.text(
    fmtText(useAr ? `تقرير الأداء التنفيذي — ${project.nameAr}` : `Executive Project Report — ${project.name}`),
    useAr ? 283 : 14,
    11,
    { align: useAr ? 'right' : 'left' },
  );
  setFont(false);
  doc.setFontSize(9);
  doc.text(
    `${project.code}   |   Start: ${schedule.projectStart}   |   Finish: ${schedule.projectFinish}   |   Data Date: ${k.dataDate}   |   Currency: ${base}`,
    14,
    18,
  );

  // KPI Cards Row (10 compact cards covering EAC, ETC, VAC, and active TCPI)
  doc.setTextColor(15, 23, 42);
  const kpiItems: Array<[string, string]> = [
    ['BAC', `${Math.round(k.bac).toLocaleString()} ${base}`],
    ['PV', `${Math.round(k.pv).toLocaleString()} ${base}`],
    ['EV', `${Math.round(k.ev).toLocaleString()} ${base}`],
    ['AC', `${Math.round(k.ac).toLocaleString()} ${base}`],
    ['SPI', k.spi !== null ? k.spi.toFixed(2) : '—'],
    ['CPI', k.cpi !== null ? k.cpi.toFixed(2) : '—'],
    ['EAC', k.eac !== null ? `${Math.round(k.eac).toLocaleString()} ${base}` : '—'],
    ['ETC', k.etc !== null ? `${Math.round(k.etc).toLocaleString()} ${base}` : '—'],
    ['VAC', k.vac !== null ? `${Math.round(k.vac).toLocaleString()} ${base}` : '—'],
    [`TCPI (${k.tcpiBasis.toUpperCase()})`, k.tcpi !== null ? k.tcpi.toFixed(2) : '—'],
  ];

  const cardW = 25.3;
  const gap = 1.78;
  kpiItems.forEach(([label, val], i) => {
    const x = 14 + i * (cardW + gap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, 30, cardW, 18, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(label, x + 2, 35.5);
    doc.setFontSize(7.2);
    doc.setTextColor(15, 23, 42);
    doc.text(val, x + 2, 43);
  });

  // Vector S-Curve Chart
  const chartX = 14;
  const chartY = 55;
  const chartW = 269;
  const chartH = 54;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(chartX, chartY, chartW, chartH, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Cumulative S-Curve (PV / EV / AC)', chartX + 4, chartY + 6);

  const series = evm.series;
  if (series.length >= 2) {
    const maxVal = Math.max(
      1,
      ...series.map((s) => Math.max(s.cumulativePv, s.cumulativeEv ?? 0, s.cumulativeAc ?? 0, s.projectedEac ?? 0)),
    );
    const px = (idx: number) => chartX + 18 + (idx / (series.length - 1)) * (chartW - 26);
    const py = (v: number) => chartY + chartH - 10 - (v / maxVal) * (chartH - 21);

    // Grid lines
    doc.setDrawColor(226, 232, 240);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    for (let g = 0; g <= 3; g++) {
      const val = (maxVal * g) / 3;
      const gy = py(val);
      doc.line(chartX + 18, gy, chartX + chartW - 8, gy);
      doc.text(`${Math.round(val / 1000)}k`, chartX + 3, gy + 1.5);
    }

    const drawSeries = (
      getter: (s: (typeof series)[number]) => number | null,
      rgb: [number, number, number],
      width = 0.65,
    ) => {
      doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
      doc.setLineWidth(width);
      let prev: [number, number] | null = null;
      series.forEach((s, i) => {
        const val = getter(s);
        if (val === null) {
          prev = null;
          return;
        }
        const cur: [number, number] = [px(i), py(val)];
        if (prev) doc.line(prev[0], prev[1], cur[0], cur[1]);
        prev = cur;
      });
    };

    drawSeries((s) => s.cumulativePv, [99, 102, 241], 0.8);
    drawSeries((s) => s.cumulativeEv, [5, 150, 105], 0.8);
    drawSeries((s) => s.cumulativeAc, [220, 38, 38], 0.8);
    drawSeries((s) => s.projectedEac, [245, 158, 11], 0.6);
    doc.setLineWidth(0.2);

    // X labels
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    series.forEach((s, i) => {
      doc.text(s.label, px(i), chartY + chartH - 3.5, { align: 'center' });
    });

    // Legend
    const legends: Array<[string, [number, number, number]]> = [
      ['PV', [99, 102, 241]],
      ['EV', [5, 150, 105]],
      ['AC', [220, 38, 38]],
      ['EAC', [245, 158, 11]],
    ];
    legends.forEach(([lbl, rgb], i) => {
      const lx = chartX + chartW - 64 + i * 15;
      doc.setFillColor(rgb[0], rgb[1], rgb[2]);
      doc.rect(lx, chartY + 3.5, 4, 2.5, 'F');
      doc.setTextColor(51, 65, 85);
      doc.text(lbl, lx + 5, chartY + 5.7);
    });
  }

  // WBS Summary & Critical Activities Table
  const tableBody = bundle.wbsNodes.map((w) => {
    const r = schedule.wbsRollups[w.id];
    const nameStr = useAr ? w.nameAr : w.name;
    return [
      w.code,
      fmtText(nameStr),
      `${r?.durationDays ?? 0}d`,
      r?.earlyStart ?? '',
      r?.earlyFinish ?? '',
      `${Math.round(r?.physicalPercentComplete ?? 0)}%`,
      r?.isCritical ? 'YES' : 'NO',
      Math.round(r?.plannedCostBase ?? 0).toLocaleString(),
      Math.round(r?.actualCostBase ?? 0).toLocaleString(),
    ];
  });

  autoTable(doc, {
    startY: chartY + chartH + 6,
    head: [[
      'WBS',
      'Phase Name',
      'Dur',
      'Start',
      'Finish',
      'Phys %',
      'Critical',
      `Planned (${base})`,
      `Actual (${base})`,
    ]],
    body: tableBody,
    styles: {
      fontSize: 8,
      font: hasArabicFont && useAr ? 'NotoArabic' : 'helvetica',
      cellPadding: 2.5,
    },
    headStyles: {
      fillColor: [30, 58, 138],
      textColor: 255,
      fontStyle: 'bold',
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });

  // Page 2: Activity-Level EVM Breakdown (incl. EAC, ETC, VAC, TCPI & Project Total)
  doc.addPage('a4', 'landscape');
  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 297, 16, 'F');
  doc.setTextColor(255, 255, 255);
  setFont(true);
  doc.setFontSize(12);
  doc.text(
    fmtText(
      useAr
        ? `تفصيل القيمة المكتسبة على مستوى الأنشطة — ${base}`
        : `Activity-Level EVM Breakdown (${base} · ${k.eacFormula.toUpperCase()} · TCPI ${k.tcpiBasis.toUpperCase()})`,
    ),
    useAr ? 283 : 14,
    10.5,
    { align: useAr ? 'right' : 'left' },
  );

  const fmtM = (v: number | null) => (v !== null && Number.isFinite(v) ? Math.round(v).toLocaleString() : '—');
  const fmtI = (v: number | null) => (v !== null && Number.isFinite(v) ? v.toFixed(2) : '—');

  const evmBody = evm.activities
    .filter((r) => r.bac > 0 || r.ac > 0)
    .map((r) => [
      r.activityCode,
      fmtText(useAr ? r.nameAr : r.name),
      fmtM(r.bac),
      fmtM(r.pv),
      fmtM(r.ev),
      fmtM(r.ac),
      fmtM(r.sv),
      fmtM(r.cv),
      fmtI(r.spi),
      fmtI(r.cpi),
      fmtM(r.eac),
      fmtM(r.etc),
      fmtM(r.vac),
      fmtI(r.tcpi),
    ]);

  autoTable(doc, {
    startY: 22,
    head: [[
      'ID',
      useAr ? fmtText('النشاط') : 'Activity',
      'BAC',
      'PV',
      'EV',
      'AC',
      'SV',
      'CV',
      'SPI',
      'CPI',
      'EAC',
      'ETC',
      'VAC',
      `TCPI (${k.tcpiBasis.toUpperCase()})`,
    ]],
    body: evmBody,
    foot: [[
      'TOTAL',
      useAr ? fmtText('إجمالي المشروع') : 'Project Total',
      fmtM(k.bac),
      fmtM(k.pv),
      fmtM(k.ev),
      fmtM(k.ac),
      fmtM(k.sv),
      fmtM(k.cv),
      fmtI(k.spi),
      fmtI(k.cpi),
      fmtM(k.eac),
      fmtM(k.etc),
      fmtM(k.vac),
      fmtI(k.tcpi),
    ]],
    styles: {
      fontSize: 6.8,
      font: hasArabicFont && useAr ? 'NotoArabic' : 'helvetica',
      cellPadding: 1.8,
      halign: 'right',
    },
    columnStyles: {
      0: { halign: 'left', cellWidth: 15 },
      1: { halign: useAr ? 'right' : 'left', cellWidth: 50 },
    },
    headStyles: {
      fillColor: [30, 58, 138],
      textColor: 255,
      fontStyle: 'bold',
    },
    footStyles: {
      fillColor: [226, 232, 240],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 10, right: 10 },
  });

  const arrayBuf = doc.output('arraybuffer');
  return new Uint8Array(arrayBuf);
}
