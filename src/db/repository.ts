import { db } from './database';
import type {
  Activity,
  DelayEvent,
  Dependency,
  ExchangeRate,
  Locale,
  Project,
  Resource,
  ResourceAssignment,
  ThemeMode,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ProjectBundle } from '@/types/io';
import type { ActivityCodeType, ActivityCodeValue, ScheduleLayout } from '@/types/codes';
import type { FinancialPeriod, PeriodPerformanceSnapshot } from '@/types/financialPeriods';
import type { ActivityStep } from '@/types/steps';
import type { PrintPreset } from '@/types/print';
import type { EpsNode, ProjectRecord } from '@/types/eps';

export const APP_SETTING_KEYS = {
  locale: 'ui.locale',
  theme: 'ui.theme',
  activeProjectId: 'ui.activeProjectId',
} as const;

export async function getSetting(key: string): Promise<string | undefined> {
  const row = await db.appSettings.get(key);
  return row?.value;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await db.appSettings.put({ key, value });
}

export async function loadUIPreferences(): Promise<{
  locale?: Locale;
  theme?: ThemeMode;
  activeProjectId?: string;
}> {
  const [locale, theme, activeProjectId] = await Promise.all([
    getSetting(APP_SETTING_KEYS.locale),
    getSetting(APP_SETTING_KEYS.theme),
    getSetting(APP_SETTING_KEYS.activeProjectId),
  ]);
  return {
    locale: locale === 'ar' || locale === 'en' ? locale : undefined,
    theme: theme === 'dark' || theme === 'light' ? theme : undefined,
    activeProjectId,
  };
}

export async function listProjects(): Promise<Project[]> {
  return db.projects.orderBy('updatedAt').reverse().toArray();
}

export async function loadProjectBundle(projectId: string): Promise<ProjectBundle | null> {
  const project = await db.projects.get(projectId);
  if (!project) return null;

  const [
    calendars,
    wbsNodes,
    activities,
    dependencies,
    resources,
    assignments,
    exchangeRates,
    baselines,
    delayEvents,
    activityCodeTypes,
    activityCodeValues,
    financialPeriods,
    periodSnapshots,
  ] = await Promise.all([
    db.calendars.where('projectId').equals(projectId).toArray(),
    db.wbsNodes.where('projectId').equals(projectId).sortBy('sortOrder'),
    db.activities.where('projectId').equals(projectId).sortBy('sortOrder'),
    db.dependencies.where('projectId').equals(projectId).toArray(),
    db.resources.where('projectId').equals(projectId).toArray(),
    db.assignments.where('projectId').equals(projectId).toArray(),
    db.exchangeRates.where('projectId').equals(projectId).toArray(),
    db.baselines.where('projectId').equals(projectId).toArray(),
    db.delayEvents.where('projectId').equals(projectId).toArray(),
    db.activityCodeTypes.where('projectId').equals(projectId).sortBy('order'),
    db.activityCodeValues.where('projectId').equals(projectId).sortBy('order'),
    db.financialPeriods.where('projectId').equals(projectId).sortBy('startDate'),
    db.periodSnapshots.where('projectId').equals(projectId).toArray(),
  ]);

  const baselineIds = baselines.map((b) => b.id);
  const [baselineActivities, baselineAssignments] =
    baselineIds.length > 0
      ? await Promise.all([
          db.baselineActivities.where('baselineId').anyOf(baselineIds).toArray(),
          db.baselineAssignments.where('baselineId').anyOf(baselineIds).toArray(),
        ])
      : [[], []];

  const activityIds = activities.map((a) => a.id);
  const activitySteps =
    activityIds.length > 0
      ? await db.activitySteps.where('activityId').anyOf(activityIds).sortBy('order')
      : [];

  return {
    project,
    calendars,
    wbsNodes,
    activities,
    dependencies,
    resources,
    assignments,
    exchangeRates,
    baselines,
    baselineActivities,
    baselineAssignments,
    delayEvents,
    activityCodeTypes,
    activityCodeValues,
    financialPeriods,
    periodSnapshots,
    activitySteps,
  };
}

export async function saveProjectBundle(bundle: ProjectBundle): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.projects,
      db.calendars,
      db.wbsNodes,
      db.activities,
      db.dependencies,
      db.resources,
      db.assignments,
      db.exchangeRates,
      db.baselines,
      db.baselineActivities,
      db.baselineAssignments,
      db.delayEvents,
      db.activityCodeTypes,
      db.activityCodeValues,
      db.financialPeriods,
      db.periodSnapshots,
      db.activitySteps,
    ],
    async () => {
      const pid = bundle.project.id;
      const existingActs = await db.activities.where('projectId').equals(pid).toArray();
      const existingActIds = existingActs.map((a) => a.id);
      await Promise.all([
        db.calendars.where('projectId').equals(pid).delete(),
        db.wbsNodes.where('projectId').equals(pid).delete(),
        db.activities.where('projectId').equals(pid).delete(),
        db.dependencies.where('projectId').equals(pid).delete(),
        db.resources.where('projectId').equals(pid).delete(),
        db.assignments.where('projectId').equals(pid).delete(),
        db.exchangeRates.where('projectId').equals(pid).delete(),
        db.delayEvents.where('projectId').equals(pid).delete(),
        db.activityCodeTypes.where('projectId').equals(pid).delete(),
        db.activityCodeValues.where('projectId').equals(pid).delete(),
        db.financialPeriods.where('projectId').equals(pid).delete(),
        db.periodSnapshots.where('projectId').equals(pid).delete(),
        ...(existingActIds.length > 0
          ? [db.activitySteps.where('activityId').anyOf(existingActIds).delete()]
          : []),
      ]);

      const existingBaselines = await db.baselines.where('projectId').equals(pid).toArray();
      const existingBaselineIds = existingBaselines.map((b) => b.id);
      if (existingBaselineIds.length > 0) {
        await Promise.all([
          db.baselineActivities.where('baselineId').anyOf(existingBaselineIds).delete(),
          db.baselineAssignments.where('baselineId').anyOf(existingBaselineIds).delete(),
          db.baselines.where('projectId').equals(pid).delete(),
        ]);
      }

      await db.projects.put(bundle.project);
      if (bundle.calendars.length) await db.calendars.bulkPut(bundle.calendars);
      if (bundle.wbsNodes.length) await db.wbsNodes.bulkPut(bundle.wbsNodes);
      if (bundle.activities.length) await db.activities.bulkPut(bundle.activities);
      if (bundle.dependencies.length) await db.dependencies.bulkPut(bundle.dependencies);
      if (bundle.resources.length) await db.resources.bulkPut(bundle.resources);
      if (bundle.assignments.length) await db.assignments.bulkPut(bundle.assignments);
      if (bundle.exchangeRates.length) await db.exchangeRates.bulkPut(bundle.exchangeRates);
      if (bundle.baselines.length) await db.baselines.bulkPut(bundle.baselines);
      if (bundle.baselineActivities.length) {
        await db.baselineActivities.bulkPut(bundle.baselineActivities);
      }
      if (bundle.baselineAssignments.length) {
        await db.baselineAssignments.bulkPut(bundle.baselineAssignments);
      }
      if (bundle.delayEvents && bundle.delayEvents.length) {
        await db.delayEvents.bulkPut(bundle.delayEvents);
      }
      if (bundle.activityCodeTypes && bundle.activityCodeTypes.length) {
        await db.activityCodeTypes.bulkPut(bundle.activityCodeTypes);
      }
      if (bundle.activityCodeValues && bundle.activityCodeValues.length) {
        await db.activityCodeValues.bulkPut(bundle.activityCodeValues);
      }
      if (bundle.financialPeriods && bundle.financialPeriods.length) {
        await db.financialPeriods.bulkPut(bundle.financialPeriods);
      }
      if (bundle.periodSnapshots && bundle.periodSnapshots.length) {
        await db.periodSnapshots.bulkPut(bundle.periodSnapshots);
      }
      if (bundle.activitySteps && bundle.activitySteps.length) {
        await db.activitySteps.bulkPut(bundle.activitySteps);
      }
    },
  );
}

export async function saveDelayEventsBulk(events: DelayEvent[]): Promise<void> {
  if (events.length === 0) return;
  await db.delayEvents.bulkPut(events);
}

export async function updateProjectMeta(project: Project): Promise<void> {
  await db.projects.put({ ...project, updatedAt: new Date().toISOString() });
}

export async function saveActivitiesBulk(activities: Activity[]): Promise<void> {
  if (activities.length === 0) return;
  await db.activities.bulkPut(activities);
}

export async function saveWbsNodesBulk(nodes: WBSNode[]): Promise<void> {
  if (nodes.length === 0) return;
  await db.wbsNodes.bulkPut(nodes);
}

export async function saveDependenciesBulk(deps: Dependency[]): Promise<void> {
  if (deps.length === 0) return;
  await db.dependencies.bulkPut(deps);
}

export async function saveResourcesBulk(resources: Resource[]): Promise<void> {
  if (resources.length === 0) return;
  await db.resources.bulkPut(resources);
}

export async function saveAssignmentsBulk(assignments: ResourceAssignment[]): Promise<void> {
  if (assignments.length === 0) return;
  await db.assignments.bulkPut(assignments);
}

export async function saveCalendarsBulk(calendars: WorkCalendar[]): Promise<void> {
  if (calendars.length === 0) return;
  await db.calendars.bulkPut(calendars);
}

export async function saveExchangeRatesBulk(rates: ExchangeRate[]): Promise<void> {
  if (rates.length === 0) return;
  await db.exchangeRates.bulkPut(rates);
}

export async function hasAnyProject(): Promise<boolean> {
  const count = await db.projects.count();
  return count > 0;
}

export async function listPrintPresets(): Promise<PrintPreset[]> {
  return db.printPresets.orderBy('updatedAt').reverse().toArray();
}

export async function savePrintPreset(preset: PrintPreset): Promise<void> {
  await db.printPresets.put(preset);
}

export async function deletePrintPreset(presetId: string): Promise<void> {
  await db.printPresets.delete(presetId);
}

export async function replacePrintPresets(presets: PrintPreset[]): Promise<void> {
  await db.transaction('rw', [db.printPresets], async () => {
    await db.printPresets.clear();
    if (presets.length > 0) {
      await db.printPresets.bulkPut(presets);
    }
  });
}

export async function saveActivityCodeTypesBulk(types: ActivityCodeType[]): Promise<void> {
  if (types.length === 0) return;
  await db.activityCodeTypes.bulkPut(types);
}

export async function deleteActivityCodeTypeRecord(typeId: string): Promise<void> {
  await db.transaction('rw', [db.activityCodeTypes, db.activityCodeValues], async () => {
    await db.activityCodeTypes.delete(typeId);
    await db.activityCodeValues.where('codeTypeId').equals(typeId).delete();
  });
}

export async function saveActivityCodeValuesBulk(values: ActivityCodeValue[]): Promise<void> {
  if (values.length === 0) return;
  await db.activityCodeValues.bulkPut(values);
}

export async function deleteActivityCodeValueRecord(valueId: string): Promise<void> {
  await db.activityCodeValues.delete(valueId);
}

export async function listScheduleLayouts(): Promise<ScheduleLayout[]> {
  return db.scheduleLayouts.orderBy('updatedAt').reverse().toArray();
}

export async function saveScheduleLayout(layout: ScheduleLayout): Promise<void> {
  await db.scheduleLayouts.put(layout);
}

export async function deleteScheduleLayout(layoutId: string): Promise<void> {
  await db.scheduleLayouts.delete(layoutId);
}

export async function replaceScheduleLayouts(layouts: ScheduleLayout[]): Promise<void> {
  await db.transaction('rw', [db.scheduleLayouts], async () => {
    await db.scheduleLayouts.clear();
    if (layouts.length > 0) {
      await db.scheduleLayouts.bulkPut(layouts);
    }
  });
}

export async function saveFinancialPeriodsBulk(periods: FinancialPeriod[]): Promise<void> {
  if (periods.length === 0) return;
  await db.financialPeriods.bulkPut(periods);
}

export async function deleteFinancialPeriodRecord(periodId: string): Promise<void> {
  await db.transaction('rw', [db.financialPeriods, db.periodSnapshots], async () => {
    await db.financialPeriods.delete(periodId);
    await db.periodSnapshots.delete(periodId);
  });
}

export async function savePeriodSnapshotRecord(
  period: FinancialPeriod,
  snapshot: PeriodPerformanceSnapshot,
): Promise<void> {
  await db.transaction('rw', [db.financialPeriods, db.periodSnapshots], async () => {
    await db.financialPeriods.put(period);
    await db.periodSnapshots.put(snapshot);
  });
}

export async function reopenFinancialPeriodRecord(period: FinancialPeriod): Promise<void> {
  await db.transaction('rw', [db.financialPeriods, db.periodSnapshots], async () => {
    await db.financialPeriods.put({ ...period, status: 'open', storedAt: undefined });
    await db.periodSnapshots.delete(period.id);
  });
}

export async function replaceActivityStepsForActivity(
  activityId: string,
  steps: ActivityStep[],
): Promise<void> {
  await db.transaction('rw', [db.activitySteps], async () => {
    await db.activitySteps.where('activityId').equals(activityId).delete();
    if (steps.length > 0) {
      await db.activitySteps.bulkPut(steps);
    }
  });
}

export async function saveActivityStepsBulk(steps: ActivityStep[]): Promise<void> {
  if (steps.length === 0) return;
  await db.activitySteps.bulkPut(steps);
}

/* ===================== v5.0 EPS Portfolio Persistence ===================== */

export async function listEpsNodes(): Promise<EpsNode[]> {
  return db.epsNodes.orderBy('order').toArray();
}

export async function replaceEpsNodes(nodes: EpsNode[]): Promise<void> {
  await db.transaction('rw', [db.epsNodes], async () => {
    await db.epsNodes.clear();
    if (nodes.length > 0) await db.epsNodes.bulkPut(nodes);
  });
}

export async function listProjectRecords(): Promise<ProjectRecord[]> {
  return db.projectRecords.orderBy('updatedAt').reverse().toArray();
}

export async function getProjectRecord(projectId: string): Promise<ProjectRecord | undefined> {
  return db.projectRecords.get(projectId);
}

export async function saveProjectRecord(record: ProjectRecord): Promise<void> {
  await db.projectRecords.put(record);
}

export async function deleteProjectRecordById(projectId: string): Promise<void> {
  await db.projectRecords.delete(projectId);
}

export async function replaceAllProjectRecords(records: ProjectRecord[]): Promise<void> {
  await db.transaction('rw', [db.projectRecords], async () => {
    await db.projectRecords.clear();
    if (records.length > 0) await db.projectRecords.bulkPut(records);
  });
}
