/**
 * Primavera P6-style Full Columns Catalog (StartPlan v4.1):
 * - 79 static columns organized across 10 collapsible P6 categories
 * - Dynamic Activity Codes columns (`ac:<typeId>`, plus backward-compatible `code:<typeId>`)
 * - Backward-compatible ColumnOverride support (`customTitle`, `widthPx`, `align`)
 * - Shared identically by WbsGrid, ColumnChooserModal, ganttPdfLayout, and ganttPdfExporter
 *
 * Zero React / Dexie / DOM imports.
 */

import type {
  Activity,
  BaselineActivitySnapshot,
  Dependency,
  ExchangeRate,
  Locale,
  Resource,
  ResourceAssignment,
  WBSNode,
  WorkCalendar,
} from '@/types/domain';
import type { ActivityCodeType, ActivityCodeValue } from '@/types/codes';
import type { ActivityStep } from '@/types/steps';
import type { ScheduledActivity, WBSRollup } from '@/types/schedule';
import { CalendarEngine } from './calendar';
import { formatDateWithTime, type TimeDisplayMode } from './dateFormat';
import { parseISODate } from './dateUtils';
import { computePhysicalPercentFromSteps } from './steps';
import {
  getConstraintShortLabel,
  isHardConstraint,
  normalizeConstraintType,
} from '@/utils/constraints';
import {
  getActivityDurationType,
  getActivityP6Type,
  getActivityTypeShortLabel,
  getDurationTypeShortLabel,
  getMilestoneEffectiveDate,
  isMilestoneType,
  isSummaryOrEffortActivity,
} from '@/utils/activityTypes';
import {
  computeActivityCostBreakdown,
  computeActivityDurationSummary,
  computeActivityPercentCompletes,
  normalizePercentCompleteType,
} from '@/utils/activityDetails';

export type WbsColumnId =
  // General (15)
  | 'activityCode'
  | 'name'
  | 'wbsCode'
  | 'wbsName'
  | 'activityType'
  | 'durationType'
  | 'percentCompleteType'
  | 'calendar'
  | 'primaryResource'
  | 'status'
  | 'constraint'
  | 'secondaryConstraint'
  | 'critical'
  | 'activityCount'
  | 'priority'
  // Durations (7)
  | 'duration'
  | 'actualDuration'
  | 'remainingDuration'
  | 'atCompleteDuration'
  | 'totalFloat'
  | 'freeFloat'
  | 'durationVariance'
  // Dates (17)
  | 'start'
  | 'finish'
  | 'actualStart'
  | 'actualFinish'
  | 'earlyStart'
  | 'earlyFinish'
  | 'lateStart'
  | 'lateFinish'
  | 'baselineStart'
  | 'baselineFinish'
  | 'startVariance'
  | 'finishVariance'
  | 'expectedFinish'
  | 'suspendDate'
  | 'resumeDate'
  | 'constraintDate'
  | 'secondaryConstraintDate'
  // Percent Completes (4)
  | 'physicalPercent'
  | 'durationPercent'
  | 'performancePercent'
  | 'unitsPercent'
  // Costs (9)
  | 'budgetedLaborCost'
  | 'budgetedEquipmentCost'
  | 'budgetedMaterialCost'
  | 'budgetedExpenseCost'
  | 'budgetedCost'
  | 'actualCost'
  | 'remainingCost'
  | 'atCompleteCost'
  | 'costVariance'
  // Units (8)
  | 'budgetedLaborUnits'
  | 'actualLaborUnits'
  | 'remainingLaborUnits'
  | 'atCompleteLaborUnits'
  | 'budgetedNonlaborUnits'
  | 'actualNonlaborUnits'
  | 'remainingNonlaborUnits'
  | 'atCompleteNonlaborUnits'
  // Earned Value (12)
  | 'evmPv'
  | 'evmEv'
  | 'evmAc'
  | 'evmSv'
  | 'evmCv'
  | 'evmSpi'
  | 'evmCpi'
  | 'evmBac'
  | 'evmEac'
  | 'evmEtc'
  | 'evmVac'
  | 'evmTcpi'
  // Lists (4)
  | 'predecessors'
  | 'successors'
  | 'resourcesList'
  | 'expensesCount'
  // Activity Steps (2)
  | 'stepsPercent'
  | 'stepsCount'
  // Multiple Float Paths (1)
  | 'floatPath'
  // Dynamic P6 Activity Code columns (ac:<typeId> and legacy code:<typeId>)
  | `ac:${string}`
  | `code:${string}`;

export type WbsColumnGroup =
  | 'identity'
  | 'durations'
  | 'dates'
  | 'percentCompletes'
  | 'costs'
  | 'units'
  | 'earnedValue'
  | 'lists'
  | 'steps'
  | 'floatPaths'
  | 'codes';

export type WbsColumnPresetId =
  | 'default'
  | 'baseline_variance'
  | 'cost_progress'
  | 'logic_audit'
  | 'evm_costs'
  | 'progress_dates';

export type CellTone = 'neutral' | 'positive' | 'negative' | 'critical' | 'muted';

export interface ColumnOverride {
  customTitle?: string;
  widthPx?: number;
  align?: 'left' | 'center' | 'right';
}

export interface WbsColumnDef {
  id: WbsColumnId;
  group: WbsColumnGroup;
  labelEn: string;
  labelAr: string;
  shortLabelEn: string;
  shortLabelAr: string;
  defaultWidth: number;
  minWidth: number;
  align: 'left' | 'center' | 'right';
  locked?: boolean;
  mono?: boolean;
  editable?: 'name' | 'duration' | 'percent' | 'priority';
  isVariance?: boolean;
}

export interface WbsColumnState {
  id: WbsColumnId;
  visible: boolean;
  width: number;
  override?: ColumnOverride;
}

export interface WbsColumnPreset {
  id: WbsColumnPresetId;
  labelEn: string;
  labelAr: string;
  columns: WbsColumnId[];
}

export const WBS_COLUMN_GROUP_ORDER: readonly WbsColumnGroup[] = [
  'identity',
  'durations',
  'dates',
  'percentCompletes',
  'costs',
  'units',
  'earnedValue',
  'lists',
  'steps',
  'floatPaths',
  'codes',
] as const;

export const WBS_COLUMN_GROUP_LABELS: Record<WbsColumnGroup, { en: string; ar: string }> = {
  identity: { en: 'General', ar: 'عام' },
  durations: { en: 'Durations', ar: 'المدد الزمنية' },
  dates: { en: 'Dates', ar: 'التواريخ' },
  percentCompletes: { en: 'Percent Completes', ar: 'نسب الإنجاز' },
  costs: { en: 'Costs', ar: 'التكاليف' },
  units: { en: 'Units', ar: 'الوحدات' },
  earnedValue: { en: 'Earned Value', ar: 'القيمة المكتسبة (EVM)' },
  lists: { en: 'Lists', ar: 'القوائم والعلاقات' },
  steps: { en: 'Activity Steps', ar: 'خطوات النشاط' },
  floatPaths: { en: 'Multiple Float Paths', ar: 'مسارات السماح المتعددة' },
  codes: { en: 'Activity Codes', ar: 'أكواد الأنشطة' },
};

export const WBS_COLUMN_DEFS: readonly WbsColumnDef[] = [
  // 1. General (15)
  { id: 'activityCode', group: 'identity', labelEn: 'Activity ID', labelAr: 'رمز النشاط', shortLabelEn: 'ID', shortLabelAr: 'الرمز', defaultWidth: 128, minWidth: 68, align: 'left', mono: true },
  { id: 'name', group: 'identity', labelEn: 'Activity Name', labelAr: 'اسم النشاط / المرحلة', shortLabelEn: 'WBS / Activity Name', shortLabelAr: 'النشاط / المرحلة', defaultWidth: 230, minWidth: 140, align: 'left', locked: true, editable: 'name' },
  { id: 'wbsCode', group: 'identity', labelEn: 'WBS Code', labelAr: 'رمز WBS', shortLabelEn: 'WBS', shortLabelAr: 'WBS', defaultWidth: 72, minWidth: 52, align: 'center', mono: true },
  { id: 'wbsName', group: 'identity', labelEn: 'WBS Name', labelAr: 'اسم WBS', shortLabelEn: 'WBS Name', shortLabelAr: 'اسم WBS', defaultWidth: 140, minWidth: 80, align: 'left' },
  { id: 'activityType', group: 'identity', labelEn: 'Activity Type', labelAr: 'نوع النشاط', shortLabelEn: 'Type', shortLabelAr: 'النوع', defaultWidth: 94, minWidth: 64, align: 'center' },
  { id: 'durationType', group: 'identity', labelEn: 'Duration Type', labelAr: 'نوع المدة', shortLabelEn: 'Dur Type', shortLabelAr: 'نوع المدة', defaultWidth: 112, minWidth: 72, align: 'center' },
  { id: 'percentCompleteType', group: 'identity', labelEn: '% Complete Type', labelAr: 'نوع نسبة الإنجاز', shortLabelEn: '% Type', shortLabelAr: 'نوع %', defaultWidth: 90, minWidth: 64, align: 'center' },
  { id: 'calendar', group: 'identity', labelEn: 'Calendar', labelAr: 'التقويم', shortLabelEn: 'Cal', shortLabelAr: 'التقويم', defaultWidth: 112, minWidth: 72, align: 'left' },
  { id: 'primaryResource', group: 'identity', labelEn: 'Primary Resource', labelAr: 'المورد الأساسي', shortLabelEn: 'Primary Res', shortLabelAr: 'مورد أساسي', defaultWidth: 120, minWidth: 72, align: 'left' },
  { id: 'status', group: 'identity', labelEn: 'Activity Status', labelAr: 'حالة النشاط', shortLabelEn: 'Status', shortLabelAr: 'الحالة', defaultWidth: 88, minWidth: 68, align: 'center' },
  { id: 'constraint', group: 'identity', labelEn: 'Primary Constraint', labelAr: 'القيد الأساسي', shortLabelEn: 'Constraint', shortLabelAr: 'القيد', defaultWidth: 120, minWidth: 82, align: 'center' },
  { id: 'secondaryConstraint', group: 'identity', labelEn: 'Secondary Constraint', labelAr: 'القيد الثانوي', shortLabelEn: 'Constraint 2', shortLabelAr: 'قيد ثانوي', defaultWidth: 120, minWidth: 82, align: 'center' },
  { id: 'critical', group: 'identity', labelEn: 'Critical', labelAr: 'حرج', shortLabelEn: 'Crit', shortLabelAr: 'حرج', defaultWidth: 54, minWidth: 44, align: 'center' },
  { id: 'activityCount', group: 'identity', labelEn: 'Number of Activities', labelAr: 'عدد الأنشطة', shortLabelEn: '# Acts', shortLabelAr: 'العدد', defaultWidth: 64, minWidth: 48, align: 'center', mono: true },
  { id: 'priority', group: 'identity', labelEn: 'Priority', labelAr: 'الأولوية', shortLabelEn: 'Pri', shortLabelAr: 'أولوية', defaultWidth: 52, minWidth: 42, align: 'center', mono: true, editable: 'priority' },

  // 2. Durations (7)
  { id: 'duration', group: 'durations', labelEn: 'Original Duration', labelAr: 'المدة الأصلية', shortLabelEn: 'OD', shortLabelAr: 'الأصلية', defaultWidth: 76, minWidth: 46, align: 'center', mono: true, editable: 'duration' },
  { id: 'actualDuration', group: 'durations', labelEn: 'Actual Duration', labelAr: 'المدة الفعلية', shortLabelEn: 'AD', shortLabelAr: 'الفعلية', defaultWidth: 74, minWidth: 46, align: 'center', mono: true },
  { id: 'remainingDuration', group: 'durations', labelEn: 'Remaining Duration', labelAr: 'المدة المتبقية', shortLabelEn: 'RD', shortLabelAr: 'المتبقية', defaultWidth: 78, minWidth: 46, align: 'center', mono: true },
  { id: 'atCompleteDuration', group: 'durations', labelEn: 'At Complete Duration', labelAr: 'المدة عند الإكمال', shortLabelEn: 'At Comp Dur', shortLabelAr: 'عند الإكمال', defaultWidth: 86, minWidth: 54, align: 'center', mono: true },
  { id: 'totalFloat', group: 'durations', labelEn: 'Total Float', labelAr: 'السماح الكلي', shortLabelEn: 'TF', shortLabelAr: 'سماح', defaultWidth: 68, minWidth: 42, align: 'center', mono: true },
  { id: 'freeFloat', group: 'durations', labelEn: 'Free Float', labelAr: 'السماح الحر', shortLabelEn: 'FF', shortLabelAr: 'س.حر', defaultWidth: 66, minWidth: 42, align: 'center', mono: true },
  { id: 'durationVariance', group: 'durations', labelEn: 'Duration Variance', labelAr: 'انحراف المدة', shortLabelEn: 'Dur Var', shortLabelAr: 'ف.مدة', defaultWidth: 78, minWidth: 52, align: 'center', mono: true, isVariance: true },

  // 3. Dates (17)
  { id: 'start', group: 'dates', labelEn: 'Start (ES/AS)', labelAr: 'البداية', shortLabelEn: 'Start', shortLabelAr: 'البداية', defaultWidth: 86, minWidth: 74, align: 'center', mono: true },
  { id: 'finish', group: 'dates', labelEn: 'Finish (EF/AF)', labelAr: 'النهاية', shortLabelEn: 'Finish', shortLabelAr: 'النهاية', defaultWidth: 86, minWidth: 74, align: 'center', mono: true },
  { id: 'actualStart', group: 'dates', labelEn: 'Actual Start', labelAr: 'البداية الفعلية', shortLabelEn: 'AS', shortLabelAr: 'ب.فعلية', defaultWidth: 88, minWidth: 74, align: 'center', mono: true },
  { id: 'actualFinish', group: 'dates', labelEn: 'Actual Finish', labelAr: 'النهاية الفعلية', shortLabelEn: 'AF', shortLabelAr: 'ن.فعلية', defaultWidth: 88, minWidth: 74, align: 'center', mono: true },
  { id: 'earlyStart', group: 'dates', labelEn: 'Early Start', labelAr: 'البداية المبكرة', shortLabelEn: 'ES', shortLabelAr: 'ب.مبكرة', defaultWidth: 86, minWidth: 74, align: 'center', mono: true },
  { id: 'earlyFinish', group: 'dates', labelEn: 'Early Finish', labelAr: 'النهاية المبكرة', shortLabelEn: 'EF', shortLabelAr: 'ن.مبكرة', defaultWidth: 86, minWidth: 74, align: 'center', mono: true },
  { id: 'lateStart', group: 'dates', labelEn: 'Late Start', labelAr: 'البداية المتأخرة', shortLabelEn: 'LS', shortLabelAr: 'ب.متأخرة', defaultWidth: 86, minWidth: 74, align: 'center', mono: true },
  { id: 'lateFinish', group: 'dates', labelEn: 'Late Finish', labelAr: 'النهاية المتأخرة', shortLabelEn: 'LF', shortLabelAr: 'ن.متأخرة', defaultWidth: 86, minWidth: 74, align: 'center', mono: true },
  { id: 'baselineStart', group: 'dates', labelEn: 'Baseline Start', labelAr: 'بداية خط الأساس', shortLabelEn: 'BL Start', shortLabelAr: 'ب.أساس', defaultWidth: 92, minWidth: 74, align: 'center', mono: true },
  { id: 'baselineFinish', group: 'dates', labelEn: 'Baseline Finish', labelAr: 'نهاية خط الأساس', shortLabelEn: 'BL Fin', shortLabelAr: 'ن.أساس', defaultWidth: 94, minWidth: 74, align: 'center', mono: true },
  { id: 'startVariance', group: 'dates', labelEn: 'Start Variance', labelAr: 'انحراف البداية', shortLabelEn: 'Var S', shortLabelAr: 'ف.بداية', defaultWidth: 82, minWidth: 52, align: 'center', mono: true, isVariance: true },
  { id: 'finishVariance', group: 'dates', labelEn: 'Finish Variance', labelAr: 'انحراف النهاية', shortLabelEn: 'Var F', shortLabelAr: 'ف.نهاية', defaultWidth: 82, minWidth: 52, align: 'center', mono: true, isVariance: true },
  { id: 'expectedFinish', group: 'dates', labelEn: 'Expected Finish', labelAr: 'النهاية المتوقعة', shortLabelEn: 'Exp Fin', shortLabelAr: 'ن.متوقعة', defaultWidth: 88, minWidth: 74, align: 'center', mono: true },
  { id: 'suspendDate', group: 'dates', labelEn: 'Suspend Date', labelAr: 'تاريخ التعليق', shortLabelEn: 'Suspend', shortLabelAr: 'تعليق', defaultWidth: 86, minWidth: 72, align: 'center', mono: true },
  { id: 'resumeDate', group: 'dates', labelEn: 'Resume Date', labelAr: 'تاريخ الاستئناف', shortLabelEn: 'Resume', shortLabelAr: 'استئناف', defaultWidth: 86, minWidth: 72, align: 'center', mono: true },
  { id: 'constraintDate', group: 'dates', labelEn: 'Constraint Date', labelAr: 'تاريخ القيد الأساسي', shortLabelEn: 'Cstr Date', shortLabelAr: 'ت.القيد', defaultWidth: 86, minWidth: 72, align: 'center', mono: true },
  { id: 'secondaryConstraintDate', group: 'dates', labelEn: 'Constraint 2 Date', labelAr: 'تاريخ القيد الثانوي', shortLabelEn: 'Cstr2 Date', shortLabelAr: 'ت.قيد 2', defaultWidth: 86, minWidth: 72, align: 'center', mono: true },

  // 4. Percent Completes (4)
  { id: 'physicalPercent', group: 'percentCompletes', labelEn: 'Physical % Complete', labelAr: 'نسبة الإنجاز الفعلي', shortLabelEn: 'Phys %', shortLabelAr: '% فعلي', defaultWidth: 80, minWidth: 46, align: 'center', mono: true, editable: 'percent' },
  { id: 'durationPercent', group: 'percentCompletes', labelEn: 'Duration % Complete', labelAr: 'نسبة المدة المنجزة', shortLabelEn: 'Dur %', shortLabelAr: '% مدة', defaultWidth: 80, minWidth: 46, align: 'center', mono: true },
  { id: 'performancePercent', group: 'percentCompletes', labelEn: 'Performance % Complete', labelAr: 'نسبة الأداء', shortLabelEn: 'Perf %', shortLabelAr: '% أداء', defaultWidth: 86, minWidth: 46, align: 'center', mono: true },
  { id: 'unitsPercent', group: 'percentCompletes', labelEn: 'Units % Complete', labelAr: 'نسبة الوحدات المنجزة', shortLabelEn: 'Units %', shortLabelAr: '% وحدات', defaultWidth: 78, minWidth: 46, align: 'center', mono: true },

  // 5. Costs (9)
  { id: 'budgetedLaborCost', group: 'costs', labelEn: 'Budgeted Labor Cost', labelAr: 'تكلفة العمالة المخططة', shortLabelEn: 'B.Lab $', shortLabelAr: 'ت.عمالة', defaultWidth: 96, minWidth: 72, align: 'right', mono: true },
  { id: 'budgetedEquipmentCost', group: 'costs', labelEn: 'Budgeted Equipment Cost', labelAr: 'تكلفة المعدات المخططة', shortLabelEn: 'B.Equip $', shortLabelAr: 'ت.معدات', defaultWidth: 96, minWidth: 72, align: 'right', mono: true },
  { id: 'budgetedMaterialCost', group: 'costs', labelEn: 'Budgeted Material Cost', labelAr: 'تكلفة المواد المخططة', shortLabelEn: 'B.Mat $', shortLabelAr: 'ت.مواد', defaultWidth: 96, minWidth: 72, align: 'right', mono: true },
  { id: 'budgetedExpenseCost', group: 'costs', labelEn: 'Budgeted Expense Cost', labelAr: 'تكلفة المصروفات المخططة', shortLabelEn: 'B.Exp $', shortLabelAr: 'ت.مصروفات', defaultWidth: 96, minWidth: 72, align: 'right', mono: true },
  { id: 'budgetedCost', group: 'costs', labelEn: 'Budgeted Total Cost', labelAr: 'التكلفة الإجمالية المخططة', shortLabelEn: 'Budget', shortLabelAr: 'المخطط', defaultWidth: 96, minWidth: 74, align: 'right', mono: true },
  { id: 'actualCost', group: 'costs', labelEn: 'Actual Total Cost', labelAr: 'التكلفة الفعلية الإجمالية', shortLabelEn: 'Actual', shortLabelAr: 'الفعلي', defaultWidth: 92, minWidth: 74, align: 'right', mono: true },
  { id: 'remainingCost', group: 'costs', labelEn: 'Remaining Total Cost', labelAr: 'التكلفة المتبقية الإجمالية', shortLabelEn: 'Rem Cost', shortLabelAr: 'المتبقي', defaultWidth: 92, minWidth: 74, align: 'right', mono: true },
  { id: 'atCompleteCost', group: 'costs', labelEn: 'At Complete Total Cost', labelAr: 'التكلفة عند الإكمال', shortLabelEn: 'At Comp $', shortLabelAr: 'ت.الإكمال', defaultWidth: 96, minWidth: 74, align: 'right', mono: true },
  { id: 'costVariance', group: 'costs', labelEn: 'Cost Variance', labelAr: 'انحراف التكلفة', shortLabelEn: 'Cost Var', shortLabelAr: 'ف.تكلفة', defaultWidth: 96, minWidth: 74, align: 'right', mono: true, isVariance: true },

  // 6. Units (8)
  { id: 'budgetedLaborUnits', group: 'units', labelEn: 'Budgeted Labor Units', labelAr: 'وحدات العمالة المخططة', shortLabelEn: 'B.Lab U', shortLabelAr: 'و.عمالة م', defaultWidth: 82, minWidth: 58, align: 'right', mono: true },
  { id: 'actualLaborUnits', group: 'units', labelEn: 'Actual Labor Units', labelAr: 'وحدات العمالة الفعلية', shortLabelEn: 'A.Lab U', shortLabelAr: 'و.عمالة ف', defaultWidth: 82, minWidth: 58, align: 'right', mono: true },
  { id: 'remainingLaborUnits', group: 'units', labelEn: 'Remaining Labor Units', labelAr: 'وحدات العمالة المتبقية', shortLabelEn: 'R.Lab U', shortLabelAr: 'و.عمالة ب', defaultWidth: 82, minWidth: 58, align: 'right', mono: true },
  { id: 'atCompleteLaborUnits', group: 'units', labelEn: 'At Complete Labor Units', labelAr: 'وحدات العمالة عند الإكمال', shortLabelEn: 'AC.Lab U', shortLabelAr: 'و.عمالة ك', defaultWidth: 86, minWidth: 58, align: 'right', mono: true },
  { id: 'budgetedNonlaborUnits', group: 'units', labelEn: 'Budgeted Nonlabor Units', labelAr: 'وحدات غير العمالة المخططة', shortLabelEn: 'B.NLab U', shortLabelAr: 'و.معدات م', defaultWidth: 86, minWidth: 58, align: 'right', mono: true },
  { id: 'actualNonlaborUnits', group: 'units', labelEn: 'Actual Nonlabor Units', labelAr: 'وحدات غير العمالة الفعلية', shortLabelEn: 'A.NLab U', shortLabelAr: 'و.معدات ف', defaultWidth: 86, minWidth: 58, align: 'right', mono: true },
  { id: 'remainingNonlaborUnits', group: 'units', labelEn: 'Remaining Nonlabor Units', labelAr: 'وحدات غير العمالة المتبقية', shortLabelEn: 'R.NLab U', shortLabelAr: 'و.معدات ب', defaultWidth: 86, minWidth: 58, align: 'right', mono: true },
  { id: 'atCompleteNonlaborUnits', group: 'units', labelEn: 'At Complete Nonlabor Units', labelAr: 'وحدات غير العمالة عند الإكمال', shortLabelEn: 'AC.NLab U', shortLabelAr: 'و.معدات ك', defaultWidth: 90, minWidth: 58, align: 'right', mono: true },

  // 7. Earned Value (12)
  { id: 'evmPv', group: 'earnedValue', labelEn: 'Planned Value (PV)', labelAr: 'القيمة المخططة (PV)', shortLabelEn: 'PV', shortLabelAr: 'PV', defaultWidth: 88, minWidth: 64, align: 'right', mono: true },
  { id: 'evmEv', group: 'earnedValue', labelEn: 'Earned Value (EV)', labelAr: 'القيمة المكتسبة (EV)', shortLabelEn: 'EV', shortLabelAr: 'EV', defaultWidth: 88, minWidth: 64, align: 'right', mono: true },
  { id: 'evmAc', group: 'earnedValue', labelEn: 'Actual Cost (AC)', labelAr: 'التكلفة الفعلية (AC)', shortLabelEn: 'AC', shortLabelAr: 'AC', defaultWidth: 88, minWidth: 64, align: 'right', mono: true },
  { id: 'evmSv', group: 'earnedValue', labelEn: 'Schedule Variance (SV)', labelAr: 'انحراف الجدول (SV)', shortLabelEn: 'SV', shortLabelAr: 'SV', defaultWidth: 86, minWidth: 64, align: 'right', mono: true, isVariance: true },
  { id: 'evmCv', group: 'earnedValue', labelEn: 'Cost Variance (CV)', labelAr: 'انحراف التكلفة (CV)', shortLabelEn: 'CV', shortLabelAr: 'CV', defaultWidth: 86, minWidth: 64, align: 'right', mono: true, isVariance: true },
  { id: 'evmSpi', group: 'earnedValue', labelEn: 'Schedule Perf Index (SPI)', labelAr: 'مؤشر أداء الجدول (SPI)', shortLabelEn: 'SPI', shortLabelAr: 'SPI', defaultWidth: 62, minWidth: 48, align: 'center', mono: true },
  { id: 'evmCpi', group: 'earnedValue', labelEn: 'Cost Perf Index (CPI)', labelAr: 'مؤشر أداء التكلفة (CPI)', shortLabelEn: 'CPI', shortLabelAr: 'CPI', defaultWidth: 62, minWidth: 48, align: 'center', mono: true },
  { id: 'evmBac', group: 'earnedValue', labelEn: 'Budget at Completion (BAC)', labelAr: 'الميزانية عند الإكمال (BAC)', shortLabelEn: 'BAC', shortLabelAr: 'BAC', defaultWidth: 92, minWidth: 68, align: 'right', mono: true },
  { id: 'evmEac', group: 'earnedValue', labelEn: 'Estimate at Completion (EAC)', labelAr: 'التقدير عند الإكمال (EAC)', shortLabelEn: 'EAC', shortLabelAr: 'EAC', defaultWidth: 92, minWidth: 68, align: 'right', mono: true },
  { id: 'evmEtc', group: 'earnedValue', labelEn: 'Estimate to Complete (ETC)', labelAr: 'التقدير للإكمال (ETC)', shortLabelEn: 'ETC', shortLabelAr: 'ETC', defaultWidth: 90, minWidth: 66, align: 'right', mono: true },
  { id: 'evmVac', group: 'earnedValue', labelEn: 'Variance at Completion (VAC)', labelAr: 'الانحراف عند الإكمال (VAC)', shortLabelEn: 'VAC', shortLabelAr: 'VAC', defaultWidth: 90, minWidth: 66, align: 'right', mono: true, isVariance: true },
  { id: 'evmTcpi', group: 'earnedValue', labelEn: 'To-Complete Perf Index (TCPI)', labelAr: 'مؤشر الأداء المطلوب (TCPI)', shortLabelEn: 'TCPI', shortLabelAr: 'TCPI', defaultWidth: 64, minWidth: 50, align: 'center', mono: true },

  // 8. Lists (4)
  { id: 'predecessors', group: 'lists', labelEn: 'Predecessors', labelAr: 'السابقون', shortLabelEn: 'Preds', shortLabelAr: 'السابق', defaultWidth: 96, minWidth: 68, align: 'left', mono: true },
  { id: 'successors', group: 'lists', labelEn: 'Successors', labelAr: 'اللاحقون', shortLabelEn: 'Succs', shortLabelAr: 'اللاحق', defaultWidth: 96, minWidth: 68, align: 'left', mono: true },
  { id: 'resourcesList', group: 'lists', labelEn: 'Resources', labelAr: 'الموارد المعينة', shortLabelEn: 'Resources', shortLabelAr: 'الموارد', defaultWidth: 130, minWidth: 74, align: 'left' },
  { id: 'expensesCount', group: 'lists', labelEn: 'Expenses Count', labelAr: 'عدد المصروفات', shortLabelEn: 'Exp #', shortLabelAr: 'المصروفات', defaultWidth: 62, minWidth: 46, align: 'center', mono: true },

  // 9. Activity Steps (2)
  { id: 'stepsPercent', group: 'steps', labelEn: 'Steps % Complete', labelAr: 'نسبة إنجاز الخطوات %', shortLabelEn: 'Steps %', shortLabelAr: '% خطوات', defaultWidth: 68, minWidth: 50, align: 'center', mono: true },
  { id: 'stepsCount', group: 'steps', labelEn: 'Steps Count', labelAr: 'عدد الخطوات', shortLabelEn: 'Steps #', shortLabelAr: 'الخطوات', defaultWidth: 62, minWidth: 46, align: 'center', mono: true },

  // 10. Multiple Float Paths (1)
  { id: 'floatPath', group: 'floatPaths', labelEn: 'Float Path', labelAr: 'مسار السماح', shortLabelEn: 'Path', shortLabelAr: 'المسار', defaultWidth: 56, minWidth: 44, align: 'center', mono: true },
] as const;

export const WBS_COLUMN_MAP: Record<string, WbsColumnDef> = WBS_COLUMN_DEFS.reduce(
  (acc, def) => {
    acc[def.id] = def;
    return acc;
  },
  {} as Record<string, WbsColumnDef>,
);

export const WBS_COLUMN_PRESETS: readonly WbsColumnPreset[] = [
  {
    id: 'default',
    labelEn: 'Default',
    labelAr: 'الافتراضي',
    columns: [
      'activityCode',
      'name',
      'duration',
      'start',
      'finish',
      'totalFloat',
      'physicalPercent',
      'predecessors',
    ],
  },
  {
    id: 'baseline_variance',
    labelEn: 'Baseline Variance',
    labelAr: 'مقارنة خط الأساس',
    columns: [
      'activityCode',
      'name',
      'duration',
      'baselineStart',
      'start',
      'startVariance',
      'baselineFinish',
      'finish',
      'finishVariance',
      'durationVariance',
      'totalFloat',
    ],
  },
  {
    id: 'cost_progress',
    labelEn: 'Cost & Progress',
    labelAr: 'التكاليف والإنجاز',
    columns: [
      'activityCode',
      'name',
      'duration',
      'physicalPercent',
      'durationPercent',
      'budgetedCost',
      'actualCost',
      'remainingCost',
      'costVariance',
    ],
  },
  {
    id: 'logic_audit',
    labelEn: 'Logic Audit',
    labelAr: 'تدقيق المنطق',
    columns: [
      'activityCode',
      'name',
      'wbsCode',
      'calendar',
      'duration',
      'predecessors',
      'successors',
      'totalFloat',
      'freeFloat',
      'critical',
    ],
  },
  {
    id: 'evm_costs',
    labelEn: 'EVM & Costs',
    labelAr: 'القيمة المكتسبة والتكاليف',
    columns: [
      'activityCode',
      'name',
      'evmBac',
      'evmPv',
      'evmEv',
      'evmAc',
      'evmSv',
      'evmCv',
      'evmSpi',
      'evmCpi',
      'evmEac',
      'evmVac',
    ],
  },
  {
    id: 'progress_dates',
    labelEn: 'Progress & Dates',
    labelAr: 'التقدم والتواريخ',
    columns: [
      'activityCode',
      'name',
      'status',
      'physicalPercent',
      'performancePercent',
      'actualStart',
      'actualFinish',
      'remainingDuration',
      'expectedFinish',
      'suspendDate',
      'resumeDate',
      'totalFloat',
    ],
  },
] as const;

export function getColumnMaxWidth(colId?: WbsColumnId | string): number {
  if (colId === 'name') return 900;
  if (
    colId === 'predecessors' ||
    colId === 'successors' ||
    colId === 'resourcesList' ||
    colId === 'wbsName'
  ) {
    return 600;
  }
  return 420;
}

export function clampColumnOverride(
  override?: ColumnOverride,
  colId?: WbsColumnId | string,
): ColumnOverride | undefined {
  if (!override) return undefined;
  const maxW = getColumnMaxWidth(colId);
  const out: ColumnOverride = {};
  if (typeof override.customTitle === 'string') {
    const trimmed = override.customTitle.trim();
    if (trimmed) out.customTitle = trimmed.slice(0, 80);
  }
  if (typeof override.widthPx === 'number' && Number.isFinite(override.widthPx)) {
    out.widthPx = Math.max(40, Math.min(maxW, Math.round(override.widthPx)));
  }
  if (override.align === 'left' || override.align === 'center' || override.align === 'right') {
    out.align = override.align;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function resolveColumnHeaderLabel(
  col: WbsColumnState,
  def: WbsColumnDef,
  locale: Locale,
): string {
  const custom = col.override?.customTitle?.trim();
  if (custom) return custom;
  return locale === 'ar' ? def.labelAr : def.labelEn;
}

export function resolveColumnWidth(col: WbsColumnState, def: WbsColumnDef): number {
  const maxW = getColumnMaxWidth(def.id);
  const raw = col.override?.widthPx ?? col.width ?? def.defaultWidth;
  if (!Number.isFinite(raw)) return def.defaultWidth;
  return Math.max(40, Math.min(maxW, Math.round(raw)));
}

export function resolveColumnAlign(
  col: WbsColumnState,
  def: WbsColumnDef,
): 'left' | 'center' | 'right' {
  return col.override?.align ?? def.align;
}

export function buildColumnConfigFromPreset(presetId: WbsColumnPresetId): WbsColumnState[] {
  const preset = WBS_COLUMN_PRESETS.find((p) => p.id === presetId) ?? WBS_COLUMN_PRESETS[0]!;
  const visibleSet = new Set<WbsColumnId>(preset.columns);
  const result: WbsColumnState[] = [];

  for (const id of preset.columns) {
    const def = WBS_COLUMN_MAP[id];
    result.push({ id, visible: true, width: def?.defaultWidth ?? 108 });
  }
  for (const def of WBS_COLUMN_DEFS) {
    if (!visibleSet.has(def.id)) {
      result.push({ id: def.id, visible: false, width: def.defaultWidth });
    }
  }
  return result;
}

export function getDefaultColumnConfig(): WbsColumnState[] {
  return buildColumnConfigFromPreset('default');
}

function isCodeColumnId(id: string): boolean {
  return id.startsWith('ac:') || id.startsWith('code:');
}

function extractCodeTypeId(id: string): string {
  return id.startsWith('ac:') ? id.slice(3) : id.slice(5);
}

export function getColumnDef(
  id: WbsColumnId,
  codeTypes: ActivityCodeType[] = [],
): WbsColumnDef | undefined {
  const staticDef = WBS_COLUMN_MAP[id];
  if (staticDef) return staticDef;
  if (isCodeColumnId(id)) {
    const typeId = extractCodeTypeId(id);
    const ct = codeTypes.find((t) => t.id === typeId);
    if (!ct) return undefined;
    return {
      id,
      group: 'codes',
      labelEn: ct.name,
      labelAr: ct.nameAr,
      shortLabelEn: ct.name,
      shortLabelAr: ct.nameAr,
      defaultWidth: 108,
      minWidth: 64,
      align: 'left',
    };
  }
  return undefined;
}

export function normalizeColumnConfig(
  raw: unknown,
  codeTypes: ActivityCodeType[] = [],
): WbsColumnState[] {
  if (!Array.isArray(raw) || raw.length === 0) return getDefaultColumnConfig();

  const seen = new Set<WbsColumnId>();
  const out: WbsColumnState[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = obj['id'] as WbsColumnId;
    if (typeof id !== 'string') continue;

    const def =
      WBS_COLUMN_MAP[id] ??
      (isCodeColumnId(id)
        ? (getColumnDef(id, codeTypes) ?? {
            id,
            group: 'codes' as const,
            labelEn: extractCodeTypeId(id),
            labelAr: extractCodeTypeId(id),
            shortLabelEn: extractCodeTypeId(id),
            shortLabelAr: extractCodeTypeId(id),
            defaultWidth: 108,
            minWidth: 64,
            align: 'left' as const,
          })
        : undefined);
    if (!def || seen.has(id)) continue;
    seen.add(id);

    const maxW = getColumnMaxWidth(id);
    const rawWidth = Number(obj['width']);
    const width = Number.isFinite(rawWidth)
      ? Math.max(40, Math.min(maxW, Math.round(rawWidth)))
      : def.defaultWidth;
    const visible = def.locked ? true : Boolean(obj['visible']);
    const override = clampColumnOverride(obj['override'] as ColumnOverride | undefined, id);
    out.push({ id, visible, width, ...(override ? { override } : {}) });
  }

  for (const def of WBS_COLUMN_DEFS) {
    if (!seen.has(def.id)) {
      out.push({ id: def.id, visible: Boolean(def.locked), width: def.defaultWidth });
    }
  }
  for (const ct of codeTypes) {
    const acId: WbsColumnId = `ac:${ct.id}`;
    const legacyId: WbsColumnId = `code:${ct.id}`;
    if (!seen.has(acId) && !seen.has(legacyId)) {
      out.push({ id: acId, visible: false, width: 108 });
    }
  }

  if (!out.some((c) => c.visible)) {
    return getDefaultColumnConfig();
  }
  return out;
}

export function getVisibleColumns(
  config: WbsColumnState[],
  codeTypes: ActivityCodeType[] = [],
): WbsColumnState[] {
  return config.filter((c) => {
    if (!c.visible) return false;
    if (WBS_COLUMN_MAP[c.id]) return true;
    if (isCodeColumnId(c.id)) {
      return codeTypes.length === 0 || Boolean(getColumnDef(c.id, codeTypes));
    }
    return false;
  });
}

export interface FormattedColumnCell {
  text: string;
  tone: CellTone;
  numericValue?: number;
}

export interface ColumnFormatContext {
  locale: Locale;
  baseCurrency: string;
  defaultCalendarId: string;
  dataDate?: string;
  calendarsById: Map<string, WorkCalendar>;
  calendarEnginesById: Map<string, CalendarEngine>;
  wbsById: Map<string, WBSNode>;
  wbsChildrenByParent: Map<string | null, WBSNode[]>;
  activitiesByWbs: Map<string, Activity[]>;
  activitiesById: Map<string, Activity>;
  baselineByActivityId: Map<string, BaselineActivitySnapshot>;
  scheduledByActivityId: Map<string, ScheduledActivity>;
  predsBySucc: Map<string, string[]>;
  succsByPred: Map<string, string[]>;
  resourcesById: Map<string, Resource>;
  resourcesArray: Resource[];
  assignmentsByActivityId: Map<string, ResourceAssignment[]>;
  stepsByActivityId: Map<string, ActivityStep[]>;
  exchangeRates: ExchangeRate[];
  codeValueById: Map<string, ActivityCodeValue>;
  activityFloatPaths?: Record<string, number>;
  timeDisplayMode?: TimeDisplayMode;
  costBreakdownCache?: Map<string, ReturnType<typeof computeActivityCostBreakdown>>;
  unitsCache?: Map<string, { bLab: number; aLab: number; rLab: number; acLab: number; bNLab: number; aNLab: number; rNLab: number; acNLab: number }>;
  evmCache?: Map<string, { bac: number; pv: number; ev: number; ac: number; sv: number; cv: number; spi: number | null; cpi: number | null; eac: number; etc: number; vac: number; tcpi: number | null }>;
}

export function buildColumnFormatContext(params: {
  locale: Locale;
  baseCurrency: string;
  defaultCalendarId: string;
  dataDate?: string;
  calendars: WorkCalendar[];
  wbsNodes: WBSNode[];
  activities: Activity[];
  dependencies: Dependency[];
  baselineActivities: BaselineActivitySnapshot[];
  activeBaselineId: string | null;
  scheduledActivities: Record<string, ScheduledActivity>;
  resources?: Resource[];
  assignments?: ResourceAssignment[];
  activitySteps?: ActivityStep[];
  exchangeRates?: ExchangeRate[];
  codeValues?: ActivityCodeValue[];
  activityFloatPaths?: Record<string, number>;
  timeDisplayMode?: TimeDisplayMode;
}): ColumnFormatContext {
  const calendarsById = new Map<string, WorkCalendar>();
  const calendarEnginesById = new Map<string, CalendarEngine>();
  for (const c of params.calendars) {
    calendarsById.set(c.id, c);
    calendarEnginesById.set(c.id, new CalendarEngine(c));
  }

  const wbsById = new Map(params.wbsNodes.map((w) => [w.id, w]));
  const wbsChildrenByParent = new Map<string | null, WBSNode[]>();
  for (const w of params.wbsNodes) {
    const list = wbsChildrenByParent.get(w.parentId);
    if (list) list.push(w);
    else wbsChildrenByParent.set(w.parentId, [w]);
  }

  const activitiesByWbs = new Map<string, Activity[]>();
  const activitiesById = new Map<string, Activity>();
  const codeById = new Map<string, string>();
  for (const a of params.activities) {
    activitiesById.set(a.id, a);
    codeById.set(a.id, a.activityCode);
    const list = activitiesByWbs.get(a.wbsId);
    if (list) list.push(a);
    else activitiesByWbs.set(a.wbsId, [a]);
  }

  const baselineByActivityId = new Map<string, BaselineActivitySnapshot>();
  if (params.activeBaselineId) {
    for (const snap of params.baselineActivities) {
      if (snap.baselineId === params.activeBaselineId) {
        baselineByActivityId.set(snap.activityId, snap);
      }
    }
  }

  const predsBySucc = new Map<string, string[]>();
  const succsByPred = new Map<string, string[]>();
  for (const d of params.dependencies) {
    const lagStr = d.lagDays === 0 ? '' : d.lagDays > 0 ? `+${d.lagDays}` : `${d.lagDays}`;
    const suffix = d.type !== 'FS' || lagStr ? `:${d.type}${lagStr}` : '';

    const predCode = codeById.get(d.predecessorId);
    if (predCode) {
      const list = predsBySucc.get(d.successorId);
      const label = `${predCode}${suffix}`;
      if (list) list.push(label);
      else predsBySucc.set(d.successorId, [label]);
    }
    const succCode = codeById.get(d.successorId);
    if (succCode) {
      const list = succsByPred.get(d.predecessorId);
      const label = `${succCode}${suffix}`;
      if (list) list.push(label);
      else succsByPred.set(d.predecessorId, [label]);
    }
  }

  const assignmentsByActivityId = new Map<string, ResourceAssignment[]>();
  for (const asg of params.assignments ?? []) {
    const list = assignmentsByActivityId.get(asg.activityId);
    if (list) list.push(asg);
    else assignmentsByActivityId.set(asg.activityId, [asg]);
  }

  const stepsByActivityId = new Map<string, ActivityStep[]>();
  for (const st of params.activitySteps ?? []) {
    const list = stepsByActivityId.get(st.activityId);
    if (list) list.push(st);
    else stepsByActivityId.set(st.activityId, [st]);
  }

  const resourcesArray = params.resources ?? [];
  return {
    locale: params.locale,
    baseCurrency: params.baseCurrency,
    defaultCalendarId: params.defaultCalendarId,
    dataDate: params.dataDate,
    calendarsById,
    calendarEnginesById,
    wbsById,
    wbsChildrenByParent,
    activitiesByWbs,
    activitiesById,
    baselineByActivityId,
    scheduledByActivityId: new Map(Object.entries(params.scheduledActivities)),
    predsBySucc,
    succsByPred,
    resourcesById: new Map(resourcesArray.map((r) => [r.id, r])),
    resourcesArray,
    assignmentsByActivityId,
    stepsByActivityId,
    exchangeRates: params.exchangeRates ?? [],
    codeValueById: new Map((params.codeValues ?? []).map((v) => [v.id, v])),
    activityFloatPaths: params.activityFloatPaths,
    timeDisplayMode: params.timeDisplayMode,
    costBreakdownCache: new Map(),
    unitsCache: new Map(),
    evmCache: new Map(),
  };
}

function fin(n: number | undefined | null): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

function safeDiv(num: number, den: number): number | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || Math.abs(den) < 1e-9) return null;
  const r = num / den;
  return Number.isFinite(r) ? r : null;
}

function fmtDays(days: number, locale: Locale): string {
  return `${Math.round(fin(days))}${locale === 'ar' ? 'ي' : 'd'}`;
}

function fmtSignedDays(days: number, locale: Locale): string {
  const rounded = Math.round(fin(days));
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded}${locale === 'ar' ? 'ي' : 'd'}`;
}

const INTL_MONEY_FMT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const INTL_UNITS_FMT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

function fmtMoney(amount: number, currency: string): string {
  const rounded = Math.round(fin(amount));
  return `${INTL_MONEY_FMT.format(rounded)} ${currency}`;
}

function fmtSignedMoney(amount: number, currency: string): string {
  const rounded = Math.round(fin(amount));
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${INTL_MONEY_FMT.format(rounded)} ${currency}`;
}

function fmtUnits(u: number): string {
  return INTL_UNITS_FMT.format(fin(u));
}

function getCachedCostBreakdown(act: Activity, ctx: ColumnFormatContext) {
  let cached = ctx.costBreakdownCache?.get(act.id);
  if (cached) return cached;
  cached = computeActivityCostBreakdown(
    act,
    ctx.assignmentsByActivityId.get(act.id) ?? [],
    ctx.resourcesArray,
    ctx.baseCurrency,
    ctx.exchangeRates,
  );
  ctx.costBreakdownCache?.set(act.id, cached);
  return cached;
}

function fmtRatio(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return v.toFixed(2);
}

function getEngineForActivity(act: Activity, ctx: ColumnFormatContext): CalendarEngine | undefined {
  let calId = act.calendarId ?? ctx.defaultCalendarId;
  if (getActivityP6Type(act) === 'TT_Rsrc') {
    const primResId = act.primaryResourceId ?? ctx.assignmentsByActivityId.get(act.id)?.[0]?.resourceId;
    const primRes = primResId ? ctx.resourcesById.get(primResId) : undefined;
    if (primRes?.calendarId && ctx.calendarEnginesById.has(primRes.calendarId)) {
      calId = primRes.calendarId;
    }
  }
  return (
    ctx.calendarEnginesById.get(calId) ??
    ctx.calendarEnginesById.get(ctx.defaultCalendarId) ??
    ctx.calendarEnginesById.values().next().value
  );
}

function computeActivityUnits(actId: string, ctx: ColumnFormatContext): {
  bLab: number;
  aLab: number;
  rLab: number;
  acLab: number;
  bNLab: number;
  aNLab: number;
  rNLab: number;
  acNLab: number;
} {
  const cached = ctx.unitsCache?.get(actId);
  if (cached) return cached;
  let bLab = 0, aLab = 0, rLab = 0;
  let bNLab = 0, aNLab = 0, rNLab = 0;
  for (const asg of ctx.assignmentsByActivityId.get(actId) ?? []) {
    const res = ctx.resourcesById.get(asg.resourceId);
    const p = Math.max(0, fin(asg.plannedUnits));
    const a = Math.max(0, fin(asg.actualUnits));
    const r = Math.max(0, fin(asg.remainingUnits));
    if (res?.type === 'labor') {
      bLab += p; aLab += a; rLab += r;
    } else {
      bNLab += p; aNLab += a; rNLab += r;
    }
  }
  const result = {
    bLab, aLab, rLab, acLab: aLab + rLab,
    bNLab, aNLab, rNLab, acNLab: aNLab + rNLab,
  };
  ctx.unitsCache?.set(actId, result);
  return result;
}

function computeActivityEvmNumbers(
  act: Activity,
  scheduled: ScheduledActivity | undefined,
  ctx: ColumnFormatContext,
): {
  bac: number; pv: number; ev: number; ac: number;
  sv: number; cv: number; spi: number | null; cpi: number | null;
  eac: number; etc: number; vac: number; tcpi: number | null;
} {
  const cached = ctx.evmCache?.get(act.id);
  if (cached) return cached;
  const bl = ctx.baselineByActivityId.get(act.id);
  const bac = fin(bl?.plannedCostBase ?? scheduled?.plannedCostBase ?? 0);
  const ac = fin(scheduled?.actualCostBase ?? 0);
  const pcts = computeActivityPercentCompletes(act, {
    assignments: ctx.assignmentsByActivityId.get(act.id),
    steps: ctx.stepsByActivityId.get(act.id),
  });
  const pct = Math.min(100, Math.max(0, fin(pcts.activityPct))) / 100;
  const ev = bac * pct;

  // Approximate linear PV fraction up to dataDate (finite-safe)
  let pv = 0;
  if (bac > 0) {
    const startISO = bl?.startDate ?? scheduled?.earlyStart;
    const finISO = bl?.finishDate ?? scheduled?.earlyFinish;
    if (startISO && finISO && ctx.dataDate) {
      try {
        const sE = parseISODate(startISO);
        const fE = parseISODate(finISO);
        const dE = parseISODate(ctx.dataDate);
        if (dE >= fE) pv = bac;
        else if (dE <= sE) pv = 0;
        else pv = bac * ((dE - sE) / Math.max(1, fE - sE));
      } catch {
        pv = 0;
      }
    }
  }
  const sv = ev - pv;
  const cv = ev - ac;
  const spi = safeDiv(ev, pv);
  const cpi = safeDiv(ev, ac);
  const eac = cpi !== null && cpi > 0 ? bac / cpi : ac + Math.max(0, bac - ev);
  const etc = Math.max(0, eac - ac);
  const vac = bac - eac;
  const tcpi = safeDiv(bac - ev, bac - ac);
  const result = { bac, pv, ev, ac, sv, cv, spi, cpi, eac, etc, vac, tcpi };
  ctx.evmCache?.set(act.id, result);
  return result;
}

function collectDescendantActivityIds(wbsId: string, ctx: ColumnFormatContext): string[] {
  const ids: string[] = [];
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    for (const a of ctx.activitiesByWbs.get(id) ?? []) ids.push(a.id);
    for (const child of ctx.wbsChildrenByParent.get(id) ?? []) visit(child.id);
  };
  visit(wbsId);
  return ids;
}

/**
 * Pure cell value formatter for an Activity row.
 */
export function formatActivityCell(
  colId: WbsColumnId,
  act: Activity,
  scheduled: ScheduledActivity | undefined,
  ctx: ColumnFormatContext,
): FormattedColumnCell {
  const isAr = ctx.locale === 'ar';
  const isCrit = scheduled?.isCritical ?? false;
  const bl = ctx.baselineByActivityId.get(act.id);
  const eng = getEngineForActivity(act, ctx);
  const currentStart = act.actualStart ?? scheduled?.earlyStart;
  const currentFinish = act.actualFinish ?? scheduled?.earlyFinish;

  if (isCodeColumnId(colId)) {
    const typeId = extractCodeTypeId(colId);
    const valId = act.codeValues?.[typeId];
    const cv = valId ? ctx.codeValueById.get(valId) : undefined;
    if (!cv) return { text: '—', tone: 'muted' };
    return { text: `${cv.code} — ${isAr ? cv.nameAr : cv.name}`, tone: 'neutral' };
  }

  switch (colId) {
    case 'activityCode':
      return { text: act.activityCode, tone: isCrit ? 'critical' : 'neutral' };
    case 'name':
      return { text: isAr ? act.nameAr : act.name, tone: 'neutral' };
    case 'wbsCode':
      return { text: ctx.wbsById.get(act.wbsId)?.code ?? '—', tone: 'muted' };
    case 'wbsName': {
      const w = ctx.wbsById.get(act.wbsId);
      return { text: w ? (isAr ? w.nameAr : w.name) : '—', tone: 'muted' };
    }
    case 'activityType':
      return { text: getActivityTypeShortLabel(getActivityP6Type(act), ctx.locale), tone: 'muted' };
    case 'durationType':
      return { text: getDurationTypeShortLabel(getActivityDurationType(act), ctx.locale), tone: 'muted' };
    case 'percentCompleteType': {
      const pt = normalizePercentCompleteType(act.percentCompleteType);
      const text =
        pt === 'CP_Drtn' ? (isAr ? 'المدة' : 'Duration')
        : pt === 'CP_Units' ? (isAr ? 'الوحدات' : 'Units')
        : (isAr ? 'فعلي' : 'Physical');
      return { text, tone: 'muted' };
    }
    case 'calendar': {
      const calId = act.calendarId ?? ctx.defaultCalendarId;
      const cal = ctx.calendarsById.get(calId);
      return { text: cal ? (isAr ? cal.nameAr : cal.name) : '—', tone: 'muted' };
    }
    case 'primaryResource': {
      const rId = act.primaryResourceId ?? ctx.assignmentsByActivityId.get(act.id)?.[0]?.resourceId;
      const res = rId ? ctx.resourcesById.get(rId) : undefined;
      return { text: res ? (isAr ? res.nameAr : res.name) : '—', tone: 'muted' };
    }
    case 'activityCount':
      return { text: '1', tone: 'muted', numericValue: 1 };
    case 'duration': {
      const isDerived = isSummaryOrEffortActivity(act);
      const displayDur = isDerived ? (scheduled?.derivedDurationDays ?? act.durationDays) : act.durationDays;
      return { text: fmtDays(displayDur, ctx.locale), tone: isDerived ? 'muted' : 'neutral', numericValue: displayDur };
    }
    case 'actualDuration': {
      const d = computeActivityDurationSummary(act, { calendarEngine: eng, dataDate: ctx.dataDate });
      return { text: fmtDays(d.actual, ctx.locale), tone: 'neutral', numericValue: d.actual };
    }
    case 'remainingDuration': {
      const d = computeActivityDurationSummary(act, { calendarEngine: eng, dataDate: ctx.dataDate });
      return { text: fmtDays(d.remaining, ctx.locale), tone: 'neutral', numericValue: d.remaining };
    }
    case 'atCompleteDuration': {
      const d = computeActivityDurationSummary(act, { calendarEngine: eng, dataDate: ctx.dataDate });
      return { text: fmtDays(d.atComplete, ctx.locale), tone: 'neutral', numericValue: d.atComplete };
    }
    case 'durationVariance': {
      if (!bl) return { text: '—', tone: 'muted' };
      const delta = act.durationDays - bl.durationDays;
      return { text: fmtSignedDays(delta, ctx.locale), tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral', numericValue: delta };
    }
    case 'start':
      return { text: formatDateWithTime(currentStart, 'start', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'neutral' };
    case 'finish':
      return { text: formatDateWithTime(currentFinish, 'finish', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'neutral' };
    case 'earlyStart':
      return { text: formatDateWithTime(scheduled?.earlyStart, 'start', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'neutral' };
    case 'earlyFinish':
      return { text: formatDateWithTime(scheduled?.earlyFinish, 'finish', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'neutral' };
    case 'lateStart':
      return { text: formatDateWithTime(scheduled?.lateStart, 'start', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'muted' };
    case 'lateFinish':
      return { text: formatDateWithTime(scheduled?.lateFinish, 'finish', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'muted' };
    case 'actualStart':
      return { text: formatDateWithTime(act.actualStart, 'start', ctx.timeDisplayMode ?? 'hidden', eng), tone: act.actualStart ? 'positive' : 'muted' };
    case 'actualFinish':
      return { text: formatDateWithTime(act.actualFinish, 'finish', ctx.timeDisplayMode ?? 'hidden', eng), tone: act.actualFinish ? 'positive' : 'muted' };
    case 'baselineStart':
      return { text: formatDateWithTime(bl?.startDate, 'start', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'muted' };
    case 'baselineFinish':
      return { text: formatDateWithTime(bl?.finishDate, 'finish', ctx.timeDisplayMode ?? 'hidden', eng), tone: 'muted' };
    case 'expectedFinish':
      return { text: act.expectedFinish || '—', tone: act.expectedFinish ? 'neutral' : 'muted' };
    case 'suspendDate':
      return { text: act.suspendDate || '—', tone: act.suspendDate ? 'negative' : 'muted' };
    case 'resumeDate':
      return { text: act.resumeDate || '—', tone: act.resumeDate ? 'positive' : 'muted' };
    case 'constraintDate':
      return { text: act.constraintDate || '—', tone: act.constraintDate ? 'neutral' : 'muted' };
    case 'secondaryConstraintDate':
      return { text: act.secondaryConstraintDate || '—', tone: act.secondaryConstraintDate ? 'neutral' : 'muted' };
    case 'startVariance': {
      if (!bl || !currentStart) return { text: '—', tone: 'muted' };
      const blEpoch = parseISODate(bl.startDate);
      const curEpoch = parseISODate(currentStart);
      const delta = eng ? eng.workingDaysDelta(blEpoch, curEpoch) : curEpoch - blEpoch;
      return { text: fmtSignedDays(delta, ctx.locale), tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral', numericValue: delta };
    }
    case 'finishVariance': {
      if (!bl || !currentFinish) return { text: '—', tone: 'muted' };
      const blEpoch = parseISODate(bl.finishDate);
      const curEpoch = parseISODate(currentFinish);
      const delta = eng ? eng.workingDaysDelta(blEpoch, curEpoch) : curEpoch - blEpoch;
      return { text: fmtSignedDays(delta, ctx.locale), tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral', numericValue: delta };
    }
    case 'totalFloat': {
      const tf = scheduled?.totalFloat ?? 0;
      return { text: String(tf), tone: isCrit ? 'critical' : 'muted', numericValue: tf };
    }
    case 'freeFloat': {
      const ff = scheduled?.freeFloat ?? 0;
      return { text: String(ff), tone: 'muted', numericValue: ff };
    }
    case 'floatPath': {
      const pathNum = ctx.activityFloatPaths?.[act.id];
      return { text: pathNum ? `P${pathNum}` : '—', tone: pathNum === 1 ? 'critical' : pathNum ? 'neutral' : 'muted', numericValue: pathNum };
    }
    case 'status': {
      const p6T = getActivityP6Type(act);
      if (isMilestoneType(p6T)) {
        return getMilestoneEffectiveDate(act)
          ? { text: isAr ? 'مكتمل' : 'Completed', tone: 'positive' }
          : { text: isAr ? 'لم يبدأ' : 'Not Started', tone: 'muted' };
      }
      if (act.actualFinish) return { text: isAr ? 'مكتمل' : 'Completed', tone: 'positive' };
      if (act.actualStart) return { text: isAr ? 'قيد التنفيذ' : 'In Progress', tone: 'neutral' };
      return { text: isAr ? 'لم يبدأ' : 'Not Started', tone: 'muted' };
    }
    case 'critical':
      return { text: isCrit ? (isAr ? 'نعم' : 'Yes') : isAr ? 'لا' : 'No', tone: isCrit ? 'critical' : 'muted' };
    case 'physicalPercent': {
      const pcts = computeActivityPercentCompletes(act, {
        assignments: ctx.assignmentsByActivityId.get(act.id),
        steps: ctx.stepsByActivityId.get(act.id),
      });
      const v = Number(pcts.physicalPct.toFixed(1));
      return { text: `${v}%`, tone: 'neutral', numericValue: pcts.physicalPct };
    }
    case 'durationPercent': {
      const pcts = computeActivityPercentCompletes(act, {
        assignments: ctx.assignmentsByActivityId.get(act.id),
        steps: ctx.stepsByActivityId.get(act.id),
      });
      const v = Number(pcts.durationPct.toFixed(1));
      return { text: `${v}%`, tone: 'neutral', numericValue: pcts.durationPct };
    }
    case 'performancePercent': {
      const pcts = computeActivityPercentCompletes(act, {
        assignments: ctx.assignmentsByActivityId.get(act.id),
        steps: ctx.stepsByActivityId.get(act.id),
      });
      const v = Number(pcts.activityPct.toFixed(1));
      return { text: `${v}%`, tone: 'neutral', numericValue: pcts.activityPct };
    }
    case 'unitsPercent': {
      const pcts = computeActivityPercentCompletes(act, {
        assignments: ctx.assignmentsByActivityId.get(act.id),
        steps: ctx.stepsByActivityId.get(act.id),
      });
      const v = Number(pcts.unitsPct.toFixed(1));
      return { text: `${v}%`, tone: 'neutral', numericValue: pcts.unitsPct };
    }
    case 'priority':
      return { text: String(act.priority ?? 0), tone: (act.priority ?? 0) > 0 ? 'positive' : 'muted', numericValue: act.priority ?? 0 };
    case 'constraint': {
      const norm = normalizeConstraintType(act.constraintType);
      if (norm === 'NONE') return { text: '—', tone: 'muted' };
      const lbl = getConstraintShortLabel(norm, ctx.locale);
      return { text: act.constraintDate ? `${lbl} ${act.constraintDate}` : lbl, tone: isHardConstraint(norm) ? 'critical' : 'neutral' };
    }
    case 'secondaryConstraint': {
      const norm = normalizeConstraintType(act.secondaryConstraintType);
      if (norm === 'NONE') return { text: '—', tone: 'muted' };
      const lbl = getConstraintShortLabel(norm, ctx.locale);
      return { text: act.secondaryConstraintDate ? `${lbl} ${act.secondaryConstraintDate}` : lbl, tone: isHardConstraint(norm) ? 'critical' : 'neutral' };
    }
    // Costs
    case 'budgetedLaborCost':
    case 'budgetedEquipmentCost':
    case 'budgetedMaterialCost':
    case 'budgetedExpenseCost': {
      const bd = getCachedCostBreakdown(act, ctx);
      const val =
        colId === 'budgetedLaborCost' ? bd.labor.budgeted
        : colId === 'budgetedEquipmentCost' ? bd.equipment.budgeted
        : colId === 'budgetedMaterialCost' ? bd.material.budgeted
        : bd.expenses.budgeted;
      return { text: fmtMoney(val, ctx.baseCurrency), tone: 'neutral', numericValue: val };
    }
    case 'budgetedCost': {
      const val = fin(scheduled?.plannedCostBase);
      return { text: fmtMoney(val, ctx.baseCurrency), tone: 'neutral', numericValue: val };
    }
    case 'actualCost': {
      const val = fin(scheduled?.actualCostBase);
      return { text: fmtMoney(val, ctx.baseCurrency), tone: 'neutral', numericValue: val };
    }
    case 'remainingCost': {
      const val = fin(scheduled?.remainingCostBase);
      return { text: fmtMoney(val, ctx.baseCurrency), tone: 'neutral', numericValue: val };
    }
    case 'atCompleteCost': {
      const val = fin(scheduled?.actualCostBase) + fin(scheduled?.remainingCostBase);
      return { text: fmtMoney(val, ctx.baseCurrency), tone: 'neutral', numericValue: val };
    }
    case 'costVariance': {
      if (!bl || !scheduled) return { text: '—', tone: 'muted' };
      const cv = fin(bl.plannedCostBase) - fin(scheduled.plannedCostBase);
      return { text: fmtSignedMoney(cv, ctx.baseCurrency), tone: cv < 0 ? 'negative' : cv > 0 ? 'positive' : 'neutral', numericValue: cv };
    }
    // Units
    case 'budgetedLaborUnits': { const v = computeActivityUnits(act.id, ctx).bLab; return { text: fmtUnits(v), tone: 'neutral', numericValue: v }; }
    case 'actualLaborUnits': { const v = computeActivityUnits(act.id, ctx).aLab; return { text: fmtUnits(v), tone: 'neutral', numericValue: v }; }
    case 'remainingLaborUnits': { const v = computeActivityUnits(act.id, ctx).rLab; return { text: fmtUnits(v), tone: 'neutral', numericValue: v }; }
    case 'atCompleteLaborUnits': { const v = computeActivityUnits(act.id, ctx).acLab; return { text: fmtUnits(v), tone: 'neutral', numericValue: v }; }
    case 'budgetedNonlaborUnits': { const v = computeActivityUnits(act.id, ctx).bNLab; return { text: fmtUnits(v), tone: 'neutral', numericValue: v }; }
    case 'actualNonlaborUnits': { const v = computeActivityUnits(act.id, ctx).aNLab; return { text: fmtUnits(v), tone: 'neutral', numericValue: v }; }
    case 'remainingNonlaborUnits': { const v = computeActivityUnits(act.id, ctx).rNLab; return { text: fmtUnits(v), tone: 'neutral', numericValue: v }; }
    case 'atCompleteNonlaborUnits': { const v = computeActivityUnits(act.id, ctx).acNLab; return { text: fmtUnits(v), tone: 'neutral', numericValue: v }; }
    // Earned Value
    case 'evmPv': { const v = computeActivityEvmNumbers(act, scheduled, ctx).pv; return { text: fmtMoney(v, ctx.baseCurrency), tone: 'neutral', numericValue: v }; }
    case 'evmEv': { const v = computeActivityEvmNumbers(act, scheduled, ctx).ev; return { text: fmtMoney(v, ctx.baseCurrency), tone: 'neutral', numericValue: v }; }
    case 'evmAc': { const v = computeActivityEvmNumbers(act, scheduled, ctx).ac; return { text: fmtMoney(v, ctx.baseCurrency), tone: 'neutral', numericValue: v }; }
    case 'evmSv': { const v = computeActivityEvmNumbers(act, scheduled, ctx).sv; return { text: fmtSignedMoney(v, ctx.baseCurrency), tone: v < 0 ? 'negative' : v > 0 ? 'positive' : 'neutral', numericValue: v }; }
    case 'evmCv': { const v = computeActivityEvmNumbers(act, scheduled, ctx).cv; return { text: fmtSignedMoney(v, ctx.baseCurrency), tone: v < 0 ? 'negative' : v > 0 ? 'positive' : 'neutral', numericValue: v }; }
    case 'evmSpi': { const v = computeActivityEvmNumbers(act, scheduled, ctx).spi; return { text: fmtRatio(v), tone: v !== null && v < 0.95 ? 'negative' : v !== null && v >= 1 ? 'positive' : 'muted', numericValue: v ?? undefined }; }
    case 'evmCpi': { const v = computeActivityEvmNumbers(act, scheduled, ctx).cpi; return { text: fmtRatio(v), tone: v !== null && v < 0.95 ? 'negative' : v !== null && v >= 1 ? 'positive' : 'muted', numericValue: v ?? undefined }; }
    case 'evmBac': { const v = computeActivityEvmNumbers(act, scheduled, ctx).bac; return { text: fmtMoney(v, ctx.baseCurrency), tone: 'neutral', numericValue: v }; }
    case 'evmEac': { const v = computeActivityEvmNumbers(act, scheduled, ctx).eac; return { text: fmtMoney(v, ctx.baseCurrency), tone: 'neutral', numericValue: v }; }
    case 'evmEtc': { const v = computeActivityEvmNumbers(act, scheduled, ctx).etc; return { text: fmtMoney(v, ctx.baseCurrency), tone: 'neutral', numericValue: v }; }
    case 'evmVac': { const v = computeActivityEvmNumbers(act, scheduled, ctx).vac; return { text: fmtSignedMoney(v, ctx.baseCurrency), tone: v < 0 ? 'negative' : v > 0 ? 'positive' : 'neutral', numericValue: v }; }
    case 'evmTcpi': { const v = computeActivityEvmNumbers(act, scheduled, ctx).tcpi; return { text: fmtRatio(v), tone: 'neutral', numericValue: v ?? undefined }; }
    // Lists
    case 'predecessors': {
      const preds = ctx.predsBySucc.get(act.id)?.join(', ') ?? '';
      return { text: preds || '—', tone: 'muted' };
    }
    case 'successors': {
      const succs = ctx.succsByPred.get(act.id)?.join(', ') ?? '';
      return { text: succs || '—', tone: 'muted' };
    }
    case 'resourcesList': {
      const names = (ctx.assignmentsByActivityId.get(act.id) ?? [])
        .map((a) => {
          const r = ctx.resourcesById.get(a.resourceId);
          return r ? (isAr ? r.nameAr : r.name) : '';
        })
        .filter(Boolean);
      return { text: names.length > 0 ? names.join(', ') : '—', tone: 'muted' };
    }
    case 'expensesCount': {
      const cnt = act.expenses?.length ?? 0;
      return { text: String(cnt), tone: cnt > 0 ? 'neutral' : 'muted', numericValue: cnt };
    }
    // Activity Steps
    case 'stepsPercent': {
      const sts = ctx.stepsByActivityId.get(act.id) ?? [];
      if (sts.length === 0) return { text: '—', tone: 'muted' };
      const pct = Math.round(computePhysicalPercentFromSteps(sts));
      return { text: `${pct}%`, tone: 'neutral', numericValue: pct };
    }
    case 'stepsCount': {
      const cnt = ctx.stepsByActivityId.get(act.id)?.length ?? 0;
      return { text: String(cnt), tone: cnt > 0 ? 'neutral' : 'muted', numericValue: cnt };
    }
    default:
      return { text: '—', tone: 'muted' };
  }
}

function formatSummaryRollupCell(
  colId: WbsColumnId,
  codeText: string,
  nameText: string,
  rollup: WBSRollup | undefined,
  bl: { minStart?: string | null; maxFinish?: string | null; plannedSum: number } | null,
  descendantIds: string[],
  ctx: ColumnFormatContext,
): FormattedColumnCell {
  const isAr = ctx.locale === 'ar';
  const defaultEng =
    ctx.calendarEnginesById.get(ctx.defaultCalendarId) ??
    ctx.calendarEnginesById.values().next().value;
  const fmtDate = (iso: string | null | undefined, kind: 'start' | 'finish') =>
    formatDateWithTime(iso, kind, ctx.timeDisplayMode ?? 'hidden', defaultEng);

  const summaryStart = rollup?.actualStart ?? rollup?.earlyStart;
  const summaryFinish =
    rollup?.status === 'completed'
      ? (rollup?.actualFinish ?? rollup?.earlyFinish)
      : rollup?.earlyFinish;

  switch (colId) {
    case 'activityCode':
    case 'wbsCode':
      return { text: codeText, tone: 'neutral' };
    case 'name':
    case 'wbsName':
      return { text: nameText, tone: 'neutral' };
    case 'activityCount': {
      const cnt = rollup?.activityCount ?? descendantIds.length;
      return { text: String(cnt), tone: 'neutral', numericValue: cnt };
    }
    case 'duration':
      return { text: fmtDays(rollup?.durationDays ?? 0, ctx.locale), tone: 'neutral' };
    case 'actualDuration': {
      const ad =
        rollup?.actualDurationDays !== undefined
          ? rollup.actualDurationDays
          : Math.round(((rollup?.durationDays ?? 0) * (rollup?.durationPercentComplete ?? 0)) / 100);
      return { text: fmtDays(ad, ctx.locale), tone: 'neutral', numericValue: ad };
    }
    case 'remainingDuration': {
      const rd =
        rollup?.remainingDurationDays !== undefined
          ? rollup.remainingDurationDays
          : Math.max(0, (rollup?.durationDays ?? 0) - Math.round(((rollup?.durationDays ?? 0) * (rollup?.durationPercentComplete ?? 0)) / 100));
      return { text: fmtDays(rd, ctx.locale), tone: 'neutral', numericValue: rd };
    }
    case 'atCompleteDuration': {
      const ad = rollup?.actualDurationDays ?? 0;
      const rd = rollup?.remainingDurationDays ?? 0;
      return { text: fmtDays(ad + rd || (rollup?.durationDays ?? 0), ctx.locale), tone: 'neutral' };
    }
    case 'start':
      return { text: fmtDate(summaryStart, 'start'), tone: 'neutral' };
    case 'finish':
      return { text: fmtDate(summaryFinish, 'finish'), tone: 'neutral' };
    case 'earlyStart':
      return { text: fmtDate(rollup?.earlyStart, 'start'), tone: 'neutral' };
    case 'earlyFinish':
      return { text: fmtDate(rollup?.earlyFinish, 'finish'), tone: 'neutral' };
    case 'lateStart':
      return { text: fmtDate(rollup?.lateStart, 'start'), tone: 'muted' };
    case 'lateFinish':
      return { text: fmtDate(rollup?.lateFinish, 'finish'), tone: 'muted' };
    case 'actualStart':
      return { text: fmtDate(rollup?.actualStart, 'start'), tone: rollup?.actualStart ? 'positive' : 'muted' };
    case 'actualFinish':
      return { text: fmtDate(rollup?.actualFinish, 'finish'), tone: rollup?.actualFinish ? 'positive' : 'muted' };
    case 'baselineStart':
      return { text: fmtDate(bl?.minStart, 'start'), tone: 'muted' };
    case 'baselineFinish':
      return { text: fmtDate(bl?.maxFinish, 'finish'), tone: 'muted' };
    case 'startVariance': {
      if (!bl?.minStart || !summaryStart) return { text: '—', tone: 'muted' };
      const blE = parseISODate(bl.minStart);
      const curE = parseISODate(summaryStart);
      const delta = defaultEng ? defaultEng.workingDaysDelta(blE, curE) : curE - blE;
      return { text: fmtSignedDays(delta, ctx.locale), tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral', numericValue: delta };
    }
    case 'finishVariance': {
      if (!bl?.maxFinish || !summaryFinish) return { text: '—', tone: 'muted' };
      const blE = parseISODate(bl.maxFinish);
      const curE = parseISODate(summaryFinish);
      const delta = defaultEng ? defaultEng.workingDaysDelta(blE, curE) : curE - blE;
      return { text: fmtSignedDays(delta, ctx.locale), tone: delta > 0 ? 'negative' : delta < 0 ? 'positive' : 'neutral', numericValue: delta };
    }
    case 'status': {
      const st = rollup?.status ?? 'not_started';
      if (st === 'completed') return { text: isAr ? 'مكتمل' : 'Completed', tone: 'positive' };
      if (st === 'in_progress') return { text: isAr ? 'قيد التنفيذ' : 'In Progress', tone: 'neutral' };
      return { text: isAr ? 'لم يبدأ' : 'Not Started', tone: 'muted' };
    }
    case 'totalFloat':
      return { text: String(rollup?.totalFloat ?? 0), tone: rollup?.isCritical ? 'critical' : 'muted' };
    case 'freeFloat':
      return { text: rollup?.freeFloat !== undefined ? String(rollup.freeFloat) : '—', tone: 'muted' };
    case 'critical':
      return { text: rollup?.isCritical ? (isAr ? 'نعم' : 'Yes') : isAr ? 'لا' : 'No', tone: rollup?.isCritical ? 'critical' : 'muted' };
    case 'physicalPercent':
    case 'performancePercent':
      return { text: `${Math.round(fin(rollup?.physicalPercentComplete))}%`, tone: 'neutral' };
    case 'durationPercent':
      return { text: `${Math.round(fin(rollup?.durationPercentComplete))}%`, tone: 'neutral' };
    case 'unitsPercent': {
      let totA = 0;
      let totAC = 0;
      let totB = 0;
      for (const id of descendantIds) {
        const u = computeActivityUnits(id, ctx);
        totA += u.aLab + u.aNLab;
        totAC += u.acLab + u.acNLab;
        totB += u.bLab + u.bNLab;
      }
      const denom = totAC > 0 ? totAC : totB;
      const pct = denom > 0 ? Math.min(100, Math.round((totA / denom) * 100)) : 0;
      return { text: `${pct}%`, tone: 'neutral', numericValue: pct };
    }
    case 'budgetedCost':
      return { text: fmtMoney(rollup?.plannedCostBase ?? 0, ctx.baseCurrency), tone: 'neutral' };
    case 'actualCost':
      return { text: fmtMoney(rollup?.actualCostBase ?? 0, ctx.baseCurrency), tone: 'neutral' };
    case 'remainingCost':
      return { text: fmtMoney(rollup?.remainingCostBase ?? 0, ctx.baseCurrency), tone: 'neutral' };
    case 'atCompleteCost':
      return { text: fmtMoney(fin(rollup?.actualCostBase) + fin(rollup?.remainingCostBase), ctx.baseCurrency), tone: 'neutral' };
    case 'costVariance': {
      if (!bl || !rollup) return { text: '—', tone: 'muted' };
      const cv = bl.plannedSum - rollup.plannedCostBase;
      return { text: fmtSignedMoney(cv, ctx.baseCurrency), tone: cv < 0 ? 'negative' : cv > 0 ? 'positive' : 'neutral' };
    }
    case 'budgetedLaborUnits':
    case 'actualLaborUnits':
    case 'remainingLaborUnits':
    case 'atCompleteLaborUnits':
    case 'budgetedNonlaborUnits':
    case 'actualNonlaborUnits':
    case 'remainingNonlaborUnits':
    case 'atCompleteNonlaborUnits': {
      let sum = 0;
      for (const id of descendantIds) {
        const u = computeActivityUnits(id, ctx);
        sum +=
          colId === 'budgetedLaborUnits' ? u.bLab
          : colId === 'actualLaborUnits' ? u.aLab
          : colId === 'remainingLaborUnits' ? u.rLab
          : colId === 'atCompleteLaborUnits' ? u.acLab
          : colId === 'budgetedNonlaborUnits' ? u.bNLab
          : colId === 'actualNonlaborUnits' ? u.aNLab
          : colId === 'remainingNonlaborUnits' ? u.rNLab
          : u.acNLab;
      }
      return { text: fmtUnits(sum), tone: 'neutral', numericValue: sum };
    }
    case 'evmPv':
    case 'evmEv':
    case 'evmAc':
    case 'evmSv':
    case 'evmCv':
    case 'evmBac':
    case 'evmEac':
    case 'evmEtc':
    case 'evmVac':
    case 'evmSpi':
    case 'evmCpi':
    case 'evmTcpi': {
      let bac = 0, pv = 0, ev = 0, ac = 0;
      for (const id of descendantIds) {
        const act = ctx.activitiesById.get(id);
        if (!act) continue;
        const m = computeActivityEvmNumbers(act, ctx.scheduledByActivityId.get(id), ctx);
        bac += m.bac; pv += m.pv; ev += m.ev; ac += m.ac;
      }
      const sv = ev - pv;
      const cv = ev - ac;
      const spi = safeDiv(ev, pv);
      const cpi = safeDiv(ev, ac);
      const eac = cpi !== null && cpi > 0 ? bac / cpi : ac + Math.max(0, bac - ev);
      const etc = Math.max(0, eac - ac);
      const vac = bac - eac;
      const tcpi = safeDiv(bac - ev, bac - ac);
      if (colId === 'evmSpi') return { text: fmtRatio(spi), tone: spi !== null && spi < 0.95 ? 'negative' : 'neutral' };
      if (colId === 'evmCpi') return { text: fmtRatio(cpi), tone: cpi !== null && cpi < 0.95 ? 'negative' : 'neutral' };
      if (colId === 'evmTcpi') return { text: fmtRatio(tcpi), tone: 'neutral' };
      const val =
        colId === 'evmPv' ? pv
        : colId === 'evmEv' ? ev
        : colId === 'evmAc' ? ac
        : colId === 'evmSv' ? sv
        : colId === 'evmCv' ? cv
        : colId === 'evmBac' ? bac
        : colId === 'evmEac' ? eac
        : colId === 'evmEtc' ? etc
        : vac;
      const isSigned = colId === 'evmSv' || colId === 'evmCv' || colId === 'evmVac';
      return {
        text: isSigned ? fmtSignedMoney(val, ctx.baseCurrency) : fmtMoney(val, ctx.baseCurrency),
        tone: isSigned ? (val < 0 ? 'negative' : val > 0 ? 'positive' : 'neutral') : 'neutral',
        numericValue: val,
      };
    }
    case 'budgetedLaborCost':
    case 'budgetedEquipmentCost':
    case 'budgetedMaterialCost':
    case 'budgetedExpenseCost': {
      let sum = 0;
      for (const id of descendantIds) {
        const act = ctx.activitiesById.get(id);
        if (!act) continue;
        const bd = getCachedCostBreakdown(act, ctx);
        sum +=
          colId === 'budgetedLaborCost' ? bd.labor.budgeted
          : colId === 'budgetedEquipmentCost' ? bd.equipment.budgeted
          : colId === 'budgetedMaterialCost' ? bd.material.budgeted
          : bd.expenses.budgeted;
      }
      return { text: fmtMoney(sum, ctx.baseCurrency), tone: 'neutral', numericValue: sum };
    }
    case 'expensesCount': {
      let cnt = 0;
      for (const id of descendantIds) cnt += ctx.activitiesById.get(id)?.expenses?.length ?? 0;
      return { text: String(cnt), tone: 'muted', numericValue: cnt };
    }
    case 'stepsCount': {
      let cnt = 0;
      for (const id of descendantIds) cnt += ctx.stepsByActivityId.get(id)?.length ?? 0;
      return { text: String(cnt), tone: 'muted', numericValue: cnt };
    }
    default:
      return { text: '—', tone: 'muted' };
  }
}

export function formatWbsCell(
  colId: WbsColumnId,
  wbs: WBSNode,
  rollup: WBSRollup | undefined,
  ctx: ColumnFormatContext,
): FormattedColumnCell {
  const isAr = ctx.locale === 'ar';
  const descIds = collectDescendantActivityIds(wbs.id, ctx);
  let bl: { minStart?: string | null; maxFinish?: string | null; plannedSum: number } | null = null;
  if (
    colId === 'baselineStart' ||
    colId === 'baselineFinish' ||
    colId === 'startVariance' ||
    colId === 'finishVariance' ||
    colId === 'durationVariance' ||
    colId === 'costVariance'
  ) {
    let minStart: string | undefined;
    let maxFinish: string | undefined;
    let plannedSum = 0;
    let hasAny = false;
    for (const id of descIds) {
      const b = ctx.baselineByActivityId.get(id);
      if (!b) continue;
      hasAny = true;
      if (!minStart || b.startDate < minStart) minStart = b.startDate;
      if (!maxFinish || b.finishDate > maxFinish) maxFinish = b.finishDate;
      plannedSum += b.plannedCostBase;
    }
    bl = hasAny ? { minStart, maxFinish, plannedSum } : null;
  }
  return formatSummaryRollupCell(colId, wbs.code, isAr ? wbs.nameAr : wbs.name, rollup, bl, descIds, ctx);
}

export function formatGroupCell(
  colId: WbsColumnId,
  label: string,
  rollup: WBSRollup,
  ctx: ColumnFormatContext,
): FormattedColumnCell {
  const bl =
    rollup.baselineStart || rollup.baselineFinish
      ? {
          minStart: rollup.baselineStart ?? null,
          maxFinish: rollup.baselineFinish ?? null,
          plannedSum: rollup.baselineCostBase ?? 0,
        }
      : null;
  return formatSummaryRollupCell(colId, '', label, rollup, bl, [], ctx);
}
