import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  ImagePlus,
  Loader2,
  Plus,
  Printer,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  deletePrintPreset,
  listPrintPresets,
  savePrintPreset,
} from '@/db/repository';
import { getColumnDef, getVisibleColumns } from '@/engine/columnDefs';
import { formatISODate } from '@/engine/dateUtils';
import {
  PRINT_TOKENS,
  createDefaultPrintPreset,
  normalizeZoneWidths,
  replacePrintTokens,
  updateZoneWidth,
  type PrintTokenValues,
} from '@/engine/exporters/ganttPdfLayout';
import { buildGanttPdfPlan, generateGanttPdf } from '@/engine/exporters/ganttPdfExporter';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { GanttZoom } from '@/types/domain';
import type {
  PaperSize,
  PrintAlign,
  PrintBandConfig,
  PrintImageFit,
  PrintOrientation,
  PrintPreset,
  PrintScaleMode,
  PrintZoneConfig,
  PrintZoneType,
} from '@/types/print';
import { downloadBinaryFile } from '@/utils/download';
import type { ScheduleRow } from './scheduleRows';

interface GanttPrintModalProps {
  rows: ScheduleRow[];
}

type DesignerTab = 'page' | 'header' | 'footer' | 'columns' | 'presets';

const PAPER_SIZES: PaperSize[] = ['A4', 'A3', 'A2', 'A1', 'Tabloid'];

/** Converts PNG/JPEG/SVG upload to PNG data URL so jsPDF embeds it cleanly offline. */
async function readUploadAsRasterDataUrl(file: File): Promise<string> {
  const isSvg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
  if (!isSvg) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.readAsDataURL(file);
    });
  }
  const svgText = await file.text();
  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const targetW = Math.max(240, img.naturalWidth || 400);
        const targetH = Math.max(120, img.naturalHeight || 200);
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        ctx.drawImage(img, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Failed to rasterize SVG logo'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function GanttPrintModal({ rows }: GanttPrintModalProps) {
  const {
    locale,
    printModalOpen,
    setPrintModalOpen,
    setColumnChooserOpen,
    columnConfig,
    showToast,
  } = useUIStore();
  const {
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    baselineActivities,
    baselines,
    activityCodeTypes,
    activityCodeValues,
    schedule,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [tab, setTab] = useState<DesignerTab>('page');
  const [preset, setPreset] = useState<PrintPreset>(() => createDefaultPrintPreset(locale));
  const [savedPresets, setSavedPresets] = useState<PrintPreset[]>([]);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [previewPageIdx, setPreviewPageIdx] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    if (!printModalOpen) return;
    void listPrintPresets().then((list) => {
      setSavedPresets(list);
    });
    setPreviewPageIdx(0);
  }, [printModalOpen]);

  const visibleColumns = useMemo(
    () => getVisibleColumns(columnConfig, activityCodeTypes),
    [columnConfig, activityCodeTypes],
  );

  const plan = useMemo(() => {
    if (!project || !schedule?.ok) return null;
    return buildGanttPdfPlan({
      preset,
      project,
      calendars,
      wbsNodes,
      activities,
      dependencies,
      baselineActivities,
      baselines,
      activityCodeTypes,
      activityCodeValues,
      schedule,
      rows,
      visibleColumns,
      locale,
    });
  }, [
    preset,
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    baselineActivities,
    baselines,
    activityCodeTypes,
    activityCodeValues,
    schedule,
    rows,
    visibleColumns,
    locale,
  ]);

  useEffect(() => {
    if (plan && previewPageIdx >= plan.pages.length) {
      setPreviewPageIdx(Math.max(0, plan.pages.length - 1));
    }
  }, [plan, previewPageIdx]);

  if (!printModalOpen || !project || !schedule?.ok || !plan) return null;

  const activeSlice = plan.pages[previewPageIdx] ?? plan.pages[0]!;
  const activeBaselineObj = baselines.find((b) => b.id === project.activeBaselineId);
  const printDate = formatISODate(Math.floor(Date.now() / 86_400_000));

  const tokens: PrintTokenValues = {
    projectName: isAr ? project.nameAr : project.name,
    projectCode: project.code,
    dataDate: project.dataDate,
    printDate,
    pageNumber: activeSlice.pageNumber,
    totalPages: activeSlice.totalPages,
    baseCurrency: project.baseCurrency,
    activeBaseline: activeBaselineObj
      ? isAr
        ? activeBaselineObj.nameAr
        : activeBaselineObj.name
      : isAr
        ? 'لا يوجد'
        : 'None',
    locale,
  };

  const updateBand = (role: 'header' | 'footer', patch: Partial<PrintBandConfig>) => {
    setPreset((prev) => ({
      ...prev,
      [role]: { ...prev[role], ...patch },
    }));
  };

  const updateZone = (
    role: 'header' | 'footer',
    zoneIdx: 0 | 1 | 2,
    patch: Partial<PrintZoneConfig>,
  ) => {
    setPreset((prev) => {
      const band = prev[role];
      const nextZones: [PrintZoneConfig, PrintZoneConfig, PrintZoneConfig] = [
        { ...band.zones[0] },
        { ...band.zones[1] },
        { ...band.zones[2] },
      ];
      nextZones[zoneIdx] = { ...nextZones[zoneIdx]!, ...patch };
      return { ...prev, [role]: { ...band, zones: nextZones } };
    });
  };

  const handleZoneWidthChange = (role: 'header' | 'footer', zoneIdx: 0 | 1 | 2, val: number) => {
    setPreset((prev) => {
      const band = prev[role];
      const nextWidths = updateZoneWidth(
        [band.zones[0].widthPercent, band.zones[1].widthPercent, band.zones[2].widthPercent],
        zoneIdx,
        val,
      );
      const nextZones: [PrintZoneConfig, PrintZoneConfig, PrintZoneConfig] = [
        { ...band.zones[0], widthPercent: nextWidths[0] },
        { ...band.zones[1], widthPercent: nextWidths[1] },
        { ...band.zones[2], widthPercent: nextWidths[2] },
      ];
      return { ...prev, [role]: { ...band, zones: nextZones } };
    });
  };

  const handleLogoUpload = async (
    role: 'header' | 'footer',
    zoneIdx: 0 | 1 | 2,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const dataUrl = await readUploadAsRasterDataUrl(file);
      updateZone(role, zoneIdx, { type: 'image', imageDataUrl: dataUrl });
      showToast(isAr ? 'تم تحميل الشعار بنجاح' : 'Logo uploaded', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Logo upload failed', 'error');
    }
  };

  const handleSavePreset = async (asNew = false) => {
    const name = (presetNameDraft.trim() || preset.name).trim();
    if (!name) return;
    const isDefaultId = preset.id === 'preset-default-a3';
    const next: PrintPreset = {
      ...preset,
      id: asNew || isDefaultId ? `preset-${Date.now()}` : preset.id,
      name,
      updatedAt: new Date().toISOString(),
    };
    await savePrintPreset(next);
    setPreset(next);
    setPresetNameDraft('');
    const list = await listPrintPresets();
    setSavedPresets(list);
    showToast(isAr ? `تم حفظ القالب: ${name}` : `Saved preset: ${name}`, 'success');
  };

  const handleDeletePreset = async (id: string) => {
    await deletePrintPreset(id);
    const list = await listPrintPresets();
    setSavedPresets(list);
    if (preset.id === id) {
      setPreset(createDefaultPrintPreset(locale));
    }
    showToast(isAr ? 'تم حذف القالب' : 'Preset deleted', 'info');
  };

  const handleExportPdf = async () => {
    setExporting(true);
    setProgress({ done: 0, total: plan.totalPages });
    try {
      const bytes = await generateGanttPdf({
        preset,
        project,
        calendars,
        wbsNodes,
        activities,
        dependencies,
        baselineActivities,
        baselines,
        activityCodeTypes,
        activityCodeValues,
        schedule,
        rows,
        visibleColumns,
        locale,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBinaryFile(`${project.code}-Gantt-${stamp}.pdf`, bytes, 'application/pdf');
      showToast(
        isAr
          ? `تم تصدير PDF بنجاح (${plan.totalPages} صفحة)`
          : `Exported PDF (${plan.totalPages} page${plan.totalPages > 1 ? 's' : ''})`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF export failed', 'error');
    } finally {
      setExporting(false);
      setProgress(null);
    }
  };

  const renderBandEditor = (role: 'header' | 'footer') => {
    const band = preset[role];
    const widths = normalizeZoneWidths([
      band.zones[0].widthPercent,
      band.zones[1].widthPercent,
      band.zones[2].widthPercent,
    ]);
    const zoneNames = isAr ? ['اليسار', 'الوسط', 'اليمين'] : ['Left', 'Center', 'Right'];

    return (
      <div className="space-y-3 text-xs">
        <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-app-border bg-app-surface-alt">
          <label className="flex items-center gap-2 font-semibold text-text-primary cursor-pointer">
            <input
              type="checkbox"
              checked={band.enabled}
              onChange={(e) => updateBand(role, { enabled: e.target.checked })}
            />
            <span>
              {role === 'header'
                ? isAr
                  ? 'تفعيل الترويسة (Header)'
                  : 'Enable Header'
                : isAr
                  ? 'تفعيل التذييل (Footer)'
                  : 'Enable Footer'}
            </span>
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-text-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={band.showBorders}
              onChange={(e) => updateBand(role, { showBorders: e.target.checked })}
            />
            <span>{isAr ? 'حدود' : 'Borders'}</span>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-text-secondary">
              {isAr ? `الارتفاع: ${band.heightMm} مم` : `Height: ${band.heightMm} mm`}
            </span>
            <input
              type="range"
              min={12}
              max={60}
              value={band.heightMm}
              onChange={(e) => updateBand(role, { heightMm: Number(e.target.value) })}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-text-secondary">
              {isAr ? 'لون الحدود' : 'Border Color'}
            </span>
            <input
              type="color"
              value={band.borderColor}
              onChange={(e) => updateBand(role, { borderColor: e.target.value })}
              className="h-7 w-full rounded border border-app-border cursor-pointer bg-app-surface"
            />
          </label>
        </div>

        <div className="text-[10px] text-text-muted px-2 py-1 rounded bg-app-surface-alt border border-app-border">
          <span className="font-semibold">{isAr ? 'المتغيرات المتاحة:' : 'Dynamic Tokens:'}</span>{' '}
          <span className="font-mono">{PRINT_TOKENS.join(' ')}</span>
        </div>

        {([0, 1, 2] as const).map((idx) => {
          const zone = band.zones[idx];
          return (
            <div
              key={idx}
              className="p-2.5 rounded-lg border border-app-border bg-app-surface space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-text-primary">
                  {isAr ? `منطقة ${zoneNames[idx]}` : `${zoneNames[idx]} Zone`}
                </span>
                <span className="font-mono text-[11px] font-bold text-brand">
                  {widths[idx]}%
                </span>
              </div>

              <input
                type="range"
                min={5}
                max={90}
                data-testid={`${role}-zone-${idx}-width`}
                value={widths[idx]}
                onChange={(e) => handleZoneWidthChange(role, idx, Number(e.target.value))}
                className="w-full"
              />

              <div className="grid grid-cols-3 gap-1.5">
                <select
                  value={zone.type}
                  data-testid={`${role}-zone-${idx}-type`}
                  onChange={(e) => updateZone(role, idx, { type: e.target.value as PrintZoneType })}
                  className="h-7 px-1.5 rounded border border-app-border bg-app-surface-alt text-[11px]"
                >
                  <option value="empty">{isAr ? 'فارغ' : 'Empty'}</option>
                  <option value="text">{isAr ? 'نص حر' : 'Text'}</option>
                  <option value="variable">{isAr ? 'متغير' : 'Variable'}</option>
                  <option value="image">{isAr ? 'شعار/صورة' : 'Logo / Image'}</option>
                  <option value="legend">{isAr ? 'دليل الألوان' : 'Legend'}</option>
                </select>
                <select
                  value={zone.align}
                  onChange={(e) => updateZone(role, idx, { align: e.target.value as PrintAlign })}
                  className="h-7 px-1.5 rounded border border-app-border bg-app-surface-alt text-[11px]"
                >
                  <option value="left">{isAr ? 'يسار' : 'Left'}</option>
                  <option value="center">{isAr ? 'وسط' : 'Center'}</option>
                  <option value="right">{isAr ? 'يمين' : 'Right'}</option>
                </select>
                <input
                  type="number"
                  min={5}
                  max={22}
                  step={0.5}
                  value={zone.fontSize}
                  onChange={(e) => updateZone(role, idx, { fontSize: Number(e.target.value) || 8 })}
                  className="h-7 px-1.5 rounded border border-app-border bg-app-surface-alt text-[11px] font-mono text-center"
                  title={isAr ? 'حجم الخط (pt)' : 'Font size (pt)'}
                />
              </div>

              {(zone.type === 'text' || zone.type === 'variable') && (
                <div className="space-y-1.5">
                  <textarea
                    rows={2}
                    data-testid={`${role}-zone-${idx}-text`}
                    value={zone.text}
                    onChange={(e) => updateZone(role, idx, { text: e.target.value })}
                    placeholder={isAr ? 'اكتب نصاً أو أدخل {PageXofY}' : 'Free text or {PageXofY}'}
                    className="w-full p-1.5 rounded border border-app-border bg-app-surface-alt text-[11px] font-mono focus:outline-none focus:border-brand"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] text-text-secondary cursor-pointer">
                      <input
                        type="checkbox"
                        checked={zone.bold}
                        onChange={(e) => updateZone(role, idx, { bold: e.target.checked })}
                      />
                      <span>{isAr ? 'خط عريض' : 'Bold'}</span>
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        updateZone(role, idx, { text: `${zone.text}{PageXofY}` })
                      }
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-brand-soft text-brand hover:underline cursor-pointer"
                    >
                      +&#123;PageXofY&#125;
                    </button>
                  </div>
                </div>
              )}

              {zone.type === 'image' && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded border border-app-border bg-app-surface-alt hover:border-brand text-[11px] font-medium cursor-pointer">
                      <ImagePlus className="h-3.5 w-3.5 text-brand" />
                      <span>{isAr ? 'رفع شعار (PNG/JPG/SVG)' : 'Upload Logo (PNG/JPG/SVG)'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/svg+xml"
                        data-testid={`${role}-zone-${idx}-file`}
                        onChange={(e) => void handleLogoUpload(role, idx, e)}
                        className="hidden"
                      />
                    </label>
                    {zone.imageDataUrl && (
                      <button
                        type="button"
                        onClick={() => updateZone(role, idx, { imageDataUrl: undefined })}
                        className="text-critical hover:underline text-[11px] cursor-pointer"
                      >
                        {isAr ? 'حذف' : 'Clear'}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-text-muted">{isAr ? 'الارتفاع مم' : 'H (mm)'}</span>
                      <input
                        type="number"
                        min={4}
                        max={50}
                        value={zone.imageHeightMm ?? 10}
                        onChange={(e) =>
                          updateZone(role, idx, { imageHeightMm: Number(e.target.value) || 10 })
                        }
                        className="h-6 px-1 rounded border border-app-border bg-app-surface-alt font-mono"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="text-text-muted">{isAr ? 'العرض %' : 'W (%)'}</span>
                      <input
                        type="number"
                        min={10}
                        max={100}
                        value={zone.imageWidthPercent ?? 90}
                        onChange={(e) =>
                          updateZone(role, idx, { imageWidthPercent: Number(e.target.value) || 90 })
                        }
                        className="h-6 px-1 rounded border border-app-border bg-app-surface-alt font-mono"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="text-text-muted">{isAr ? 'الملاءمة' : 'Fit'}</span>
                      <select
                        value={zone.objectFit ?? 'contain'}
                        onChange={(e) =>
                          updateZone(role, idx, { objectFit: e.target.value as PrintImageFit })
                        }
                        className="h-6 px-1 rounded border border-app-border bg-app-surface-alt"
                      >
                        <option value="contain">contain</option>
                        <option value="cover">cover</option>
                        <option value="fill">fill</option>
                      </select>
                    </label>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // Compute scaled preview dimensions (max fit inside preview pane)
  const previewAspect = plan.pageWidthMm / plan.pageHeightMm;
  const previewW = previewAspect >= 1 ? 660 : 420;
  const previewH = previewW / previewAspect;
  const scaleMmToPx = previewW / plan.pageWidthMm;

  const renderPreviewBand = (band: PrintBandConfig, heightMm: number) => {
    if (!band.enabled || heightMm <= 0) return null;
    const widths = normalizeZoneWidths([
      band.zones[0].widthPercent,
      band.zones[1].widthPercent,
      band.zones[2].widthPercent,
    ]);
    return (
      <div
        style={{
          height: heightMm * scaleMmToPx,
          borderColor: band.showBorders ? band.borderColor : 'transparent',
          borderWidth: band.showBorders ? 1 : 0,
        }}
        className="w-full flex shrink-0 overflow-hidden bg-white text-slate-900"
      >
        {([0, 1, 2] as const).map((idx) => {
          const z = band.zones[idx];
          return (
            <div
              key={idx}
              style={{
                width: `${widths[idx]}%`,
                borderInlineStartWidth: band.showBorders && idx > 0 ? 1 : 0,
                borderColor: band.borderColor,
                justifyContent:
                  z.align === 'center' ? 'center' : z.align === 'right' ? 'flex-end' : 'flex-start',
                textAlign: z.align,
              }}
              className="h-full px-1.5 py-0.5 flex items-center overflow-hidden"
            >
              {z.type === 'image' && z.imageDataUrl && (
                <img
                  src={z.imageDataUrl}
                  alt="logo"
                  style={{
                    maxHeight: (z.imageHeightMm ?? 10) * scaleMmToPx,
                    maxWidth: `${z.imageWidthPercent ?? 90}%`,
                    objectFit: z.objectFit ?? 'contain',
                  }}
                />
              )}
              {z.type === 'legend' && (
                <div className="flex flex-wrap items-center justify-center gap-2 text-[7px] text-slate-600">
                  <span className="inline-flex items-center gap-0.5">
                    <span className="inline-block w-2 h-1.5 bg-red-600" /> {isAr ? 'حرج' : 'Crit'}
                  </span>
                  <span className="inline-flex items-center gap-0.5">
                    <span className="inline-block w-2 h-1.5 bg-blue-600" /> {isAr ? 'عادي' : 'Task'}
                  </span>
                  <span className="inline-flex items-center gap-0.5">
                    <span className="inline-block text-amber-500">◆</span> {isAr ? 'معلم' : 'MS'}
                  </span>
                  {preset.showBaselineBars && (
                    <span className="inline-flex items-center gap-0.5">
                      <span className="inline-block w-2 h-1 bg-slate-400" /> {isAr ? 'أساس' : 'BL'}
                    </span>
                  )}
                </div>
              )}
              {(z.type === 'text' || z.type === 'variable') && (
                <div
                  style={{
                    fontSize: Math.max(6, z.fontSize * 0.72),
                    fontWeight: z.bold ? 700 : 400,
                    lineHeight: 1.25,
                  }}
                  className="whitespace-pre-line break-words w-full"
                >
                  {replacePrintTokens(z.text || '', tokens)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const sliceRows = rows.slice(activeSlice.rowStart, activeSlice.rowEnd);
  const totalDays = Math.max(1, activeSlice.rangeEndEpoch - activeSlice.rangeStartEpoch);

  const tabs: Array<{ id: DesignerTab; label: string }> = [
    { id: 'page', label: isAr ? 'الصفحة' : 'Page' },
    { id: 'header', label: isAr ? 'الترويسة' : 'Header' },
    { id: 'footer', label: isAr ? 'التذييل' : 'Footer' },
    { id: 'columns', label: isAr ? 'الأعمدة' : 'Columns' },
    { id: 'presets', label: isAr ? 'القوالب' : 'Presets' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[1px] p-3"
      onClick={() => !exporting && setPrintModalOpen(false)}
      data-testid="gantt-print-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1220px] h-[90vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
      >
        {/* Top Bar */}
        <div className="px-4 py-2.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <Printer className="h-4 w-4 text-brand" />
            <div>
              <h2 className="text-sm font-bold text-text-primary">
                {isAr ? 'إعدادات الطباعة وتصدير PDF للجدول وجانت' : 'Print Setup & Multi-Page Gantt PDF'}
              </h2>
              <p className="text-[11px] text-text-muted">
                {preset.paperSize} · {preset.orientation} · {plan.totalPages}{' '}
                {isAr ? 'صفحة' : plan.totalPages === 1 ? 'page' : 'pages'} ·{' '}
                {visibleColumns.length} {isAr ? 'أعمدة متزامنة' : 'synced columns'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={exporting}
              data-testid="print-export-pdf-btn"
              onClick={() => void handleExportPdf()}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              {exporting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>
                    {progress
                      ? `${progress.done}/${progress.total}`
                      : isAr
                        ? 'جاري التصدير...'
                        : 'Exporting...'}
                  </span>
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  <span>{isAr ? 'تصدير PDF' : 'Export PDF'}</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => setPrintModalOpen(false)}
              className="h-8 w-8 inline-flex items-center justify-center rounded-md text-text-muted hover:text-text-primary hover:bg-app-border/50 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Split Layout: Settings Sidebar + Live Preview */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left/Start Settings Sidebar */}
          <div className="w-[340px] shrink-0 border-e border-app-border bg-app-surface flex flex-col overflow-hidden">
            {/* Tabs */}
            <div className="grid grid-cols-5 border-b border-app-border bg-app-surface-alt shrink-0">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`print-tab-${t.id}`}
                  onClick={() => setTab(t.id)}
                  className={`py-2 text-[11px] font-semibold cursor-pointer transition-colors border-b-2 ${
                    tab === t.id
                      ? 'border-brand text-brand bg-app-surface'
                      : 'border-transparent text-text-muted hover:text-text-primary'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Tab Content */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {tab === 'page' && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-semibold text-text-secondary">
                        {isAr ? 'حجم الورق' : 'Paper Size'}
                      </span>
                      <select
                        value={preset.paperSize}
                        data-testid="print-paper-size"
                        onChange={(e) =>
                          setPreset((p) => ({ ...p, paperSize: e.target.value as PaperSize }))
                        }
                        className="h-8 px-2 rounded border border-app-border bg-app-surface-alt"
                      >
                        {PAPER_SIZES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-semibold text-text-secondary">
                        {isAr ? 'الاتجاه' : 'Orientation'}
                      </span>
                      <select
                        value={preset.orientation}
                        onChange={(e) =>
                          setPreset((p) => ({
                            ...p,
                            orientation: e.target.value as PrintOrientation,
                          }))
                        }
                        className="h-8 px-2 rounded border border-app-border bg-app-surface-alt"
                      >
                        <option value="landscape">{isAr ? 'أفقي' : 'Landscape'}</option>
                        <option value="portrait">{isAr ? 'عمودي' : 'Portrait'}</option>
                      </select>
                    </label>
                  </div>

                  <div>
                    <span className="text-[11px] font-semibold text-text-secondary block mb-1">
                      {isAr ? 'الهوامش (مم)' : 'Margins (mm)'}
                    </span>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                        <label key={side} className="flex flex-col gap-0.5 text-[10px]">
                          <span className="text-text-muted uppercase">{side}</span>
                          <input
                            type="number"
                            min={0}
                            max={40}
                            value={preset.marginsMm[side]}
                            onChange={(e) =>
                              setPreset((p) => ({
                                ...p,
                                marginsMm: {
                                  ...p.marginsMm,
                                  [side]: Math.max(0, Math.min(40, Number(e.target.value) || 0)),
                                },
                              }))
                            }
                            className="h-7 px-1 rounded border border-app-border bg-app-surface-alt font-mono text-center"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-semibold text-text-secondary">
                        {isAr ? 'وضع التحجيم' : 'Scale Mode'}
                      </span>
                      <select
                        value={preset.scaleMode}
                        onChange={(e) =>
                          setPreset((p) => ({
                            ...p,
                            scaleMode: e.target.value as PrintScaleMode,
                          }))
                        }
                        className="h-8 px-2 rounded border border-app-border bg-app-surface-alt"
                      >
                        <option value="fit_1_page_wide">
                          {isAr ? 'ملاءمة صفحة عرضياً' : 'Fit 1 Page Wide'}
                        </option>
                        <option value="fit_width">
                          {isAr ? 'ملاءمة العرض' : 'Fit Width'}
                        </option>
                        <option value="custom_zoom">
                          {isAr ? 'تكبير مخصص (أفقي)' : 'Custom Zoom (Tile)'}
                        </option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-semibold text-text-secondary">
                        {isAr ? 'المقياس الزمني' : 'Timescale'}
                      </span>
                      <select
                        value={preset.zoom}
                        onChange={(e) =>
                          setPreset((p) => ({ ...p, zoom: e.target.value as GanttZoom }))
                        }
                        className="h-8 px-2 rounded border border-app-border bg-app-surface-alt"
                      >
                        <option value="day">{isAr ? 'يوم' : 'Day'}</option>
                        <option value="week">{isAr ? 'أسبوع' : 'Week'}</option>
                        <option value="month">{isAr ? 'شهر' : 'Month'}</option>
                        <option value="quarter">{isAr ? 'ربع سنة' : 'Quarter'}</option>
                      </select>
                    </label>
                  </div>

                  <div className="p-2.5 rounded-lg border border-app-border bg-app-surface-alt space-y-1.5">
                    {(
                      [
                        ['showBaselineBars', isAr ? 'إظهار أشرطة خط الأساس' : 'Show Baseline Bars'],
                        ['showDependencyArrows', isAr ? 'إظهار أسهم العلاقات' : 'Show Dependency Arrows'],
                        ['showDataDate', isAr ? 'إظهار خط تاريخ البيانات' : 'Show Data Date Line'],
                        ['showGridLines', isAr ? 'إظهار خطوط الشبكة' : 'Show Grid Lines'],
                        ['repeatHeaders', isAr ? 'تكرار عناوين الجدول بكل صفحة' : 'Repeat Headers Every Page'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="flex items-center gap-2 cursor-pointer text-[11px]">
                        <input
                          type="checkbox"
                          checked={preset[key]}
                          onChange={(e) => setPreset((p) => ({ ...p, [key]: e.target.checked }))}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'header' && renderBandEditor('header')}
              {tab === 'footer' && renderBandEditor('footer')}

              {tab === 'columns' && (
                <div className="space-y-3 text-xs">
                  <div className="p-2.5 rounded-lg border border-app-border bg-app-surface-alt text-[11px] text-text-secondary">
                    {isAr
                      ? 'تُستخدم نفس الأعمدة الظاهرة وترتيبها في جدول العمل عند تصدير الـ PDF.'
                      : 'PDF export strictly mirrors the exact active WBS column order and selection.'}
                  </div>
                  <div className="space-y-1">
                    {visibleColumns.map((col, idx) => {
                      const def = getColumnDef(col.id, activityCodeTypes);
                      if (!def) return null;
                      return (
                        <div
                          key={col.id}
                          className="flex items-center justify-between px-2.5 py-1.5 rounded border border-app-border bg-app-surface"
                        >
                          <span className="font-medium">
                            {idx + 1}. {isAr ? def.labelAr : def.labelEn}
                          </span>
                          <span className="font-mono text-[10px] text-text-muted">{col.width}px</span>
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setColumnChooserOpen(true)}
                    className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-md border border-brand text-brand hover:bg-brand-soft font-semibold cursor-pointer"
                  >
                    <Columns3 className="h-3.5 w-3.5" />
                    <span>{isAr ? 'تعديل الأعمدة...' : 'Edit Columns...'}</span>
                  </button>
                </div>
              )}

              {tab === 'presets' && (
                <div className="space-y-3 text-xs">
                  <div className="flex gap-1.5">
                    <input
                      value={presetNameDraft}
                      data-testid="print-preset-name-input"
                      onChange={(e) => setPresetNameDraft(e.target.value)}
                      placeholder={isAr ? 'اسم القالب الجديد...' : 'New preset name...'}
                      className="flex-1 h-8 px-2 rounded border border-app-border bg-app-surface-alt text-xs focus:outline-none focus:border-brand"
                    />
                    <button
                      type="button"
                      data-testid="print-preset-save-btn"
                      onClick={() => void handleSavePreset(true)}
                      className="inline-flex items-center gap-1 h-8 px-2.5 rounded bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{isAr ? 'حفظ' : 'Save'}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPreset(createDefaultPrintPreset(locale))}
                    className="w-full h-7 inline-flex items-center justify-center gap-1 rounded border border-app-border bg-app-surface-alt hover:border-brand text-[11px] cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{isAr ? 'قالب افتراضي جديد (A3 أفقي)' : 'Reset to Default (A3 Landscape)'}</span>
                  </button>

                  <div className="space-y-1.5">
                    {savedPresets.length === 0 && (
                      <div className="text-center py-6 text-text-muted text-[11px]">
                        {isAr ? 'لا توجد قوالب محفوظة بعد' : 'No saved presets yet'}
                      </div>
                    )}
                    {savedPresets.map((sp) => (
                      <div
                        key={sp.id}
                        data-testid={`saved-preset-${sp.id}`}
                        className={`p-2 rounded-lg border flex items-center justify-between gap-2 ${
                          preset.id === sp.id
                            ? 'border-brand bg-brand-soft/60'
                            : 'border-app-border bg-app-surface-alt'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setPreset(sp)}
                          className="flex-1 text-start cursor-pointer"
                        >
                          <div className="font-semibold text-text-primary truncate">{sp.name}</div>
                          <div className="text-[10px] text-text-muted">
                            {sp.paperSize} · {sp.orientation} · {sp.scaleMode}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePreset(sp.id)}
                          className="p-1 text-text-muted hover:text-critical cursor-pointer"
                          title={isAr ? 'حذف القالب' : 'Delete preset'}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right/End Live Multi-Page Preview Pane */}
          <div className="flex-1 min-w-0 bg-slate-200/80 dark:bg-slate-900/90 flex flex-col overflow-hidden">
            {/* Page Navigation Bar */}
            <div className="h-10 px-4 border-b border-app-border bg-app-surface flex items-center justify-between shrink-0">
              <span className="text-[11px] font-semibold text-text-secondary">
                {isAr ? 'معاينة حية للصفحة' : 'Live Page Preview'} ({plan.pageWidthMm}×
                {plan.pageHeightMm} mm)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={previewPageIdx <= 0}
                  onClick={() => setPreviewPageIdx((i) => Math.max(0, i - 1))}
                  className="h-7 w-7 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt disabled:opacity-35 cursor-pointer"
                >
                  {isAr ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
                </button>
                <span
                  data-testid="print-page-indicator"
                  className="text-xs font-mono font-semibold text-text-primary min-w-[90px] text-center"
                >
                  {isAr
                    ? `صفحة ${activeSlice.pageNumber} / ${activeSlice.totalPages}`
                    : `Page ${activeSlice.pageNumber} / ${activeSlice.totalPages}`}
                </span>
                <button
                  type="button"
                  disabled={previewPageIdx >= plan.totalPages - 1}
                  onClick={() => setPreviewPageIdx((i) => Math.min(plan.totalPages - 1, i + 1))}
                  className="h-7 w-7 inline-flex items-center justify-center rounded border border-app-border bg-app-surface-alt disabled:opacity-35 cursor-pointer"
                >
                  {isAr ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {/* Scaled Paper Sheet */}
            <div className="flex-1 overflow-auto flex items-center justify-center p-5">
              <div
                style={{
                  width: previewW,
                  height: previewH,
                  paddingTop: preset.marginsMm.top * scaleMmToPx,
                  paddingRight: preset.marginsMm.right * scaleMmToPx,
                  paddingBottom: preset.marginsMm.bottom * scaleMmToPx,
                  paddingLeft: preset.marginsMm.left * scaleMmToPx,
                }}
                className="bg-white shadow-2xl border border-slate-300 flex flex-col justify-between shrink-0 overflow-hidden"
              >
                {/* Header */}
                {renderPreviewBand(preset.header, plan.headerHeightMm)}

                {/* Body */}
                <div className="flex-1 min-h-0 flex border border-slate-400 my-1 overflow-hidden bg-white text-slate-900">
                  {activeSlice.includeGrid && (
                    <div
                      style={{ width: activeSlice.gridWidthMm * scaleMmToPx }}
                      className="shrink-0 flex flex-col border-e border-slate-400 overflow-hidden"
                    >
                      {activeSlice.showTableHeader && (
                        <div
                          style={{ height: plan.tableHeaderHeightMm * scaleMmToPx }}
                          className="flex bg-slate-100 border-b border-slate-400 shrink-0 text-[6px] font-bold"
                        >
                          {plan.columns.map((c) => (
                            <div
                              key={c.id}
                              style={{ width: c.widthMm * scaleMmToPx }}
                              className="shrink-0 px-0.5 flex items-center justify-center border-e border-slate-300 truncate"
                            >
                              {c.label}
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex-1 overflow-hidden">
                        {sliceRows.map((row) => (
                          <div
                            key={row.id}
                            style={{ height: plan.rowHeightMm * scaleMmToPx }}
                            className={`flex items-center border-b border-slate-200 text-[5.5px] ${
                              row.kind === 'wbs' ? 'bg-blue-50 font-bold' : ''
                            }`}
                          >
                            {plan.columns.map((c) => (
                              <div
                                key={c.id}
                                style={{ width: c.widthMm * scaleMmToPx }}
                                className="shrink-0 px-0.5 border-e border-slate-200 truncate"
                              >
                                {c.id === 'name'
                                  ? row.kind === 'wbs'
                                    ? isAr
                                      ? row.wbs.nameAr
                                      : row.wbs.name
                                    : row.kind === 'group'
                                      ? isAr
                                        ? row.labelAr
                                        : row.label
                                      : isAr
                                        ? row.activity.nameAr
                                        : row.activity.name
                                  : c.id === 'activityCode'
                                    ? row.kind === 'wbs'
                                      ? row.wbs.code
                                      : row.kind === 'group'
                                        ? ''
                                        : row.activity.activityCode
                                    : '·'}
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Timeline Preview */}
                  <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
                    {activeSlice.showTableHeader && (
                      <div
                        style={{ height: plan.tableHeaderHeightMm * scaleMmToPx }}
                        className="bg-slate-100 border-b border-slate-400 shrink-0 flex items-center justify-between px-1 text-[6px] font-semibold text-slate-600"
                      >
                        <span>{formatISODate(activeSlice.rangeStartEpoch)}</span>
                        <span>{preset.zoom.toUpperCase()}</span>
                        <span>{formatISODate(activeSlice.rangeEndEpoch)}</span>
                      </div>
                    )}
                    <div className="flex-1 relative overflow-hidden">
                      {sliceRows.map((row) => {
                        const s = row.kind === 'activity' ? row.scheduled : row.rollup;
                        const leftPct = s
                          ? ((s.esEpoch - activeSlice.rangeStartEpoch) / totalDays) * 100
                          : 0;
                        const widthPct = s
                          ? Math.max(0.8, ((s.efEpoch - s.esEpoch) / totalDays) * 100)
                          : 0;
                        return (
                          <div
                            key={row.id}
                            style={{ height: plan.rowHeightMm * scaleMmToPx }}
                            className={`relative border-b border-slate-200 ${
                              row.kind === 'wbs' ? 'bg-blue-50/70' : ''
                            }`}
                          >
                            {s && leftPct < 100 && leftPct + widthPct > 0 && (
                              <div
                                style={{
                                  left: `${Math.max(0, leftPct)}%`,
                                  width: `${Math.min(100 - Math.max(0, leftPct), widthPct)}%`,
                                }}
                                className={`absolute top-1/2 -translate-y-1/2 rounded-[1px] ${
                                  row.kind === 'wbs'
                                    ? 'h-[35%] bg-blue-900'
                                    : s.isCritical
                                      ? 'h-[45%] bg-red-600'
                                      : 'h-[45%] bg-blue-600'
                                }`}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Footer */}
                {renderPreviewBand(preset.footer, plan.footerHeightMm)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
