/**
 * Pure TypeScript Microsoft Project XML (MSPDI) Parser & Serializer.
 *
 * Uses a self-contained pure-TS XML element parser/escaper (zero browser DOMParser dependency),
 * ensuring 100% identical behavior in both Node/Vitest and browsers.
 *
 * Maps:
 * - <Project> (<Name>, <StartDate>, <StatusDate>, <CurrencyCode>, <CalendarUID>, <MinutesPerDay>)
 * - <Calendars>/<Calendar> (<WeekDays>, <Exceptions>)
 * - <Tasks>/<Task> (OutlineLevel -> WBS hierarchy, Summary, Milestone, ISO-8601 Duration, FixedCost, % Complete)
 * - <PredecessorLink> (Type: 0=FF, 1=FS, 2=SF, 3=SS; LinkLag in tenths of a minute)
 * - <Resources>/<Resource> (Type: 0=Material, 1=Work/Labor, 2=Cost/Fixed; StandardRate, MaterialLabel)
 * - <Assignments>/<Assignment> (Units, Work, ActualWork, RemainingWork, Cost, ActualCost, RemainingCost)
 */

import type {
  Activity,
  Dependency,
  DependencyType,
  ExchangeRate,
  HolidayException,
  Project,
  Resource,
  ResourceAssignment,
  ResourceType,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ImportDiagnostic, ImportResult, ProjectBundle } from '@/types/io';
import { constraintRequiresDate, mspXmlConstraintToP6 } from '@/utils/constraints';
import type { ScheduleResult } from '@/types/schedule';
import { extractISODate, formatISODate, parseISODate } from './dateUtils';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Extract all top-level occurrences of `<tag>...</tag>` within `xml`. */
function extractBlocks(xml: string, tag: string): string[] {
  const results: string[] = [];
  const openRe = new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'g');
  const closeToken = `</${tag}>`;
  let match: RegExpExecArray | null;

  while ((match = openRe.exec(xml)) !== null) {
    const start = match.index + match[0].length;
    if (match[0].endsWith('/>')) continue;
    const end = xml.indexOf(closeToken, start);
    if (end === -1) break;
    results.push(xml.slice(start, end));
    openRe.lastIndex = end + closeToken.length;
  }
  return results;
}

/** Extract first direct text value of `<tag>value</tag>`. */
function getTagText(xml: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`);
  const m = re.exec(xml);
  return m ? unescapeXml(m[1]!.trim()) : undefined;
}

/** Parse ISO-8601 MSP duration `PTnHnMnS` to hours. */
function parseIsoDurationHours(iso: string | undefined): number {
  if (!iso) return 0;
  const m = /P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?/.exec(iso);
  if (!m) return 0;
  const days = Number(m[1] ?? 0);
  const hours = Number(m[2] ?? 0);
  const minutes = Number(m[3] ?? 0);
  const seconds = Number(m[4] ?? 0);
  return days * 24 + hours + minutes / 60 + seconds / 3600;
}

function formatIsoDurationHours(hours: number): string {
  const h = Math.max(0, Math.round(hours * 100) / 100);
  const wholeH = Math.floor(h);
  const mins = Math.round((h - wholeH) * 60);
  return `PT${wholeH}H${mins}M0S`;
}

function mspPredTypeToDomain(typeCode: number): DependencyType {
  switch (typeCode) {
    case 0:
      return 'FF';
    case 2:
      return 'SF';
    case 3:
      return 'SS';
    default:
      return 'FS';
  }
}

function domainPredTypeToMsp(type: DependencyType): number {
  switch (type) {
    case 'FF':
      return 0;
    case 'SF':
      return 2;
    case 'SS':
      return 3;
    default:
      return 1;
  }
}

/**
 * Parse a Microsoft Project XML (MSPDI) string into a StartPlan `ProjectBundle`.
 */
export function parseMspXml(xml: string): ImportResult {
  const diagnostics: ImportDiagnostic[] = [];
  const now = new Date().toISOString();

  if (!xml.includes('<Project')) {
    throw new Error('Invalid MS Project XML: missing <Project> root element.');
  }

  const projectId = `proj-msp-${Date.now()}`;
  const minutesPerDay = Number(getTagText(xml, 'MinutesPerDay') ?? 480) || 480;
  const hoursPerDay = Math.max(1, minutesPerDay / 60);
  const baseCurrency = (getTagText(xml, 'CurrencyCode') ?? 'USD').toUpperCase().trim() || 'USD';
  const startRaw = getTagText(xml, 'StartDate');
  const statusRaw = getTagText(xml, 'StatusDate');
  const projectStart = startRaw ? extractISODate(startRaw) : formatISODate(parseISODate('2026-01-01'));
  const dataDate = statusRaw ? extractISODate(statusRaw) : projectStart;
  const projectName = getTagText(xml, 'Name') ?? getTagText(xml, 'Title') ?? 'Imported MS Project';
  const defaultCalUid = getTagText(xml, 'CalendarUID') ?? '1';

  // Calendars
  const calendarsSection = extractBlocks(xml, 'Calendars')[0] ?? '';
  const calBlocks = extractBlocks(calendarsSection, 'Calendar');
  const calUidMap = new Map<string, string>();
  const calendars: WorkCalendar[] = [];

  for (const cb of calBlocks) {
    const uid = getTagText(cb, 'UID') ?? String(calendars.length + 1);
    const id = `cal-msp-${uid}`;
    const name = getTagText(cb, 'Name') ?? `Calendar ${uid}`;
    const workingDays: [boolean, boolean, boolean, boolean, boolean, boolean, boolean] = [
      false, true, true, true, true, true, false,
    ];
    const wdSection = extractBlocks(cb, 'WeekDays')[0] ?? '';
    for (const wdb of extractBlocks(wdSection, 'WeekDay')) {
      const dayType = Number(getTagText(wdb, 'DayType') ?? 0); // 1=Sun .. 7=Sat
      const dayWorking = getTagText(wdb, 'DayWorking') === '1';
      if (dayType >= 1 && dayType <= 7) {
        workingDays[dayType - 1] = dayWorking;
      }
    }

    const holidays: HolidayException[] = [];
    const excSection = extractBlocks(cb, 'Exceptions')[0] ?? '';
    for (const eb of extractBlocks(excSection, 'Exception')) {
      const excName = getTagText(eb, 'Name') ?? 'Holiday';
      const tp = extractBlocks(eb, 'TimePeriod')[0] ?? '';
      const from = getTagText(tp, 'FromDate');
      const to = getTagText(tp, 'ToDate');
      if (from) {
        const fEpoch = parseISODate(extractISODate(from));
        const tEpoch = to ? parseISODate(extractISODate(to)) : fEpoch;
        for (let e = fEpoch; e <= Math.min(tEpoch, fEpoch + 30); e++) {
          holidays.push({ date: formatISODate(e), name: excName, nameAr: excName });
        }
      }
    }

    calUidMap.set(uid, id);
    calendars.push({
      id,
      projectId,
      name,
      nameAr: name,
      workingDays,
      hoursPerDay,
      holidays,
      isDefault: uid === defaultCalUid,
    });
  }

  if (calendars.length === 0) {
    calendars.push({
      id: 'cal-msp-default',
      projectId,
      name: 'Standard Calendar',
      nameAr: 'التقويم القياسي',
      workingDays: [true, true, true, true, true, false, false],
      hoursPerDay,
      holidays: [],
      isDefault: true,
    });
  }

  const defaultCalendarId =
    calUidMap.get(defaultCalUid) ??
    calendars.find((c) => c.isDefault)?.id ??
    calendars[0]!.id;
  for (const c of calendars) c.isDefault = c.id === defaultCalendarId;

  // Tasks & OutlineLevel WBS reconstruction
  const tasksSection = extractBlocks(xml, 'Tasks')[0] ?? '';
  const taskBlocks = extractBlocks(tasksSection, 'Task');

  const wbsNodes: WBSNode[] = [];
  const activities: Activity[] = [];
  const taskUidToId = new Map<string, string>();
  const pendingPreds: Array<{ succUid: string; predUid: string; type: DependencyType; lagDays: number }> = [];

  // Stack mapping OutlineLevel -> WBS ID
  const wbsStack: Array<{ level: number; id: string }> = [];
  const ensureRootWbs = () => {
    if (wbsNodes.length === 0) {
      const rootId = `wbs-msp-root`;
      wbsNodes.push({
        id: rootId,
        projectId,
        parentId: null,
        code: '1',
        name: projectName,
        nameAr: projectName,
        sortOrder: 10,
        isCollapsed: false,
      });
      wbsStack.push({ level: 0, id: rootId });
    }
    return wbsNodes[0]!.id;
  };

  taskBlocks.forEach((tb, idx) => {
    const uid = getTagText(tb, 'UID') ?? String(idx);
    const level = Number(getTagText(tb, 'OutlineLevel') ?? 1);
    const name = getTagText(tb, 'Name') ?? `Task ${uid}`;
    const isSummary = getTagText(tb, 'Summary') === '1';
    const isMilestone = getTagText(tb, 'Milestone') === '1';
    const wbsCode = getTagText(tb, 'WBS') ?? String(idx + 1);

    // Skip MSP hidden project-summary row (UID 0 & OutlineLevel 0)
    if (uid === '0' && level === 0) return;

    while (wbsStack.length > 0 && wbsStack[wbsStack.length - 1]!.level >= level) {
      wbsStack.pop();
    }
    const parentWbsId = wbsStack.length > 0 ? wbsStack[wbsStack.length - 1]!.id : null;

    if (isSummary) {
      const wbsId = `wbs-msp-${uid}`;
      wbsNodes.push({
        id: wbsId,
        projectId,
        parentId: parentWbsId,
        code: wbsCode,
        name,
        nameAr: name,
        sortOrder: (idx + 1) * 10,
        isCollapsed: false,
      });
      wbsStack.push({ level, id: wbsId });
    } else {
      const wbsId = parentWbsId ?? ensureRootWbs();
      const actId = `act-msp-${uid}`;
      taskUidToId.set(uid, actId);
      const durHours = parseIsoDurationHours(getTagText(tb, 'Duration'));
      const durationDays = isMilestone ? 0 : Math.max(0, Math.round(durHours / hoursPerDay));
      const pctComplete = Math.max(0, Math.min(100, Number(getTagText(tb, 'PercentComplete') ?? 0)));
      const physPct = Math.max(
        0,
        Math.min(100, Number(getTagText(tb, 'PhysicalPercentComplete') ?? pctComplete)),
      );
      const fixedCost = Number(getTagText(tb, 'FixedCost') ?? 0) || 0;
      const calUid = getTagText(tb, 'CalendarUID');
      const actStartRaw = getTagText(tb, 'ActualStart');
      const actFinishRaw = getTagText(tb, 'ActualFinish');
      const mspCstrCode = Number(getTagText(tb, 'ConstraintType') ?? 0);
      const rawCstrDate = getTagText(tb, 'ConstraintDate');
      const mappedCstrType = Number.isFinite(mspCstrCode) ? mspXmlConstraintToP6(mspCstrCode) : 'NONE';
      const mappedCstrDate = rawCstrDate ? extractISODate(rawCstrDate) : undefined;
      const finalCstrType =
        !constraintRequiresDate(mappedCstrType) || mappedCstrDate ? mappedCstrType : 'NONE';

      activities.push({
        id: actId,
        projectId,
        wbsId,
        activityCode: getTagText(tb, 'Notes')?.startsWith('CODE:')
          ? getTagText(tb, 'Notes')!.slice(5).trim()
          : wbsCode || `T${uid}`,
        name,
        nameAr: name,
        nodeType: isMilestone ? 'milestone' : 'task',
        milestoneType: isMilestone ? 'finish' : undefined,
        durationDays,
        calendarId: calUid ? (calUidMap.get(calUid) ?? null) : null,
        durationPercentComplete: pctComplete,
        physicalPercentComplete: physPct,
        actualStart: actStartRaw ? extractISODate(actStartRaw) : undefined,
        actualFinish: actFinishRaw ? extractISODate(actFinishRaw) : undefined,
        fixedCost,
        fixedCostCurrency: baseCurrency,
        actualFixedCost: 0,
        constraintType: finalCstrType,
        constraintDate: constraintRequiresDate(finalCstrType) ? mappedCstrDate : undefined,
        sortOrder: (idx + 1) * 10,
      });

      for (const pl of extractBlocks(tb, 'PredecessorLink')) {
        const predUid = getTagText(pl, 'PredecessorUID');
        if (!predUid) continue;
        const typeCode = Number(getTagText(pl, 'Type') ?? 1);
        const linkLagTenthsMin = Number(getTagText(pl, 'LinkLag') ?? 0);
        // 1 working day = minutesPerDay * 10 tenths of a minute
        const lagDays = Math.round(linkLagTenthsMin / (minutesPerDay * 10));
        pendingPreds.push({
          succUid: uid,
          predUid,
          type: mspPredTypeToDomain(typeCode),
          lagDays,
        });
      }
    }
  });

  const dependencies: Dependency[] = [];
  for (const pp of pendingPreds) {
    const predId = taskUidToId.get(pp.predUid);
    const succId = taskUidToId.get(pp.succUid);
    if (!predId || !succId) continue;
    dependencies.push({
      id: `dep-msp-${dependencies.length + 1}`,
      projectId,
      predecessorId: predId,
      successorId: succId,
      type: pp.type,
      lagDays: pp.lagDays,
    });
  }

  // Resources
  const resSection = extractBlocks(xml, 'Resources')[0] ?? '';
  const resBlocks = extractBlocks(resSection, 'Resource');
  const resUidMap = new Map<string, string>();
  const resources: Resource[] = [];

  for (const rb of resBlocks) {
    const uid = getTagText(rb, 'UID') ?? String(resources.length + 1);
    if (uid === '0') continue;
    const id = `res-msp-${uid}`;
    const mspType = Number(getTagText(rb, 'Type') ?? 1);
    const notes = getTagText(rb, 'Notes') ?? '';
    let type: ResourceType = mspType === 0 ? 'material' : mspType === 2 ? 'fixed' : 'labor';
    if (notes === 'TYPE:equipment') type = 'equipment';

    const stdRate = Number(getTagText(rb, 'StandardRate') ?? 0) || 0;
    const unitLabel = getTagText(rb, 'MaterialLabel') || (type === 'fixed' ? 'lot' : 'unit');
    resUidMap.set(uid, id);
    resources.push({
      id,
      projectId,
      code: getTagText(rb, 'Initials') ?? `R${uid}`,
      name: getTagText(rb, 'Name') ?? `Resource ${uid}`,
      nameAr: getTagText(rb, 'Name') ?? `مورد ${uid}`,
      type,
      rateUnit: type === 'fixed' ? 'lump_sum' : 'unit',
      unitLabel,
      standardRate: stdRate,
      currency: baseCurrency,
    });
  }

  // Assignments
  const asgSection = extractBlocks(xml, 'Assignments')[0] ?? '';
  const asgBlocks = extractBlocks(asgSection, 'Assignment');
  const assignments: ResourceAssignment[] = [];
  for (const ab of asgBlocks) {
    const taskUid = getTagText(ab, 'TaskUID') ?? '';
    const resUid = getTagText(ab, 'ResourceUID') ?? '';
    const actId = taskUidToId.get(taskUid);
    const resId = resUidMap.get(resUid);
    if (!actId || !resId) continue;

    const workHrs = parseIsoDurationHours(getTagText(ab, 'Work'));
    const actWorkHrs = parseIsoDurationHours(getTagText(ab, 'ActualWork'));
    const remWorkHrs = parseIsoDurationHours(getTagText(ab, 'RemainingWork'));
    const units = Number(getTagText(ab, 'Units') ?? workHrs) || workHrs;
    const cost = Number(getTagText(ab, 'Cost') ?? 0) || 0;
    const actCost = Number(getTagText(ab, 'ActualCost') ?? 0) || 0;
    const remCost = Number(getTagText(ab, 'RemainingCost') ?? 0) || 0;

    assignments.push({
      id: `asg-msp-${getTagText(ab, 'UID') ?? assignments.length + 1}`,
      projectId,
      activityId: actId,
      resourceId: resId,
      plannedUnits: units > 0 ? units : workHrs,
      actualUnits: actWorkHrs,
      remainingUnits: remWorkHrs,
      plannedCostOverride: cost > 0 ? cost : undefined,
      actualCostOverride: actCost > 0 ? actCost : undefined,
      remainingCostOverride: remCost > 0 ? remCost : undefined,
    });
  }

  const exchangeRates: ExchangeRate[] = [
    {
      id: `fx-${baseCurrency.toLowerCase()}-${Date.now()}`,
      projectId,
      currencyCode: baseCurrency,
      rateToBase: 1.0,
      updatedAt: now,
    },
  ];

  const project: Project = {
    id: projectId,
    code: projectName.slice(0, 12).toUpperCase().replace(/\s+/g, '-') || 'MSP-IMP',
    name: projectName,
    nameAr: projectName,
    startDate: projectStart,
    dataDate,
    defaultCalendarId,
    baseCurrency,
    activeBaselineId: null,
    eacFormula: 'cpi',
    evBasis: 'physical',
    lagCalendarMode: 'predecessor',
    createdAt: now,
    updatedAt: now,
  };

  diagnostics.push({
    level: 'info',
    code: 'MSP_SUMMARY',
    message: `Imported ${wbsNodes.length} WBS nodes, ${activities.length} tasks, ${dependencies.length} relationships, ${resources.length} resources, and ${assignments.length} assignments.`,
  });

  return {
    bundle: {
      project,
      calendars,
      wbsNodes,
      activities,
      dependencies,
      resources,
      assignments,
      exchangeRates,
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
    },
    diagnostics,
  };
}

/**
 * Serialize a StartPlan `ProjectBundle` into standard Microsoft Project XML (MSPDI).
 */
export function exportMspXml(bundle: ProjectBundle, schedule?: ScheduleResult | null): string {
  const { project, calendars, wbsNodes, activities, dependencies, resources, assignments, exchangeRates } =
    bundle;

  const defCal = calendars.find((c) => c.id === project.defaultCalendarId) ?? calendars[0];
  const hoursPerDay = defCal?.hoursPerDay ?? 8;
  const minutesPerDay = hoursPerDay * 60;

  const rateMap = new Map(exchangeRates.map((fx) => [fx.currencyCode.toUpperCase(), fx.rateToBase]));
  rateMap.set(project.baseCurrency.toUpperCase(), 1.0);
  const toBase = (amt: number, curr: string) =>
    amt * (rateMap.get(curr.toUpperCase()) ?? 1.0);

  const calUidMap = new Map<string, number>();
  calendars.forEach((c, i) => calUidMap.set(c.id, i + 1));

  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Project xmlns="http://schemas.microsoft.com/project">',
    `  <Name>${escapeXml(project.name)}</Name>`,
    `  <Title>${escapeXml(project.name)}</Title>`,
    `  <StartDate>${project.startDate}T08:00:00</StartDate>`,
    `  <StatusDate>${project.dataDate}T08:00:00</StatusDate>`,
    `  <CurrencyCode>${escapeXml(project.baseCurrency)}</CurrencyCode>`,
    `  <CalendarUID>${calUidMap.get(project.defaultCalendarId) ?? 1}</CalendarUID>`,
    `  <MinutesPerDay>${minutesPerDay}</MinutesPerDay>`,
    `  <MinutesPerWeek>${minutesPerDay * 5}</MinutesPerWeek>`,
    '  <Calendars>',
  ];

  for (const c of calendars) {
    const uid = calUidMap.get(c.id)!;
    out.push('    <Calendar>');
    out.push(`      <UID>${uid}</UID>`);
    out.push(`      <Name>${escapeXml(c.name)}</Name>`);
    out.push(`      <IsBaseCalendar>1</IsBaseCalendar>`);
    out.push('      <WeekDays>');
    for (let d = 0; d < 7; d++) {
      out.push('        <WeekDay>');
      out.push(`          <DayType>${d + 1}</DayType>`);
      out.push(`          <DayWorking>${c.workingDays[d] ? 1 : 0}</DayWorking>`);
      out.push('        </WeekDay>');
    }
    out.push('      </WeekDays>');
    if (c.holidays.length > 0) {
      out.push('      <Exceptions>');
      for (const h of c.holidays) {
        out.push('        <Exception>');
        out.push(`          <Name>${escapeXml(h.name)}</Name>`);
        out.push('          <TimePeriod>');
        out.push(`            <FromDate>${h.date}T00:00:00</FromDate>`);
        out.push(`            <ToDate>${h.date}T23:59:00</ToDate>`);
        out.push('          </TimePeriod>');
        out.push('        </Exception>');
      }
      out.push('      </Exceptions>');
    }
    out.push('    </Calendar>');
  }
  out.push('  </Calendars>');

  // Build ordered Task list (WBS Summaries + child Activities)
  const actUidMap = new Map<string, number>();
  let nextUid = 1;
  const taskXmlLines: string[] = [];

  const depsBySucc = new Map<string, Dependency[]>();
  for (const d of dependencies) {
    const list = depsBySucc.get(d.successorId);
    if (list) list.push(d);
    else depsBySucc.set(d.successorId, [d]);
  }

  // First pass: assign UIDs to all activities so PredecessorLinks resolve cleanly
  const orderedEntries: Array<{ kind: 'wbs'; node: WBSNode; level: number; uid: number } | { kind: 'act'; act: Activity; level: number; uid: number }> = [];
  const childWbs = new Map<string | null, WBSNode[]>();
  const childActs = new Map<string, Activity[]>();
  for (const w of wbsNodes) {
    const list = childWbs.get(w.parentId) ?? [];
    list.push(w);
    childWbs.set(w.parentId, list);
  }
  for (const list of childWbs.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);
  for (const a of activities) {
    const list = childActs.get(a.wbsId) ?? [];
    list.push(a);
    childActs.set(a.wbsId, list);
  }
  for (const list of childActs.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);

  const walk = (wbs: WBSNode, level: number) => {
    orderedEntries.push({ kind: 'wbs', node: wbs, level, uid: nextUid++ });
    for (const sub of childWbs.get(wbs.id) ?? []) walk(sub, level + 1);
    for (const act of childActs.get(wbs.id) ?? []) {
      const uid = nextUid++;
      actUidMap.set(act.id, uid);
      orderedEntries.push({ kind: 'act', act, level: level + 1, uid });
    }
  };
  for (const root of childWbs.get(null) ?? []) walk(root, 1);

  orderedEntries.forEach((entry, idx) => {
    if (entry.kind === 'wbs') {
      const r = schedule?.wbsRollups[entry.node.id];
      taskXmlLines.push('    <Task>');
      taskXmlLines.push(`      <UID>${entry.uid}</UID>`);
      taskXmlLines.push(`      <ID>${idx + 1}</ID>`);
      taskXmlLines.push(`      <Name>${escapeXml(entry.node.name)}</Name>`);
      taskXmlLines.push(`      <WBS>${escapeXml(entry.node.code)}</WBS>`);
      taskXmlLines.push(`      <OutlineLevel>${entry.level}</OutlineLevel>`);
      taskXmlLines.push('      <Summary>1</Summary>');
      taskXmlLines.push('      <Milestone>0</Milestone>');
      if (r) {
        taskXmlLines.push(`      <Start>${r.earlyStart}T08:00:00</Start>`);
        taskXmlLines.push(`      <Finish>${r.earlyFinish}T16:00:00</Finish>`);
        taskXmlLines.push(`      <Duration>${formatIsoDurationHours(r.durationDays * hoursPerDay)}</Duration>`);
      }
      taskXmlLines.push('    </Task>');
    } else {
      const a = entry.act;
      const s = schedule?.activities[a.id];
      const calHours = (a.calendarId ? calendars.find((c) => c.id === a.calendarId)?.hoursPerDay : undefined) ?? hoursPerDay;
      taskXmlLines.push('    <Task>');
      taskXmlLines.push(`      <UID>${entry.uid}</UID>`);
      taskXmlLines.push(`      <ID>${idx + 1}</ID>`);
      taskXmlLines.push(`      <Name>${escapeXml(a.name)}</Name>`);
      taskXmlLines.push(`      <WBS>${escapeXml(a.activityCode)}</WBS>`);
      taskXmlLines.push(`      <OutlineLevel>${entry.level}</OutlineLevel>`);
      taskXmlLines.push('      <Summary>0</Summary>');
      taskXmlLines.push(`      <Milestone>${a.nodeType === 'milestone' ? 1 : 0}</Milestone>`);
      taskXmlLines.push(`      <Duration>${formatIsoDurationHours(a.durationDays * calHours)}</Duration>`);
      taskXmlLines.push(`      <PercentComplete>${a.durationPercentComplete}</PercentComplete>`);
      taskXmlLines.push(`      <PhysicalPercentComplete>${a.physicalPercentComplete}</PhysicalPercentComplete>`);
      taskXmlLines.push(`      <FixedCost>${toBase(a.fixedCost, a.fixedCostCurrency).toFixed(2)}</FixedCost>`);
      if (s) {
        taskXmlLines.push(`      <Start>${s.earlyStart}T08:00:00</Start>`);
        taskXmlLines.push(`      <Finish>${s.earlyFinish}T16:00:00</Finish>`);
      }
      if (a.actualStart) taskXmlLines.push(`      <ActualStart>${a.actualStart}T08:00:00</ActualStart>`);
      if (a.actualFinish) taskXmlLines.push(`      <ActualFinish>${a.actualFinish}T16:00:00</ActualFinish>`);
      if (a.calendarId && calUidMap.has(a.calendarId)) {
        taskXmlLines.push(`      <CalendarUID>${calUidMap.get(a.calendarId)}</CalendarUID>`);
      }
      taskXmlLines.push(`      <Notes>CODE:${escapeXml(a.activityCode)}</Notes>`);
      for (const d of depsBySucc.get(a.id) ?? []) {
        const predUid = actUidMap.get(d.predecessorId);
        if (!predUid) continue;
        taskXmlLines.push('      <PredecessorLink>');
        taskXmlLines.push(`        <PredecessorUID>${predUid}</PredecessorUID>`);
        taskXmlLines.push(`        <Type>${domainPredTypeToMsp(d.type)}</Type>`);
        taskXmlLines.push(`        <LinkLag>${d.lagDays * minutesPerDay * 10}</LinkLag>`);
        taskXmlLines.push('      </PredecessorLink>');
      }
      taskXmlLines.push('    </Task>');
    }
  });

  out.push('  <Tasks>');
  out.push(...taskXmlLines);
  out.push('  </Tasks>');

  // Resources
  const resUidMap = new Map<string, number>();
  out.push('  <Resources>');
  resources.forEach((r, i) => {
    const uid = i + 1;
    resUidMap.set(r.id, uid);
    const mspType = r.type === 'material' ? 0 : r.type === 'fixed' ? 2 : 1;
    out.push('    <Resource>');
    out.push(`      <UID>${uid}</UID>`);
    out.push(`      <ID>${uid}</ID>`);
    out.push(`      <Name>${escapeXml(r.name)}</Name>`);
    out.push(`      <Initials>${escapeXml(r.code)}</Initials>`);
    out.push(`      <Type>${mspType}</Type>`);
    out.push(`      <MaterialLabel>${escapeXml(r.unitLabel)}</MaterialLabel>`);
    out.push(`      <StandardRate>${toBase(r.standardRate, r.currency).toFixed(4)}</StandardRate>`);
    if (r.type === 'equipment') out.push('      <Notes>TYPE:equipment</Notes>');
    out.push('    </Resource>');
  });
  out.push('  </Resources>');

  // Assignments
  const resMap = new Map(resources.map((r) => [r.id, r]));
  out.push('  <Assignments>');
  assignments.forEach((a, i) => {
    const tUid = actUidMap.get(a.activityId);
    const rUid = resUidMap.get(a.resourceId);
    const r = resMap.get(a.resourceId);
    if (!tUid || !rUid || !r) return;
    const rate = toBase(r.standardRate, r.currency);
    const cost = a.plannedCostOverride ?? a.plannedUnits * rate;
    const actCost = a.actualCostOverride ?? a.actualUnits * rate;
    const remCost = a.remainingCostOverride ?? a.remainingUnits * rate;
    out.push('    <Assignment>');
    out.push(`      <UID>${i + 1}</UID>`);
    out.push(`      <TaskUID>${tUid}</TaskUID>`);
    out.push(`      <ResourceUID>${rUid}</ResourceUID>`);
    out.push(`      <Units>${a.plannedUnits}</Units>`);
    out.push(`      <Work>${formatIsoDurationHours(a.plannedUnits)}</Work>`);
    out.push(`      <ActualWork>${formatIsoDurationHours(a.actualUnits)}</ActualWork>`);
    out.push(`      <RemainingWork>${formatIsoDurationHours(a.remainingUnits)}</RemainingWork>`);
    out.push(`      <Cost>${cost.toFixed(2)}</Cost>`);
    out.push(`      <ActualCost>${actCost.toFixed(2)}</ActualCost>`);
    out.push(`      <RemainingCost>${remCost.toFixed(2)}</RemainingCost>`);
    out.push('    </Assignment>');
  });
  out.push('  </Assignments>');
  out.push('</Project>');

  return out.join('\n');
}
