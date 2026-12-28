import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Columns3,
  Download,
  Eye,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { SegmentedTabs } from '@/components/common/SegmentedTabs';
import {
  autoDetectColumnMapping,
  buildImportTemplateXlsx,
  buildSpreadsheetImportPlan,
  getAllImportFields,
  parsePastedText,
  parseSpreadsheetBytes,
  type ImportFieldKey,
  type ImportMode,
  type ParsedSheetData,
} from '@/engine/spreadsheetImport';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { downloadBinaryFile } from '@/utils/download';

type StepId = 'source' | 'map' | 'preview';
type PreviewFilter = 'all' | 'new' | 'update' | 'skipped' | 'invalid';

export function SpreadsheetImportModal() {
  const { locale, spreadsheetImportOpen, setSpreadsheetImportOpen, showToast } = useUIStore();
  const {
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    activityCodeTypes,
    activityCodeValues,
    commitSpreadsheetImport,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [step, setStep] = useState<StepId>('source');
  const [pasteText, setPasteText] = useState('');
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [parsed, setParsed] = useState<ParsedSheetData | null>(null);
  const [mapping, setMapping] = useState<ImportFieldKey[]>([]);
  const [mode, setMode] = useState<ImportMode>('upsert');
  const [autoCreateWbs, setAutoCreateWbs] = useState(true);
  const [defaultParentWbsId, setDefaultParentWbsId] = useState<string>('');
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [committing, setCommitting] = useState(false);

  const importFields = useMemo(
    () => getAllImportFields(activityCodeTypes),
    [activityCodeTypes],
  );

  const effectiveParentWbsId =
    defaultParentWbsId || wbsNodes.find((w) => w.parentId === null)?.id || wbsNodes[0]?.id || null;

  const plan = useMemo(() => {
    if (!project || !parsed || parsed.rows.length === 0) return null;
    return buildSpreadsheetImportPlan({
      headers: parsed.headers,
      rows: parsed.rows,
      mapping,
      mode,
      autoCreateWbs,
      defaultParentWbsId: effectiveParentWbsId,
      project,
      calendars,
      wbsNodes,
      activities,
      dependencies,
      codeTypes: activityCodeTypes,
      codeValues: activityCodeValues,
    });
  }, [
    project,
    parsed,
    mapping,
    mode,
    autoCreateWbs,
    effectiveParentWbsId,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    activityCodeTypes,
    activityCodeValues,
  ]);

  if (!spreadsheetImportOpen || !project) return null;

  const closeModal = () => {
    setSpreadsheetImportOpen(false);
  };

  const resetAll = () => {
    setStep('source');
    setPasteText('');
    setFileBuffer(null);
    setFileName('');
    setParsed(null);
    setMapping([]);
    setPreviewFilter('all');
  };

  const applyParsed = (data: ParsedSheetData) => {
    setParsed(data);
    setMapping(autoDetectColumnMapping(data.headers, activityCodeTypes));
    setPreviewFilter('all');
    if (data.headers.length > 0 && data.rows.length > 0) {
      setStep('map');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const buf = await file.arrayBuffer();
      setFileBuffer(buf);
      setFileName(file.name);
      const data = parseSpreadsheetBytes(buf, undefined, file.name);
      if (data.headers.length === 0 || data.rows.length === 0) {
        showToast(
          isAr ? 'الملف لا يحتوي على صفوف بيانات صالحة' : 'File contains no valid data rows',
          'error',
        );
        return;
      }
      applyParsed(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to parse file', 'error');
    }
  };

  const handleSheetChange = (sheetName: string) => {
    if (!fileBuffer) return;
    const data = parseSpreadsheetBytes(fileBuffer, sheetName, fileName);
    applyParsed(data);
  };

  const handleParsePaste = () => {
    const data = parsePastedText(pasteText);
    if (data.headers.length === 0 || data.rows.length === 0) {
      showToast(
        isAr
          ? 'الصق صف العناوين يليه صف نشاط واحد على الأقل (مفصول بـ Tab أو فاصلة)'
          : 'Paste a header row followed by at least one data row (Tab or comma separated)',
        'error',
      );
      return;
    }
    setFileBuffer(null);
    setFileName('');
    applyParsed(data);
  };

  const handleDownloadTemplate = () => {
    const bytes = buildImportTemplateXlsx(isAr);
    downloadBinaryFile(
      'StartPlan-Activities-Template.xlsx',
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(
      isAr ? 'تم تنزيل قالب Excel الجاهز' : 'Downloaded Excel import template',
      'success',
    );
  };

  const hasRequiredIdMap = mapping.includes('activityCode');
  const importableCount = (plan?.counts.new ?? 0) + (plan?.counts.update ?? 0);

  const handleCommit = async () => {
    if (!plan || importableCount === 0) return;
    setCommitting(true);
    try {
      await commitSpreadsheetImport(plan);
      showToast(
        isAr
          ? `تم استيراد ${plan.counts.new} نشاط جديد وتحديث ${plan.counts.update} (${plan.counts.newLinks} علاقة جديدة)`
          : `Imported ${plan.counts.new} new & updated ${plan.counts.update} activities (${plan.counts.newLinks} new links)`,
        'success',
      );
      resetAll();
      closeModal();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setCommitting(false);
    }
  };

  const filteredPreviewRows = (plan?.rows ?? []).filter((r) =>
    previewFilter === 'all' ? true : r.status === previewFilter,
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={closeModal}
      data-testid="spreadsheet-import-modal"
    >
      <div
        className="w-full max-w-5xl h-[min(88vh,740px)] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header + Step Tabs */}
        <div className="shrink-0 border-b border-app-border bg-app-surface-alt">
          <div className="px-5 pt-3.5 pb-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileSpreadsheet className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-text-primary truncate">
                  {isAr
                    ? 'استيراد / تحديث الأنشطة من Excel أو Google Sheets'
                    : 'Import / Upsert Activities from Excel or Google Sheets'}
                </h2>
                <p className="text-[11px] text-text-muted truncate">
                  {isAr
                    ? 'رفع ملف .xlsx/.csv أو لصق مباشر مع ربط الأعمدة والتحقق قبل الحفظ (خطوة Undo واحدة)'
                    : 'Upload .xlsx/.csv or copy-paste rows with column mapping & validation (single Undo snapshot)'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="import-download-template"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface hover:border-brand hover:text-brand text-xs font-medium cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{isAr ? 'تنزيل قالب .XLSX' : 'Template .XLSX'}</span>
              </button>
              <button
                type="button"
                onClick={closeModal}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="p-1.5 rounded-md hover:bg-app-border text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="px-5 pb-3 pt-1">
            <SegmentedTabs
              value={step}
              onChange={(next) => {
                if (next !== 'source' && !parsed) return;
                setStep(next);
              }}
              ariaLabel={isAr ? 'خطوات استيراد الجدول' : 'Spreadsheet import steps'}
              className="bg-app-surface/80"
              items={[
                {
                  id: 'source',
                  label: isAr ? '1. المصدر (ملف أو لصق)' : '1. Source (Upload / Paste)',
                  icon: <ClipboardPaste className="h-3.5 w-3.5" />,
                  testId: 'import-step-source',
                },
                {
                  id: 'map',
                  label: isAr ? '2. ربط الأعمدة' : '2. Map Columns',
                  icon: <Columns3 className="h-3.5 w-3.5" />,
                  badge: parsed ? parsed.headers.length : undefined,
                  badgeTone: 'brand',
                  testId: 'import-step-map',
                },
                {
                  id: 'preview',
                  label: isAr ? '3. المعاينة والاستيراد' : '3. Preview & Import',
                  icon: <Eye className="h-3.5 w-3.5" />,
                  badge: plan ? importableCount : undefined,
                  badgeTone: (plan?.counts.invalid ?? 0) > 0 ? 'amber' : 'positive',
                  testId: 'import-step-preview',
                },
              ]}
            />
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          {step === 'source' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 h-full">
              {/* File Upload Card */}
              <div className="rounded-xl border border-dashed border-app-border-strong bg-app-surface-alt/50 p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                    <Upload className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-bold text-text-primary">
                    {isAr ? 'رفع ملف Excel أو CSV' : 'Upload Excel or CSV File'}
                  </h3>
                  <p className="text-xs text-text-muted leading-relaxed">
                    {isAr
                      ? 'يدعم صيغ .xlsx و.xls و.csv. سيتم قراءة صف العناوين تلقائياً والتعرف على الأسماء العربية والإنجليزية.'
                      : 'Supports .xlsx, .xls, and .csv. Header rows are auto-detected using EN & AR column synonyms.'}
                  </p>
                </div>

                <label className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer transition-colors">
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>{isAr ? 'اختيار ملف (.xlsx / .csv)' : 'Choose File (.xlsx / .csv)'}</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={(e) => void handleFileUpload(e)}
                    className="hidden"
                  />
                </label>

                {fileName && (
                  <div className="text-xs font-mono text-text-secondary bg-app-surface rounded-md px-3 py-2 border border-app-border">
                    {fileName}
                  </div>
                )}
              </div>

              {/* Direct Copy-Paste Card */}
              <div className="rounded-xl border border-app-border bg-app-surface-alt/40 p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ClipboardPaste className="h-4 w-4 text-brand" />
                    <h3 className="text-sm font-bold text-text-primary">
                      {isAr ? 'لصق مباشر من Excel / Google Sheets' : 'Paste from Excel / Google Sheets'}
                    </h3>
                  </div>
                  <button
                    type="button"
                    data-testid="import-load-sample-paste"
                    onClick={() =>
                      setPasteText(
                        [
                          'Activity ID\tActivity Name\tWBS\tOD\tPredecessors\tStatus',
                          'IMP-2010\tFacade Curtain Wall\tWBS-IMP\t12\t\tNot Started',
                          'IMP-2020\tExternal Landscaping\tWBS-IMP\t8\tIMP-2010:FS+2\tNot Started',
                        ].join('\n'),
                      )
                    }
                    className="text-[11px] font-medium text-brand hover:underline cursor-pointer"
                  >
                    {isAr ? 'مثال جاهز' : 'Insert sample'}
                  </button>
                </div>

                <textarea
                  data-testid="import-paste-textarea"
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  dir="ltr"
                  placeholder={
                    'Activity ID\tActivity Name\tWBS\tOD\tPredecessors\nA5010\tRoof Waterproofing\tWBS-RF\t6\tA4020:FS+1'
                  }
                  className="flex-1 min-h-[210px] w-full rounded-lg border border-app-border-strong bg-app-surface p-3 font-mono text-[11px] text-text-primary focus:outline-none focus:border-brand resize-none"
                />

                <button
                  type="button"
                  data-testid="import-parse-paste-btn"
                  disabled={!pasteText.trim()}
                  onClick={handleParsePaste}
                  className="h-9 px-4 rounded-lg bg-brand hover:bg-brand-hover disabled:opacity-40 text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  {isAr ? 'تحليل الصفوف ومتابعة ربط الأعمدة' : 'Parse Rows & Map Columns'}
                </button>
              </div>
            </div>
          )}

          {step === 'map' && parsed && (
            <div className="space-y-4">
              {/* Settings Strip */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3.5 rounded-xl border border-app-border bg-app-surface-alt/60 text-xs">
                <div className="space-y-1.5">
                  <div className="font-semibold text-text-secondary">
                    {isAr ? 'وضع الاستيراد (Upsert)' : 'Import Mode (Upsert)'}
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      data-testid="import-mode-add-only"
                      onClick={() => setMode('add_only')}
                      className={`flex-1 h-8 px-2 rounded-md border font-semibold cursor-pointer ${
                        mode === 'add_only'
                          ? 'border-brand bg-brand-soft text-brand'
                          : 'border-app-border bg-app-surface text-text-muted'
                      }`}
                    >
                      {isAr ? 'إضافة جديد فقط' : 'Add New Only'}
                    </button>
                    <button
                      type="button"
                      data-testid="import-mode-upsert"
                      onClick={() => setMode('upsert')}
                      className={`flex-1 h-8 px-2 rounded-md border font-semibold cursor-pointer ${
                        mode === 'upsert'
                          ? 'border-brand bg-brand-soft text-brand'
                          : 'border-app-border bg-app-surface text-text-muted'
                      }`}
                    >
                      {isAr ? 'إضافة + تحديث' : 'Add & Update'}
                    </button>
                  </div>
                </div>

                <label className="space-y-1.5">
                  <span className="font-semibold text-text-secondary">
                    {isAr ? 'WBS الأب الافتراضي (للمفقود أو الجديد)' : 'Default Parent WBS'}
                  </span>
                  <select
                    value={effectiveParentWbsId ?? ''}
                    onChange={(e) => setDefaultParentWbsId(e.target.value)}
                    className="w-full h-8 px-2 rounded-md border border-app-border-strong bg-app-surface text-text-primary"
                  >
                    {wbsNodes.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {isAr ? w.nameAr : w.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex flex-col justify-between gap-2">
                  {parsed.sheetNames.length > 1 && (
                    <label className="flex items-center gap-2">
                      <span className="font-semibold text-text-secondary shrink-0">
                        {isAr ? 'الورقة:' : 'Sheet:'}
                      </span>
                      <select
                        value={parsed.activeSheet}
                        onChange={(e) => handleSheetChange(e.target.value)}
                        className="flex-1 h-7 px-2 rounded border border-app-border-strong bg-app-surface"
                      >
                        {parsed.sheetNames.map((sn) => (
                          <option key={sn} value={sn}>{sn}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="flex items-center gap-2 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={autoCreateWbs}
                      onChange={(e) => setAutoCreateWbs(e.target.checked)}
                      className="rounded border-app-border-strong text-brand"
                    />
                    <span className="font-medium text-text-primary">
                      {isAr ? 'إنشاء مراحل WBS المفقودة تلقائياً' : 'Auto-create missing WBS nodes'}
                    </span>
                  </label>
                </div>
              </div>

              {!hasRequiredIdMap && (
                <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    {isAr
                      ? 'يرجى ربط أحد الأعمدة بحقل "رمز النشاط (ID)" للمتابعة.'
                      : 'Please map one column to "Activity ID *" to continue.'}
                  </span>
                </div>
              )}

              {/* Column Mapping Table */}
              <div className="rounded-xl border border-app-border overflow-hidden">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
                    <tr>
                      <th className="py-2 px-3 text-start">{isAr ? 'عمود المصدر' : 'Source Header'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'نموذج بيانات' : 'Sample Values'}</th>
                      <th className="py-2 px-3 text-start w-64">{isAr ? 'الحقل في StartPlan' : 'Map to StartPlan Field'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border">
                    {parsed.headers.map((h, idx) => {
                      const samples = parsed.rows
                        .slice(0, 3)
                        .map((r) => r[idx])
                        .filter(Boolean)
                        .join(' · ');
                      const selectedField = mapping[idx] ?? 'ignore';
                      return (
                        <tr key={`${h}-${idx}`} className="hover:bg-app-surface-alt/50">
                          <td className="py-2 px-3 font-mono font-semibold text-text-primary">
                            {h || `(Col ${idx + 1})`}
                          </td>
                          <td className="py-2 px-3 text-text-muted truncate max-w-[300px]" title={samples}>
                            {samples || '—'}
                          </td>
                          <td className="py-1.5 px-3">
                            <select
                              value={selectedField}
                              data-testid={`map-col-${idx}`}
                              onChange={(e) => {
                                const val = e.target.value as ImportFieldKey;
                                setMapping((prev) => {
                                  const next = [...prev];
                                  // Ensure non-ignore field is mapped only once
                                  if (val !== 'ignore') {
                                    for (let i = 0; i < next.length; i++) {
                                      if (next[i] === val) next[i] = 'ignore';
                                    }
                                  }
                                  next[idx] = val;
                                  return next;
                                });
                              }}
                              className={`w-full h-8 px-2 rounded-md border text-xs ${
                                selectedField === 'ignore'
                                  ? 'border-app-border bg-app-surface-alt text-text-muted'
                                  : 'border-brand/50 bg-brand-soft/40 text-text-primary font-semibold'
                              }`}
                            >
                              {importFields.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {isAr ? f.labelAr : f.labelEn}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {step === 'preview' && plan && (
            <div className="space-y-4">
              {/* Summary KPI Pills */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 text-xs">
                <StatBadge
                  label={isAr ? 'جديد' : 'New'}
                  value={plan.counts.new}
                  tone="positive"
                  active={previewFilter === 'new'}
                  onClick={() => setPreviewFilter((f) => (f === 'new' ? 'all' : 'new'))}
                  testId="import-count-new"
                />
                <StatBadge
                  label={isAr ? 'تحديث' : 'Updated'}
                  value={plan.counts.update}
                  tone="brand"
                  active={previewFilter === 'update'}
                  onClick={() => setPreviewFilter((f) => (f === 'update' ? 'all' : 'update'))}
                  testId="import-count-update"
                />
                <StatBadge
                  label={isAr ? 'متخطّى' : 'Skipped'}
                  value={plan.counts.skipped}
                  tone="neutral"
                  active={previewFilter === 'skipped'}
                  onClick={() => setPreviewFilter((f) => (f === 'skipped' ? 'all' : 'skipped'))}
                />
                <StatBadge
                  label={isAr ? 'غير صالح' : 'Invalid'}
                  value={plan.counts.invalid}
                  tone="critical"
                  active={previewFilter === 'invalid'}
                  onClick={() => setPreviewFilter((f) => (f === 'invalid' ? 'all' : 'invalid'))}
                  testId="import-count-invalid"
                />
                <StatBadge
                  label={isAr ? 'WBS جديد' : 'New WBS'}
                  value={plan.counts.newWbs}
                  tone="brand"
                  active={false}
                  onClick={() => setPreviewFilter('all')}
                />
                <StatBadge
                  label={isAr ? 'علاقات جديدة' : 'New Links'}
                  value={plan.counts.newLinks}
                  tone="positive"
                  active={false}
                  onClick={() => setPreviewFilter('all')}
                />
              </div>

              {/* Validation & Preview Table */}
              <div className="rounded-xl border border-app-border overflow-x-auto max-h-[380px]">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted font-semibold">
                    <tr>
                      <th className="py-2 px-2 text-center w-10">#</th>
                      <th className="py-2 px-2.5 text-center">{isAr ? 'الإجراء' : 'Action'}</th>
                      <th className="py-2 px-2.5 text-start">{isAr ? 'الرمز' : 'ID'}</th>
                      <th className="py-2 px-2.5 text-start">{isAr ? 'الاسم' : 'Name'}</th>
                      <th className="py-2 px-2 text-start">WBS</th>
                      <th className="py-2 px-2 text-center">{isAr ? 'المدة' : 'OD'}</th>
                      <th className="py-2 px-2 text-start">{isAr ? 'السابق' : 'Predecessors'}</th>
                      <th className="py-2 px-2.5 text-start">{isAr ? 'التشخيص' : 'Diagnostics'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border">
                    {filteredPreviewRows.map((row) => (
                      <tr
                        key={row.rowIndex}
                        className={
                          row.status === 'invalid'
                            ? 'bg-critical-soft/40'
                            : row.status === 'new'
                              ? 'hover:bg-emerald-500/5'
                              : 'hover:bg-app-surface-alt/50'
                        }
                      >
                        <td className="py-1.5 px-2 text-center font-mono text-text-muted">
                          {row.rowIndex}
                        </td>
                        <td className="py-1.5 px-2.5 text-center whitespace-nowrap">
                          <StatusPill status={row.status} isAr={isAr} />
                        </td>
                        <td dir="ltr" className="py-1.5 px-2.5 font-mono font-bold text-text-primary whitespace-nowrap">
                          {row.activityCode || '—'}
                        </td>
                        <td className="py-1.5 px-2.5 max-w-[200px] truncate">
                          {isAr ? row.nameAr : row.name}
                        </td>
                        <td className="py-1.5 px-2 font-mono text-[11px] text-text-secondary whitespace-nowrap">
                          {row.wbsRaw || '—'}
                        </td>
                        <td className="py-1.5 px-2 text-center font-mono tabular-nums">
                          {row.durationDays ?? '—'}
                        </td>
                        <td dir="ltr" className="py-1.5 px-2 font-mono text-[11px] text-text-secondary max-w-[140px] truncate">
                          {row.predecessorsRaw || '—'}
                        </td>
                        <td className="py-1.5 px-2.5 text-[11px]">
                          {row.errors.length > 0 ? (
                            <span className="text-critical font-medium">{row.errors.join(' · ')}</span>
                          ) : row.warnings.length > 0 ? (
                            <span className="text-amber-600 dark:text-amber-400">
                              {row.warnings.join(' · ')}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3 w-3" /> OK
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Pinned Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-app-border bg-app-surface-alt flex items-center justify-between gap-2 text-xs">
          <div>
            {step !== 'source' && (
              <button
                type="button"
                onClick={() => setStep(step === 'preview' ? 'map' : 'source')}
                className="h-8 px-3 rounded-md border border-app-border-strong bg-app-surface hover:bg-app-border/40 font-medium cursor-pointer"
              >
                {isAr ? 'السابق' : 'Back'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={closeModal}
              className="h-8 px-3 rounded-md border border-app-border bg-app-surface text-text-secondary hover:bg-app-border/40 font-medium cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            {step === 'map' && (
              <button
                type="button"
                data-testid="import-to-preview-btn"
                disabled={!hasRequiredIdMap}
                onClick={() => setStep('preview')}
                className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-40 text-white font-semibold cursor-pointer"
              >
                {isAr ? 'معاينة التحقق' : 'Next: Preview'}
              </button>
            )}
            {step === 'preview' && (
              <button
                type="button"
                data-testid="import-commit-btn"
                disabled={committing || importableCount === 0}
                onClick={() => void handleCommit()}
                className="h-8 px-4 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-semibold cursor-pointer"
              >
                {committing
                  ? '...'
                  : isAr
                    ? `استيراد وتطبيق (${importableCount})`
                    : `Import ${importableCount} Activities`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function StatBadge({
  label,
  value,
  tone,
  active,
  onClick,
  testId,
}: {
  label: string;
  value: number;
  tone: 'positive' | 'brand' | 'critical' | 'neutral';
  active: boolean;
  onClick: () => void;
  testId?: string;
}) {
  const colors = {
    positive: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    brand: 'border-brand/30 bg-brand-soft/60 text-brand',
    critical: 'border-critical/30 bg-critical-soft text-critical',
    neutral: 'border-app-border bg-app-surface-alt text-text-secondary',
  }[tone];

  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className={`rounded-lg border px-2.5 py-2 text-start cursor-pointer transition-all ${colors} ${
        active ? 'ring-2 ring-brand/60' : 'hover:opacity-90'
      }`}
    >
      <div className="text-[10px] font-semibold opacity-85">{label}</div>
      <div className="text-base font-bold font-mono tabular-nums">{value}</div>
    </button>
  );
}

function StatusPill({
  status,
  isAr,
}: {
  status: 'new' | 'update' | 'skipped' | 'invalid';
  isAr: boolean;
}) {
  const cfg = {
    new: {
      cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      text: isAr ? 'جديد' : 'New',
    },
    update: {
      cls: 'bg-brand-soft text-brand',
      text: isAr ? 'تحديث' : 'Update',
    },
    skipped: {
      cls: 'bg-app-border/70 text-text-muted',
      text: isAr ? 'تخطّي' : 'Skipped',
    },
    invalid: {
      cls: 'bg-critical/15 text-critical',
      text: isAr ? 'خطأ' : 'Invalid',
    },
  }[status];
  return (
    <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${cfg.cls}`}>
      {cfg.text}
    </span>
  );
}
