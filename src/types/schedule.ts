import type { ISODateString } from './domain';

export interface ScheduledActivity {
  activityId: string;
  /** Half-open epoch days [esEpoch, efEpoch) */
  esEpoch: number;
  efEpoch: number;
  lsEpoch: number;
  lfEpoch: number;
  /** Display calendar dates (inclusive) */
  earlyStart: ISODateString;
  earlyFinish: ISODateString;
  lateStart: ISODateString;
  lateFinish: ISODateString;
  /** Working days */
  totalFloat: number;
  freeFloat: number;
  isCritical: boolean;
  /** True when an in-progress activity is held/waiting on an unfinished predecessor under Retained Logic */
  waitingOnPred?: boolean;
  /** Derived working-day span for Level of Effort (LOE) activities */
  derivedDurationDays?: number;
  /** Costs normalized to project base currency */
  plannedCostBase: number;
  actualCostBase: number;
  remainingCostBase: number;
}

export interface WBSRollup {
  wbsId: string;
  esEpoch: number;
  efEpoch: number;
  lsEpoch: number;
  lfEpoch: number;
  earlyStart: ISODateString;
  earlyFinish: ISODateString;
  lateStart: ISODateString;
  lateFinish: ISODateString;
  durationDays: number;
  durationPercentComplete: number;
  physicalPercentComplete: number;
  plannedCostBase: number;
  actualCostBase: number;
  remainingCostBase: number;
  totalFloat: number;
  freeFloat?: number;
  isCritical: boolean;
  activityCount: number;
  // Extended Primavera P6 summary rollup fields
  actualStart?: ISODateString | null;
  actualFinish?: ISODateString | null;
  status?: 'not_started' | 'in_progress' | 'completed';
  actualDurationDays?: number;
  remainingDurationDays?: number;
  baselineStart?: ISODateString | null;
  baselineFinish?: ISODateString | null;
  baselineCostBase?: number;
}

export interface ScheduledDependency {
  dependencyId: string;
  slackDays: number;
  isDriving: boolean;
}

export interface CycleError {
  message: string;
  cycleActivityIds: string[];
  cycleActivityCodes: string[];
}

export interface ScheduleResult {
  ok: true;
  projectStart: ISODateString;
  projectFinish: ISODateString;
  projectStartEpoch: number;
  projectFinishEpoch: number;
  projectDurationDays: number;
  activities: Record<string, ScheduledActivity>;
  wbsRollups: Record<string, WBSRollup>;
  dependencies: Record<string, ScheduledDependency>;
  drivingDependencyIds: Set<string>;
  criticalActivityIds: string[];
  topologicalOrder: string[];
}

export interface ScheduleFailure {
  ok: false;
  error: CycleError;
}

export type ScheduleComputation = ScheduleResult | ScheduleFailure;
