/**
 * Types for Primavera P6-style Financial Periods & Store Period Performance.
 * Pure TypeScript — zero React/Dexie/DOM imports.
 */

import type { ISODateString } from './domain';

export type PeriodCadence =
  | 'calendar_monthly'
  | 'monthly_cutoff'
  | 'weekly'
  | 'custom';

export type FinancialPeriodStatus = 'open' | 'closed';

export interface FinancialPeriod {
  id: string;
  projectId: string;
  name: string;
  startDate: ISODateString;
  endDate: ISODateString;
  cadence: PeriodCadence;
  status: FinancialPeriodStatus;
  storedAt?: string;
  notes?: string;
}

export interface PeriodActivitySnapshot {
  activityId: string;
  activityCode: string;
  name: string;
  nameAr: string;
  acThisPeriod: number;
  evThisPeriod: number;
  acCum: number;
  evCum: number;
  physicalPercentAtClose: number;
  actualCostAtClose: number;
}

export interface PeriodResourceSnapshot {
  resourceId: string;
  resourceCode: string;
  name: string;
  nameAr: string;
  actualUnitsThisPeriod: number;
  actualCostThisPeriod: number;
  actualCostCum: number;
}

export interface PeriodPerformanceSnapshot {
  /** Matches FinancialPeriod.id */
  periodId: string;
  projectId: string;
  dataDateAtClose: ISODateString;
  baseCurrency: string;
  /** Project Totals — This Period Delta */
  pvPeriod: number;
  evPeriod: number;
  acPeriod: number;
  /** Project Totals — Cumulative at Close */
  pvCum: number;
  evCum: number;
  acCum: number;
  spiCum: number | null;
  cpiCum: number | null;
  activitySnapshots: PeriodActivitySnapshot[];
  resourceSnapshots: PeriodResourceSnapshot[];
}

export interface ReconciliationWarning {
  scope: 'project' | 'activity';
  activityId?: string;
  activityCode?: string;
  metric: 'ac' | 'ev';
  liveCumulative: number;
  storedCumulative: number;
  messageEn: string;
  messageAr: string;
}
