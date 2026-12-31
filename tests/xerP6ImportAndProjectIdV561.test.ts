import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import { exportXer, parseXer, validateXerForP6Import } from '@/engine/xerParser';
import { useProjectStore } from '@/store/useProjectStore';

describe('StartPlan v5.6.1 — Primavera P6 Professional 23 .XER Export & Project ID Edit', () => {
  it('exports strict P6-compatible .xer passing validateXerForP6Import (project_flag=Y, CRLF, no BOM, parity)', () => {
    const bundle = buildSeedProjectBundle();
    // Inject stray tabs/newlines inside an activity name and verify sanitization
    const dirtyBundle = {
      ...bundle,
      activities: bundle.activities.map((a, i) =>
        i === 0 ? { ...a, name: 'Site\tKickoff\r\nLine2' } : a,
      ),
    };
    const sched = computeSchedule(dirtyBundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const xer = exportXer(dirtyBundle, sched);
    expect(xer.startsWith('\uFEFF')).toBe(false);
    expect(xer.startsWith('ERMHDR\t23.12\t')).toBe(true);
    expect(xer.endsWith('%E\r\n')).toBe(true);

    const validation = validateXerForP6Import(xer);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);
    expect(validation.projectCount).toBe(1);
    expect(validation.tableCounts['CURRTYPE']).toBeGreaterThanOrEqual(1);
    expect(validation.tableCounts['CALENDAR']).toBeGreaterThanOrEqual(1);
    expect(validation.tableCounts['PROJECT']).toBe(1);
    expect(validation.tableCounts['PROJWBS']).toBe(bundle.wbsNodes.length);
    expect(validation.tableCounts['TASK']).toBe(bundle.activities.length);

    // Confirm PROJECT row explicitly contains project_flag=Y and required P6 columns
    const lines = xer.split('\r\n');
    const projIdx = lines.indexOf('%T\tPROJECT');
    const projFields = lines[projIdx + 1]!.slice(3).split('\t');
    const projVals = lines[projIdx + 2]!.slice(3).split('\t');
    expect(projFields.length).toBe(projVals.length);
    const projMap = Object.fromEntries(projFields.map((f, i) => [f, projVals[i]]));
    expect(projMap['project_flag']).toBe('Y');
    expect(projMap['proj_id']).toBe('1');
    expect(projMap['proj_short_name']).toBe(bundle.project.code);
    expect(projMap['curr_id']).toMatch(/^\d+$/);
    expect(projMap['clndr_id']).toMatch(/^\d+$/);
    expect(projMap['plan_start_date']).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(projMap['last_recalc_date']).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(projMap['export_flag']).toBe('Y');
    expect(projMap['def_rate_type']).toBe('COST_PER_QTY');

    // Confirm strict table order: CURRTYPE < CALENDAR < PROJECT < PROJWBS < RSRC < ACTVTYPE < TASK < TASKPROC < TASKPRED < TASKRSRC < TASKACTV
    const order = ['CURRTYPE', 'CALENDAR', 'PROJECT', 'PROJWBS', 'RSRC', 'ACTVTYPE', 'TASK', 'TASKPROC', 'TASKPRED', 'TASKRSRC', 'TASKACTV']
      .map((t) => lines.indexOf(`%T\t${t}`))
      .filter((idx) => idx >= 0);
    for (let i = 1; i < order.length; i++) {
      expect(order[i]!).toBeGreaterThan(order[i - 1]!);
    }

    // Confirm dirty tab/newline text was sanitized and round-trips cleanly
    const reimp = parseXer(xer);
    expect(reimp.bundle.activities[0]!.name).not.toMatch(/[\t\r\n]/);
    expect(reimp.bundle.activities.length).toBe(bundle.activities.length);
  });

  it('catches missing project_flag, BOM, non-CRLF, and mismatched columns in validateXerForP6Import', () => {
    const bundle = buildSeedProjectBundle();
    const sched = computeSchedule(bundle);
    if (!sched.ok) throw new Error('schedule failed');
    const goodXer = exportXer(bundle, sched);

    const bomBad = `\uFEFF${goodXer}`;
    expect(validateXerForP6Import(bomBad).ok).toBe(false);

    const lfBad = goodXer.replace(/\r\n/g, '\n');
    expect(validateXerForP6Import(lfBad).ok).toBe(false);

    const noFlag = goodXer.replace('\tY\tN\tY\tY\t.\t', '\tN\tN\tY\tY\t.\t');
    const noFlagRes = validateXerForP6Import(noFlag);
    expect(noFlagRes.ok).toBe(false);
    expect(noFlagRes.projectCount).toBe(0);
    expect(noFlagRes.errors.some((e) => e.includes('project_flag'))).toBe(true);
  });

  it('applies optional projShortName override to both PROJECT and root PROJWBS without mutating source bundle', () => {
    const bundle = buildSeedProjectBundle();
    const originalCode = bundle.project.code;
    const sched = computeSchedule(bundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const xer = exportXer(bundle, sched, { projShortName: 'NEW-COPY-2027' });
    const validation = validateXerForP6Import(xer);
    expect(validation.ok).toBe(true);

    const reimp = parseXer(xer);
    expect(reimp.bundle.project.code).toBe('NEW-COPY-2027');
    const rootWbs = reimp.bundle.wbsNodes.find((w) => w.parentId === null)!;
    expect(rootWbs.code).toBe('NEW-COPY-2027');

    // Source bundle untouched
    expect(bundle.project.code).toBe(originalCode);
  });

  it('handles empty exchangeRates, empty calendars, missing root WBS, and duplicate task codes safely', () => {
    const bundle = buildSeedProjectBundle();
    const stripped = {
      ...bundle,
      exchangeRates: [],
      calendars: [],
      wbsNodes: bundle.wbsNodes.map((w) => ({ ...w, parentId: 'MISSING-PARENT' })),
      activities: bundle.activities.slice(0, 3).map((a) => ({ ...a, activityCode: 'DUP' })),
      dependencies: [],
      assignments: [],
      activityCodeTypes: [],
      activityCodeValues: [],
      activitySteps: [],
    };
    const xer = exportXer(stripped, null);
    const validation = validateXerForP6Import(xer);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);
    expect(validation.projectCount).toBe(1);
    expect(validation.tableCounts['CURRTYPE']).toBe(1);
    expect(validation.tableCounts['CALENDAR']).toBe(1);
    expect(validation.tableCounts['TASK']).toBe(3);
  });

  it('rejects empty, overly long, and duplicate (case-insensitive) Project IDs in store.renameProject', async () => {
    const prev = useProjectStore.getState();
    useProjectStore.setState({
      projectSummaries: [
        {
          id: 'p-1',
          epsId: 'eps-gen',
          code: 'TOWER-A',
          name: 'Tower A',
          nameAr: 'برج أ',
          startDate: '2026-01-01',
          finishDate: '2026-06-01',
          dataDate: '2026-01-01',
          activityCount: 10,
          updatedAt: '',
        },
        {
          id: 'p-2',
          epsId: 'eps-gen',
          code: 'TOWER-B',
          name: 'Tower B',
          nameAr: 'برج ب',
          startDate: '2026-01-01',
          finishDate: '2026-06-01',
          dataDate: '2026-01-01',
          activityCount: 5,
          updatedAt: '',
        },
      ],
    });
    try {
      const emptyRes = await useProjectStore.getState().renameProject('p-1', { code: '   ', name: 'Tower A' });
      expect(emptyRes.ok).toBe(false);

      const longRes = await useProjectStore.getState().renameProject('p-1', { code: 'X'.repeat(41), name: 'Tower A' });
      expect(longRes.ok).toBe(false);

      const dupRes = await useProjectStore.getState().renameProject('p-1', { code: 'tower-b', name: 'Tower A' });
      expect(dupRes.ok).toBe(false);
      expect(dupRes.error).toMatch(/already exists/i);
    } finally {
      useProjectStore.setState({ projectSummaries: prev.projectSummaries });
    }
  });
});
