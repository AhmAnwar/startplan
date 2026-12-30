import { describe, expect, it } from 'vitest';
import { buildSeedProjectBundle } from '@/db/seed';
import {
  DEFAULT_UNITS_OF_MEASURE,
  findMissingUnits,
  getDefaultUnitsOfMeasure,
  mergeUnitsIntoList,
  moveUnitItem,
  normalizeUnitAbbreviation,
  normalizeUnitsList,
  validateUnitAbbreviation,
} from '@/utils/unitsOfMeasure';
import {
  autoMapResourceHeaders,
  buildResourceImportPlan,
  parseResourceTsv,
} from '@/engine/resourceSpreadsheetImport';
import {
  parseAndValidateJsonBackup,
  serializeJsonBackup,
} from '@/engine/exporters/jsonBackup';

describe('Units of Measure (v3.2.1)', () => {
  it('seeds all 11 standard P6 + construction units with bilingual names', () => {
    expect(DEFAULT_UNITS_OF_MEASURE.length).toBe(11);
    const abbrs = DEFAULT_UNITS_OF_MEASURE.map((u) => u.abbreviation);
    expect(abbrs).toEqual([
      'hr',
      'day',
      'unit',
      'm3',
      'm2',
      'm',
      'ton',
      'kg',
      'LS',
      'bag',
      'pcs',
    ]);
    for (const u of DEFAULT_UNITS_OF_MEASURE) {
      expect(u.id.length).toBeGreaterThan(0);
      expect(u.nameEn.length).toBeGreaterThan(0);
      expect(u.nameAr.length).toBeGreaterThan(0);
    }
  });

  it('validates empty, whitespace, and case-insensitive duplicate abbreviations', () => {
    const list = getDefaultUnitsOfMeasure();
    expect(validateUnitAbbreviation('', list).ok).toBe(false);
    expect(validateUnitAbbreviation('   ', list).ok).toBe(false);

    const dup = validateUnitAbbreviation('ls', list);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.code).toBe('duplicate');

    const dupTrim = validateUnitAbbreviation('  KG ', list);
    expect(dupTrim.ok).toBe(false);

    // Editing the same item with its own abbreviation (even different casing) is allowed
    const lsItem = list.find((u) => u.abbreviation === 'LS')!;
    expect(validateUnitAbbreviation('ls', list, lsItem.id)).toEqual({ ok: true, value: 'ls' });

    expect(validateUnitAbbreviation('  gal  ', list)).toEqual({ ok: true, value: 'gal' });
  });

  it('normalizes unit abbreviations case-insensitively and preserves unknown units trimmed', () => {
    const list = getDefaultUnitsOfMeasure();
    expect(normalizeUnitAbbreviation('ls', list)).toBe('LS');
    expect(normalizeUnitAbbreviation('  KG ', list)).toBe('kg');
    expect(normalizeUnitAbbreviation('M3', list)).toBe('m3');
    expect(normalizeUnitAbbreviation('  drum ', list)).toBe('drum');
    expect(normalizeUnitAbbreviation('   ', list)).toBe('');
  });

  it('finds missing units deduplicated case-insensitively', () => {
    const list = getDefaultUnitsOfMeasure();
    const missing = findMissingUnits(['ls', 'drum', 'DRUM', 'gal', 'kg', '   ', 'Gal'], list);
    expect(missing).toEqual(['drum', 'gal']);
  });

  it('moves units up and down and respects array boundaries', () => {
    const list = getDefaultUnitsOfMeasure();
    const first = list[0]!;
    const second = list[1]!;
    const last = list[list.length - 1]!;
    const secondLast = list[list.length - 2]!;

    // Boundary no-ops
    expect(moveUnitItem(list, first.id, 'up').map((u) => u.id)).toEqual(list.map((u) => u.id));
    expect(moveUnitItem(list, last.id, 'down').map((u) => u.id)).toEqual(list.map((u) => u.id));

    // Move first down
    const movedDown = moveUnitItem(list, first.id, 'down');
    expect(movedDown[0]!.id).toBe(second.id);
    expect(movedDown[1]!.id).toBe(first.id);

    // Move last up
    const movedUp = moveUnitItem(list, last.id, 'up');
    expect(movedUp[movedUp.length - 2]!.id).toBe(last.id);
    expect(movedUp[movedUp.length - 1]!.id).toBe(secondLast.id);
  });

  it('normalizes persisted lists and merges backup units without duplicates', () => {
    const fallback = normalizeUnitsList('bad-data');
    expect(fallback.length).toBe(11);

    const cleaned = normalizeUnitsList([
      { id: 'u1', abbreviation: ' gal ', nameEn: 'Gallon', nameAr: 'جالون' },
      { id: 'u2', abbreviation: 'GAL', nameEn: 'Dup', nameAr: 'مكرر' },
      { id: 'u3', abbreviation: '   ', nameEn: 'Empty', nameAr: 'فارغ' },
    ]);
    expect(cleaned).toEqual([
      { id: 'u1', abbreviation: 'gal', nameEn: 'Gallon', nameAr: 'جالون' },
    ]);

    const merged = mergeUnitsIntoList(getDefaultUnitsOfMeasure(), [
      { id: 'x1', abbreviation: 'ls', nameEn: 'Dup LS', nameAr: 'مقطوعية' },
      { id: 'x2', abbreviation: 'drum', nameEn: 'Drum', nameAr: 'برميل' },
    ]);
    expect(merged.length).toBe(12);
    expect(merged[merged.length - 1]!.abbreviation).toBe('drum');
  });

  it('integrates with resourceSpreadsheetImport: normalizes ls -> LS and flags new unit drum', () => {
    const seed = buildSeedProjectBundle();
    const uom = getDefaultUnitsOfMeasure();
    const parsed = parseResourceTsv(
      [
        'Resource ID\tResource Name\tResource Type\tUnit\tStandard Rate\tCurrency',
        `M-UOM-LS\tTesting Package\tMaterial\tls\t5000\t${seed.project.baseCurrency}`,
        `M-UOM-DRUM\tBitumen Coating\tMaterial\tdrum\t180\t${seed.project.baseCurrency}`,
        `M-UOM-DRUM2\tPrimer Coating\tMaterial\tDRUM\t150\t${seed.project.baseCurrency}`,
      ].join('\n'),
      'resources',
    );
    const mapping = autoMapResourceHeaders(parsed.headers);
    const plan = buildResourceImportPlan({
      project: seed.project,
      calendars: seed.calendars,
      activities: seed.activities,
      existingResources: seed.resources,
      existingAssignments: seed.assignments,
      unitsOfMeasure: uom,
      conflictMode: 'upsert',
      resourcesRows: parsed.rows,
      resourcesMapping: mapping,
      idSeed: 'uom-test',
    });

    expect(plan.counts.errorResources).toBe(0);
    expect(plan.counts.newResources).toBe(3);

    const lsRow = plan.resourcePreviews.find((r) => r.code === 'M-UOM-LS')!;
    expect(lsRow.unitLabel).toBe('LS');
    expect(lsRow.resource?.unitLabel).toBe('LS');
    expect(lsRow.warnings).toEqual([]);

    const drumRow = plan.resourcePreviews.find((r) => r.code === 'M-UOM-DRUM')!;
    expect(drumRow.unitLabel).toBe('drum');
    expect(drumRow.warnings).toContain('New unit will be added to Units of Measure');

    // Deduplicated case-insensitively
    expect(plan.missingUnits).toEqual(['drum']);
  });

  it('round-trips optional unitsOfMeasure in JSON backup without breaking legacy backups', () => {
    const seed = buildSeedProjectBundle();
    const customUnits = [
      ...getDefaultUnitsOfMeasure(),
      { id: 'uom-gal', abbreviation: 'gal', nameEn: 'Gallon', nameAr: 'جالون' },
    ];
    const json = serializeJsonBackup([seed], [], [], customUnits);
    const parsed = parseAndValidateJsonBackup(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.envelope.unitsOfMeasure?.length).toBe(12);
    expect(parsed.envelope.unitsOfMeasure?.[11]?.abbreviation).toBe('gal');

    // Backup without unitsOfMeasure stays valid
    const legacyJson = serializeJsonBackup([seed], [], []);
    const legacyParsed = parseAndValidateJsonBackup(legacyJson);
    expect(legacyParsed.ok).toBe(true);
    if (!legacyParsed.ok) return;
    expect(legacyParsed.envelope.unitsOfMeasure).toBeUndefined();
  });
});
