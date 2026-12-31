import { useEffect, useMemo, useState } from 'react';
import { GitFork, Link2, Tags, Users, X } from 'lucide-react';
import { SearchableActivityPicker } from '@/components/common/SearchableActivityPicker';
import { RESOURCE_CURVES } from '@/engine/resourceCurves';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { suggestDefaultLinkType } from '@/utils/activityTypes';
import type { DependencyType, ResourceCurveId } from '@/types/domain';

export function QuickAssignModal() {
  const {
    locale,
    quickAssignMode,
    setQuickAssignMode,
    selectedActivityIds,
    showToast,
  } = useUIStore();
  const {
    activities,
    wbsNodes,
    resources,
    activityCodeTypes,
    activityCodeValues,
    quickAssignToActivities,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [resourceId, setResourceId] = useState('');
  const [plannedUnits, setPlannedUnits] = useState(40);
  const [curveId, setCurveId] = useState<ResourceCurveId>('linear');

  const [linkedActivityId, setLinkedActivityId] = useState('');
  const [linkType, setLinkType] = useState<DependencyType>('FS');
  const [lagDays, setLagDays] = useState(0);

  const [codeTypeId, setCodeTypeId] = useState('');
  const [codeValueId, setCodeValueId] = useState('');
  const [busy, setBusy] = useState(false);

  const selectedActs = useMemo(() => {
    const ids = new Set(selectedActivityIds);
    return activities.filter((a) => ids.has(a.id));
  }, [activities, selectedActivityIds]);

  const effectiveResId = resourceId || resources[0]?.id || '';
  const effectiveCodeTypeId = codeTypeId || activityCodeTypes[0]?.id || '';
  const codeOptions = useMemo(
    () => activityCodeValues.filter((cv) => cv.codeTypeId === effectiveCodeTypeId),
    [activityCodeValues, effectiveCodeTypeId],
  );
  const linkCandidates = useMemo(() => {
    const selSet = new Set(selectedActivityIds);
    return activities.filter((a) => !selSet.has(a.id));
  }, [activities, selectedActivityIds]);
  const effectiveLinkedId = linkedActivityId || linkCandidates[0]?.id || '';

  useEffect(() => {
    if (quickAssignMode !== 'predecessors' && quickAssignMode !== 'successors') return;
    if (selectedActs.length === 0 || !effectiveLinkedId) return;
    const other = activities.find((a) => a.id === effectiveLinkedId);
    const refAct = selectedActs[0];
    const suggested =
      quickAssignMode === 'predecessors'
        ? suggestDefaultLinkType(other, refAct)
        : suggestDefaultLinkType(refAct, other);
    setLinkType(suggested);
  }, [quickAssignMode, effectiveLinkedId, selectedActs, activities]);

  if (!quickAssignMode || selectedActs.length === 0) return null;

  const closeModal = () => setQuickAssignMode(null);

  const meta = {
    resources: {
      title: isAr ? 'تعيين مورد للأنشطة المحددة' : 'Assign Resource to Selected Activities',
      Icon: Users,
    },
    predecessors: {
      title: isAr ? 'تعيين نشاط سابق (Predecessor)' : 'Assign Predecessor to Selected Activities',
      Icon: Link2,
    },
    successors: {
      title: isAr ? 'تعيين نشاط لاحق (Successor)' : 'Assign Successor to Selected Activities',
      Icon: GitFork,
    },
    codes: {
      title: isAr ? 'تعيين كود نشاط (Activity Code)' : 'Assign Activity Code to Selected Activities',
      Icon: Tags,
    },
  }[quickAssignMode];

  const HeaderIcon = meta.Icon;

  const handleApply = async () => {
    setBusy(true);
    try {
      let res = { addedCount: 0, skippedCount: 0 };
      if (quickAssignMode === 'resources') {
        if (!effectiveResId) return;
        res = await quickAssignToActivities(selectedActivityIds, {
          kind: 'resource',
          resourceId: effectiveResId,
          plannedUnits,
          curveId,
        });
      } else if (quickAssignMode === 'predecessors' || quickAssignMode === 'successors') {
        if (!effectiveLinkedId) return;
        res = await quickAssignToActivities(selectedActivityIds, {
          kind: quickAssignMode === 'predecessors' ? 'predecessor' : 'successor',
          linkedActivityId: effectiveLinkedId,
          type: linkType,
          lagDays,
        });
      } else {
        if (!effectiveCodeTypeId) return;
        res = await quickAssignToActivities(selectedActivityIds, {
          kind: 'code',
          codeTypeId: effectiveCodeTypeId,
          valueId: codeValueId || null,
        });
      }
      showToast(
        isAr
          ? `تم التعيين لـ ${res.addedCount} نشاط (تم تخطي ${res.skippedCount})`
          : `Assigned to ${res.addedCount} activity(s)${res.skippedCount > 0 ? ` (${res.skippedCount} skipped)` : ''}`,
        res.addedCount > 0 ? 'success' : 'info',
      );
      closeModal();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Assign failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={closeModal}
      data-testid="quick-assign-modal"
    >
      <div
        className="w-full max-w-lg rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <HeaderIcon className="h-4 w-4 text-brand shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-text-primary truncate">{meta.title}</h2>
              <p className="text-[11px] text-text-muted truncate">
                {isAr
                  ? `الأنشطة المحددة: ${selectedActs.length} (${selectedActs.slice(0, 3).map((a) => a.activityCode).join(', ')}${selectedActs.length > 3 ? '...' : ''})`
                  : `Selected: ${selectedActs.length} (${selectedActs.slice(0, 3).map((a) => a.activityCode).join(', ')}${selectedActs.length > 3 ? '...' : ''})`}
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
          {quickAssignMode === 'resources' && (
            <>
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">{isAr ? 'المورد' : 'Resource'}</span>
                <select
                  data-testid="qa-resource-select"
                  value={effectiveResId}
                  onChange={(e) => setResourceId(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt"
                >
                  {resources.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} — {isAr ? r.nameAr : r.name} ({r.type})
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-text-secondary">
                    {isAr ? 'الوحدات المخططة' : 'Planned Units'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    data-testid="qa-planned-units"
                    value={plannedUnits}
                    onChange={(e) => setPlannedUnits(Number(e.target.value) || 0)}
                    className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-text-secondary">
                    {isAr ? 'منحنى التوزيع (P6)' : 'Distribution Curve'}
                  </span>
                  <select
                    value={curveId}
                    onChange={(e) => setCurveId(e.target.value as ResourceCurveId)}
                    className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt"
                  >
                    {RESOURCE_CURVES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {isAr ? c.labelAr : c.labelEn}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </>
          )}

          {(quickAssignMode === 'predecessors' || quickAssignMode === 'successors') && (
            <>
              <div className="block space-y-1">
                <span className="font-semibold text-text-secondary">
                  {quickAssignMode === 'predecessors'
                    ? isAr ? 'النشاط السابق' : 'Predecessor Activity'
                    : isAr ? 'النشاط اللاحق' : 'Successor Activity'}
                </span>
                <SearchableActivityPicker
                  testId="qa-link-activity-select"
                  activities={activities}
                  wbsNodes={wbsNodes}
                  value={effectiveLinkedId}
                  excludeIds={selectedActivityIds}
                  placeholder={
                    quickAssignMode === 'predecessors'
                      ? isAr ? 'اختر نشاطًا سابقًا...' : 'Select predecessor...'
                      : isAr ? 'اختر نشاطًا لاحقًا...' : 'Select successor...'
                  }
                  onChange={setLinkedActivityId}
                  className="w-full"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-text-secondary">{isAr ? 'نوع العلاقة' : 'Link Type'}</span>
                  <select
                    value={linkType}
                    onChange={(e) => setLinkType(e.target.value as DependencyType)}
                    className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt font-mono"
                  >
                    <option value="FS">FS</option>
                    <option value="SS">SS</option>
                    <option value="FF">FF</option>
                    <option value="SF">SF</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-text-secondary">{isAr ? 'التأخير (أيام)' : 'Lag (days)'}</span>
                  <input
                    type="number"
                    value={lagDays}
                    onChange={(e) => setLagDays(Number(e.target.value) || 0)}
                    className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt font-mono"
                  />
                </label>
              </div>
            </>
          )}

          {quickAssignMode === 'codes' && (
            <>
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">{isAr ? 'نوع الكود' : 'Code Type'}</span>
                <select
                  data-testid="qa-code-type-select"
                  value={effectiveCodeTypeId}
                  onChange={(e) => {
                    setCodeTypeId(e.target.value);
                    setCodeValueId('');
                  }}
                  className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt"
                >
                  {activityCodeTypes.map((ct) => (
                    <option key={ct.id} value={ct.id}>
                      {isAr ? ct.nameAr : ct.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">{isAr ? 'القيمة' : 'Code Value'}</span>
                <select
                  data-testid="qa-code-value-select"
                  value={codeValueId}
                  onChange={(e) => setCodeValueId(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt"
                >
                  <option value="">{isAr ? '— إزالة التصنيف —' : '— Clear / Unassign —'}</option>
                  {codeOptions.map((cv) => (
                    <option key={cv.id} value={cv.id}>
                      {cv.code} — {isAr ? cv.nameAr : cv.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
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
            data-testid="qa-confirm-btn"
            disabled={busy}
            onClick={() => void handleApply()}
            className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover disabled:opacity-40 text-white font-semibold cursor-pointer"
          >
            {busy ? '...' : isAr ? `تعيين (${selectedActs.length})` : `Assign (${selectedActs.length})`}
          </button>
        </div>
      </div>
    </div>
  );
}
