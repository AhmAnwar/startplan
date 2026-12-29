import { Keyboard, X } from 'lucide-react';
import { useUIStore } from '@/store/useUIStore';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  const { locale } = useUIStore();
  const isAr = locale === 'ar';
  if (!open) return null;

  const items: Array<{ keys: string[]; label: string }> = isAr
    ? [
        { keys: ['F9'], label: 'فتح نافذة إعادة الجدولة (Schedule) وسجل الجدولة' },
        { keys: ['Ctrl', 'B'], label: 'طي / توسيع القائمة الجانبية (Toggle Sidebar)' },
        { keys: ['Ctrl', 'C'], label: 'نسخ الأنشطة المحددة (Copy Activities)' },
        { keys: ['Ctrl', 'X'], label: 'قص الأنشطة المحددة للنقل بين WBS (Cut)' },
        { keys: ['Ctrl', 'V'], label: 'لصق الأنشطة داخل الـ WBS المحدد (Paste)' },
        { keys: ['Ctrl', 'E'], label: 'تعبئة للأسفل للأنشطة المحددة (Fill Down)' },
        { keys: ['Ctrl', 'Click'], label: 'تحديد / إلغاء تحديد أنشطة متعددة' },
        { keys: ['Shift', 'Click'], label: 'تحديد نطاق متتابع من الأنشطة' },
        { keys: ['Ctrl', 'Z'], label: 'تراجع عن آخر تعديل (Undo)' },
        { keys: ['Ctrl', 'Y'], label: 'إعادة التعديل (Redo)' },
        { keys: ['Ctrl', 'Shift', 'Z'], label: 'إعادة التعديل (Redo)' },
        { keys: ['Esc'], label: 'إغلاق النوافذ المنبثقة والقوائم المفتوحة' },
        { keys: ['?'], label: 'عرض / إخفاء نافذة الاختصارات' },
        { keys: ['Double Click'], label: 'تحرير الخلية مباشرة في جدول WBS أو فتح تفاصيل النشاط' },
      ]
    : [
        { keys: ['F9'], label: 'Open Schedule (F9) reschedule dialog & log' },
        { keys: ['Ctrl', 'B'], label: 'Toggle Sidebar collapse / expand' },
        { keys: ['Ctrl', 'C'], label: 'Copy selected activities to clipboard' },
        { keys: ['Ctrl', 'X'], label: 'Cut selected activities to move across WBS' },
        { keys: ['Ctrl', 'V'], label: 'Paste activities into selected WBS' },
        { keys: ['Ctrl', 'E'], label: 'Fill Down field value across selected rows' },
        { keys: ['Ctrl', 'Click'], label: 'Toggle multiple activities in selection' },
        { keys: ['Shift', 'Click'], label: 'Select contiguous range of activities' },
        { keys: ['Ctrl', 'Z'], label: 'Undo last project edit' },
        { keys: ['Ctrl', 'Y'], label: 'Redo undone edit' },
        { keys: ['Ctrl', 'Shift', 'Z'], label: 'Redo undone edit (alternative)' },
        { keys: ['Esc'], label: 'Close open modal, dialog, or context menu' },
        { keys: ['?'], label: 'Toggle keyboard shortcuts guide' },
        { keys: ['Double Click'], label: 'Inline edit WBS cells or open Task Inspector on row' },
      ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
      data-testid="shortcuts-modal"
    >
      <div
        className="w-full max-w-md rounded-xl border border-app-border-strong bg-app-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-app-border flex items-center justify-between bg-app-surface-alt">
          <div className="flex items-center gap-2 font-bold text-sm text-text-primary">
            <Keyboard className="h-4 w-4 text-brand" />
            <span>{isAr ? 'اختصارات لوحة المفاتيح' : 'Keyboard Shortcuts'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-app-border text-text-muted cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-4 divide-y divide-app-border">
          {items.map((item, i) => (
            <div key={i} className="flex items-center justify-between gap-3 py-2.5 text-xs">
              <span className="text-text-secondary">{item.label}</span>
              <div className="flex items-center gap-1 shrink-0" dir="ltr">
                {item.keys.map((k, j) => (
                  <kbd
                    key={j}
                    className="px-2 py-0.5 rounded bg-app-surface-alt border border-app-border-strong font-mono text-[11px] font-semibold text-text-primary shadow-xs"
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
