/**
 * Canonical Primavera P6 Constraint model & helpers (StartPlan v3.3).
 * Supports all 9 standard P6 constraints + < None >, Primary & Secondary pairs,
 * legacy MSP/StartPlan migration (ASAP/SNET/FNLT/MSO/MFO), and DCMA #6 flags.
 *
 * Pure TypeScript — zero React / Dexie / DOM imports.
 */

import type { Activity, ConstraintType, ISODateString, Locale, P6ConstraintType } from '@/types/domain';

export interface ConstraintOptionDef {
  id: P6ConstraintType;
  labelEn: string;
  labelAr: string;
  shortEn: string;
  shortAr: string;
  requiresDate: boolean;
  isHard: boolean;
  isMandatory: boolean;
}

export const P6_CONSTRAINT_OPTIONS: readonly ConstraintOptionDef[] = [
  {
    id: 'NONE',
    labelEn: '< None >',
    labelAr: '< بدون قيد >',
    shortEn: 'None',
    shortAr: 'بدون',
    requiresDate: false,
    isHard: false,
    isMandatory: false,
  },
  {
    id: 'CS_ALAP',
    labelEn: 'As Late As Possible',
    labelAr: 'في أقرب وقت متأخر ممكن',
    shortEn: 'As Late As Possible',
    shortAr: 'في أقرب وقت متأخر',
    requiresDate: false,
    isHard: false,
    isMandatory: false,
  },
  {
    id: 'CS_MSO',
    labelEn: 'Start On',
    labelAr: 'البدء في',
    shortEn: 'Start On',
    shortAr: 'البدء في',
    requiresDate: true,
    isHard: true,
    isMandatory: false,
  },
  {
    id: 'CS_MSOA',
    labelEn: 'Start On or After',
    labelAr: 'البدء في أو بعد',
    shortEn: 'Start On or After',
    shortAr: 'البدء في أو بعد',
    requiresDate: true,
    isHard: false,
    isMandatory: false,
  },
  {
    id: 'CS_MSOB',
    labelEn: 'Start On or Before',
    labelAr: 'البدء في أو قبل',
    shortEn: 'Start On or Before',
    shortAr: 'البدء في أو قبل',
    requiresDate: true,
    isHard: false,
    isMandatory: false,
  },
  {
    id: 'CS_MS',
    labelEn: 'Mandatory Start',
    labelAr: 'بدء إلزامي',
    shortEn: 'Mandatory Start',
    shortAr: 'بدء إلزامي',
    requiresDate: true,
    isHard: true,
    isMandatory: true,
  },
  {
    id: 'CS_MEO',
    labelEn: 'Finish On',
    labelAr: 'الانتهاء في',
    shortEn: 'Finish On',
    shortAr: 'الانتهاء في',
    requiresDate: true,
    isHard: true,
    isMandatory: false,
  },
  {
    id: 'CS_MEOA',
    labelEn: 'Finish On or After',
    labelAr: 'الانتهاء في أو بعد',
    shortEn: 'Finish On or After',
    shortAr: 'الانتهاء في أو بعد',
    requiresDate: true,
    isHard: false,
    isMandatory: false,
  },
  {
    id: 'CS_MEOB',
    labelEn: 'Finish On or Before',
    labelAr: 'الانتهاء في أو قبل',
    shortEn: 'Finish On or Before',
    shortAr: 'الانتهاء في أو قبل',
    requiresDate: true,
    isHard: false,
    isMandatory: false,
  },
  {
    id: 'CS_MF',
    labelEn: 'Mandatory Finish',
    labelAr: 'انتهاء إلزامي',
    shortEn: 'Mandatory Finish',
    shortAr: 'انتهاء إلزامي',
    requiresDate: true,
    isHard: true,
    isMandatory: true,
  },
];

const OPTION_MAP: Record<P6ConstraintType, ConstraintOptionDef> = P6_CONSTRAINT_OPTIONS.reduce(
  (acc, opt) => {
    acc[opt.id] = opt;
    return acc;
  },
  {} as Record<P6ConstraintType, ConstraintOptionDef>,
);

/**
 * Migrates any saved StartPlan, MSP, or Primavera P6 XER constraint code to canonical P6ConstraintType.
 * Legacy mapping:
 *   ASAP -> NONE
 *   SNET -> CS_MSOA
 *   FNLT -> CS_MEOB
 *   MSO  -> CS_MSO
 *   MFO  -> CS_MEO
 */
export function normalizeConstraintType(raw: string | undefined | null): P6ConstraintType {
  if (!raw) return 'NONE';
  const key = raw.trim().toUpperCase().replace(/[\s\-]+/g, '_');
  switch (key) {
    case '':
    case 'NONE':
    case 'CS_NONE':
    case 'ASAP':
      return 'NONE';
    case 'CS_ALAP':
    case 'ALAP':
    case 'AS_LATE_AS_POSSIBLE':
      return 'CS_ALAP';
    case 'CS_MSO':
    case 'MSO':
    case 'START_ON':
      return 'CS_MSO';
    case 'CS_MSOA':
    case 'SNET':
    case 'START_ON_OR_AFTER':
    case 'START_NO_EARLIER_THAN':
      return 'CS_MSOA';
    case 'CS_MSOB':
    case 'SNLT':
    case 'START_ON_OR_BEFORE':
    case 'START_NO_LATER_THAN':
      return 'CS_MSOB';
    case 'CS_MS':
    case 'CS_MANDSTART':
    case 'MANDSTART':
    case 'MANDATORY_START':
    case 'MS':
      return 'CS_MS';
    case 'CS_MEO':
    case 'MFO':
    case 'FINISH_ON':
    case 'MUST_FINISH_ON':
      return 'CS_MEO';
    case 'CS_MEOA':
    case 'FNET':
    case 'FINISH_ON_OR_AFTER':
    case 'FINISH_NO_EARLIER_THAN':
      return 'CS_MEOA';
    case 'CS_MEOB':
    case 'FNLT':
    case 'FINISH_ON_OR_BEFORE':
    case 'FINISH_NO_LATER_THAN':
      return 'CS_MEOB';
    case 'CS_MF':
    case 'CS_MANDFIN':
    case 'MANDFIN':
    case 'MANDATORY_FINISH':
    case 'MF':
      return 'CS_MF';
    default:
      return 'NONE';
  }
}

/**
 * Strict parser for import pipelines (returns null when an unrecognized non-empty token is provided).
 */
export function parseConstraintTypeStrict(raw: string | undefined | null): P6ConstraintType | null {
  if (!raw || !raw.trim()) return 'NONE';
  const normalized = normalizeConstraintType(raw);
  const key = raw.trim().toUpperCase().replace(/[\s\-]+/g, '_');
  if (normalized === 'NONE' && key !== 'NONE' && key !== 'CS_NONE' && key !== 'ASAP') {
    return null;
  }
  return normalized;
}

/** Hard constraints flagged by DCMA #6: CS_MSO, CS_MEO, CS_MS, CS_MF. */
export function isHardConstraint(type: string | undefined | null): boolean {
  return OPTION_MAP[normalizeConstraintType(type)].isHard;
}

/** Mandatory constraints overriding network logic: CS_MS, CS_MF. */
export function isMandatoryConstraint(type: string | undefined | null): boolean {
  return OPTION_MAP[normalizeConstraintType(type)].isMandatory;
}

/** False only for NONE and CS_ALAP. */
export function constraintRequiresDate(type: string | undefined | null): boolean {
  return OPTION_MAP[normalizeConstraintType(type)].requiresDate;
}

export function getConstraintLabel(type: string | undefined | null, locale: Locale): string {
  const opt = OPTION_MAP[normalizeConstraintType(type)];
  return locale === 'ar' ? opt.labelAr : opt.labelEn;
}

export function getConstraintShortLabel(type: string | undefined | null, locale: Locale): string {
  const opt = OPTION_MAP[normalizeConstraintType(type)];
  return locale === 'ar' ? opt.shortAr : opt.shortEn;
}

/** Converts canonical constraint code to P6 XER `cstr_type` / `cstr_type2` string. */
export function toXerConstraintCode(type: string | undefined | null): string {
  const norm = normalizeConstraintType(type);
  return norm === 'NONE' ? '' : norm;
}

/** Maps Microsoft Project XML `<ConstraintType>` integer code (0..7) to P6ConstraintType. */
export function mspXmlConstraintToP6(code: number): P6ConstraintType {
  switch (code) {
    case 1:
      return 'CS_ALAP';
    case 2:
      return 'CS_MSO';
    case 3:
      return 'CS_MEO';
    case 4:
      return 'CS_MSOA';
    case 5:
      return 'CS_MSOB';
    case 6:
      return 'CS_MEOA';
    case 7:
      return 'CS_MEOB';
    case 0:
    default:
      return 'NONE';
  }
}

export interface NormalizedConstraintPair {
  primaryType: P6ConstraintType;
  primaryDate?: ISODateString;
  secondaryType: P6ConstraintType;
  secondaryDate?: ISODateString;
}

export function getActivityConstraintPair(
  act: Pick<
    Activity,
    'constraintType' | 'constraintDate' | 'secondaryConstraintType' | 'secondaryConstraintDate'
  >,
): NormalizedConstraintPair {
  const primaryType = normalizeConstraintType(act.constraintType);
  const secondaryType = normalizeConstraintType(act.secondaryConstraintType);
  return {
    primaryType,
    primaryDate: constraintRequiresDate(primaryType) ? act.constraintDate : undefined,
    secondaryType,
    secondaryDate: constraintRequiresDate(secondaryType) ? act.secondaryConstraintDate : undefined,
  };
}

export interface ConstraintPairValidation {
  ok: boolean;
  warningEn?: string;
  warningAr?: string;
}

/**
 * Validates a Primary + Secondary constraint combination for inline UI hints.
 */
export function validateConstraintPair(
  primaryRaw: ConstraintType | string | undefined | null,
  secondaryRaw: ConstraintType | string | undefined | null,
): ConstraintPairValidation {
  const p = normalizeConstraintType(primaryRaw);
  const s = normalizeConstraintType(secondaryRaw);

  if (p === 'NONE' || s === 'NONE') return { ok: true };

  if (p === s) {
    return {
      ok: false,
      warningEn: 'Secondary constraint should not duplicate Primary constraint.',
      warningAr: 'لا يجب أن يكرر القيد الثانوي نفس القيد الأساسي.',
    };
  }

  if (s === 'CS_ALAP' && constraintRequiresDate(p)) {
    return {
      ok: false,
      warningEn: 'As Late As Possible cannot be paired with a dated Primary constraint.',
      warningAr: 'لا يمكن الجمع بين قيد "أقرب وقت متأخر" وقيد أساسي مرتبط بتاريخ.',
    };
  }

  if (p === 'CS_ALAP' && isHardConstraint(s)) {
    return {
      ok: false,
      warningEn: 'Primary ALAP conflicts with a hard Secondary constraint.',
      warningAr: 'يتعارض القيد الأساسي (ALAP) مع قيد ثانوي صارم.',
    };
  }

  return { ok: true };
}
