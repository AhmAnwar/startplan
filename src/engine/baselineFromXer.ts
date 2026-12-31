/**
 * Pure helper to import/assign a Baseline from an external Primavera P6 (.xer) file
 * WITHOUT modifying or overwriting the active project.
 *
 * Matches activities strictly by Activity ID (`activityCode` / `task_code`)
 * and converts planned costs to the active project's Base Currency using current FX rates.
 *
 * Zero React/Dexie/DOM imports.
 */

import type {
  Activity,
  Baseline,
  BaselineActivitySnapshot,
  ExchangeRate,
  Project,
} from '@/types/domain';
import type { ProjectBundle } from '@/types/io';
import { computeSchedule } from './cpm';
import { createRateMap, getRateToBase } from './currency';
import { parseXer } from './xerParser';

export interface BaselineFromXerPreview {
  baselineName: string;
  baselineNameAr: string;
  xerProjectCode: string;
  xerCurrency: string;
  baseCurrency: string;
  dataDate: string;
  totalXerActivities: number;
  matchedCount: number;
  unmatchedInCurrentCodes: string[];
  unmatchedInXerCodes: string[];
  baselineStart: string;
  baselineFinish: string;
  baselineDurationDays: number;
  baselineTotalCost: number;
  baseline: Baseline;
  snapshots: BaselineActivitySnapshot[];
  diagnostics: string[];
}

export interface BuildBaselineFromXerInput {
  xerText: string;
  fileName?: string;
  activeProject: Project;
  activeActivities: Activity[];
  activeExchangeRates: ExchangeRate[];
  customBaselineName?: string;
}

export interface BuildBaselineFromBundleInput {
  sourceBundle: ProjectBundle;
  sourceLabel?: string;
  activeProject: Project;
  activeActivities: Activity[];
  activeExchangeRates: ExchangeRate[];
  customBaselineName?: string;
}

export function buildBaselineFromBundlePreview(
  input: BuildBaselineFromBundleInput,
): { ok: true; preview: BaselineFromXerPreview } | { ok: false; error: string } {
  const { sourceBundle: xerBundle, activeProject, activeActivities, activeExchangeRates } = input;
  const xerSched = computeSchedule(xerBundle);
  if (!xerSched.ok) {
    return { ok: false, error: `Source schedule has circular logic: ${xerSched.error.message}` };
  }

  const baseCurr = activeProject.baseCurrency.toUpperCase();
  const xerCurr = xerBundle.project.baseCurrency.toUpperCase();
  const activeRateMap = createRateMap(baseCurr, activeExchangeRates);
  let fxMultiplier = 1;
  const diagnostics: string[] = [];

  if (xerCurr !== baseCurr) {
    try {
      fxMultiplier = getRateToBase(xerCurr, baseCurr, activeRateMap);
      diagnostics.push(`Converted costs from ${xerCurr} to ${baseCurr} using rate ${fxMultiplier}.`);
    } catch {
      fxMultiplier = 1;
      diagnostics.push(
        `No FX rate found for ${xerCurr} → ${baseCurr}; kept cost numbers at 1.0× ratio.`,
      );
    }
  }

  const xerByCode = new Map<string, Activity>();
  for (const act of xerBundle.activities) {
    xerByCode.set(act.activityCode.trim().toUpperCase(), act);
  }

  const activeByCode = new Map<string, Activity>();
  for (const act of activeActivities) {
    activeByCode.set(act.activityCode.trim().toUpperCase(), act);
  }

  const defaultName =
    input.customBaselineName?.trim() ||
    input.sourceLabel?.trim() ||
    xerBundle.project.name ||
    `Baseline (${xerBundle.project.code})`;

  const blId = `bl-ext-${Date.now()}`;
  const now = new Date().toISOString();

  const baseline: Baseline = {
    id: blId,
    projectId: activeProject.id,
    name: defaultName,
    nameAr: defaultName,
    description: `Assigned from ${xerBundle.project.code} (DD ${xerBundle.project.dataDate})`,
    dataDate: xerBundle.project.dataDate,
    createdAt: now,
    isActive: false,
  };

  const snapshots: BaselineActivitySnapshot[] = [];
  const unmatchedInCurrentCodes: string[] = [];
  const unmatchedInXerCodes: string[] = [];
  let baselineTotalCost = 0;

  for (const act of activeActivities) {
    const key = act.activityCode.trim().toUpperCase();
    const xAct = xerByCode.get(key);
    if (!xAct) {
      unmatchedInCurrentCodes.push(act.activityCode);
      continue;
    }
    const xs = xerSched.activities[xAct.id];
    if (!xs) continue;
    const costBase = Math.round(xs.plannedCostBase * fxMultiplier * 100) / 100;
    baselineTotalCost += costBase;

    snapshots.push({
      id: `bla-${blId}-${act.id}`,
      baselineId: blId,
      activityId: act.id,
      startDate: xs.earlyStart,
      finishDate: xs.earlyFinish,
      startEpochDay: xs.esEpoch,
      endEpochDay: xs.efEpoch,
      durationDays: xAct.nodeType === 'milestone' ? 0 : xAct.durationDays,
      plannedCostBase: costBase,
    });
  }

  for (const xAct of xerBundle.activities) {
    const key = xAct.activityCode.trim().toUpperCase();
    if (!activeByCode.has(key)) {
      unmatchedInXerCodes.push(xAct.activityCode);
    }
  }

  return {
    ok: true,
    preview: {
      baselineName: defaultName,
      baselineNameAr: defaultName,
      xerProjectCode: xerBundle.project.code,
      xerCurrency: xerCurr,
      baseCurrency: baseCurr,
      dataDate: xerBundle.project.dataDate,
      totalXerActivities: xerBundle.activities.length,
      matchedCount: snapshots.length,
      unmatchedInCurrentCodes,
      unmatchedInXerCodes,
      baselineStart: xerSched.projectStart,
      baselineFinish: xerSched.projectFinish,
      baselineDurationDays: xerSched.projectDurationDays,
      baselineTotalCost: Math.round(baselineTotalCost * 100) / 100,
      baseline,
      snapshots,
      diagnostics,
    },
  };
}

export function buildBaselineFromXerPreview(
  input: BuildBaselineFromXerInput,
): { ok: true; preview: BaselineFromXerPreview } | { ok: false; error: string } {
  let parsed;
  try {
    parsed = parseXer(input.xerText);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to parse .xer file.',
    };
  }
  return buildBaselineFromBundlePreview({
    sourceBundle: parsed.bundle,
    sourceLabel: input.fileName ? input.fileName.replace(/\.xer$/i, '') : undefined,
    activeProject: input.activeProject,
    activeActivities: input.activeActivities,
    activeExchangeRates: input.activeExchangeRates,
    customBaselineName: input.customBaselineName,
  });
}
