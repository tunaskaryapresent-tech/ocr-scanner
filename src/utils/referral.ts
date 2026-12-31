import type { LicenseStatus } from './licenseManager';
import { PAYMENT_CONFIG } from './licenseManager';
import { apiRequest } from './authAndBilling';

/** Texts only; the server applies its own rules (api/_lib/referral.ts) */
export const REFERRAL_DAYS = 2;
export const REFERRAL_NEW_ACCOUNT_DAYS = 7;
export const COMMISSION_PERCENT = 20;
export const MINIMUM_PAYOUT = 50000;
export const COMMISSION_FREQUENCY = 'setiap kali teman membayar Pro';
export const PAYOUT_METHODS = [
  'DANA',
  'GoPay',
  'OVO',
  'ShopeePay',
  'BCA',
  'BRI',
  'BNI',
  'Mandiri',
  'BSI',
  'BTN',
  'CIMB Niaga',
  'Permata',
  'Bank Jago',
  'SeaBank',
];

const PENDING_CODE_KEY = 'klikdo_pending_invite_v1';
const LINK_PARAM = 'ajak';

export interface PayoutAccount {
  method: string;
  accountNumber: string;
  accountName: string;
}

export interface AffiliatePayout extends PayoutAccount {
  id: string;
  amount: number;
  status: 'requested' | 'paid' | 'rejected';
  note: string | null;
  createdAt: string;
}

export interface ReferralSummary {
  code: string;
  friends: number;
  /** Friends who paid for Pro at least once */
  subscribers: number;
  /** Commission in rupiah: can be paid out, waits for the transfer, and transferred */
  balance: number;
  inPayout: number;
  paidOut: number;
  /** Newest first */
  payouts: AffiliatePayout[];
  /** New account that has not used a friend's code yet */
  canClaim: boolean;
  license: LicenseStatus;
}

/** Answer to a used code or a payout request */
export interface ClaimOutcome {
  ok: boolean;
  message: string;
}

export function normalizeInviteCode(raw: string): string {
  // The text the download page copies may be pasted here as a whole
  return raw.toUpperCase().replace(/^\s*KLIKDO-AJAK-/, '').replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

/** Null unless it is a whole code */
function parseInviteCode(raw: string | null | undefined): string | null {
  const code = normalizeInviteCode(raw || '');
  return code.length === 6 ? code : null;
}

export function loadPendingInvite(): string | null {
  try {
    return localStorage.getItem(PENDING_CODE_KEY);
  } catch {
    return null;
  }
}

/** Keeps a friend's code until the user has signed in. False when it is no code or cannot be kept. */
export function rememberInvite(raw: string): boolean {
  const code = parseInviteCode(raw);
  if (!code) return false;
  try {
    localStorage.setItem(PENDING_CODE_KEY, code);
    return true;
  } catch {
    return false;
  }
}

function clearPendingInvite(): void {
  try {
    localStorage.removeItem(PENDING_CODE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Keeps the code of an opened invite link until the friend has signed in, and takes it out of
 * the address bar. Returns true when the app was opened through such a link.
 */
export function captureInviteLink(): boolean {
  const url = new URL(window.location.href);
  const raw = url.searchParams.get(LINK_PARAM);
  if (raw === null) return false;
  url.searchParams.delete(LINK_PARAM);
  window.history.replaceState(window.history.state, '', url);

  return rememberInvite(raw);
}

/** The code in the address of the download page, which keeps it there for a reload */
export function inviteFromAddress(): string | null {
  return parseInviteCode(new URLSearchParams(window.location.search).get(LINK_PARAM));
}

/** The code in a link that opened the Android or Windows app, see buildAppInviteLink */
export function inviteFromAppLink(link: string): string | null {
  try {
    return parseInviteCode(new URL(link).searchParams.get(LINK_PARAM));
  } catch {
    return null;
  }
}

export function fetchReferralSummary(deviceId: string): Promise<ReferralSummary> {
  return apiRequest<ReferralSummary>(`/api/referral?deviceId=${encodeURIComponent(deviceId)}`, {
    method: 'GET',
  });
}

export function claimInviteCode(code: string, deviceId: string): Promise<ClaimOutcome> {
  return apiRequest<ClaimOutcome>('/api/referral', {
    method: 'POST',
    body: JSON.stringify({ code, deviceId }),
  });
}

export function requestPayout(account: PayoutAccount): Promise<ClaimOutcome> {
  return apiRequest<ClaimOutcome>('/api/referral', {
    method: 'POST',
    body: JSON.stringify({ action: 'request_payout', ...account }),
  });
}

let pendingClaim: Promise<void> | null = null;

/**
 * Uses the code from an invite link once the friend is signed in. Calls that arrive while it runs
 * wait for the same claim, so none of them loads the account before the Pro days are in.
 * Without a connection the code is kept for the next time.
 */
export function claimPendingInvite(
  deviceId: string,
  onOutcome: (outcome: ClaimOutcome) => void,
): Promise<void> {
  if (pendingClaim) return pendingClaim;
  const code = loadPendingInvite();
  if (!code) return Promise.resolve();
  pendingClaim = claimInviteCode(code, deviceId)
    .then((outcome) => {
      clearPendingInvite();
      onOutcome(outcome);
    })
    .catch((err) => {
      console.error('[klikdo-referral] Claim postponed:', err);
    })
    .finally(() => {
      pendingClaim = null;
    });
  return pendingClaim;
}

export function buildInviteLink(code: string): string {
  return `${PAYMENT_CONFIG.appBaseUrl}/?${LINK_PARAM}=${code}`;
}

export const DOWNLOAD_PATH = '/unduh';

/** What an affiliate's QR code holds: the download page, which passes the code on to the app */
export function buildDownloadLink(code: string): string {
  return `${PAYMENT_CONFIG.appBaseUrl}${DOWNLOAD_PATH}?${LINK_PARAM}=${code}`;
}

/** Opens the installed app with the code. Uses the one address the apps already listen to. */
export function buildAppInviteLink(code: string): string {
  return `com.klikdo.scanner://auth-callback?${LINK_PARAM}=${code}`;
}

/** Copied on download and read once by the newly installed APK (MainActivity in build-apk.yml) */
export function buildInviteClipboardText(code: string): string {
  return `KlikDo-ajak-${code}`;
}

export function buildInviteWhatsAppUrl(code: string): string {
  const text =
    `Saya pakai KlikDo untuk scan dokumen dari HP. Daftar lewat link ini dan dapatkan ` +
    `${REFERRAL_DAYS} hari KlikDo Pro gratis:\n${buildInviteLink(code)}\n\nKode ajakan: ${code}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
