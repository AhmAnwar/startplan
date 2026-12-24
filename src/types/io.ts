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
}

export interface JsonBackupEnvelope {
  app: 'StartPlan';
  schemaVersion: 1 | 2 | 3;
  exportedAt: string;
  projects: ProjectBundle[];
  printPresets?: PrintPreset[];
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
