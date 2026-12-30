import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_PICKER_LIMIT,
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
