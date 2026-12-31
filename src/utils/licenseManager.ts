export type ProPlanType = 'monthly' | 'yearly';
/** What can be bought: Pro, or Pro Windows, which adds scanning from a machine */
export type OrderPlanType = ProPlanType | 'windows_monthly' | 'windows_yearly';
export type PlanTier = 'pro' | 'windows';

export interface LicenseStatus {
  isPro: boolean;
  plan: 'free' | ProPlanType;
  expiresAt: number | null;
  /** Scanning from a machine: the Pro Windows plan, or an admin account */
  machineScan: boolean;
  /** End of the Pro Windows plan; Pro itself can last longer */
  windowsExpiresAt: number | null;
}

export interface MonthlyUsage {
  month: string;
  count: number;
  limit: number;
  remaining: number;
  isExceeded: boolean;
}

export const FREE_MONTHLY_LIMIT = 10;

export const PAYMENT_CONFIG = {
  whatsappIntl: '6285798261576',
  monthlyPrice: 9900,
  monthlyDays: 30,
  yearlyPrice: 99000,
  yearlyDays: 365,
  windowsMonthlyPrice: 15000,
  windowsYearlyPrice: 150000,
  /** Also MAX_WINDOWS_DEVICES in api/_lib/server.ts */
  windowsMaxComputers: 2,
  appBaseUrl: 'https://ocr-scanner-rho.vercel.app',
  apkReleaseUrl: 'https://github.com/tunaskaryapresent-tech/ocr-scanner/releases/latest',
  apkDownloadUrl:
    'https://github.com/tunaskaryapresent-tech/ocr-scanner/releases/download/latest-apk/KlikDo.apk',
} as const;

const STORAGE_DEVICE_ID = 'klikdo_device_id_v1';
const STORAGE_USAGE_KEY = 'klikdo_monthly_usage_v1';
const STORAGE_CLOUD_LICENSE = 'klikdo_cloud_license_v2';

const DEVICE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function currentMonthKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(STORAGE_DEVICE_ID);
    if (existing && /^KD-[A-Z0-9]{6}$/.test(existing)) {
      return existing;
    }
  } catch {
    // ignore storage read error
  }

  let code = '';
  const bytes = new Uint8Array(6);
  // On Android the same phone gets the same ID after KlikDo was removed and installed again
  const phone = window.KlikDoAndroid?.getDeviceKey?.() || '';
  if (/^[0-9a-f]{64}$/.test(phone)) {
    for (let i = 0; i < 6; i++) bytes[i] = parseInt(phone.slice(i * 2, i * 2 + 2), 16);
  } else if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < 6; i++) {
    code += DEVICE_ALPHABET[bytes[i] % DEVICE_ALPHABET.length];
  }
  const id = `KD-${code}`;

  try {
    localStorage.setItem(STORAGE_DEVICE_ID, id);
  } catch {
    // ignore storage write error
  }
  return id;
}

/** A copy made by the phone's "dual apps" gets no free quota of its own */
export const isClonedApp = () => window.KlikDoAndroid?.isClonedApp?.() === true;

export function getMonthlyUsage(): MonthlyUsage {
  const month = currentMonthKey();
  let count = 0;
  try {
    const raw = localStorage.getItem(STORAGE_USAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { month?: string; count?: number };
      if (parsed.month === month && typeof parsed.count === 'number' && parsed.count >= 0) {
        count = Math.floor(parsed.count);
      }
    }
  } catch {
    count = 0;
  }
  if (isClonedApp()) count = Math.max(count, FREE_MONTHLY_LIMIT);

  const remaining = Math.max(0, FREE_MONTHLY_LIMIT - count);
  return {
    month,
    count,
    limit: FREE_MONTHLY_LIMIT,
    remaining,
    isExceeded: count >= FREE_MONTHLY_LIMIT,
  };
}

export function incrementMonthlyUsage(): MonthlyUsage {
  return raiseMonthlyUsage(getMonthlyUsage().count + 1);
}

/** Sets this month's count, but never lower than it is */
export function raiseMonthlyUsage(count: number): MonthlyUsage {
  const current = getMonthlyUsage();
  const nextCount = Math.max(current.count, Math.floor(count));
  try {
    localStorage.setItem(
      STORAGE_USAGE_KEY,
      JSON.stringify({ month: current.month, count: nextCount }),
    );
  } catch {
    // ignore storage write error
  }
  return {
    month: current.month,
    count: nextCount,
    limit: FREE_MONTHLY_LIMIT,
    remaining: Math.max(0, FREE_MONTHLY_LIMIT - nextCount),
    isExceeded: nextCount >= FREE_MONTHLY_LIMIT,
  };
}

export const FREE_LICENSE_STATUS: LicenseStatus = {
  isPro: false,
  plan: 'free',
  expiresAt: null,
  machineScan: false,
  windowsExpiresAt: null,
};

export function loadCachedLicense(): LicenseStatus {
  try {
    const raw = localStorage.getItem(STORAGE_CLOUD_LICENSE);
    if (!raw) return FREE_LICENSE_STATUS;
    const parsed = JSON.parse(raw) as Partial<LicenseStatus>;
    if (
      parsed.isPro &&
      (parsed.plan === 'monthly' || parsed.plan === 'yearly') &&
      typeof parsed.expiresAt === 'number' &&
      parsed.expiresAt > Date.now()
    ) {
      const windowsExpiresAt =
        typeof parsed.windowsExpiresAt === 'number' && parsed.windowsExpiresAt > Date.now()
          ? parsed.windowsExpiresAt
          : null;
      return {
        isPro: true,
        plan: parsed.plan,
        expiresAt: parsed.expiresAt,
        // Without an end date it comes from the admin role
        machineScan: Boolean(parsed.machineScan) && (windowsExpiresAt !== null || !parsed.windowsExpiresAt),
        windowsExpiresAt,
      };
    }
  } catch {
    // ignore
  }
  return FREE_LICENSE_STATUS;
}

export function saveCachedLicense(status: LicenseStatus): void {
  try {
    if (status.isPro) {
      localStorage.setItem(STORAGE_CLOUD_LICENSE, JSON.stringify(status));
    } else {
      localStorage.removeItem(STORAGE_CLOUD_LICENSE);
    }
  } catch {
    // ignore
  }
}

export function clearCachedLicense(): void {
  try {
    localStorage.removeItem(STORAGE_CLOUD_LICENSE);
  } catch {
    // ignore
  }
}

export function buildWhatsAppSupportUrl(deviceId: string): string {
  const msg = `Halo Bantuan KlikDo, saya ingin bertanya terkait aplikasi KlikDo (ID Perangkat: ${deviceId}).`;
  return `https://wa.me/${PAYMENT_CONFIG.whatsappIntl}?text=${encodeURIComponent(msg)}`;
}

export function formatRupiah(amount: number): string {
  return `Rp ${amount.toLocaleString('id-ID')}`;
}

export function formatIndonesianDate(epochMs: number): string {
  return new Date(epochMs).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatPlanLabel({
  plan,
  windowsExpiresAt,
}: Pick<LicenseStatus, 'plan' | 'windowsExpiresAt'>): string {
  if (windowsExpiresAt) return 'Pro Windows';
  if (plan === 'yearly') return 'Pro Tahunan';
  if (plan === 'monthly') return 'Pro Bulanan';
  return 'Gratis';
}

export function formatOrderLabel(plan: OrderPlanType): string {
  const period = plan === 'yearly' || plan === 'windows_yearly' ? 'Tahunan' : 'Bulanan';
  return plan === 'windows_monthly' || plan === 'windows_yearly' ? `Pro Windows ${period}` : `Pro ${period}`;
}

/** "Aktif s/d ...", with the end of scanning from a machine when Pro lasts longer */
export function formatActiveUntil({ expiresAt, windowsExpiresAt }: LicenseStatus): string {
  const until = expiresAt ? formatIndonesianDate(expiresAt) : '-';
  const windowsUntil = windowsExpiresAt ? formatIndonesianDate(windowsExpiresAt) : until;
  return windowsUntil === until ? until : `${until}, scan dari mesin s/d ${windowsUntil}`;
}
