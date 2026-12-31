import { create } from 'zustand';
import type {
  Activity,
  Baseline,
  BaselineActivitySnapshot,
  BaselineAssignmentSnapshot,
  Dependency,
  ExchangeRate,
  Project,
  Resource,
  ResourceAssignment,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import {
  APP_SETTING_KEYS,
  deleteActivityCodeTypeRecord,
  deleteActivityCodeValueRecord,
  deleteFinancialPeriodRecord,
  deleteProjectRecordById,
  getProjectRecord,
  getSetting,
  listEpsNodes,
  listProjectRecords,
  listProjects,
  listPrintPresets,
  listScheduleLayouts,
  loadProjectBundle,
  reopenFinancialPeriodRecord,
  replaceActivityStepsForActivity,
  replaceAllProjectRecords,
  replaceEpsNodes,
  replacePrintPresets,
  replaceScheduleLayouts,
  saveActivitiesBulk,
  saveActivityCodeTypesBulk,
  saveActivityCodeValuesBulk,
  saveActivityStepsBulk,
  saveAssignmentsBulk,
  saveCalendarsBulk,
  saveDelayEventsBulk,
  saveDependenciesBulk,
  saveExchangeRatesBulk,
  saveFinancialPeriodsBulk,
  savePeriodSnapshotRecord,
  saveProjectBundle,
  saveProjectRecord,
  saveResourcesBulk,
  saveWbsNodesBulk,
  setSetting,
  updateProjectMeta,
} from '@/db/repository';
import {
  DEFAULT_GENERAL_EPS_ID,
  cloneBundleWithNewProjectId,
  computeProjectSummary,
  createDefaultEpsNodes,
  duplicateProjectRecord,
} from '@/engine/eps';
import { CALENDAR_PRESETS } from '@/engine/calendar';
import type { EpsNode, ProjectRecord, ProjectSummary } from '@/types/eps';
import { db } from '@/db/database';
import { computeSchedule, validateNewDependency } from '@/engine/cpm';
import { moveWbsNodeInList } from '@/engine/wbsOrder';
import { computePhysicalPercentFromSteps } from '@/engine/steps';
import {
  planCloneActivities,
  planMoveActivities,
  type ClonePlanResult,
  type CopyActivityOptions,
} from '@/engine/activityClipboard';
import type { SpreadsheetImportPlan } from '@/engine/spreadsheetImport';
import type { ResourceImportPlan } from '@/engine/resourceSpreadsheetImport';
import {
  dissolveActivity,
  fillDownField,
  linkActivitiesSequentially,
  renumberActivityIds,
  type DissolveResult,
  type FillDownFieldKey,
  type FillDownResult,
  type LinkChainResult,
  type RenumberOptions,
  type RenumberResult,
} from '@/engine/p6ContextOps';
import type { ResourceCurveId } from '@/types/domain';
import { buildSeedProjectBundle, SEED_PROJECT_ID } from '@/db/seed';
import { useHistoryStore } from './useHistoryStore';
import { useUIStore } from './useUIStore';
import { serializeJsonBackup } from '@/engine/exporters/jsonBackup';
import { mergeUnitsIntoList, type UnitOfMeasure } from '@/utils/unitsOfMeasure';
import {
  applyOOSResolutions,
  type OOSResolutionLogEntry,
  type OOSResolutionSelection,
} from '@/engine/oosResolver';
import type { CycleError, ScheduleComputation } from '@/types/schedule';
import type { DelayEvent, DependencyType, NodeType, ScheduleLogicMode } from '@/types/domain';
import type { ActivityCodeType, ActivityCodeValue, ScheduleLayout } from '@/types/codes';
import type { FinancialPeriod, PeriodPerformanceSnapshot } from '@/types/financialPeriods';
import type { ActivityStep } from '@/types/steps';
import type { ProjectBundle } from '@/types/io';
import type { PrintPreset } from '@/types/print';

interface ProjectState {
  loading: boolean;
  error: string | null;
  projectsList: Project[];
  epsNodes: EpsNode[];
  projectSummaries: ProjectSummary[];
  activeEpsId: string;
  project: Project | null;
  calendars: WorkCalendar[];
  wbsNodes: WBSNode[];
  activities: Activity[];
  dependencies: Dependency[];
  resources: Resource[];
  assignments: ResourceAssignment[];
  exchangeRates: ExchangeRate[];
  baselines: Baseline[];
  baselineActivities: BaselineActivitySnapshot[];
  baselineAssignments: BaselineAssignmentSnapshot[];
  delayEvents: DelayEvent[];
  activityCodeTypes: ActivityCodeType[];
  activityCodeValues: ActivityCodeValue[];
  financialPeriods: FinancialPeriod[];
  periodSnapshots: PeriodPerformanceSnapshot[];
  activitySteps: ActivityStep[];
  schedule: ScheduleComputation | null;
  oosResolutionLog: OOSResolutionLogEntry[];

  bootstrap: () => Promise<void>;
  resetToSeed: () => Promise<void>;
  recalculateSchedule: () => void;
  updateProjectFields: (patch: Partial<Pick<Project, 'name' | 'nameAr' | 'code' | 'startDate' | 'dataDate' | 'baseCurrency' | 'activeBaselineId' | 'defaultCalendarId' | 'eacFormula' | 'evBasis' | 'lagCalendarMode' | 'scheduleLogicMode' | 'scheduleOptions'>>) => Promise<void>;
  upsertCalendar: (calendar: WorkCalendar) => Promise<void>;
  deleteCalendar: (calendarId: string) => Promise<{ ok: boolean; reason?: string }>;

  // Phase 4: Resources, Assignments, FX Rates, Baselines
  upsertResource: (resource: Resource) => Promise<void>;
  deleteResource: (resourceId: string) => Promise<{ ok: boolean; reason?: string }>;
  upsertAssignment: (assignment: ResourceAssignment) => Promise<void>;
  deleteAssignment: (assignmentId: string) => Promise<void>;
  upsertExchangeRate: (currencyCode: string, rateToBase: number) => Promise<void>;
  deleteExchangeRate: (currencyCode: string) => Promise<{ ok: boolean; reason?: string }>;
  changeBaseCurrency: (newBaseCurrency: string) => Promise<void>;
  createBaseline: (name: string, nameAr: string, description?: string) => Promise<Baseline | null>;
  importBaselineSnapshot: (
    baseline: Baseline,
    snapshots: BaselineActivitySnapshot[],
    setActive: boolean,
  ) => Promise<void>;
  applyGlobalChangeCommit: (
    nextActivities: Activity[],
    nextAssignments: ResourceAssignment[],
  ) => Promise<void>;
  commitSpreadsheetImport: (plan: SpreadsheetImportPlan) => Promise<void>;
  applyResourceSpreadsheetImport: (plan: ResourceImportPlan) => Promise<void>;
  moveActivitiesToWbs: (activityIds: string[], targetWbsId: string) => Promise<number>;
  cloneActivitiesToWbs: (
    activityIds: string[],
    targetWbsId: string,
    options: CopyActivityOptions,
  ) => Promise<ClonePlanResult | null>;
  dissolveActivityById: (activityId: string) => Promise<DissolveResult | null>;
  linkSelectedActivities: (selectedIdsInDisplayOrder: string[]) => Promise<LinkChainResult>;
  renumberSelectedActivities: (
    selectedIdsInDisplayOrder: string[],
    options: RenumberOptions,
  ) => Promise<RenumberResult>;
  fillDownSelectedActivities: (
    selectedIdsInDisplayOrder: string[],
    fieldKey: FillDownFieldKey,
  ) => Promise<FillDownResult>;
  quickAssignToActivities: (
    activityIds: string[],
    payload:
      | { kind: 'resource'; resourceId: string; plannedUnits: number; curveId: ResourceCurveId }
      | { kind: 'predecessor'; linkedActivityId: string; type: DependencyType; lagDays: number }
      | { kind: 'successor'; linkedActivityId: string; type: DependencyType; lagDays: number }
      | { kind: 'code'; codeTypeId: string; valueId: string | null },
  ) => Promise<{ addedCount: number; skippedCount: number }>;
  renameBaseline: (baselineId: string, name: string, nameAr: string) => Promise<void>;
  setActiveBaseline: (baselineId: string | null) => Promise<void>;
  deleteBaseline: (baselineId: string) => Promise<void>;
  applyLeveledActivities: (activities: Activity[]) => Promise<void>;
  upsertDelayEvent: (event: DelayEvent) => Promise<void>;
  deleteDelayEvent: (eventId: string) => Promise<void>;
  upsertActivityCodeType: (codeType: ActivityCodeType) => Promise<void>;
  deleteActivityCodeType: (typeId: string) => Promise<void>;
  upsertActivityCodeValue: (codeValue: ActivityCodeValue) => Promise<void>;
  deleteActivityCodeValue: (valueId: string) => Promise<void>;
  assignActivityCode: (activityId: string, codeTypeId: string, valueId: string | null) => Promise<void>;
  bulkAssignActivityCode: (activityIds: string[], codeTypeId: string, valueId: string | null) => Promise<void>;
  saveFinancialPeriods: (periods: FinancialPeriod[]) => Promise<void>;
  deleteFinancialPeriod: (periodId: string) => Promise<void>;
  storePeriodSnapshot: (period: FinancialPeriod, snapshot: PeriodPerformanceSnapshot) => Promise<void>;
  reopenFinancialPeriod: (period: FinancialPeriod) => Promise<void>;
  replaceActivitySteps: (activityId: string, steps: ActivityStep[], forceDrive?: boolean) => Promise<void>;
  setDrivePhysicalFromSteps: (activityId: string, enabled: boolean) => Promise<void>;
  getProjectBundle: () => ProjectBundle | null;
  importBundle: (bundle: ProjectBundle) => Promise<void>;
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
  exportBackupJson: () => Promise<string>;
  restoreBackupProjects: (
    projects: ProjectBundle[],
    printPresets?: PrintPreset[],
    scheduleLayouts?: ScheduleLayout[],
    unitsOfMeasure?: UnitOfMeasure[],
  ) => Promise<void>;

  // Phase 3: WBS, Activity, Dependency mutations
  toggleWbsCollapse: (wbsId: string) => Promise<void>;
  setAllWbsCollapsed: (collapsedIds: Set<string>) => Promise<void>;
  updateActivity: (activityId: string, patch: Partial<Activity>) => Promise<void>;
  addActivity: (wbsId: string, nodeType?: NodeType) => Promise<Activity | null>;
  deleteActivity: (activityId: string) => Promise<void>;
  addWbsNode: (parentId: string | null) => Promise<WBSNode | null>;
  updateWbsNode: (wbsId: string, patch: Partial<Pick<WBSNode, 'name' | 'nameAr' | 'code'>>) => Promise<void>;
  deleteWbsNode: (wbsId: string) => Promise<{ ok: boolean; reason?: string }>;
  indentWbsNode: (wbsId: string) => Promise<boolean>;
  outdentWbsNode: (wbsId: string) => Promise<boolean>;
  moveWbsNode: (wbsId: string, direction: 'up' | 'down') => Promise<boolean>;
  rescheduleF9: (newDataDate: string, logicMode: ScheduleLogicMode) => Promise<ScheduleComputation | null>;
  addDependency: (
    predecessorId: string,
    successorId: string,
    type: DependencyType,
    lagDays: number,
  ) => Promise<{ ok: true; dependency: Dependency } | { ok: false; error: CycleError }>;
  updateDependency: (depId: string, patch: Partial<Pick<Dependency, 'type' | 'lagDays'>>) => Promise<void>;
  deleteDependency: (depId: string) => Promise<void>;
  applyOOSResolutionBatch: (
    selections: OOSResolutionSelection[],
  ) => Promise<{ appliedCount: number; logEntries: OOSResolutionLogEntry[] }>;
  // v5.0 Multi-Project EPS Portfolio actions
  openProject: (projectId: string) => Promise<boolean>;
  createNewProject: (
    epsId: string,
    input: { code: string; name: string; nameAr?: string; startDate: string; baseCurrency?: string },
  ) => Promise<ProjectRecord>;
  importBundleAsProject: (
    bundle: ProjectBundle,
    epsId: string,
    replaceActive?: boolean,
  ) => Promise<ProjectRecord>;
  duplicateProject: (projectId: string) => Promise<ProjectRecord | null>;
  renameProject: (
    projectId: string,
    patch: { code: string; name: string; nameAr?: string },
  ) => Promise<{ ok: boolean; error?: string }>;
  moveProject: (projectId: string, targetEpsId: string) => Promise<void>;
  deleteProject: (projectId: string) => Promise<{ ok: boolean; reason?: string }>;
  saveEpsNodes: (nodes: EpsNode[]) => Promise<void>;
  persistActiveProjectRecord: () => Promise<void>;
  getAllProjectRecords: () => Promise<ProjectRecord[]>;
  restoreEpsPortfolio: (nodes: EpsNode[], records: ProjectRecord[]) => Promise<void>;
}

function runCpmFromState(state: {
  project: Project | null;
  calendars: WorkCalendar[];
  wbsNodes: WBSNode[];
  activities: Activity[];
  dependencies: Dependency[];
  resources: Resource[];
  assignments: ResourceAssignment[];
  exchangeRates: ExchangeRate[];
}): ScheduleComputation | null {
  if (!state.project || state.calendars.length === 0) return null;
  return computeSchedule({
    project: state.project,
    calendars: state.calendars,
    wbsNodes: state.wbsNodes,
    activities: state.activities,
    dependencies: state.dependencies,
    resources: state.resources,
    assignments: state.assignments,
    exchangeRates: state.exchangeRates,
  });
}

function applyMaybeSchedule(
  state: ProjectState,
  nextState: {
    project: Project | null;
    calendars: WorkCalendar[];
    wbsNodes: WBSNode[];
    activities: Activity[];
    dependencies: Dependency[];
    resources: Resource[];
    assignments: ResourceAssignment[];
    exchangeRates: ExchangeRate[];
  },
): ScheduleComputation | null {
  const { autoSchedule, setScheduleDirty } = useUIStore.getState();
  if (!autoSchedule) {
    setScheduleDirty(true);
    return state.schedule;
  }
  setScheduleDirty(false);
  return runCpmFromState(nextState);
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  loading: true,
  error: null,
  projectsList: [],
  epsNodes: [],
  projectSummaries: [],
  activeEpsId: DEFAULT_GENERAL_EPS_ID,
  project: null,
  calendars: [],
  wbsNodes: [],
  activities: [],
  dependencies: [],
  resources: [],
  assignments: [],
  exchangeRates: [],
  baselines: [],
  baselineActivities: [],
  baselineAssignments: [],
  delayEvents: [],
  activityCodeTypes: [],
  activityCodeValues: [],
  financialPeriods: [],
  periodSnapshots: [],
  activitySteps: [],
  schedule: null,
  oosResolutionLog: [],

  recalculateSchedule: () => {
    const schedule = runCpmFromState(get());
    useUIStore.getState().setScheduleDirty(false);
    set({ schedule });
  },

  bootstrap: async () => {
    try {
      set({ loading: true, error: null });
      let projects = await listProjects();
      if (projects.length === 0) {
        const seed = buildSeedProjectBundle();
        await saveProjectBundle(seed);
        await setSetting(APP_SETTING_KEYS.activeProjectId, seed.project.id);
        projects = [seed.project];
      }

      const savedActiveId = await getSetting(APP_SETTING_KEYS.activeProjectId);
      const targetId =
        projects.find((p) => p.id === savedActiveId)?.id ?? projects[0]?.id;

      if (!targetId) {
        set({ loading: false, error: 'No project available.' });
        return;
      }

      const bundle = await loadProjectBundle(targetId);
      if (!bundle) {
        set({ loading: false, error: 'Failed to load project bundle.' });
        return;
      }

      // Upgrade Phase 1 seed DB seamlessly if baseline snapshots or delayEvents were empty
      if (bundle.project.id === SEED_PROJECT_ID) {
        const freshSeed = buildSeedProjectBundle();
        if (bundle.baselines.length > 0 && bundle.baselineActivities.length === 0) {
          bundle.baselineActivities = freshSeed.baselineActivities;
          bundle.dependencies = bundle.dependencies.some((d) => d.id === 'dep-45')
            ? bundle.dependencies
            : freshSeed.dependencies;
          await db.baselineActivities.bulkPut(bundle.baselineActivities);
          await db.dependencies.bulkPut(bundle.dependencies);
        }
        if ((!bundle.delayEvents || bundle.delayEvents.length === 0) && freshSeed.delayEvents?.length) {
          bundle.delayEvents = freshSeed.delayEvents;
          await db.delayEvents.bulkPut(bundle.delayEvents);
        }
        if (
          (!bundle.activityCodeTypes || bundle.activityCodeTypes.length === 0) &&
          freshSeed.activityCodeTypes?.length
        ) {
          bundle.activityCodeTypes = freshSeed.activityCodeTypes;
          bundle.activityCodeValues = freshSeed.activityCodeValues ?? [];
          const seedMap = new Map(freshSeed.activities.map((a) => [a.activityCode, a.codeValues]));
          bundle.activities = bundle.activities.map((a) => {
            if (a.codeValues && Object.keys(a.codeValues).length > 0) return a;
            const cv = seedMap.get(a.activityCode);
            return cv ? { ...a, codeValues: { ...cv } } : a;
          });
          await saveActivityCodeTypesBulk(bundle.activityCodeTypes);
          await saveActivityCodeValuesBulk(bundle.activityCodeValues);
          await saveActivitiesBulk(bundle.activities);
        }
        // Seed LOE activity & sample activity steps seamlessly on older DBs
        const hasLoe = bundle.activities.some((a) => a.nodeType === 'loe');
        if (!hasLoe) {
          const loeAct = freshSeed.activities.find((a) => a.nodeType === 'loe');
          if (loeAct) {
            bundle.activities = [...bundle.activities, loeAct];
            await saveActivitiesBulk([loeAct]);
            const loeDeps = freshSeed.dependencies.filter(
              (d) => d.predecessorId === loeAct.id || d.successorId === loeAct.id,
            );
            if (loeDeps.length > 0) {
              bundle.dependencies = [...bundle.dependencies, ...loeDeps];
              await saveDependenciesBulk(loeDeps);
            }
            const loeAsgs = freshSeed.assignments.filter((a) => a.activityId === loeAct.id);
            if (loeAsgs.length > 0) {
              bundle.assignments = [...bundle.assignments, ...loeAsgs];
              await saveAssignmentsBulk(loeAsgs);
            }
          }
        }
        if ((!bundle.activitySteps || bundle.activitySteps.length === 0) && freshSeed.activitySteps?.length) {
          bundle.activitySteps = freshSeed.activitySteps;
          await saveActivityStepsBulk(bundle.activitySteps);
        }
      }

      const schedule = runCpmFromState(bundle);
      const finishDate = schedule?.ok ? schedule.projectFinish : bundle.project.startDate;

      // v5.0 Zero-data-loss EPS Auto-Migration on startup
      let epsNodes = await listEpsNodes();
      if (epsNodes.length === 0) {
        epsNodes = createDefaultEpsNodes();
        await replaceEpsNodes(epsNodes);
      }

      let records = await listProjectRecords();
      if (records.length === 0) {
        const isSample = bundle.project.id === SEED_PROJECT_ID;
        const summary = computeProjectSummary(bundle, DEFAULT_GENERAL_EPS_ID, finishDate, isSample);
        const migratedRec: ProjectRecord = { ...summary, snapshot: bundle };
        await saveProjectRecord(migratedRec);
        records = [migratedRec];
      }

      const activeRec = records.find((r) => r.id === bundle.project.id);
      const summaries: ProjectSummary[] = records.map(({ snapshot: _s, ...sum }) => {
        void _s;
        return sum;
      });
      const activeEpsId = activeRec?.epsId ?? epsNodes[1]?.id ?? epsNodes[0]?.id ?? DEFAULT_GENERAL_EPS_ID;

      set({
        loading: false,
        projectsList: projects,
        epsNodes,
        projectSummaries: summaries,
        activeEpsId,
        project: bundle.project,
        calendars: bundle.calendars,
        wbsNodes: bundle.wbsNodes,
        activities: bundle.activities,
        dependencies: bundle.dependencies,
        resources: bundle.resources,
        assignments: bundle.assignments,
        exchangeRates: bundle.exchangeRates,
        baselines: bundle.baselines,
        baselineActivities: bundle.baselineActivities,
        baselineAssignments: bundle.baselineAssignments,
        delayEvents: bundle.delayEvents ?? [],
        activityCodeTypes: bundle.activityCodeTypes ?? [],
        activityCodeValues: bundle.activityCodeValues ?? [],
        financialPeriods: bundle.financialPeriods ?? [],
        periodSnapshots: bundle.periodSnapshots ?? [],
        activitySteps: bundle.activitySteps ?? [],
        schedule,
      });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Unknown IndexedDB error',
      });
    }
  },

  resetToSeed: async () => {
    const seed = buildSeedProjectBundle();
    await saveProjectBundle(seed);
    await setSetting(APP_SETTING_KEYS.activeProjectId, seed.project.id);
    useHistoryStore.getState().clear();
    const schedule = runCpmFromState(seed);
    useUIStore.getState().setScheduleDirty(false);
    set({
      projectsList: [seed.project],
      project: seed.project,
      calendars: seed.calendars,
      wbsNodes: seed.wbsNodes,
      activities: seed.activities,
      dependencies: seed.dependencies,
      resources: seed.resources,
      assignments: seed.assignments,
      exchangeRates: seed.exchangeRates,
      baselines: seed.baselines,
      baselineActivities: seed.baselineActivities,
      baselineAssignments: seed.baselineAssignments,
      delayEvents: seed.delayEvents ?? [],
      activityCodeTypes: seed.activityCodeTypes ?? [],
      activityCodeValues: seed.activityCodeValues ?? [],
      financialPeriods: seed.financialPeriods ?? [],
      periodSnapshots: seed.periodSnapshots ?? [],
      activitySteps: seed.activitySteps ?? [],
      schedule,
    });
  },

  updateProjectFields: async (patch) => {
    const current = get().project;
    if (!current) return;
    const prevBundle = get().getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const updated: Project = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    const nextState = { ...get(), project: updated };
    set({
      project: updated,
      projectsList: nextState.projectsList.map((p) => (p.id === updated.id ? updated : p)),
      schedule: applyMaybeSchedule(get(), nextState),
    });
    await updateProjectMeta(updated);
  },

  upsertCalendar: async (calendar) => {
    const prevBundle = get().getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const currentCals = get().calendars;
    const exists = currentCals.some((c) => c.id === calendar.id);
    let nextCals = exists
      ? currentCals.map((c) => (c.id === calendar.id ? calendar : c))
      : [...currentCals, calendar];

    // Ensure single default calendar flag
    if (calendar.isDefault) {
      nextCals = nextCals.map((c) => ({ ...c, isDefault: c.id === calendar.id }));
    }

    const project = get().project;
    const updatedProject =
      calendar.isDefault && project
        ? { ...project, defaultCalendarId: calendar.id, updatedAt: new Date().toISOString() }
        : project;

    const nextState = { ...get(), calendars: nextCals, project: updatedProject };
    set({
      calendars: nextCals,
      project: updatedProject,
      schedule: applyMaybeSchedule(get(), nextState),
    });

    await saveCalendarsBulk(nextCals);
    if (updatedProject && calendar.isDefault) {
      await updateProjectMeta(updatedProject);
    }
  },

  deleteCalendar: async (calendarId) => {
    const state = get();
    if (state.calendars.length <= 1) {
      return { ok: false, reason: 'At least one calendar must remain.' };
    }
    if (state.project?.defaultCalendarId === calendarId) {
      return { ok: false, reason: 'Cannot delete the default project calendar.' };
    }
    const usedBy = state.activities.some((a) => a.calendarId === calendarId);
    if (usedBy) {
      return { ok: false, reason: 'Calendar is assigned to one or more activities.' };
    }
    const nextCals = state.calendars.filter((c) => c.id !== calendarId);
    set({
      calendars: nextCals,
      schedule: applyMaybeSchedule(state, { ...state, calendars: nextCals }),
    });
    await db.calendars.delete(calendarId);
    return { ok: true };
  },

  toggleWbsCollapse: async (wbsId) => {
    const nextNodes = get().wbsNodes.map((w) =>
      w.id === wbsId ? { ...w, isCollapsed: !w.isCollapsed } : w,
    );
    set({ wbsNodes: nextNodes });
    const changed = nextNodes.find((w) => w.id === wbsId);
    if (changed) await saveWbsNodesBulk([changed]);
  },

  setAllWbsCollapsed: async (collapsedIds) => {
    const current = get().wbsNodes;
    const changed: WBSNode[] = [];
    const nextNodes = current.map((w) => {
      const shouldCollapse = collapsedIds.has(w.id);
      if (w.isCollapsed === shouldCollapse) return w;
      const updated = { ...w, isCollapsed: shouldCollapse };
      changed.push(updated);
      return updated;
    });
    if (changed.length === 0) return;
    set({ wbsNodes: nextNodes });
    await saveWbsNodesBulk(changed);
  },

  updateActivity: async (activityId, patch) => {
    const state = get();
    const existing = state.activities.find((a) => a.id === activityId);
    if (!existing) return;
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const normalizedPatch: Partial<Activity> = { ...patch };
    if (normalizedPatch.durationDays !== undefined) {
      const n = Number(normalizedPatch.durationDays);
      if (Number.isFinite(n)) {
        normalizedPatch.durationDays = Math.max(0, Math.round(n));
      } else {
        delete normalizedPatch.durationDays;
      }
    }
    if (normalizedPatch.remainingDurationDays !== undefined) {
      const n = Number(normalizedPatch.remainingDurationDays);
      if (Number.isFinite(n)) {
        normalizedPatch.remainingDurationDays = Math.max(0, Math.round(n));
      } else {
        delete normalizedPatch.remainingDurationDays;
      }
    }
    if (normalizedPatch.nodeType === 'milestone') {
      normalizedPatch.durationDays = 0;
      normalizedPatch.remainingDurationDays = 0;
    }
    if (normalizedPatch.physicalPercentComplete !== undefined) {
      const n = Number(normalizedPatch.physicalPercentComplete);
      if (Number.isFinite(n)) {
        normalizedPatch.physicalPercentComplete = Math.max(0, Math.min(100, Math.round(n * 100) / 100));
      } else {
        delete normalizedPatch.physicalPercentComplete;
      }
    }
    if (normalizedPatch.durationPercentComplete !== undefined) {
      const n = Number(normalizedPatch.durationPercentComplete);
      if (Number.isFinite(n)) {
        normalizedPatch.durationPercentComplete = Math.max(0, Math.min(100, Math.round(n * 100) / 100));
      } else {
        delete normalizedPatch.durationPercentComplete;
      }
    }

    const updated: Activity = { ...existing, ...normalizedPatch };

    // Keep remainingDurationDays and durationPercentComplete in sync strictly with EACH OTHER
    // (NEVER touching physicalPercentComplete — P6 strict decoupling in Physical mode!).
    const isCompleted = Boolean(updated.actualFinish);
    const isInProgress = Boolean(updated.actualStart) && !isCompleted;
    const nextDur = updated.nodeType === 'milestone' ? 0 : updated.durationDays;
    if ('remainingDurationDays' in normalizedPatch) {
      if (isCompleted || updated.nodeType === 'milestone') {
        updated.remainingDurationDays = 0;
        if (isCompleted) updated.durationPercentComplete = 100;
      } else if (!isInProgress) {
        if (normalizedPatch.durationPercentComplete === undefined) {
          updated.durationPercentComplete = 0;
        }
      } else if (normalizedPatch.durationPercentComplete === undefined) {
        const rem = Math.max(0, updated.remainingDurationDays ?? nextDur);
        updated.durationPercentComplete =
          nextDur > 0
            ? Math.max(0, Math.min(100, Math.round(((nextDur - rem) / nextDur) * 10000) / 100))
            : 0;
      }
    } else {
      if (isCompleted || updated.nodeType === 'milestone' || nextDur === 0) {
        if (existing.remainingDurationDays !== undefined || updated.nodeType === 'milestone') {
          updated.remainingDurationDays = 0;
        }
      } else if (!isInProgress) {
        if (normalizedPatch.durationDays !== undefined) {
          updated.remainingDurationDays = nextDur;
        }
      } else if (normalizedPatch.durationPercentComplete !== undefined) {
        updated.remainingDurationDays = Math.max(
          0,
          Math.round(nextDur * (1 - updated.durationPercentComplete / 100)),
        );
      } else if (
        normalizedPatch.durationDays !== undefined &&
        existing.remainingDurationDays !== undefined
      ) {
        const delta = nextDur - existing.durationDays;
        updated.remainingDurationDays = Math.max(0, existing.remainingDurationDays + delta);
        updated.durationPercentComplete =
          nextDur > 0
            ? Math.max(
                0,
                Math.min(
                  100,
                  Math.round(((nextDur - updated.remainingDurationDays) / nextDur) * 10000) / 100,
                ),
              )
            : 0;
      }
    }

    const nextActivities = state.activities.map((a) => (a.id === activityId ? updated : a));
    const nextState = { ...state, activities: nextActivities };
    set({
      activities: nextActivities,
      schedule: applyMaybeSchedule(state, nextState),
    });
    await saveActivitiesBulk([updated]);
  },

  addActivity: async (wbsId, nodeType = 'task') => {
    const state = get();
    if (!state.project) return null;
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const siblingActs = state.activities.filter((a) => a.wbsId === wbsId);
    const maxSort = siblingActs.reduce((m, a) => Math.max(m, a.sortOrder), 0);

    // Generate clean unique construction Activity ID like A8010
    const existingCodes = new Set(state.activities.map((a) => a.activityCode));
    let num = (state.activities.length + 1) * 10 + 1000;
    while (existingCodes.has(`A${num}`)) num += 10;

    const newAct: Activity = {
      id: `act-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      projectId: state.project.id,
      wbsId,
      activityCode: `A${num}`,
      name:
        nodeType === 'milestone'
          ? 'New Milestone'
          : nodeType === 'loe'
            ? 'New Level of Effort'
            : 'New Activity',
      nameAr:
        nodeType === 'milestone'
          ? 'معلم رئيسي جديد'
          : nodeType === 'loe'
            ? 'نشاط جهدي جديد (LOE)'
            : 'نشاط جديد',
      nodeType,
      milestoneType: nodeType === 'milestone' ? 'finish' : undefined,
      durationDays: nodeType === 'milestone' ? 0 : nodeType === 'loe' ? 10 : 5,
      calendarId: null,
      durationPercentComplete: 0,
      physicalPercentComplete: 0,
      fixedCost: 0,
      fixedCostCurrency: state.project.baseCurrency,
      actualFixedCost: 0,
      constraintType: 'NONE',
      sortOrder: maxSort + 10,
    };

    const nextActivities = [...state.activities, newAct];
    set({
      activities: nextActivities,
      schedule: applyMaybeSchedule(state, { ...state, activities: nextActivities }),
    });
    await saveActivitiesBulk([newAct]);
    return newAct;
  },

  deleteActivity: async (activityId) => {
    const state = get();
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const nextActivities = state.activities.filter((a) => a.id !== activityId);
    const nextDeps = state.dependencies.filter(
      (d) => d.predecessorId !== activityId && d.successorId !== activityId,
    );
    const nextAssignments = state.assignments.filter((a) => a.activityId !== activityId);
    const nextSteps = state.activitySteps.filter((s) => s.activityId !== activityId);
    const nextState = {
      ...state,
      activities: nextActivities,
      dependencies: nextDeps,
      assignments: nextAssignments,
    };
    set({
      activities: nextActivities,
      dependencies: nextDeps,
      assignments: nextAssignments,
      activitySteps: nextSteps,
      schedule: applyMaybeSchedule(state, nextState),
    });

    await db.transaction(
      'rw',
      [db.activities, db.dependencies, db.assignments, db.activitySteps],
      async () => {
        await db.activities.delete(activityId);
        const removedDepIds = state.dependencies
          .filter((d) => d.predecessorId === activityId || d.successorId === activityId)
          .map((d) => d.id);
        if (removedDepIds.length) await db.dependencies.bulkDelete(removedDepIds);
        const removedAsgIds = state.assignments
          .filter((a) => a.activityId === activityId)
          .map((a) => a.id);
        if (removedAsgIds.length) await db.assignments.bulkDelete(removedAsgIds);
        await db.activitySteps.where('activityId').equals(activityId).delete();
      },
    );
  },

  addWbsNode: async (parentId) => {
    const state = get();
    if (!state.project) return null;
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const siblings = state.wbsNodes.filter((w) => w.parentId === parentId);
    const maxSort = siblings.reduce((m, w) => Math.max(m, w.sortOrder), 0);
    const parent = parentId ? state.wbsNodes.find((w) => w.id === parentId) : undefined;
    const nextCode = parent
      ? `${parent.code}.${siblings.length + 1}`
      : String(siblings.length + 1);

    const node: WBSNode = {
      id: `wbs-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      projectId: state.project.id,
      parentId,
      code: nextCode,
      name: 'New WBS Phase',
      nameAr: 'مرحلة WBS جديدة',
      sortOrder: maxSort + 10,
      isCollapsed: false,
    };
    const nextNodes = [...state.wbsNodes, node];
    set({
      wbsNodes: nextNodes,
      schedule: runCpmFromState({ ...state, wbsNodes: nextNodes }),
    });
    await saveWbsNodesBulk([node]);
    return node;
  },

  updateWbsNode: async (wbsId, patch) => {
    const state = get();
    const existing = state.wbsNodes.find((w) => w.id === wbsId);
    if (!existing) return;
    const updated = { ...existing, ...patch };
    const nextNodes = state.wbsNodes.map((w) => (w.id === wbsId ? updated : w));
    set({ wbsNodes: nextNodes });
    await saveWbsNodesBulk([updated]);
  },

  deleteWbsNode: async (wbsId) => {
    const state = get();
    const hasChildWbs = state.wbsNodes.some((w) => w.parentId === wbsId);
    const hasChildActs = state.activities.some((a) => a.wbsId === wbsId);
    if (hasChildWbs || hasChildActs) {
      return { ok: false, reason: 'Remove child items before deleting this WBS phase.' };
    }
    const nextNodes = state.wbsNodes.filter((w) => w.id !== wbsId);
    set({
      wbsNodes: nextNodes,
      schedule: runCpmFromState({ ...state, wbsNodes: nextNodes }),
    });
    await db.wbsNodes.delete(wbsId);
    return { ok: true };
  },

  indentWbsNode: async (wbsId) => {
    const state = get();
    const node = state.wbsNodes.find((w) => w.id === wbsId);
    if (!node) return false;
    const siblings = state.wbsNodes
      .filter((w) => w.parentId === node.parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const idx = siblings.findIndex((w) => w.id === wbsId);
    if (idx <= 0) return false; // No preceding sibling to indent under
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const newParent = siblings[idx - 1]!;
    const updated: WBSNode = { ...node, parentId: newParent.id };
    const updatedParent: WBSNode = { ...newParent, isCollapsed: false };
    const nextNodes = state.wbsNodes.map((w) =>
      w.id === wbsId ? updated : w.id === newParent.id ? updatedParent : w,
    );
    set({
      wbsNodes: nextNodes,
      schedule: runCpmFromState({ ...state, wbsNodes: nextNodes }),
    });
    await saveWbsNodesBulk([updated, updatedParent]);
    return true;
  },

  outdentWbsNode: async (wbsId) => {
    const state = get();
    const node = state.wbsNodes.find((w) => w.id === wbsId);
    if (!node || !node.parentId) return false;
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const parent = state.wbsNodes.find((w) => w.id === node.parentId);
    const updated: WBSNode = { ...node, parentId: parent?.parentId ?? null };
    const nextNodes = state.wbsNodes.map((w) => (w.id === wbsId ? updated : w));
    set({
      wbsNodes: nextNodes,
      schedule: runCpmFromState({ ...state, wbsNodes: nextNodes }),
    });
    await saveWbsNodesBulk([updated]);
    return true;
  },

  moveWbsNode: async (wbsId, direction) => {
    const state = get();
    const res = moveWbsNodeInList(state.wbsNodes, wbsId, direction);
    if (!res.changed) return false;
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    set({
      wbsNodes: res.nextNodes,
      schedule: runCpmFromState({ ...state, wbsNodes: res.nextNodes }),
    });
    await saveWbsNodesBulk(res.updatedNodes);
    return true;
  },

  rescheduleF9: async (newDataDate, logicMode) => {
    const state = get();
    if (!state.project) return null;
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const updatedProject: Project = {
      ...state.project,
      dataDate: newDataDate,
      scheduleLogicMode: logicMode,
    };
    const nextSchedule = runCpmFromState({ ...state, project: updatedProject });
    useUIStore.getState().setScheduleDirty(false);
    set({
      project: updatedProject,
      projectsList: state.projectsList.map((p) => (p.id === updatedProject.id ? updatedProject : p)),
      schedule: nextSchedule,
    });
    await updateProjectMeta(updatedProject);
    return nextSchedule;
  },

  addDependency: async (predecessorId, successorId, type, lagDays) => {
    const state = get();
    if (!state.project) {
      return {
        ok: false,
        error: { message: 'No active project', cycleActivityIds: [], cycleActivityCodes: [] },
      };
    }

    const dup = state.dependencies.some(
      (d) => d.predecessorId === predecessorId && d.successorId === successorId,
    );
    if (dup) {
      return {
        ok: false,
        error: {
          message: 'Relationship already exists between these activities.',
          cycleActivityIds: [predecessorId, successorId],
          cycleActivityCodes: [],
        },
      };
    }

    const cycleErr = validateNewDependency(state.activities, state.dependencies, {
      predecessorId,
      successorId,
    });
    if (cycleErr) {
      return { ok: false, error: cycleErr };
    }

    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const newDep: Dependency = {
      id: `dep-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      projectId: state.project.id,
      predecessorId,
      successorId,
      type,
      lagDays: Number.isFinite(Number(lagDays)) ? Math.round(Number(lagDays)) : 0,
    };
    const nextDeps = [...state.dependencies, newDep];
    const nextState = { ...state, dependencies: nextDeps };
    set({
      dependencies: nextDeps,
      schedule: applyMaybeSchedule(state, nextState),
    });
    await saveDependenciesBulk([newDep]);
    return { ok: true, dependency: newDep };
  },

  updateDependency: async (depId, patch) => {
    const state = get();
    const existing = state.dependencies.find((d) => d.id === depId);
    if (!existing) return;
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const nextLag =
      patch.lagDays !== undefined
        ? Number.isFinite(Number(patch.lagDays))
          ? Math.round(Number(patch.lagDays))
          : existing.lagDays
        : existing.lagDays;
    const updated: Dependency = {
      ...existing,
      ...patch,
      lagDays: nextLag,
    };
    const nextDeps = state.dependencies.map((d) => (d.id === depId ? updated : d));
    set({
      dependencies: nextDeps,
      schedule: applyMaybeSchedule(state, { ...state, dependencies: nextDeps }),
    });
    await saveDependenciesBulk([updated]);
  },

  deleteDependency: async (depId) => {
    const state = get();
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const nextDeps = state.dependencies.filter((d) => d.id !== depId);
    set({
      dependencies: nextDeps,
      schedule: applyMaybeSchedule(state, { ...state, dependencies: nextDeps }),
    });
    await db.dependencies.delete(depId);
  },

  applyOOSResolutionBatch: async (selections) => {
    const state = get();
    if (!state.project || selections.length === 0) {
      return { appliedCount: 0, logEntries: [] };
    }
    const prevBundle = state.getProjectBundle();
    const result = applyOOSResolutions(state.activities, state.dependencies, selections);
    if (result.logEntries.length === 0) {
      return { appliedCount: 0, logEntries: [] };
    }

    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    // Explicit Resolve always recalculates CPM immediately so dates & OOS badge refresh
    const nextSchedule = runCpmFromState({
      ...state,
      dependencies: result.updatedDependencies,
    });
    useUIStore.getState().setScheduleDirty(false);

    set({
      dependencies: result.updatedDependencies,
      schedule: nextSchedule,
      oosResolutionLog: [...state.oosResolutionLog, ...result.logEntries],
    });

    await db.transaction('rw', [db.dependencies], async () => {
      if (result.removedIds.length > 0) await db.dependencies.bulkDelete(result.removedIds);
      if (result.modifiedDeps.length > 0) await db.dependencies.bulkPut(result.modifiedDeps);
    });

    return { appliedCount: result.logEntries.length, logEntries: result.logEntries };
  },

  upsertResource: async (resource) => {
    const state = get();
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const exists = state.resources.some((r) => r.id === resource.id);
    const nextResources = exists
      ? state.resources.map((r) => (r.id === resource.id ? resource : r))
      : [...state.resources, resource];
    set({
      resources: nextResources,
      schedule: runCpmFromState({ ...state, resources: nextResources }),
    });
    await saveResourcesBulk([resource]);
  },

  deleteResource: async (resourceId) => {
    const state = get();
    const inUse = state.assignments.some((a) => a.resourceId === resourceId);
    if (inUse) {
      return { ok: false, reason: 'Resource is assigned to one or more activities.' };
    }
    const nextResources = state.resources.filter((r) => r.id !== resourceId);
    set({
      resources: nextResources,
      schedule: runCpmFromState({ ...state, resources: nextResources }),
    });
    await db.resources.delete(resourceId);
    return { ok: true };
  },

  upsertAssignment: async (assignment) => {
    const state = get();
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const exists = state.assignments.some((a) => a.id === assignment.id);
    const nextAssignments = exists
      ? state.assignments.map((a) => (a.id === assignment.id ? assignment : a))
      : [...state.assignments, assignment];
    set({
      assignments: nextAssignments,
      schedule: runCpmFromState({ ...state, assignments: nextAssignments }),
    });
    await saveAssignmentsBulk([assignment]);
  },

  deleteAssignment: async (assignmentId) => {
    const state = get();
    const nextAssignments = state.assignments.filter((a) => a.id !== assignmentId);
    set({
      assignments: nextAssignments,
      schedule: runCpmFromState({ ...state, assignments: nextAssignments }),
    });
    await db.assignments.delete(assignmentId);
  },

  upsertExchangeRate: async (currencyCode, rateToBase) => {
    const state = get();
    if (!state.project || !Number.isFinite(rateToBase) || rateToBase <= 0) return;
    const code = currencyCode.toUpperCase().trim();
    if (!code) return;
    const effectiveRate = code === state.project.baseCurrency.toUpperCase() ? 1.0 : rateToBase;
    const existing = state.exchangeRates.find((fx) => fx.currencyCode.toUpperCase() === code);
    const updated: ExchangeRate = {
      id: existing?.id ?? `fx-${code.toLowerCase()}-${Date.now()}`,
      projectId: state.project.id,
      currencyCode: code,
      rateToBase: effectiveRate,
      updatedAt: new Date().toISOString(),
    };
    const nextRates = existing
      ? state.exchangeRates.map((fx) => (fx.currencyCode.toUpperCase() === code ? updated : fx))
      : [...state.exchangeRates, updated];
    set({
      exchangeRates: nextRates,
      schedule: runCpmFromState({ ...state, exchangeRates: nextRates }),
    });
    await saveExchangeRatesBulk([updated]);
  },

  deleteExchangeRate: async (currencyCode) => {
    const state = get();
    if (!state.project) return { ok: false };
    const code = currencyCode.toUpperCase();
    if (code === state.project.baseCurrency.toUpperCase()) {
      return { ok: false, reason: 'Cannot delete the project Base Currency.' };
    }
    const usedByRes = state.resources.some((r) => r.currency.toUpperCase() === code);
    const usedByAct = state.activities.some((a) => a.fixedCostCurrency.toUpperCase() === code && a.fixedCost > 0);
    if (usedByRes || usedByAct) {
      return { ok: false, reason: 'Currency is currently used by resources or fixed costs.' };
    }
    const target = state.exchangeRates.find((fx) => fx.currencyCode.toUpperCase() === code);
    if (!target) return { ok: false };
    const nextRates = state.exchangeRates.filter((fx) => fx.currencyCode.toUpperCase() !== code);
    set({ exchangeRates: nextRates });
    await db.exchangeRates.delete(target.id);
    return { ok: true };
  },

  changeBaseCurrency: async (newBaseCurrency) => {
    const state = get();
    if (!state.project) return;
    const newCode = newBaseCurrency.toUpperCase();
    const oldRate =
      state.exchangeRates.find((fx) => fx.currencyCode.toUpperCase() === newCode)?.rateToBase ?? 1;
    if (oldRate <= 0) return;

    const now = new Date().toISOString();
    // Rebase all rates so newBaseCurrency = 1.0
    const nextRates: ExchangeRate[] = state.exchangeRates.map((fx) => ({
      ...fx,
      rateToBase: fx.currencyCode.toUpperCase() === newCode ? 1.0 : fx.rateToBase / oldRate,
      updatedAt: now,
    }));
    const nextProject: Project = { ...state.project, baseCurrency: newCode, updatedAt: now };
    // Rebase stored baseline snapshots so EVM comparisons stay consistent
    const nextBaselineActs = state.baselineActivities.map((b) => ({
      ...b,
      plannedCostBase: b.plannedCostBase / oldRate,
    }));
    const nextState = {
      ...state,
      project: nextProject,
      exchangeRates: nextRates,
      baselineActivities: nextBaselineActs,
    };
    set({
      project: nextProject,
      exchangeRates: nextRates,
      baselineActivities: nextBaselineActs,
      schedule: runCpmFromState(nextState),
    });
    await db.transaction(
      'rw',
      [db.projects, db.exchangeRates, db.baselineActivities],
      async () => {
        await db.projects.put(nextProject);
        await db.exchangeRates.bulkPut(nextRates);
        if (nextBaselineActs.length > 0) await db.baselineActivities.bulkPut(nextBaselineActs);
      },
    );
  },

  createBaseline: async (name, nameAr, description) => {
    const state = get();
    if (!state.project || !state.schedule?.ok) return null;
    const id = `bl-${Date.now()}`;
    const now = new Date().toISOString();
    const bl: Baseline = {
      id,
      projectId: state.project.id,
      name: name.trim() || `Baseline ${state.baselines.length + 1}`,
      nameAr: nameAr.trim() || name.trim() || `خط أساس ${state.baselines.length + 1}`,
      description,
      dataDate: state.project.dataDate,
      createdAt: now,
      isActive: true,
    };
    const snapshots: BaselineActivitySnapshot[] = state.activities.map((a) => {
      const s = state.schedule && state.schedule.ok ? state.schedule.activities[a.id] : undefined;
      return {
        id: `bla-${id}-${a.id}`,
        baselineId: id,
        activityId: a.id,
        startDate: s?.earlyStart ?? state.project!.startDate,
        finishDate: s?.earlyFinish ?? state.project!.startDate,
        startEpochDay: s?.esEpoch ?? 0,
        endEpochDay: s?.efEpoch ?? 0,
        durationDays: a.nodeType === 'milestone' ? 0 : a.durationDays,
        plannedCostBase: s?.plannedCostBase ?? 0,
      };
    });

    const nextBaselines = state.baselines.map((b) => ({ ...b, isActive: false })).concat(bl);
    const nextSnapshots = [...state.baselineActivities, ...snapshots];
    const nextProject = { ...state.project, activeBaselineId: id, updatedAt: now };

    set({
      project: nextProject,
      baselines: nextBaselines,
      baselineActivities: nextSnapshots,
    });
    await db.transaction('rw', [db.projects, db.baselines, db.baselineActivities], async () => {
      await db.projects.put(nextProject);
      await db.baselines.bulkPut(nextBaselines);
      if (snapshots.length) await db.baselineActivities.bulkPut(snapshots);
    });
    return bl;
  },

  importBaselineSnapshot: async (baseline, snapshots, setActive) => {
    const state = get();
    if (!state.project) return;
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const blRecord: Baseline = { ...baseline, isActive: setActive };
    const nextBaselines = state.baselines
      .map((b) => (setActive ? { ...b, isActive: false } : b))
      .concat(blRecord);
    const nextSnapshots = [...state.baselineActivities, ...snapshots];
    const nextProject = setActive
      ? { ...state.project, activeBaselineId: blRecord.id, updatedAt: new Date().toISOString() }
      : state.project;

    set({
      project: nextProject,
      baselines: nextBaselines,
      baselineActivities: nextSnapshots,
    });
    await db.transaction('rw', [db.projects, db.baselines, db.baselineActivities], async () => {
      if (setActive) await db.projects.put(nextProject);
      await db.baselines.bulkPut(nextBaselines);
      if (snapshots.length) await db.baselineActivities.bulkPut(snapshots);
    });
  },

  applyGlobalChangeCommit: async (nextActivities, nextAssignments) => {
    const state = get();
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const schedule = applyMaybeSchedule(state, {
      ...state,
      activities: nextActivities,
      assignments: nextAssignments,
    });
    set({
      activities: nextActivities,
      assignments: nextAssignments,
      schedule,
    });
    await db.transaction('rw', [db.activities, db.assignments], async () => {
      if (nextActivities.length) await db.activities.bulkPut(nextActivities);
      if (nextAssignments.length) await db.assignments.bulkPut(nextAssignments);
    });
  },

  commitSpreadsheetImport: async (plan) => {
    const state = get();
    if (!state.project) return;
    if (
      plan.newWbsNodes.length === 0 &&
      plan.newActivities.length === 0 &&
      plan.updatedActivities.length === 0 &&
      plan.newDependencies.length === 0
    ) {
      return;
    }
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const updatedMap = new Map(plan.updatedActivities.map((a) => [a.id, a]));
    const nextWbsNodes = [...state.wbsNodes, ...plan.newWbsNodes];
    const nextActivities = [
      ...state.activities.map((a) => updatedMap.get(a.id) ?? a),
      ...plan.newActivities,
    ];
    const nextDependencies = [...state.dependencies, ...plan.newDependencies];

    const schedule = applyMaybeSchedule(state, {
      ...state,
      wbsNodes: nextWbsNodes,
      activities: nextActivities,
      dependencies: nextDependencies,
    });

    set({
      wbsNodes: nextWbsNodes,
      activities: nextActivities,
      dependencies: nextDependencies,
      schedule,
    });

    await db.transaction('rw', [db.wbsNodes, db.activities, db.dependencies], async () => {
      if (plan.newWbsNodes.length) await db.wbsNodes.bulkPut(plan.newWbsNodes);
      if (plan.newActivities.length) await db.activities.bulkPut(plan.newActivities);
      if (plan.updatedActivities.length) await db.activities.bulkPut(plan.updatedActivities);
      if (plan.newDependencies.length) await db.dependencies.bulkPut(plan.newDependencies);
    });
  },

  applyResourceSpreadsheetImport: async (plan) => {
    const state = get();
    if (!state.project) return;
    if (
      plan.newResources.length === 0 &&
      plan.updatedResources.length === 0 &&
      plan.newAssignments.length === 0 &&
      plan.updatedAssignments.length === 0 &&
      plan.replaceActivityIds.length === 0
    ) {
      return;
    }

    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const updResMap = new Map(plan.updatedResources.map((r) => [r.id, r]));
    const nextResources = [
      ...state.resources.map((r) => updResMap.get(r.id) ?? r),
      ...plan.newResources,
    ];

    const replaceActSet = new Set(plan.replaceActivityIds);
    const removedAsgIds =
      replaceActSet.size > 0
        ? state.assignments.filter((a) => replaceActSet.has(a.activityId)).map((a) => a.id)
        : [];
    const baseAssignments =
      replaceActSet.size > 0
        ? state.assignments.filter((a) => !replaceActSet.has(a.activityId))
        : state.assignments;

    const updAsgMap = new Map(plan.updatedAssignments.map((a) => [a.id, a]));
    const nextAssignments = [
      ...baseAssignments.map((a) => updAsgMap.get(a.id) ?? a),
      ...plan.newAssignments,
    ];

    const schedule = applyMaybeSchedule(state, {
      ...state,
      resources: nextResources,
      assignments: nextAssignments,
    });

    set({
      resources: nextResources,
      assignments: nextAssignments,
      schedule,
    });

    await db.transaction('rw', [db.resources, db.assignments], async () => {
      if (plan.newResources.length) await db.resources.bulkPut(plan.newResources);
      if (plan.updatedResources.length) await db.resources.bulkPut(plan.updatedResources);
      if (removedAsgIds.length) await db.assignments.bulkDelete(removedAsgIds);
      if (plan.updatedAssignments.length) await db.assignments.bulkPut(plan.updatedAssignments);
      if (plan.newAssignments.length) await db.assignments.bulkPut(plan.newAssignments);
    });
  },

  moveActivitiesToWbs: async (activityIds, targetWbsId) => {
    const state = get();
    if (!state.project || activityIds.length === 0) return 0;
    const validTarget = state.wbsNodes.some((w) => w.id === targetWbsId);
    if (!validTarget) return 0;

    const prevBundle = state.getProjectBundle();
    const nextActivities = planMoveActivities(state.activities, activityIds, targetWbsId);
    const changed = nextActivities.filter((a, i) => a !== state.activities[i]);
    if (changed.length === 0) return 0;

    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const schedule = applyMaybeSchedule(state, {
      ...state,
      activities: nextActivities,
    });

    set({ activities: nextActivities, schedule });
    await db.activities.bulkPut(changed);
    return changed.length;
  },

  cloneActivitiesToWbs: async (activityIds, targetWbsId, options) => {
    const state = get();
    if (!state.project || activityIds.length === 0) return null;
    const sourceSet = new Set(activityIds);
    const sourceActivities = state.activities.filter((a) => sourceSet.has(a.id));
    if (sourceActivities.length === 0) return null;

    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const plan = planCloneActivities({
      sourceActivities,
      allActivities: state.activities,
      dependencies: state.dependencies,
      assignments: state.assignments,
      steps: state.activitySteps,
      targetWbsId,
      options,
    });

    const nextActivities = [...state.activities, ...plan.newActivities];
    const nextDependencies = [...state.dependencies, ...plan.newDependencies];
    const nextAssignments = [...state.assignments, ...plan.newAssignments];
    const nextSteps = [...state.activitySteps, ...plan.newSteps];

    const schedule = applyMaybeSchedule(state, {
      ...state,
      activities: nextActivities,
      dependencies: nextDependencies,
      assignments: nextAssignments,
    });

    set({
      activities: nextActivities,
      dependencies: nextDependencies,
      assignments: nextAssignments,
      activitySteps: nextSteps,
      schedule,
    });

    await db.transaction(
      'rw',
      [db.activities, db.dependencies, db.assignments, db.activitySteps],
      async () => {
        if (plan.newActivities.length) await db.activities.bulkPut(plan.newActivities);
        if (plan.newDependencies.length) await db.dependencies.bulkPut(plan.newDependencies);
        if (plan.newAssignments.length) await db.assignments.bulkPut(plan.newAssignments);
        if (plan.newSteps.length) await db.activitySteps.bulkPut(plan.newSteps);
      },
    );

    return plan;
  },

  dissolveActivityById: async (activityId) => {
    const state = get();
    if (!state.project) return null;
    const target = state.activities.find((a) => a.id === activityId);
    if (!target) return null;

    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const res = dissolveActivity(state.activities, state.dependencies, activityId);
    const nextAssignments = state.assignments.filter((a) => a.activityId !== activityId);
    const nextSteps = state.activitySteps.filter((s) => s.activityId !== activityId);
    const removedDepIds = state.dependencies
      .filter((d) => d.predecessorId === activityId || d.successorId === activityId)
      .map((d) => d.id);
    const newDepsOnly = res.nextDependencies.filter(
      (d) => !state.dependencies.some((old) => old.id === d.id),
    );

    const schedule = applyMaybeSchedule(state, {
      ...state,
      activities: res.nextActivities,
      dependencies: res.nextDependencies,
      assignments: nextAssignments,
    });

    set({
      activities: res.nextActivities,
      dependencies: res.nextDependencies,
      assignments: nextAssignments,
      activitySteps: nextSteps,
      schedule,
    });

    await db.transaction(
      'rw',
      [db.activities, db.dependencies, db.assignments, db.activitySteps],
      async () => {
        await db.activities.delete(activityId);
        if (removedDepIds.length) await db.dependencies.bulkDelete(removedDepIds);
        if (newDepsOnly.length) await db.dependencies.bulkPut(newDepsOnly);
        await db.assignments.where('activityId').equals(activityId).delete();
        await db.activitySteps.where('activityId').equals(activityId).delete();
      },
    );

    return res;
  },

  linkSelectedActivities: async (selectedIdsInDisplayOrder) => {
    const state = get();
    const res = linkActivitiesSequentially(
      state.activities,
      selectedIdsInDisplayOrder,
      state.dependencies,
    );
    if (res.addedCount === 0) return res;

    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const existingIds = new Set(state.dependencies.map((d) => d.id));
    const added = res.nextDependencies.filter((d) => !existingIds.has(d.id));
    const schedule = applyMaybeSchedule(state, {
      ...state,
      dependencies: res.nextDependencies,
    });
    set({ dependencies: res.nextDependencies, schedule });
    if (added.length) await db.dependencies.bulkPut(added);
    return res;
  },

  renumberSelectedActivities: async (selectedIdsInDisplayOrder, options) => {
    const state = get();
    const res = renumberActivityIds(state.activities, selectedIdsInDisplayOrder, options);
    if (!res.ok) return res;

    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const changed = res.nextActivities.filter((a, i) => a !== state.activities[i]);
    const schedule = applyMaybeSchedule(state, {
      ...state,
      activities: res.nextActivities,
    });
    set({ activities: res.nextActivities, schedule });
    if (changed.length) await db.activities.bulkPut(changed);
    return res;
  },

  fillDownSelectedActivities: async (selectedIdsInDisplayOrder, fieldKey) => {
    const state = get();
    const res = fillDownField(
      state.activities,
      selectedIdsInDisplayOrder,
      fieldKey,
      state.project?.dataDate,
    );
    if (res.changedCount === 0) return res;

    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);

    const changed = res.nextActivities.filter((a, i) => a !== state.activities[i]);
    const schedule = applyMaybeSchedule(state, {
      ...state,
      activities: res.nextActivities,
    });
    set({ activities: res.nextActivities, schedule });
    if (changed.length) await db.activities.bulkPut(changed);
    return res;
  },

  quickAssignToActivities: async (activityIds, payload) => {
    const state = get();
    if (!state.project || activityIds.length === 0) {
      return { addedCount: 0, skippedCount: 0 };
    }
    const prevBundle = state.getProjectBundle();

    if (payload.kind === 'resource') {
      const existingKeys = new Set(
        state.assignments.map((a) => `${a.activityId}::${a.resourceId}`),
      );
      const newAsgs: ResourceAssignment[] = [];
      let skippedCount = 0;
      const now = Date.now();
      for (const actId of activityIds) {
        const key = `${actId}::${payload.resourceId}`;
        if (existingKeys.has(key)) {
          skippedCount++;
          continue;
        }
        existingKeys.add(key);
        newAsgs.push({
          id: `qa-asg-${now}-${newAsgs.length + 1}`,
          projectId: state.project.id,
          activityId: actId,
          resourceId: payload.resourceId,
          plannedUnits: Math.max(0, payload.plannedUnits),
          actualUnits: 0,
          remainingUnits: Math.max(0, payload.plannedUnits),
          curveId: payload.curveId,
        });
      }
      if (newAsgs.length === 0) return { addedCount: 0, skippedCount };
      if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
      const nextAssignments = [...state.assignments, ...newAsgs];
      const schedule = applyMaybeSchedule(state, { ...state, assignments: nextAssignments });
      set({ assignments: nextAssignments, schedule });
      await db.assignments.bulkPut(newAsgs);
      return { addedCount: newAsgs.length, skippedCount };
    }

    if (payload.kind === 'code') {
      const idSet = new Set(activityIds);
      const changed: Activity[] = [];
      const nextActs = state.activities.map((a) => {
        if (!idSet.has(a.id)) return a;
        const copy = { ...(a.codeValues ?? {}) };
        if (payload.valueId) copy[payload.codeTypeId] = payload.valueId;
        else delete copy[payload.codeTypeId];
        const updated = {
          ...a,
          codeValues: Object.keys(copy).length > 0 ? copy : undefined,
        };
        changed.push(updated);
        return updated;
      });
      if (changed.length === 0) return { addedCount: 0, skippedCount: 0 };
      if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
      set({ activities: nextActs });
      await db.activities.bulkPut(changed);
      return { addedCount: changed.length, skippedCount: 0 };
    }

    // Predecessor / Successor link assignment (cycle-safe)
    const nextDeps = [...state.dependencies];
    const edgeKeys = new Set(nextDeps.map((d) => `${d.predecessorId}->${d.successorId}`));
    const added: Dependency[] = [];
    let skippedCount = 0;
    const now = Date.now();
    for (const actId of activityIds) {
      const predId = payload.kind === 'predecessor' ? payload.linkedActivityId : actId;
      const succId = payload.kind === 'predecessor' ? actId : payload.linkedActivityId;
      if (predId === succId) {
        skippedCount++;
        continue;
      }
      const key = `${predId}->${succId}`;
      if (edgeKeys.has(key)) {
        skippedCount++;
        continue;
      }
      const cycleErr = validateNewDependency(state.activities, nextDeps, {
        predecessorId: predId,
        successorId: succId,
      });
      if (cycleErr) {
        skippedCount++;
        continue;
      }
      edgeKeys.add(key);
      const dep: Dependency = {
        id: `qa-dep-${now}-${added.length + 1}`,
        projectId: state.project.id,
        predecessorId: predId,
        successorId: succId,
        type: payload.type,
        lagDays: payload.lagDays,
      };
      nextDeps.push(dep);
      added.push(dep);
    }
    if (added.length === 0) return { addedCount: 0, skippedCount };
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const schedule = applyMaybeSchedule(state, { ...state, dependencies: nextDeps });
    set({ dependencies: nextDeps, schedule });
    await db.dependencies.bulkPut(added);
    return { addedCount: added.length, skippedCount };
  },

  renameBaseline: async (baselineId, name, nameAr) => {
    const state = get();
    const nextBaselines = state.baselines.map((b) =>
      b.id === baselineId ? { ...b, name, nameAr } : b,
    );
    set({ baselines: nextBaselines });
    const changed = nextBaselines.find((b) => b.id === baselineId);
    if (changed) await db.baselines.put(changed);
  },

  setActiveBaseline: async (baselineId) => {
    const state = get();
    if (!state.project) return;
    const nextBaselines = state.baselines.map((b) => ({
      ...b,
      isActive: b.id === baselineId,
    }));
    const nextProject = {
      ...state.project,
      activeBaselineId: baselineId,
      updatedAt: new Date().toISOString(),
    };
    set({ project: nextProject, baselines: nextBaselines });
    await db.transaction('rw', [db.projects, db.baselines], async () => {
      await db.projects.put(nextProject);
      await db.baselines.bulkPut(nextBaselines);
    });
  },

  deleteBaseline: async (baselineId) => {
    const state = get();
    if (!state.project) return;
    const nextBaselines = state.baselines.filter((b) => b.id !== baselineId);
    const nextSnapshots = state.baselineActivities.filter((s) => s.baselineId !== baselineId);
    const nextActiveId =
      state.project.activeBaselineId === baselineId
        ? (nextBaselines[0]?.id ?? null)
        : state.project.activeBaselineId;
    const nextProject = {
      ...state.project,
      activeBaselineId: nextActiveId,
      updatedAt: new Date().toISOString(),
    };
    set({
      project: nextProject,
      baselines: nextBaselines.map((b) => ({ ...b, isActive: b.id === nextActiveId })),
      baselineActivities: nextSnapshots,
    });
    await db.transaction('rw', [db.projects, db.baselines, db.baselineActivities], async () => {
      await db.projects.put(nextProject);
      await db.baselines.delete(baselineId);
      const removedIds = state.baselineActivities
        .filter((s) => s.baselineId === baselineId)
        .map((s) => s.id);
      if (removedIds.length) await db.baselineActivities.bulkDelete(removedIds);
    });
  },

  applyLeveledActivities: async (nextActivities) => {
    const state = get();
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const schedule = runCpmFromState({ ...state, activities: nextActivities });
    set({ activities: nextActivities, schedule });
    await saveActivitiesBulk(nextActivities);
  },

  upsertDelayEvent: async (event) => {
    const state = get();
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const exists = state.delayEvents.some((e) => e.id === event.id);
    const next = exists
      ? state.delayEvents.map((e) => (e.id === event.id ? event : e))
      : [...state.delayEvents, event];
    set({ delayEvents: next });
    await saveDelayEventsBulk([event]);
  },

  deleteDelayEvent: async (eventId) => {
    const state = get();
    const prevBundle = state.getProjectBundle();
    if (prevBundle) useHistoryStore.getState().pushSnapshot(prevBundle);
    const next = state.delayEvents.filter((e) => e.id !== eventId);
    set({ delayEvents: next });
    await db.delayEvents.delete(eventId);
  },

  upsertActivityCodeType: async (codeType) => {
    const state = get();
    const exists = state.activityCodeTypes.some((t) => t.id === codeType.id);
    const next = exists
      ? state.activityCodeTypes.map((t) => (t.id === codeType.id ? codeType : t))
      : [...state.activityCodeTypes, codeType];
    set({ activityCodeTypes: next.sort((a, b) => a.order - b.order) });
    await saveActivityCodeTypesBulk([codeType]);
  },

  deleteActivityCodeType: async (typeId) => {
    const state = get();
    const nextTypes = state.activityCodeTypes.filter((t) => t.id !== typeId);
    const nextVals = state.activityCodeValues.filter((v) => v.codeTypeId !== typeId);
    const nextActs = state.activities.map((a) => {
      if (!a.codeValues || !(typeId in a.codeValues)) return a;
      const copy = { ...a.codeValues };
      delete copy[typeId];
      return { ...a, codeValues: copy };
    });
    set({ activityCodeTypes: nextTypes, activityCodeValues: nextVals, activities: nextActs });
    await deleteActivityCodeTypeRecord(typeId);
    await saveActivitiesBulk(nextActs.filter((a) => state.activities.find((o) => o.id === a.id) !== a));
  },

  upsertActivityCodeValue: async (codeValue) => {
    const state = get();
    const exists = state.activityCodeValues.some((v) => v.id === codeValue.id);
    const next = exists
      ? state.activityCodeValues.map((v) => (v.id === codeValue.id ? codeValue : v))
      : [...state.activityCodeValues, codeValue];
    set({ activityCodeValues: next.sort((a, b) => a.order - b.order) });
    await saveActivityCodeValuesBulk([codeValue]);
  },

  deleteActivityCodeValue: async (valueId) => {
    const state = get();
    const nextVals = state.activityCodeValues.filter((v) => v.id !== valueId);
    const changed: Activity[] = [];
    const nextActs = state.activities.map((a) => {
      if (!a.codeValues) return a;
      let hit = false;
      const copy = { ...a.codeValues };
      for (const [k, v] of Object.entries(copy)) {
        if (v === valueId) {
          delete copy[k];
          hit = true;
        }
      }
      if (!hit) return a;
      const updated = { ...a, codeValues: copy };
      changed.push(updated);
      return updated;
    });
    set({ activityCodeValues: nextVals, activities: nextActs });
    await deleteActivityCodeValueRecord(valueId);
    if (changed.length > 0) await saveActivitiesBulk(changed);
  },

  assignActivityCode: async (activityId, codeTypeId, valueId) => {
    await get().bulkAssignActivityCode([activityId], codeTypeId, valueId);
  },

  bulkAssignActivityCode: async (activityIds, codeTypeId, valueId) => {
    if (activityIds.length === 0) return;
    const state = get();
    const idSet = new Set(activityIds);
    const changed: Activity[] = [];
    const nextActs = state.activities.map((a) => {
      if (!idSet.has(a.id)) return a;
      const copy = { ...(a.codeValues ?? {}) };
      if (valueId) copy[codeTypeId] = valueId;
      else delete copy[codeTypeId];
      const updated = { ...a, codeValues: copy };
      changed.push(updated);
      return updated;
    });
    set({ activities: nextActs });
    if (changed.length > 0) await saveActivitiesBulk(changed);
  },

  saveFinancialPeriods: async (periods) => {
    if (periods.length === 0) return;
    const state = get();
    const map = new Map(state.financialPeriods.map((p) => [p.id, p]));
    for (const p of periods) map.set(p.id, p);
    const next = Array.from(map.values()).sort((a, b) =>
      a.startDate !== b.startDate
        ? a.startDate.localeCompare(b.startDate)
        : a.endDate.localeCompare(b.endDate),
    );
    set({ financialPeriods: next });
    await saveFinancialPeriodsBulk(periods);
  },

  deleteFinancialPeriod: async (periodId) => {
    const state = get();
    set({
      financialPeriods: state.financialPeriods.filter((p) => p.id !== periodId),
      periodSnapshots: state.periodSnapshots.filter((s) => s.periodId !== periodId),
    });
    await deleteFinancialPeriodRecord(periodId);
  },

  storePeriodSnapshot: async (period, snapshot) => {
    const state = get();
    const nextPeriods = state.financialPeriods
      .map((p) => (p.id === period.id ? period : p))
      .sort((a, b) =>
        a.startDate !== b.startDate
          ? a.startDate.localeCompare(b.startDate)
          : a.endDate.localeCompare(b.endDate),
      );
    const nextSnaps = state.periodSnapshots
      .filter((s) => s.periodId !== period.id)
      .concat(snapshot);
    set({ financialPeriods: nextPeriods, periodSnapshots: nextSnaps });
    await savePeriodSnapshotRecord(period, snapshot);
  },

  reopenFinancialPeriod: async (period) => {
    const state = get();
    const reopened: FinancialPeriod = { ...period, status: 'open', storedAt: undefined };
    set({
      financialPeriods: state.financialPeriods.map((p) => (p.id === period.id ? reopened : p)),
      periodSnapshots: state.periodSnapshots.filter((s) => s.periodId !== period.id),
    });
    await reopenFinancialPeriodRecord(period);
  },

  replaceActivitySteps: async (activityId, steps, forceDrive) => {
    const state = get();
    const act = state.activities.find((a) => a.id === activityId);
    if (!act) return;
    const normalized = steps.map((s, idx) => ({ ...s, activityId, order: idx + 1 }));
    const otherSteps = state.activitySteps.filter((s) => s.activityId !== activityId);
    const nextSteps = [...otherSteps, ...normalized];

    const shouldDrive = forceDrive !== undefined ? forceDrive : Boolean(act.drivePhysicalFromSteps);
    let nextActivities = state.activities;
    let updatedAct: Activity | null = null;
    if (shouldDrive) {
      const nextPct = Math.round(computePhysicalPercentFromSteps(normalized));
      updatedAct = {
        ...act,
        drivePhysicalFromSteps: true,
        physicalPercentComplete: nextPct,
      };
      nextActivities = state.activities.map((a) => (a.id === activityId ? updatedAct! : a));
    }

    const nextState = { ...state, activities: nextActivities, activitySteps: nextSteps };
    set({
      activitySteps: nextSteps,
      activities: nextActivities,
      schedule: shouldDrive ? applyMaybeSchedule(state, nextState) : state.schedule,
    });
    await replaceActivityStepsForActivity(activityId, normalized);
    if (updatedAct) await saveActivitiesBulk([updatedAct]);
  },

  setDrivePhysicalFromSteps: async (activityId, enabled) => {
    const state = get();
    const act = state.activities.find((a) => a.id === activityId);
    if (!act) return;
    const stepsForAct = state.activitySteps.filter((s) => s.activityId === activityId);
    const updatedAct: Activity = {
      ...act,
      drivePhysicalFromSteps: enabled,
      ...(enabled
        ? { physicalPercentComplete: Math.round(computePhysicalPercentFromSteps(stepsForAct)) }
        : {}),
    };
    const nextActivities = state.activities.map((a) => (a.id === activityId ? updatedAct : a));
    set({
      activities: nextActivities,
      schedule: applyMaybeSchedule(state, { ...state, activities: nextActivities }),
    });
    await saveActivitiesBulk([updatedAct]);
  },

  getProjectBundle: () => {
    const state = get();
    if (!state.project) return null;
    return {
      project: state.project,
      calendars: state.calendars,
      wbsNodes: state.wbsNodes,
      activities: state.activities,
      dependencies: state.dependencies,
      resources: state.resources,
      assignments: state.assignments,
      exchangeRates: state.exchangeRates,
      baselines: state.baselines,
      baselineActivities: state.baselineActivities,
      baselineAssignments: state.baselineAssignments,
      delayEvents: state.delayEvents,
      activityCodeTypes: state.activityCodeTypes,
      activityCodeValues: state.activityCodeValues,
      financialPeriods: state.financialPeriods,
      periodSnapshots: state.periodSnapshots,
      activitySteps: state.activitySteps,
    };
  },

  importBundle: async (bundle) => {
    await saveProjectBundle(bundle);
    await setSetting(APP_SETTING_KEYS.activeProjectId, bundle.project.id);
    useHistoryStore.getState().clear();
    const schedule = runCpmFromState(bundle);
    useUIStore.getState().setScheduleDirty(false);
    const existingList = get().projectsList.filter((p) => p.id !== bundle.project.id);
    set({
      projectsList: [bundle.project, ...existingList],
      project: bundle.project,
      calendars: bundle.calendars,
      wbsNodes: bundle.wbsNodes,
      activities: bundle.activities,
      dependencies: bundle.dependencies,
      resources: bundle.resources,
      assignments: bundle.assignments,
      exchangeRates: bundle.exchangeRates,
      baselines: bundle.baselines,
      baselineActivities: bundle.baselineActivities,
      baselineAssignments: bundle.baselineAssignments,
      delayEvents: bundle.delayEvents ?? [],
      activityCodeTypes: bundle.activityCodeTypes ?? [],
      activityCodeValues: bundle.activityCodeValues ?? [],
      financialPeriods: bundle.financialPeriods ?? [],
      periodSnapshots: bundle.periodSnapshots ?? [],
      activitySteps: bundle.activitySteps ?? [],
      schedule,
    });
  },

  undo: async () => {
    const current = get().getProjectBundle();
    if (!current) return false;
    const restored = useHistoryStore.getState().consumeUndo(current);
    if (!restored) return false;
    const schedule = runCpmFromState(restored);
    useUIStore.getState().setScheduleDirty(false);
    set({
      project: restored.project,
      calendars: restored.calendars,
      wbsNodes: restored.wbsNodes,
      activities: restored.activities,
      dependencies: restored.dependencies,
      resources: restored.resources,
      assignments: restored.assignments,
      exchangeRates: restored.exchangeRates,
      baselines: restored.baselines,
      baselineActivities: restored.baselineActivities,
      baselineAssignments: restored.baselineAssignments,
      delayEvents: restored.delayEvents ?? [],
      activityCodeTypes: restored.activityCodeTypes ?? [],
      activityCodeValues: restored.activityCodeValues ?? [],
      financialPeriods: restored.financialPeriods ?? [],
      periodSnapshots: restored.periodSnapshots ?? [],
      activitySteps: restored.activitySteps ?? [],
      schedule,
    });
    await saveProjectBundle(restored);
    return true;
  },

  redo: async () => {
    const current = get().getProjectBundle();
    if (!current) return false;
    const restored = useHistoryStore.getState().consumeRedo(current);
    if (!restored) return false;
    const schedule = runCpmFromState(restored);
    useUIStore.getState().setScheduleDirty(false);
    set({
      project: restored.project,
      calendars: restored.calendars,
      wbsNodes: restored.wbsNodes,
      activities: restored.activities,
      dependencies: restored.dependencies,
      resources: restored.resources,
      assignments: restored.assignments,
      exchangeRates: restored.exchangeRates,
      baselines: restored.baselines,
      baselineActivities: restored.baselineActivities,
      baselineAssignments: restored.baselineAssignments,
      delayEvents: restored.delayEvents ?? [],
      activityCodeTypes: restored.activityCodeTypes ?? [],
      activityCodeValues: restored.activityCodeValues ?? [],
      financialPeriods: restored.financialPeriods ?? [],
      periodSnapshots: restored.periodSnapshots ?? [],
      activitySteps: restored.activitySteps ?? [],
      schedule,
    });
    await saveProjectBundle(restored);
    return true;
  },

  exportBackupJson: async () => {
    const allProjects = await listProjects();
    const bundles: ProjectBundle[] = [];
    for (const p of allProjects) {
      const b = await loadProjectBundle(p.id);
      if (b) bundles.push(b);
    }
    if (bundles.length === 0) {
      const cur = get().getProjectBundle();
      if (cur) bundles.push(cur);
    }
    const [presets, layouts] = await Promise.all([
      listPrintPresets(),
      listScheduleLayouts(),
    ]);
    return serializeJsonBackup(
      bundles,
      presets,
      layouts,
      useUIStore.getState().unitsOfMeasure,
    );
  },

  restoreBackupProjects: async (projects, printPresets, scheduleLayouts, unitsOfMeasure) => {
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
        await Promise.all([
          db.projects.clear(),
          db.calendars.clear(),
          db.wbsNodes.clear(),
          db.activities.clear(),
          db.dependencies.clear(),
          db.resources.clear(),
          db.assignments.clear(),
          db.exchangeRates.clear(),
          db.baselines.clear(),
          db.baselineActivities.clear(),
          db.baselineAssignments.clear(),
          db.delayEvents.clear(),
          db.activityCodeTypes.clear(),
          db.activityCodeValues.clear(),
          db.financialPeriods.clear(),
          db.periodSnapshots.clear(),
          db.activitySteps.clear(),
        ]);
      },
    );

    for (const b of projects) {
      await saveProjectBundle(b);
    }
    if (printPresets !== undefined) {
      await replacePrintPresets(printPresets);
    }
    if (scheduleLayouts !== undefined) {
      await replaceScheduleLayouts(scheduleLayouts);
    }
    if (unitsOfMeasure && unitsOfMeasure.length > 0) {
      const ui = useUIStore.getState();
      ui.setUnitsOfMeasure(mergeUnitsIntoList(ui.unitsOfMeasure, unitsOfMeasure));
    }
    const primary = projects[0]!;
    await setSetting(APP_SETTING_KEYS.activeProjectId, primary.project.id);
    useHistoryStore.getState().clear();
    const schedule = runCpmFromState(primary);
    set({
      projectsList: projects.map((b) => b.project),
      project: primary.project,
      calendars: primary.calendars,
      wbsNodes: primary.wbsNodes,
      activities: primary.activities,
      dependencies: primary.dependencies,
      resources: primary.resources,
      assignments: primary.assignments,
      exchangeRates: primary.exchangeRates,
      baselines: primary.baselines,
      baselineActivities: primary.baselineActivities,
      baselineAssignments: primary.baselineAssignments,
      delayEvents: primary.delayEvents ?? [],
      activityCodeTypes: primary.activityCodeTypes ?? [],
      activityCodeValues: primary.activityCodeValues ?? [],
      financialPeriods: primary.financialPeriods ?? [],
      periodSnapshots: primary.periodSnapshots ?? [],
      activitySteps: primary.activitySteps ?? [],
      schedule,
    });
  },

  /* ===================== v5.0 EPS Portfolio Actions ===================== */

  persistActiveProjectRecord: async () => {
    const bundle = get().getProjectBundle();
    if (!bundle) return;
    const sched = get().schedule;
    const finishDate = sched?.ok ? sched.projectFinish : bundle.project.startDate;
    const epsId = get().activeEpsId || DEFAULT_GENERAL_EPS_ID;
    const existing = get().projectSummaries.find((p) => p.id === bundle.project.id);
    const summary = computeProjectSummary(bundle, existing?.epsId ?? epsId, finishDate, existing?.isSample);
    const rec: ProjectRecord = { ...summary, snapshot: bundle };
    await saveProjectRecord(rec);
    set((s) => ({
      projectSummaries: s.projectSummaries.some((p) => p.id === summary.id)
        ? s.projectSummaries.map((p) => (p.id === summary.id ? summary : p))
        : [summary, ...s.projectSummaries],
    }));
  },

  openProject: async (projectId) => {
    if (get().project?.id === projectId) return true;
    // Flush current active project snapshot into projectRecords first (zero data loss!)
    await get().persistActiveProjectRecord();

    const targetRec = await getProjectRecord(projectId);
    const bundle = targetRec?.snapshot ?? (await loadProjectBundle(projectId));
    if (!bundle) return false;

    await saveProjectBundle(bundle);
    await setSetting(APP_SETTING_KEYS.activeProjectId, bundle.project.id);
    useHistoryStore.getState().clear();
    useUIStore.getState().setScheduleDirty(false);
    const schedule = runCpmFromState(bundle);
    const finishDate = schedule?.ok ? schedule.projectFinish : bundle.project.startDate;
    const epsId = targetRec?.epsId ?? DEFAULT_GENERAL_EPS_ID;
    const summary = computeProjectSummary(bundle, epsId, finishDate, targetRec?.isSample);

    set((s) => ({
      activeEpsId: epsId,
      projectSummaries: s.projectSummaries.some((p) => p.id === summary.id)
        ? s.projectSummaries.map((p) => (p.id === summary.id ? summary : p))
        : [summary, ...s.projectSummaries],
      project: bundle.project,
      calendars: bundle.calendars,
      wbsNodes: bundle.wbsNodes,
      activities: bundle.activities,
      dependencies: bundle.dependencies,
      resources: bundle.resources,
      assignments: bundle.assignments,
      exchangeRates: bundle.exchangeRates,
      baselines: bundle.baselines,
      baselineActivities: bundle.baselineActivities,
      baselineAssignments: bundle.baselineAssignments,
      delayEvents: bundle.delayEvents ?? [],
      activityCodeTypes: bundle.activityCodeTypes ?? [],
      activityCodeValues: bundle.activityCodeValues ?? [],
      financialPeriods: bundle.financialPeriods ?? [],
      periodSnapshots: bundle.periodSnapshots ?? [],
      activitySteps: bundle.activitySteps ?? [],
      schedule,
      oosResolutionLog: [],
    }));
    return true;
  },

  createNewProject: async (epsId, input) => {
    await get().persistActiveProjectRecord();
    const now = new Date().toISOString();
    const projectId = `proj-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const calId = `cal-${projectId.slice(-6)}-1`;
    const rootWbsId = `wbs-${projectId.slice(-6)}-1`;
    const baseCurrency = input.baseCurrency || 'EGP';
    const cal: WorkCalendar = {
      id: calId,
      projectId,
      name: 'MENA 6-Day (Fri Off)',
      nameAr: '6 أيام عمل (الجمعة إجازة)',
      workingDays: [...CALENDAR_PRESETS.SITE_6DAY_FRI_OFF],
      hoursPerDay: 8,
      holidays: [],
      isDefault: true,
    };
    const rootWbs: WBSNode = {
      id: rootWbsId,
      projectId,
      parentId: null,
      code: '1',
      name: input.name.trim() || 'Project Root',
      nameAr: input.nameAr?.trim() || input.name.trim() || 'جذر المشروع',
      sortOrder: 10,
      isCollapsed: false,
    };
    const proj: Project = {
      id: projectId,
      code: input.code.trim() || `PRJ-${get().projectSummaries.length + 1}`,
      name: input.name.trim() || 'New Project',
      nameAr: input.nameAr?.trim() || input.name.trim() || 'مشروع جديد',
      startDate: input.startDate,
      dataDate: input.startDate,
      defaultCalendarId: calId,
      baseCurrency,
      activeBaselineId: null,
      eacFormula: 'cpi',
      evBasis: 'physical',
      lagCalendarMode: 'predecessor',
      scheduleLogicMode: 'retained_logic',
      createdAt: now,
      updatedAt: now,
    };
    const bundle: ProjectBundle = {
      project: proj,
      calendars: [cal],
      wbsNodes: [rootWbs],
      activities: [],
      dependencies: [],
      resources: [],
      assignments: [],
      exchangeRates: [{ id: `fx-${projectId.slice(-6)}-1`, projectId, currencyCode: baseCurrency, rateToBase: 1, updatedAt: now }],
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
      delayEvents: [],
      activityCodeTypes: [],
      activityCodeValues: [],
      financialPeriods: [],
      periodSnapshots: [],
      activitySteps: [],
    };
    const summary = computeProjectSummary(bundle, epsId, proj.startDate);
    const rec: ProjectRecord = { ...summary, snapshot: bundle };
    await saveProjectRecord(rec);
    await saveProjectBundle(bundle);
    await setSetting(APP_SETTING_KEYS.activeProjectId, proj.id);
    useHistoryStore.getState().clear();
    const schedule = runCpmFromState(bundle);
    set((s) => ({
      activeEpsId: epsId,
      projectSummaries: [summary, ...s.projectSummaries],
      projectsList: [proj, ...s.projectsList],
      project: proj,
      calendars: bundle.calendars,
      wbsNodes: bundle.wbsNodes,
      activities: [],
      dependencies: [],
      resources: [],
      assignments: [],
      exchangeRates: bundle.exchangeRates,
      baselines: [],
      baselineActivities: [],
      baselineAssignments: [],
      delayEvents: [],
      activityCodeTypes: [],
      activityCodeValues: [],
      financialPeriods: [],
      periodSnapshots: [],
      activitySteps: [],
      schedule,
      oosResolutionLog: [],
    }));
    return rec;
  },

  importBundleAsProject: async (bundle, epsId, replaceActive = false) => {
    if (replaceActive && get().project) {
      await get().importBundle(bundle);
      await get().persistActiveProjectRecord();
      const sched = get().schedule;
      const finishDate = sched?.ok ? sched.projectFinish : bundle.project.startDate;
      const sum = computeProjectSummary(bundle, epsId, finishDate);
      return { ...sum, snapshot: bundle };
    }
    await get().persistActiveProjectRecord();
    const newId = `proj-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const isolated = cloneBundleWithNewProjectId(bundle, newId);
    const schedule = runCpmFromState(isolated);
    const finishDate = schedule?.ok ? schedule.projectFinish : isolated.project.startDate;
    const summary = computeProjectSummary(isolated, epsId, finishDate);
    const rec: ProjectRecord = { ...summary, snapshot: isolated };
    await saveProjectRecord(rec);
    await saveProjectBundle(isolated);
    await setSetting(APP_SETTING_KEYS.activeProjectId, isolated.project.id);
    useHistoryStore.getState().clear();
    set((s) => ({
      activeEpsId: epsId,
      projectSummaries: [summary, ...s.projectSummaries],
      projectsList: [isolated.project, ...s.projectsList],
      project: isolated.project,
      calendars: isolated.calendars,
      wbsNodes: isolated.wbsNodes,
      activities: isolated.activities,
      dependencies: isolated.dependencies,
      resources: isolated.resources,
      assignments: isolated.assignments,
      exchangeRates: isolated.exchangeRates,
      baselines: isolated.baselines,
      baselineActivities: isolated.baselineActivities,
      baselineAssignments: isolated.baselineAssignments,
      delayEvents: isolated.delayEvents ?? [],
      activityCodeTypes: isolated.activityCodeTypes ?? [],
      activityCodeValues: isolated.activityCodeValues ?? [],
      financialPeriods: isolated.financialPeriods ?? [],
      periodSnapshots: isolated.periodSnapshots ?? [],
      activitySteps: isolated.activitySteps ?? [],
      schedule,
      oosResolutionLog: [],
    }));
    return rec;
  },

  duplicateProject: async (projectId) => {
    await get().persistActiveProjectRecord();
    const src = await getProjectRecord(projectId);
    if (!src) return null;
    const existingCodes = get().projectSummaries.map((p) => p.code);
    const dup = duplicateProjectRecord(src, existingCodes);
    await saveProjectRecord(dup);
    const { snapshot: _s, ...sum } = dup;
    void _s;
    set((s) => ({ projectSummaries: [sum, ...s.projectSummaries] }));
    return dup;
  },

  renameProject: async (projectId, patch) => {
    const cleanCode = patch.code.replace(/[\t\r\n]+/g, ' ').trim();
    const cleanName = patch.name.replace(/[\t\r\n]+/g, ' ').trim();
    const cleanNameAr = (patch.nameAr ?? patch.name).replace(/[\t\r\n]+/g, ' ').trim();
    if (!cleanCode) return { ok: false, error: 'Project ID cannot be empty.' };
    if (cleanCode.length > 40) return { ok: false, error: 'Project ID must be 40 characters or fewer.' };
    if (!cleanName) return { ok: false, error: 'Project Name cannot be empty.' };

    const duplicate = get().projectSummaries.some(
      (p) => p.id !== projectId && p.code.trim().toLowerCase() === cleanCode.toLowerCase(),
    );
    if (duplicate) {
      return { ok: false, error: `Project ID "${cleanCode}" already exists in the portfolio.` };
    }

    await get().persistActiveProjectRecord();
    const rec = await getProjectRecord(projectId);
    if (!rec) return { ok: false, error: 'Project record not found.' };

    const oldCode = rec.code;
    const now = new Date().toISOString();
    const updatedWbs = rec.snapshot.wbsNodes.map((w) =>
      w.parentId === null || w.code === oldCode
        ? { ...w, code: cleanCode, name: cleanName, nameAr: cleanNameAr || cleanName }
        : w,
    );
    const updatedProject: Project = {
      ...rec.snapshot.project,
      code: cleanCode,
      name: cleanName,
      nameAr: cleanNameAr || cleanName,
      updatedAt: now,
    };
    const updatedRec: ProjectRecord = {
      ...rec,
      code: cleanCode,
      name: cleanName,
      nameAr: cleanNameAr || cleanName,
      updatedAt: now,
      snapshot: {
        ...rec.snapshot,
        project: updatedProject,
        wbsNodes: updatedWbs,
      },
    };
    await saveProjectRecord(updatedRec);

    const isActive = get().project?.id === projectId;
    set((s) => ({
      projectSummaries: s.projectSummaries.map((p) =>
        p.id === projectId
          ? { ...p, code: cleanCode, name: cleanName, nameAr: cleanNameAr || cleanName, updatedAt: now }
          : p,
      ),
      ...(isActive
        ? {
            project: updatedProject,
            wbsNodes: s.wbsNodes.map((w) =>
              w.parentId === null || w.code === oldCode
                ? { ...w, code: cleanCode, name: cleanName, nameAr: cleanNameAr || cleanName }
                : w,
            ),
          }
        : {}),
    }));
    if (isActive) {
      await db.projects.put(updatedProject);
      const changedWbs = get().wbsNodes.filter((w) => w.parentId === null || w.code === cleanCode);
      if (changedWbs.length > 0) await db.wbsNodes.bulkPut(changedWbs);
    }
    return { ok: true };
  },

  moveProject: async (projectId, targetEpsId) => {
    const rec = await getProjectRecord(projectId);
    if (rec) {
      await saveProjectRecord({ ...rec, epsId: targetEpsId });
    }
    set((s) => ({
      activeEpsId: s.project?.id === projectId ? targetEpsId : s.activeEpsId,
      projectSummaries: s.projectSummaries.map((p) =>
        p.id === projectId ? { ...p, epsId: targetEpsId } : p,
      ),
    }));
  },

  deleteProject: async (projectId) => {
    const summaries = get().projectSummaries;
    if (summaries.length <= 1) {
      return { ok: false, reason: 'Cannot delete the last remaining project.' };
    }
    await deleteProjectRecordById(projectId);
    const remaining = summaries.filter((p) => p.id !== projectId);
    set({ projectSummaries: remaining });
    if (get().project?.id === projectId && remaining[0]) {
      await get().openProject(remaining[0].id);
    }
    return { ok: true };
  },

  saveEpsNodes: async (nodes) => {
    await replaceEpsNodes(nodes);
    set({ epsNodes: nodes });
  },

  getAllProjectRecords: async () => {
    await get().persistActiveProjectRecord();
    return listProjectRecords();
  },

  restoreEpsPortfolio: async (nodes, records) => {
    await replaceEpsNodes(nodes);
    await replaceAllProjectRecords(records);
    const summaries: ProjectSummary[] = records.map(({ snapshot: _s, ...sum }) => {
      void _s;
      return sum;
    });
    set({ epsNodes: nodes, projectSummaries: summaries });
    if (records[0]) {
      await get().openProject(records[0].id);
    }
  },
}));
