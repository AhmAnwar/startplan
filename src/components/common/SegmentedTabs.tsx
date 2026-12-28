import type { ReactNode } from 'react';

export type SegmentedTabBadgeTone = 'brand' | 'amber' | 'positive' | 'critical' | 'neutral';

export interface SegmentedTabItem<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  badge?: string | number;
  badgeTone?: SegmentedTabBadgeTone;
  testId?: string;
  title?: string;
}

interface SegmentedTabsProps<T extends string> {
  items: ReadonlyArray<SegmentedTabItem<T>>;
  value: T;
  onChange: (id: T) => void;
  fullWidth?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  ariaLabel?: string;
}

const BADGE_CLASSES: Record<SegmentedTabBadgeTone, { active: string; inactive: string }> = {
  brand: {
    active: 'bg-brand/15 text-brand ring-1 ring-brand/25',
    inactive: 'bg-brand/10 text-brand',
  },
  amber: {
    active: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/40',
    inactive: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  },
  positive: {
    active: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/35',
    inactive: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  },
  critical: {
    active: 'bg-red-500/15 text-red-700 dark:text-red-300 ring-1 ring-red-500/35',
    inactive: 'bg-red-500/10 text-red-700 dark:text-red-400',
  },
  neutral: {
    active: 'bg-app-surface-alt text-text-secondary ring-1 ring-app-border',
    inactive: 'bg-app-border/60 text-text-muted',
  },
};

/**
 * Unified, accessible, RTL-safe elevated segmented tab bar used across StartPlan
 * screens and modals so secondary tabs and status badges are unmistakable at a glance.
 */
export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  fullWidth = false,
  size = 'md',
  className = '',
  ariaLabel,
}: SegmentedTabsProps<T>) {
  const padClass = size === 'sm' ? 'px-1.5 py-1.5 text-[10.5px] gap-1' : 'px-3 py-1.5 text-xs gap-1.5';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`${
        fullWidth ? 'flex w-full' : 'inline-flex'
      } items-center gap-1 rounded-xl border border-app-border-strong/70 bg-app-surface-alt p-1.5 overflow-visible ${className}`}
    >
      {items.map((item) => {
        const active = item.id === value;
        const tone = item.badgeTone ?? 'brand';
        const badgeCls = active ? BADGE_CLASSES[tone].active : BADGE_CLASSES[tone].inactive;

        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            data-testid={item.testId}
            title={item.title}
            onClick={() => onChange(item.id)}
            className={`${
              fullWidth ? 'flex-1 min-w-0 justify-center' : 'shrink-0'
            } inline-flex items-center rounded-lg font-semibold cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 ${padClass} ${
              active
                ? 'relative z-[1] bg-app-surface text-text-primary shadow-sm ring-1 ring-inset ring-app-border-strong'
                : 'text-text-muted hover:text-text-primary hover:bg-app-surface/60'
            }`}
          >
            {item.icon && (
              <span className={`shrink-0 ${active ? 'text-brand' : 'opacity-80'}`}>
                {item.icon}
              </span>
            )}
            <span className="truncate">{item.label}</span>
            {item.badge !== undefined && item.badge !== null && item.badge !== '' && (
              <span
                dir="ltr"
                className={`px-1.5 py-0.5 rounded-full font-mono text-[10px] font-bold leading-none shrink-0 ${badgeCls}`}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
