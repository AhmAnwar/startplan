import { create } from 'zustand';
import type { ActiveView, GanttZoom, Locale, ThemeMode } from '@/types/domain';
import {
  createDefaultFilterConfig,
  createDefaultGroupBy,
  type FilterConfig,
  type GroupRule,
  type ScheduleLayout,
  type SortRule,
} from '@/types/codes';
import type { TcpiBasis } from '@/types/evm';
import type { FloatPathBasis } from '@/engine/multipleFloatPaths';
import type { TimeDisplayMode } from '@/engine/dateFormat';
import { applyDocumentDirection, applyThemeMode } from '@/i18n';
import { APP_SETTING_KEYS, loadUIPreferences, setSetting } from '@/db/repository';
import {
  WBS_COLUMN_MAP,
  buildColumnConfigFromPreset,
  getColumnMaxWidth,
  getDefaultColumnConfig,
  normalizeColumnConfig,
  type WbsColumnId,
  type WbsColumnPresetId,
  type WbsColumnState,
} from '@/engine/columnDefs';

import {
  buildRelationshipColumnsFromPreset,
  getDefaultRelationshipColumns,
  normalizeRelationshipColumns,
  type RelationshipColumnPresetId,
  type RelationshipColumnState,
} from '@/engine/relationshipColumns';
import {
  findMissingUnits,
  getDefaultUnitsOfMeasure,
  moveUnitItem,
  normalizeUnitsList,
  validateUnitAbbreviation,
  type UnitOfMeasure,
} from '@/utils/unitsOfMeasure';

const WBS_COLUMNS_STORAGE_KEY = 'startplan.wbsColumns.v1';
const RELATIONSHIP_COLUMNS_STORAGE_KEY = 'startplan.relationshipColumns.v1';
const TCPI_BASIS_STORAGE_KEY = 'startplan.tcpiBasis.v1';
const SCHEDULE_VIEW_MODE_STORAGE_KEY = 'startplan.scheduleViewMode.v1';
const TIME_DISPLAY_MODE_STORAGE_KEY = 'startplan.timeDisplayMode.v1';
const HIDE_EMPTY_WBS_STORAGE_KEY = 'startplan.hideEmptyWbs.v1';
const AUTO_SCHEDULE_STORAGE_KEY = 'startplan.autoSchedule.v1';
const LINE_NUMBERS_STORAGE_KEY = 'startplan.showLineNumbers.v1';
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'startplan.sidebarCollapsed.v1';
const UNITS_OF_MEASURE_STORAGE_KEY = 'startplan.unitsOfMeasure.v1';
const DETAILS_DOCK_STORAGE_KEY = 'startplan.detailsDock.v1';

interface PersistedDetailsDock {
  open: boolean;
  height: number;
}

function clampDockHeight(h: number): number {
  if (!Number.isFinite(h)) return 290;
  return Math.max(200, Math.min(460, Math.round(h)));
}

function loadPersistedDetailsDock(): PersistedDetailsDock {
  try {
    const raw =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(DETAILS_DOCK_STORAGE_KEY)
        : null;
    if (!raw) return { open: false, height: 290 };
    const parsed = JSON.parse(raw) as Partial<PersistedDetailsDock>;
    return {
      open: Boolean(parsed.open),
      height: clampDockHeight(Number(parsed.height ?? 290)),
    };
  } catch {
    return { open: false, height: 290 };
  }
}

function persistDetailsDock(state: PersistedDetailsDock): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(DETAILS_DOCK_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedUnitsOfMeasure(): UnitOfMeasure[] {
  try {
    const raw =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(UNITS_OF_MEASURE_STORAGE_KEY)
        : null;
    if (!raw) return getDefaultUnitsOfMeasure();
    return normalizeUnitsList(JSON.parse(raw));
  } catch {
    return getDefaultUnitsOfMeasure();
  }
}

function persistUnitsOfMeasure(list: UnitOfMeasure[]): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(UNITS_OF_MEASURE_STORAGE_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedSidebarCollapsed(): boolean {
  try {
    return typeof window !== 'undefined'
      ? window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true'
      : false;
  } catch {
    return false;
  }
}

function persistSidebarCollapsed(value: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, value ? 'true' : 'false');
    }
  } catch {
    // Ignore storage errors
  }
}

export type ScheduleViewMode = 'split' | 'table_only' | 'gantt_only';
export type P6DetailsTab =
  | 'general'
  | 'status'
  | 'relationships'
  | 'resources'
  | 'expenses'
  | 'codes'
  | 'steps'
  | 'notebook'
  | 'summary';
export type InspectorTab = P6DetailsTab | 'details';

export function normalizeDetailsTab(tab: InspectorTab | undefined): P6DetailsTab {
  if (!tab || tab === 'details') return 'general';
  return tab;
}
export type QuickAssignMode = 'resources' | 'predecessors' | 'successors' | 'codes';

function loadPersistedLineNumbers(): boolean {
  try {
    return typeof window !== 'undefined'
      ? window.localStorage.getItem(LINE_NUMBERS_STORAGE_KEY) === 'true'
      : false;
  } catch {
    return false;
  }
}

function persistLineNumbers(value: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LINE_NUMBERS_STORAGE_KEY, value ? 'true' : 'false');
    }
  } catch {
    // Ignore storage errors
  }
}

export interface ActivityClipboard {
  mode: 'copy' | 'cut';
  activityIds: string[];
}

function loadPersistedAutoSchedule(): boolean {
  try {
    const raw =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(AUTO_SCHEDULE_STORAGE_KEY)
        : null;
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

function persistAutoSchedule(value: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(AUTO_SCHEDULE_STORAGE_KEY, value ? 'true' : 'false');
    }
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedHideEmptyWbs(): boolean {
  try {
    const raw =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(HIDE_EMPTY_WBS_STORAGE_KEY)
        : null;
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

function persistHideEmptyWbs(value: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(HIDE_EMPTY_WBS_STORAGE_KEY, value ? 'true' : 'false');
    }
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedTimeDisplayMode(): TimeDisplayMode {
  try {
    const raw =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(TIME_DISPLAY_MODE_STORAGE_KEY)
        : null;
    if (raw === '24h' || raw === '12h' || raw === 'hidden') return raw;
    return 'hidden';
  } catch {
    return 'hidden';
  }
}

function loadPersistedScheduleViewMode(): ScheduleViewMode {
  try {
    const raw =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(SCHEDULE_VIEW_MODE_STORAGE_KEY)
        : null;
    if (raw === 'table_only' || raw === 'gantt_only' || raw === 'split') return raw;
    return 'split';
  } catch {
    return 'split';
  }
}

function loadPersistedTcpiBasis(): TcpiBasis {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(TCPI_BASIS_STORAGE_KEY) : null;
    return raw === 'eac' ? 'eac' : 'bac';
  } catch {
    return 'bac';
  }
}

function loadPersistedColumns(): WbsColumnState[] {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(WBS_COLUMNS_STORAGE_KEY) : null;
    if (!raw) return getDefaultColumnConfig();
    return normalizeColumnConfig(JSON.parse(raw));
  } catch {
    return getDefaultColumnConfig();
  }
}

function loadPersistedRelColumns(): RelationshipColumnState[] {
  try {
    const raw =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(RELATIONSHIP_COLUMNS_STORAGE_KEY)
        : null;
    if (!raw) return getDefaultRelationshipColumns();
    return normalizeRelationshipColumns(JSON.parse(raw));
  } catch {
    return getDefaultRelationshipColumns();
  }
}

function persistRelColumns(config: RelationshipColumnState[]): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(RELATIONSHIP_COLUMNS_STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // Ignore storage errors
  }
}

function persistColumns(config: WbsColumnState[]): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(WBS_COLUMNS_STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // Ignore storage quota errors
  }
}

interface UIState {
  locale: Locale;
  theme: ThemeMode;
  activeView: ActiveView;
  zoom: GanttZoom;
  showCritical: boolean;
  showBaseline: boolean;
  showLinks: boolean;
  showDataDate: boolean;
  selectedActivityId: string | null;
  selectedActivityIds: string[];
  selectionAnchorId: string | null;
  selectedWbsId: string | null;
  clipboard: ActivityClipboard | null;
  spreadsheetImportOpen: boolean;
  resourceImportModalOpen: boolean;
  unitsOfMeasure: UnitOfMeasure[];
  unitsOfMeasureModalOpen: boolean;
  pasteModalTargetWbsId: string | null;
  quickAssignMode: QuickAssignMode | null;
  renumberModalOpen: boolean;
  fillDownModalOpen: boolean;
  showLineNumbers: boolean;
  sidebarCollapsed: boolean;
  inspectorActivityId: string | null;
  inspectorTab: P6DetailsTab;
  detailsDockOpen: boolean;
  detailsDockHeight: number;
  columnChooserOpen: boolean;
  printModalOpen: boolean;
  activityCodesModalOpen: boolean;
  groupFilterModalOpen: boolean;
  columnConfig: WbsColumnState[];
  relationshipColumns: RelationshipColumnState[];
  groupBy: GroupRule[];
  sortBy: SortRule[];
  filterConfig: FilterConfig;
  collapsedGroupIds: string[];
  scheduleViewMode: ScheduleViewMode;
  timeDisplayMode: TimeDisplayMode;
  globalChangeOpen: boolean;
  scheduleF9Open: boolean;
  hideEmptyWbsWhenFiltered: boolean;
  autoSchedule: boolean;
  scheduleDirty: boolean;
  activeLayoutId: string | null;
  dcmaTab: 'dcma' | 'oos' | 'f9log';
  tcpiBasis: TcpiBasis;
  floatPathsMode: 'off' | 'all' | number;
  floatPathBasis: FloatPathBasis;
  shortcutsOpen: boolean;
  resetConfirmOpen: boolean;
  toast: { id: number; message: string; kind: 'info' | 'success' | 'error' } | null;
  initialized: boolean;
  initPreferences: () => Promise<void>;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setActiveView: (view: ActiveView) => void;
  setZoom: (zoom: GanttZoom) => void;
  toggleShowCritical: () => void;
  toggleShowBaseline: () => void;
  toggleShowLinks: () => void;
  toggleShowDataDate: () => void;
  setSelectedActivityId: (id: string | null) => void;
  toggleSelectedActivityId: (id: string) => void;
  setSelectedActivityIds: (ids: string[], anchorId?: string | null) => void;
  setSelectedWbsId: (id: string | null) => void;
  setClipboard: (clip: ActivityClipboard | null) => void;
  setSpreadsheetImportOpen: (open: boolean) => void;
  setResourceImportModalOpen: (open: boolean) => void;
  setUnitsOfMeasureModalOpen: (open: boolean) => void;
  addUnitOfMeasure: (unit: {
    abbreviation: string;
    nameEn: string;
    nameAr: string;
  }) => { ok: boolean; id?: string; error?: string };
  updateUnitOfMeasure: (
    id: string,
    patch: Partial<Pick<UnitOfMeasure, 'abbreviation' | 'nameEn' | 'nameAr'>>,
  ) => { ok: boolean; error?: string };
  deleteUnitOfMeasure: (id: string) => { ok: boolean; error?: string };
  moveUnitOfMeasure: (id: string, direction: 'up' | 'down') => void;
  ensureUnitsExist: (abbrs: readonly string[]) => UnitOfMeasure[];
  setUnitsOfMeasure: (list: UnitOfMeasure[]) => void;
  resetUnitsOfMeasure: () => void;
  setPasteModalTargetWbsId: (wbsId: string | null) => void;
  setQuickAssignMode: (mode: QuickAssignMode | null) => void;
  setRenumberModalOpen: (open: boolean) => void;
  setFillDownModalOpen: (open: boolean) => void;
  toggleShowLineNumbers: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebarCollapsed: () => void;
  setInspectorActivityId: (id: string | null, tab?: InspectorTab) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setDetailsDockOpen: (open: boolean) => void;
  toggleDetailsDock: () => void;
  setDetailsDockHeight: (height: number) => void;
  setColumnChooserOpen: (open: boolean) => void;
  setPrintModalOpen: (open: boolean) => void;
  setActivityCodesModalOpen: (open: boolean) => void;
  setGroupFilterModalOpen: (open: boolean) => void;
  setColumnConfig: (config: WbsColumnState[]) => void;
  setRelationshipColumns: (config: RelationshipColumnState[]) => void;
  applyRelationshipPreset: (presetId: RelationshipColumnPresetId) => void;
  resetRelationshipColumns: () => void;
  applyColumnPreset: (presetId: WbsColumnPresetId) => void;
  resetColumnConfig: () => void;
  resizeColumn: (colId: WbsColumnId, width: number) => void;
  setGroupBy: (groupBy: GroupRule[]) => void;
  setSortBy: (sortBy: SortRule[]) => void;
  setFilterConfig: (filterConfig: FilterConfig) => void;
  toggleGroupCollapse: (groupId: string) => void;
  setCollapsedGroupIds: (ids: string[]) => void;
  setScheduleViewMode: (mode: ScheduleViewMode) => void;
  setTimeDisplayMode: (mode: TimeDisplayMode) => void;
  setGlobalChangeOpen: (open: boolean) => void;
  setScheduleF9Open: (open: boolean) => void;
  setHideEmptyWbsWhenFiltered: (hide: boolean) => void;
  toggleHideEmptyWbsWhenFiltered: () => void;
  setAutoSchedule: (enabled: boolean) => void;
  setScheduleDirty: (dirty: boolean) => void;
  applyScheduleLayout: (layout: ScheduleLayout) => void;
  resetLayoutState: () => void;
  setDcmaTab: (tab: 'dcma' | 'oos' | 'f9log') => void;
  setTcpiBasis: (basis: TcpiBasis) => void;
  setFloatPathsMode: (mode: 'off' | 'all' | number) => void;
  setFloatPathBasis: (basis: FloatPathBasis) => void;
  setShortcutsOpen: (open: boolean) => void;
  setResetConfirmOpen: (open: boolean) => void;
  showToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
  clearToast: () => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useUIStore = create<UIState>((set, get) => ({
  locale: 'en',
  theme: 'light',
  activeView: 'schedule',
  zoom: 'week',
  showCritical: true,
  showBaseline: true,
  showLinks: true,
  showDataDate: true,
  selectedActivityId: null,
  selectedActivityIds: [],
  selectionAnchorId: null,
  selectedWbsId: null,
  clipboard: null,
  spreadsheetImportOpen: false,
  resourceImportModalOpen: false,
  unitsOfMeasure: loadPersistedUnitsOfMeasure(),
  unitsOfMeasureModalOpen: false,
  pasteModalTargetWbsId: null,
  quickAssignMode: null,
  renumberModalOpen: false,
  fillDownModalOpen: false,
  showLineNumbers: loadPersistedLineNumbers(),
  sidebarCollapsed: loadPersistedSidebarCollapsed(),
  inspectorActivityId: null,
  inspectorTab: 'general',
  detailsDockOpen: loadPersistedDetailsDock().open,
  detailsDockHeight: loadPersistedDetailsDock().height,
  columnChooserOpen: false,
  printModalOpen: false,
  activityCodesModalOpen: false,
  groupFilterModalOpen: false,
  columnConfig: loadPersistedColumns(),
  relationshipColumns: loadPersistedRelColumns(),
  groupBy: createDefaultGroupBy(),
  sortBy: [],
  filterConfig: createDefaultFilterConfig(),
  collapsedGroupIds: [],
  scheduleViewMode: loadPersistedScheduleViewMode(),
  timeDisplayMode: loadPersistedTimeDisplayMode(),
  globalChangeOpen: false,
  scheduleF9Open: false,
  hideEmptyWbsWhenFiltered: loadPersistedHideEmptyWbs(),
  autoSchedule: loadPersistedAutoSchedule(),
  scheduleDirty: false,
  activeLayoutId: null,
  dcmaTab: 'dcma',
  tcpiBasis: loadPersistedTcpiBasis(),
  floatPathsMode: 'off',
  floatPathBasis: 'total_float',
  shortcutsOpen: false,
  resetConfirmOpen: false,
  toast: null,
  initialized: false,

  initPreferences: async () => {
    const prefs = await loadUIPreferences();
    const locale: Locale = prefs.locale ?? 'en';
    const theme: ThemeMode = prefs.theme ?? 'light';
    applyDocumentDirection(locale);
    applyThemeMode(theme);
    set({ locale, theme, initialized: true });
  },

  setLocale: (locale) => {
    applyDocumentDirection(locale);
    set({ locale });
    void setSetting(APP_SETTING_KEYS.locale, locale);
  },

  toggleLocale: () => {
    const next: Locale = get().locale === 'en' ? 'ar' : 'en';
    get().setLocale(next);
  },

  setTheme: (theme) => {
    applyThemeMode(theme);
    set({ theme });
    void setSetting(APP_SETTING_KEYS.theme, theme);
  },

  toggleTheme: () => {
    const next: ThemeMode = get().theme === 'light' ? 'dark' : 'light';
    get().setTheme(next);
  },

  setActiveView: (activeView) => set({ activeView }),
  setZoom: (zoom) => set({ zoom }),
  toggleShowCritical: () => set((s) => ({ showCritical: !s.showCritical })),
  toggleShowBaseline: () => set((s) => ({ showBaseline: !s.showBaseline })),
  toggleShowLinks: () => set((s) => ({ showLinks: !s.showLinks })),
  toggleShowDataDate: () => set((s) => ({ showDataDate: !s.showDataDate })),
  setSelectedActivityId: (selectedActivityId) =>
    set({
      selectedActivityId,
      selectedActivityIds: selectedActivityId ? [selectedActivityId] : [],
      selectionAnchorId: selectedActivityId,
      ...(selectedActivityId ? { selectedWbsId: null } : {}),
    }),
  toggleSelectedActivityId: (id) =>
    set((s) => {
      const exists = s.selectedActivityIds.includes(id);
      const next = exists
        ? s.selectedActivityIds.filter((x) => x !== id)
        : [...s.selectedActivityIds, id];
      return {
        selectedActivityIds: next,
        selectedActivityId: next[next.length - 1] ?? null,
        selectionAnchorId: id,
        selectedWbsId: null,
      };
    }),
  setSelectedActivityIds: (ids, anchorId) =>
    set((s) => ({
      selectedActivityIds: ids,
      selectedActivityId: ids[ids.length - 1] ?? null,
      selectionAnchorId: anchorId !== undefined ? anchorId : s.selectionAnchorId,
      selectedWbsId: ids.length > 0 ? null : s.selectedWbsId,
    })),
  setSelectedWbsId: (selectedWbsId) =>
    set(
      selectedWbsId
        ? {
            selectedWbsId,
            selectedActivityId: null,
            selectedActivityIds: [],
            selectionAnchorId: null,
          }
        : { selectedWbsId: null },
    ),
  setClipboard: (clipboard) => set({ clipboard }),
  setSpreadsheetImportOpen: (spreadsheetImportOpen) => set({ spreadsheetImportOpen }),
  setResourceImportModalOpen: (resourceImportModalOpen) => set({ resourceImportModalOpen }),
  setUnitsOfMeasureModalOpen: (unitsOfMeasureModalOpen) => set({ unitsOfMeasureModalOpen }),
  addUnitOfMeasure: ({ abbreviation, nameEn, nameAr }) => {
    const list = get().unitsOfMeasure;
    const isAr = get().locale === 'ar';
    const check = validateUnitAbbreviation(abbreviation, list);
    if (!check.ok) {
      return { ok: false, error: isAr ? check.messageAr : check.messageEn };
    }
    const id = `uom-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const nextItem: UnitOfMeasure = {
      id,
      abbreviation: check.value,
      nameEn: nameEn.trim() || check.value,
      nameAr: nameAr.trim() || nameEn.trim() || check.value,
    };
    const next = [...list, nextItem];
    persistUnitsOfMeasure(next);
    set({ unitsOfMeasure: next });
    return { ok: true, id };
  },
  updateUnitOfMeasure: (id, patch) => {
    const list = get().unitsOfMeasure;
    const idx = list.findIndex((u) => u.id === id);
    if (idx === -1) return { ok: false, error: 'Unit not found' };
    const current = list[idx]!;
    const isAr = get().locale === 'ar';
    let nextAbbr = current.abbreviation;
    if (patch.abbreviation !== undefined) {
      const check = validateUnitAbbreviation(patch.abbreviation, list, id);
      if (!check.ok) {
        return { ok: false, error: isAr ? check.messageAr : check.messageEn };
      }
      nextAbbr = check.value;
    }
    const nextItem: UnitOfMeasure = {
      ...current,
      abbreviation: nextAbbr,
      nameEn: patch.nameEn !== undefined ? patch.nameEn.trim() || nextAbbr : current.nameEn,
      nameAr:
        patch.nameAr !== undefined
          ? patch.nameAr.trim() || (patch.nameEn?.trim() || nextAbbr)
          : current.nameAr,
    };
    const next = [...list];
    next[idx] = nextItem;
    persistUnitsOfMeasure(next);
    set({ unitsOfMeasure: next });
    return { ok: true };
  },
  deleteUnitOfMeasure: (id) => {
    const list = get().unitsOfMeasure;
    const isAr = get().locale === 'ar';
    if (list.length <= 1) {
      return {
        ok: false,
        error: isAr
          ? 'يجب الاحتفاظ بوحدة قياس واحدة على الأقل.'
          : 'At least one unit of measure must remain.',
      };
    }
    const next = list.filter((u) => u.id !== id);
    if (next.length === list.length) return { ok: false, error: 'Unit not found' };
    persistUnitsOfMeasure(next);
    set({ unitsOfMeasure: next });
    return { ok: true };
  },
  moveUnitOfMeasure: (id, direction) => {
    const next = moveUnitItem(get().unitsOfMeasure, id, direction);
    persistUnitsOfMeasure(next);
    set({ unitsOfMeasure: next });
  },
  ensureUnitsExist: (abbrs) => {
    const current = get().unitsOfMeasure;
    const missing = findMissingUnits(abbrs, current);
    if (missing.length === 0) return [];
    const added: UnitOfMeasure[] = missing.map((abbr, i) => ({
      id: `uom-imp-${Date.now()}-${i}`,
      abbreviation: abbr,
      nameEn: abbr,
      nameAr: abbr,
    }));
    const next = [...current, ...added];
    persistUnitsOfMeasure(next);
    set({ unitsOfMeasure: next });
    return added;
  },
  setUnitsOfMeasure: (list) => {
    const normalized = normalizeUnitsList(list);
    persistUnitsOfMeasure(normalized);
    set({ unitsOfMeasure: normalized });
  },
  resetUnitsOfMeasure: () => {
    const defaults = getDefaultUnitsOfMeasure();
    persistUnitsOfMeasure(defaults);
    set({ unitsOfMeasure: defaults });
  },
  setPasteModalTargetWbsId: (pasteModalTargetWbsId) => set({ pasteModalTargetWbsId }),
  setQuickAssignMode: (quickAssignMode) => set({ quickAssignMode }),
  setRenumberModalOpen: (renumberModalOpen) => set({ renumberModalOpen }),
  setFillDownModalOpen: (fillDownModalOpen) => set({ fillDownModalOpen }),
  toggleShowLineNumbers: () => {
    const next = !get().showLineNumbers;
    persistLineNumbers(next);
    set({ showLineNumbers: next });
  },
  setSidebarCollapsed: (sidebarCollapsed) => {
    persistSidebarCollapsed(sidebarCollapsed);
    set({ sidebarCollapsed });
  },
  toggleSidebarCollapsed: () => {
    const next = !get().sidebarCollapsed;
    persistSidebarCollapsed(next);
    set({ sidebarCollapsed: next });
  },
  setInspectorActivityId: (inspectorActivityId, tab) =>
    set((s) => ({
      inspectorActivityId,
      inspectorTab: inspectorActivityId
        ? tab
          ? normalizeDetailsTab(tab)
          : s.inspectorTab
        : 'general',
    })),
  setInspectorTab: (inspectorTab) => set({ inspectorTab: normalizeDetailsTab(inspectorTab) }),
  setDetailsDockOpen: (detailsDockOpen) => {
    const height = get().detailsDockHeight;
    persistDetailsDock({ open: detailsDockOpen, height });
    set({ detailsDockOpen });
  },
  toggleDetailsDock: () => {
    const next = !get().detailsDockOpen;
    const height = get().detailsDockHeight;
    persistDetailsDock({ open: next, height });
    set({ detailsDockOpen: next });
  },
  setDetailsDockHeight: (height) => {
    const clamped = clampDockHeight(height);
    const open = get().detailsDockOpen;
    persistDetailsDock({ open, height: clamped });
    set({ detailsDockHeight: clamped });
  },
  setColumnChooserOpen: (columnChooserOpen) => set({ columnChooserOpen }),
  setPrintModalOpen: (printModalOpen) => set({ printModalOpen }),
  setActivityCodesModalOpen: (activityCodesModalOpen) => set({ activityCodesModalOpen }),
  setGroupFilterModalOpen: (groupFilterModalOpen) => set({ groupFilterModalOpen }),
  setGroupBy: (groupBy) => set({ groupBy: groupBy.slice(0, 3), collapsedGroupIds: [] }),
  setSortBy: (sortBy) => set({ sortBy }),
  setFilterConfig: (filterConfig) => set({ filterConfig }),
  toggleGroupCollapse: (groupId) =>
    set((s) => ({
      collapsedGroupIds: s.collapsedGroupIds.includes(groupId)
        ? s.collapsedGroupIds.filter((id) => id !== groupId)
        : [...s.collapsedGroupIds, groupId],
    })),
  setCollapsedGroupIds: (collapsedGroupIds) => set({ collapsedGroupIds }),
  setScheduleViewMode: (scheduleViewMode) => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(SCHEDULE_VIEW_MODE_STORAGE_KEY, scheduleViewMode);
      }
    } catch {
      // Ignore storage errors
    }
    set({ scheduleViewMode });
  },
  setTimeDisplayMode: (timeDisplayMode) => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(TIME_DISPLAY_MODE_STORAGE_KEY, timeDisplayMode);
      }
    } catch {
      // Ignore storage errors
    }
    set({ timeDisplayMode });
  },
  setGlobalChangeOpen: (globalChangeOpen) => set({ globalChangeOpen }),
  setScheduleF9Open: (scheduleF9Open) => set({ scheduleF9Open }),
  setHideEmptyWbsWhenFiltered: (hideEmptyWbsWhenFiltered) => {
    persistHideEmptyWbs(hideEmptyWbsWhenFiltered);
    set({ hideEmptyWbsWhenFiltered });
  },
  toggleHideEmptyWbsWhenFiltered: () => {
    const next = !get().hideEmptyWbsWhenFiltered;
    persistHideEmptyWbs(next);
    set({ hideEmptyWbsWhenFiltered: next });
  },
  setAutoSchedule: (autoSchedule) => {
    persistAutoSchedule(autoSchedule);
    set({ autoSchedule });
  },
  setScheduleDirty: (scheduleDirty) => set({ scheduleDirty }),
  applyScheduleLayout: (layout) => {
    const visibleSet = new Set(layout.visibleColumns);
    const ordered: WbsColumnState[] = [];
    for (const id of layout.visibleColumns) {
      const colId = id as WbsColumnId;
      ordered.push({
        id: colId,
        visible: true,
        width: layout.columnWidths[id] ?? WBS_COLUMN_MAP[colId]?.defaultWidth ?? 108,
      });
    }
    for (const c of get().columnConfig) {
      if (!visibleSet.has(c.id)) {
        ordered.push({
          id: c.id,
          visible: false,
          width: layout.columnWidths[c.id] ?? c.width,
        });
      }
    }
    const normalized = normalizeColumnConfig(ordered);
    persistColumns(normalized);
    const nextHideEmpty =
      layout.hideEmptyWbsWhenFiltered !== undefined
        ? layout.hideEmptyWbsWhenFiltered
        : get().hideEmptyWbsWhenFiltered;
    persistHideEmptyWbs(nextHideEmpty);
    set({
      columnConfig: normalized,
      groupBy: layout.groupBy.length > 0 ? layout.groupBy : createDefaultGroupBy(),
      sortBy: layout.sortBy ?? [],
      filterConfig: layout.filterConfig ?? createDefaultFilterConfig(),
      hideEmptyWbsWhenFiltered: nextHideEmpty,
      collapsedGroupIds: [],
      activeLayoutId: layout.id,
    });
  },
  resetLayoutState: () => {
    const def = getDefaultColumnConfig();
    persistColumns(def);
    persistHideEmptyWbs(true);
    set({
      columnConfig: def,
      groupBy: createDefaultGroupBy(),
      sortBy: [],
      filterConfig: createDefaultFilterConfig(),
      hideEmptyWbsWhenFiltered: true,
      collapsedGroupIds: [],
      activeLayoutId: null,
    });
  },
  setColumnConfig: (next) => {
    const normalized = normalizeColumnConfig(next);
    persistColumns(normalized);
    set({ columnConfig: normalized });
  },
  setRelationshipColumns: (next) => {
    const normalized = normalizeRelationshipColumns(next);
    persistRelColumns(normalized);
    set({ relationshipColumns: normalized });
  },
  applyRelationshipPreset: (presetId) => {
    const next = buildRelationshipColumnsFromPreset(presetId);
    persistRelColumns(next);
    set({ relationshipColumns: next });
  },
  resetRelationshipColumns: () => {
    const next = getDefaultRelationshipColumns();
    persistRelColumns(next);
    set({ relationshipColumns: next });
  },
  applyColumnPreset: (presetId) => {
    const next = buildColumnConfigFromPreset(presetId);
    persistColumns(next);
    set({ columnConfig: next });
  },
  resetColumnConfig: () => {
    const next = getDefaultColumnConfig();
    persistColumns(next);
    set({ columnConfig: next });
  },
  resizeColumn: (colId, width) => {
    const def = WBS_COLUMN_MAP[colId];
    const minW = def?.minWidth ?? 40;
    const maxW = getColumnMaxWidth(colId);
    const clamped = Math.max(minW, Math.min(maxW, Math.round(width)));
    const next = get().columnConfig.map((c) =>
      c.id === colId
        ? {
            ...c,
            width: clamped,
            ...(c.override?.widthPx !== undefined
              ? { override: { ...c.override, widthPx: clamped } }
              : {}),
          }
        : c,
    );
    persistColumns(next);
    set({ columnConfig: next });
  },
  setDcmaTab: (dcmaTab) => set({ dcmaTab }),
  setTcpiBasis: (tcpiBasis) => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(TCPI_BASIS_STORAGE_KEY, tcpiBasis);
      }
    } catch {
      // Ignore storage errors
    }
    set({ tcpiBasis });
  },
  setFloatPathsMode: (floatPathsMode) => set({ floatPathsMode }),
  setFloatPathBasis: (floatPathBasis) => set({ floatPathBasis }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setResetConfirmOpen: (resetConfirmOpen) => set({ resetConfirmOpen }),

  showToast: (message, kind = 'info') => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: { id: Date.now(), message, kind } });
    toastTimer = setTimeout(() => {
      set({ toast: null });
    }, 3200);
  },

  clearToast: () => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: null });
  },
}));
