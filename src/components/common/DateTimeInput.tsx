import { X } from 'lucide-react';
import { combineDateTime, splitDateTime } from '@/engine/dateUtils';
import { useUIStore } from '@/store/useUIStore';

export interface DateTimeInputProps {
  value?: string;
  onChange: (nextValue: string) => void;
  defaultTime?: string;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
  showClear?: boolean;
  testId?: string;
  timeTestId?: string;
}

/**
 * Reusable Primavera P6-style Date + Time (`HH:mm`) input synced to `timeDisplayMode`.
 * - When `timeDisplayMode === 'hidden'` (Date Only), hides the time input WITHOUT
 *   erasing any stored `HH:mm` value inside the date string.
 * - When `timeDisplayMode` is `'24h'` or `'12h'`, displays a compact time input right beside it.
 */
export function DateTimeInput({
  value,
  onChange,
  defaultTime = '08:00',
  disabled = false,
  className = '',
  inputClassName = '',
  showClear = false,
  testId,
  timeTestId,
}: DateTimeInputProps) {
  const timeDisplayMode = useUIStore((s) => s.timeDisplayMode);
  const showTime = timeDisplayMode !== 'hidden';
  const { date, time } = splitDateTime(value);
  const displayTime = time || defaultTime;

  const handleDateChange = (nextDate: string) => {
    if (!nextDate) {
      onChange('');
      return;
    }
    // Preserve any stored explicit time even while timeDisplayMode === 'hidden'
    if (time) {
      onChange(combineDateTime(nextDate, time));
    } else if (showTime) {
      onChange(combineDateTime(nextDate, displayTime, defaultTime));
    } else {
      onChange(nextDate);
    }
  };

  const handleTimeChange = (nextTime: string) => {
    if (!date) return;
    if (!nextTime) {
      onChange(date);
      return;
    }
    onChange(combineDateTime(date, nextTime, defaultTime));
  };

  const baseCls =
    'h-7 px-1.5 rounded border border-app-border-strong bg-app-surface font-mono text-[11px] tabular-nums whitespace-nowrap text-text-primary disabled:opacity-50 focus:outline-none focus:border-brand';
  // Adaptive width so 12h mode ("08:00 AM" + native clock icon + padding) never clips or overlaps.
  const timeWidthCls =
    timeDisplayMode === '12h' ? 'min-w-[126px] w-[128px]' : 'min-w-[100px] w-[104px]';

  return (
    <div dir="ltr" className={`flex flex-wrap items-center gap-1.5 min-w-0 w-full ${className}`}>
      <input
        type="date"
        data-testid={testId}
        disabled={disabled}
        value={date}
        onChange={(e) => handleDateChange(e.target.value)}
        className={`flex-1 min-w-[132px] ${baseCls} ${inputClassName}`}
      />
      {showTime && (
        <input
          type="time"
          step={60}
          data-testid={timeTestId ?? (testId ? `${testId}-time` : undefined)}
          disabled={disabled || !date}
          value={date ? displayTime : ''}
          onChange={(e) => handleTimeChange(e.target.value)}
          className={`${timeWidthCls} shrink-0 ${baseCls} ${inputClassName}`}
        />
      )}
      {showClear && date && !disabled && (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Clear date"
          onClick={() => onChange('')}
          className="h-6 w-5 shrink-0 inline-flex items-center justify-center rounded text-text-muted hover:text-critical hover:bg-app-border/50 cursor-pointer"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}