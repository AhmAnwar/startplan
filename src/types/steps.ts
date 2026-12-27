/**
 * Types for weighted Activity Steps & reusable construction Step Templates (Primavera P6 parity).
 * Pure TypeScript — zero React/Dexie/DOM imports.
 */

export interface ActivityStep {
  id: string;
  activityId: string;
  order: number;
  name: string;
  /** Positive numeric weight (relative importance) */
  weight: number;
  /** 0..100 partial completion percentage */
  percentComplete: number;
  /** True when step is fully completed (100%) */
  completed: boolean;
  notes?: string;
}

export interface StepTemplateItem {
  name: string;
  nameAr: string;
  weight: number;
}

export interface StepTemplate {
  id: string;
  name: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  items: StepTemplateItem[];
}
