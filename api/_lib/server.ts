import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { fetchMayarPaymentStatus, isMayarConfigured } from './mayar.js';
import { REFERRAL_RULES } from './referral.js';

export type ServerPlanType = 'monthly' | 'yearly' | 'windows_monthly' | 'windows_yearly';

export const PLAN_CATALOG: Record<
  ServerPlanType,
  { price: number; days: number; itemId: string; label: string; orderCode: string }
> = {
  monthly: {
    price: 9900,
    days: 30,
    itemId: 'klikdo-pro-monthly',
    label: 'KlikDo Pro Bulanan (30 Hari)',
    orderCode: 'M',
  },
  yearly: {
    price: 99000,
    days: 365,
    itemId: 'klikdo-pro-yearly',
    label: 'KlikDo Pro Tahunan (365 Hari)',
    orderCode: 'Y',
  },
  windows_monthly: {
    price: 15000,
    days: 30,
    itemId: 'klikdo-pro-windows-monthly',
    label: 'KlikDo Pro Windows Bulanan (30 Hari)',
    orderCode: 'WM',
  },
  windows_yearly: {
    price: 150000,
    days: 365,
    itemId: 'klikdo-pro-windows-yearly',
    label: 'KlikDo Pro Windows Tahunan (365 Hari)',
    orderCode: 'WY',
  },
};

/** transactions.payment_type of orders paid through Mayar; all others are Midtrans orders */
export const MAYAR_PAYMENT_TYPE = 'mayar';

/** Computers per account that may scan from a machine */
export const MAX_WINDOWS_DEVICES = 2;

export function isServerPlan(value: unknown): value is ServerPlanType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PLAN_CATALOG, value);
}

export interface ProfileRow {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  role: 'user' | 'admin';
  plan: 'free' | 'monthly' | 'yearly';
  pro_expires_at: string | null;
  windows_expires_at: string | null;
  monthly_exports: number;
  export_month: string | null;
  device_info: string | null;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
}

export interface TransactionRow {
  id: string;
  order_id: string;
  user_id: string;
  user_email: string;
  plan: ServerPlanType;
  amount: number;
  status: 'pending' | 'paid' | 'expired' | 'failed' | 'cancelled';
  payment_type: string;
  midtrans_transaction_id: string | null;
  qr_url: string | null;
  qr_string: string | null;
  expires_at: string | null;
  paid_at: string | null;
  raw_payload?: unknown;
  created_at: string;
  updated_at: string;
}

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Cache-Control': 'no-store',
};

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Calendar day "YYYY-MM-DD" in Jakarta; the server itself runs on UTC. */
export function jakartaDay(time: number | string): string {
  const ms = typeof time === 'number' ? time : Date.parse(time);
  return Number.isFinite(ms) ? new Date(ms + WIB_OFFSET_MS).toISOString().slice(0, 10) : '';
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

export function optionsResponse(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function getSupabaseUrl(): string {
  return (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
}

export function getSupabaseAdmin(): SupabaseClient {
  const url = getSupabaseUrl();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) {
    throw new Error('Konfigurasi server Supabase belum lengkap (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
  }
  return createClient(url, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/** The Google login client that Supabase also uses. Google Drive backup stays off until both are set. */
export function getGoogleOAuthClient(): { id: string; secret: string } | null {
  const id = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const secret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  return id && secret ? { id, secret } : null;
}

export function getAdminEmailSet(): Set<string> {
  const raw = process.env.ADMIN_EMAILS || '';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isMidtransProduction(): boolean {
  return String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';
}

export function getMidtransBaseUrl(): string {
  return isMidtransProduction()
    ? 'https://api.midtrans.com'
    : 'https://api.sandbox.midtrans.com';
}

export function isMidtransConfigured(): boolean {
  return Boolean((process.env.MIDTRANS_SERVER_KEY || '').trim());
}

export function getMidtransServerKey(): string {
  const key = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  if (!key) {
    throw new Error('MIDTRANS_SERVER_KEY belum diatur di Environment Variables Vercel.');
  }
  return key;
}

export function getMidtransAuthHeader(): string {
  const key = getMidtransServerKey();
  const token = Buffer.from(`${key}:`).toString('base64');
  return `Basic ${token}`;
}

export function verifyMidtransSignature(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  signatureKey: string,
): boolean {
  const serverKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  if (!serverKey || !orderId || !statusCode || !grossAmount || !signatureKey) {
    return false;
  }
  const expected = createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest('hex');
  try {
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signatureKey.trim().toLowerCase(), 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function computeEffectivePlan(profile: ProfileRow): {
  isPro: boolean;
  plan: 'free' | 'monthly' | 'yearly';
  expiresAtMs: number | null;
  windowsExpiresAtMs: number | null;
} {
  if (profile.plan === 'monthly' || profile.plan === 'yearly') {
    const expMs = profile.pro_expires_at ? Date.parse(profile.pro_expires_at) : NaN;
    if (Number.isFinite(expMs) && expMs > Date.now()) {
      const windowsMs = profile.windows_expires_at ? Date.parse(profile.windows_expires_at) : NaN;
      return {
        isPro: true,
        plan: profile.plan,
        expiresAtMs: expMs,
        windowsExpiresAtMs: windowsMs > Date.now() ? windowsMs : null,
      };
    }
  }
  return { isPro: false, plan: 'free', expiresAtMs: null, windowsExpiresAtMs: null };
}

/** What the app may unlock. Admins can always scan from a machine, to test and help users. */
export function buildLicense(profile: ProfileRow, isAdmin: boolean) {
  const effective = computeEffectivePlan(profile);
  return {
    isPro: effective.isPro,
    plan: effective.plan,
    expiresAt: effective.expiresAtMs,
    machineScan: isAdmin || effective.windowsExpiresAtMs !== null,
    windowsExpiresAt: effective.windowsExpiresAtMs,
  };
}

export async function verifyAuthenticatedProfile(
  req: Request,
  deviceInfoHint?: string,
): Promise<{ supabase: SupabaseClient; profile: ProfileRow; isAdmin: boolean } | Response> {
  const authHeader = req.headers.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) {
    return jsonResponse({ error: 'Silakan login dengan akun Google terlebih dahulu.' }, 401);
  }

  let supabase: SupabaseClient;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    console.error('[klikdo-auth] Supabase config error:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Server Supabase belum dikonfigurasi.' },
      503,
    );
  }

  const { data: userData, error: authErr } = await supabase.auth.getUser(match[1].trim());
  if (authErr || !userData?.user) {
    return jsonResponse({ error: 'Sesi Google tidak valid atau telah berakhir. Silakan login ulang.' }, 401);
  }

  const u = userData.user;
  const email = (u.email || '').trim().toLowerCase();
  const meta = (u.user_metadata || {}) as Record<string, unknown>;
  const fullName =
    (typeof meta.full_name === 'string' && meta.full_name) ||
    (typeof meta.name === 'string' && meta.name) ||
    email.split('@')[0] ||
    'Pengguna KlikDo';
  const avatarUrl =
    (typeof meta.avatar_url === 'string' && meta.avatar_url) ||
    (typeof meta.picture === 'string' && meta.picture) ||
    null;

  const adminSet = getAdminEmailSet();
  const envAdmin = adminSet.has(email);

  const { data: existing } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', u.id)
    .maybeSingle<ProfileRow>();

  const nowIso = new Date().toISOString();
  const nextRole: 'user' | 'admin' = envAdmin || existing?.role === 'admin' ? 'admin' : 'user';

  let profile: ProfileRow | null = null;
  if (!existing) {
    const { data: inserted, error: insErr } = await supabase
      .from('profiles')
      .insert({
        id: u.id,
        email,
        full_name: fullName,
        avatar_url: avatarUrl,
        role: nextRole,
        device_info: deviceInfoHint || null,
        last_seen_at: nowIso,
        updated_at: nowIso,
      })
      .select('*')
      .single<ProfileRow>();

    if (insErr) {
      console.error('[klikdo-auth] Failed to create profile:', insErr);
      return jsonResponse({ error: 'Gagal menyiapkan profil akun di database.' }, 500);
    }
    profile = inserted;
  } else {
    const updatePayload: Record<string, unknown> = {
      email,
      full_name: fullName,
      avatar_url: avatarUrl,
      last_seen_at: nowIso,
      updated_at: nowIso,
    };
    if (envAdmin && existing.role !== 'admin') {
      updatePayload.role = 'admin';
    }
    if (deviceInfoHint) {
      updatePayload.device_info = deviceInfoHint.slice(0, 120);
    }
    const { data: updated } = await supabase
      .from('profiles')
      .update(updatePayload)
      .eq('id', u.id)
      .select('*')
      .single<ProfileRow>();
    profile = updated || existing;
  }

  return {
    supabase,
    profile,
    isAdmin: profile.role === 'admin' || envAdmin,
  };
}

export async function activateUserProPlan(
  supabase: SupabaseClient,
  userId: string,
  plan: ServerPlanType,
  customDays?: number,
): Promise<ProfileRow> {
  const { data: current } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single<ProfileRow>();

  const days = customDays && customDays > 0 ? customDays : PLAN_CATALOG[plan].days;
  const now = Date.now();
  const extend = (current: string | null | undefined) => {
    const existingExp = current ? Date.parse(current) : 0;
    const baseMs = Number.isFinite(existingExp) && existingExp > now ? existingExp : now;
    return new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
  };
  // Same rules as settle_paid_transaction in supabase/schema.sql
  const isWindows = plan === 'windows_monthly' || plan === 'windows_yearly';
  const isYearly =
    plan === 'yearly' ||
    plan === 'windows_yearly' ||
    (isWindows && current && computeEffectivePlan(current).plan === 'yearly');

  const { data: updated, error } = await supabase
    .from('profiles')
    .update({
      plan: isYearly ? 'yearly' : 'monthly',
      pro_expires_at: extend(current?.pro_expires_at),
      ...(isWindows ? { windows_expires_at: extend(current?.windows_expires_at) } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId)
    .select('*')
    .single<ProfileRow>();

  if (error || !updated) {
    throw new Error(error?.message || 'Gagal mengaktifkan paket Pro pada profil user.');
  }
  return updated;
}

export function mapMidtransStatus(
  txStatus: string | undefined,
  fraudStatus?: string | undefined,
): 'pending' | 'paid' | 'expired' | 'failed' | 'cancelled' {
  const s = (txStatus || '').toLowerCase();
  const f = (fraudStatus || '').toLowerCase();
  if (s === 'settlement') return 'paid';
  if (s === 'capture' && (!f || f === 'accept')) return 'paid';
  if (s === 'expire') return 'expired';
  if (s === 'cancel') return 'cancelled';
  if (s === 'deny' || s === 'failure') return 'failed';
  return 'pending';
}

export function isMayarOrder(tx: Pick<TransactionRow, 'payment_type'>): boolean {
  return tx.payment_type === MAYAR_PAYMENT_TYPE;
}

export interface MidtransPaymentDetails {
  paymentType?: string | null;
  transactionId?: string | null;
  rawPayload?: unknown;
}

/**
 * Marks an order as paid and grants its Pro period in ONE database transaction
 * (see settle_paid_transaction in supabase/schema.sql). Either both happen or neither,
 * and repeating the call for an already paid order never adds the period twice. The commission of
 * the affiliate who invited the payer is recorded in the same step.
 * Throws when it fails; the order then stays unpaid in our database, so it can be retried.
 */
export async function settlePaidTransaction(
  supabase: SupabaseClient,
  tx: Pick<TransactionRow, 'order_id' | 'plan' | 'payment_type'>,
  details: MidtransPaymentDetails = {},
): Promise<ProfileRow> {
  const { data, error } = await supabase
    .rpc('settle_paid_transaction', {
      p_order_id: tx.order_id,
      p_days: PLAN_CATALOG[tx.plan].days,
      p_payment_type: details.paymentType || null,
      p_midtrans_transaction_id: details.transactionId || null,
      p_raw_payload: details.rawPayload ?? null,
      // Sandbox payments bring in no money, so they earn no commission either
      p_commission_percent: isMayarOrder(tx) || isMidtransProduction() ? REFERRAL_RULES.commissionPercent : 0,
      p_commission_first_only: REFERRAL_RULES.commissionFirstPaymentOnly,
    })
    .single<ProfileRow>();

  if (error || !data) {
    throw new Error(
      `Gagal mengaktifkan Pro untuk order ${tx.order_id}: ${error?.message || 'profil tidak ditemukan'}`,
    );
  }
  return data;
}

interface MidtransStatusResponse {
  transaction_status?: string;
  fraud_status?: string;
  transaction_id?: string;
  payment_type?: string;
}

// A payment made in the last minute can take a while to show up at Mayar
const MAYAR_EXPIRY_GRACE_MS = 60 * 60 * 1000;

/** Mayar's webhook carries no signature, so the state is always read from Mayar itself */
async function reconcileMayarOrder(
  supabase: SupabaseClient,
  tx: TransactionRow,
): Promise<{ status: TransactionRow['status']; profile: ProfileRow | null }> {
  if (!tx.midtrans_transaction_id) throw new Error(`Order ${tx.order_id} has no Mayar payment id`);
  const mayarStatus = await fetchMayarPaymentStatus(tx.midtrans_transaction_id);

  if (mayarStatus === 'paid') {
    return { status: 'paid', profile: await settlePaidTransaction(supabase, tx) };
  }
  if (mayarStatus !== 'unpaid' && mayarStatus !== 'closed') {
    console.warn(`[klikdo-billing] Unknown Mayar status "${mayarStatus}" for order ${tx.order_id}`);
  }

  const expired =
    tx.expires_at !== null && Date.now() > Date.parse(tx.expires_at) + MAYAR_EXPIRY_GRACE_MS;
  const status = expired ? 'expired' : mayarStatus === 'closed' ? 'cancelled' : 'pending';
  if (status !== 'pending') {
    const { error } = await supabase
      .from('transactions')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', tx.id)
      .eq('status', 'pending');
    if (error) throw new Error(error.message);
  }
  return { status, profile: null };
}

/**
 * Asks Mayar or Midtrans for the current state of a pending order and applies it.
 * `profile` is set only when the order turned out to be paid.
 */
export async function reconcilePendingTransaction(
  supabase: SupabaseClient,
  tx: TransactionRow,
): Promise<{ status: TransactionRow['status']; profile: ProfileRow | null }> {
  if (isMayarOrder(tx)) return reconcileMayarOrder(supabase, tx);

  const res = await fetch(
    `${getMidtransBaseUrl()}/v2/${encodeURIComponent(tx.order_id)}/status`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: getMidtransAuthHeader(),
      },
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!res.ok) return { status: tx.status, profile: null };

  const mt = (await res.json()) as MidtransStatusResponse;
  const mapped = mapMidtransStatus(mt.transaction_status, mt.fraud_status);

  if (mapped === 'paid') {
    const profile = await settlePaidTransaction(supabase, tx, {
      paymentType: mt.payment_type,
      transactionId: mt.transaction_id,
      rawPayload: mt,
    });
    return { status: 'paid', profile };
  }

  if (mapped !== 'pending') {
    const { error } = await supabase
      .from('transactions')
      .update({
        status: mapped,
        midtrans_transaction_id: mt.transaction_id || tx.midtrans_transaction_id,
        raw_payload: mt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', tx.id)
      .eq('status', 'pending');
    if (error) throw new Error(error.message);
  }
  return { status: mapped, profile: null };
}

/**
 * Safety net for payers whose webhook never got through and who closed the payment screen:
 * re-checks their recent pending orders. Never throws, so it cannot block loading the account.
 */
export async function recoverPendingPayments(
  supabase: SupabaseClient,
  userId: string,
): Promise<ProfileRow | null> {
  if (!isMidtransConfigured() && !isMayarConfigured()) return null;

  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: pending, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'pending')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(5)
    .returns<TransactionRow[]>();
  if (error) {
    console.error('[klikdo-billing] Failed to load pending orders:', error);
    return null;
  }

  const results = await Promise.allSettled(
    (pending || []).map((tx) => reconcilePendingTransaction(supabase, tx)),
  );
  let recovered = false;
  for (const r of results) {
    if (r.status === 'rejected') {
      console.error('[klikdo-billing] Failed to recover pending order:', r.reason);
    } else if (r.value.profile) {
      recovered = true;
    }
  }
  return recovered ? fetchProfile(supabase, userId) : null;
}

export async function fetchProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<ProfileRow | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle<ProfileRow>();
  if (error) throw new Error(error.message);
  return data;
}
