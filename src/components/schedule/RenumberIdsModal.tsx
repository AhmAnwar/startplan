import { useMemo, useState } from 'react';
import { AlertTriangle, Hash, X } from 'lucide-react';
import { renumberActivityIds } from '@/engine/p6ContextOps';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

export function RenumberIdsModal() {
  const {
    locale,
    renumberModalOpen,
    setRenumberModalOpen,
    selectedActivityIds,
    showToast,
  } = useUIStore();
  const { activities, renumberSelectedActivities } = useProjectStore();
  const isAr = locale === 'ar';

  const [prefix, setPrefix] = useState('A');
  const [suffix, setSuffix] = useState('');
  const [start, setStart] = useState(1000);
  const [increment, setIncrement] = useState(10);
  const [padDigits, setPadDigits] = useState(4);
  const [busy, setBusy] = useState(false);

  const orderedIds = useMemo(() => {
    const selSet = new Set(selectedActivityIds);
    return activities.filter((a) => selSet.has(a.id)).map((a) => a.id);
  }, [activities, selectedActivityIds]);

  const preview = useMemo(
    () =>
      renumberActivityIds(activities, orderedIds, {
        prefix,
        suffix,
        start,
        increment,
        padDigits,
      }),
    [activities, orderedIds, prefix, suffix, start, increment, padDigits],
  );

  if (!renumberModalOpen || orderedIds.length === 0) return null;

  const closeModal = () => setRenumberModalOpen(false);

  const handleApply = async () => {
    if (!preview.ok) return;
    setBusy(true);
    try {
      const res = await renumberSelectedActivities(orderedIds, {
        prefix,
        suffix,
        start,
        increment,
        padDigits,
      });
      if (res.ok) {
        showToast(
          isAr
            ? `تم إعادة ترقيم ${res.previews.length} نشاط بنجاح`
            : `Renumbered ${res.previews.length} activity ID(s)`,
          'success',
        );
        closeModal();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={closeModal}
      data-testid="renumber-ids-modal"
    >
      <div
        className="w-full max-w-xl max-h-[86vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Hash className="h-4 w-4 text-brand shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-text-primary truncate">
                {isAr ? 'إعادة ترقيم رموز الأنشطة (Renumber IDs)' : 'Renumber Activity IDs'}
              </h2>
              <p className="text-[11px] text-text-muted truncate">
                {isAr
                  ? `تحديث ${orderedIds.length} رمز بدون التأثير على العلاقات أو الموارد`
                  : `Updates ${orderedIds.length} Activity ID(s); all links & resources remain intact`}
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
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">{isAr ? 'بادئة' : 'Prefix'}</span>
              <input
                data-testid="renumber-prefix"
                dir="ltr"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">{isAr ? 'البداية' : 'Start'}</span>
              <input
                data-testid="renumber-start"
                type="number"
                min={0}
                value={start}
                onChange={(e) => setStart(Number(e.target.value) || 0)}
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">{isAr ? 'الزيادة' : 'Increment'}</span>
              <input
                data-testid="renumber-increment"
                type="number"
                min={1}
                value={increment}
                onChange={(e) => setIncrement(Math.max(1, Number(e.target.value) || 1))}
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">{isAr ? 'أصفار' : 'Pad Digits'}</span>
              <input
                type="number"
                min={1}
                max={10}
                value={padDigits}
                onChange={(e) => setPadDigits(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-text-secondary">{isAr ? 'لاحقة' : 'Suffix'}</span>
              <input
                data-testid="renumber-suffix"
                dir="ltr"
                value={suffix}
                onChange={(e) => setSuffix(e.target.value)}
                className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface-alt font-mono"
              />
            </label>
          </div>

          {!preview.ok && (
            <div className="p-2.5 rounded-lg border border-critical/40 bg-critical-soft text-critical flex items-center gap-2 text-[11px] font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {isAr
                  ? `تعارض في الرموز: ${preview.collisions.join(', ')}`
                  : `Collision with existing ID(s): ${preview.collisions.join(', ')}`}
              </span>
            </div>
          )}

          <div className="rounded-lg border border-app-border overflow-hidden max-h-64 overflow-y-auto">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-app-surface-alt sticky top-0 border-b border-app-border text-text-muted font-semibold">
                <tr>
                  <th className="py-1.5 px-3 text-start">{isAr ? 'الرمز القديم' : 'Old ID'}</th>
                  <th className="py-1.5 px-3 text-start">{isAr ? 'الرمز الجديد' : 'New ID'}</th>
                  <th className="py-1.5 px-3 text-start">{isAr ? 'النشاط' : 'Activity'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-app-border">
                {preview.previews.map((item) => (
                  <tr key={item.activityId} className={item.collision ? 'bg-critical-soft/50' : ''}>
                    <td dir="ltr" className="py-1.5 px-3 font-mono text-text-muted">{item.oldCode}</td>
                    <td
                      dir="ltr"
                      className={`py-1.5 px-3 font-mono font-bold ${
                        item.collision ? 'text-critical' : 'text-brand'
                      }`}
                    >
                      {item.newCode}
                    </td>
                    <td className="py-1.5 px-3 truncate max-w-[220px]">
                      {isAr ? item.nameAr : item.name}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
            data-testid="renumber-confirm-btn"
            disabled={busy || !preview.ok}
            onClick={() => void handleApply()}
            className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-40 text-white font-semibold cursor-pointer"
          >
            {busy ? '...' : isAr ? 'تطبيق الترقيم' : 'Apply Renumber'}
          </button>
        </div>
      </div>
    </div>
  );
}
