/**
 * Types for the DCMA 14-Point Schedule Quality Assessment engine.
 * Pure TypeScript — zero React/Dexie/DOM imports.
 */

export type DcmaCheckId =
  | 'logic'
  | 'leads'
  | 'lags'
  | 'relationship_types'
  | 'hard_constraints'
  | 'high_float'
  | 'negative_float'
  | 'high_duration'
  | 'invalid_dates'
  | 'resources'
  | 'missed_tasks'
  | 'critical_path_test'
  | 'cpli'
  | 'bei';

export type DcmaCheckStatus = 'pass' | 'fail' | 'na';

export type DcmaSeverity = 'critical' | 'high' | 'medium';

export type DcmaMetricUnit = 'percent' | 'count' | 'ratio' | 'days';

export interface DcmaThresholds {
  /** #1 Logic: max % incomplete tasks missing predecessor or successor (default 5%) */
  logicMaxPct: number;
  /** #2 Leads: max % relationships with negative lag (default 0%) */
  leadsMaxPct: number;
  /** #3 Lags: max % relationships with positive lag (default 5%) */
  lagsMaxPct: number;
  /** #4 Non-FS: max % relationships that are SS/FF/SF (default 10%) */
  nonFsMaxPct: number;
  /** #5 Hard Constraints: max % incomplete tasks with MSO/MFO (default 5%) */
  hardConstraintsMaxPct: number;
  /** #6 High Float threshold in working days (default 44d) */
  highFloatDays: number;
  /** #6 High Float: max % incomplete tasks exceeding highFloatDays (default 5%) */
  highFloatMaxPct: number;
  /** #7 Negative Float: max % incomplete tasks with TF < 0 (default 0%) */
  negativeFloatMaxPct: number;
  /** #8 High Duration threshold in working days (default 44d) */
  highDurationDays: number;
  /** #8 High Duration: max % incomplete tasks exceeding highDurationDays (default 5%) */
  highDurationMaxPct: number;
  /** #9 Invalid Dates: max offending count (default 0) */
  invalidDatesMaxCount: number;
  /** #10 Resources: max % incomplete non-milestone tasks without resource/cost (default 0%) */
  missingResourcesMaxPct: number;
  /** #11 Missed Tasks: max % baseline-due tasks not finished on time (default 5%) */
  missedTasksMaxPct: number;
  /** #12 Critical Path Test extension duration in working days (default 600d) */
  criticalPathTestDays: number;
  /** #13 CPLI minimum passing ratio (default 1.00) */
  cpliMin: number;
  /** #14 BEI minimum passing ratio (default 0.95) */
  beiMin: number;
}

export interface DcmaOffendingItem {
  kind: 'activity' | 'dependency';
  /** Activity ID to jump/edit directly in TaskInspectorModal */
  activityId: string;
  code: string;
  name: string;
  nameAr: string;
  reasonEn: string;
  reasonAr: string;
  metricValue?: string;
}

export interface DcmaCheckResult {
  id: DcmaCheckId;
  index: number; // 1..14
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  formulaNote: string;
  numerator: number;
  denominator: number;
  /** Percentage (0..100), ratio (CPLI/BEI), days (CP test), or count (invalid dates) */
  value: number | null;
  unit: DcmaMetricUnit;
  thresholdLabel: string;
  status: DcmaCheckStatus;
  /** True when passed, false when failed, null when N/A */
  passed: boolean | null;
  severity: DcmaSeverity;
  offendingItems: DcmaOffendingItem[];
}

export interface CriticalPathTestDetails {
  testedActivityId: string | null;
  testedActivityCode: string | null;
  testedActivityName: string | null;
  testedActivityNameAr: string | null;
  extensionDays: number;
  originalFinish: string;
  simulatedFinish: string | null;
  deltaWorkingDays: number | null;
  passed: boolean | null;
  errorMessage?: string;
}

export interface DcmaAuditReport {
  projectCode: string;
  projectName: string;
  projectNameAr: string;
  dataDate: string;
  activeBaselineName: string;
  activeBaselineNameAr: string;
  baselineActive: boolean;
  thresholds: DcmaThresholds;
  checks: DcmaCheckResult[];
  overallScore: number; // 0..100
  passedCount: number;
  failedCount: number;
  naCount: number;
  criticalPathTest: CriticalPathTestDetails;
  cpliDetails: { cplDays: number; finishFloatDays: number; value: number | null };
  beiDetails: { actualCompleted: number; baselinePlanned: number; value: number | null };
}
