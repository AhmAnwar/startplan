/**
 * Pure Primavera P6-style Global Change Engine (`IF → THEN → ELSE`).
 *
 * Supports:
 * - Target Scope: 'activities' | 'assignments'
 * - Combinator: 'AND' | 'OR'
 * - Operators: eq, neq, contains, gt, gte, lt, lte, empty, not_empty
 * - Actions: set_value, math (add/subtract/multiply/divide), copy_field, clear, prefix_suffix
 * - Non-destructive preview returning exact Before/After diff table + warnings/errors
 * - Pure apply returning mutated cloned arrays ready for store commit (with single Undo snapshot)
 *
 * Zero React/Dexie/DOM imports.
 */

import type {
  Activity,
  ConstraintType,
  ResourceAssignment,
  ResourceCurveId,
} from '@/types/domain';
import type { ActivityCodeValue } from '@/types/codes';
import type { ScheduleResult } from '@/types/schedule';

export type GlobalChangeScope = 'activities' | 'assignments';

export type GlobalChangeOperator =
  | 'eq'
  | 'neq'
  | 'contains'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'empty'
  | 'not_empty';

export type GlobalChangeMathOp = 'add' | 'subtract' | 'multiply' | 'divide';

export interface GlobalChangeCondition {
  id: string;
  field: string;
  operator: GlobalChangeOperator;
  value: string;
}

export type GlobalChangeActionKind =
  | 'set_value'
  | 'math'
  | 'copy_field'
  | 'clear'
  | 'prefix_suffix';

export interface GlobalChangeAction {
  id: string;
  kind: GlobalChangeActionKind;
  targetField: string;
  value: string;
  mathOp?: GlobalChangeMathOp;
  sourceField?: string;
  position?: 'prefix' | 'suffix';
}

export interface GlobalChangeRule {
  scope: GlobalChangeScope;
  logic: 'AND' | 'OR';
  conditions: GlobalChangeCondition[];
  thenActions: GlobalChangeAction[];
  elseActions: GlobalChangeAction[];
}

export interface GlobalChangeDiffRow {
  rowId: string;
  code: string;
  name: string;
  branch: 'THEN' | 'ELSE';
  field: string;
  oldValue: string;
  newValue: string;
}

export interface GlobalChangePreview {
  scope: GlobalChangeScope;
  diffs: GlobalChangeDiffRow[];
  affectedCount: number;
  warnings: string[];
  errors: string[];
  nextActivities: Activity[];
  nextAssignments: ResourceAssignment[];
}

export interface GlobalChangeContext {
  activities: Activity[];
  assignments: ResourceAssignment[];
  schedule: ScheduleResult;
  codeValues?: ActivityCodeValue[];
}

const NUMERIC_ACT_FIELDS = new Set([
  'durationDays',
  'physicalPercentComplete',
  'durationPercentComplete',
  'priority',
  'remainingDurationDays',
  'fixedCost',
]);

const NUMERIC_ASG_FIELDS = new Set(['plannedUnits', 'actualUnits', 'remainingUnits']);

function getActivityStatus(a: Activity): string {
  if (a.actualFinish) return 'completed';
  if (a.actualStart) return 'in_progress';
  return 'not_started';
}

function readActField(
  a: Activity,
  field: string,
  sched: ScheduleResult,
  codeValById: Map<string, ActivityCodeValue>,
): string | number | boolean {
  const s = sched.activities[a.id];
  if (field.startsWith('code:')) {
    const typeId = field.slice(5);
    const valId = a.codeValues?.[typeId];
    if (!valId) return '';
    return codeValById.get(valId)?.code ?? valId;
  }
  switch (field) {
    case 'status':
      return getActivityStatus(a);
    case 'nodeType':
      return a.nodeType;
    case 'calendarId':
      return a.calendarId ?? '';
    case 'isCritical':
      return Boolean(s?.isCritical);
    case 'totalFloat':
      return s?.totalFloat ?? 0;
    case 'freeFloat':
      return s?.freeFloat ?? 0;
    case 'durationDays':
      return a.durationDays;
    case 'remainingDurationDays':
      return a.remainingDurationDays ?? a.durationDays;
    case 'physicalPercentComplete':
      return a.physicalPercentComplete;
    case 'durationPercentComplete':
      return a.durationPercentComplete;
    case 'priority':
      return a.priority ?? 0;
    case 'wbsId':
      return a.wbsId;
    case 'constraintType':
      return a.constraintType;
    case 'constraintDate':
      return a.constraintDate ?? '';
    case 'activityCode':
      return a.activityCode;
    case 'name':
      return a.name;
    case 'nameAr':
      return a.nameAr;
    case 'fixedCost':
      return a.fixedCost;
    default:
      return '';
  }
}

function readAsgField(
  asg: ResourceAssignment,
  field: string,
  act: Activity | undefined,
  sched: ScheduleResult,
  codeValById: Map<string, ActivityCodeValue>,
): string | number | boolean {
  switch (field) {
    case 'resourceId':
      return asg.resourceId;
    case 'curveId':
      return asg.curveId ?? 'linear';
    case 'plannedUnits':
      return asg.plannedUnits;
    case 'actualUnits':
      return asg.actualUnits;
    case 'remainingUnits':
      return asg.remainingUnits;
    default:
      return act ? readActField(act, field, sched, codeValById) : '';
  }
}

function matchesCondition(
  actual: string | number | boolean,
  cond: GlobalChangeCondition,
): boolean {
  const actualStr = String(actual ?? '').trim();
  const targetStr = cond.value.trim();

  if (cond.operator === 'empty') return actualStr === '';
  if (cond.operator === 'not_empty') return actualStr !== '';
  if (cond.operator === 'contains') {
    return actualStr.toLowerCase().includes(targetStr.toLowerCase());
  }
  if (cond.operator === 'eq') {
    return actualStr.toLowerCase() === targetStr.toLowerCase();
  }
  if (cond.operator === 'neq') {
    return actualStr.toLowerCase() !== targetStr.toLowerCase();
  }
  const nA = Number(actual);
  const nT = Number(targetStr);
  if (!Number.isFinite(nA) || !Number.isFinite(nT)) return false;
  if (cond.operator === 'gt') return nA > nT;
  if (cond.operator === 'gte') return nA >= nT;
  if (cond.operator === 'lt') return nA < nT;
  if (cond.operator === 'lte') return nA <= nT;
  return false;
}

function applyMath(base: number, op: GlobalChangeMathOp, operand: number): number {
  if (!Number.isFinite(base) || !Number.isFinite(operand)) return base;
  if (op === 'add') return base + operand;
  if (op === 'subtract') return base - operand;
  if (op === 'multiply') return base * operand;
  if (op === 'divide') return Math.abs(operand) < 1e-9 ? base : base / operand;
  return base;
}

function formatVal(v: unknown): string {
  if (v === undefined || v === null || v === '') return '—';
  return String(v);
}

/**
 * Evaluates a Global Change rule non-destructively and returns exact Before/After diffs
 * along with cloned `nextActivities` / `nextAssignments` ready for commit.
 */
export function previewGlobalChange(
  rule: GlobalChangeRule,
  ctx: GlobalChangeContext,
): GlobalChangePreview {
  const codeValById = new Map((ctx.codeValues ?? []).map((v) => [v.id, v]));
  const warnings: string[] = [];
  const errors: string[] = [];
  const diffs: GlobalChangeDiffRow[] = [];

  const nextActivities = ctx.activities.map((a) => ({
    ...a,
    ...(a.codeValues ? { codeValues: { ...a.codeValues } } : {}),
  }));
  const nextAssignments = ctx.assignments.map((a) => ({ ...a }));
  const actMap = new Map(ctx.activities.map((a) => [a.id, a]));

  // Validate division by zero in math actions
  for (const act of [...rule.thenActions, ...rule.elseActions]) {
    if (act.kind === 'math' && act.mathOp === 'divide' && Number(act.value) === 0) {
      errors.push(`Cannot divide "${act.targetField}" by zero.`);
    }
    if (act.kind === 'math' && !Number.isFinite(Number(act.value))) {
      errors.push(`Invalid numeric operand "${act.value}" for "${act.targetField}".`);
    }
  }
  if (errors.length > 0) {
    return {
      scope: rule.scope,
      diffs: [],
      affectedCount: 0,
      warnings,
      errors,
      nextActivities,
      nextAssignments,
    };
  }

  const evalConditions = (reader: (field: string) => string | number | boolean): boolean => {
    if (rule.conditions.length === 0) return true;
    if (rule.logic === 'OR') {
      return rule.conditions.some((c) => matchesCondition(reader(c.field), c));
    }
    return rule.conditions.every((c) => matchesCondition(reader(c.field), c));
  };

  if (rule.scope === 'activities') {
    const affectedIds = new Set<string>();
    for (const act of nextActivities) {
      const matched = evalConditions((f) => readActField(act, f, ctx.schedule, codeValById));
      const actions = matched ? rule.thenActions : rule.elseActions;
      const branch: 'THEN' | 'ELSE' = matched ? 'THEN' : 'ELSE';
      if (actions.length === 0) continue;

      for (const action of actions) {
        const oldRaw = readActField(act, action.targetField, ctx.schedule, codeValById);
        let newRaw: string | number | undefined;

        if (action.kind === 'clear') {
          newRaw = '';
        } else if (action.kind === 'set_value') {
          newRaw = action.value;
        } else if (action.kind === 'copy_field') {
          const srcVal = readActField(
            act,
            action.sourceField || action.targetField,
            ctx.schedule,
            codeValById,
          );
          newRaw = typeof srcVal === 'boolean' ? String(srcVal) : srcVal;
        } else if (action.kind === 'math') {
          const baseNum = Number(oldRaw);
          const operand = Number(action.value);
          newRaw = Math.round(applyMath(baseNum, action.mathOp ?? 'add', operand) * 100) / 100;
        } else if (action.kind === 'prefix_suffix') {
          const curStr = String(oldRaw ?? '');
          newRaw = action.position === 'suffix' ? `${curStr}${action.value}` : `${action.value}${curStr}`;
        }

        // Write normalized mutation back onto cloned Activity
        let appliedVal: unknown = newRaw;
        if (action.targetField.startsWith('code:')) {
          const typeId = action.targetField.slice(5);
          if (!act.codeValues) act.codeValues = {};
          if (action.kind === 'clear' || !newRaw) {
            delete act.codeValues[typeId];
            appliedVal = '';
          } else {
            act.codeValues[typeId] = String(newRaw);
          }
        } else if (action.targetField === 'durationDays') {
          const d = Math.max(0, Math.round(Number(newRaw) || 0));
          if (act.actualFinish && d !== act.durationDays) {
            warnings.push(`Activity ${act.activityCode} is already completed; duration modified.`);
          }
          act.durationDays = act.nodeType === 'milestone' ? 0 : d;
          appliedVal = act.durationDays;
        } else if (action.targetField === 'remainingDurationDays') {
          act.remainingDurationDays = Math.max(0, Math.round(Number(newRaw) || 0));
          appliedVal = act.remainingDurationDays;
        } else if (action.targetField === 'physicalPercentComplete') {
          act.physicalPercentComplete = Math.max(0, Math.min(100, Math.round(Number(newRaw) || 0)));
          appliedVal = act.physicalPercentComplete;
        } else if (action.targetField === 'durationPercentComplete') {
          act.durationPercentComplete = Math.max(0, Math.min(100, Math.round(Number(newRaw) || 0)));
          appliedVal = act.durationPercentComplete;
        } else if (action.targetField === 'priority') {
          act.priority = Math.round(Number(newRaw) || 0);
          appliedVal = act.priority;
        } else if (action.targetField === 'fixedCost') {
          act.fixedCost = Math.max(0, Number(newRaw) || 0);
          appliedVal = act.fixedCost;
        } else if (action.targetField === 'calendarId') {
          act.calendarId = action.kind === 'clear' || !newRaw ? null : String(newRaw);
          appliedVal = act.calendarId ?? '';
        } else if (action.targetField === 'constraintType') {
          const val = action.kind === 'clear' ? 'NONE' : String(newRaw || 'NONE');
          act.constraintType = val as ConstraintType;
          if (val === 'NONE' || val === 'ASAP' || val === 'CS_ALAP') {
            act.constraintDate = undefined;
          }
          if (action.kind === 'clear') {
            act.secondaryConstraintType = undefined;
            act.secondaryConstraintDate = undefined;
          }
          appliedVal = act.constraintType;
        } else if (action.targetField === 'constraintDate') {
          act.constraintDate = action.kind === 'clear' || !newRaw ? undefined : String(newRaw);
          appliedVal = act.constraintDate ?? '';
        } else if (action.targetField === 'name') {
          act.name = String(newRaw ?? '');
          appliedVal = act.name;
        } else if (action.targetField === 'nameAr') {
          act.nameAr = String(newRaw ?? '');
          appliedVal = act.nameAr;
        } else if (action.targetField === 'activityCode') {
          act.activityCode = String(newRaw ?? '');
          appliedVal = act.activityCode;
        } else if (action.targetField === 'status' && newRaw === 'completed') {
          act.physicalPercentComplete = 100;
          act.durationPercentComplete = 100;
          act.remainingDurationDays = 0;
          appliedVal = 'completed';
        }

        const oldDisplay = formatVal(oldRaw);
        const newDisplay = formatVal(appliedVal);
        if (oldDisplay !== newDisplay || (NUMERIC_ACT_FIELDS.has(action.targetField) && Number(oldRaw) !== Number(appliedVal))) {
          affectedIds.add(act.id);
          diffs.push({
            rowId: act.id,
            code: act.activityCode,
            name: act.name,
            branch,
            field: action.targetField,
            oldValue: oldDisplay,
            newValue: newDisplay,
          });
        }
      }
    }
    return {
      scope: 'activities',
      diffs,
      affectedCount: affectedIds.size,
      warnings,
      errors,
      nextActivities,
      nextAssignments,
    };
  }

  // Scope: assignments
  const affectedAsgIds = new Set<string>();
  for (const asg of nextAssignments) {
    const act = actMap.get(asg.activityId);
    const matched = evalConditions((f) => readAsgField(asg, f, act, ctx.schedule, codeValById));
    const actions = matched ? rule.thenActions : rule.elseActions;
    const branch: 'THEN' | 'ELSE' = matched ? 'THEN' : 'ELSE';
    if (actions.length === 0) continue;

    for (const action of actions) {
      const oldRaw = readAsgField(asg, action.targetField, act, ctx.schedule, codeValById);
      let newRaw: string | number = '';

      if (action.kind === 'clear') {
        newRaw = action.targetField === 'curveId' ? 'linear' : '';
      } else if (action.kind === 'set_value') {
        newRaw = action.value;
      } else if (action.kind === 'copy_field') {
        const src = readAsgField(asg, action.sourceField || action.targetField, act, ctx.schedule, codeValById);
        newRaw = typeof src === 'boolean' ? String(src) : src;
      } else if (action.kind === 'math') {
        newRaw = Math.round(applyMath(Number(oldRaw), action.mathOp ?? 'add', Number(action.value)) * 100) / 100;
      }

      let appliedVal: unknown = newRaw;
      if (action.targetField === 'curveId') {
        asg.curveId = (newRaw || 'linear') as ResourceCurveId;
        appliedVal = asg.curveId;
      } else if (action.targetField === 'plannedUnits') {
        asg.plannedUnits = Math.max(0, Number(newRaw) || 0);
        asg.remainingUnits = Math.max(0, asg.plannedUnits - asg.actualUnits);
        appliedVal = asg.plannedUnits;
      } else if (action.targetField === 'actualUnits') {
        asg.actualUnits = Math.max(0, Number(newRaw) || 0);
        asg.remainingUnits = Math.max(0, asg.plannedUnits - asg.actualUnits);
        appliedVal = asg.actualUnits;
      } else if (action.targetField === 'remainingUnits') {
        asg.remainingUnits = Math.max(0, Number(newRaw) || 0);
        appliedVal = asg.remainingUnits;
      }

      const oldDisplay = formatVal(oldRaw);
      const newDisplay = formatVal(appliedVal);
      if (oldDisplay !== newDisplay || (NUMERIC_ASG_FIELDS.has(action.targetField) && Number(oldRaw) !== Number(appliedVal))) {
        affectedAsgIds.add(asg.id);
        diffs.push({
          rowId: asg.id,
          code: act?.activityCode ?? asg.activityId,
          name: act?.name ?? asg.resourceId,
          branch,
          field: action.targetField,
          oldValue: oldDisplay,
          newValue: newDisplay,
        });
      }
    }
  }

  return {
    scope: 'assignments',
    diffs,
    affectedCount: affectedAsgIds.size,
    warnings,
    errors,
    nextActivities,
    nextAssignments,
  };
}
