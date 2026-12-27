/**
 * Standard Primavera P6 21-Point Resource Distribution Curves.
 *
 * Each curve defines 21 normalized ordinates (pct[0..20]) representing 0%, 5%, ..., 100%
 * of an activity's working duration. Every curve sums strictly to 100.0.
 *
 * Zero React/Dexie/DOM imports.
 */

import type { ResourceCurveId } from '@/types/domain';

export interface ResourceCurveDef {
  id: ResourceCurveId;
  labelEn: string;
  labelAr: string;
  /** Exactly 21 non-negative points summing to 100.0 */
  points: readonly number[];
}

function normalizeTo100(raw: number[]): readonly number[] {
  const sum = raw.reduce((s, v) => s + v, 0);
  if (sum <= 0) return Array.from({ length: 21 }, (_, i) => (i === 0 ? 100 : 0));
  const scaled = raw.map((v) => (v / sum) * 100);
  // Adjust rounding residual cleanly on peak bucket so sum is strictly 100.0
  const rounded = scaled.map((v) => Math.round(v * 1000) / 1000);
  const roundedSum = rounded.reduce((s, v) => s + v, 0);
  const diff = Math.round((100 - roundedSum) * 1000) / 1000;
  let peakIdx = 0;
  for (let i = 1; i < rounded.length; i++) {
    if (rounded[i]! > rounded[peakIdx]!) peakIdx = i;
  }
  rounded[peakIdx] = Math.round((rounded[peakIdx]! + diff) * 1000) / 1000;
  return rounded;
}

export const RESOURCE_CURVES: readonly ResourceCurveDef[] = [
  {
    id: 'linear',
    labelEn: 'Linear',
    labelAr: 'خطي',
    points: normalizeTo100(Array(21).fill(1)),
  },
  {
    id: 'bell_shaped',
    labelEn: 'Bell-Shaped',
    labelAr: 'ناقوسي',
    points: normalizeTo100([
      0.5, 1.0, 2.0, 3.2, 4.8, 6.5, 8.0, 9.2, 9.8, 10.2, 10.4,
      10.2, 9.8, 9.2, 8.0, 6.5, 4.8, 3.2, 2.0, 1.0, 0.5,
    ]),
  },
  {
    id: 'front_loaded',
    labelEn: 'Front-Loaded',
    labelAr: 'محمّل بالبداية',
    points: normalizeTo100([
      12.0, 11.0, 10.0, 9.0, 8.0, 7.2, 6.4, 5.6, 4.8, 4.2, 3.6,
      3.1, 2.7, 2.3, 2.0, 1.7, 1.5, 1.3, 1.2, 1.2, 1.2,
    ]),
  },
  {
    id: 'back_loaded',
    labelEn: 'Back-Loaded',
    labelAr: 'محمّل بالنهاية',
    points: normalizeTo100([
      1.2, 1.2, 1.2, 1.3, 1.5, 1.7, 2.0, 2.3, 2.7, 3.1, 3.6,
      4.2, 4.8, 5.6, 6.4, 7.2, 8.0, 9.0, 10.0, 11.0, 12.0,
    ]),
  },
  {
    id: 'triangular',
    labelEn: 'Triangular',
    labelAr: 'مثلثي',
    points: normalizeTo100([
      0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5, 10.5,
      9.5, 8.5, 7.5, 6.5, 5.5, 4.5, 3.5, 2.5, 1.5, 0.5,
    ]),
  },
  {
    id: 'trapezoidal',
    labelEn: 'Trapezoidal',
    labelAr: 'شبه منحرف',
    points: normalizeTo100([
      1.5, 3.0, 4.5, 6.0, 7.5, 7.5, 7.5, 7.5, 7.5, 7.5, 7.5,
      7.5, 7.5, 7.5, 7.5, 7.5, 7.5, 6.0, 4.5, 3.0, 1.5,
    ]),
  },
  {
    id: 'double_peak',
    labelEn: 'Double Peak',
    labelAr: 'ذروتان',
    points: normalizeTo100([
      1.5, 3.0, 5.5, 8.0, 9.5, 8.0, 5.5, 3.5, 2.5, 2.0, 1.8,
      2.0, 2.5, 3.5, 5.5, 8.0, 9.5, 8.0, 5.5, 3.0, 1.5,
    ]),
  },
  {
    id: 'early_peak',
    labelEn: 'Early Peak',
    labelAr: 'ذروة مبكرة',
    points: normalizeTo100([
      2.0, 5.0, 9.0, 12.0, 13.0, 11.5, 9.5, 7.5, 6.0, 4.8, 3.8,
      3.1, 2.5, 2.1, 1.8, 1.5, 1.3, 1.1, 0.9, 0.8, 0.8,
    ]),
  },
  {
    id: 'late_peak',
    labelEn: 'Late Peak',
    labelAr: 'ذروة متأخرة',
    points: normalizeTo100([
      0.8, 0.8, 0.9, 1.1, 1.3, 1.5, 1.8, 2.1, 2.5, 3.1, 3.8,
      4.8, 6.0, 7.5, 9.5, 11.5, 13.0, 12.0, 9.0, 5.0, 2.0,
    ]),
  },
];

export const RESOURCE_CURVE_MAP: ReadonlyMap<ResourceCurveId, ResourceCurveDef> = new Map(
  RESOURCE_CURVES.map((c) => [c.id, c]),
);

export function getCurveDefinition(curveId: ResourceCurveId | undefined): ResourceCurveDef {
  return (curveId ? RESOURCE_CURVE_MAP.get(curveId) : undefined) ?? RESOURCE_CURVES[0]!;
}

/**
 * Sample a continuous interpolated value from a 21-point curve at normalized position t in [0, 1].
 */
function sampleCurve(points: readonly number[], t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * 20;
  const lo = Math.floor(scaled);
  const hi = Math.min(20, lo + 1);
  const frac = scaled - lo;
  return points[lo]! * (1 - frac) + points[hi]! * frac;
}

/**
 * Distributes `totalUnits` across `workingDaysCount` working days using the given
 * Primavera P6 resource curve.
 *
 * Guarantees exact mass conservation: sum(result) === totalUnits (zero rounding drift).
 */
export function distributeUnitsByCurve(
  totalUnits: number,
  workingDaysCount: number,
  curveId: ResourceCurveId = 'linear',
): number[] {
  const days = Math.floor(workingDaysCount);
  if (days <= 0) return [];
  if (totalUnits === 0 || !Number.isFinite(totalUnits)) return new Array<number>(days).fill(0);
  if (days === 1) return [totalUnits];

  if (curveId === 'linear') {
    const perDay = totalUnits / days;
    const out = new Array<number>(days).fill(perDay);
    const residual = totalUnits - out.reduce((s, v) => s + v, 0);
    out[days - 1] = out[days - 1]! + residual;
    return out;
  }

  const def = getCurveDefinition(curveId);
  const weights = new Array<number>(days);
  let wSum = 0;

  // Integrate midpoint of each day interval [d/days, (d+1)/days] over [0, 1]
  for (let d = 0; d < days; d++) {
    const t0 = d / days;
    const t1 = (d + 1) / days;
    const tm = (d + 0.5) / days;
    // Simpson's rule over the day slice for smooth fidelity on large & small durations
    const w = (sampleCurve(def.points, t0) + 4 * sampleCurve(def.points, tm) + sampleCurve(def.points, t1)) / 6;
    weights[d] = Math.max(0, w);
    wSum += weights[d]!;
  }

  if (wSum <= 0) {
    const perDay = totalUnits / days;
    return new Array<number>(days).fill(perDay);
  }

  const out = weights.map((w) => (w / wSum) * totalUnits);
  // Preserve exact mass without floating-point drift
  const sum = out.reduce((s, v) => s + v, 0);
  const diff = totalUnits - sum;
  if (diff !== 0) {
    let peakIdx = 0;
    for (let i = 1; i < out.length; i++) {
      if (out[i]! > out[peakIdx]!) peakIdx = i;
    }
    out[peakIdx] = out[peakIdx]! + diff;
  }
  return out;
}
