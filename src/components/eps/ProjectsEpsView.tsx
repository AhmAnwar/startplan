import { useMemo, useState } from 'react';
import {
  Briefcase,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FolderInput,
  FolderKanban,
  FolderOpen,
  FolderTree,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import {
  DEFAULT_GENERAL_EPS_ID,
  buildEpsTree,
  exportEpsPortfolioJson,
  importEpsPortfolioJson,
} from '@/engine/eps';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { downloadTextFile } from '@/utils/download';
import { EpsManagerModal } from './EpsManagerModal';

const CURRENCIES = ['EGP', 'USD', 'SAR', 'AED', 'EUR', 'GBP'];

export function ProjectsEpsView() {
  const { locale, showToast, setActiveView } = useUIStore();
  const {
    epsNodes,
    projectSummaries,
    project: activeProject,
    openProject,
    createNewProject,
    duplicateProject,
    renameProject,
    moveProject,
    deleteProject,
    getAllProjectRecords,
    restoreEpsPortfolio,
  } = useProjectStore();
  const isAr = locale === 'ar';

  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(activeProject?.id ?? null);
  const [selectedEpsId, setSelectedEpsId] = useState<string>(DEFAULT_GENERAL_EPS_ID);
  const [search, setSearch] = useState('');
  const [epsModalOpen, setEpsModalOpen] = useState(false);

  const [newProjOpen, setNewProjOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newNameAr, setNewNameAr] = useState('');
  const [newStart, setNewStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [newCurrency, setNewCurrency] = useState('EGP');
  const [newEpsId, setNewEpsId] = useState(DEFAULT_GENERAL_EPS_ID);

  const [moveTargetId, setMoveTargetId] = useState<string | null>(null);
  const [moveDestEpsId, setMoveDestEpsId] = useState(DEFAULT_GENERAL_EPS_ID);

  const [editTargetId, setEditTargetId] = useState<string | null>(null);
  const [editCode, setEditCode] = useState('');
  const [editName, setEditName] = useState('');
  const [editNameAr, setEditNameAr] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const treeRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return buildEpsTree(epsNodes, projectSummaries, collapsedIds);
    const filteredProjects = projectSummaries.filter(
      (p) =>
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.nameAr ?? '').toLowerCase().includes(q),
    );
    return buildEpsTree(epsNodes, filteredProjects, new Set());
  }, [epsNodes, projectSummaries, collapsedIds, search]);

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleOpen = async (projectId: string) => {
    const ok = await openProject(projectId);
    if (ok) {
      setActiveView('schedule');
      showToast(isAr ? 'تم فتح المشروع' : 'Opened project', 'success');
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEps = epsNodes.some((n) => n.id === newEpsId)
      ? newEpsId
      : (epsNodes[0]?.id ?? DEFAULT_GENERAL_EPS_ID);
    const rec = await createNewProject(targetEps, {
      code: newCode.trim() || `PRJ-${projectSummaries.length + 1}`,
      name: newName.trim() || `New Project ${projectSummaries.length + 1}`,
      nameAr: newNameAr.trim() || newName.trim() || `مشروع جديد ${projectSummaries.length + 1}`,
      startDate: newStart || new Date().toISOString().slice(0, 10),
      baseCurrency: newCurrency,
    });
    setNewProjOpen(false);
    setNewCode('');
    setNewName('');
    setNewNameAr('');
    setSelectedProjectId(rec.id);
    setActiveView('schedule');
    showToast(isAr ? `تم إنشاء المشروع ${rec.code}` : `Created project ${rec.code}`, 'success');
  };

  const handleDuplicate = async (projectId: string) => {
    const dup = await duplicateProject(projectId);
    if (dup) {
      setSelectedProjectId(dup.id);
      showToast(isAr ? `تم نسخ المشروع كـ ${dup.code}` : `Duplicated as ${dup.code}`, 'success');
    }
  };

  const openEditModal = (proj: typeof projectSummaries[number]) => {
    setEditTargetId(proj.id);
    setEditCode(proj.code);
    setEditName(proj.name);
    setEditNameAr(proj.nameAr ?? proj.name);
    setEditError(null);
  };

  const handleSaveEditProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTargetId) return;
    const res = await renameProject(editTargetId, {
      code: editCode,
      name: editName,
      nameAr: editNameAr,
    });
    if (!res.ok) {
      setEditError(res.error ?? (isAr ? 'تعذر حفظ التعديل' : 'Failed to update project'));
      return;
    }
    setEditTargetId(null);
    setEditError(null);
    showToast(
      isAr ? `تم تحديث رمز واسم المشروع (${editCode.trim()})` : `Updated project ID to ${editCode.trim()}`,
      'success',
    );
  };

  const handleConfirmMove = async () => {
    if (!moveTargetId) return;
    await moveProject(moveTargetId, moveDestEpsId);
    setMoveTargetId(null);
    showToast(isAr ? 'تم نقل المشروع إلى المجلد المحدد' : 'Project moved to EPS node', 'success');
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargetId) return;
    const res = await deleteProject(deleteTargetId);
    setDeleteTargetId(null);
    if (!res.ok) {
      showToast(
        isAr ? 'لا يمكن حذف آخر مشروع متبقٍ في المحفظة.' : res.reason ?? 'Delete failed',
        'error',
      );
      return;
    }
    showToast(isAr ? 'تم حذف المشروع' : 'Project deleted', 'info');
  };

  const handleExportPortfolio = async () => {
    const recs = await getAllProjectRecords();
    const json = exportEpsPortfolioJson(epsNodes, recs);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`StartPlan-EPS-Portfolio-${stamp}.json`, json, 'application/json;charset=utf-8');
    showToast(
      isAr ? `تم تصدير محفظة EPS (${recs.length} مشروع)` : `Exported EPS portfolio (${recs.length} projects)`,
      'success',
    );
  };

  const handleRestorePortfolio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const text = await file.text();
      const res = importEpsPortfolioJson(text);
      if (!res.ok) {
        showToast(res.error, 'error');
        return;
      }
      await restoreEpsPortfolio(res.portfolio.epsNodes, res.portfolio.projectRecords);
      showToast(
        isAr
          ? `تمت استعادة المحفظة (${res.portfolio.projectRecords.length} مشروع)`
          : `Restored EPS portfolio (${res.portfolio.projectRecords.length} projects)`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Restore failed', 'error');
    }
  };

  const deleteTargetProj = projectSummaries.find((p) => p.id === deleteTargetId);
  const moveTargetProj = projectSummaries.find((p) => p.id === moveTargetId);
  const selectedProj = projectSummaries.find((p) => p.id === selectedProjectId);

  return (
    <div className="h-full flex flex-col overflow-hidden p-5 gap-4" data-testid="projects-eps-view">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <FolderKanban className="h-5 w-5 text-brand" />
            <span>{isAr ? 'محفظة المشاريع وهيكل المؤسسة (EPS)' : 'Projects Portfolio (EPS)'}</span>
          </h1>
          <p className="text-xs text-text-muted mt-0.5">
            {isAr
              ? 'إدارة مشاريع متعددة مع عزل كامل لكل مشروع في IndexedDB ومقارنة أو ربط خط الأساس عبر المحفظة.'
              : 'Manage multiple isolated projects in IndexedDB with hierarchical EPS rollups, quick switching & portfolio comparison.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            data-testid="eps-open-selected-btn"
            disabled={!selectedProj}
            onClick={() => selectedProj && void handleOpen(selectedProj.id)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer disabled:opacity-40"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{isAr ? 'فتح المشروع' : 'Open Project'}</span>
          </button>
          <button
            type="button"
            data-testid="eps-new-project-btn"
            onClick={() => {
              setNewEpsId(
                epsNodes.some((n) => n.id === selectedEpsId)
                  ? selectedEpsId
                  : (epsNodes[0]?.id ?? DEFAULT_GENERAL_EPS_ID),
              );
              setNewProjOpen(true);
            }}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-brand/40 bg-brand-soft text-brand hover:bg-brand hover:text-white font-semibold cursor-pointer transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isAr ? 'مشروع جديد' : 'New Project'}</span>
          </button>
          <button
            type="button"
            data-testid="eps-manage-btn"
            onClick={() => setEpsModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-app-border-strong bg-app-surface hover:bg-app-surface-alt font-semibold cursor-pointer"
          >
            <FolderTree className="h-3.5 w-3.5 text-brand" />
            <span>{isAr ? 'إدارة EPS...' : 'Manage EPS...'}</span>
          </button>
          <button
            type="button"
            data-testid="eps-import-jump-btn"
            onClick={() => setActiveView('io')}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-app-border-strong bg-app-surface hover:bg-app-surface-alt font-semibold cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5 text-positive" />
            <span>{isAr ? 'استيراد .XER / .XML / JSON' : 'Import .XER / .XML'}</span>
          </button>
          <button
            type="button"
            data-testid="eps-export-portfolio-btn"
            onClick={() => void handleExportPortfolio()}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface hover:bg-app-surface-alt font-semibold cursor-pointer"
            title={isAr ? 'تصدير كل المحفظة بصيغة JSON' : 'Export full EPS Portfolio (.json)'}
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">{isAr ? 'تصدير المحفظة' : 'Export EPS'}</span>
          </button>
          <label
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface hover:bg-app-surface-alt font-semibold cursor-pointer"
            title={isAr ? 'استعادة محفظة EPS من ملف JSON' : 'Restore EPS Portfolio (.json)'}
          >
            <Upload className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">{isAr ? 'استعادة المحفظة' : 'Restore EPS'}</span>
            <input
              type="file"
              accept=".json"
              onChange={(e) => void handleRestorePortfolio(e)}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Search + Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-xs text-text-muted">
          <span className="px-2 py-1 rounded-md bg-app-surface border border-app-border font-mono">
            {epsNodes.length} EPS
          </span>
          <span className="px-2 py-1 rounded-md bg-app-surface border border-app-border font-mono">
            {projectSummaries.length} {isAr ? 'مشروع' : 'projects'}
          </span>
          {activeProject && (
            <span className="px-2 py-1 rounded-md bg-brand-soft text-brand border border-brand/20 font-medium truncate max-w-[300px]">
              {isAr ? 'المفتوح حالياً:' : 'Open:'}{' '}
              <span className="font-mono font-bold">{activeProject.code}</span>
            </span>
          )}
        </div>
        <label className="relative">
          <Search className="h-3.5 w-3.5 text-text-muted absolute start-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isAr ? 'بحث في المشاريع...' : 'Search projects...'}
            className="h-8 ps-8 pe-3 rounded-md border border-app-border-strong bg-app-surface text-xs w-56 focus:outline-none focus:ring-2 focus:ring-brand"
          />
        </label>
      </div>

      {/* Hierarchical EPS Tree Table */}
      <div className="flex-1 min-h-0 rounded-xl border border-app-border bg-app-surface overflow-auto">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-10 bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
            <tr>
              <th className="py-2.5 px-3 text-start">{isAr ? 'الرمز (EPS / Project ID)' : 'EPS / Project ID'}</th>
              <th className="py-2.5 px-3 text-start">{isAr ? 'الاسم' : 'Name'}</th>
              <th className="py-2.5 px-2 text-center">{isAr ? 'البداية' : 'Start'}</th>
              <th className="py-2.5 px-2 text-center">{isAr ? 'النهاية' : 'Finish'}</th>
              <th className="py-2.5 px-2 text-center">{isAr ? 'تاريخ البيانات' : 'Data Date'}</th>
              <th className="py-2.5 px-2 text-center">{isAr ? 'الأنشطة' : 'Activities'}</th>
              <th className="py-2.5 px-3 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-app-border">
            {treeRows.map((row) => {
              if (row.kind === 'eps') {
                const isCollapsed = collapsedIds.has(row.node.id);
                const isSel = selectedEpsId === row.node.id && !selectedProjectId;
                return (
                  <tr
                    key={`eps-${row.node.id}`}
                    data-testid={`eps-row-${row.node.code}`}
                    onClick={() => {
                      setSelectedEpsId(row.node.id);
                      setSelectedProjectId(null);
                    }}
                    className={`cursor-pointer font-semibold transition-colors ${
                      isSel
                        ? 'bg-brand-soft/60'
                        : 'bg-app-surface-alt/55 hover:bg-app-surface-alt'
                    }`}
                  >
                    <td className="py-2 px-3 whitespace-nowrap font-mono">
                      <span
                        style={{ paddingInlineStart: `${row.depth * 18}px` }}
                        className="inline-flex items-center gap-1.5"
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCollapse(row.node.id);
                          }}
                          className="p-0.5 rounded hover:bg-app-border text-text-muted cursor-pointer"
                        >
                          {row.hasChildren ? (
                            isCollapsed ? (
                              <ChevronRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )
                          ) : (
                            <span className="inline-block w-3.5" />
                          )}
                        </button>
                        <FolderTree className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                        <span>{row.node.code}</span>
                      </span>
                    </td>
                    <td className="py-2 px-3 text-text-primary">
                      {isAr ? (row.node.nameAr || row.node.name) : row.node.name}
                      <span className="ms-2 text-[10px] font-normal text-text-muted">
                        ({row.projectCount})
                      </span>
                    </td>
                    <td className="py-2 px-2 text-center font-mono text-text-muted" dir="ltr">
                      {row.startDate || '—'}
                    </td>
                    <td className="py-2 px-2 text-center font-mono text-text-muted" dir="ltr">
                      {row.finishDate || '—'}
                    </td>
                    <td className="py-2 px-2 text-center font-mono text-text-muted">—</td>
                    <td className="py-2 px-2 text-center font-mono text-text-primary">
                      {row.activityCount}
                    </td>
                    <td className="py-2 px-3 text-end text-[11px] font-normal text-text-muted">
                      {row.node.responsibleManager || ''}
                    </td>
                  </tr>
                );
              }

              const p = row.project;
              const isOpen = activeProject?.id === p.id;
              const isSel = selectedProjectId === p.id;
              return (
                <tr
                  key={`proj-${p.id}`}
                  data-testid={`eps-project-row-${p.code}`}
                  onClick={() => {
                    setSelectedProjectId(p.id);
                    setSelectedEpsId(p.epsId);
                  }}
                  onDoubleClick={() => void handleOpen(p.id)}
                  className={`cursor-pointer transition-colors ${
                    isSel
                      ? 'bg-brand-soft text-text-primary'
                      : 'hover:bg-app-surface-alt/60'
                  }`}
                >
                  <td className="py-2 px-3 whitespace-nowrap font-mono font-semibold">
                    <span
                      style={{ paddingInlineStart: `${row.depth * 18 + 20}px` }}
                      className="inline-flex items-center gap-1.5"
                    >
                      <Briefcase className="h-3.5 w-3.5 text-brand shrink-0" />
                      <span dir="ltr">{p.code}</span>
                      {isOpen && (
                        <span className="px-1.5 py-0.5 rounded bg-positive/15 text-positive text-[10px] font-sans font-semibold">
                          {isAr ? 'مفتوح' : 'Open'}
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="py-2 px-3 max-w-[320px] truncate">
                    {isAr ? (p.nameAr || p.name) : p.name}
                  </td>
                  <td className="py-2 px-2 text-center font-mono text-text-secondary" dir="ltr">
                    {p.startDate || '—'}
                  </td>
                  <td className="py-2 px-2 text-center font-mono text-text-secondary" dir="ltr">
                    {p.finishDate || '—'}
                  </td>
                  <td className="py-2 px-2 text-center font-mono text-text-muted" dir="ltr">
                    {p.dataDate || '—'}
                  </td>
                  <td className="py-2 px-2 text-center font-mono font-semibold">
                    {p.activityCount}
                  </td>
                  <td className="py-2 px-3 text-end whitespace-nowrap">
                    <div
                      className="inline-flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        title={isAr ? 'فتح' : 'Open'}
                        onClick={() => void handleOpen(p.id)}
                        className="h-6 px-2 rounded bg-brand-soft text-brand hover:bg-brand hover:text-white text-[11px] font-semibold cursor-pointer"
                      >
                        {isAr ? 'فتح' : 'Open'}
                      </button>
                      <button
                        type="button"
                        title={isAr ? 'تعديل رمز واسم المشروع' : 'Edit Project ID & Name'}
                        data-testid={`eps-edit-${p.code}`}
                        onClick={() => openEditModal(p)}
                        className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border hover:border-brand text-text-secondary cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title={isAr ? 'نسخ المشروع' : 'Duplicate'}
                        data-testid={`eps-dup-${p.code}`}
                        onClick={() => void handleDuplicate(p.id)}
                        className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border hover:border-brand text-text-secondary cursor-pointer"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title={isAr ? 'نقل إلى EPS' : 'Move to EPS'}
                        data-testid={`eps-move-${p.code}`}
                        onClick={() => {
                          setMoveTargetId(p.id);
                          setMoveDestEpsId(p.epsId);
                        }}
                        className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border hover:border-brand text-text-secondary cursor-pointer"
                      >
                        <FolderInput className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title={isAr ? 'حذف المشروع' : 'Delete'}
                        disabled={projectSummaries.length <= 1}
                        data-testid={`eps-del-${p.code}`}
                        onClick={() => setDeleteTargetId(p.id)}
                        className="h-6 w-6 inline-flex items-center justify-center rounded border border-app-border hover:border-critical text-text-muted hover:text-critical cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Manage EPS Modal */}
      <EpsManagerModal open={epsModalOpen} onClose={() => setEpsModalOpen(false)} />

      {/* New Project Modal */}
      {newProjOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          onClick={() => setNewProjOpen(false)}
        >
          <form
            onSubmit={handleCreateProject}
            onClick={(e) => e.stopPropagation()}
            data-testid="new-project-modal"
            className="w-full max-w-md rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden text-xs"
          >
            <div className="px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between">
              <div className="font-bold text-sm text-text-primary flex items-center gap-2">
                <Plus className="h-4 w-4 text-brand" />
                <span>{isAr ? 'إنشاء مشروع جديد' : 'Create New Project'}</span>
              </div>
              <button
                type="button"
                onClick={() => setNewProjOpen(false)}
                className="p-1 rounded hover:bg-app-border cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">{isAr ? 'مجلد EPS' : 'EPS Node'}</span>
                <select
                  value={newEpsId}
                  onChange={(e) => setNewEpsId(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt"
                >
                  {epsNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.code} — {isAr ? (n.nameAr || n.name) : n.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">{isAr ? 'رمز المشروع (ID)' : 'Project ID'}</span>
                <input
                  dir="ltr"
                  required
                  value={newCode}
                  data-testid="new-proj-code"
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder={`PRJ-${projectSummaries.length + 1}`}
                  className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">{isAr ? 'اسم المشروع (EN)' : 'Project Name (EN)'}</span>
                <input
                  required
                  value={newName}
                  data-testid="new-proj-name"
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Tower B Construction"
                  className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">{isAr ? 'الاسم بالعربية' : 'Arabic Name'}</span>
                <input
                  value={newNameAr}
                  onChange={(e) => setNewNameAr(e.target.value)}
                  placeholder="إنشاء برج ب"
                  className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="font-semibold text-text-secondary">{isAr ? 'تاريخ البداية' : 'Start Date'}</span>
                  <input
                    type="date"
                    dir="ltr"
                    value={newStart}
                    onChange={(e) => setNewStart(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-text-secondary">{isAr ? 'العملة الأساسية' : 'Base Currency'}</span>
                  <select
                    value={newCurrency}
                    onChange={(e) => setNewCurrency(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt font-mono"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewProjOpen(false)}
                  className="h-8 px-3.5 rounded-md border border-app-border-strong bg-app-surface-alt font-semibold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  data-testid="new-proj-submit"
                  className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
                >
                  {isAr ? 'إنشاء وفتح' : 'Create & Open'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Edit Project ID & Name Modal */}
      {editTargetId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          onClick={() => setEditTargetId(null)}
        >
          <form
            onSubmit={(e) => void handleSaveEditProject(e)}
            onClick={(e) => e.stopPropagation()}
            data-testid="edit-project-modal"
            className="w-full max-w-md rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden text-xs"
          >
            <div className="px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between">
              <div className="font-bold text-sm text-text-primary flex items-center gap-2">
                <Pencil className="h-4 w-4 text-brand" />
                <span>{isAr ? 'تعديل رمز واسم المشروع' : 'Edit Project ID & Name'}</span>
              </div>
              <button
                type="button"
                onClick={() => setEditTargetId(null)}
                className="p-1 rounded hover:bg-app-border cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">
                  {isAr ? 'رمز المشروع (Project ID / proj_short_name)' : 'Project ID (proj_short_name)'}
                </span>
                <input
                  dir="ltr"
                  required
                  maxLength={40}
                  value={editCode}
                  data-testid="edit-proj-code"
                  onChange={(e) => {
                    setEditCode(e.target.value);
                    setEditError(null);
                  }}
                  className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt font-mono focus:outline-none focus:border-brand"
                />
                <span className="text-[10.5px] text-text-muted">
                  {isAr
                    ? 'يُستخدم كـ proj_short_name عند التصدير إلى Primavera P6 (الحد الأقصى 40 حرفاً).'
                    : 'Used as proj_short_name when exporting to Primavera P6 (max 40 chars).'}
                </span>
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">
                  {isAr ? 'اسم المشروع (EN)' : 'Project Name (EN)'}
                </span>
                <input
                  required
                  value={editName}
                  data-testid="edit-proj-name"
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt focus:outline-none focus:border-brand"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-text-secondary">
                  {isAr ? 'الاسم بالعربية' : 'Arabic Name'}
                </span>
                <input
                  value={editNameAr}
                  onChange={(e) => setEditNameAr(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-app-border-strong bg-app-surface-alt focus:outline-none focus:border-brand"
                />
              </label>
              {editError && (
                <p data-testid="edit-proj-error" className="text-[11px] font-medium text-critical">
                  {editError}
                </p>
              )}
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditTargetId(null)}
                  className="h-8 px-3.5 rounded-md border border-app-border-strong bg-app-surface-alt font-semibold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  data-testid="edit-proj-save"
                  className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
                >
                  {isAr ? 'حفظ التغييرات' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Move Project Modal */}
      {moveTargetId && moveTargetProj && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          onClick={() => setMoveTargetId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-app-border-strong bg-app-surface shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="font-bold text-sm text-text-primary flex items-center gap-2">
              <FolderInput className="h-4 w-4 text-brand" />
              <span>{isAr ? 'نقل المشروع إلى EPS' : 'Move Project to EPS'}</span>
            </div>
            <p className="text-text-muted">
              <span className="font-mono font-bold text-text-primary">{moveTargetProj.code}</span> —{' '}
              {isAr ? (moveTargetProj.nameAr || moveTargetProj.name) : moveTargetProj.name}
            </p>
            <select
              value={moveDestEpsId}
              onChange={(e) => setMoveDestEpsId(e.target.value)}
              className="w-full h-9 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt"
            >
              {epsNodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.code} — {isAr ? (n.nameAr || n.name) : n.name}
                </option>
              ))}
            </select>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setMoveTargetId(null)}
                className="h-8 px-3 rounded-md border border-app-border-strong bg-app-surface-alt font-semibold cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmMove()}
                className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
              >
                {isAr ? 'نقل' : 'Move'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Project Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTargetId)}
        danger
        title={isAr ? 'حذف المشروع من المحفظة' : 'Delete Project'}
        message={
          isAr
            ? `هل أنت متأكد من حذف المشروع "${deleteTargetProj?.code ?? ''}" نهائياً من قاعدة البيانات المحلية؟`
            : `Permanently delete project "${deleteTargetProj?.code ?? ''}" from IndexedDB?`
        }
        confirmLabel={isAr ? 'حذف نهائي' : 'Delete'}
        cancelLabel={isAr ? 'إلغاء' : 'Cancel'}
        onCancel={() => setDeleteTargetId(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}