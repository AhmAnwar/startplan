import type { ReactNode } from 'react';
import { RibbonBar } from './RibbonBar';
import { SidebarNav } from './SidebarNav';
import { useUIStore } from '@/store/useUIStore';
import { getDictionary } from '@/i18n';

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const { locale, toast, clearToast } = useUIStore();
  const t = getDictionary(locale);

  return (
    <div className="h-full flex flex-col bg-app-canvas text-text-primary overflow-hidden">
      <RibbonBar />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <SidebarNav />
        <main className="flex-1 min-w-0 min-h-0 overflow-hidden">{children}</main>
      </div>

      {/* Status Bar */}
      <footer className="h-7 shrink-0 border-t border-app-border bg-app-surface px-4 flex items-center justify-between text-[11px] text-text-muted">
        <div className="flex items-center gap-3">
          <span className="font-medium text-text-secondary">{t.status.phase1Badge}</span>
        </div>
        <div className="flex items-center gap-3 font-mono">
          <span>{locale === 'ar' ? 'RTL' : 'LTR'}</span>
          <span>·</span>
          <span>{t.app.offlineReady}</span>
        </div>
      </footer>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          onClick={clearToast}
          className={`fixed bottom-10 end-4 z-50 px-4 py-2.5 rounded-lg shadow-lg border text-sm font-medium cursor-pointer transition-all ${
            toast.kind === 'success'
              ? 'bg-emerald-600 text-white border-emerald-700'
              : toast.kind === 'error'
                ? 'bg-red-600 text-white border-red-700'
                : 'bg-app-surface text-text-primary border-app-border-strong'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
