export type ProPlanType = 'monthly' | 'lifetime';

export interface LicensePayload {
  /** 'm' = monthly/timed, 'l' = lifetime */
  p: 'm' | 'l';
  /** Expiry epoch ms, or null for lifetime */
  e: number | null;
  /** Bound Device ID (e.g. 'KD-7X92AB') or '*' for any device */
  d?: string;
  /** Issued timestamp ms */
  i?: number;
}

export interface LicenseStatus {
  isPro: boolean;
  plan: 'free' | 'trial' | ProPlanType;
  expiresAt: number | null;
  boundDeviceId: string | null;
  rawKey: string | null;
  trialUsed?: boolean;
  error?: string;
}

export interface MonthlyUsage {
  month: string;
  count: number;
  limit: number;
  remaining: number;
  isExceeded: boolean;
}

export const FREE_MONTHLY_LIMIT = 20;
export const TRIAL_DURATION_DAYS = 3;

export const PAYMENT_CONFIG = {
  bankName: 'SeaBank',
  accountNumber: '901587284265',
  whatsappDisplay: '0857-9826-1576',
  whatsappRaw: '085798261576',
  whatsappIntl: '6285798261576',
  monthlyPrice: 5000,
  monthlyDays: 30,
  lifetimePrice: 100000,
  appBaseUrl: 'https://ocr-scanner-rho.vercel.app',
  apkReleaseUrl: 'https://github.com/tunaskaryapresent-tech/ocr-scanner/releases/latest',
} as const;

/**
 * ECDSA P-256 PUBLIC KEY ONLY (safe to publish in client bundle).
 * Only the owner's private local admin-keygen.html holds the matching private key.
 */
export const LICENSE_PUBLIC_JWK: JsonWebKey = {
  kty: 'EC',
  crv: 'P-256',
  x: 'zqPcrNfA1SlhCCfSivfDfN1NTeNvdLSifgCrO5BvJ5A',
  y: 'TjKnm1c7aRMIluoHarFIpXpbChF2ZHUxHidwnXNyI6w',
};

const STORAGE_DEVICE_ID = 'klikdo_device_id_v1';
const STORAGE_LICENSE_KEY = 'klikdo_license_key_v1';
const STORAGE_USAGE_KEY = 'klikdo_monthly_usage_v1';
const STORAGE_TRIAL_KEY = 'klikdo_trial_v1';
const STORAGE_ADMIN_MASTER = 'klikdo_admin_master_v1';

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
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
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
  const current = getMonthlyUsage();
  const nextCount = current.count + 1;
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

function base64UrlToUint8Array(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

let cachedPubKeyPromise: Promise<CryptoKey> | null = null;

function getPublicCryptoKey(): Promise<CryptoKey> {
  if (!cachedPubKeyPromise) {
    cachedPubKeyPromise = crypto.subtle.importKey(
      'jwk',
      LICENSE_PUBLIC_JWK,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
  }
  return cachedPubKeyPromise;
}

export const FREE_LICENSE_STATUS: LicenseStatus = {
  isPro: false,
  plan: 'free',
  expiresAt: null,
  boundDeviceId: null,
  rawKey: null,
};

/**
 * Cryptographically verifies a KlikDo Pro license key completely offline using ECDSA P-256.
 * Format: KD1.<base64url(payloadJson)>.<base64url(64-byte IEEE P1363 signature)>
 */
export async function verifyLicenseKey(
  rawInput: string,
  currentDeviceId = getOrCreateDeviceId(),
): Promise<LicenseStatus> {
  const cleaned = rawInput.replace(/\s+/g, '').trim();
  if (!cleaned) {
    return { ...FREE_LICENSE_STATUS, error: 'Masukkan kode lisensi terlebih dahulu.' };
  }

  const parts = cleaned.split('.');
  if (parts.length !== 3 || parts[0].toUpperCase() !== 'KD1') {
    return {
      ...FREE_LICENSE_STATUS,
      error: 'Format kode lisensi tidak valid. Pastikan diawali KD1.',
    };
  }

  const [, payloadB64, sigB64] = parts;

  try {
    const payloadBytes = base64UrlToUint8Array(payloadB64);
    const sigBytes = base64UrlToUint8Array(sigB64);

    if (sigBytes.length !== 64) {
      return { ...FREE_LICENSE_STATUS, error: 'Tanda tangan kode lisensi tidak valid.' };
    }

    const pubKey = await getPublicCryptoKey();
    const signingData = new TextEncoder().encode(`KD1.${payloadB64}`);
    const isValidSig = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      sigBytes.buffer as ArrayBuffer,
      signingData.buffer as ArrayBuffer,
    );

    if (!isValidSig) {
      return {
        ...FREE_LICENSE_STATUS,
        error: 'Kode lisensi tidak sah atau sudah rusak. Periksa kembali salinan kode Anda.',
      };
    }

    const payloadJson = new TextDecoder().decode(payloadBytes);
    const payload = JSON.parse(payloadJson) as LicensePayload;

    if (payload.p !== 'm' && payload.p !== 'l') {
      return { ...FREE_LICENSE_STATUS, error: 'Tipe paket lisensi tidak dikenali.' };
    }

    // Check Device ID binding if not universal ('*')
    const bound = payload.d?.trim().toUpperCase() || '*';
    if (bound !== '*' && bound !== currentDeviceId.toUpperCase()) {
      return {
        ...FREE_LICENSE_STATUS,
        error: `Kode ini terdaftar untuk perangkat ${bound}, bukan perangkat ini (${currentDeviceId}).`,
      };
    }

    // Check expiry for timed/monthly plan
    if (payload.p === 'm') {
      if (typeof payload.e !== 'number' || !Number.isFinite(payload.e)) {
        return { ...FREE_LICENSE_STATUS, error: 'Masa berlaku lisensi tidak valid.' };
      }
      if (Date.now() > payload.e) {
        return {
          ...FREE_LICENSE_STATUS,
          error: `Masa aktif KlikDo Pro Bulanan berakhir pada ${formatIndonesianDate(payload.e)}. Silakan perpanjang.`,
        };
      }
    }

    return {
      isPro: true,
      plan: payload.p === 'l' ? 'lifetime' : 'monthly',
      expiresAt: payload.p === 'l' ? null : payload.e,
      boundDeviceId: bound === '*' ? null : bound,
      rawKey: `KD1.${payloadB64}.${sigB64}`,
    };
  } catch {
    return {
      ...FREE_LICENSE_STATUS,
      error: 'Gagal memverifikasi kode lisensi. Pastikan seluruh kode tersalin lengkap.',
    };
  }
}

export async function activateLicenseKey(rawInput: string): Promise<LicenseStatus> {
  const status = await verifyLicenseKey(rawInput);
  if (status.isPro && status.rawKey) {
    try {
      localStorage.setItem(STORAGE_LICENSE_KEY, status.rawKey);
    } catch {
      // ignore storage write error
    }
  }
  return status;
}

export function hasUsedTrial(): boolean {
  try {
    return Boolean(localStorage.getItem(STORAGE_TRIAL_KEY));
  } catch {
    return false;
  }
}

export function activateFreeTrial(): LicenseStatus {
  if (hasUsedTrial()) {
    return {
      ...FREE_LICENSE_STATUS,
      trialUsed: true,
      error: 'Masa uji coba 3 hari sudah pernah digunakan di perangkat ini.',
    };
  }
  const startedAt = Date.now();
  const expiresAt = startedAt + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;
  try {
    localStorage.setItem(STORAGE_TRIAL_KEY, JSON.stringify({ startedAt, expiresAt }));
  } catch {
    // ignore
  }
  return {
    isPro: true,
    plan: 'trial',
    expiresAt,
    boundDeviceId: null,
    rawKey: null,
    trialUsed: true,
  };
}

export function formatTrialRemaining(expiresAt: number): string {
  const diffMs = Math.max(0, expiresAt - Date.now());
  const totalHours = Math.floor(diffMs / (1000 * 60 * 60));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days > 0) return `${days} hari ${hours} jam lagi`;
  const mins = Math.max(1, Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60)));
  if (hours > 0) return `${hours} jam ${mins} mnt lagi`;
  return `${mins} menit lagi`;
}

export async function loadVerifiedLicense(): Promise<LicenseStatus> {
  let stored = '';
  try {
    stored = localStorage.getItem(STORAGE_LICENSE_KEY) || '';
  } catch {
    stored = '';
  }
  const trialUsed = hasUsedTrial();

  if (stored) {
    const verified = await verifyLicenseKey(stored);
    if (verified.isPro) {
      return { ...verified, trialUsed };
    }
  }

  // Fall back to active 3-day free trial if not expired
  try {
    const rawTrial = localStorage.getItem(STORAGE_TRIAL_KEY);
    if (rawTrial) {
      const parsed = JSON.parse(rawTrial) as { expiresAt?: number };
      if (typeof parsed.expiresAt === 'number' && Date.now() < parsed.expiresAt) {
        return {
          isPro: true,
          plan: 'trial',
          expiresAt: parsed.expiresAt,
          boundDeviceId: null,
          rawKey: null,
          trialUsed: true,
        };
      }
    }
  } catch {
    // ignore
  }

  return { ...FREE_LICENSE_STATUS, trialUsed };
}

export function buildWhatsAppSupportUrl(deviceId: string): string {
  const msg = `Halo Bantuan KlikDo, saya ingin bertanya terkait aplikasi KlikDo (ID Perangkat: ${deviceId}).`;
  return `https://wa.me/${PAYMENT_CONFIG.whatsappIntl}?text=${encodeURIComponent(msg)}`;
}

export function clearStoredLicense(): void {
  try {
    localStorage.removeItem(STORAGE_LICENSE_KEY);
  } catch {
    // ignore
  }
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

export function buildWhatsAppOrderUrl(plan: ProPlanType, deviceId: string): string {
  const planName =
    plan === 'lifetime'
      ? `KlikDo Pro Selamanya (${formatRupiah(PAYMENT_CONFIG.lifetimePrice)})`
      : `KlikDo Pro Bulanan 30 Hari (${formatRupiah(PAYMENT_CONFIG.monthlyPrice)})`;

  const pCode = plan === 'lifetime' ? 'l' : 'm';
  const adminQuickLink = `${PAYMENT_CONFIG.appBaseUrl}/?admin=1&d=${encodeURIComponent(deviceId)}&p=${pCode}`;

  const message = [
    'Halo Admin KlikDo, saya mau aktivasi *KlikDo Pro*:',
    '',
    `• Paket: *${planName}*`,
    `• Transfer ke: *${PAYMENT_CONFIG.bankName} ${PAYMENT_CONFIG.accountNumber}*`,
    `• ID Perangkat: *${deviceId}*`,
    '',
    'Berikut saya lampirkan bukti transfernya. Terima kasih!',
    '',
    '---',
    `Admin 1-Klik: ${adminQuickLink}`,
  ].join('\n');

  return `https://wa.me/${PAYMENT_CONFIG.whatsappIntl}?text=${encodeURIComponent(message)}`;
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function extractPrivateD(rawMasterKey: string): string {
  const cleaned = rawMasterKey.replace(/\s+/g, '').trim();
  return cleaned.startsWith('KDM-') ? cleaned.slice(4) : cleaned;
}

async function importPrivateKeyFromMaster(rawMasterKey: string): Promise<CryptoKey> {
  const d = extractPrivateD(rawMasterKey);
  if (!d || d.length < 32) {
    throw new Error('Format Kunci Master tidak valid.');
  }
  const privJwk: JsonWebKey = {
    ...LICENSE_PUBLIC_JWK,
    d,
  };
  return crypto.subtle.importKey(
    'jwk',
    privJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
}

/**
 * Validates the owner's Master Key offline by signing a test message and verifying
 * with LICENSE_PUBLIC_JWK. Never embeds any secret in source code.
 */
export async function validateAndSaveMasterKey(rawMasterKey: string): Promise<boolean> {
  try {
    const privKey = await importPrivateKeyFromMaster(rawMasterKey);
    const pubKey = await getPublicCryptoKey();
    const probe = new TextEncoder().encode('KLIKDO_ADMIN_VERIFY');
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privKey, probe);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pubKey, sig, probe);
    if (ok) {
      const normalized = `KDM-${extractPrivateD(rawMasterKey)}`;
      try {
        localStorage.setItem(STORAGE_ADMIN_MASTER, normalized);
      } catch {
        // ignore
      }
    }
    return ok;
  } catch {
    return false;
  }
}

export function loadSavedMasterKey(): string | null {
  try {
    return localStorage.getItem(STORAGE_ADMIN_MASTER);
  } catch {
    return null;
  }
}

export function clearSavedMasterKey(): void {
  try {
    localStorage.removeItem(STORAGE_ADMIN_MASTER);
  } catch {
    // ignore
  }
}

export async function signLicenseKeyWithMaster(
  rawMasterKey: string,
  opts: { plan: ProPlanType; days: number; deviceId: string },
): Promise<{ key: string; expiresAt: number | null; replyText: string }> {
  const privKey = await importPrivateKeyFromMaster(rawMasterKey);
  const now = Date.now();
  const cleanDevice = opts.deviceId.trim().toUpperCase() || '*';
  const days = Math.max(1, Math.min(3650, Math.floor(opts.days || 30)));
  const expiresAt = opts.plan === 'lifetime' ? null : now + days * 24 * 60 * 60 * 1000;

  const payload: LicensePayload = {
    p: opts.plan === 'lifetime' ? 'l' : 'm',
    e: expiresAt,
    d: cleanDevice,
    i: now,
  };

  const payloadB64 = uint8ArrayToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signingData = new TextEncoder().encode(`KD1.${payloadB64}`);
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privKey,
    signingData,
  );

  const key = `KD1.${payloadB64}.${uint8ArrayToBase64Url(new Uint8Array(sigBuf))}`;

  // Double-check against public key before returning
  const pubKey = await getPublicCryptoKey();
  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    pubKey,
    sigBuf,
    signingData,
  );
  if (!valid) {
    throw new Error('Kunci Master tidak cocok dengan kunci aplikasi.');
  }

  const planLabel =
    opts.plan === 'lifetime'
      ? 'KlikDo Pro Selamanya'
      : `KlikDo Pro Bulanan (${days} Hari)`;
  const expText = expiresAt ? formatIndonesianDate(expiresAt) : 'Aktif Selamanya';

  const replyText = [
    `Terima kasih! Pembayaran *${planLabel}* sudah kami terima.`,
    '',
    'Berikut *Kode Aktivasi KlikDo Pro* Anda:',
    key,
    '',
    `• Berlaku s/d: *${expText}*`,
    `• ID Perangkat: *${cleanDevice === '*' ? 'Universal' : cleanDevice}*`,
    '',
    '*Cara Aktivasi:*',
    '1. Buka aplikasi *KlikDo*',
    '2. Ketuk ikon *Mahkota / Pro* → tab *Aktivasi Kode*',
    '3. Tempel kode di atas lalu tekan *Aktifkan KlikDo Pro*',
  ].join('\n');

  return { key, expiresAt, replyText };
}
