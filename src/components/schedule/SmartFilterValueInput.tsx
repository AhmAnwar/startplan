import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { RESOURCE_CURVES } from '@/engine/resourceCurves';
import type { ActivityCodeValue } from '@/types/codes';
import type { Locale, WBSNode, WorkCalendar } from '@/types/domain';

export type SmartFieldKind = 'enum' | 'date' | 'number' | 'text';

export interface SmartEnumOption {
  value: string;
  label: string;
}

export interface SmartFieldContext {
  locale: Locale;
  calendars: WorkCalendar[];
  wbsNodes: WBSNode[];
  activityCodeValues: ActivityCodeValue[];
}

const DATE_FIELDS = new Set([
  'start',
  'finish',
  'earlyStart',
  'earlyFinish',
  'lateStart',
  'lateFinish',
  'actualStart',
  'actualFinish',
  'baselineStart',
  'baselineFinish',
]);

const NUMBER_FIELDS = new Set([
  'duration',
  'durationDays',
  'totalFloat',
  'freeFloat',
  'physicalPercent',
  'physicalPercentComplete',
  'durationPercent',
  'durationPercentComplete',
  'remainingDuration',
  'remainingDurationDays',
  'budgetedCost',
  'actualCost',
  'remainingCost',
  'priority',
  'plannedUnits',
  'actualUnits',
  'remainingUnits',
]);

const ENUM_FIELDS = new Set([
  'status',
  'type',
  'nodeType',
  'critical',
  'isCritical',
  'calendar',
  'calendarId',
  'wbs',
  'wbsId',
  'constraintType',
  'curveId',
]);

export function getFieldInputKind(field: string): SmartFieldKind {
  if (field.startsWith('code:') || ENUM_FIELDS.has(field)) return 'enum';
  if (DATE_FIELDS.has(field)) return 'date';
  if (NUMBER_FIELDS.has(field)) return 'number';
  return 'text';
}

function buildIndentedWbsOptions(wbsNodes: WBSNode[], isAr: boolean): SmartEnumOption[] {
  const byParent = new Map<string | null, WBSNode[]>();
  for (const w of wbsNodes) {
    const key = w.parentId;
    const list = byParent.get(key);
    if (list) list.push(w);
    else byParent.set(key, [w]);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder);
  }
  const out: SmartEnumOption[] = [];
  const visit = (node: WBSNode, depth: number) => {
    const indent = depth > 0 ? `${'  '.repeat(depth)}↳ ` : '';
    out.push({
      value: node.id,
      label: `${indent}${node.code} — ${isAr ? node.nameAr : node.name}`,
    });
    for (const child of byParent.get(node.id) ?? []) {
      visit(child, depth + 1);
    }
  };
  for (const root of byParent.get(null) ?? []) {
    visit(root, 0);
  }
  return out;
}

export function getEnumOptionsForField(
  field: string,
  ctx: SmartFieldContext,
): SmartEnumOption[] {
  const isAr = ctx.locale === 'ar';

  if (field.startsWith('code:')) {
    const typeId = field.slice(5);
    const values = ctx.activityCodeValues
      .filter((v) => v.codeTypeId === typeId)
      .sort((a, b) => a.order - b.order);
    return [
      { value: '', label: isAr ? '— غير مصنّف —' : '— Unassigned —' },
      ...values.map((cv) => ({
        value: cv.id,
        label: `${cv.code} — ${isAr ? cv.nameAr : cv.name}`,
      })),
    ];
  }

  switch (field) {
    case 'status':
      return [
        { value: 'not_started', label: isAr ? 'لم يبدأ' : 'Not Started' },
        { value: 'in_progress', label: isAr ? 'قيد التنفيذ' : 'In Progress' },
        { value: 'completed', label: isAr ? 'مكتمل' : 'Completed' },
      ];
    case 'type':
    case 'nodeType':
      return [
        { value: 'task', label: isAr ? 'نشاط' : 'Task' },
        { value: 'milestone', label: isAr ? 'معلم رئيسي' : 'Milestone' },
        { value: 'loe', label: isAr ? 'نشاط جهدي LOE' : 'LOE (Level of Effort)' },
      ];
    case 'critical':
    case 'isCritical':
      return [
        { value: 'true', label: isAr ? 'نعم (حرج)' : 'Yes (Critical)' },
        { value: 'false', label: isAr ? 'لا (غير حرج)' : 'No (Non-Critical)' },
      ];
    case 'calendar':
    case 'calendarId':
      return ctx.calendars.map((c) => ({
        value: c.id,
        label: isAr ? c.nameAr : c.name,
      }));
    case 'wbs':
    case 'wbsId':
      return buildIndentedWbsOptions(ctx.wbsNodes, isAr);
    case 'constraintType':
      return [
        { value: 'NONE', label: '< None > (ASAP)' },
        { value: 'CS_ALAP', label: 'As Late As Possible' },
        { value: 'CS_MSO', label: 'Start On (MSO)' },
        { value: 'CS_MSOA', label: 'Start On or After (SNET)' },
        { value: 'CS_MSOB', label: 'Start On or Before (SNLT)' },
        { value: 'CS_MS', label: 'Mandatory Start' },
        { value: 'CS_MEO', label: 'Finish On (MFO)' },
        { value: 'CS_MEOA', label: 'Finish On or After (FNET)' },
        { value: 'CS_MEOB', label: 'Finish On or Before (FNLT)' },
        { value: 'CS_MF', label: 'Mandatory Finish' },
      ];
    case 'curveId':
      return RESOURCE_CURVES.map((c) => ({
        value: c.id,
        label: isAr ? c.labelAr : c.labelEn,
      }));
    default:
      return [];
  }
}

export function getDefaultValueForField(
  field: string,
  operator: string,
  ctx: SmartFieldContext,
): string | string[] {
  if (operator === 'empty' || operator === 'not_empty') return '';
  if (getFieldInputKind(field) === 'enum') {
    const opts = getEnumOptionsForField(field, ctx);
    const firstNonEmpty = opts.find((o) => o.value !== '') ?? opts[0];
    if (operator === 'in') return firstNonEmpty ? [firstNonEmpty.value] : [];
    return firstNonEmpty?.value ?? '';
  }
  return '';
}

interface SmartFilterValueInputProps {
  field: string;
  operator: string;
  value: string | number | string[];
  ctx: SmartFieldContext;
  onChange: (value: string | string[]) => void;
  testId?: string;
  className?: string;
}

export function SmartFilterValueInput({
  field,
  operator,
  value,
  ctx,
  onChange,
  testId,
  className = '',
}: SmartFilterValueInputProps) {
  const isAr = ctx.locale === 'ar';
  const [open, setOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        popRef.current &&
        !popRef.current.contains(t) &&
        (!panelRef.current || !panelRef.current.contains(t))
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  if (operator === 'empty' || operator === 'not_empty') {
    return null;
  }

  const kind = getFieldInputKind(field);

  if (kind === 'enum') {
    const options = getEnumOptionsForField(field, ctx);

    // Multi-select checkboxes for `in` operator
    if (operator === 'in') {
      const selectedArr = Array.isArray(value)
        ? value.map(String)
        : String(value ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      const selectedSet = new Set(selectedArr);
      const summary =
        selectedArr.length === 0
          ? isAr
            ? 'اختر القيم...'
            : 'Select values...'
          : selectedArr.length <= 2
            ? selectedArr
                .map((v) => options.find((o) => o.value === v)?.label ?? v)
                .join(', ')
            : isAr
              ? `${selectedArr.length} قيم محددة`
              : `${selectedArr.length} selected`;

      const toggleVal = (val: string) => {
        const next = selectedSet.has(val)
          ? selectedArr.filter((x) => x !== val)
          : [...selectedArr, val];
        onChange(next);
      };

      const toggleOpen = () => {
        if (!open && triggerRef.current) {
          const rect = triggerRef.current.getBoundingClientRect();
          const estHeight = Math.min(220, options.length * 32 + 16);
          const spaceBelow = window.innerHeight - rect.bottom;
          const top =
            spaceBelow < estHeight && rect.top > estHeight
              ? rect.top - estHeight - 4
              : rect.bottom + 4;
          const width = Math.max(200, Math.min(280, rect.width));
          const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
          setPopPos({ top, left, width });
        }
        setOpen((o) => !o);
      };

      return (
        <div ref={popRef} className={`relative min-w-0 ${className}`}>
          <button
            ref={triggerRef}
            type="button"
            data-testid={testId}
            onClick={toggleOpen}
            className="w-full h-8 px-2 rounded border border-app-border-strong bg-app-surface text-[11px] flex items-center justify-between gap-1 cursor-pointer hover:border-brand text-text-primary"
          >
            <span className="truncate">{summary}</span>
            <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
          </button>
          {open && popPos && (
            <div
              ref={panelRef}
              data-testid={testId ? `${testId}-popover` : undefined}
              style={{ top: popPos.top, left: popPos.left, width: popPos.width }}
              className="fixed max-h-56 overflow-y-auto rounded-lg border border-app-border-strong bg-app-surface shadow-2xl p-1.5 space-y-0.5 z-[80]"
            >
              {options.map((opt) => (
                <label
                  key={opt.value || '__empty'}
                  className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-app-surface-alt cursor-pointer text-[11px] text-text-primary"
                >
                  <input
                    type="checkbox"
                    checked={selectedSet.has(opt.value)}
                    onChange={() => toggleVal(opt.value)}
                    className="accent-blue-600 h-3.5 w-3.5 shrink-0"
                  />
                  <span className="truncate">{opt.label}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      );
    }

    return (
      <select
        value={Array.isArray(value) ? (value[0] ?? '') : String(value ?? '')}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
        className={`h-8 px-2 rounded border border-app-border-strong bg-app-surface text-[11px] text-text-primary min-w-0 ${className}`}
      >
        {options.map((opt) => (
          <option key={opt.value || '__empty'} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    );
  }

  if (kind === 'date') {
    return (
      <input
        type="date"
        value={Array.isArray(value) ? (value[0] ?? '') : String(value ?? '')}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
        className={`h-8 px-2 rounded border border-app-border-strong bg-app-surface font-mono text-[11px] text-text-primary min-w-0 ${className}`}
      />
    );
  }

  if (kind === 'number') {
    return (
      <input
        type="number"
        step="any"
        value={Array.isArray(value) ? (value[0] ?? '') : String(value ?? '')}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
        placeholder={isAr ? 'قيمة رقمية...' : 'Number...'}
        className={`h-8 px-2 rounded border border-app-border-strong bg-app-surface font-mono text-[11px] text-text-primary min-w-0 ${className}`}
      />
    );
  }

  return (
    <input
      type="text"
      value={Array.isArray(value) ? (value[0] ?? '') : String(value ?? '')}
      data-testid={testId}
      onChange={(e) => onChange(e.target.value)}
      placeholder={isAr ? 'القيمة...' : 'Value...'}
      className={`h-8 px-2 rounded border border-app-border-strong bg-app-surface text-[11px] text-text-primary min-w-0 ${className}`}
    />
  );
}
