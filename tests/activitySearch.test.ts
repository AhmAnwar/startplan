import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_PICKER_LIMIT,
  ACTIVITY_WBS_PICKER_LIMIT,
  buildWbsPickerRows,
  filterAndRankActivities,
} from '@/utils/activitySearch';
import type { Activity, WBSNode } from '@/types/domain';

const WBS: WBSNode[] = [
  { id: 'w-sub', projectId: 'p1', parentId: null, code: '1.1', name: 'Substructure', nameAr: 'الأساسات', sortOrder: 1, isCollapsed: false },
  { id: 'w-mep', projectId: 'p1', parentId: null, code: '1.2', name: 'MEP Systems', nameAr: 'الكهروميكانيك', sortOrder: 2, isCollapsed: false },
];

function makeAct(id: string, code: string, name: string, nameAr: string, wbsId: string): Activity {
  return {
    id,
    projectId: 'p1',
    wbsId,
    activityCode: code,
    name,
    nameAr,
    nodeType: 'task',
    durationDays: 5,
    calendarId: null,
    durationPercentComplete: 0,
    physicalPercentComplete: 0,
    fixedCost: 0,
    fixedCostCurrency: 'USD',
    actualFixedCost: 0,
    constraintType: 'NONE',
    sortOrder: 1,
  };
}

describe('filterAndRankActivities (SearchableActivityPicker helper, v3.4.1)', () => {
  const sample: Activity[] = [
    makeAct('a1', 'C100', 'Concrete Slab', 'صب بلاطة', 'w-sub'),
    makeAct('a2', 'A1000', 'Excavation Works', 'أعمال الحفر', 'w-sub'),
    makeAct('a3', 'B-A100', 'Chiller Installation', 'تركيب التشيلر', 'w-mep'),
    makeAct('a4', 'A100', 'Site Mobilization', 'تجهيز الموقع', 'w-sub'),
    makeAct('a5', 'M900', 'Name mentions A100 ref', 'وصف يذكر A100', 'w-mep'),
  ];

  it('ranks exact ID first, then prefix ID, then substring ID, then name/WBS matches', () => {
    const res = filterAndRankActivities({
      activities: sample,
      wbsNodes: WBS,
      query: 'a100',
    });
    expect(res.items.map((x) => x.activity.activityCode)).toEqual([
      'A100', // exact (rank 0)
      'A1000', // prefix (rank 1)
      'B-A100', // substring ID (rank 2)
      'M900', // substring name (rank 4)
    ]);
    expect(res.truncated).toBe(false);
    expect(res.totalCount).toBe(4);
  });

  it('matches English and Arabic names and WBS names', () => {
    const enRes = filterAndRankActivities({ activities: sample, wbsNodes: WBS, query: 'excav' });
    expect(enRes.items.map((x) => x.activity.id)).toEqual(['a2']);

    const arRes = filterAndRankActivities({ activities: sample, wbsNodes: WBS, query: 'التشيلر' });
    expect(arRes.items.map((x) => x.activity.id)).toEqual(['a3']);

    const wbsRes = filterAndRankActivities({ activities: sample, wbsNodes: WBS, query: 'الأساسات' });
    expect(wbsRes.items.map((x) => x.activity.id).sort()).toEqual(['a1', 'a2', 'a4']);
  });

  it('excludes self and already-linked activity IDs cleanly', () => {
    const res = filterAndRankActivities({
      activities: sample,
      wbsNodes: WBS,
      query: '',
      excludeIds: ['a1', 'a4'],
    });
    expect(res.items.map((x) => x.activity.id)).not.toContain('a1');
    expect(res.items.map((x) => x.activity.id)).not.toContain('a4');
    expect(res.totalCount).toBe(3);
  });

  it('caps visible items to 80 and reports accurate totalCount and truncated metadata', () => {
    const large: Activity[] = Array.from({ length: 250 }, (_, i) =>
      makeAct(`id-${i}`, `T${String(i + 1).padStart(4, '0')}`, `Task ${i + 1}`, `مهمة ${i + 1}`, i % 2 === 0 ? 'w-sub' : 'w-mep'),
    );
    const res = filterAndRankActivities({
      activities: large,
      wbsNodes: WBS,
      query: '',
    });
    expect(ACTIVITY_PICKER_LIMIT).toBe(80);
    expect(res.items.length).toBe(80);
    expect(res.totalCount).toBe(250);
    expect(res.truncated).toBe(true);
  });
});

describe('buildWbsPickerRows (hierarchical WBS tree mode, v5.1)', () => {
  const treeWbs: WBSNode[] = [
    { id: 'root', projectId: 'p1', parentId: null, code: '1', name: 'Project Root', nameAr: 'جذر المشروع', sortOrder: 1, isCollapsed: false },
    { id: 'sub', projectId: 'p1', parentId: 'root', code: '1.1', name: 'Substructure', nameAr: 'الأساسات', sortOrder: 2, isCollapsed: false },
    { id: 'mep', projectId: 'p1', parentId: 'root', code: '1.2', name: 'MEP Systems', nameAr: 'الكهروميكانيك', sortOrder: 3, isCollapsed: false },
    { id: 'empty', projectId: 'p1', parentId: 'root', code: '1.3', name: 'Empty WBS', nameAr: 'فارغ', sortOrder: 4, isCollapsed: false },
  ];

  const acts: Activity[] = [
    makeAct('a1', 'A100', 'Excavation', 'حفر', 'sub'),
    makeAct('a2', 'A200', 'Footings', 'قواعد', 'sub'),
    makeAct('a3', 'M100', 'Chiller', 'تشيلر', 'mep'),
  ];

  it('orders WBS hierarchically with accurate depth and counts, excluding empty WBS nodes', () => {
    const res = buildWbsPickerRows({ activities: acts, wbsNodes: treeWbs, query: '' });
    expect(res.rows.map((r) => (r.kind === 'wbs' ? `W:${r.code}@${r.depth}(${r.activityCount})` : `A:${r.activity.activity.activityCode}@${r.depth}`))).toEqual([
      'W:1@0(3)',
      'W:1.1@1(2)',
      'A:A100@1',
      'A:A200@1',
      'W:1.2@1(1)',
      'A:M100@1',
    ]);
    expect(res.rows.some((r) => r.kind === 'wbs' && r.id === 'empty')).toBe(false);
    expect(res.totalActivities).toBe(3);
    expect(res.truncated).toBe(false);
  });

  it('hides descendants when a WBS node is collapsed while preserving exact activityCount', () => {
    const res = buildWbsPickerRows({
      activities: acts,
      wbsNodes: treeWbs,
      query: '',
      collapsedIds: new Set(['sub']),
    });
    const subRow = res.rows.find((r) => r.kind === 'wbs' && r.id === 'sub');
    expect(subRow && subRow.kind === 'wbs' ? subRow.isCollapsed : false).toBe(true);
    expect(subRow && subRow.kind === 'wbs' ? subRow.activityCount : -1).toBe(2);
    expect(res.rows.some((r) => r.kind === 'activity' && r.activity.activity.id === 'a1')).toBe(false);
    expect(res.rows.some((r) => r.kind === 'activity' && r.activity.activity.id === 'a3')).toBe(true);

    // Collapsing root hides ALL descendants and never leaks them via orphan fallback
    const rootCollapsed = buildWbsPickerRows({
      activities: acts,
      wbsNodes: treeWbs,
      query: '',
      collapsedIds: new Set(['root']),
    });
    expect(rootCollapsed.rows.length).toBe(1);
    expect(rootCollapsed.rows[0]?.kind).toBe('wbs');
    if (rootCollapsed.rows[0]?.kind === 'wbs') {
      expect(rootCollapsed.rows[0].activityCount).toBe(3);
    }
  });

  it('auto-expands matching WBS branches during active search and hides non-matching WBS nodes', () => {
    const res = buildWbsPickerRows({
      activities: acts,
      wbsNodes: treeWbs,
      query: 'chiller',
      collapsedIds: new Set(['root', 'mep']),
    });
    expect(res.rows.map((r) => (r.kind === 'wbs' ? `W:${r.code}` : `A:${r.activity.activity.activityCode}`))).toEqual([
      'W:1',
      'W:1.2',
      'A:M100',
    ]);
    expect(res.rows.every((r) => (r.kind === 'wbs' ? !r.isCollapsed : true))).toBe(true);
  });

  it('handles corrupted cyclic WBS parent links (W1 <-> W2) without stack overflow', () => {
    const cyclicWbs: WBSNode[] = [
      { id: 'w1', projectId: 'p1', parentId: 'w2', code: 'W1', name: 'Loop 1', nameAr: 'حلقة 1', sortOrder: 1, isCollapsed: false },
      { id: 'w2', projectId: 'p1', parentId: 'w1', code: 'W2', name: 'Loop 2', nameAr: 'حلقة 2', sortOrder: 2, isCollapsed: false },
    ];
    const cyclicActs: Activity[] = [
      makeAct('x1', 'X1', 'Task X1', 'مهمة 1', 'w1'),
      makeAct('x2', 'X2', 'Task X2', 'مهمة 2', 'w2'),
    ];
    const res = buildWbsPickerRows({ activities: cyclicActs, wbsNodes: cyclicWbs, query: '' });
    expect(res.totalActivities).toBe(2);
    expect(res.visibleActivities).toBe(2);
    expect(res.rows.filter((r) => r.kind === 'activity').length).toBe(2);
  });

  it('caps WBS activity rows to 120 while preserving exact totalActivities metadata', () => {
    const many: Activity[] = Array.from({ length: 200 }, (_, i) =>
      makeAct(`id-${i}`, `T${String(i + 1).padStart(4, '0')}`, `Task ${i + 1}`, `مهمة ${i + 1}`, i % 2 === 0 ? 'sub' : 'mep'),
    );
    const res = buildWbsPickerRows({ activities: many, wbsNodes: treeWbs, query: '' });
    expect(ACTIVITY_WBS_PICKER_LIMIT).toBe(120);
    expect(res.visibleActivities).toBe(120);
    expect(res.totalActivities).toBe(200);
    expect(res.truncated).toBe(true);
  });
});
