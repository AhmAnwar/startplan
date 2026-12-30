import { useMemo, useState } from 'react';
import { ArrowDownToLine, X } from 'lucide-react';
import { fillDownField, type FillDownFieldKey } from '@/engine/p6ContextOps';
import { getActivityConstraintPair, getConstraintShortLabel } from '@/utils/constraints';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

export function FillDownModal() {
  const {
    locale,
    fillDownModalOpen,
    setFillDownModalOpen,
    selectedActivityIds,
    showToast,
  } = useUIStore();
  const {
    project,
    activities,
    calendars,
    activityCodeTypes,
    activityCodeValues,
    fillDownSelectedActivities,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [fieldKey, setFieldKey] = useState<FillDownFieldKey>('calendarId');
  const [busy, setBusy] = useState(false);

  const orderedIds = useMemo(() => {
    const selSet = new Set(selectedActivityIds);
    return activities.filter((a) => selSet.has(a.id)).map((a) => a.id);
  }, [activities, selectedActivityIds]);

  const sourceAct = useMemo(
    () => activities.find((a) => a.id === orderedIds[0]),
    [activities, orderedIds],
  );

  const preview = useMemo(
    () => fillDownField(activities, orderedIds, fieldKey, project?.dataDate),
    [activities, orderedIds, fieldKey, project?.dataDate],
  );

  const fieldOptions = useMemo(() => {
    const base: Array<{ key: FillDownFieldKey; labelEn: string; labelAr: string }> = [
      { key: 'calendarId', labelEn: 'Calendar', labelAr: 'التقويم' },
      { key: 'durationDays', labelEn: 'Original Duration (OD)', labelAr: 'المدة الأصلية (OD)' },
      { key: 'remainingDurationDays', labelEn: 'Remaining Duration (RD)', labelAr: 'المدة المتبقية (RD)' },
      { key: 'priority', labelEn: 'Leveling Priority', labelAr: 'أولوية الموازنة' },
      { key: 'constraintType', labelEn: 'Constraint Type & Date', labelAr: 'نوع وتاريخ القيد' },
      { key: 'physicalPercentComplete', labelEn: 'Physical % Complete', labelAr: 'نسبة الإنجاز %' },
      { key: 'status', labelEn: 'Activity Status', labelAr: 'حالة النشاط' },
    ];
    for (const ct of activityCodeTypes) {
      base.push({
        key: `code:${ct.id}`,
        labelEn: `Code: ${ct.name}`,
        labelAr: `كود: ${ct.nameAr}`,
      });
    }
    return base;
  }, [activityCodeTypes]);

  const sourceDisplayValue = useMemo(() => {
    if (!sourceAct) return '—';
    if (fieldKey === 'calendarId') {
      const cal = calendars.find((c) => c.id === sourceAct.calendarId);
      return cal ? (isAr ? cal.nameAr : cal.name) : isAr ? 'افتراضي المشروع' : 'Project Default';
    }
    if (fieldKey === 'durationDays') return `${sourceAct.durationDays}d`;
    if (fieldKey === 'remainingDurationDays') return `${sourceAct.remainingDurationDays ?? sourceAct.durationDays}d`;
    if (fieldKey === 'priority') return String(sourceAct.priority ?? 0);
    if (fieldKey === 'constraintType') {
      const pair = getActivityConstraintPair(sourceAct);
      const pText = `${getConstraintShortLabel(pair.primaryType, locale)}${pair.primaryDate ? ` (${pair.primaryDate})` : ''}`;
      if (pair.secondaryType === 'NONE') return pText;
      const sText = `${getConstraintShortLabel(pair.secondaryType, locale)}${pair.secondaryDate ? ` (${pair.secondaryDate})` : ''}`;
      return `${pText} + ${sText}`;
    }
    if (fieldKey === 'physicalPercentComplete') return `${sourceAct.physicalPercentComplete}%`;
    if (fieldKey === 'status') {
      if (sourceAct.actualFinish || sourceAct.physicalPercentComplete >= 100) return isAr ? 'مكتمل' : 'Completed';
      if (sourceAct.actualStart || sourceAct.physicalPercentComplete > 0) return isAr ? 'قيد التنفيذ' : 'In Progress';
      return isAr ? 'لم يبدأ' : 'Not Started';
    }
    if (fieldKey.startsWith('code:')) {
      const typeId = fieldKey.slice(5);
      const valId = sourceAct.codeValues?.[typeId];
      const cv = activityCodeValues.find((v) => v.id === valId);
      return cv ? `${cv.code} — ${isAr ? cv.nameAr : cv.name}` : isAr ? '— غير مصنّف —' : '— Unassigned —';
    }
    return '—';
  }, [sourceAct, fieldKey, calendars, activityCodeValues, isAr]);

  if (!fillDownModalOpen || orderedIds.length < 2 || !sourceAct) return null;

  const closeModal = () => setFillDownModalOpen(false);

  const handleApply = async () => {
    setBusy(true);
    try {
      const res = await fillDownSelectedActivities(orderedIds, fieldKey);
      showToast(
        isAr
          ? `تم نسخ القيمة إلى ${res.changedCount} نشاط`
          : `Filled down value to ${res.changedCount} activity(s)`,
        res.changedCount > 0 ? 'success' : 'info',
      );
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={closeModal}
      data-testid="fill-down-modal"
    >
      <div
        className="w-full max-w-md rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ArrowDownToLine className="h-4 w-4 text-brand shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-text-primary truncate">
                {isAr ? 'تعبئة للأسفل (Fill Down)' : 'Fill Down (Ctrl+E)'}
              </h2>
              <p className="text-[11px] text-text-muted truncate">
                {isAr
                  ? `من ${sourceAct.activityCode} إلى ${orderedIds.length - 1} نشاط محدد`
                  : `From ${sourceAct.activityCode} to ${orderedIds.length - 1} selected row(s)`}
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

        <div className="p-5 space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-text-secondary">
              {isAr ? 'اختر الحقل المطلوب نسخه' : 'Field to Copy Down'}
            </span>
            <select
              data-testid="fill-down-field-select"
              value={fieldKey}
              onChange={(e) => setFieldKey(e.target.value as FillDownFieldKey)}
              className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt"
            >
              {fieldOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {isAr ? opt.labelAr : opt.labelEn}
                </option>
              ))}
            </select>
          </label>

          <div className="rounded-lg border border-brand/30 bg-brand-soft/40 px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-text-secondary">{isAr ? 'القيمة المصدر:' : 'Source Value:'}</span>
            <span className="font-mono font-bold text-brand truncate">{sourceDisplayValue}</span>
          </div>

          <div className="rounded-lg border border-app-border divide-y divide-app-border max-h-48 overflow-y-auto">
            {preview.previews.map((p) => (
              <div key={p.activityId} className="px-3 py-1.5 flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-text-primary">{p.activityCode}</span>
                {p.skippedReason ? (
                  <span className="text-[10.5px] text-amber-600 dark:text-amber-400">
                    {p.skippedReason}
                  </span>
                ) : p.willChange ? (
                  <span className="text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-400">
                    {isAr ? 'سيتم التحديث' : 'Will update'}
                  </span>
                ) : (
                  <span className="text-[10.5px] text-text-muted">
                    {isAr ? 'مطابق' : 'Same'}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-app-border bg-app-surface-alt flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={closeModal}
            className="h-8 px-3 rounded-md border border-app-border bg-app-surface text-text-secondary hover:bg-app-border/40 font-medium cursor-pointer"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="button"
            data-testid="fill-down-confirm-btn"
            disabled={busy || preview.changedCount === 0}
            onClick={() => void handleApply()}
            className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-40 text-white font-semibold cursor-pointer"
          >
            {busy
              ? '...'
              : isAr
                ? `تطبيق (${preview.changedCount})`
                : `Fill Down (${preview.changedCount})`}
          </button>
        </div>
      </div>
    </div>
  );
}
