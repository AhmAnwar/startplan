import type { EACFormula, EVBasis, ISODateString } from './domain';

export type CashFlowGranularity = 'week' | 'month' | 'quarter';

export type TcpiBasis = 'bac' | 'eac';

export interface EvmKpis {
  dataDate: ISODateString;
  evBasis: EVBasis;
  eacFormula: EACFormula;
  tcpiBasis: TcpiBasis;
  baselineActive: boolean;
  bac: number;
  pv: number;
  ev: number;
  ac: number;
  sv: number;
  cv: number;
  svPercent: number | null;
  cvPercent: number | null;
  spi: number | null;
  cpi: number | null;
  eac: number | null;
  etc: number | null;
  vac: number | null;
  tcpiBac: number | null;
  tcpiEac: number | null;
  /** Active TCPI matching tcpiBasis ('bac' | 'eac') */
  tcpi: number | null;
  percentScheduled: number | null;
  percentComplete: number | null;
  percentSpent: number | null;
}

export interface EvmTimeBucket {
  periodKey: string;
  label: string;
  startDate: ISODateString;
  endDate: ISODateString;
  periodicPv: number;
  periodicEv: number;
  periodicAc: number;
  cumulativePv: number;
  cumulativeEv: number | null;
  cumulativeAc: number | null;
  projectedEac: number | null;
  isFuture: boolean;
}

export interface EvmActivityBreakdown {
  activityId: string;
  activityCode: string;
  name: string;
  nameAr: string;
  bac: number;
  pv: number;
  ev: number;
  ac: number;
  sv: number;
  cv: number;
  spi: number | null;
  cpi: number | null;
  eac: number | null;
  etc: number | null;
  vac: number | null;
  tcpiBac: number | null;
  tcpiEac: number | null;
  /** Active TCPI matching tcpiBasis ('bac' | 'eac') */
  tcpi: number | null;
  isCompleted: boolean;
  percentComplete: number;
}

export interface EvmReport {
  kpis: EvmKpis;
  series: EvmTimeBucket[];
  activities: EvmActivityBreakdown[];
}
