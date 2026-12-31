import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ClipboardPaste,
  Copy,
  FolderTree,
  Plus,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import {
  addEpsNode,
  buildEpsTree,
  cutPasteEpsNode,
  deleteEpsNode,
  moveEpsNode,
  updateEpsNode,
} from '@/engine/eps';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import type { EpsNode } from '@/types/eps';

interface EpsManagerModalProps {
  open: boolean;
  onClose: () => void;
}

type ClipboardState =
  | { mode: 'cut'; nodeId: string }
  | { mode: 'copy'; node: EpsNode }
  | null;

export function EpsManagerModal({ open, onClose }: EpsManagerModalProps) {
  const { locale, showToast } = useUIStore();
  const { epsNodes, projectSummaries, saveEpsNodes, moveProject } = useProjectStore();
  const isAr = locale === 'ar';

  const [draftNodes, setDraftNodes] = useState<EpsNode[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [clipboard, setClipboard] = useState<ClipboardState>(null);
  const [reassignedProjects, setReassignedProjects] = useState<Map<string, string>>(new Map());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraftNodes(epsNodes.map((n) => ({ ...n })));
    setSelectedId(epsNodes[0]?.id ?? '');
    setClipboard(null);
    setReassignedProjects(new Map());
  }, [open, epsNodes]);

  const rows = useMemo(() => {
    const adjustedSummaries = projectSummaries.map((p) => {
      const nextEps = reassignedProjects.get(p.id);
      return nextEps ? { ...p, epsId: nextEps } : p;
    });
    return buildEpsTree(draftNodes, adjustedSummaries).filter((r) => r.kind === 'eps');
  }, [draftNodes, projectSummaries, reassignedProjects]);

  const selectedNode = useMemo(
    () => draftNodes.find((n) => n.id === selectedId) ?? null,
    [draftNodes, selectedId],
  );

  if (!open) return null;

  const isRoot = selectedNode ? selectedNode.parentId === null : false;

  const handleAdd = () => {
    const parentId = selectedNode?.id ?? draftNodes[0]?.id ?? null;
    const { nextNodes, created } = addEpsNode(draftNodes, parentId, {
      code: `EPS-${draftNodes.length + 1}`,
      name: `New EPS ${draftNodes.length + 1}`,
      nameAr: `مجلد ${draftNodes.length + 1}`,
    });
    setDraftNodes(nextNodes);
    setSelectedId(created.id);
  };

  const handleDelete = () => {
    if (!selectedNode) return;
    const currentSummaries = projectSummaries.map((p) => {
      const nextEps = reassignedProjects.get(p.id);
      return nextEps ? { ...p, epsId: nextEps } : p;
    });
    const res = deleteEpsNode(draftNodes, currentSummaries, selectedNode.id);
    if (!res.ok) {
      showToast(isAr ? 'لا يمكن حذف عقدة الجذر الرئيسية.' : res.reason, 'error');
      return;
    }
    const nextMap = new Map(reassignedProjects);
    for (const p of res.reassignedProjects) {
      const orig = projectSummaries.find((o) => o.id === p.id);
      if (orig && orig.epsId !== p.epsId) nextMap.set(p.id, p.epsId);
    }
    setDraftNodes(res.nextNodes);
    setReassignedProjects(nextMap);
    if (clipboard?.mode === 'cut' && clipboard.nodeId === selectedNode.id) {
      setClipboard(null);
    }
    setSelectedId(res.nextNodes[0]?.id ?? '');
  };

  const handleCut = () => {
    if (!selectedNode) return;
    if (selectedNode.parentId === null) {
      showToast(
        isAr ? 'لا يمكن قص عقدة الجذر الرئيسية.' : 'Cannot cut the root EPS node.',
        'error',
      );
      return;
    }
    setClipboard({ mode: 'cut', nodeId: selectedNode.id });
    showToast(
      isAr ? `تم قص "${selectedNode.code}" — اختر الوجهة واضغط لصق` : `Cut "${selectedNode.code}" — select destination and Paste`,
      'info',
    );
  };

  const handleCopy = () => {
    if (!selectedNode) return;
    setClipboard({ mode: 'copy', node: { ...selectedNode } });
    showToast(
      isAr ? `تم نسخ "${selectedNode.code}"` : `Copied "${selectedNode.code}"`,
      'info',
    );
  };

  const handlePaste = () => {
    if (!clipboard || !selectedNode) return;
    if (clipboard.mode === 'cut') {
      const res = cutPasteEpsNode(draftNodes, clipboard.nodeId, selectedNode.id);
      if (!res.ok) {
        showToast(res.reason, 'error');
        return;
      }
      setDraftNodes(res.nextNodes);
      setSelectedId(clipboard.nodeId);
      setClipboard(null);
      return;
    }
    const existingCodes = new Set(draftNodes.map((n) => n.code.toUpperCase()));
    let nextCode = `${clipboard.node.code}-C`;
    let i = 2;
    while (existingCodes.has(nextCode.toUpperCase())) {
      nextCode = `${clipboard.node.code}-C${i++}`;
    }
    const { nextNodes, created } = addEpsNode(draftNodes, selectedNode.id, {
      code: nextCode,
      name: `${clipboard.node.name} (Copy)`,
      nameAr: `${clipboard.node.nameAr ?? clipboard.node.name} (نسخة)`,
      responsibleManager: clipboard.node.responsibleManager,
    });
    setDraftNodes(nextNodes);
    setSelectedId(created.id);
  };

  const handleMove = (dir: 'up' | 'down' | 'indent' | 'outdent') => {
    if (!selectedNode) return;
    setDraftNodes(moveEpsNode(draftNodes, selectedNode.id, dir));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveEpsNodes(draftNodes);
      for (const [projId, targetEpsId] of reassignedProjects.entries()) {
        await moveProject(projId, targetEpsId);
      }
      showToast(
        isAr ? 'تم حفظ هيكل المشاريع (EPS) بنجاح' : 'EPS structure saved successfully',
        'success',
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
      data-testid="eps-manager-modal"
    >
      <div
        className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-app-border bg-app-surface-alt flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 font-bold text-sm text-text-primary">
            <FolderTree className="h-4 w-4 text-brand" />
            <span>{isAr ? 'إدارة هيكل المشاريع (Enterprise Project Structure)' : 'Enterprise Project Structure (Manage EPS)'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-app-border text-text-muted cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-3 p-4 overflow-hidden">
          {/* Tree Table */}
          <div className="flex-1 min-w-0 flex flex-col gap-3 min-h-0">
            <div className="flex-1 min-h-[200px] overflow-auto rounded-lg border border-app-border bg-app-canvas/40">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
                  <tr>
                    <th className="py-2 px-3 text-start">{isAr ? 'رمز EPS' : 'EPS ID'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'اسم EPS' : 'EPS Name'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'المدير المسؤول' : 'Responsible Mgr'}</th>
                    <th className="py-2 px-2 text-center">{isAr ? 'المشاريع' : 'Projs'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-app-border">
                  {rows.map((r) => {
                    const isSel = r.node.id === selectedId;
                    const isCut = clipboard?.mode === 'cut' && clipboard.nodeId === r.node.id;
                    return (
                      <tr
                        key={r.node.id}
                        data-testid={`eps-mgr-row-${r.node.code}`}
                        onClick={() => setSelectedId(r.node.id)}
                        className={`cursor-pointer transition-colors ${
                          isSel
                            ? 'bg-brand-soft text-text-primary'
                            : 'hover:bg-app-surface-alt/70'
                        } ${isCut ? 'opacity-50' : ''}`}
                      >
                        <td className="py-1.5 px-3 font-mono font-semibold whitespace-nowrap">
                          <span style={{ paddingInlineStart: `${r.depth * 16}px` }} className="inline-flex items-center gap-1.5">
                            <FolderTree className="h-3.5 w-3.5 text-brand shrink-0" />
                            <span>{r.node.code}</span>
                          </span>
                        </td>
                        <td className="py-1.5 px-3 truncate max-w-[200px]">
                          {isAr ? (r.node.nameAr || r.node.name) : r.node.name}
                        </td>
                        <td className="py-1.5 px-3 text-text-muted truncate max-w-[140px]">
                          {r.node.responsibleManager || '—'}
                        </td>
                        <td className="py-1.5 px-2 text-center font-mono text-text-muted">
                          {r.projectCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Inline Editor for Selected Node */}
            {selectedNode && (
              <div className="rounded-lg border border-app-border bg-app-surface-alt/60 p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 shrink-0">
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-text-secondary">{isAr ? 'رمز EPS (ID)' : 'EPS ID'}</span>
                  <input
                    dir="ltr"
                    value={selectedNode.code}
                    data-testid="eps-edit-code"
                    onChange={(e) =>
                      setDraftNodes(updateEpsNode(draftNodes, selectedNode.id, { code: e.target.value }))
                    }
                    className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-text-secondary">{isAr ? 'المدير المسؤول' : 'Responsible Manager'}</span>
                  <input
                    value={selectedNode.responsibleManager ?? ''}
                    onChange={(e) =>
                      setDraftNodes(
                        updateEpsNode(draftNodes, selectedNode.id, {
                          responsibleManager: e.target.value,
                        }),
                      )
                    }
                    className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-text-secondary">{isAr ? 'الاسم (English)' : 'EPS Name (EN)'}</span>
                  <input
                    value={selectedNode.name}
                    data-testid="eps-edit-name"
                    onChange={(e) =>
                      setDraftNodes(updateEpsNode(draftNodes, selectedNode.id, { name: e.target.value }))
                    }
                    className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-text-secondary">{isAr ? 'الاسم (بالعربية)' : 'EPS Name (AR)'}</span>
                  <input
                    value={selectedNode.nameAr ?? ''}
                    onChange={(e) =>
                      setDraftNodes(updateEpsNode(draftNodes, selectedNode.id, { nameAr: e.target.value }))
                    }
                    className="w-full h-8 px-2.5 rounded border border-app-border-strong bg-app-surface"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Right/End P6 Action Button Stack */}
          <div className="w-full md:w-32 shrink-0 flex md:flex-col flex-wrap gap-1.5">
            <button
              type="button"
              data-testid="eps-add-btn"
              onClick={handleAdd}
              className="h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded border border-app-border-strong bg-app-surface-alt hover:bg-brand hover:text-white font-semibold cursor-pointer transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isAr ? 'إضافة' : 'Add'}</span>
            </button>
            <button
              type="button"
              data-testid="eps-delete-btn"
              disabled={!selectedNode || isRoot}
              onClick={handleDelete}
              className="h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded border border-critical/30 text-critical hover:bg-critical-soft font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{isAr ? 'حذف' : 'Delete'}</span>
            </button>

            <div className="hidden md:block h-px bg-app-border my-1" />

            <button
              type="button"
              data-testid="eps-cut-btn"
              disabled={!selectedNode || isRoot}
              onClick={handleCut}
              className="h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded border border-app-border-strong bg-app-surface-alt hover:border-brand font-semibold cursor-pointer disabled:opacity-40"
            >
              <Scissors className="h-3.5 w-3.5" />
              <span>{isAr ? 'قص' : 'Cut'}</span>
            </button>
            <button
              type="button"
              data-testid="eps-copy-btn"
              disabled={!selectedNode}
              onClick={handleCopy}
              className="h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded border border-app-border-strong bg-app-surface-alt hover:border-brand font-semibold cursor-pointer disabled:opacity-40"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{isAr ? 'نسخ' : 'Copy'}</span>
            </button>
            <button
              type="button"
              data-testid="eps-paste-btn"
              disabled={!clipboard || !selectedNode}
              onClick={handlePaste}
              className="h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded border border-brand/40 bg-brand-soft text-brand hover:bg-brand hover:text-white font-semibold cursor-pointer disabled:opacity-40"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span>{isAr ? 'لصق' : 'Paste'}</span>
            </button>

            <div className="hidden md:block h-px bg-app-border my-1" />

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="eps-move-up"
                title={isAr ? 'تحريك لأعلى' : 'Move Up'}
                disabled={!selectedNode}
                onClick={() => handleMove('up')}
                className="h-8 inline-flex items-center justify-center rounded border border-app-border-strong bg-app-surface-alt hover:border-brand cursor-pointer disabled:opacity-40"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-testid="eps-move-down"
                title={isAr ? 'تحريك لأسفل' : 'Move Down'}
                disabled={!selectedNode}
                onClick={() => handleMove('down')}
                className="h-8 inline-flex items-center justify-center rounded border border-app-border-strong bg-app-surface-alt hover:border-brand cursor-pointer disabled:opacity-40"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-testid="eps-move-outdent"
                title={isAr ? 'إنقاص المستوى (Outdent)' : 'Outdent'}
                disabled={!selectedNode}
                onClick={() => handleMove('outdent')}
                className="h-8 inline-flex items-center justify-center rounded border border-app-border-strong bg-app-surface-alt hover:border-brand cursor-pointer disabled:opacity-40"
              >
                {isAr ? <ArrowRight className="h-3.5 w-3.5" /> : <ArrowLeft className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                data-testid="eps-move-indent"
                title={isAr ? 'زيادة المستوى (Indent)' : 'Indent'}
                disabled={!selectedNode}
                onClick={() => handleMove('indent')}
                className="h-8 inline-flex items-center justify-center rounded border border-app-border-strong bg-app-surface-alt hover:border-brand cursor-pointer disabled:opacity-40"
              >
                {isAr ? <ArrowLeft className="h-3.5 w-3.5" /> : <ArrowRight className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-app-border bg-app-surface-alt flex items-center justify-between shrink-0">
          <span className="text-[11px] text-text-muted">
            {isAr
              ? `${draftNodes.length} عقدة EPS${clipboard ? ` · في الحافظة: ${clipboard.mode === 'cut' ? 'قص' : 'نسخ'}` : ''}`
              : `${draftNodes.length} EPS node(s)${clipboard ? ` · Clipboard: ${clipboard.mode}` : ''}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-md border border-app-border-strong bg-app-surface font-semibold cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              data-testid="eps-save-btn"
              disabled={saving}
              onClick={() => void handleSave()}
              className="h-8 px-4 rounded-md bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer disabled:opacity-40"
            >
              {saving ? '...' : isAr ? 'حفظ التغييرات' : 'Save EPS'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}