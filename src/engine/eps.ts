/**
 * Pure Enterprise Project Structure (EPS) Engine (StartPlan v5.0).
 *
 * Handles:
 * - Default EPS seed (EPS root -> GENERAL)
 * - Cycle-safe tree building & date/activity rollups
 * - Add / Update / Delete (with root & child safety guards)
 * - Move (up / down / indent / outdent) with strict cycle prevention
 * - Cut / Paste EPS subtrees
 * - Move & Deep-Duplicate ProjectRecords with full ID isolation (zero cross-project collisions)
 * - Portfolio JSON export/import validation
 *
 * Zero React / Dexie / DOM imports.
 */

import type { EpsNode, EpsPortfolioBackup, EpsTreeRow, ProjectRecord, ProjectSummary } from '@/types/eps';
import type { ProjectBundle } from '@/types/io';

export const DEFAULT_ROOT_EPS_ID = 'eps-root';
export const DEFAULT_GENERAL_EPS_ID = 'eps-general';

export function createDefaultEpsNodes(): EpsNode[] {
  return [
    {
      id: DEFAULT_ROOT_EPS_ID,
      code: 'EPS',
      name: 'Enterprise Portfolio',
      nameAr: 'محفظة المشاريع',
      parentId: null,
      order: 10,
      responsibleManager: 'PMO Director',
    },
    {
      id: DEFAULT_GENERAL_EPS_ID,
      code: 'GENERAL',
      name: 'General Projects',
      nameAr: 'المشاريع العامة',
      parentId: DEFAULT_ROOT_EPS_ID,
      order: 20,
      responsibleManager: 'Planning Lead',
    },
  ];
}

function isDescendant(
  nodes: readonly EpsNode[],
  candidateId: string,
  potentialAncestorId: string,
): boolean {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const visited = new Set<string>();
  let cur: string | null = candidateId;
  while (cur) {
    if (visited.has(cur)) return false;
    visited.add(cur);
    if (cur === potentialAncestorId) return true;
    cur = byId.get(cur)?.parentId ?? null;
  }
  return false;
}

export function buildEpsTree(
  nodes: readonly EpsNode[],
  projects: readonly ProjectSummary[],
  collapsedIds: ReadonlySet<string> = new Set(),
): EpsTreeRow[] {
  if (nodes.length === 0) return [];
  const childrenByParent = new Map<string | null, EpsNode[]>();
  const projectsByEps = new Map<string, ProjectSummary[]>();
  const nodeIds = new Set(nodes.map((n) => n.id));

  for (const n of nodes) {
    const parentKey = n.parentId && nodeIds.has(n.parentId) ? n.parentId : null;
    const list = childrenByParent.get(parentKey) ?? [];
    list.push(n);
    childrenByParent.set(parentKey, list);
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.order - b.order || a.code.localeCompare(b.code));
  }

  for (const p of projects) {
    const targetEps = nodeIds.has(p.epsId)
      ? p.epsId
      : (nodes.find((n) => n.id === DEFAULT_GENERAL_EPS_ID)?.id ?? nodes[0]!.id);
    const list = projectsByEps.get(targetEps) ?? [];
    list.push(p);
    projectsByEps.set(targetEps, list);
  }
  for (const list of projectsByEps.values()) {
    list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  // Compute recursive rollups with cycle-safe visited set
  const rollupCache = new Map<
    string,
    { startDate: string; finishDate: string; activityCount: number; projectCount: number }
  >();
  const computeRollup = (
    nodeId: string,
    ancestors: Set<string>,
  ): { startDate: string; finishDate: string; activityCount: number; projectCount: number } => {
    const cached = rollupCache.get(nodeId);
    if (cached) return cached;
    if (ancestors.has(nodeId)) {
      return { startDate: '', finishDate: '', activityCount: 0, projectCount: 0 };
    }
    const nextAnc = new Set(ancestors);
    nextAnc.add(nodeId);

    let startDate = '';
    let finishDate = '';
    let activityCount = 0;
    let projectCount = 0;

    for (const p of projectsByEps.get(nodeId) ?? []) {
      projectCount += 1;
      activityCount += Math.max(0, p.activityCount);
      if (p.startDate && (!startDate || p.startDate < startDate)) startDate = p.startDate;
      if (p.finishDate && (!finishDate || p.finishDate > finishDate)) finishDate = p.finishDate;
    }
    for (const ch of childrenByParent.get(nodeId) ?? []) {
      const r = computeRollup(ch.id, nextAnc);
      projectCount += r.projectCount;
      activityCount += r.activityCount;
      if (r.startDate && (!startDate || r.startDate < startDate)) startDate = r.startDate;
      if (r.finishDate && (!finishDate || r.finishDate > finishDate)) finishDate = r.finishDate;
    }
    const out = { startDate, finishDate, activityCount, projectCount };
    rollupCache.set(nodeId, out);
    return out;
  };

  const markSubtreeVisited = (nodeId: string) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    for (const ch of childrenByParent.get(nodeId) ?? []) {
      markSubtreeVisited(ch.id);
    }
  };

  const rows: EpsTreeRow[] = [];
  const visited = new Set<string>();
  const emit = (node: EpsNode, depth: number) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const childNodes = childrenByParent.get(node.id) ?? [];
    const childProjs = projectsByEps.get(node.id) ?? [];
    const rollup = computeRollup(node.id, new Set());
    rows.push({
      kind: 'eps',
      node,
      depth,
      startDate: rollup.startDate,
      finishDate: rollup.finishDate,
      activityCount: rollup.activityCount,
      projectCount: rollup.projectCount,
      hasChildren: childNodes.length > 0 || childProjs.length > 0,
    });
    if (collapsedIds.has(node.id)) {
      // Mark hidden descendants visited so the orphan-cycle fallback never re-emits them
      for (const ch of childNodes) markSubtreeVisited(ch.id);
      return;
    }
    for (const ch of childNodes) emit(ch, depth + 1);
    for (const p of childProjs) {
      rows.push({ kind: 'project', project: p, depth: depth + 1 });
    }
  };

  for (const root of childrenByParent.get(null) ?? []) emit(root, 0);
  // Guarantee any orphaned nodes from corrupted cycles still render safely
  for (const n of nodes) {
    if (!visited.has(n.id)) emit(n, 0);
  }
  return rows;
}

let epsIdSeq = 0;

export function addEpsNode(
  nodes: readonly EpsNode[],
  parentId: string | null,
  input: { code: string; name: string; nameAr?: string; responsibleManager?: string },
): { nextNodes: EpsNode[]; created: EpsNode } {
  const existingIds = new Set(nodes.map((n) => n.id));
  let id = '';
  do {
    epsIdSeq += 1;
    id = `eps-${Date.now()}-${epsIdSeq}-${Math.floor(Math.random() * 10000)}`;
  } while (existingIds.has(id));
  const siblings = nodes.filter((n) => n.parentId === parentId);
  const maxOrder = siblings.reduce((m, s) => Math.max(m, s.order), 0);
  const created: EpsNode = {
    id,
    code: input.code.trim() || `EPS-${nodes.length + 1}`,
    name: input.name.trim() || `New EPS ${nodes.length + 1}`,
    nameAr: input.nameAr?.trim() || input.name.trim() || `مجلد ${nodes.length + 1}`,
    parentId,
    order: maxOrder + 10,
    responsibleManager: input.responsibleManager?.trim() || undefined,
  };
  return { nextNodes: [...nodes, created], created };
}

export function updateEpsNode(
  nodes: readonly EpsNode[],
  id: string,
  patch: Partial<Pick<EpsNode, 'code' | 'name' | 'nameAr' | 'responsibleManager'>>,
): EpsNode[] {
  return nodes.map((n) => (n.id === id ? { ...n, ...patch } : n));
}

export function deleteEpsNode(
  nodes: readonly EpsNode[],
  projects: readonly ProjectSummary[],
  id: string,
):
  | { ok: true; nextNodes: EpsNode[]; reassignedProjects: ProjectSummary[] }
  | { ok: false; reason: string } {
  const target = nodes.find((n) => n.id === id);
  if (!target) return { ok: false, reason: 'EPS node not found.' };
  if (target.parentId === null && nodes.filter((n) => n.parentId === null).length <= 1) {
    return { ok: false, reason: 'Cannot delete the root EPS node.' };
  }
  const fallbackParentId =
    target.parentId ??
    nodes.find((n) => n.id !== id && n.parentId === null)?.id ??
    null;

  const nextNodes = nodes
    .filter((n) => n.id !== id)
    .map((n) => (n.parentId === id ? { ...n, parentId: fallbackParentId } : n));
  const fallbackProjEps = fallbackParentId ?? nextNodes[0]?.id ?? DEFAULT_ROOT_EPS_ID;
  const reassignedProjects = projects.map((p) =>
    p.epsId === id ? { ...p, epsId: fallbackProjEps } : p,
  );
  return { ok: true, nextNodes, reassignedProjects };
}

export function moveEpsNode(
  nodes: readonly EpsNode[],
  id: string,
  direction: 'up' | 'down' | 'indent' | 'outdent',
): EpsNode[] {
  const target = nodes.find((n) => n.id === id);
  if (!target) return [...nodes];

  const siblings = nodes
    .filter((n) => n.parentId === target.parentId)
    .sort((a, b) => a.order - b.order || a.code.localeCompare(b.code));
  const idx = siblings.findIndex((s) => s.id === id);
  if (idx < 0) return [...nodes];

  if (direction === 'up' && idx > 0) {
    const prev = siblings[idx - 1]!;
    return nodes.map((n) => {
      if (n.id === target.id) return { ...n, order: prev.order };
      if (n.id === prev.id) return { ...n, order: target.order };
      return n;
    });
  }
  if (direction === 'down' && idx < siblings.length - 1) {
    const next = siblings[idx + 1]!;
    return nodes.map((n) => {
      if (n.id === target.id) return { ...n, order: next.order };
      if (n.id === next.id) return { ...n, order: target.order };
      return n;
    });
  }
  if (direction === 'indent' && idx > 0) {
    const newParent = siblings[idx - 1]!;
    if (isDescendant(nodes, newParent.id, target.id)) return [...nodes];
    const children = nodes.filter((n) => n.parentId === newParent.id);
    const maxOrder = children.reduce((m, c) => Math.max(m, c.order), 0);
    return nodes.map((n) =>
      n.id === target.id ? { ...n, parentId: newParent.id, order: maxOrder + 10 } : n,
    );
  }
  if (direction === 'outdent' && target.parentId !== null) {
    const parent = nodes.find((n) => n.id === target.parentId);
    if (!parent) return [...nodes];
    // Prevent creating a second root unless allowed; move under grandparent
    if (parent.parentId === null) return [...nodes];
    return nodes.map((n) =>
      n.id === target.id ? { ...n, parentId: parent.parentId, order: parent.order + 5 } : n,
    );
  }
  return [...nodes];
}

export function cutPasteEpsNode(
  nodes: readonly EpsNode[],
  nodeId: string,
  targetParentId: string,
): { ok: true; nextNodes: EpsNode[] } | { ok: false; reason: string } {
  const target = nodes.find((n) => n.id === nodeId);
  if (!target) return { ok: false, reason: 'Source EPS node not found.' };
  if (nodeId === targetParentId) return { ok: false, reason: 'Cannot move EPS node inside itself.' };
  if (isDescendant(nodes, targetParentId, nodeId)) {
    return { ok: false, reason: 'Cannot move EPS node inside one of its descendants.' };
  }
  const destSiblings = nodes.filter((n) => n.parentId === targetParentId);
  const maxOrder = destSiblings.reduce((m, c) => Math.max(m, c.order), 0);
  const nextNodes = nodes.map((n) =>
    n.id === nodeId ? { ...n, parentId: targetParentId, order: maxOrder + 10 } : n,
  );
  return { ok: true, nextNodes };
}

export function moveProjectToEps<T extends ProjectSummary>(
  projects: readonly T[],
  projectId: string,
  targetEpsId: string,
): T[] {
  return projects.map((p) => (p.id === projectId ? { ...p, epsId: targetEpsId } : p));
}

export function computeProjectSummary(
  bundle: ProjectBundle,
  epsId: string,
  finishDateOverride?: string,
  isSample?: boolean,
): ProjectSummary {
  const p = bundle.project;
  return {
    id: p.id,
    epsId,
    code: p.code,
    name: p.name,
    nameAr: p.nameAr,
    startDate: p.startDate,
    finishDate: finishDateOverride ?? p.startDate,
    dataDate: p.dataDate,
    activityCount: bundle.activities.length,
    updatedAt: p.updatedAt || new Date().toISOString(),
    ...(isSample ? { isSample: true } : {}),
  };
}

/**
 * Deep-clones a ProjectBundle with a brand-new `projectId` and re-keyed child IDs
 * so sibling EPS projects can NEVER collide on resources, calendars, WBS, or activities.
 */
export function cloneBundleWithNewProjectId(
  source: ProjectBundle,
  newProjectId: string,
  overrides?: { code?: string; name?: string; nameAr?: string },
): ProjectBundle {
  const cloned = JSON.parse(JSON.stringify(source)) as ProjectBundle;
  const suffix = newProjectId.slice(-8);

  const calMap = new Map<string, string>();
  cloned.calendars = cloned.calendars.map((c, i) => {
    const nid = `cal-${suffix}-${i + 1}`;
    calMap.set(c.id, nid);
    return { ...c, id: nid, projectId: newProjectId };
  });

  const wbsMap = new Map<string, string>();
  cloned.wbsNodes.forEach((w, i) => wbsMap.set(w.id, `wbs-${suffix}-${i + 1}`));
  cloned.wbsNodes = cloned.wbsNodes.map((w) => ({
    ...w,
    id: wbsMap.get(w.id)!,
    projectId: newProjectId,
    parentId: w.parentId ? (wbsMap.get(w.parentId) ?? null) : null,
  }));

  const resMap = new Map<string, string>();
  cloned.resources = cloned.resources.map((r, i) => {
    const nid = `res-${suffix}-${i + 1}`;
    resMap.set(r.id, nid);
    return {
      ...r,
      id: nid,
      projectId: newProjectId,
      calendarId: r.calendarId ? (calMap.get(r.calendarId) ?? r.calendarId) : undefined,
    };
  });

  const ctMap = new Map<string, string>();
  cloned.activityCodeTypes = (cloned.activityCodeTypes ?? []).map((t, i) => {
    const nid = `ct-${suffix}-${i + 1}`;
    ctMap.set(t.id, nid);
    return { ...t, id: nid, projectId: newProjectId };
  });
  const cvMap = new Map<string, string>();
  cloned.activityCodeValues = (cloned.activityCodeValues ?? []).map((v, i) => {
    const nid = `cv-${suffix}-${i + 1}`;
    cvMap.set(v.id, nid);
    return { ...v, id: nid, projectId: newProjectId, codeTypeId: ctMap.get(v.codeTypeId) ?? v.codeTypeId };
  });

  const actMap = new Map<string, string>();
  cloned.activities = cloned.activities.map((a, i) => {
    const nid = `act-${suffix}-${i + 1}`;
    actMap.set(a.id, nid);
    const nextCv: Record<string, string> | undefined = a.codeValues
      ? Object.fromEntries(
          Object.entries(a.codeValues).map(([k, v]) => [ctMap.get(k) ?? k, cvMap.get(v) ?? v]),
        )
      : undefined;
    return {
      ...a,
      id: nid,
      projectId: newProjectId,
      wbsId: wbsMap.get(a.wbsId) ?? a.wbsId,
      calendarId: a.calendarId ? (calMap.get(a.calendarId) ?? null) : null,
      primaryResourceId: a.primaryResourceId ? (resMap.get(a.primaryResourceId) ?? a.primaryResourceId) : undefined,
      codeValues: nextCv,
    };
  });

  cloned.dependencies = cloned.dependencies.map((d, i) => ({
    ...d,
    id: `dep-${suffix}-${i + 1}`,
    projectId: newProjectId,
    predecessorId: actMap.get(d.predecessorId) ?? d.predecessorId,
    successorId: actMap.get(d.successorId) ?? d.successorId,
  }));

  cloned.assignments = cloned.assignments.map((a, i) => ({
    ...a,
    id: `asg-${suffix}-${i + 1}`,
    projectId: newProjectId,
    activityId: actMap.get(a.activityId) ?? a.activityId,
    resourceId: resMap.get(a.resourceId) ?? a.resourceId,
  }));

  cloned.exchangeRates = cloned.exchangeRates.map((fx, i) => ({
    ...fx,
    id: `fx-${suffix}-${i + 1}`,
    projectId: newProjectId,
  }));

  const blMap = new Map<string, string>();
  cloned.baselines = cloned.baselines.map((b, i) => {
    const nid = `bl-${suffix}-${i + 1}`;
    blMap.set(b.id, nid);
    return { ...b, id: nid, projectId: newProjectId };
  });
  cloned.baselineActivities = cloned.baselineActivities.map((b, i) => ({
    ...b,
    id: `bla-${suffix}-${i + 1}`,
    baselineId: blMap.get(b.baselineId) ?? b.baselineId,
    activityId: actMap.get(b.activityId) ?? b.activityId,
  }));
  cloned.baselineAssignments = cloned.baselineAssignments.map((b, i) => ({
    ...b,
    id: `blas-${suffix}-${i + 1}`,
    baselineId: blMap.get(b.baselineId) ?? b.baselineId,
    activityId: actMap.get(b.activityId) ?? b.activityId,
    resourceId: resMap.get(b.resourceId) ?? b.resourceId,
  }));

  cloned.activitySteps = (cloned.activitySteps ?? []).map((s, i) => ({
    ...s,
    id: `st-${suffix}-${i + 1}`,
    activityId: actMap.get(s.activityId) ?? s.activityId,
  }));
  cloned.delayEvents = (cloned.delayEvents ?? []).map((e, i) => ({
    ...e,
    id: `ev-${suffix}-${i + 1}`,
    projectId: newProjectId,
    calendarId: e.calendarId ? (calMap.get(e.calendarId) ?? null) : null,
    links: e.links.map((l) => ({ ...l, activityId: actMap.get(l.activityId) ?? l.activityId })),
  }));
  cloned.financialPeriods = (cloned.financialPeriods ?? []).map((fp, i) => ({
    ...fp,
    id: `fp-${suffix}-${i + 1}`,
    projectId: newProjectId,
  }));
  cloned.periodSnapshots = [];

  cloned.project = {
    ...cloned.project,
    id: newProjectId,
    code: overrides?.code ?? cloned.project.code,
    name: overrides?.name ?? cloned.project.name,
    nameAr: overrides?.nameAr ?? cloned.project.nameAr,
    defaultCalendarId: calMap.get(cloned.project.defaultCalendarId) ?? cloned.calendars[0]?.id ?? '',
    activeBaselineId: cloned.project.activeBaselineId
      ? (blMap.get(cloned.project.activeBaselineId) ?? null)
      : null,
    updatedAt: new Date().toISOString(),
  };

  return cloned;
}

export function duplicateProjectRecord(
  source: ProjectRecord,
  existingCodes: readonly string[] = [],
): ProjectRecord {
  const newId = `proj-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const codeSet = new Set(existingCodes.map((c) => c.toUpperCase()));
  let candidateCode = `${source.code}-COPY`;
  let counter = 2;
  while (codeSet.has(candidateCode.toUpperCase())) {
    candidateCode = `${source.code}-COPY-${counter++}`;
  }
  const newName = `${source.name} (Copy)`;
  const newNameAr = `${source.nameAr ?? source.name} (نسخة)`;
  const snapshot = cloneBundleWithNewProjectId(source.snapshot, newId, {
    code: candidateCode,
    name: newName,
    nameAr: newNameAr,
  });
  return {
    id: newId,
    epsId: source.epsId,
    code: candidateCode,
    name: newName,
    nameAr: newNameAr,
    startDate: source.startDate,
    finishDate: source.finishDate,
    dataDate: source.dataDate,
    activityCount: snapshot.activities.length,
    updatedAt: snapshot.project.updatedAt,
    snapshot,
  };
}

export function exportEpsPortfolioJson(
  epsNodes: readonly EpsNode[],
  projectRecords: readonly ProjectRecord[],
): string {
  const envelope: EpsPortfolioBackup = {
    app: 'StartPlanEPS',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    epsNodes: [...epsNodes],
    projectRecords: [...projectRecords],
  };
  return JSON.stringify(envelope, null, 2);
}

export function importEpsPortfolioJson(
  rawText: string,
): { ok: true; portfolio: EpsPortfolioBackup } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}` };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'EPS portfolio root must be a JSON object.' };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj['app'] !== 'StartPlanEPS') {
    return { ok: false, error: 'Unsupported file (expected StartPlanEPS portfolio).' };
  }
  if (!Array.isArray(obj['epsNodes']) || !Array.isArray(obj['projectRecords'])) {
    return { ok: false, error: 'Missing epsNodes or projectRecords arrays.' };
  }
  if (obj['epsNodes'].length === 0) {
    return { ok: false, error: 'EPS portfolio must contain at least one EPS node.' };
  }

  const seenEpsIds = new Set<string>();
  for (let i = 0; i < obj['epsNodes'].length; i++) {
    const raw = obj['epsNodes'][i];
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: `Invalid EPS node at index ${i}.` };
    }
    const n = raw as Record<string, unknown>;
    if (
      typeof n['id'] !== 'string' ||
      !n['id'].trim() ||
      typeof n['code'] !== 'string' ||
      typeof n['name'] !== 'string' ||
      !(n['parentId'] === null || typeof n['parentId'] === 'string') ||
      typeof n['order'] !== 'number' ||
      !Number.isFinite(n['order'])
    ) {
      return { ok: false, error: `Malformed EPS node at index ${i} (requires id, code, name, parentId, finite order).` };
    }
    if (seenEpsIds.has(n['id'])) {
      return { ok: false, error: `Duplicate EPS node id "${n['id']}".` };
    }
    seenEpsIds.add(n['id']);
  }

  const seenProjIds = new Set<string>();
  for (let i = 0; i < obj['projectRecords'].length; i++) {
    const raw = obj['projectRecords'][i];
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: `Invalid project record at index ${i}.` };
    }
    const p = raw as Record<string, unknown>;
    const snap = p['snapshot'];
    if (
      typeof p['id'] !== 'string' ||
      !p['id'].trim() ||
      typeof p['epsId'] !== 'string' ||
      typeof p['code'] !== 'string' ||
      typeof p['name'] !== 'string' ||
      !snap ||
      typeof snap !== 'object'
    ) {
      return { ok: false, error: `Malformed project record at index ${i} (missing metadata or snapshot).` };
    }
    const s = snap as Record<string, unknown>;
    const proj = s['project'];
    if (
      !proj ||
      typeof proj !== 'object' ||
      typeof (proj as Record<string, unknown>)['id'] !== 'string' ||
      !Array.isArray(s['activities']) ||
      !Array.isArray(s['wbsNodes']) ||
      !Array.isArray(s['calendars']) ||
      !Array.isArray(s['dependencies'])
    ) {
      return { ok: false, error: `Malformed snapshot inside project record "${String(p['id'])}".` };
    }
    if (seenProjIds.has(p['id'])) {
      return { ok: false, error: `Duplicate project record id "${p['id']}".` };
    }
    seenProjIds.add(p['id']);
  }

  return {
    ok: true,
    portfolio: {
      app: 'StartPlanEPS',
      schemaVersion: 1,
      exportedAt: typeof obj['exportedAt'] === 'string' ? obj['exportedAt'] : new Date().toISOString(),
      epsNodes: obj['epsNodes'] as EpsNode[],
      projectRecords: obj['projectRecords'] as ProjectRecord[],
    },
  };
}
