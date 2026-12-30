import {
  FILTER_OPTIONS,
  LANGUAGE_OPTIONS,
  type DefaultFilter,
  type OcrLanguage,
  type ScanHistoryItem,
} from '../types/ocr';

const HISTORY_KEY = 'scanringan_ocr_history_v1';
// v1 was written on every start, so it can't tell a chosen filter from the old default
const FILTER_KEY = 'klikdo_default_filter_v2';
const LANGUAGE_KEY = 'klikdo_ocr_language_v1';
const THEME_KEY = 'scanringan_ocr_theme_v1';
const AUTO_FILING_OFF_KEY = 'klikdo_auto_filing_off_v1';
const WELCOME_KEY = 'klikdo_welcome_done_v1';
export const MAX_HISTORY_ITEMS = 20;

export function loadHistory(): ScanHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveHistory(items: ScanHistoryItem[]): void {
  let trimmed = items.slice(0, MAX_HISTORY_ITEMS);
  while (trimmed.length > 0) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(trimmed));
      return;
    } catch {
      // Drop oldest entry if storage quota is reached
      trimmed = trimmed.slice(0, -1);
    }
  }
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Ignore storage access errors in private browsing
  }
}

export function loadTheme(): 'light' | 'dark' {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function saveTheme(theme: 'light' | 'dark'): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage errors
  }
}

function loadOption<T extends string>(key: string, options: { value: T }[], fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    return options.find((o) => o.value === stored)?.value ?? fallback;
  } catch {
    return fallback;
  }
}

function saveOption(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors
  }
}

export const loadDefaultFilter = () =>
  loadOption<DefaultFilter>(FILTER_KEY, FILTER_OPTIONS, 'auto');
export const saveDefaultFilter = (filter: DefaultFilter) => saveOption(FILTER_KEY, filter);
export const loadOcrLanguage = () =>
  loadOption<OcrLanguage>(LANGUAGE_KEY, LANGUAGE_OPTIONS, 'ind+eng');
export const saveOcrLanguage = (language: OcrLanguage) => saveOption(LANGUAGE_KEY, language);

function loadFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export const loadWelcomeDone = () => loadFlag(WELCOME_KEY);
export const saveWelcomeDone = () => saveOption(WELCOME_KEY, '1');

/** Names and folders given automatically; on unless the user turns it off */
export const loadAutoFiling = () => !loadFlag(AUTO_FILING_OFF_KEY);
export const saveAutoFiling = (isOn: boolean) => saveOption(AUTO_FILING_OFF_KEY, isOn ? '0' : '1');
