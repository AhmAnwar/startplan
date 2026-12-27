/**
 * Core domain types for Construction Project Planning, Scheduling & Cost Control.
 * Pure TypeScript — zero UI/Dexie/DOM dependencies.
 */

export type ISODateString = string; // YYYY-MM-DD

export type DependencyType = 'FS' | 'SS' | 'FF' | 'SF';

export type NodeType = 'task' | 'milestone' | 'loe';

export type MilestoneType = 'start' | 'finish';

export type ResourceType = 'labor' | 'equipment' | 'material' | 'fixed';

export type RateUnit = 'hour' | 'day' | 'unit' | 'lump_sum';

export type ConstraintType = 'ASAP' | 'SNET' | 'FNLT' | 'MSO' | 'MFO';

export type EACFormula = 'cpi' | 'atypical' | 'combined';

export type EVBasis = 'physical' | 'duration';

export type LagCalendarMode = 'predecessor' | 'successor' | 'project';

export type ScheduleLogicMode = 'retained_logic' | 'progress_override' | 'actual_dates';

export type Locale = 'en' | 'ar';

export type ThemeMode = 'light' | 'dark';

export type GanttZoom = 'day' | 'week' | 'month' | 'quarter';

export type ActiveView =
  | 'schedule'
  | 'resources'
  | 'leveling'
  | 'evm'
  | 'dcma'
  | 'compare'
  | 'tia'
  | 'calendars'
  | 'baselines'
  | 'io';

export interface HolidayException {
  date: ISODateString;
  name: string;
  nameAr?: string;
}

export interface WorkCalendar {
  id: string;
  projectId: string;
  name: string;
  nameAr: string;
  /** Index 0 = Sunday ... 6 = Saturday; true = working day */
  workingDays: [boolean, boolean, boolean, boolean, boolean, boolean, boolean];
  hoursPerDay: number;
  holidays: HolidayException[];
  isDefault: boolean;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  nameAr: string;
  description?: string;
  descriptionAr?: string;
  startDate: ISODateString;
  dataDate: ISODateString;
  defaultCalendarId: string;
  baseCurrency: string;
  activeBaselineId: string | null;
  eacFormula: EACFormula;
  evBasis: EVBasis;
  lagCalendarMode: LagCalendarMode;
  /** P6 progress calculation mode (defaults to 'retained_logic') */
  scheduleLogicMode?: ScheduleLogicMode;
  createdAt: string;
  updatedAt: string;
}

export interface WBSNode {
  id: string;
  projectId: string;
  parentId: string | null;
  code: string;
  name: string;
  nameAr: string;
  sortOrder: number;
  isCollapsed: boolean;
}

export interface Activity {
  id: string;
  projectId: string;
  wbsId: string;
  activityCode: string;
  name: string;
  nameAr: string;
  nodeType: NodeType;
  milestoneType?: MilestoneType;
  /** Working days (integer >= 0; 0 for milestones) */
  durationDays: number;
  /** Null inherits project defaultCalendarId */
  calendarId: string | null;
  durationPercentComplete: number; // 0..100
  physicalPercentComplete: number; // 0..100
  actualStart?: ISODateString;
  actualFinish?: ISODateString;
  remainingDurationDays?: number;
  fixedCost: number;
  fixedCostCurrency: string;
  actualFixedCost: number;
  constraintType: ConstraintType;
  constraintDate?: ISODateString;
  /** Manual leveling priority (higher = scheduled earlier when Total Float ties) */
  priority?: number;
  /** P6 Activity Code assignments mapping codeTypeId -> valueId */
  codeValues?: Record<string, string>;
  /** When true, physicalPercentComplete is auto-driven by weighted Activity Steps */
  drivePhysicalFromSteps?: boolean;
  notes?: string;
  sortOrder: number;
}

export interface Dependency {
  id: string;
  projectId: string;
  predecessorId: string;
  successorId: string;
  type: DependencyType;
  /** Positive = Lag, Negative = Lead (working days) */
  lagDays: number;
}

export interface Resource {
  id: string;
  projectId: string;
  code: string;
  name: string;
  nameAr: string;
  type: ResourceType;
  rateUnit: RateUnit;
  unitLabel: string;
  standardRate: number;
  currency: string;
  maxUnitsPerDay?: number;
}

export interface ResourceAssignment {
  id: string;
  projectId: string;
  activityId: string;
  resourceId: string;
  plannedUnits: number;
  actualUnits: number;
  remainingUnits: number;
  plannedCostOverride?: number;
  actualCostOverride?: number;
  remainingCostOverride?: number;
  currencyOverride?: string;
}

export interface ExchangeRate {
  id: string;
  projectId: string;
  currencyCode: string;
  /** Multiplier such that amountInBase = amountInCurrency * rateToBase */
  rateToBase: number;
  updatedAt: string;
}

export interface Baseline {
  id: string;
  projectId: string;
  name: string;
  nameAr: string;
  description?: string;
  dataDate: ISODateString;
  createdAt: string;
  isActive: boolean;
}

export interface BaselineActivitySnapshot {
  id: string;
  baselineId: string;
  activityId: string;
  startDate: ISODateString;
  finishDate: ISODateString;
  /** Half-open epoch day coordinates for exact EVM proration */
  startEpochDay: number;
  endEpochDay: number;
  durationDays: number;
  plannedCostBase: number;
}

export interface BaselineAssignmentSnapshot {
  id: string;
  baselineId: string;
  assignmentId: string;
  activityId: string;
  resourceId: string;
  plannedUnits: number;
  plannedCostBase: number;
}

export interface AppSetting {
  key: string;
  value: string;
}

/* ===================== v2.0 Delay Events / TIA ===================== */

export type DelayEventCategory =
  | 'excusable_compensable'
  | 'excusable_non_compensable'
  | 'non_excusable'
  | 'concurrent';

export type DelayEventStatus = 'draft' | 'active' | 'resolved';

export interface DelayEventLink {
  id: string;
  /** 'predecessor' links real activity -> fragnet; 'successor' links fragnet -> real activity */
  direction: 'predecessor' | 'successor';
  activityId: string;
  type: DependencyType;
  lagDays: number;
}

export interface DelayEvent {
  id: string;
  projectId: string;
  title: string;
  titleAr: string;
  description?: string;
  category: DelayEventCategory;
  startDate: ISODateString;
  durationDays: number;
  calendarId: string | null;
  status: DelayEventStatus;
  links: DelayEventLink[];
  createdAt: string;
}
