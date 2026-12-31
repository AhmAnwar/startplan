import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Upload,
} from 'lucide-react';
import { DEFAULT_GENERAL_EPS_ID } from '@/engine/eps';
import { computeEvm } from '@/engine/evm';
import { exportExcelUint8Array } from '@/engine/exporters/excelExporter';
import { parseAndValidateJsonBackup } from '@/engine/exporters/jsonBackup';
import { generateExecutivePdf } from '@/engine/exporters/pdfExporter';
import { exportMspXml, parseMspXml } from '@/engine/mspXmlParser';
import { exportXer, parseXer, validateXerForP6Import } from '@/engine/xerParser';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { ImportDiagnostic } from '@/types/io';
import { downloadBinaryFile, downloadTextFile } from '@/utils/download';

export function ImportExportView() {
  const { locale, tcpiBasis, showToast, setActiveView, setSpreadsheetImportOpen, setResourceImportModalOpen } = useUIStore();
  const {
    project,
    schedule,
    calendars,
    activities,
    baselineActivities,
    epsNodes,
    activeEpsId,
    getProjectBundle,
    importBundleAsProject,
    exportBackupJson,
    restoreBackupProjects,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [diagnostics, setDiagnostics] = useState<ImportDiagnostic[]>([]);
  const [importing, setImporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [targetEpsId, setTargetEpsId] = useState<string>(activeEpsId || DEFAULT_GENERAL_EPS_ID);
  const [replaceActive, setReplaceActive] = useState(false);
  const [exportXerCode, setExportXerCode] = useState<string>(project?.code ?? '');

  useEffect(() => {
    setExportXerCode(project?.code ?? '');
  }, [project?.id, project?.code]);

  if (!project || !schedule?.ok) return null;

  const handleExportXer = () => {
    const bundle = getProjectBundle();
    if (!bundle) return;
    const overrideCode = exportXerCode.trim().slice(0, 40) || project.code;
    const text = exportXer(bundle, schedule, { projShortName: overrideCode });
    const validation = validateXerForP6Import(text);
    const safeFileName = overrideCode.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'export';
    downloadTextFile(`${safeFileName}.xer`, text, 'text/plain;charset=utf-8');
    if (!validation.ok) {
      showToast(
        isAr
          ? `تم التصدير مع تنبيه: ${validation.errors[0]}`
          : `Exported with warning: ${validation.errors[0]}`,
        'info',
      );
      return;
    }
    showToast(
      isAr
        ? `تم تصدير ملف Primavera P6 (.xer) بالرمز ${overrideCode}`
        : `Exported Primavera P6 (.xer) as ${overrideCode}`,
      'success',
    );
  };

  const handleExportXml = () => {
    const bundle = getProjectBundle();
    if (!bundle) return;
    const xml = exportMspXml(bundle, schedule);
    downloadTextFile(`${project.code}.xml`, xml, 'application/xml;charset=utf-8');
    showToast(isAr ? 'تم تصدير ملف MS Project (.xml)' : 'Exported MS Project (.xml)', 'success');
  };

  const handleExportExcel = () => {
    const bundle = getProjectBundle();
    if (!bundle) return;
    const evm = computeEvm({ project, calendars, activities, schedule, baselineActivities, tcpiBasis });
    const bytes = exportExcelUint8Array(bundle, schedule, evm, locale);
    downloadBinaryFile(
      `${project.code}.xlsx`,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(isAr ? 'تم تصدير مصنف Excel (.xlsx)' : 'Exported Excel workbook (.xlsx)', 'success');
  };

  const handleExportPdf = async () => {
    const bundle = getProjectBundle();
    if (!bundle) return;
    setExportingPdf(true);
    try {
      const evm = computeEvm({ project, calendars, activities, schedule, baselineActivities, tcpiBasis });
      const bytes = await generateExecutivePdf(bundle, schedule, evm, locale);
      downloadBinaryFile(`${project.code}-Report.pdf`, bytes, 'application/pdf');
      showToast(isAr ? 'تم تصدير تقرير PDF التنفيذي' : 'Exported Executive PDF report', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF export failed', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportBackupJson = async () => {
    const json = await exportBackupJson();
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`StartPlan-Backup-${stamp}.json`, json, 'application/json;charset=utf-8');
    showToast(isAr ? 'تم تنزيل النسخة الاحتياطية الكاملة (JSON)' : 'Full JSON backup downloaded', 'success');
  };

  const handleRestoreBackupJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setImporting(true);
    setDiagnostics([]);

    try {
      const text = await file.text();
      const validated = parseAndValidateJsonBackup(text);
      if (!validated.ok) {
        setDiagnostics([{ level: 'error', code: 'BACKUP_INVALID', message: validated.error }]);
        showToast(validated.error, 'error');
        return;
      }
      await restoreBackupProjects(
        validated.envelope.projects,
        validated.envelope.printPresets,
        validated.envelope.scheduleLayouts,
        validated.envelope.unitsOfMeasure,
      );
      const count = validated.envelope.projects[0]?.activities.length ?? 0;
      setDiagnostics([
        {
          level: 'info',
          code: 'BACKUP_RESTORED',
          message: `Restored ${validated.envelope.projects.length} project(s) (${count} activities in active project) from schema v${validated.envelope.schemaVersion}.`,
        },
      ]);
      showToast(
        isAr ? 'تمت استعادة النسخة الاحتياطية بنجاح' : 'JSON backup restored successfully',
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Restore failed';
      setDiagnostics([{ level: 'error', code: 'BACKUP_ERR', message: msg }]);
      showToast(msg, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>, format: 'xer' | 'xml') => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setImporting(true);
    setDiagnostics([]);

    try {
      const text = await file.text();
      const result = format === 'xer' ? parseXer(text) : parseMspXml(text);
      const resolvedEps = epsNodes.some((n) => n.id === targetEpsId)
        ? targetEpsId
        : (epsNodes[0]?.id ?? DEFAULT_GENERAL_EPS_ID);
      await importBundleAsProject(result.bundle, resolvedEps, replaceActive);
      setDiagnostics(result.diagnostics);
      showToast(
        isAr
          ? `تم استيراد ${result.bundle.activities.length} نشاطًا (${replaceActive ? 'تحديث المشروع المفتوح' : 'مشروع جديد في EPS'})`
          : `Imported ${result.bundle.activities.length} activities (${replaceActive ? 'replaced active project' : 'new project in EPS'})`,
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Import failed';
      setDiagnostics([{ level: 'error', code: 'IMPORT_ERR', message: msg }]);
      showToast(msg, 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5" data-testid="io-view">
      <div>
        <h1 className="text-xl font-bold text-text-primary">
          {isAr ? 'الاستيراد والتصدير والتقارير' : 'Import, Export & Executive Reports'}
        </h1>
        <p className="text-xs text-text-muted mt-0.5">
          {isAr
            ? 'تبادل كامل مع Primavera P6 (.xer) وMicrosoft Project (.xml MSPDI) وتصدير مصنفات Excel وتقارير PDF.'
            : 'Interoperate with Primavera P6 (.xer), Microsoft Project (.xml MSPDI), Excel (.xlsx), and PDF reports.'}
        </p>
      </div>

      {/* Export Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-app-border bg-app-surface p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center gap-2 font-bold text-sm text-text-primary">
              <FileCode2 className="h-4.5 w-4.5 text-brand" />
              <span>Primavera P6 (.xer)</span>
            </div>
            <p className="text-xs text-text-muted">
              {isAr
                ? 'صيغة P6 Professional 23 الكاملة (CURRTYPE, CALENDAR, PROJECT, PROJWBS, TASK, TASKPRED, RSRC, TASKRSRC)'
                : 'P6 Professional 23 compatible %T/%F/%R/%E with project_flag=Y & full tables'}
            </p>
            <label className="block space-y-1 pt-1">
              <span className="text-[11px] font-semibold text-text-secondary">
                {isAr ? 'رمز المشروع عند التصدير (Project ID)' : 'Export Project ID'}
              </span>
              <input
                type="text"
                dir="ltr"
                maxLength={40}
                data-testid="export-xer-proj-id"
                value={exportXerCode}
                onChange={(e) => setExportXerCode(e.target.value)}
                placeholder={project.code}
                className="w-full h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt font-mono text-xs focus:outline-none focus:border-brand"
              />
              <span className="block text-[10px] text-text-muted leading-snug">
                {isAr
                  ? 'غيّره قبل التصدير للاستيراد كنسخة جديدة في P6 دون الكتابة فوق المشروع الحالي.'
                  : 'Change before export to import into P6 as a new copy without overwriting.'}
              </span>
            </label>
          </div>
          <button
            type="button"
            data-testid="export-xer-btn"
            onClick={handleExportXer}
            className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{isAr ? 'تصدير .XER' : 'Export .XER'}</span>
          </button>
        </div>
        <ExportCard
          title="MS Project (.xml)"
          desc={isAr ? 'مخطط MSPDI القياسي مع WBS والعلاقات والموارد' : 'Standard MSPDI schema with OutlineLevel WBS & PredecessorLinks'}
          icon={FileCode2}
          color="text-positive"
          btnLabel={isAr ? 'تصدير .XML' : 'Export .XML'}
          testId="export-xml-btn"
          onClick={handleExportXml}
        />
        <ExportCard
          title="Excel Workbook (.xlsx)"
          desc={isAr ? '4 أوراق: الجدول الزمني، الموارد، ملخص EVM، التدفق النقدي' : '4 sheets: WBS Schedule, Resources, EVM Summary, Cash Flow'}
          icon={FileSpreadsheet}
          color="text-emerald-600"
          btnLabel={isAr ? 'تصدير .XLSX' : 'Export .XLSX'}
          testId="export-xlsx-btn"
          onClick={handleExportExcel}
        />
        <ExportCard
          title="Executive PDF Report"
          desc={isAr ? 'تقرير تنفيذي مع مؤشرات EVM ومنحنى S وجدول WBS' : 'Executive summary with EVM KPIs, S-Curve chart & WBS table'}
          icon={FileText}
          color="text-critical"
          btnLabel={exportingPdf ? (isAr ? 'جاري التصدير...' : 'Generating...') : (isAr ? 'تصدير PDF' : 'Export PDF')}
          testId="export-pdf-btn"
          disabled={exportingPdf}
          onClick={() => void handleExportPdf()}
        />
      </div>

      {/* EPS Import Target Bar */}
      <div className="rounded-xl border border-brand/25 bg-brand-soft/40 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-bold text-text-primary">
            <FolderTree className="h-4 w-4 text-brand" />
            <span>{isAr ? 'وجهة استيراد .XER / .XML:' : '.XER / .XML Import Target:'}</span>
          </span>
          <select
            value={targetEpsId}
            data-testid="io-target-eps-select"
            onChange={(e) => setTargetEpsId(e.target.value)}
            disabled={replaceActive}
            className="h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface text-xs disabled:opacity-50"
          >
            {epsNodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.code} — {isAr ? (n.nameAr || n.name) : n.name}
              </option>
            ))}
          </select>
        </div>
        <label className="inline-flex items-center gap-2 cursor-pointer text-text-secondary font-medium">
          <input
            type="checkbox"
            checked={replaceActive}
            data-testid="io-replace-active-checkbox"
            onChange={(e) => setReplaceActive(e.target.checked)}
            className="accent-brand"
          />
          <span>
            {isAr
              ? 'استبدال المشروع المفتوح حالياً (بدلاً من إنشاء مشروع جديد)'
              : 'Replace currently open project (instead of creating new)'}
          </span>
        </label>
      </div>

      {/* Import Section */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-dashed border-emerald-500/50 bg-app-surface p-5 space-y-3">
          <div className="flex items-center gap-2 font-bold text-sm text-text-primary">
            <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span>{isAr ? 'استيراد الأنشطة (Excel / Sheets)' : 'Import Activities (Excel / Sheets)'}</span>
          </div>
          <p className="text-xs text-text-muted">
            {isAr
              ? 'رفع ملف .xlsx/.csv أو لصق مباشر مع ربط الأعمدة والتحديث (Upsert) وإنشاء WBS تلقائياً.'
              : 'Upload .xlsx/.csv or copy-paste rows with smart column mapping, upsert & auto-WBS.'}
          </p>
          <button
            type="button"
            data-testid="io-open-spreadsheet-import"
            onClick={() => setSpreadsheetImportOpen(true)}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>{isAr ? 'فتح مستورد الأنشطة' : 'Open Importer'}</span>
          </button>
        </div>
        <div className="rounded-xl border border-dashed border-brand/50 bg-app-surface p-5 space-y-3">
          <div className="flex items-center gap-2 font-bold text-sm text-text-primary">
            <FileSpreadsheet className="h-4 w-4 text-brand" />
            <span>{isAr ? 'استيراد الموارد والتعيينات (Excel)' : 'Import Resources & Assignments'}</span>
          </div>
          <p className="text-xs text-text-muted">
            {isAr
              ? 'استيراد RSRC وTASKRSRC من ملف .xlsx متعدد الأوراق أو اللصق المباشر مع منحنيات P6.'
              : 'Import RSRC & TASKRSRC multi-sheet .xlsx, .csv, or TSV paste with P6 resource curves.'}
          </p>
          <button
            type="button"
            data-testid="io-open-resource-import"
            onClick={() => setResourceImportModalOpen(true)}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{isAr ? 'فتح مستورد الموارد' : 'Open Resource Importer'}</span>
          </button>
        </div>
        <div className="rounded-xl border border-dashed border-app-border-strong bg-app-surface p-5 space-y-3">
          <div className="flex items-center gap-2 font-bold text-sm text-text-primary">
            <Upload className="h-4 w-4 text-brand" />
            <span>{isAr ? 'استيراد Primavera P6 (.xer)' : 'Import Primavera P6 (.xer)'}</span>
          </div>
          <p className="text-xs text-text-muted">
            {isAr
              ? 'يدعم ملفات P6 الحقيقية (v18–v23+) بما فيها clndr_data وتكاليف الموارد والعملات المتعددة.'
              : 'Supports real P6 exports (v18–v23+) including clndr_data, resource costs & CURRTYPE.'}
          </p>
          <label className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            <span>{importing ? (isAr ? 'جاري الاستيراد...' : 'Importing...') : (isAr ? 'اختر ملف .xer' : 'Choose .xer file')}</span>
            <input
              type="file"
              accept=".xer"
              disabled={importing}
              onChange={(e) => void handleImportFile(e, 'xer')}
              className="hidden"
            />
          </label>
        </div>

        <div className="rounded-xl border border-dashed border-app-border-strong bg-app-surface p-5 space-y-3">
          <div className="flex items-center gap-2 font-bold text-sm text-text-primary">
            <Upload className="h-4 w-4 text-positive" />
            <span>{isAr ? 'استيراد MS Project (.xml)' : 'Import MS Project (.xml)'}</span>
          </div>
          <p className="text-xs text-text-muted">
            {isAr
              ? 'يعيد بناء شجرة WBS من OutlineLevel والعلاقات الزمنية والموارد والتعيينات تلقائيًا.'
              : 'Reconstructs WBS tree from OutlineLevel, PredecessorLinks, resources & assignments.'}
          </p>
          <label className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-positive hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            <span>{importing ? (isAr ? 'جاري الاستيراد...' : 'Importing...') : (isAr ? 'اختر ملف .xml' : 'Choose .xml file')}</span>
            <input
              type="file"
              accept=".xml"
              disabled={importing}
              onChange={(e) => void handleImportFile(e, 'xml')}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Full IndexedDB JSON Backup / Restore & Reset */}
      <div className="rounded-xl border border-app-border bg-app-surface p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-text-primary flex items-center gap-2">
              <DatabaseBackup className="h-4 w-4 text-brand" />
              <span>{isAr ? 'النسخ الاحتياطي الكامل والاستعادة (IndexedDB JSON)' : 'Full JSON Backup, Restore & Reset'}</span>
            </h2>
            <p className="text-xs text-text-muted mt-0.5">
              {isAr
                ? 'احتفظ بنسخة كاملة من قاعدة البيانات المحلية (بما فيها خطوط الأساس والموارد والتقاويم) واستعدها في أي وقت.'
                : 'Export the entire IndexedDB workspace with schema versioning and validate strictly before restoring.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="export-json-btn"
              onClick={() => void handleExportBackupJson()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-brand hover:bg-brand-hover text-white text-xs font-semibold cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{isAr ? 'تنزيل نسخة احتياطية .JSON' : 'Download .JSON Backup'}</span>
            </button>
            <label className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md border border-app-border-strong bg-app-surface-alt hover:bg-app-border/50 text-xs font-semibold text-text-primary cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
              <span>{isAr ? 'استعادة .JSON' : 'Restore .JSON'}</span>
              <input
                type="file"
                accept=".json"
                data-testid="restore-json-input"
                disabled={importing}
                onChange={(e) => void handleRestoreBackupJson(e)}
                className="hidden"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Diagnostics Log */}
      {diagnostics.length > 0 && (
        <div className="rounded-xl border border-app-border bg-app-surface p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {isAr ? 'سجل الاستيراد والتحقق' : 'Import Diagnostics'}
            </h3>
            <button
              type="button"
              onClick={() => setActiveView('schedule')}
              className="text-xs font-semibold text-brand hover:underline cursor-pointer"
            >
              {isAr ? 'فتح الجدول الزمني ←' : 'Open Schedule →'}
            </button>
          </div>
          {diagnostics.map((d, i) => (
            <div
              key={i}
              className={`flex items-start gap-2 text-xs p-2.5 rounded-md ${
                d.level === 'error'
                  ? 'bg-critical-soft text-critical'
                  : 'bg-brand-soft/60 text-text-primary'
              }`}
            >
              {d.level === 'error' ? (
                <AlertCircle className="h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-positive" />
              )}
              <span>{d.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ExportCard({
  title,
  desc,
  icon: Icon,
  color,
  btnLabel,
  testId,
  disabled,
  onClick,
}: {
  title: string;
  desc: string;
  icon: typeof FileCode2;
  color: string;
  btnLabel: string;
  testId: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <div className="rounded-xl border border-app-border bg-app-surface p-4 flex flex-col justify-between gap-4">
      <div className="space-y-1.5">
        <div className={`inline-flex h-9 w-9 items-center justify-center rounded-lg bg-app-surface-alt border border-app-border ${color}`}>
          <Icon className="h-5 w-5" />
        </div>
        <h3 className="text-sm font-bold text-text-primary">{title}</h3>
        <p className="text-xs text-text-muted leading-relaxed">{desc}</p>
      </div>
      <button
        type="button"
        disabled={disabled}
        data-testid={testId}
        onClick={onClick}
        className="w-full inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md bg-app-surface-alt hover:bg-brand hover:text-white border border-app-border-strong text-xs font-semibold text-text-primary transition-colors cursor-pointer disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" />
        <span>{btnLabel}</span>
      </button>
    </div>
  );
}
