/**
 * Pure Primavera P6-style Cut / Copy / Paste Activity Engine (v3.0).
 * Zero React / Dexie / DOM imports.
 */

import type {
  Activity,
  Dependency,
  ResourceAssignment,
} from '@/types/domain';
import type { ActivityStep } from '@/types/steps';

export type ClipboardMode = 'copy' | 'cut';

export interface CopyActivityOptions {
  /** Prepended to copied Activity IDs */
  idPrefix: string;
  /** Appended to copied Activity IDs */
  idSuffix: string;
  /** Optional find-and-replace applied to copied Activity IDs and Names */
  findText: string;
  replaceText: string;
  /** Copy relationships where BOTH endpoints are inside the copied selection (remapped) */
  copyInternalDependencies: boolean;
  /** Copy relationships linking copied tasks to non-copied existing tasks */
  copyExternalDependencies: boolean;
  /** Clone resource assignments onto copied activities */
  copyResources: boolean;
  /** Clone weighted activity steps onto copied activities */
  copySteps: boolean;
  /** Copy Activity Code assignments */
  copyCodes: boolean;
  /** Copy constraintType & constraintDate */
  copyConstraints: boolean;
  /** Reset actual dates & % progress to Not Started */
  resetProgress: boolean;
}

export const DEFAULT_COPY_OPTIONS: CopyActivityOptions = {
  idPrefix: '',
  idSuffix: '',
  findText: '',
  replaceText: '',
  copyInternalDependencies: true,
  copyExternalDependencies: false,
  copyResources: true,
  copySteps: true,
  copyCodes: true,
  copyConstraints: false,
  resetProgress: true,
};

export interface ClonePlanResult {
  newActivities: Activity[];
  newDependencies: Dependency[];
  newAssignments: ResourceAssignment[];
  newSteps: ActivityStep[];
  /** Mapping from original activityId -> cloned activityId */
  idMap: Map<string, string>;
  /** Preview pairs for UI display */
  codePreviews: Array<{ oldCode: string; newCode: string; newName: string }>;
}

/**
 * Generates a collision-free Activity Code by applying optional find/replace,
 * prefix, and suffix, falling back to incrementing `-C1`, `-C2`, ... on collision.
 */
export function buildUniqueActivityCode(
  baseCode: string,
  options: Pick<CopyActivityOptions, 'idPrefix' | 'idSuffix' | 'findText' | 'replaceText'>,
  takenLower: Set<string>,
): string {
  let transformed = baseCode;
  if (options.findText) {
    transformed = transformed.split(options.findText).join(options.replaceText);
  }
  const candidateBase = `${options.idPrefix}${transformed}${options.idSuffix}`.trim() || baseCode;

  if (!takenLower.has(candidateBase.toLowerCase())) {
    takenLower.add(candidateBase.toLowerCase());
    return candidateBase;
  }

  let n = 1;
  while (true) {
    const candidate = `${candidateBase}-C${n}`;
    if (!takenLower.has(candidate.toLowerCase())) {
      takenLower.add(candidate.toLowerCase());
      return candidate;
    }
    n++;
  }
}

/**
 * Plans a Primavera P6-style Cut + Paste (move across WBS).
 * Preserves ALL IDs, relationships, resources, steps, codes, actual dates, and costs intact.
 */
export function planMoveActivities(
  activities: Activity[],
  activityIds: string[],
  targetWbsId: string,
): Activity[] {
  const moveSet = new Set(activityIds);
  let nextSort =
    activities
      .filter((a) => a.wbsId === targetWbsId)
      .reduce((m, a) => Math.max(m, a.sortOrder), 0) + 1;

  return activities.map((act) => {
    if (!moveSet.has(act.id)) return act;
    if (act.wbsId === targetWbsId) return act;
    return {
      ...act,
      wbsId: targetWbsId,
      sortOrder: nextSort++,
    };
  });
}

/**
 * Plans a Primavera P6-style Copy + Paste deep clone into `targetWbsId`.
 * Remaps internal relationships cleanly to the cloned IDs and applies all options.
 */
export function planCloneActivities(input: {
  sourceActivities: Activity[];
  allActivities: Activity[];
  dependencies: Dependency[];
  assignments: ResourceAssignment[];
  steps: ActivityStep[];
  targetWbsId: string;
  options: CopyActivityOptions;
  /** Optional deterministic prefix for unit tests */
  idSeed?: string;
}): ClonePlanResult {
  const {
    sourceActivities,
    allActivities,
    dependencies,
    assignments,
    steps,
    targetWbsId,
    options,
    idSeed = `cp-${Date.now()}`,
  } = input;

  const takenCodes = new Set(allActivities.map((a) => a.activityCode.toLowerCase()));
  const selectedIds = new Set(sourceActivities.map((a) => a.id));
  const idMap = new Map<string, string>();
  const codePreviews: Array<{ oldCode: string; newCode: string; newName: string }> = [];

  let nextSort =
    allActivities
      .filter((a) => a.wbsId === targetWbsId)
      .reduce((m, a) => Math.max(m, a.sortOrder), 0) + 1;

  const newActivities: Activity[] = sourceActivities.map((orig, idx) => {
    const newId = `${idSeed}-act-${idx + 1}`;
    const newCode = buildUniqueActivityCode(orig.activityCode, options, takenCodes);
    const applyReplace = (txt: string) =>
      options.findText ? txt.split(options.findText).join(options.replaceText) : txt;
    const newName = applyReplace(orig.name);
    const newNameAr = applyReplace(orig.nameAr);

    idMap.set(orig.id, newId);
    codePreviews.push({ oldCode: orig.activityCode, newCode, newName });

    const cloned: Activity = {
      ...orig,
      id: newId,
      wbsId: targetWbsId,
      activityCode: newCode,
      name: newName,
      nameAr: newNameAr,
      codeValues: options.copyCodes && orig.codeValues ? { ...orig.codeValues } : undefined,
      constraintType: options.copyConstraints ? orig.constraintType : 'ASAP',
      constraintDate: options.copyConstraints ? orig.constraintDate : undefined,
      secondaryConstraintType: options.copyConstraints ? orig.secondaryConstraintType : undefined,
      secondaryConstraintDate: options.copyConstraints ? orig.secondaryConstraintDate : undefined,
      drivePhysicalFromSteps: options.copySteps ? orig.drivePhysicalFromSteps : false,
      sortOrder: nextSort++,
    };

    if (options.resetProgress) {
      cloned.physicalPercentComplete = 0;
      cloned.durationPercentComplete = 0;
      cloned.actualStart = undefined;
      cloned.actualFinish = undefined;
      cloned.remainingDurationDays = cloned.nodeType === 'milestone' ? 0 : cloned.durationDays;
      cloned.actualFixedCost = 0;
    }

    return cloned;
  });

  // Relationships
  const newDependencies: Dependency[] = [];
  if (options.copyInternalDependencies || options.copyExternalDependencies) {
    for (const dep of dependencies) {
      const predSelected = selectedIds.has(dep.predecessorId);
      const succSelected = selectedIds.has(dep.successorId);

      if (predSelected && succSelected) {
        if (options.copyInternalDependencies) {
          newDependencies.push({
            id: `${idSeed}-dep-${newDependencies.length + 1}`,
            projectId: dep.projectId,
            predecessorId: idMap.get(dep.predecessorId)!,
            successorId: idMap.get(dep.successorId)!,
            type: dep.type,
            lagDays: dep.lagDays,
          });
        }
      } else if (options.copyExternalDependencies && (predSelected || succSelected)) {
        newDependencies.push({
          id: `${idSeed}-dep-${newDependencies.length + 1}`,
          projectId: dep.projectId,
          predecessorId: predSelected ? idMap.get(dep.predecessorId)! : dep.predecessorId,
          successorId: succSelected ? idMap.get(dep.successorId)! : dep.successorId,
          type: dep.type,
          lagDays: dep.lagDays,
        });
      }
    }
  }

  // Resource Assignments
  const newAssignments: ResourceAssignment[] = [];
  if (options.copyResources) {
    for (const asg of assignments) {
      const mappedActId = idMap.get(asg.activityId);
      if (!mappedActId) continue;
      newAssignments.push({
        ...asg,
        id: `${idSeed}-asg-${newAssignments.length + 1}`,
        activityId: mappedActId,
        actualUnits: options.resetProgress ? 0 : asg.actualUnits,
        remainingUnits: options.resetProgress ? asg.plannedUnits : asg.remainingUnits,
        actualCostOverride: options.resetProgress ? undefined : asg.actualCostOverride,
        remainingCostOverride: options.resetProgress ? undefined : asg.remainingCostOverride,
      });
    }
  }

  // Activity Steps
  const newSteps: ActivityStep[] = [];
  if (options.copySteps) {
    for (const st of steps) {
      const mappedActId = idMap.get(st.activityId);
      if (!mappedActId) continue;
      newSteps.push({
        ...st,
        id: `${idSeed}-step-${newSteps.length + 1}`,
        activityId: mappedActId,
        completed: options.resetProgress ? false : st.completed,
        percentComplete: options.resetProgress ? 0 : st.percentComplete,
      });
    }
  }

  return {
    newActivities,
    newDependencies,
    newAssignments,
    newSteps,
    idMap,
    codePreviews,
  };
}
