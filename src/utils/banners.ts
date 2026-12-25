import { REFERRAL_DAYS } from './referral';

/** Turn on together with the affiliate program; until then the banner shows Ajak Teman */
export const AFFILIATE_BANNER_ON = false;
export const AFFILIATE_COMMISSION_PERCENT = 20;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Free users see the Pro pictures again when they open the app after this many days */
const PRO_AD_GAP_DAYS = 3;
/** A closed information banner stays away this long */
const INFO_HIDE_DAYS = 7;

const PRO_AD_KEY = 'klikdo_pro_ad_shown_at_v1';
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

export const isProAdDue = () => isOlderThan(PRO_AD_KEY, PRO_AD_GAP_DAYS);
export const saveProAdShown = () => write(PRO_AD_KEY, String(Date.now()));

/** Remembers the account, and tells whether this is its first login on this device */
export function recordLogin(userId: string): boolean {
  if (read(LOGIN_KEY) === userId) return false;
  write(LOGIN_KEY, userId);
  return true;
}

export type InfoBannerId = 'affiliate' | 'invite' | 'windows';

export interface InfoBannerContent {
  id: InfoBannerId;
  title: string;
  text: string;
  action: string;
}

const AFFILIATE: InfoBannerContent = {
  id: 'affiliate',
  title: 'Tambah penghasilan dari KlikDo',
  text: `Ajak teman dan dapatkan komisi ${AFFILIATE_COMMISSION_PERCENT}% saat mereka langganan Pro. Teman Anda dapat ${REFERRAL_DAYS} hari Pro gratis.`,
  action: 'Mulai ajak teman',
};

const INVITE: InfoBannerContent = {
  id: 'invite',
  title: `Ajak teman, dapat ${REFERRAL_DAYS} hari Pro`,
  text: 'Bagikan link Anda. Anda dan teman sama-sama dapat KlikDo Pro gratis.',
  action: 'Ajak teman',
};

const WINDOWS: InfoBannerContent = {
  id: 'windows',
  title: 'KlikDo untuk Windows',
  text: 'Pasang aplikasinya untuk scan langsung dari mesin scanner.',
  action: 'Unduh aplikasi',
};

/** The first information banner that the user has not closed lately, for free and Pro users alike */
export function pickInfoBanner(canInstallWindowsApp: boolean): InfoBannerContent | null {
  const banners = [AFFILIATE_BANNER_ON ? AFFILIATE : INVITE];
  if (canInstallWindowsApp) banners.push(WINDOWS);
  return banners.find((b) => isOlderThan(INFO_KEY + b.id, INFO_HIDE_DAYS)) ?? null;
}

export const saveInfoBannerClosed = (id: InfoBannerId) => write(INFO_KEY + id, String(Date.now()));
