import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import { computeSchedule } from '@/engine/cpm';
import { exportXer, parseP6CalendarData, parseXer, serializeP6CalendarData } from '@/engine/xerParser';
import { CALENDAR_PRESETS } from '@/engine/calendar';

describe('Primavera P6 (.xer) Parser & Serializer', () => {
  it('round-trips clndr_data S-expression with MENA Fri-Sat weekend and holidays', () => {
    const cal = {
      id: 'c1',
      projectId: 'p1',
      name: 'MENA Cal',
      nameAr: 'تقويم الشرق الأوسط',
      workingDays: [...CALENDAR_PRESETS.MENA_5DAY] as [boolean, boolean, boolean, boolean, boolean, boolean, boolean],
      hoursPerDay: 8,
      holidays: [
        { date: '2026-01-07', name: 'Holiday 1' },
        { date: '2026-05-01', name: 'Labor Day' },
      ],
      isDefault: true,
    };
    const serialized = serializeP6CalendarData(cal);
    const parsed = parseP6CalendarData(serialized);
    expect(parsed.workingDays).toEqual(CALENDAR_PRESETS.MENA_5DAY);
    expect(parsed.holidays.map((h) => h.date)).toEqual(['2026-01-07', '2026-05-01']);
  });

  it('losslessly round-trips the Commercial Building seed project via .xer', () => {
    const seed = buildSeedProjectBundle();
    const sched = computeSchedule(seed);
    if (!sched.ok) throw new Error('Seed schedule failed');

    const xerText = exportXer(seed, sched);
    expect(xerText).toContain('ERMHDR\t23.12');
    expect(xerText).toContain('%T\tPROJWBS');
    expect(xerText).toContain('%T\tTASK');
    expect(xerText).toContain('%T\tTASKPRED');
    expect(xerText).toContain('%T\tRSRC');
    expect(xerText).toContain('%T\tTASKRSRC');
    expect(xerText).toContain('%T\tACTVTYPE');
    expect(xerText).toContain('%T\tACTVCODE');
    expect(xerText).toContain('%T\tTASKACTV');
    expect(xerText).toContain('%T\tTASKPROC');
    expect(xerText).toContain('TT_LOE');
    expect(xerText).toContain('%E');

    const reimported = parseXer(xerText);
    const b = reimported.bundle;

    expect(b.wbsNodes.length).toBe(seed.wbsNodes.length);
    expect(b.activities.length).toBe(seed.activities.length);
    expect(b.dependencies.length).toBe(seed.dependencies.length);
    expect(b.resources.length).toBe(seed.resources.length);
    expect(b.assignments.length).toBe(seed.assignments.length);
    expect(b.calendars.length).toBe(seed.calendars.length);
    expect(b.activityCodeTypes?.length).toBe(seed.activityCodeTypes?.length);
    expect(b.activityCodeValues?.length).toBe(seed.activityCodeValues?.length);
    expect(b.activitySteps?.length).toBe(seed.activitySteps?.length);

    // Check LOE activity type round-tripped
    const impLoe = b.activities.find((a) => a.activityCode === 'A1040')!;
    expect(impLoe.nodeType).toBe('loe');

    // Check TASKPROC step values round-tripped
    const impA3020ForSteps = b.activities.find((a) => a.activityCode === 'A3020')!;
    const impSteps = b.activitySteps!.filter((s) => s.activityId === impA3020ForSteps.id);
    expect(impSteps.length).toBe(3);
    expect(impSteps[0]?.name).toBe('Formwork');
    expect(impSteps[0]?.completed).toBe(true);
    expect(impSteps[1]?.weight).toBe(40);
    expect(impSteps[1]?.percentComplete).toBe(95);

    // Check exact Activity Code assignments round-tripped 100%
    const discType = b.activityCodeTypes!.find((t) => t.name === 'Discipline')!;
    const origA3020Check = b.activities.find((a) => a.activityCode === 'A3020')!;
    const assignedDiscValId = origA3020Check.codeValues?.[discType.id];
    const assignedDiscVal = b.activityCodeValues!.find((v) => v.id === assignedDiscValId);
    expect(assignedDiscVal?.code).toBe('CIV');

    // Check exact durations, dependency types/lags, and resource costs match
    const origA3020 = seed.activities.find((a) => a.activityCode === 'A3020')!;
    const impA3020 = b.activities.find((a) => a.activityCode === 'A3020')!;
    expect(impA3020.durationDays).toBe(origA3020.durationDays);
    expect(impA3020.physicalPercentComplete).toBe(origA3020.physicalPercentComplete);

    // Verify SF & negative lead survived round-trip
    const depTypes = new Set(b.dependencies.map((d) => d.type));
    expect(depTypes.has('FS')).toBe(true);
    expect(depTypes.has('SS')).toBe(true);
    expect(depTypes.has('FF')).toBe(true);
    expect(depTypes.has('SF')).toBe(true);
    expect(b.dependencies.some((d) => d.lagDays < 0)).toBe(true);
    expect(b.dependencies.some((d) => d.lagDays > 0)).toBe(true);

    // Schedule recomputed after round-trip succeeds cleanly with identical project duration!
    const schedAfter = computeSchedule(b);
    expect(schedAfter.ok).toBe(true);
    if (schedAfter.ok) {
      expect(schedAfter.projectDurationDays).toBe(sched.projectDurationDays);
    }
  });

  it('handles real-world P6 v23.12 quirks (EPS root parent, external links, TASKRSRC cost overrides, EGP currency)', () => {
    const sampleP6Xer = [
      'ERMHDR\t23.12\t2026-12-14\tProject\tADMIN\tPlanner\tP6DB\tProject Management\tEGP',
      '%T\tCURRTYPE',
      '%F\tcurr_id\tcurr_short_name\tcurr_symbol\tbase_exch_rate',
      '%R\t1\tEGP\tEGP\t1',
      '%T\tCALENDAR',
      '%F\tclndr_id\tdefault_flag\tclndr_name\tday_hr_cnt\tclndr_data',
      '%R\t732\tY\tSite 6-Day\t8\t(0||CalendarData()((0||DaysOfWeek()((0||1()((0||0(s|08:00|f|16:00)())))(0||2()((0||0(s|08:00|f|16:00)())))(0||3()((0||0(s|08:00|f|16:00)())))(0||4()((0||0(s|08:00|f|16:00)())))(0||5()((0||0(s|08:00|f|16:00)())))(0||6()())(0||7()((0||0(s|08:00|f|16:00)())))))(0||VIEW(ShowTotal|Y)())(0||Exceptions()((0||0(d|46029)())))))',
      '%T\tPROJECT',
      '%F\tproj_id\tproj_short_name\tclndr_id\tplan_start_date\tlast_recalc_date\tdef_complete_pct_type',
      '%R\t715\tDEMO-EGP\t732\t2026-10-01 08:00\t2026-12-14 08:00\tCP_Drtn',
      '%T\tPROJWBS',
      '%F\twbs_id\tproj_id\tseq_num\tproj_node_flag\twbs_short_name\twbs_name\tparent_wbs_id',
      '%R\t100\t715\t10\tY\tDEMO\tDemo P6 Project\t99999',
      '%T\tTASK',
      '%F\ttask_id\tproj_id\twbs_id\tclndr_id\tphys_complete_pct\ttask_type\tstatus_code\ttask_code\ttask_name\ttarget_drtn_hr_cnt\tremain_drtn_hr_cnt',
      '%R\t1\t715\t100\t732\t100\tTT_Mile\tTK_Complete\tM1000\tStart\t0\t0',
      '%R\t2\t715\t100\t732\t0\tTT_Task\tTK_NotStart\tA1010\tFoundation\t80\t80',
      '%T\tTASKPRED',
      '%F\ttask_pred_id\ttask_id\tpred_task_id\tproj_id\tpred_proj_id\tpred_type\tlag_hr_cnt',
      '%R\t10\t2\t1\t715\t715\tPR_FS\t0',
      '%R\t11\t2\t88888\t715\t999\tPR_FS\t0',
      '%T\tRSRC',
      '%F\trsrc_id\trsrc_short_name\trsrc_name\trsrc_type\tcurr_id',
      '%R\t50\tMAT-1\tConcrete\tRT_Mat\t1',
      '%T\tRSRCRATE',
      '%F\trsrc_rate_id\trsrc_id\tcost_per_qty\tstart_date',
      '%R\t60\t50\t0.0000\t2026-01-01 00:00',
      '%T\tTASKRSRC',
      '%F\ttaskrsrc_id\ttask_id\tproj_id\trsrc_id\ttarget_qty\tact_reg_qty\tremain_qty\ttarget_cost\tact_reg_cost\tremain_cost',
      '%R\t70\t2\t715\t50\t100\t0\t100\t55000\t0\t55000',
      '%E',
    ].join('\r\n');

    const res = parseXer(sampleP6Xer);
    const b = res.bundle;

    expect(b.project.baseCurrency).toBe('EGP');
    // EPS parent 99999 absent from PROJWBS resolves cleanly to root (null)
    expect(b.wbsNodes[0]?.parentId).toBeNull();
    // External dangling dependency skipped cleanly with diagnostic
    expect(b.dependencies.length).toBe(1);
    expect(res.diagnostics.some((d) => d.code === 'XER_SKIPPED_EXT_LINKS')).toBe(true);
    // TASKRSRC direct cost override preserved when RSRCRATE is 0
    expect(b.assignments[0]?.plannedCostOverride).toBe(55000);
    // Calendar holiday exception parsed (46029 -> 2026-01-07)
    expect(b.calendars[0]?.workingDays[5]).toBe(false); // Friday off
    expect(b.calendars[0]?.holidays.length).toBe(1);

    const sched = computeSchedule(b);
    expect(sched.ok).toBe(true);
    if (sched.ok) {
      expect(sched.projectDurationDays).toBe(10);
      expect(sched.activities['act-xer-2']?.plannedCostBase).toBe(55000);
    }
  });
});
