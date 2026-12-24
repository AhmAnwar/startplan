import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { runTimeImpactAnalysis } from '@/engine/tia';
import type { DelayEvent } from '@/types/domain';

describe('Time Impact Analysis Engine (tia.ts)', () => {
  it('computes exact EOT for a critical path fragnet without mutating the original bundle', () => {
    const seed = buildSeedProjectBundle();
    const origCount = seed.activities.length;

    const critEvent: DelayEvent = {
      id: 'ev-crit',
      projectId: seed.project.id,
      title: 'Owner Slab Redesign',
      titleAr: 'تعديل تصميم البلاطة',
      category: 'excusable_compensable',
      startDate: '2026-04-21',
      durationDays: 8,
      calendarId: null,
      status: 'active',
      links: [
        { id: 'l1', direction: 'predecessor', activityId: 'act-3020', type: 'FS', lagDays: 0 },
        { id: 'l2', direction: 'successor', activityId: 'act-3030', type: 'FS', lagDays: 0 },
      ],
      createdAt: '',
    };

    const report = runTimeImpactAnalysis(seed, [critEvent]);
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    // A3020 -> A3030 originally had FS +2 lag; inserting 8d fragnet (FS 0 -> FS 0) nets +6d EOT!
    expect(report.netEotWorkingDays).toBe(6);
    expect(report.netEotCalendarDays).toBeGreaterThan(6);
    expect(report.impactedActivities.length).toBeGreaterThan(10);
    // Original bundle remained completely untouched
    expect(seed.activities.length).toBe(origCount);
  });

  it('absorbs a non-critical fragnet inside Total Float producing 0 EOT', () => {
    const seed = buildSeedProjectBundle();
    const floatEvent = seed.delayEvents!.find((e) => e.id === 'ev-roof-acc-002')!;

    const report = runTimeImpactAnalysis(seed, [floatEvent]);
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    expect(report.netEotWorkingDays).toBe(0);
    expect(report.afterFinish).toBe(report.beforeFinish);
  });

  it('computes sequential multi-event cumulative EOT summing exactly to Net EOT and breaks down categories', () => {
    const seed = buildSeedProjectBundle();
    const events: DelayEvent[] = [
      {
        id: 'ev-1',
        projectId: seed.project.id,
        title: 'Owner Delay 1',
        titleAr: 'تأخير المالك 1',
        category: 'excusable_compensable',
        startDate: '2026-04-21',
        durationDays: 10,
        calendarId: null,
        status: 'active',
        links: [
          { id: 'l1', direction: 'predecessor', activityId: 'act-3020', type: 'FS', lagDays: 0 },
          { id: 'l2', direction: 'successor', activityId: 'act-3030', type: 'FS', lagDays: 0 },
        ],
        createdAt: '',
      },
      {
        id: 'ev-2',
        projectId: seed.project.id,
        title: 'Contractor Delay 2',
        titleAr: 'تأخير المقاول 2',
        category: 'non_excusable',
        startDate: '2026-09-01',
        durationDays: 5,
        calendarId: null,
        status: 'active',
        links: [
          { id: 'l3', direction: 'predecessor', activityId: 'act-7010', type: 'FS', lagDays: 0 },
          { id: 'l4', direction: 'successor', activityId: 'act-7030', type: 'FS', lagDays: 0 },
        ],
        createdAt: '',
      },
    ];

    const report = runTimeImpactAnalysis(seed, events);
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    const sumInc = report.sequentialSteps.reduce((acc, s) => acc + s.incrementalEotWorkingDays, 0);
    expect(sumInc).toBe(report.netEotWorkingDays);

    const ownerDays = report.categoryBreakdown.find((c) => c.category === 'excusable_compensable')!.workingDays;
    const contractorDays = report.categoryBreakdown.find((c) => c.category === 'non_excusable')!.workingDays;
    expect(ownerDays).toBeGreaterThan(0);
    expect(contractorDays).toBeGreaterThan(0);
  });

  it('rejects a fragnet that introduces a circular dependency', () => {
    const seed = buildSeedProjectBundle();
    const cycleEvent: DelayEvent = {
      id: 'ev-cycle',
      projectId: seed.project.id,
      title: 'Bad Loop',
      titleAr: 'حلقة خاطئة',
      category: 'non_excusable',
      startDate: '2026-04-01',
      durationDays: 5,
      calendarId: null,
      status: 'draft',
      links: [
        // A3030 -> fragnet -> A3010 creates cycle!
        { id: 'c1', direction: 'predecessor', activityId: 'act-3030', type: 'FS', lagDays: 0 },
        { id: 'c2', direction: 'successor', activityId: 'act-3010', type: 'FS', lagDays: 0 },
      ],
      createdAt: '',
    };

    const report = runTimeImpactAnalysis(seed, [cycleEvent]);
    expect(report.ok).toBe(false);
    if (!report.ok) {
      expect(report.message).toContain('cycle');
      expect(report.cycleActivityCodes.length).toBeGreaterThan(0);
    }
  });
});
