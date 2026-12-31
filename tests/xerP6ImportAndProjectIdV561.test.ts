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
    expect(xer.startsWith('ERMHDR\t8.1\t')).toBe(true);
    expect(xer.endsWith('%E\r\n')).toBe(true);

    const validation = validateXerForP6Import(xer);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);
    expect(validation.projectCount).toBe(1);
    expect(validation.tableCounts['CURRTYPE']).toBeGreaterThanOrEqual(1);
    expect(validation.tableCounts['FINTMPL']).toBe(1);
    expect(validation.tableCounts['OBS']).toBe(1);
    expect(validation.tableCounts['CALENDAR']).toBeGreaterThanOrEqual(1);
    expect(validation.tableCounts['SCHEDOPTIONS']).toBe(1);
    expect(validation.tableCounts['PROJECT']).toBe(1);
    expect(validation.tableCounts['PROJWBS']).toBe(bundle.wbsNodes.length);
    expect(validation.tableCounts['TASK']).toBe(bundle.activities.length);

    // Confirm PROJECT row has project_flag=Y, guid, fintmpl_id, loaded_scope_level, plan_end_date='', and NO curr_id
    const lines = xer.split('\r\n');
    const projIdx = lines.indexOf('%T\tPROJECT');
    const projFields = lines[projIdx + 1]!.slice(3).split('\t');
    const projVals = lines[projIdx + 2]!.slice(3).split('\t');
    expect(projFields.length).toBe(projVals.length);
    expect(projFields).not.toContain('curr_id');
    const projMap = Object.fromEntries(projFields.map((f, i) => [f, projVals[i]]));
    expect(projMap['project_flag']).toBe('Y');
    expect(projMap['proj_id']).toBe('1');
    expect(projMap['fintmpl_id']).toBe('1');
    expect(projMap['loaded_scope_level']).toBe('7');
    expect(projMap['plan_end_date']).toBe('');
    expect(projMap['scd_end_date']).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(projMap['last_schedule_date']).toBe(projMap['last_recalc_date']);
    expect(projMap['guid']).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(projMap['proj_short_name']).toBe(bundle.project.code);
    expect(projMap['clndr_id']).toMatch(/^\d+$/);
    expect(projMap['plan_start_date']).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(projMap['last_recalc_date']).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(projMap['export_flag']).toBe('Y');
    expect(projMap['def_rate_type']).toBe('COST_PER_QTY');

    // Confirm exact 1-for-1 P6 table order
    const order = ['CURRTYPE', 'FINTMPL', 'OBS', 'PROJECT', 'CALENDAR', 'SCHEDOPTIONS', 'PROJWBS', 'RSRC', 'RSRCRATE', 'ACTVTYPE', 'ACTVCODE', 'TASK', 'TASKPROC', 'TASKPRED', 'TASKRSRC', 'TASKACTV']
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
    expect(validation.tableCounts['OBS']).toBe(1);
    expect(validation.tableCounts['CALENDAR']).toBe(1);
    expect(validation.tableCounts['TASK']).toBe(3);
  });

  it('topologically sorts shuffled/reverse-order multi-level WBS with root strictly at index 0 (v5.6.2)', () => {
    const bundle = buildSeedProjectBundle();
    // Reverse order & create a 4-level deep hierarchy where children appear BEFORE parents!
    const deepWbs = [
      { id: 'w-l4', projectId: bundle.project.id, parentId: 'w-l3', code: 'L4', name: 'Level 4', nameAr: '4', sortOrder: 40, isCollapsed: false },
      { id: 'w-l3', projectId: bundle.project.id, parentId: 'w-l2', code: 'L3', name: 'Level 3', nameAr: '3', sortOrder: 30, isCollapsed: false },
      { id: 'w-l2', projectId: bundle.project.id, parentId: 'w-root', code: 'L2', name: 'Level 2', nameAr: '2', sortOrder: 20, isCollapsed: false },
      { id: 'w-root', projectId: bundle.project.id, parentId: null, code: 'ROOT', name: 'Root', nameAr: 'جذر', sortOrder: 10, isCollapsed: false },
    ];
    const xer = exportXer({
      ...bundle,
      wbsNodes: deepWbs,
      activities: bundle.activities.slice(0, 2).map((a) => ({ ...a, wbsId: 'w-l4' })),
      dependencies: [],
      assignments: [],
      activityCodeTypes: [],
      activityCodeValues: [],
      activitySteps: [],
    });
    const validation = validateXerForP6Import(xer);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);

    const lines = xer.split('\r\n');
    const wbsIdx = lines.indexOf('%T\tPROJWBS');
    const wbsFields = lines[wbsIdx + 1]!.slice(3).split('\t');
    const shortIdx = wbsFields.indexOf('wbs_short_name');
    const flagIdx = wbsFields.indexOf('proj_node_flag');
    const statusIdx = wbsFields.indexOf('status_code');
    const obsIdx = wbsFields.indexOf('obs_id');
    const estWtIdx = wbsFields.indexOf('est_wt');
    const guidIdx = wbsFields.indexOf('guid');
    const exportedRows: string[][] = [];
    for (let i = wbsIdx + 2; i < lines.length && lines[i]!.startsWith('%R\t'); i++) {
      exportedRows.push(lines[i]!.slice(3).split('\t'));
    }
    expect(exportedRows.length).toBe(4);
    expect(exportedRows[0]![flagIdx]).toBe('Y');
    expect(exportedRows[0]![statusIdx]).toBe('WS_Open');
    expect(exportedRows[0]![obsIdx]).toBe('1');
    expect(exportedRows[0]![estWtIdx]).toBe('1');
    expect(exportedRows[0]![guidIdx]).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(exportedRows.map((r) => r[shortIdx])).toEqual([bundle.project.code, 'L2', 'L3', 'L4']);

    // Validator must catch inverted WBS order, PROJECT.curr_id, missing OBS, FINTMPL, SCHEDOPTIONS
    const badCurr = xer.replace('\tproj_short_name\t', '\tcurr_id\tproj_short_name\t');
    expect(validateXerForP6Import(badCurr).errors.some((e) => e.includes('curr_id'))).toBe(true);
    const noObs = xer.replace(/%T\tOBS\r\n%F\t[^\r\n]+\r\n%R\t[^\r\n]+\r\n/, '');
    expect(validateXerForP6Import(noObs).errors.some((e) => e.includes('OBS'))).toBe(true);
    const noFin = xer.replace(/%T\tFINTMPL\r\n%F\t[^\r\n]+\r\n%R\t[^\r\n]+\r\n/, '');
    expect(validateXerForP6Import(noFin).errors.some((e) => e.includes('FINTMPL'))).toBe(true);
    const noSched = xer.replace(/%T\tSCHEDOPTIONS\r\n%F\t[^\r\n]+\r\n%R\t[^\r\n]+\r\n/, '');
    expect(validateXerForP6Import(noSched).errors.some((e) => e.includes('SCHEDOPTIONS'))).toBe(true);
    const badOrder = xer.replace(
      lines[wbsIdx + 2]! + '\r\n' + lines[wbsIdx + 3]!,
      lines[wbsIdx + 3]! + '\r\n' + lines[wbsIdx + 2]!,
    );
    expect(validateXerForP6Import(badOrder).errors.some((e) => e.includes('index 0'))).toBe(true);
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

  it('mirrors identical act_start_date & act_end_date (and target dates) on completed TT_Mile & TT_FinMile (v5.7.1)', () => {
    const bundle = buildSeedProjectBundle();
    const startMile = {
      ...bundle.activities[0]!,
      id: 'm-s',
      activityCode: 'M-S',
      nodeType: 'milestone' as const,
      p6ActivityType: 'TT_Mile' as const,
      milestoneType: 'start' as const,
      durationDays: 0,
      actualStart: '2026-01-04 08:00',
      actualFinish: undefined,
      physicalPercentComplete: 100,
    };
    const finMile = {
      ...bundle.activities[0]!,
      id: 'm-f',
      activityCode: 'M-F',
      nodeType: 'milestone' as const,
      p6ActivityType: 'TT_FinMile' as const,
      milestoneType: 'finish' as const,
      durationDays: 0,
      actualStart: undefined,
      actualFinish: '2026-01-20 16:00',
      physicalPercentComplete: 100,
    };
    const testBundle = {
      ...bundle,
      activities: [startMile, finMile],
      dependencies: [],
      assignments: [],
      activityCodeTypes: [],
      activityCodeValues: [],
      activitySteps: [],
    };
    const sched = computeSchedule(testBundle);
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;

    const xer = exportXer(testBundle, sched);
    const val = validateXerForP6Import(xer);
    expect(val.errors).toEqual([]);
    expect(val.ok).toBe(true);

    const lines = xer.split('\r\n');
    const tIdx = lines.indexOf('%T\tTASK');
    const fields = lines[tIdx + 1]!.slice(3).split('\t');
    const rowByCode = new Map<string, Record<string, string>>();
    for (let i = tIdx + 2; i < lines.length && lines[i]!.startsWith('%R\t'); i++) {
      const vals = lines[i]!.slice(3).split('\t');
      const rec = Object.fromEntries(fields.map((f, idx) => [f, vals[idx] ?? '']));
      rowByCode.set(rec['task_code']!, rec);
    }

    const msRow = rowByCode.get('M-S')!;
    expect(msRow['status_code']).toBe('TK_Complete');
    expect(msRow['act_start_date']).toBe('2026-01-04 08:00');
    expect(msRow['act_end_date']).toBe('2026-01-04 08:00');
    expect(msRow['target_start_date']).toBe('2026-01-04 08:00');
    expect(msRow['target_end_date']).toBe('2026-01-04 08:00');

    const mfRow = rowByCode.get('M-F')!;
    expect(mfRow['status_code']).toBe('TK_Complete');
    expect(mfRow['act_start_date']).toBe('2026-01-20 16:00');
    expect(mfRow['act_end_date']).toBe('2026-01-20 16:00');
    expect(mfRow['target_start_date']).toBe('2026-01-20 16:00');
    expect(mfRow['target_end_date']).toBe('2026-01-20 16:00');

    // Import preserves StartPlan's single-date milestone UI model
    const reimp = new Map(parseXer(xer).bundle.activities.map((a) => [a.activityCode, a]));
    expect(reimp.get('M-S')!.actualStart).toBe('2026-01-04');
    expect(reimp.get('M-S')!.actualFinish).toBeUndefined();
    expect(reimp.get('M-F')!.actualStart).toBeUndefined();
    expect(reimp.get('M-F')!.actualFinish).toBe('2026-01-20');

    // Validator MUST reject completed milestone with blank act_end_date or blank act_start_date
    const blankEnd = xer.replace('\t2026-01-04 08:00\t2026-01-04 08:00\t2026-01-04 08:00\t2026-01-04 08:00\t', '\t2026-01-04 08:00\t2026-01-04 08:00\t2026-01-04 08:00\t\t');
    expect(validateXerForP6Import(blankEnd).errors.some((e) => e.includes('M-S'))).toBe(true);
    const blankStart = xer.replace('\t2026-01-20 16:00\t2026-01-20 16:00\t2026-01-20 16:00\t2026-01-20 16:00\t', '\t2026-01-20 16:00\t2026-01-20 16:00\t\t2026-01-20 16:00\t');
    expect(validateXerForP6Import(blankStart).errors.some((e) => e.includes('M-F'))).toBe(true);
  });
});
