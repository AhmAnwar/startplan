/**
 * Pure Activity Steps rollup & helper engine (Primavera P6 TASKPROC parity).
 * Zero React/Dexie/DOM imports.
 */

import type { ActivityStep, StepTemplate } from '@/types/steps';

export function clampPercent(pct: number): number {
  if (!Number.isFinite(pct)) return 0;
  return Math.max(0, Math.min(100, pct));
}

export function sanitizeWeight(weight: number): number {
  if (!Number.isFinite(weight) || weight < 0) return 0;
  return weight;
}

/**
 * Computes weighted physical % complete from a list of Activity Steps:
 * sum(step.weight * effectivePct) / sum(step.weight)
 * Safe 0 when steps array is empty or total weight is 0.
 */
export function computePhysicalPercentFromSteps(steps: ActivityStep[]): number {
  if (steps.length === 0) return 0;
  let totalWeight = 0;
  let weightedSum = 0;
  for (const s of steps) {
    const w = sanitizeWeight(s.weight);
    if (w <= 0) continue;
    const effectivePct = s.completed ? 100 : clampPercent(s.percentComplete);
    totalWeight += w;
    weightedSum += w * effectivePct;
  }
  if (totalWeight <= 0) return 0;
  return Math.round((weightedSum / totalWeight) * 100) / 100;
}

export function computeStepsTotalWeight(steps: ActivityStep[]): number {
  return Math.round(steps.reduce((sum, s) => sum + sanitizeWeight(s.weight), 0) * 100) / 100;
}

export function toggleStepCompleted(step: ActivityStep, completed: boolean): ActivityStep {
  return {
    ...step,
    completed,
    percentComplete: completed ? 100 : 0,
  };
}

export function updateStepPercent(step: ActivityStep, rawPct: number): ActivityStep {
  const pct = Math.round(clampPercent(rawPct) * 100) / 100;
  return {
    ...step,
    percentComplete: pct,
    completed: pct >= 100,
  };
}

export function applyStepTemplateToActivity(
  activityId: string,
  template: StepTemplate,
  locale: 'en' | 'ar' = 'en',
  existingCount = 0,
): ActivityStep[] {
  const ts = Date.now();
  return template.items.map((item, idx) => ({
    id: `step-${activityId}-${template.id}-${ts}-${idx}`,
    activityId,
    order: existingCount + idx + 1,
    name: locale === 'ar' ? item.nameAr : item.name,
    weight: item.weight,
    percentComplete: 0,
    completed: false,
  }));
}

export function getActivityStepSummary(steps: ActivityStep[]): {
  total: number;
  completed: number;
  weightedPercent: number;
  totalWeight: number;
} {
  return {
    total: steps.length,
    completed: steps.filter((s) => s.completed || s.percentComplete >= 100).length,
    weightedPercent: computePhysicalPercentFromSteps(steps),
    totalWeight: computeStepsTotalWeight(steps),
  };
}
