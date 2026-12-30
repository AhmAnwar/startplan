import { useEffect } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { ScheduleView } from '@/components/schedule/ScheduleView';
import { ResourcesView } from '@/components/resources/ResourcesView';
import { ResourceLevelingView } from '@/components/resources/ResourceLevelingView';
import { EvmDashboard } from '@/components/evm/EvmDashboard';
import { BaselinesView } from '@/components/settings/BaselinesView';
import { ImportExportView } from '@/components/io/ImportExportView';
import { ScheduleCompareView } from '@/components/analysis/ScheduleCompareView';
import { DcmaAuditView } from '@/components/analysis/DcmaAuditView';
import { TiaView } from '@/components/analysis/TiaView';
import { CalendarsView } from '@/components/settings/CalendarsView';
import { ShortcutsModal } from '@/components/common/ShortcutsModal';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ScheduleF9Modal } from '@/components/schedule/ScheduleF9Modal';
import { TaskInspectorModal } from '@/components/schedule/TaskInspectorModal';
import { SpreadsheetImportModal } from '@/components/schedule/SpreadsheetImportModal';
import { ResourceImportModal } from '@/components/resources/ResourceImportModal';
import { UnitsOfMeasureModal } from '@/components/resources/UnitsOfMeasureModal';
import { PasteOptionsModal } from '@/components/schedule/PasteOptionsModal';
import { QuickAssignModal } from '@/components/schedule/QuickAssignModal';
import { RenumberIdsModal } from '@/components/schedule/RenumberIdsModal';
import { FillDownModal } from '@/components/schedule/FillDownModal';
import { useUIStore } from '@/store/useUIStore';
import { useProjectStore } from '@/store/useProjectStore';
import { getDictionary } from '@/i18n';

export function App() {
  const {
    locale,
    activeView,
    initialized,
    shortcutsOpen,
    resetConfirmOpen,
    setShortcutsOpen,
    setResetConfirmOpen,
    setInspectorActivityId,
    setColumnChooserOpen,
    setPrintModalOpen,
    setActivityCodesModalOpen,
    setGroupFilterModalOpen,
    setScheduleF9Open,
    setGlobalChangeOpen,
    setSpreadsheetImportOpen,
    setResourceImportModalOpen,
    setUnitsOfMeasureModalOpen,
    setPasteModalTargetWbsId,
    setQuickAssignMode,
    setRenumberModalOpen,
    setFillDownModalOpen,
    toggleSidebarCollapsed,
    setClipboard,
    showToast,
    initPreferences,
  } = useUIStore();
  const { loading, error, bootstrap, undo, redo, resetToSeed, moveActivitiesToWbs } = useProjectStore();
  const t = getDictionary(locale);
  const isAr = locale === 'ar';

  useEffect(() => {
    void initPreferences().then(() => bootstrap());
  }, [initPreferences, bootstrap]);

  // Global keyboard shortcuts (Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z, Esc, ?)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        setInspectorActivityId(null);
        setColumnChooserOpen(false);
        setPrintModalOpen(false);
        setActivityCodesModalOpen(false);
        setGroupFilterModalOpen(false);
        setScheduleF9Open(false);
        setGlobalChangeOpen(false);
        setSpreadsheetImportOpen(false);
        setResourceImportModalOpen(false);
        setUnitsOfMeasureModalOpen(false);
        setPasteModalTargetWbsId(null);
        setQuickAssignMode(null);
        setRenumberModalOpen(false);
        setFillDownModalOpen(false);
        setShortcutsOpen(false);
        setResetConfirmOpen(false);
        return;
      }

      if (isEditing) return;

      if (e.key === 'F9') {
        e.preventDefault();
        setScheduleF9Open(true);
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen(!shortcutsOpen);
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      const lower = e.key.toLowerCase();
      if (lower === 'b' && !e.shiftKey) {
        e.preventDefault();
        toggleSidebarCollapsed();
        return;
      }
      if (lower === 'c' && !e.shiftKey && useUIStore.getState().activeView === 'schedule') {
        const ids = useUIStore.getState().selectedActivityIds;
        if (ids.length > 0) {
          e.preventDefault();
          setClipboard({ mode: 'copy', activityIds: [...ids] });
          showToast(
            isAr ? `تم نسخ ${ids.length} نشاط إلى الحافظة` : `Copied ${ids.length} activity(s) to clipboard`,
            'info',
          );
        }
      } else if (lower === 'x' && !e.shiftKey && useUIStore.getState().activeView === 'schedule') {
        const ids = useUIStore.getState().selectedActivityIds;
        if (ids.length > 0) {
          e.preventDefault();
          setClipboard({ mode: 'cut', activityIds: [...ids] });
          showToast(
            isAr ? `تم قص ${ids.length} نشاط للنقل` : `Cut ${ids.length} activity(s) ready to paste`,
            'info',
          );
        }
      } else if (lower === 'v' && !e.shiftKey && useUIStore.getState().activeView === 'schedule') {
        const uiState = useUIStore.getState();
        const projState = useProjectStore.getState();
        const clip = uiState.clipboard;
        if (!clip || clip.activityIds.length === 0) return;

        // Resolve target WBS from selected WBS row or selected activity's WBS
        const targetWbsId =
          uiState.selectedWbsId ??
          (uiState.selectedActivityId
            ? projState.activities.find((a) => a.id === uiState.selectedActivityId)?.wbsId
            : null) ??
          projState.wbsNodes.find((w) => w.parentId === null)?.id ??
          projState.wbsNodes[0]?.id ??
          null;

        if (!targetWbsId) return;
        e.preventDefault();
        if (clip.mode === 'cut') {
          void moveActivitiesToWbs(clip.activityIds, targetWbsId).then((count) => {
            if (count > 0) {
              showToast(
                isAr ? `تم نقل ${count} نشاط بنجاح` : `Moved ${count} activity(s) to target WBS`,
                'success',
              );
            }
            setClipboard(null);
          });
        } else {
          setPasteModalTargetWbsId(targetWbsId);
        }
      } else if (lower === 'e' && !e.shiftKey && useUIStore.getState().activeView === 'schedule') {
        const ids = useUIStore.getState().selectedActivityIds;
        if (ids.length >= 2) {
          e.preventDefault();
          setFillDownModalOpen(true);
        }
      } else if (lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        void undo().then((ok) => {
          if (ok) showToast(isAr ? 'تم التراجع عن آخر تعديل' : 'Undid last change', 'info');
        });
      } else if (lower === 'y' || (lower === 'z' && e.shiftKey)) {
        e.preventDefault();
        void redo().then((ok) => {
          if (ok) showToast(isAr ? 'تمت إعادة التعديل' : 'Redid change', 'info');
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo, moveActivitiesToWbs, showToast, isAr, shortcutsOpen, setShortcutsOpen, setResetConfirmOpen, setInspectorActivityId, setColumnChooserOpen, setPrintModalOpen, setActivityCodesModalOpen, setGroupFilterModalOpen, setScheduleF9Open, setGlobalChangeOpen, setSpreadsheetImportOpen, setResourceImportModalOpen, setUnitsOfMeasureModalOpen, setPasteModalTargetWbsId, setQuickAssignMode, setRenumberModalOpen, setFillDownModalOpen, toggleSidebarCollapsed, setClipboard]);

  if (!initialized || loading) {
    return (
      <div className="h-full flex items-center justify-center bg-app-canvas text-text-secondary">
        <div className="text-center space-y-2">
          <div className="mx-auto h-8 w-8 rounded-full border-2 border-brand border-t-transparent animate-spin" />
          <p className="text-sm font-medium">{t.app.loading}</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center bg-app-canvas p-6">
        <div className="max-w-md rounded-xl border border-critical/30 bg-critical-soft p-6 text-center space-y-2">
          <h2 className="text-base font-bold text-critical">IndexedDB Error</h2>
          <p className="text-sm text-text-secondary">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <AppShell>
      {activeView === 'schedule' && <ScheduleView />}
      {activeView === 'resources' && <ResourcesView />}
      {activeView === 'leveling' && <ResourceLevelingView />}
      {activeView === 'evm' && <EvmDashboard />}
      {activeView === 'dcma' && <DcmaAuditView />}
      {activeView === 'compare' && <ScheduleCompareView />}
      {activeView === 'tia' && <TiaView />}
      {activeView === 'calendars' && <CalendarsView />}
      {activeView === 'baselines' && <BaselinesView />}
      {activeView === 'io' && <ImportExportView />}

      <TaskInspectorModal />
      <SpreadsheetImportModal />
      <ResourceImportModal />
      <UnitsOfMeasureModal />
      <PasteOptionsModal />
      <QuickAssignModal />
      <RenumberIdsModal />
      <FillDownModal />
      <ScheduleF9Modal />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <ConfirmDialog
        open={resetConfirmOpen}
        danger
        title={t.ribbon.resetSeed}
        message={t.ribbon.resetConfirm}
        confirmLabel={t.common.confirm}
        cancelLabel={t.common.cancel}
        onCancel={() => setResetConfirmOpen(false)}
        onConfirm={() => {
          setResetConfirmOpen(false);
          void resetToSeed().then(() => showToast(t.app.seedLoaded, 'success'));
        }}
      />
    </AppShell>
  );
}

export default App;
