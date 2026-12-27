import type {
  Activity,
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
} from './domain';
import type { ActivityCodeType, ActivityCodeValue, ScheduleLayout } from './codes';
import type { FinancialPeriod, PeriodPerformanceSnapshot } from './financialPeriods';
import type { PrintPreset } from './print';

export interface ProjectBundle {
  project: Project;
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
  delayEvents?: DelayEvent[];
  activityCodeTypes?: ActivityCodeType[];
  activityCodeValues?: ActivityCodeValue[];
  financialPeriods?: FinancialPeriod[];
  periodSnapshots?: PeriodPerformanceSnapshot[];
}

export interface JsonBackupEnvelope {
  app: 'StartPlan';
  schemaVersion: 1 | 2 | 3 | 4 | 5;
  exportedAt: string;
  projects: ProjectBundle[];
  printPresets?: PrintPreset[];
  scheduleLayouts?: ScheduleLayout[];
}

export interface ImportDiagnostic {
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
}

export interface ImportResult {
  bundle: ProjectBundle;
  diagnostics: ImportDiagnostic[];
}
