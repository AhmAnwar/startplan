/**
 * Types for Primavera P6-style Activity Codes, Group/Sort/Filter Engine,
 * and Saved Schedule Layouts.
 * Pure TypeScript — zero React/Dexie/DOM imports.
 */

export interface ActivityCodeType {
  id: string;
  projectId: string;
  name: string;
  nameAr: string;
  color?: string;
  order: number;
}

export interface ActivityCodeValue {
  id: string;
  projectId: string;
  codeTypeId: string;
  code: string;
  name: string;
  nameAr: string;
  color?: string;
  order: number;
}

export type GroupField =
  | 'wbs'
  | 'calendar'
  | 'critical'
  | 'status'
  | `code:${string}`;

export interface GroupRule {
  field: GroupField;
  direction: 'asc' | 'desc';
}

export interface SortRule {
  field: string; // 'activityCode' | 'name' | 'start' | 'finish' | 'duration' | 'totalFloat' | 'physicalPercent' | 'budgetedCost' | `code:${string}`
  direction: 'asc' | 'desc';
}

export type FilterOperator =
  | 'eq'
  | 'neq'
  | 'contains'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'not_empty'
  | 'empty'
  | 'within_days';

export type QuickFilterPreset =
  | 'all'
  | 'critical'
  | 'in_progress'
  | 'not_started'
  | 'completed'
  | 'delayed_vs_baseline'
  | 'negative_float'
  | 'lookahead_2w'
  | 'lookahead_4w';

export interface FilterRule {
  id: string;
  field: string;
  operator: FilterOperator;
  value: string | number | string[];
}

export interface FilterConfig {
  logic: 'AND' | 'OR';
  rules: FilterRule[];
  quickPreset?: QuickFilterPreset;
}

export interface ScheduleLayout {
  id: string;
  name: string;
  visibleColumns: string[];
  columnWidths: Record<string, number>;
  groupBy: GroupRule[];
  sortBy: SortRule[];
  filterConfig: FilterConfig;
  hideEmptyWbsWhenFiltered?: boolean;
  createdAt: string;
  updatedAt: string;
}

export function createDefaultFilterConfig(): FilterConfig {
  return {
    logic: 'AND',
    rules: [],
    quickPreset: 'all',
  };
}

export function createDefaultGroupBy(): GroupRule[] {
  return [{ field: 'wbs', direction: 'asc' }];
}
