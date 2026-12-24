import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import { exportMspXml, parseMspXml } from '@/engine/mspXmlParser';

describe('Microsoft Project XML (MSPDI) Parser & Serializer', () => {
  it('losslessly round-trips WBS hierarchy, tasks, durations, links, resources, and costs via .xml', () => {
    const seed = buildSeedProjectBundle();
    const sched = computeSchedule(seed);
    if (!sched.ok) throw new Error('Seed schedule failed');

    const xml = exportMspXml(seed, sched);
    expect(xml).toContain('xmlns="http://schemas.microsoft.com/project"');
    expect(xml).toContain('<Tasks>');
    expect(xml).toContain('<PredecessorLink>');
    expect(xml).toContain('<Resources>');
    expect(xml).toContain('<Assignments>');

    const reimported = parseMspXml(xml);
    const b = reimported.bundle;

    expect(b.wbsNodes.length).toBe(seed.wbsNodes.length);
    expect(b.activities.length).toBe(seed.activities.length);
    expect(b.dependencies.length).toBe(seed.dependencies.length);
    expect(b.resources.length).toBe(seed.resources.length);
    expect(b.assignments.length).toBe(seed.assignments.length);
    expect(b.calendars.length).toBe(seed.calendars.length);

    // Verify exact duration & % complete match
    const origA3020 = seed.activities.find((a) => a.activityCode === 'A3020')!;
    const impA3020 = b.activities.find((a) => a.activityCode === 'A3020')!;
    expect(impA3020.durationDays).toBe(origA3020.durationDays);
    expect(impA3020.physicalPercentComplete).toBe(origA3020.physicalPercentComplete);

    // Verify all 4 link types & lag/lead survived XML round-trip
    const depTypes = new Set(b.dependencies.map((d) => d.type));
    expect(depTypes.has('FS')).toBe(true);
    expect(depTypes.has('SS')).toBe(true);
    expect(depTypes.has('FF')).toBe(true);
    expect(depTypes.has('SF')).toBe(true);
    expect(b.dependencies.some((d) => d.lagDays < 0)).toBe(true);
    expect(b.dependencies.some((d) => d.lagDays > 0)).toBe(true);

    // Verify fixed cost converted to Base Currency survived (e.g. A4030 EUR -> USD)
    const impA4030 = b.activities.find((a) => a.activityCode === 'A4030')!;
    expect(impA4030.fixedCost).toBeCloseTo(145_000 * 1.085, 0);

    // Verify CPM schedules re-imported MSP XML with matching duration
    const schedAfter = computeSchedule(b);
    expect(schedAfter.ok).toBe(true);
    if (schedAfter.ok) {
      expect(schedAfter.projectDurationDays).toBe(sched.projectDurationDays);
    }
  });
});
