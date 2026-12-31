import { detectDeviceInfo } from './deviceNotifier';
import { getApiBaseUrl } from './supabaseClient';

/** One broken screen can throw many times over */
const MAX_PER_VISIT = 5;
/** Not faults of KlikDo: no connection, a cancelled action, a permission the user refused, browser extensions */
const IGNORED =
  /ResizeObserver loop|Script error|Failed to fetch|Load failed|NetworkError|network error|AbortError|aborted|NotAllowedError|Permission denied|-extension:\/\//i;

const sent = new Set<string>();

/** Takes out what could tell something about the user or a document */
function clean(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/(https?:\/\/[^\s)?#]+)[?#][^\s):]*/g, '$1')
    .replace(/[^\s/\\"'()]+\.(pdf|jpe?g|png|webp|heic|docx?|xlsx?|txt)\b/gi, '[berkas]')
    .replace(/\d{6,}/g, '#');
}

export function reportError(error: unknown): void {
  if (!import.meta.env.PROD || !navigator.onLine) return;
  const isError = error instanceof Error;
  const raw = isError ? `${error.name}: ${error.message}` : String(error);
  const stack = isError ? error.stack || '' : '';
  if (IGNORED.test(raw) || IGNORED.test(stack)) return;
  const message = clean(raw).slice(0, 300);
  if (sent.has(message) || sent.size >= MAX_PER_VISIT) return;
  sent.add(message);

  const device = detectDeviceInfo();
  void fetch(`${getApiBaseUrl()}/api/errors`, {
    method: 'POST',
    // Plain text needs no extra CORS question, which a closing page would not wait for
    body: JSON.stringify({
      message,
      stack: clean(stack).slice(0, 1500),
      platform: `${device.runtime}, ${device.os}, ${device.browser}`,
      path: window.location.pathname.slice(0, 60),
    }),
    keepalive: true,
  }).catch(() => {
    // Reporting must never cause trouble of its own
  });
}

/** Catches what nobody handled, and the faults that the app handles but writes to the console */
export function installErrorReporter(): void {
  window.addEventListener('error', (e) => reportError(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => reportError(e.reason));
  const original = console.error;
  console.error = (...args: unknown[]) => {
    original.apply(console, args);
    const error = args.find((a) => a instanceof Error);
    if (error) reportError(error);
  };
}
