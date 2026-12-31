import Dexie, { type EntityTable } from 'dexie';
import type {
  Activity,
  AppSetting,
  Baseline,
  BaselineActivitySnapshot,
  BaselineAssignmentSnapshot,
  DelayEvent,
  Dependency,
  ExchangeRate,
  Project,
  Resource,
  ResourceAssignment,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ActivityCodeType, ActivityCodeValue, ScheduleLayout } from '@/types/codes';
import type { FinancialPeriod, PeriodPerformanceSnapshot } from '@/types/financialPeriods';
import type { ActivityStep } from '@/types/steps';
import type { PrintPreset } from '@/types/print';
import type { EpsNode, ProjectRecord } from '@/types/eps';
import { defaultMaxUnitsPerDay } from '@/engine/resourceLeveling';

export class StartPlanDB extends Dexie {
  projects!: EntityTable<Project, 'id'>;
  calendars!: EntityTable<WorkCalendar, 'id'>;
  wbsNodes!: EntityTable<WBSNode, 'id'>;
  activities!: EntityTable<Activity, 'id'>;
  dependencies!: EntityTable<Dependency, 'id'>;
  resources!: EntityTable<Resource, 'id'>;
  assignments!: EntityTable<ResourceAssignment, 'id'>;
  exchangeRates!: EntityTable<ExchangeRate, 'id'>;
  baselines!: EntityTable<Baseline, 'id'>;
  baselineActivities!: EntityTable<BaselineActivitySnapshot, 'id'>;
  baselineAssignments!: EntityTable<BaselineAssignmentSnapshot, 'id'>;
  delayEvents!: EntityTable<DelayEvent, 'id'>;
  activityCodeTypes!: EntityTable<ActivityCodeType, 'id'>;
  activityCodeValues!: EntityTable<ActivityCodeValue, 'id'>;
  financialPeriods!: EntityTable<FinancialPeriod, 'id'>;
  periodSnapshots!: EntityTable<PeriodPerformanceSnapshot, 'periodId'>;
  activitySteps!: EntityTable<ActivityStep, 'id'>;
  scheduleLayouts!: EntityTable<ScheduleLayout, 'id'>;
  printPresets!: EntityTable<PrintPreset, 'id'>;
  appSettings!: EntityTable<AppSetting, 'key'>;
  epsNodes!: EntityTable<EpsNode, 'id'>;
  projectRecords!: EntityTable<ProjectRecord, 'id'>;

  constructor() {
    super('StartPlanDB');

    this.version(1).stores({
      projects: 'id, code, updatedAt',
      calendars: 'id, projectId, isDefault',
      wbsNodes: 'id, projectId, parentId, [projectId+sortOrder], code',
      activities: 'id, projectId, wbsId, activityCode, calendarId, [projectId+sortOrder]',
      dependencies:
        'id, projectId, predecessorId, successorId, [projectId+predecessorId], [projectId+successorId]',
      resources: 'id, projectId, code, type',
      assignments: 'id, projectId, activityId, resourceId, [projectId+activityId]',
      exchangeRates: 'id, projectId, &[projectId+currencyCode]',
      baselines: 'id, projectId, isActive, createdAt',
      baselineActivities: 'id, baselineId, activityId, &[baselineId+activityId]',
      baselineAssignments: 'id, baselineId, assignmentId, activityId',
      appSettings: 'key',
    });

    this.version(2)
      .stores({
        projects: 'id, code, updatedAt',
        calendars: 'id, projectId, isDefault',
        wbsNodes: 'id, projectId, parentId, [projectId+sortOrder], code',
        activities: 'id, projectId, wbsId, activityCode, calendarId, [projectId+sortOrder]',
        dependencies:
          'id, projectId, predecessorId, successorId, [projectId+predecessorId], [projectId+successorId]',
        resources: 'id, projectId, code, type',
        assignments: 'id, projectId, activityId, resourceId, [projectId+activityId]',
        exchangeRates: 'id, projectId, &[projectId+currencyCode]',
        baselines: 'id, projectId, isActive, createdAt',
        baselineActivities: 'id, baselineId, activityId, &[baselineId+activityId]',
        baselineAssignments: 'id, baselineId, assignmentId, activityId',
        delayEvents: 'id, projectId, category, status, startDate',
        appSettings: 'key',
      })
      .upgrade(async (tx) => {
        await tx
          .table('resources')
          .toCollection()
          .modify((r: Resource) => {
            if (r.type !== 'fixed' && (r.maxUnitsPerDay === undefined || r.maxUnitsPerDay <= 0)) {
              r.maxUnitsPerDay = defaultMaxUnitsPerDay(r);
            }
          });
        await tx
          .table('activities')
          .toCollection()
          .modify((a: Activity) => {
            if (a.priority === undefined) a.priority = 0;
          });
      });

    this.version(3).stores({
      projects: 'id, code, updatedAt',
      calendars: 'id, projectId, isDefault',
      wbsNodes: 'id, projectId, parentId, [projectId+sortOrder], code',
      activities: 'id, projectId, wbsId, activityCode, calendarId, [projectId+sortOrder]',
      dependencies:
        'id, projectId, predecessorId, successorId, [projectId+predecessorId], [projectId+successorId]',
      resources: 'id, projectId, code, type',
      assignments: 'id, projectId, activityId, resourceId, [projectId+activityId]',
      exchangeRates: 'id, projectId, &[projectId+currencyCode]',
      baselines: 'id, projectId, isActive, createdAt',
      baselineActivities: 'id, baselineId, activityId, &[baselineId+activityId]',
      baselineAssignments: 'id, baselineId, assignmentId, activityId',
      delayEvents: 'id, projectId, category, status, startDate',
      printPresets: 'id, name, updatedAt',
      appSettings: 'key',
    });

    this.version(4).stores({
      projects: 'id, code, updatedAt',
      calendars: 'id, projectId, isDefault',
      wbsNodes: 'id, projectId, parentId, [projectId+sortOrder], code',
      activities: 'id, projectId, wbsId, activityCode, calendarId, [projectId+sortOrder]',
      dependencies:
        'id, projectId, predecessorId, successorId, [projectId+predecessorId], [projectId+successorId]',
      resources: 'id, projectId, code, type',
      assignments: 'id, projectId, activityId, resourceId, [projectId+activityId]',
      exchangeRates: 'id, projectId, &[projectId+currencyCode]',
      baselines: 'id, projectId, isActive, createdAt',
      baselineActivities: 'id, baselineId, activityId, &[baselineId+activityId]',
      baselineAssignments: 'id, baselineId, assignmentId, activityId',
      delayEvents: 'id, projectId, category, status, startDate',
      activityCodeTypes: 'id, projectId, order',
      activityCodeValues: 'id, projectId, codeTypeId, order',
      scheduleLayouts: 'id, name, updatedAt',
      printPresets: 'id, name, updatedAt',
      appSettings: 'key',
    });

    this.version(5).stores({
      projects: 'id, code, updatedAt',
      calendars: 'id, projectId, isDefault',
      wbsNodes: 'id, projectId, parentId, [projectId+sortOrder], code',
      activities: 'id, projectId, wbsId, activityCode, calendarId, [projectId+sortOrder]',
      dependencies:
        'id, projectId, predecessorId, successorId, [projectId+predecessorId], [projectId+successorId]',
      resources: 'id, projectId, code, type',
      assignments: 'id, projectId, activityId, resourceId, [projectId+activityId]',
      exchangeRates: 'id, projectId, &[projectId+currencyCode]',
      baselines: 'id, projectId, isActive, createdAt',
      baselineActivities: 'id, baselineId, activityId, &[baselineId+activityId]',
      baselineAssignments: 'id, baselineId, assignmentId, activityId',
      delayEvents: 'id, projectId, category, status, startDate',
      activityCodeTypes: 'id, projectId, order',
      activityCodeValues: 'id, projectId, codeTypeId, order',
      financialPeriods: 'id, projectId, startDate, status',
      periodSnapshots: 'periodId, projectId',
      scheduleLayouts: 'id, name, updatedAt',
      printPresets: 'id, name, updatedAt',
      appSettings: 'key',
    });

    this.version(6).stores({
      projects: 'id, code, updatedAt',
      calendars: 'id, projectId, isDefault',
      wbsNodes: 'id, projectId, parentId, [projectId+sortOrder], code',
      activities: 'id, projectId, wbsId, activityCode, calendarId, [projectId+sortOrder]',
      dependencies:
        'id, projectId, predecessorId, successorId, [projectId+predecessorId], [projectId+successorId]',
      resources: 'id, projectId, code, type',
      assignments: 'id, projectId, activityId, resourceId, [projectId+activityId]',
      exchangeRates: 'id, projectId, &[projectId+currencyCode]',
      baselines: 'id, projectId, isActive, createdAt',
      baselineActivities: 'id, baselineId, activityId, &[baselineId+activityId]',
      baselineAssignments: 'id, baselineId, assignmentId, activityId',
      delayEvents: 'id, projectId, category, status, startDate',
      activityCodeTypes: 'id, projectId, order',
      activityCodeValues: 'id, projectId, codeTypeId, order',
      financialPeriods: 'id, projectId, startDate, status',
      periodSnapshots: 'periodId, projectId',
      activitySteps: 'id, activityId, [activityId+order]',
      scheduleLayouts: 'id, name, updatedAt',
      printPresets: 'id, name, updatedAt',
      appSettings: 'key',
    });

    // v7: Multi-Project Enterprise Project Structure (EPS) portfolio isolation
    this.version(7).stores({
      projects: 'id, code, updatedAt',
      calendars: 'id, projectId, isDefault',
      wbsNodes: 'id, projectId, parentId, [projectId+sortOrder], code',
      activities: 'id, projectId, wbsId, activityCode, calendarId, [projectId+sortOrder]',
      dependencies:
        'id, projectId, predecessorId, successorId, [projectId+predecessorId], [projectId+successorId]',
      resources: 'id, projectId, code, type',
      assignments: 'id, projectId, activityId, resourceId, [projectId+activityId]',
      exchangeRates: 'id, projectId, &[projectId+currencyCode]',
      baselines: 'id, projectId, isActive, createdAt',
      baselineActivities: 'id, baselineId, activityId, &[baselineId+activityId]',
      baselineAssignments: 'id, baselineId, assignmentId, activityId',
      delayEvents: 'id, projectId, category, status, startDate',
      activityCodeTypes: 'id, projectId, order',
      activityCodeValues: 'id, projectId, codeTypeId, order',
      financialPeriods: 'id, projectId, startDate, status',
      periodSnapshots: 'periodId, projectId',
      activitySteps: 'id, activityId, [activityId+order]',
      scheduleLayouts: 'id, name, updatedAt',
      printPresets: 'id, name, updatedAt',
      appSettings: 'key',
      epsNodes: '&id, parentId, code, order',
      projectRecords: '&id, epsId, code, updatedAt',
    });
  }
}

export const db = new StartPlanDB();
