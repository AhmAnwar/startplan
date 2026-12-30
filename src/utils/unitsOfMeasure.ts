/**
 * Managed Units of Measure helper (StartPlan v3.2.1).
 * Modeled after Primavera P6 Admin Categories → Units of Measure.
 * Pure TypeScript — zero React / Dexie / DOM imports.
 */

export interface UnitOfMeasure {
  id: string;
  abbreviation: string;
  nameEn: string;
  nameAr: string;
}

export const DEFAULT_UNITS_OF_MEASURE: readonly UnitOfMeasure[] = [
  { id: 'uom-hr', abbreviation: 'hr', nameEn: 'Hour', nameAr: 'ساعة' },
  { id: 'uom-day', abbreviation: 'day', nameEn: 'Day', nameAr: 'يوم' },
  { id: 'uom-unit', abbreviation: 'unit', nameEn: 'Unit', nameAr: 'وحدة' },
  { id: 'uom-m3', abbreviation: 'm3', nameEn: 'Cubic Meter', nameAr: 'متر مكعب' },
  { id: 'uom-m2', abbreviation: 'm2', nameEn: 'Square Meter', nameAr: 'متر مربع' },
  { id: 'uom-m', abbreviation: 'm', nameEn: 'Linear Meter', nameAr: 'متر طولي' },
  { id: 'uom-ton', abbreviation: 'ton', nameEn: 'Ton', nameAr: 'طن' },
  { id: 'uom-kg', abbreviation: 'kg', nameEn: 'Kilogram', nameAr: 'كيلوجرام' },
  { id: 'uom-ls', abbreviation: 'LS', nameEn: 'Lump Sum', nameAr: 'مقطوعية' },
  { id: 'uom-bag', abbreviation: 'bag', nameEn: 'Bag', nameAr: 'شكارة' },
  { id: 'uom-pcs', abbreviation: 'pcs', nameEn: 'Pieces', nameAr: 'قطعة' },
];

export function getDefaultUnitsOfMeasure(): UnitOfMeasure[] {
  return DEFAULT_UNITS_OF_MEASURE.map((u) => ({ ...u }));
}

export function findUnitByAbbreviation(
  raw: string,
  list: readonly UnitOfMeasure[],
): UnitOfMeasure | undefined {
  const key = raw.trim().toLowerCase();
  if (!key) return undefined;
  return list.find((u) => u.abbreviation.trim().toLowerCase() === key);
}

/**
 * Matches an incoming unit string case-insensitively to its canonical abbreviation
 * in the managed Units of Measure list (e.g. `ls` -> `LS`, `KG` -> `kg`).
 * Returns trimmed input unchanged if not found.
 */
export function normalizeUnitAbbreviation(
  raw: string,
  list: readonly UnitOfMeasure[],
): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const match = findUnitByAbbreviation(trimmed, list);
  return match ? match.abbreviation : trimmed;
}

/**
 * Returns deduplicated (case-insensitive) non-empty unit abbreviations from `rawUnits`
 * that do not currently exist in `list`.
 */
export function findMissingUnits(
  rawUnits: readonly string[],
  list: readonly UnitOfMeasure[],
): string[] {
  const known = new Set(list.map((u) => u.abbreviation.trim().toLowerCase()));
  const missing: string[] = [];
  for (const raw of rawUnits) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (known.has(key)) continue;
    known.add(key);
    missing.push(trimmed);
  }
  return missing;
}

export type UnitValidationResult =
  | { ok: true; value: string }
  | { ok: false; code: 'empty' | 'duplicate'; messageEn: string; messageAr: string };

/**
 * Validates that a unit abbreviation is non-empty, trimmed, and unique (case-insensitive).
 */
export function validateUnitAbbreviation(
  abbr: string,
  list: readonly UnitOfMeasure[],
  editingId?: string,
): UnitValidationResult {
  const value = abbr.trim();
  if (!value) {
    return {
      ok: false,
      code: 'empty',
      messageEn: 'Unit abbreviation cannot be empty.',
      messageAr: 'اختصار الوحدة لا يمكن أن يكون فارغاً.',
    };
  }
  const key = value.toLowerCase();
  const conflict = list.find(
    (u) => u.id !== editingId && u.abbreviation.trim().toLowerCase() === key,
  );
  if (conflict) {
    return {
      ok: false,
      code: 'duplicate',
      messageEn: `Unit abbreviation "${value}" already exists (${conflict.abbreviation}).`,
      messageAr: `اختصار الوحدة "${value}" موجود بالفعل (${conflict.abbreviation}).`,
    };
  }
  return { ok: true, value };
}

/**
 * Shifts a unit up or down by one slot. Returns a new array (or a shallow copy if at edge).
 */
export function moveUnitItem(
  list: readonly UnitOfMeasure[],
  id: string,
  direction: 'up' | 'down',
): UnitOfMeasure[] {
  const idx = list.findIndex((u) => u.id === id);
  if (idx === -1) return [...list];
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= list.length) return [...list];
  const next = [...list];
  const temp = next[idx]!;
  next[idx] = next[targetIdx]!;
  next[targetIdx] = temp;
  return next;
}

/**
 * Safely normalizes an unknown JSON array (from localStorage or backup) into a clean
 * deduplicated list of UnitOfMeasure entries. Falls back to defaults when invalid/empty.
 */
export function normalizeUnitsList(raw: unknown): UnitOfMeasure[] {
  if (!Array.isArray(raw)) return getDefaultUnitsOfMeasure();
  const seen = new Set<string>();
  const out: UnitOfMeasure[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const abbr = typeof rec['abbreviation'] === 'string' ? rec['abbreviation'].trim() : '';
    if (!abbr) continue;
    const key = abbr.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const id =
      typeof rec['id'] === 'string' && rec['id'].trim()
        ? rec['id'].trim()
        : `uom-${key.replace(/[^a-z0-9]+/g, '-')}-${i}`;
    const nameEn =
      typeof rec['nameEn'] === 'string' && rec['nameEn'].trim() ? rec['nameEn'].trim() : abbr;
    const nameAr =
      typeof rec['nameAr'] === 'string' && rec['nameAr'].trim() ? rec['nameAr'].trim() : nameEn;
    out.push({ id, abbreviation: abbr, nameEn, nameAr });
  }
  return out.length > 0 ? out : getDefaultUnitsOfMeasure();
}

/**
 * Merges incoming units into an existing list without duplicating abbreviations (case-insensitive).
 */
export function mergeUnitsIntoList(
  existing: readonly UnitOfMeasure[],
  incoming: readonly UnitOfMeasure[],
): UnitOfMeasure[] {
  const out = existing.map((u) => ({ ...u }));
  const seen = new Set(out.map((u) => u.abbreviation.trim().toLowerCase()));
  for (const u of incoming) {
    const abbr = u.abbreviation.trim();
    if (!abbr) continue;
    const key = abbr.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: u.id || `uom-${Date.now()}-${out.length}`,
      abbreviation: abbr,
      nameEn: u.nameEn.trim() || abbr,
      nameAr: u.nameAr.trim() || u.nameEn.trim() || abbr,
    });
  }
  return out;
}
