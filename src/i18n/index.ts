import { en } from './en';
import { ar } from './ar';
import type { Locale } from '@/types/domain';

type DeepStringRecord = {
  [key: string]: string | readonly string[] | DeepStringRecord;
};

const dictionaries: Record<Locale, DeepStringRecord> = {
  en: en as unknown as DeepStringRecord,
  ar: ar as unknown as DeepStringRecord,
};

export function translate(
  locale: Locale,
  path: string,
  params?: Record<string, string | number>,
): string {
  const keys = path.split('.');
  let current: unknown = dictionaries[locale];
  for (const key of keys) {
    if (current && typeof current === 'object' && key in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[key];
    } else {
      return path;
    }
  }
  let text = typeof current === 'string' ? current : path;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{{${k}}}`, String(v));
    }
  }
  return text;
}

export function getDictionary(locale: Locale) {
  return locale === 'ar' ? ar : en;
}

export function applyDocumentDirection(locale: Locale): void {
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.setAttribute('dir', dir);
  document.documentElement.setAttribute('lang', locale);
}

export function applyThemeMode(theme: 'light' | 'dark'): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
}
