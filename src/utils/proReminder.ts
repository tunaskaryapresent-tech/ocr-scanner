import { sendDeviceNotification } from './deviceNotifier';
import type { LicenseStatus } from './licenseManager';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Days before the end on which a user is reminded */
const STEPS = [3, 1];
/** After the end, the home screen says so for this long */
const ENDED_DAYS = 14;
const REMIND_HOUR = 9;

const UNTIL_KEY = 'klikdo_pro_until_v1';
const SENT_KEY = 'klikdo_pro_reminder_sent_v1';
const HIDDEN_KEY = 'klikdo_pro_reminder_hidden_v1';

export interface ProReminder {
  kind: 'ending' | 'ended';
  title: string;
  text: string;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors
  }
}

const formatDay = (time: number) =>
  new Date(time).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' });

/** What to say on the home screen about the end of Pro, or null */
export function getProReminder(license: LicenseStatus, now = Date.now()): ProReminder | null {
  if (Number(read(HIDDEN_KEY)) > now) return null;
  if (license.isPro) {
    if (!license.expiresAt || license.expiresAt - now > STEPS[0] * DAY_MS) return null;
    return {
      kind: 'ending',
      title: 'KlikDo Pro hampir berakhir',
      text: `Pro Anda aktif sampai ${formatDay(license.expiresAt)}. Perpanjang sekarang, sisa harinya tetap ditambahkan.`,
    };
  }
  // The licence of a free user no longer tells when Pro ended
  const until = Number(read(UNTIL_KEY));
  if (!until || until > now || now - until > ENDED_DAYS * DAY_MS) return null;
  return {
    kind: 'ended',
    title: 'KlikDo Pro sudah berakhir',
    text: `Pro Anda berakhir ${formatDay(until)}. Perpanjang untuk scan tanpa batas dan tanpa watermark lagi.`,
  };
}

/** Closing the reminder hides it until the next day */
export const hideProReminder = () => write(HIDDEN_KEY, String(Date.now() + DAY_MS));

/**
 * Plans the notifications. The Android app shows them even when it is closed; elsewhere one appears
 * when KlikDo is opened during the last days.
 */
export function planProReminders(license: LicenseStatus): void {
  const until = license.isPro ? license.expiresAt : null;
  if (until) write(UNTIL_KEY, String(until));

  const bridge = window.KlikDoAndroid;
  if (bridge?.scheduleReminders) {
    const reminders = STEPS.flatMap((days) => {
      if (!until) return [];
      const at = new Date(until - days * DAY_MS).setHours(REMIND_HOUR, 0, 0, 0);
      const title = 'KlikDo Pro hampir berakhir';
      const body = `Aktif sampai ${formatDay(until)}. Ketuk untuk memperpanjang.`;
      return at > Date.now() ? [{ at, title, body }] : [];
    });
    bridge.scheduleReminders(JSON.stringify(reminders));
    return;
  }

  const left = until ? until - Date.now() : 0;
  const step = STEPS.filter((days) => left <= days * DAY_MS).pop();
  if (!until || left <= 0 || !step) return;
  const sent = `${until}:${step}`;
  if (read(SENT_KEY) === sent) return;
  write(SENT_KEY, sent);
  void sendDeviceNotification('KlikDo Pro hampir berakhir', `Aktif sampai ${formatDay(until)}.`);
}
