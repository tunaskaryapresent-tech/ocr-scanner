import { COMMISSION_PERCENT, REFERRAL_DAYS } from './referral';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A closed information banner stays away this long */
const INFO_HIDE_DAYS = 7;

const PRO_INTRO_KEY = 'klikdo_pro_ad_shown_at_v1';
const PRO_POPUP_TURN_KEY = 'klikdo_pro_popup_turn_v1';
const LOGIN_KEY = 'klikdo_last_login_user_v1';
const INFO_KEY = 'klikdo_info_banner_closed_v1:';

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

function isOlderThan(key: string, days: number): boolean {
  const at = Number(read(key));
  // Also true for a time in the future, which only a corrected clock leaves behind
  return !at || Math.abs(Date.now() - at) > days * DAY_MS;
}

/** Whether this device has never shown the two full-screen Pro pictures */
export const isProIntroDue = () => read(PRO_INTRO_KEY) === null;
export const saveProIntroShown = () => write(PRO_INTRO_KEY, String(Date.now()));

/** Counts the Pro popups, so that each one shows another offer than the last */
export const loadProPopupTurn = () => Number(read(PRO_POPUP_TURN_KEY)) || 0;
export const saveProPopupTurn = (turn: number) => write(PRO_POPUP_TURN_KEY, String(turn));

/** Remembers the account, and tells whether this is its first login on this device */
export function recordLogin(userId: string): boolean {
  if (read(LOGIN_KEY) === userId) return false;
  write(LOGIN_KEY, userId);
  return true;
}

export type InfoBannerId = 'affiliate' | 'windows';

export interface InfoBannerContent {
  id: InfoBannerId;
  title: string;
  text: string;
  action: string;
}

const AFFILIATE: InfoBannerContent = {
  id: 'affiliate',
  title: 'Tambah penghasilan dari KlikDo',
  text: `Ajak teman dan dapatkan komisi ${COMMISSION_PERCENT}% saat mereka langganan Pro. Teman Anda dapat ${REFERRAL_DAYS} hari Pro gratis.`,
  action: 'Mulai ajak teman',
};

const WINDOWS: InfoBannerContent = {
  id: 'windows',
  title: 'KlikDo untuk Windows',
  text: 'Pasang aplikasinya untuk scan langsung dari mesin scanner.',
  action: 'Unduh aplikasi',
};

/** The first information banner that the user has not closed lately, for free and Pro users alike */
export function pickInfoBanner(canInstallWindowsApp: boolean): InfoBannerContent | null {
  const banners = [AFFILIATE];
  if (canInstallWindowsApp) banners.push(WINDOWS);
  return banners.find((b) => isOlderThan(INFO_KEY + b.id, INFO_HIDE_DAYS)) ?? null;
}

export const saveInfoBannerClosed = (id: InfoBannerId) => write(INFO_KEY + id, String(Date.now()));
