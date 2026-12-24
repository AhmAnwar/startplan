import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={onCancel}
      data-testid="confirm-dialog"
    >
      <div
        className="w-full max-w-md rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-app-border flex items-center justify-between bg-app-surface-alt">
          <div className="flex items-center gap-2 font-bold text-sm text-text-primary">
            <AlertTriangle className={`h-4 w-4 ${danger ? 'text-critical' : 'text-amber-500'}`} />
            <span>{title}</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded hover:bg-app-border text-text-muted cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <p className="text-sm text-text-secondary leading-relaxed">{message}</p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              data-testid="confirm-cancel-btn"
              className="h-8 px-3.5 rounded-md border border-app-border-strong bg-app-surface-alt hover:bg-app-border/60 text-xs font-semibold text-text-primary cursor-pointer"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              data-testid="confirm-accept-btn"
              className={`h-8 px-3.5 rounded-md text-xs font-semibold text-white cursor-pointer ${
                danger ? 'bg-critical hover:bg-red-700' : 'bg-brand hover:bg-brand-hover'
              }`}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
