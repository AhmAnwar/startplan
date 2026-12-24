import type {
  Activity,
  DelayEventCategory,
  DependencyType,
  ISODateString,
  ResourceType,
} from './domain';
import type { ScheduleResult } from './schedule';

/* ===================== Phase A: Schedule Comparison ===================== */

export type DiffStatus = 'added' | 'deleted' | 'modified' | 'unchanged';

export type CriticalFlip = 'became_critical' | 'exited_critical' | 'unchanged';

export interface ActivityDiff {
  activityCode: string;
  name: string;
  nameAr: string;
  status: DiffStatus;
  baseStart: ISODateString | null;
  updateStart: ISODateString | null;
  baseFinish: ISODateString | null;
  updateFinish: ISODateString | null;
  deltaStartDays: number | null;
  deltaFinishDays: number | null;
  baseDurationDays: number | null;
  updateDurationDays: number | null;
  deltaDurationDays: number | null;
  basePhysicalPct: number | null;
  updatePhysicalPct: number | null;
  deltaPhysicalPct: number | null;
  baseCritical: boolean | null;
  updateCritical: boolean | null;
  criticalFlip: CriticalFlip;
  baseCostBase: number | null;
  updateCostBase: number | null;
  deltaCostBase: number;
  hasLogicChange: boolean;
}

export interface DependencyDiff {
  key: string; // `${predCode}→${succCode}`
  predCode: string;
  succCode: string;
  status: 'added' | 'deleted' | 'modified';
  baseType: DependencyType | null;
  updateType: DependencyType | null;
  baseLagDays: number | null;
  updateLagDays: number | null;
  deltaLagDays: number | null;
}

export interface ScheduleDiffSummary {
  baselineLabel: string;
  updateLabel: string;
  baseCurrency: string;
  baseDataDate: ISODateString;
  updateDataDate: ISODateString;
  dataDateShiftDays: number;
  baseFinishDate: ISODateString;
  updateFinishDate: ISODateString;
  projectFinishSlipDays: number;
  addedCount: number;
  deletedCount: number;
  modifiedCount: number;
  unchangedCount: number;
  delayedCount: number;
  improvedCount: number;
  criticalFlipsCount: number;
  becameCriticalCount: number;
  exitedCriticalCount: number;
  logicChangesCount: number;
  baseTotalCost: number;
  updateTotalCost: number;
  totalCostDelta: number;
}

export interface ScheduleDiffReport {
  summary: ScheduleDiffSummary;
  activities: ActivityDiff[];
  dependencies: DependencyDiff[];
}

/* ===================== Phase B: Resource Leveling ===================== */

export type LevelingMode = 'within_float' | 'allow_slip';

export interface LevelingOptions {
  mode: LevelingMode;
  includeTypes: ResourceType[];
}

export interface DailyResourcePoint {
  date: ISODateString;
  epochDay: number;
  demand: number;
  capacity: number;
  excess: number;
  activityIds: string[];
}

export interface OverAllocation {
  resourceId: string;
  resourceCode: string;
  resourceName: string;
  resourceType: ResourceType;
  date: ISODateString;
  demand: number;
  capacity: number;
  excess: number;
  activityIds: string[];
}

export interface ShiftedActivity {
  activityId: string;
  activityCode: string;
  name: string;
  nameAr: string;
  oldStart: ISODateString;
  oldFinish: ISODateString;
  newStart: ISODateString;
  newFinish: ISODateString;
  shiftDays: number;
  bottleneckResourceIds: string[];
  bottleneckResourceCodes: string[];
}

export interface LevelingPreview {
  mode: LevelingMode;
  includeTypes: ResourceType[];
  beforeSchedule: ScheduleResult;
  afterSchedule: ScheduleResult;
  beforeFinish: ISODateString;
  afterFinish: ISODateString;
  projectFinishSlipDays: number;
  /** Keyed by resourceId -> daily points sorted chronologically */
  dailyBefore: Record<string, DailyResourcePoint[]>;
  dailyAfter: Record<string, DailyResourcePoint[]>;
  overAllocationsBefore: OverAllocation[];
  overAllocationsAfter: OverAllocation[];
  unresolvedConflicts: OverAllocation[];
  shiftedActivities: ShiftedActivity[];
  /** Updated activities (with new SNET constraints) ready to commit if user clicks Apply */
  proposedActivities: Activity[];
}

/* ===================== Phase C: Time Impact Analysis ===================== */

export interface ImpactedActivityRow {
  activityId: string;
  activityCode: string;
  name: string;
  nameAr: string;
  oldStart: ISODateString;
  oldFinish: ISODateString;
  newStart: ISODateString;
  newFinish: ISODateString;
  deltaStartDays: number;
  deltaFinishDays: number;
  becameCritical: boolean;
  isCriticalAfter: boolean;
}

export interface SequentialTiaStep {
  eventId: string;
  title: string;
  titleAr: string;
  category: DelayEventCategory;
  startDate: ISODateString;
  durationDays: number;
  finishBefore: ISODateString;
  finishAfter: ISODateString;
  incrementalEotWorkingDays: number;
  incrementalEotCalendarDays: number;
  cumulativeEotWorkingDays: number;
}

export interface TiaCategoryBreakdown {
  category: DelayEventCategory;
  workingDays: number;
  eventCount: number;
}

export interface TiaSuccessReport {
  ok: true;
  beforeFinish: ISODateString;
  afterFinish: ISODateString;
  beforeDurationDays: number;
  afterDurationDays: number;
  netEotWorkingDays: number;
  netEotCalendarDays: number;
  beforeSchedule: ScheduleResult;
  afterSchedule: ScheduleResult;
  impactedActivities: ImpactedActivityRow[];
  sequentialSteps: SequentialTiaStep[];
  categoryBreakdown: TiaCategoryBreakdown[];
}

export interface TiaFailureReport {
  ok: false;
  message: string;
  cycleActivityCodes: string[];
}

export type TiaReport = TiaSuccessReport | TiaFailureReport;
