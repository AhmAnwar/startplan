/**
 * Core domain types for Construction Project Planning, Scheduling & Cost Control.
 * Pure TypeScript — zero UI/Dexie/DOM dependencies.
 */

export type ISODateString = string; // YYYY-MM-DD

export type DependencyType = 'FS' | 'SS' | 'FF' | 'SF';

export type NodeType = 'task' | 'milestone' | 'loe';

export type MilestoneType = 'start' | 'finish';

export type ResourceType = 'labor' | 'equipment' | 'material' | 'fixed';

export type ResourceCurveId =
  | 'linear'
  | 'bell_shaped'
  | 'front_loaded'
  | 'back_loaded'
  | 'triangular'
  | 'trapezoidal'
  | 'double_peak'
  | 'early_peak'
  | 'late_peak';

export type RateUnit = 'hour' | 'day' | 'unit' | 'lump_sum';

export type P6ConstraintType =
  | 'NONE'
  | 'CS_ALAP'
  | 'CS_MSO'
  | 'CS_MSOA'
  | 'CS_MSOB'
  | 'CS_MS'
  | 'CS_MEO'
  | 'CS_MEOA'
  | 'CS_MEOB'
  | 'CS_MF';

/** Legacy StartPlan / MSP constraint codes retained for backward-compatible reads & tests. */
export type LegacyConstraintType = 'ASAP' | 'SNET' | 'FNLT' | 'MSO' | 'MFO';

export type ConstraintType = P6ConstraintType | LegacyConstraintType;

export type EACFormula = 'cpi' | 'atypical' | 'combined';

export type EVBasis = 'physical' | 'duration';

export type LagCalendarMode = 'predecessor' | 'successor' | '24h' | 'project';

export type ScheduleLogicMode = 'retained_logic' | 'progress_override' | 'actual_dates';

export interface P6ScheduleOptions {
  /** Use Expected Finish Dates on in-progress activities (default true) */
  useExpectedFinish: boolean;
  /** Make open-ended incomplete activities critical (default false) */
  openEndCritical: boolean;
  /** Calculate start-to-start lag from Early Start vs Actual Start (default 'early_start') */
  ssLagFrom: 'early_start' | 'actual_start';
  /** Define critical activities as Total Float <= threshold vs Longest Path (default 'total_float') */
  criticalDefinition: 'total_float' | 'longest_path';
  /** Float threshold (working days) when criticalDefinition === 'total_float' (default 0) */
  criticalFloatThreshold: number;
  /** Total Float computation formula (default 'finish_float') */
  totalFloatType: 'finish_float' | 'start_float' | 'most_critical';
}

export type Locale = 'en' | 'ar';

export type ThemeMode = 'light' | 'dark';

export type GanttZoom = 'day' | 'week' | 'month' | 'quarter';

export type ActiveView =
  | 'projects'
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

export interface SeasonalException {
  id: string;
  name: string;
  startDate: ISODateString;
  endDate: ISODateString;
  /** Optional Sun–Sat hours per day for this date range */
  weekdayHours?: [number, number, number, number, number, number, number];
  /** Optional uniform hours per day for this date range (e.g. Ramadan 6h) */
  hoursPerDay?: number;
  /** True = non-working shutdown; False = force working day override (e.g. weekend overtime) */
  isNonWorking?: boolean;
}

export interface WorkCalendar {
  id: string;
  projectId: string;
  name: string;
  nameAr: string;
  /** Index 0 = Sunday ... 6 = Saturday; true = working day */
  workingDays: [boolean, boolean, boolean, boolean, boolean, boolean, boolean];
  hoursPerDay: number;
  /** Optional per-weekday variable hours (Sun–Sat, e.g. [8,8,8,8,6,0,0]) */
  weekdayHours?: [number, number, number, number, number, number, number];
  /** Optional seasonal date-range exceptions (Ramadan, overtime weekends, shutdowns) */
  seasonalExceptions?: SeasonalException[];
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
  /** Full Primavera P6 F9 Schedule Options (persisted per-project & synced with SCHEDOPTIONS in .xer) */
  scheduleOptions?: P6ScheduleOptions;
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

export type PercentCompleteType = 'CP_Drtn' | 'CP_Phys' | 'CP_Units';

export type ActivityExpenseCategory =
  | 'subcontract'
  | 'permits'
  | 'testing'
  | 'transport'
  | 'other';

export interface ActivityExpense {
  id: string;
  name: string;
  category: ActivityExpenseCategory;
  budgetedCost: number;
  actualCost: number;
  remainingCost: number;
}

export type NotebookTopic =
  | 'general'
  | 'delay_claim'
  | 'progress'
  | 'procurement'
  | 'risk';

export interface ActivityNotebookEntry {
  id: string;
  topic: NotebookTopic;
  content: string;
  updatedAt: string;
}

export interface Activity {
  id: string;
  projectId: string;
  wbsId: string;
  activityCode: string;
  name: string;
  nameAr: string;
  nodeType: NodeType;
  /** Canonical Primavera P6 Activity Type (`TT_Task`, `TT_Rsrc`, `TT_Mile`, `TT_FinMile`, `TT_LOE`, `TT_WBS`) */
  p6ActivityType?: 'TT_Task' | 'TT_Rsrc' | 'TT_Mile' | 'TT_FinMile' | 'TT_LOE' | 'TT_WBS';
  /** Canonical Primavera P6 Duration Type (`DT_FixedDrtn`, `DT_FixedDUR2`, `DT_FixedQty`, `DT_FixedRate`) */
  durationType?: 'DT_FixedDUR2' | 'DT_FixedDrtn' | 'DT_FixedQty' | 'DT_FixedRate';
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
  /** Optional Primavera P6 Secondary Constraint (`cstr_type2` / `cstr_date2`) */
  secondaryConstraintType?: P6ConstraintType;
  secondaryConstraintDate?: ISODateString;
  /** Manual leveling priority (higher = scheduled earlier when Total Float ties) */
  priority?: number;
  /** P6 Activity Code assignments mapping codeTypeId -> valueId */
  codeValues?: Record<string, string>;
  /** When true, physicalPercentComplete is auto-driven by weighted Activity Steps */
  drivePhysicalFromSteps?: boolean;
  /** Primavera P6 % Complete Type (`CP_Drtn` | `CP_Phys` | `CP_Units`) */
  percentCompleteType?: PercentCompleteType;
  /** Optional Expected Finish date (`expect_end_date`) */
  expectedFinish?: ISODateString;
  /** Optional Suspend date (`suspend_date`) */
  suspendDate?: ISODateString;
  /** Optional Resume date (`resume_date`) */
  resumeDate?: ISODateString;
  /** Primary assigned resource ID (used for TT_Rsrc calendar driving & reporting) */
  primaryResourceId?: string;
  /** Non-labor activity expenses (subcontract, permits, testing, transport, other) */
  expenses?: ActivityExpense[];
  /** Timestamped notebook entries organized by topic */
  notebookEntries?: ActivityNotebookEntry[];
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
  /** Optional independent resource calendar override (defaults to activity/project calendar) */
  calendarId?: string;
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
  /** Standard P6 resource distribution curve (defaults to 'linear') */
  curveId?: ResourceCurveId;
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
