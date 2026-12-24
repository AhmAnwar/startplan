import { Layers } from 'lucide-react';
import { getDictionary, translate } from '@/i18n';
import { useUIStore } from '@/store/useUIStore';

interface PhasePlaceholderProps {
  title: string;
  phase: 2 | 3 | 4 | 5;
  descriptionKey: 'phase2Desc' | 'phase3Desc' | 'phase4Desc' | 'phase5Desc';
}

export function PhasePlaceholder({ title, phase, descriptionKey }: PhasePlaceholderProps) {
  const { locale } = useUIStore();
  const t = getDictionary(locale);

  return (
    <div className="h-full flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-xl border border-dashed border-app-border-strong bg-app-surface p-8 text-center space-y-3">
        <div className="mx-auto h-12 w-12 rounded-xl bg-brand-soft text-brand flex items-center justify-center">
          <Layers className="h-6 w-6" />
        </div>
        <div className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold bg-app-surface-alt border border-app-border text-text-muted">
          {translate(locale, 'overview.comingInPhase', { phase })}
        </div>
        <h2 className="text-lg font-bold text-text-primary">{title}</h2>
        <p className="text-sm text-text-muted leading-relaxed">{t.overview[descriptionKey]}</p>
      </div>
    </div>
  );
}
