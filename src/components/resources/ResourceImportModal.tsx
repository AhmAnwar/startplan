import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Link2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { SegmentedTabs } from '@/components/common/SegmentedTabs';
import {
  ASSIGNMENT_IMPORT_FIELDS,
  RESOURCE_IMPORT_FIELDS,
  autoMapAssignmentHeaders,
  autoMapResourceHeaders,
  buildResourceImportPlan,
  generateResourceTemplateWorkbook,
  parseResourceTsv,
  parseResourceWorkbook,
  type AssignmentFieldKey,
  type ParsedTableSheet,
  type ResourceConflictMode,
  type ResourceFieldKey,
} from '@/engine/resourceSpreadsheetImport';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { downloadBinaryFile } from '@/utils/download';

type SourceTab = 'upload' | 'paste';
type EntityTab = 'resources' | 'assignments';

export function ResourceImportModal() {
  const {
    locale,
    resourceImportModalOpen,
    setResourceImportModalOpen,
    unitsOfMeasure,
    ensureUnitsExist,
    showToast,
  } = useUIStore();
  const {
    project,
    calendars,
    activities,
    resources,
    assignments,
    applyResourceSpreadsheetImport,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [sourceTab, setSourceTab] = useState<SourceTab>('upload');
  const [entityTab, setEntityTab] = useState<EntityTab>('resources');
  const [conflictMode, setConflictMode] = useState<ResourceConflictMode>('upsert');
  const [fileName, setFileName] = useState('');

  const [resSheet, setResSheet] = useState<ParsedTableSheet | null>(null);
  const [asgSheet, setAsgSheet] = useState<ParsedTableSheet | null>(null);
  const [resMapping, setResMapping] = useState<ResourceFieldKey[]>([]);
  const [asgMapping, setAsgMapping] = useState<AssignmentFieldKey[]>([]);

  const [pasteTarget, setPasteTarget] = useState<EntityTab>('resources');
  const [resPasteText, setResPasteText] = useState('');
  const [asgPasteText, setAsgPasteText] = useState('');
  const [applying, setApplying] = useState(false);

  const plan = useMemo(() => {
    if (!project) return null;
    if (!resSheet && !asgSheet) return null;
    return buildResourceImportPlan({
      project,
      calendars,
      activities,
      existingResources: resources,
      existingAssignments: assignments,
      unitsOfMeasure,
      conflictMode,
      resourcesRows: resSheet?.rows ?? [],
      resourcesMapping: resMapping,
      assignmentsRows: asgSheet?.rows ?? [],
      assignmentsMapping: asgMapping,
    });
  }, [
    project,
    calendars,
    activities,
    resources,
    assignments,
    unitsOfMeasure,
    conflictMode,
    resSheet,
    asgSheet,
    resMapping,
    asgMapping,
  ]);

  if (!resourceImportModalOpen || !project) return null;

  const closeModal = () => setResourceImportModalOpen(false);

  const handleDownloadTemplate = () => {
    const sampleCodes = activities.slice(0, 3).map((a) => a.activityCode);
    const bytes = generateResourceTemplateWorkbook(sampleCodes, project.baseCurrency);
    downloadBinaryFile(
      'StartPlan_Resources_Template.xlsx',
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(
      isAr ? 'تم تنزيل قالب الموارد والتعيينات (.xlsx)' : 'Downloaded StartPlan_Resources_Template.xlsx',
      'success',
    );
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseResourceWorkbook(buf, file.name);
      setFileName(file.name);
      if (parsed.resourcesSheet) {
        setResSheet(parsed.resourcesSheet);
        setResMapping(autoMapResourceHeaders(parsed.resourcesSheet.headers));
      } else {
        setResSheet(null);
        setResMapping([]);
      }
      if (parsed.assignmentsSheet) {
        setAsgSheet(parsed.assignmentsSheet);
        setAsgMapping(autoMapAssignmentHeaders(parsed.assignmentsSheet.headers));
      } else {
        setAsgSheet(null);
        setAsgMapping([]);
      }
      if (parsed.resourcesSheet) setEntityTab('resources');
      else if (parsed.assignmentsSheet) setEntityTab('assignments');

      if (!parsed.resourcesSheet && !parsed.assignmentsSheet) {
        showToast(
          isAr ? 'لم يتم العثور على أوراق موارد أو تعيينات صالحة' : 'No valid Resources or Assignments sheets found',
          'error',
        );
      } else {
        showToast(
          isAr
            ? `تمت قراءة ${parsed.resourcesSheet?.rows.length ?? 0} مورد و${parsed.assignmentsSheet?.rows.length ?? 0} تعيين`
            : `Loaded ${parsed.resourcesSheet?.rows.length ?? 0} resource(s) & ${parsed.assignmentsSheet?.rows.length ?? 0} assignment(s)`,
          'info',
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to read file', 'error');
    }
  };

  const handleParsePaste = (kind: EntityTab) => {
    const raw = kind === 'resources' ? resPasteText : asgPasteText;
    const sheet = parseResourceTsv(raw, kind);
    if (sheet.headers.length === 0 || sheet.rows.length === 0) {
      showToast(
        isAr ? 'الصق صف العناوين يليه صف بيانات واحد على الأقل' : 'Paste a header row followed by at least one data row',
        'error',
      );
      return;
    }
    if (kind === 'resources') {
      setResSheet(sheet);
      setResMapping(autoMapResourceHeaders(sheet.headers));
      setEntityTab('resources');
    } else {
      setAsgSheet(sheet);
      setAsgMapping(autoMapAssignmentHeaders(sheet.headers));
      setEntityTab('assignments');
    }
    showToast(
      isAr
        ? `تم تحليل ${sheet.rows.length} صف (${kind === 'resources' ? 'الموارد' : 'التعيينات'})`
        : `Parsed ${sheet.rows.length} ${kind} row(s)`,
      'success',
    );
  };

  const totalValidActions =
    (plan?.counts.newResources ?? 0) +
    (plan?.counts.updatedResources ?? 0) +
    (plan?.counts.newAssignments ?? 0) +
    (plan?.counts.updatedAssignments ?? 0);

  const handleApply = async () => {
    if (!plan || totalValidActions === 0) return;
    setApplying(true);
    try {
      await applyResourceSpreadsheetImport(plan);
      const addedUnits =
        plan.missingUnits.length > 0 ? ensureUnitsExist(plan.missingUnits) : [];
      const unitSuffixEn =
        addedUnits.length > 0
          ? ` (+${addedUnits.length} unit${addedUnits.length > 1 ? 's' : ''}: ${addedUnits.map((u) => u.abbreviation).join(', ')})`
          : '';
      const unitSuffixAr =
        addedUnits.length > 0
          ? ` (+${addedUnits.length} وحدة: ${addedUnits.map((u) => u.abbreviation).join(', ')})`
          : '';
      showToast(
        isAr
          ? `تم استيراد ${plan.counts.newResources} مورد جديد (${plan.counts.updatedResources} محدّث) و${plan.counts.newAssignments} تعيين (${plan.counts.updatedAssignments} محدّث)${unitSuffixAr}`
          : `Imported ${plan.counts.newResources} new / ${plan.counts.updatedResources} updated resources & ${plan.counts.newAssignments} new / ${plan.counts.updatedAssignments} updated assignments${unitSuffixEn}`,
        'success',
      );
      setResSheet(null);
      setAsgSheet(null);
      setResPasteText('');
      setAsgPasteText('');
      setFileName('');
      closeModal();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setApplying(false);
    }
  };

  const activeSampleAct = activities[0]?.activityCode ?? 'A1010';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={closeModal}
      data-testid="resource-import-modal"
    >
      <div
        className="w-full max-w-5xl h-[min(88vh,740px)] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header */}
        <div className="shrink-0 border-b border-app-border bg-app-surface-alt">
          <div className="px-5 pt-3.5 pb-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Users className="h-5 w-5 text-brand shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-text-primary truncate">
                  {isAr
                    ? 'استيراد الموارد والتعيينات من Excel / Google Sheets (P6)'
                    : 'Import Resources & Assignments from Excel / Sheets (P6)'}
                </h2>
                <p className="text-[11px] text-text-muted truncate">
                  {isAr
                    ? 'يدعم أوراق RSRC وTASKRSRC مع الربط التلقائي والتراجع بخطوة واحدة (Undo)'
                    : 'Supports RSRC & TASKRSRC multi-sheet .xlsx, .csv, or TSV paste (single Undo snapshot)'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="res-import-download-template"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface hover:border-brand hover:text-brand text-xs font-medium cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{isAr ? 'قالب .XLSX' : 'Template .XLSX'}</span>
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

          <div className="px-5 pb-3 pt-1 flex flex-wrap items-center justify-between gap-2">
            <SegmentedTabs
              value={sourceTab}
              onChange={setSourceTab}
              ariaLabel={isAr ? 'مصدر البيانات' : 'Data source'}
              className="bg-app-surface/80"
              items={[
                {
                  id: 'upload',
                  label: isAr ? 'رفع ملف (.xlsx / .csv)' : 'Upload File (.xlsx / .csv)',
                  icon: <FileSpreadsheet className="h-3.5 w-3.5" />,
                  testId: 'res-import-tab-upload',
                },
                {
                  id: 'paste',
                  label: isAr ? 'لصق من Excel / Sheets' : 'Paste from Excel / Sheets',
                  icon: <ClipboardPaste className="h-3.5 w-3.5" />,
                  testId: 'res-import-tab-paste',
                },
              ]}
            />

            <select
              data-testid="res-import-conflict-mode"
              value={conflictMode}
              onChange={(e) => setConflictMode(e.target.value as ResourceConflictMode)}
              className="h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface text-xs font-semibold text-text-primary"
            >
              <option value="upsert">
                {isAr ? 'تحديث وإضافة (Upsert)' : 'Upsert (Update & Add)'}
              </option>
              <option value="add_only">
                {isAr ? 'إضافة الجديد فقط' : 'Add New Only'}
              </option>
              <option value="replace_activity_assignments">
                {isAr ? 'استبدال تعيينات النشاط' : 'Replace Activity Assignments'}
              </option>
            </select>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          {/* Input Panel */}
          {sourceTab === 'upload' ? (
            <div className="rounded-xl border border-dashed border-app-border-strong bg-app-surface-alt/40 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs">
                <div className="font-bold text-text-primary">
                  {fileName || (isAr ? 'اختر ملف .xlsx (ورقتا Resources & Assignments) أو .csv' : 'Choose multi-sheet .xlsx (Resources/Assignments or P6 RSRC/TASKRSRC) or .csv')}
                </div>
                <div className="text-text-muted">
                  {isAr
                    ? 'يتم اكتشاف أسماء الأعمدة بالعربية والإنجليزية وصيغة P6 تلقائياً.'
                    : 'Headers auto-map across English, Arabic, and Primavera P6 column names.'}
                </div>
              </div>
              <label className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
                <Upload className="h-4 w-4" />
                <span>{isAr ? 'اختيار ملف' : 'Choose File'}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => void handleUploadFile(e)}
                  className="hidden"
                />
              </label>
            </div>
          ) : (
            <div className="rounded-xl border border-app-border bg-app-surface-alt/40 p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="res-paste-target-resources"
                    onClick={() => setPasteTarget('resources')}
                    className={`h-7 px-3 rounded-md border font-semibold cursor-pointer ${
                      pasteTarget === 'resources'
                        ? 'border-brand bg-brand-soft text-brand'
                        : 'border-app-border bg-app-surface text-text-muted'
                    }`}
                  >
                    {isAr ? 'لصق الموارد (Resources)' : 'Paste Resources'}
                  </button>
                  <button
                    type="button"
                    data-testid="res-paste-target-assignments"
                    onClick={() => setPasteTarget('assignments')}
                    className={`h-7 px-3 rounded-md border font-semibold cursor-pointer ${
                      pasteTarget === 'assignments'
                        ? 'border-brand bg-brand-soft text-brand'
                        : 'border-app-border bg-app-surface text-text-muted'
                    }`}
                  >
                    {isAr ? 'لصق التعيينات (Assignments)' : 'Paste Assignments'}
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="res-import-load-sample"
                  onClick={() => {
                    if (pasteTarget === 'resources') {
                      setResPasteText(
                        [
                          'Resource ID\tResource Name\tResource Type\tUnit\tStandard Rate\tCurrency\tMax Units/Day',
                          `L-QA-MASON\tQA Mason Team\tLabor\tday\t150\t${project.baseCurrency}\t5`,
                          `E-QA-LIFT\tBoom Lift 18m\tEquipment\tday\t400\t${project.baseCurrency}\t2`,
                        ].join('\n'),
                      );
                    } else {
                      setAsgPasteText(
                        [
                          'Activity ID\tResource ID\tBudgeted Units\tActual Units\tResource Curve',
                          `${activeSampleAct}\tL-QA-MASON\t16\t0\tBell-Shaped`,
                          `${activeSampleAct}\tE-QA-LIFT\t6\t0\tLinear`,
                        ].join('\n'),
                      );
                    }
                  }}
                  className="text-[11px] font-medium text-brand hover:underline cursor-pointer"
                >
                  {isAr ? 'إدراج مثال جاهز' : 'Insert sample TSV'}
                </button>
              </div>

              <textarea
                data-testid="res-import-paste-textarea"
                dir="ltr"
                value={pasteTarget === 'resources' ? resPasteText : asgPasteText}
                onChange={(e) =>
                  pasteTarget === 'resources'
                    ? setResPasteText(e.target.value)
                    : setAsgPasteText(e.target.value)
                }
                placeholder={
                  pasteTarget === 'resources'
                    ? 'Resource ID\tResource Name\tType\tRate\tCurrency\nL-CARP\tCarpenter Crew\tLabor\t120\tUSD'
                    : `Activity ID\tResource ID\tBudgeted Units\tResource Curve\n${activeSampleAct}\tL-CARP\t20\tBell-Shaped`
                }
                className="w-full h-24 rounded-lg border border-app-border-strong bg-app-surface p-2.5 font-mono text-[11px] focus:outline-none focus:border-brand resize-none"
              />

              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="res-import-parse-btn"
                  disabled={!(pasteTarget === 'resources' ? resPasteText.trim() : asgPasteText.trim())}
                  onClick={() => handleParsePaste(pasteTarget)}
                  className="h-8 px-3.5 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-40 text-white font-semibold cursor-pointer"
                >
                  {isAr ? 'تحليل الصفوف' : 'Parse Rows'}
                </button>
              </div>
            </div>
          )}

          {/* Live Summary KPI Bar */}
          {plan && (
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2 text-xs">
              <KpiPill label={isAr ? 'موارد جديدة' : 'New Res'} value={plan.counts.newResources} tone="positive" testId="res-kpi-new" />
              <KpiPill label={isAr ? 'موارد محدّثة' : 'Upd Res'} value={plan.counts.updatedResources} tone="brand" testId="res-kpi-upd" />
              <KpiPill label={isAr ? 'موارد متخطاة' : 'Skip Res'} value={plan.counts.skippedResources} tone="neutral" />
              <KpiPill label={isAr ? 'تعيينات جديدة' : 'New Asg'} value={plan.counts.newAssignments} tone="positive" testId="asg-kpi-new" />
              <KpiPill label={isAr ? 'تعيينات محدّثة' : 'Upd Asg'} value={plan.counts.updatedAssignments} tone="brand" testId="asg-kpi-upd" />
              <KpiPill label={isAr ? 'أنشطة مستبدلة' : 'Replaced'} value={plan.counts.replacedActivities} tone="amber" />
              <KpiPill
                label={isAr ? 'أخطاء' : 'Errors'}
                value={plan.counts.errorResources + plan.counts.errorAssignments}
                tone="critical"
              />
            </div>
          )}

          {/* Preview & Mapping Sub-Tabs */}
          {(resSheet || asgSheet) && (
            <div className="space-y-3">
              <SegmentedTabs
                value={entityTab}
                onChange={setEntityTab}
                size="sm"
                items={[
                  {
                    id: 'resources',
                    label: isAr ? 'الموارد (Resources)' : 'Resources (RSRC)',
                    icon: <Users className="h-3.5 w-3.5" />,
                    badge: resSheet?.rows.length ?? 0,
                    badgeTone: 'brand',
                    testId: 'res-preview-tab-resources',
                  },
                  {
                    id: 'assignments',
                    label: isAr ? 'التعيينات (Assignments)' : 'Assignments (TASKRSRC)',
                    icon: <Link2 className="h-3.5 w-3.5" />,
                    badge: asgSheet?.rows.length ?? 0,
                    badgeTone: 'positive',
                    testId: 'res-preview-tab-assignments',
                  },
                ]}
              />

              {entityTab === 'resources' && resSheet && (
                <div className="space-y-3">
                  {/* Column Mapping Row */}
                  <div className="flex flex-wrap gap-2 p-2.5 rounded-lg border border-app-border bg-app-surface-alt/50">
                    {resSheet.headers.map((h, i) => (
                      <label key={`${h}-${i}`} className="flex flex-col gap-0.5 text-[10.5px] min-w-[130px]">
                        <span className="font-mono font-semibold text-text-muted truncate">{h}</span>
                        <select
                          value={resMapping[i] ?? 'ignore'}
                          onChange={(e) => {
                            const val = e.target.value as ResourceFieldKey;
                            setResMapping((prev) => {
                              const next = [...prev];
                              if (val !== 'ignore') {
                                for (let k = 0; k < next.length; k++) if (next[k] === val) next[k] = 'ignore';
                              }
                              next[i] = val;
                              return next;
                            });
                          }}
                          className="h-7 px-1.5 rounded border border-app-border-strong bg-app-surface text-xs"
                        >
                          {RESOURCE_IMPORT_FIELDS.map((f) => (
                            <option key={f.id} value={f.id}>
                              {isAr ? f.labelAr : f.labelEn}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>

                  {/* Preview Table */}
                  <div className="rounded-lg border border-app-border overflow-x-auto max-h-56">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted font-semibold">
                        <tr>
                          <th className="py-1.5 px-2 text-center w-9">#</th>
                          <th className="py-1.5 px-2 text-center">{isAr ? 'الإجراء' : 'Action'}</th>
                          <th className="py-1.5 px-2.5 text-start">{isAr ? 'كود المورد' : 'Resource ID'}</th>
                          <th className="py-1.5 px-2.5 text-start">{isAr ? 'الاسم' : 'Name'}</th>
                          <th className="py-1.5 px-2 text-center">{isAr ? 'النوع' : 'Type'}</th>
                          <th className="py-1.5 px-2 text-center">{isAr ? 'الوحدة' : 'Unit'}</th>
                          <th className="py-1.5 px-2 text-end">{isAr ? 'السعر' : 'Rate'}</th>
                          <th className="py-1.5 px-2.5 text-start">{isAr ? 'الملاحظات' : 'Diagnostics'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-app-border">
                        {plan?.resourcePreviews.map((r) => (
                          <tr key={r.rowIndex} className={r.action === 'error' ? 'bg-critical-soft/40' : ''}>
                            <td className="py-1.5 px-2 text-center font-mono text-text-muted">{r.rowIndex}</td>
                            <td className="py-1.5 px-2 text-center"><ActionBadge action={r.action} isAr={isAr} /></td>
                            <td dir="ltr" className="py-1.5 px-2.5 font-mono font-bold">{r.code || '—'}</td>
                            <td className="py-1.5 px-2.5 truncate max-w-[180px]">{r.name || '—'}</td>
                            <td className="py-1.5 px-2 text-center capitalize">{r.type}</td>
                            <td dir="ltr" className="py-1.5 px-2 text-center font-mono">{r.unitLabel || '—'}</td>
                            <td dir="ltr" className="py-1.5 px-2 text-end font-mono tabular-nums">
                              {r.rate.toLocaleString()} {r.currency}
                            </td>
                            <td className="py-1.5 px-2.5 text-[11px]">
                              <DiagnosticsCell errors={r.errors} warnings={r.warnings} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {entityTab === 'assignments' && asgSheet && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2 p-2.5 rounded-lg border border-app-border bg-app-surface-alt/50">
                    {asgSheet.headers.map((h, i) => (
                      <label key={`${h}-${i}`} className="flex flex-col gap-0.5 text-[10.5px] min-w-[130px]">
                        <span className="font-mono font-semibold text-text-muted truncate">{h}</span>
                        <select
                          value={asgMapping[i] ?? 'ignore'}
                          onChange={(e) => {
                            const val = e.target.value as AssignmentFieldKey;
                            setAsgMapping((prev) => {
                              const next = [...prev];
                              if (val !== 'ignore') {
                                for (let k = 0; k < next.length; k++) if (next[k] === val) next[k] = 'ignore';
                              }
                              next[i] = val;
                              return next;
                            });
                          }}
                          className="h-7 px-1.5 rounded border border-app-border-strong bg-app-surface text-xs"
                        >
                          {ASSIGNMENT_IMPORT_FIELDS.map((f) => (
                            <option key={f.id} value={f.id}>
                              {isAr ? f.labelAr : f.labelEn}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>

                  <div className="rounded-lg border border-app-border overflow-x-auto max-h-56">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted font-semibold">
                        <tr>
                          <th className="py-1.5 px-2 text-center w-9">#</th>
                          <th className="py-1.5 px-2 text-center">{isAr ? 'الإجراء' : 'Action'}</th>
                          <th className="py-1.5 px-2.5 text-start">{isAr ? 'النشاط' : 'Activity ID'}</th>
                          <th className="py-1.5 px-2.5 text-start">{isAr ? 'المورد' : 'Resource ID'}</th>
                          <th className="py-1.5 px-2 text-end">{isAr ? 'مخطط' : 'Budgeted'}</th>
                          <th className="py-1.5 px-2 text-end">{isAr ? 'فعلي' : 'Actual'}</th>
                          <th className="py-1.5 px-2 text-center">{isAr ? 'المنحنى' : 'Curve'}</th>
                          <th className="py-1.5 px-2.5 text-start">{isAr ? 'الملاحظات' : 'Diagnostics'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-app-border">
                        {plan?.assignmentPreviews.map((a) => (
                          <tr key={a.rowIndex} className={a.action === 'error' ? 'bg-critical-soft/40' : ''}>
                            <td className="py-1.5 px-2 text-center font-mono text-text-muted">{a.rowIndex}</td>
                            <td className="py-1.5 px-2 text-center"><ActionBadge action={a.action} isAr={isAr} /></td>
                            <td dir="ltr" className="py-1.5 px-2.5 font-mono font-bold">{a.activityCode || '—'}</td>
                            <td dir="ltr" className="py-1.5 px-2.5 font-mono">{a.resourceCode || '—'}</td>
                            <td dir="ltr" className="py-1.5 px-2 text-end font-mono tabular-nums">{a.budgetedUnits}</td>
                            <td dir="ltr" className="py-1.5 px-2 text-end font-mono tabular-nums">{a.actualUnits}</td>
                            <td className="py-1.5 px-2 text-center font-mono text-[10.5px]">{a.curveId}</td>
                            <td className="py-1.5 px-2.5 text-[11px]">
                              <DiagnosticsCell errors={a.errors} warnings={a.warnings} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Pinned Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-app-border bg-app-surface-alt flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={closeModal}
            className="h-8 px-3 rounded-md border border-app-border bg-app-surface text-text-secondary hover:bg-app-border/40 font-medium cursor-pointer"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="button"
            data-testid="res-import-apply-btn"
            disabled={applying || totalValidActions === 0}
            onClick={() => void handleApply()}
            className="h-8 px-4 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-semibold cursor-pointer"
          >
            {applying
              ? '...'
              : isAr
                ? `تطبيق الاستيراد (${totalValidActions})`
                : `Apply Import (${totalValidActions})`}
          </button>
        </div>
      </div>
    </div>
  );
}

function KpiPill({
  label,
  value,
  tone,
  testId,
}: {
  label: string;
  value: number;
  tone: 'positive' | 'brand' | 'amber' | 'critical' | 'neutral';
  testId?: string;
}) {
  const cls = {
    positive: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    brand: 'border-brand/30 bg-brand-soft/60 text-brand',
    amber: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    critical: 'border-critical/30 bg-critical-soft text-critical',
    neutral: 'border-app-border bg-app-surface-alt text-text-secondary',
  }[tone];
  return (
    <div data-testid={testId} className={`rounded-lg border px-2.5 py-1.5 ${cls}`}>
      <div className="text-[10px] font-semibold opacity-85 truncate">{label}</div>
      <div className="text-sm font-bold font-mono tabular-nums">{value}</div>
    </div>
  );
}

function ActionBadge({
  action,
  isAr,
}: {
  action: 'new' | 'update' | 'replace' | 'skip' | 'error';
  isAr: boolean;
}) {
  const cfg = {
    new: { cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300', text: isAr ? 'جديد' : 'New' },
    update: { cls: 'bg-brand-soft text-brand', text: isAr ? 'تحديث' : 'Update' },
    replace: { cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300', text: isAr ? 'استبدال' : 'Replace' },
    skip: { cls: 'bg-app-border/70 text-text-muted', text: isAr ? 'تخطي' : 'Skip' },
    error: { cls: 'bg-critical/15 text-critical', text: isAr ? 'خطأ' : 'Error' },
  }[action];
  return <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${cfg.cls}`}>{cfg.text}</span>;
}

function DiagnosticsCell({ errors, warnings }: { errors: string[]; warnings: string[] }) {
  if (errors.length > 0) {
    return <span className="text-critical font-medium">{errors.join(' · ')}</span>;
  }
  if (warnings.length > 0) {
    return (
      <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
        <AlertTriangle className="h-3 w-3 shrink-0" />
        <span>{warnings.join(' · ')}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
      <CheckCircle2 className="h-3 w-3 shrink-0" /> OK
    </span>
  );
}
