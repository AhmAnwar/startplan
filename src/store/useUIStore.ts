import { create } from 'zustand';
import type { ActiveView, GanttZoom, Locale, ThemeMode } from '@/types/domain';
import { applyDocumentDirection, applyThemeMode } from '@/i18n';
import { APP_SETTING_KEYS, loadUIPreferences, setSetting } from '@/db/repository';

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
  inspectorActivityId: string | null;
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
  setInspectorActivityId: (id: string | null) => void;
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
  inspectorActivityId: null,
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
  setSelectedActivityId: (selectedActivityId) => set({ selectedActivityId }),
  setInspectorActivityId: (inspectorActivityId) => set({ inspectorActivityId }),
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
