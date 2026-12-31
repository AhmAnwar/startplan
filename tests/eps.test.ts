import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GENERAL_EPS_ID,
  DEFAULT_ROOT_EPS_ID,
  addEpsNode,
  buildEpsTree,
  computeProjectSummary,
  createDefaultEpsNodes,
  cutPasteEpsNode,
  deleteEpsNode,
  duplicateProjectRecord,
  exportEpsPortfolioJson,
  importEpsPortfolioJson,
  moveEpsNode,
  moveProjectToEps,
  updateEpsNode,
} from '@/engine/eps';
import { buildSeedProjectBundle } from '@/db/seed';
import type { EpsNode, ProjectRecord, ProjectSummary } from '@/types/eps';

function makeSummary(overrides: Partial<ProjectSummary> & { id: string; epsId: string }): ProjectSummary {
  return {
    code: overrides.id.toUpperCase(),
    name: `Project ${overrides.id}`,
    startDate: '2026-01-01',
    finishDate: '2026-06-30',
    dataDate: '2026-01-01',
    activityCount: 10,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('StartPlan v5.0 — EPS Portfolio Engine', () => {
  it('seeds default EPS root -> GENERAL and rolls up dates & activity counts accurately', () => {
    let nodes = createDefaultEpsNodes();
    const added = addEpsNode(nodes, DEFAULT_ROOT_EPS_ID, {
      code: 'INFRA',
      name: 'Infrastructure',
    });
    nodes = added.nextNodes;
    const infraId = added.created.id;

    const projects: ProjectSummary[] = [
      makeSummary({
        id: 'p1',
        epsId: DEFAULT_GENERAL_EPS_ID,
        startDate: '2026-02-01',
        finishDate: '2026-08-15',
        activityCount: 12,
      }),
      makeSummary({
        id: 'p2',
        epsId: infraId,
        startDate: '2026-01-10',
        finishDate: '2026-12-20',
        activityCount: 45,
      }),
    ];

    const rows = buildEpsTree(nodes, projects);
    const rootRow = rows.find((r) => r.kind === 'eps' && r.node.id === DEFAULT_ROOT_EPS_ID);
    expect(rootRow && rootRow.kind === 'eps').toBe(true);
    if (rootRow && rootRow.kind === 'eps') {
      expect(rootRow.startDate).toBe('2026-01-10');
      expect(rootRow.finishDate).toBe('2026-12-20');
      expect(rootRow.activityCount).toBe(57);
      expect(rootRow.projectCount).toBe(2);
      expect(rootRow.hasChildren).toBe(true);
    }

    // Collapsed node hides children but preserves rollups
    const collapsedRows = buildEpsTree(nodes, projects, new Set([DEFAULT_ROOT_EPS_ID]));
    expect(collapsedRows.length).toBe(1);
    expect(collapsedRows[0]?.kind).toBe('eps');
  });

  it('survives corrupted cyclic parentId chains without infinite recursion', () => {
    const cyclic: EpsNode[] = [
      { id: 'a', code: 'A', name: 'Node A', parentId: 'b', order: 10 },
      { id: 'b', code: 'B', name: 'Node B', parentId: 'a', order: 20 },
    ];
    const projs = [makeSummary({ id: 'p1', epsId: 'a', activityCount: 5 })];
    const rows = buildEpsTree(cyclic, projs);
    expect(rows.filter((r) => r.kind === 'eps').length).toBe(2);
    expect(rows.filter((r) => r.kind === 'project').length).toBe(1);
  });

  it('supports add, update, delete (refuses deleting sole root, reassigns projects)', () => {
    let nodes = createDefaultEpsNodes();
    const projs = [makeSummary({ id: 'p1', epsId: DEFAULT_GENERAL_EPS_ID })];

    // Cannot delete sole root
    const rootDel = deleteEpsNode(nodes, projs, DEFAULT_ROOT_EPS_ID);
    expect(rootDel.ok).toBe(false);

    // Update node
    nodes = updateEpsNode(nodes, DEFAULT_GENERAL_EPS_ID, {
      name: 'Commercial Projects',
      responsibleManager: 'Eng. Omar',
    });
    expect(nodes.find((n) => n.id === DEFAULT_GENERAL_EPS_ID)?.name).toBe('Commercial Projects');

    // Delete GENERAL reassigns p1 safely to root
    const genDel = deleteEpsNode(nodes, projs, DEFAULT_GENERAL_EPS_ID);
    expect(genDel.ok).toBe(true);
    if (genDel.ok) {
      expect(genDel.nextNodes.length).toBe(1);
      expect(genDel.reassignedProjects[0]?.epsId).toBe(DEFAULT_ROOT_EPS_ID);
    }
  });

  it('supports move up / down / indent / outdent with strict cycle prevention', () => {
    let nodes = createDefaultEpsNodes();
    const b = addEpsNode(nodes, DEFAULT_ROOT_EPS_ID, { code: 'B', name: 'Beta' });
    nodes = b.nextNodes;
    const c = addEpsNode(nodes, DEFAULT_ROOT_EPS_ID, { code: 'C', name: 'Gamma' });
    nodes = c.nextNodes;

    // Move C up above B
    nodes = moveEpsNode(nodes, c.created.id, 'up');
    const children = nodes
      .filter((n) => n.parentId === DEFAULT_ROOT_EPS_ID)
      .sort((x, y) => x.order - y.order);
    expect(children.map((x) => x.code)).toEqual(['GENERAL', 'C', 'B']);

    // Indent B under C
    nodes = moveEpsNode(nodes, b.created.id, 'indent');
    expect(nodes.find((n) => n.id === b.created.id)?.parentId).toBe(c.created.id);

    // Outdent B back under root
    nodes = moveEpsNode(nodes, b.created.id, 'outdent');
    expect(nodes.find((n) => n.id === b.created.id)?.parentId).toBe(DEFAULT_ROOT_EPS_ID);

    // Move down is safe no-op at bottom
    const down = moveEpsNode(nodes, b.created.id, 'down');
    expect(down.length).toBe(nodes.length);
  });

  it('rejects cut/paste into self or descendant and allows valid reparenting', () => {
    let nodes = createDefaultEpsNodes();
    const parent = addEpsNode(nodes, DEFAULT_ROOT_EPS_ID, { code: 'PARENT', name: 'Parent' });
    nodes = parent.nextNodes;
    const child = addEpsNode(nodes, parent.created.id, { code: 'CHILD', name: 'Child' });
    nodes = child.nextNodes;

    expect(cutPasteEpsNode(nodes, parent.created.id, parent.created.id).ok).toBe(false);
    expect(cutPasteEpsNode(nodes, parent.created.id, child.created.id).ok).toBe(false);

    const moved = cutPasteEpsNode(nodes, child.created.id, DEFAULT_GENERAL_EPS_ID);
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.nextNodes.find((n) => n.id === child.created.id)?.parentId).toBe(
        DEFAULT_GENERAL_EPS_ID,
      );
    }
  });

  it('moves and deep-duplicates ProjectRecords with zero cross-project ID collisions', () => {
    const seed = buildSeedProjectBundle();
    const summary = computeProjectSummary(seed, DEFAULT_GENERAL_EPS_ID, '2026-12-31', true);
    const original: ProjectRecord = { ...summary, snapshot: seed };

    const moved = moveProjectToEps([summary], summary.id, 'eps-custom');
    expect(moved[0]?.epsId).toBe('eps-custom');

    const dup = duplicateProjectRecord(original, [original.code]);
    expect(dup.id).not.toBe(original.id);
    expect(dup.code).toBe(`${original.code}-COPY`);
    expect(dup.snapshot.project.id).toBe(dup.id);
    expect(dup.snapshot.activities.length).toBe(original.snapshot.activities.length);

    // Zero shared entity IDs across projects
    const origActIds = new Set(original.snapshot.activities.map((a) => a.id));
    expect(dup.snapshot.activities.some((a) => origActIds.has(a.id))).toBe(false);
    const origCalIds = new Set(original.snapshot.calendars.map((c) => c.id));
    expect(dup.snapshot.calendars.some((c) => origCalIds.has(c.id))).toBe(false);
    const origResIds = new Set(original.snapshot.resources.map((r) => r.id));
    expect(dup.snapshot.resources.some((r) => origResIds.has(r.id))).toBe(false);

    // All internal foreign keys inside duplicated snapshot stay consistent
    const dupActIds = new Set(dup.snapshot.activities.map((a) => a.id));
    const dupWbsIds = new Set(dup.snapshot.wbsNodes.map((w) => w.id));
    const dupResIds = new Set(dup.snapshot.resources.map((r) => r.id));
    expect(dup.snapshot.activities.every((a) => dupWbsIds.has(a.wbsId))).toBe(true);
    expect(
      dup.snapshot.dependencies.every(
        (d) => dupActIds.has(d.predecessorId) && dupActIds.has(d.successorId),
      ),
    ).toBe(true);
    expect(
      dup.snapshot.assignments.every(
        (a) => dupActIds.has(a.activityId) && dupResIds.has(a.resourceId),
      ),
    ).toBe(true);
  });

  it('round-trips EPS portfolio JSON backup and rejects malformed inputs', () => {
    const nodes = createDefaultEpsNodes();
    const seed = buildSeedProjectBundle();
    const rec: ProjectRecord = {
      ...computeProjectSummary(seed, DEFAULT_GENERAL_EPS_ID, '2026-12-31'),
      snapshot: seed,
    };
    const json = exportEpsPortfolioJson(nodes, [rec]);
    const parsed = importEpsPortfolioJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.portfolio.epsNodes.length).toBe(nodes.length);
      expect(parsed.portfolio.projectRecords.length).toBe(1);
      expect(parsed.portfolio.projectRecords[0]?.code).toBe(rec.code);
    }

    expect(importEpsPortfolioJson('{broken').ok).toBe(false);
    expect(importEpsPortfolioJson('{"app":"Other"}').ok).toBe(false);
  });
});