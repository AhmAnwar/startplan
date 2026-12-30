import { useMemo, useState } from 'react';
import { Copy, X } from 'lucide-react';
import {
  DEFAULT_COPY_OPTIONS,
  buildUniqueActivityCode,
  type CopyActivityOptions,
} from '@/engine/activityClipboard';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

export function PasteOptionsModal() {
  const {
    locale,
    clipboard,
    pasteModalTargetWbsId,
    setPasteModalTargetWbsId,
    setClipboard,
    setSelectedActivityIds,
    showToast,
  } = useUIStore();
  const { activities, wbsNodes, cloneActivitiesToWbs } = useProjectStore();
  const isAr = locale === 'ar';

  const [options, setOptions] = useState<CopyActivityOptions>(DEFAULT_COPY_OPTIONS);
  const [pasting, setPasting] = useState(false);

  const sourceActivities = useMemo(() => {
    if (!clipboard || clipboard.mode !== 'copy') return [];
    const ids = new Set(clipboard.activityIds);
    return activities.filter((a) => ids.has(a.id));
  }, [clipboard, activities]);

  const targetWbs = useMemo(
    () => wbsNodes.find((w) => w.id === pasteModalTargetWbsId) ?? null,
    [wbsNodes, pasteModalTargetWbsId],
  );

  const previewCodes = useMemo(() => {
    const taken = new Set(activities.map((a) => a.activityCode.toLowerCase()));
    return sourceActivities.slice(0, 6).map((a) => ({
      oldCode: a.activityCode,
      newCode: buildUniqueActivityCode(a.activityCode, options, taken),
      newName: options.findText
        ? (isAr ? a.nameAr : a.name).split(options.findText).join(options.replaceText)
        : isAr
          ? a.nameAr
          : a.name,
    }));
  }, [sourceActivities, activities, options, isAr]);

  if (!pasteModalTargetWbsId || !clipboard || clipboard.mode !== 'copy' || sourceActivities.length === 0) {
    return null;
  }

  const closeModal = () => setPasteModalTargetWbsId(null);

  const toggle = (key: keyof CopyActivityOptions) => {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleConfirmPaste = async () => {
    if (!targetWbs) return;
    setPasting(true);
    try {
      const plan = await cloneActivitiesToWbs(clipboard.activityIds, targetWbs.id, options);
      if (plan) {
        setSelectedActivityIds(plan.newActivities.map((a) => a.id));
        showToast(
          isAr
            ? `تم نسخ ${plan.newActivities.length} نشاط إلى ${targetWbs.code} (${plan.newDependencies.length} علاقة)`
            : `Pasted ${plan.newActivities.length} copied activities into ${targetWbs.code} (${plan.newDependencies.length} links)`,
          'success',
        );
      }
      setClipboard(null);
      closeModal();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Paste failed', 'error');
    } finally {
      setPasting(false);
    }
  };

  const checkboxItems: Array<{
    key: keyof CopyActivityOptions;
    labelEn: string;
    labelAr: string;
    hintEn: string;
    hintAr: string;
    testId: string;
  }> = [
    {
      key: 'copyInternalDependencies',
      labelEn: 'Copy Internal Relationships',
      labelAr: 'نسخ العلاقات الداخلية (بين الأنشطة المنسوخة)',
      hintEn: 'Remaps links cleanly to the newly generated Activity IDs',
      hintAr: 'إعادة ربط العلاقات تلقائياً برموز الأنشطة الجديدة',
      testId: 'paste-opt-internal-deps',
    },
    {
      key: 'copyExternalDependencies',
      labelEn: 'Copy External Relationships',
      labelAr: 'نسخ العلاقات الخارجية (مع باقي المشروع)',
      hintEn: 'Connects copied tasks to non-copied predecessors/successors',
      hintAr: 'ربط الأنشطة المنسوخة بأنشطة أخرى غير محددة للنسخ',
      testId: 'paste-opt-external-deps',
    },
    {
      key: 'copyResources',
      labelEn: 'Copy Resource Assignments',
      labelAr: 'نسخ تعيينات الموارد ومنحنيات التوزيع',
      hintEn: 'Preserves planned units & P6 distribution curves',
      hintAr: 'يحافظ على الكميات المخططة ومنحنيات التوزيع',
      testId: 'paste-opt-resources',
    },
    {
      key: 'copySteps',
      labelEn: 'Copy Activity Steps',
      labelAr: 'نسخ خطوات النشاط الموزونة',
      hintEn: 'Includes weighted checklist steps',
      hintAr: 'تضمين خطوات النشاط وأوزانها',
      testId: 'paste-opt-steps',
    },
    {
      key: 'copyCodes',
      labelEn: 'Copy Activity Codes',
      labelAr: 'نسخ أكواد الأنشطة (Activity Codes)',
      hintEn: 'Carries over Building / Floor / Discipline codes',
      hintAr: 'الاحتفاظ بتصنيفات المبنى / الطابق / التخصص',
      testId: 'paste-opt-codes',
    },
    {
      key: 'copyConstraints',
      labelEn: 'Copy Constraints',
      labelAr: 'نسخ القيود الزمنية (Constraints)',
      hintEn: 'Copies Primary & Secondary P6 constraint dates',
      hintAr: 'نسخ تواريخ القيود الصارمة والمرنة',
      testId: 'paste-opt-constraints',
    },
    {
      key: 'resetProgress',
      labelEn: 'Reset Progress & Actual Dates (Not Started)',
      labelAr: 'إعادة ضبط الإنجاز والتواريخ الفعلية (لم يبدأ)',
      hintEn: 'Clears AS/AF, sets 0%, and restores Remaining = Original Duration',
      hintAr: 'يمسح التواريخ الفعلية ويضبط 0% ويعيد المتبقي للأصلي',
      testId: 'paste-opt-reset-progress',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={closeModal}
      data-testid="paste-options-modal"
    >
      <div
        className="w-full max-w-xl max-h-[88vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Copy className="h-4 w-4 text-brand shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-text-primary truncate">
                {isAr ? 'خيارات نسخ ولصق الأنشطة (P6)' : 'Copy Activity Options (P6)'}
              </h2>
              <p className="text-[11px] text-text-muted truncate">
                {isAr
                  ? `لصق ${sourceActivities.length} نشاط في: ${targetWbs?.code ?? ''} — ${targetWbs?.nameAr ?? ''}`
                  : `Pasting ${sourceActivities.length} activity(s) into: ${targetWbs?.code ?? ''} — ${targetWbs?.name ?? ''}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="p-1 rounded hover:bg-app-border text-text-muted cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4 text-xs">
          {/* ID & Name Transform */}
          <div className="space-y-2">
            <div className="font-bold text-[11px] uppercase tracking-wider text-text-muted">
              {isAr ? 'تسمية الرموز الجديدة (Activity ID)' : 'New Activity ID & Name Transform'}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-text-secondary">{isAr ? 'بادئة (Prefix)' : 'Prefix'}</span>
                <input
                  data-testid="paste-id-prefix"
                  value={options.idPrefix}
                  onChange={(e) => setOptions((p) => ({ ...p, idPrefix: e.target.value }))}
                  placeholder="F2-"
                  dir="ltr"
                  className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-text-secondary">{isAr ? 'لاحقة (Suffix)' : 'Suffix'}</span>
                <input
                  data-testid="paste-id-suffix"
                  value={options.idSuffix}
                  onChange={(e) => setOptions((p) => ({ ...p, idSuffix: e.target.value }))}
                  placeholder="-COPY"
                  dir="ltr"
                  className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-text-secondary">{isAr ? 'بحث (Find)' : 'Find'}</span>
                <input
                  data-testid="paste-find-text"
                  value={options.findText}
                  onChange={(e) => setOptions((p) => ({ ...p, findText: e.target.value }))}
                  placeholder="F1"
                  dir="ltr"
                  className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-text-secondary">{isAr ? 'استبدال (Replace)' : 'Replace'}</span>
                <input
                  data-testid="paste-replace-text"
                  value={options.replaceText}
                  onChange={(e) => setOptions((p) => ({ ...p, replaceText: e.target.value }))}
                  placeholder="F2"
                  dir="ltr"
                  className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
                />
              </label>
            </div>

            {/* Live Preview */}
            <div className="rounded-lg border border-app-border bg-app-surface-alt/60 p-2.5 space-y-1">
              <div className="text-[10px] font-bold uppercase text-text-muted">
                {isAr ? 'معاينة الرموز الجديدة' : 'ID Preview'}
              </div>
              {previewCodes.map((p) => (
                <div key={p.oldCode} className="flex items-center gap-2 font-mono text-[11px]">
                  <span className="text-text-muted">{p.oldCode}</span>
                  <span className="text-brand">→</span>
                  <span className="font-bold text-text-primary">{p.newCode}</span>
                  <span className="font-sans text-text-secondary truncate">{p.newName}</span>
                </div>
              ))}
              {sourceActivities.length > 6 && (
                <div className="text-[10px] text-text-muted">
                  + {sourceActivities.length - 6} {isAr ? 'أنشطة أخرى...' : 'more...'}
                </div>
              )}
            </div>
          </div>

          {/* P6 Checkboxes */}
          <div className="space-y-1.5">
            <div className="font-bold text-[11px] uppercase tracking-wider text-text-muted">
              {isAr ? 'البيانات المطلوب نسخها' : 'What to Copy'}
            </div>
            <div className="divide-y divide-app-border rounded-lg border border-app-border overflow-hidden">
              {checkboxItems.map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-2.5 px-3 py-2 bg-app-surface hover:bg-app-surface-alt/60 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    data-testid={item.testId}
                    checked={Boolean(options[item.key])}
                    onChange={() => toggle(item.key)}
                    className="mt-0.5 rounded border-app-border-strong text-brand"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-text-primary">
                      {isAr ? item.labelAr : item.labelEn}
                    </div>
                    <div className="text-[11px] text-text-muted">
                      {isAr ? item.hintAr : item.hintEn}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </div>
        </div>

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
            data-testid="paste-confirm-btn"
            disabled={pasting || !targetWbs}
            onClick={() => void handleConfirmPaste()}
            className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-40 text-white font-semibold cursor-pointer"
          >
            {pasting
              ? '...'
              : isAr
                ? `لصق (${sourceActivities.length})`
                : `Paste (${sourceActivities.length})`}
          </button>
        </div>
      </div>
    </div>
  );
}
