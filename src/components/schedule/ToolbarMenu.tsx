import { useEffect, useRef, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

interface ToolbarMenuProps {
  id: string;
  label: string;
  icon?: ReactNode;
  badge?: number;
  isOpen: boolean;
  onToggle: (id: string) => void;
  onClose: () => void;
  /** Logical alignment relative to trigger button (RTL-safe) */
  align?: 'start' | 'end';
  widthClass?: string;
  testId?: string;
  children: ReactNode;
}

/**
 * Reusable, RTL-safe Primavera P6-style toolbar dropdown menu.
 * Closes cleanly on outside click or Escape key and stays inside viewport bounds.
 */
export function ToolbarMenu({
  id,
  label,
  icon,
  badge = 0,
  isOpen,
  onToggle,
  onClose,
  align = 'end',
  widthClass = 'w-64',
  testId,
  children,
}: ToolbarMenuProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, onClose]);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        data-testid={testId}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        onClick={() => onToggle(id)}
        className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
          isOpen || badge > 0
            ? 'border-brand bg-brand-soft text-brand'
            : 'border-app-border bg-app-surface-alt hover:border-brand hover:text-brand text-text-primary'
        }`}
      >
        {icon}
        <span>{label}</span>
        {badge > 0 && (
          <span className="inline-flex items-center justify-center h-4 min-w-[16px] px-1 rounded-full bg-brand text-white text-[9.5px] font-mono font-bold">
            {badge}
          </span>
        )}
        <ChevronDown
          className={`h-3 w-3 opacity-70 transition-transform ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && (
        <div
          role="menu"
          data-testid={testId ? `${testId}-panel` : undefined}
          className={`absolute top-8 ${
            align === 'start' ? 'start-0' : 'end-0'
          } ${widthClass} max-w-[92vw] max-h-[75vh] overflow-y-auto rounded-xl border border-app-border-strong bg-app-surface shadow-2xl p-2 space-y-1.5 z-50 text-xs`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
