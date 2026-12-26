import { randomInt } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export const REFERRAL_RULES = {
  /** Pro days for the invited friend */
  days: 2,
  /** An account can use an invite code this long after it was created */
  newAccountDays: 7,
  /** Share of a friend's payment that goes to the inviter */
  commissionPercent: 20,
  /** false: every payment of the friend earns commission. true: only their first one. */
  commissionFirstPaymentOnly: false,
  /** Smallest balance in rupiah that can be paid out */
  minimumPayout: 50000,
} as const;

/** Where a commission can be transferred to */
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

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_PATTERN = /^[A-Z2-9]{6}$/;
const DEVICE_ID_PATTERN = /^KD-[A-Z0-9]{6}$/;
const UNIQUE_VIOLATION = '23505';

export type ClaimResult =
  | 'ok'
  | 'already_claimed'
  | 'unknown_code'
  | 'own_code'
  | 'not_new'
  | 'device_used';

export function parseDeviceId(value: unknown): string | null {
  return typeof value === 'string' && DEVICE_ID_PATTERN.test(value) ? value : null;
}

function makeCode(): string {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

/** The user's own invite code, created on first use. Remembers the phone it was last opened on. */
export async function getOrCreateReferralCode(
  supabase: SupabaseClient,
  userId: string,
  deviceId: string | null,
): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: existing, error: readError } = await supabase
      .from('referral_codes')
      .select('code, device_id')
      .eq('user_id', userId)
      .maybeSingle<{ code: string; device_id: string | null }>();
    if (readError) throw new Error(readError.message);

    if (existing) {
      if (deviceId && deviceId !== existing.device_id) {
        const { error } = await supabase
          .from('referral_codes')
          .update({ device_id: deviceId })
          .eq('user_id', userId);
        if (error) throw new Error(error.message);
      }
      return existing.code;
    }

    const code = makeCode();
    const { error } = await supabase
      .from('referral_codes')
      .insert({ user_id: userId, code, device_id: deviceId });
    if (!error) return code;
    // Either the code is taken or a parallel request created this user's code: look again
    if (error.code !== UNIQUE_VIOLATION) throw new Error(error.message);
  }
  throw new Error('Could not create a unique referral code');
}

export async function claimReferral(
  supabase: SupabaseClient,
  inviteeId: string,
  rawCode: string,
  deviceId: string,
): Promise<ClaimResult> {
  const code = rawCode.trim().toUpperCase();
  if (!CODE_PATTERN.test(code)) return 'unknown_code';
  const { data, error } = await supabase.rpc('claim_referral', {
    p_invitee: inviteeId,
    p_code: code,
    p_device_id: deviceId,
    p_days: REFERRAL_RULES.days,
    p_new_account_days: REFERRAL_RULES.newAccountDays,
  });
  if (error) throw new Error(error.message);
  return data as ClaimResult;
}

export interface PayoutRow {
  id: string;
  user_id: string;
  amount: number;
  method: string;
  account_number: string;
  account_name: string;
  status: 'requested' | 'paid' | 'rejected';
  note: string | null;
  created_at: string;
  finished_at: string | null;
}

/** What the inviter earned so far, in rupiah, and their latest payouts */
export async function fetchAffiliateSummary(supabase: SupabaseClient, inviterId: string) {
  const [totals, payouts] = await Promise.all([
    supabase.rpc('affiliate_summary', { p_user: inviterId }).single<{
      friends: number;
      subscribers: number;
      balance: number;
      in_payout: number;
      paid_out: number;
    }>(),
    supabase
      .from('affiliate_payouts')
      .select('*')
      .eq('user_id', inviterId)
      .order('created_at', { ascending: false })
      .limit(5)
      .returns<PayoutRow[]>(),
  ]);
  if (totals.error || !totals.data) throw new Error(totals.error?.message || 'No affiliate totals');
  if (payouts.error) throw new Error(payouts.error.message);
  return {
    friends: totals.data.friends,
    subscribers: totals.data.subscribers,
    balance: totals.data.balance,
    inPayout: totals.data.in_payout,
    paidOut: totals.data.paid_out,
    payouts: payouts.data.map((p) => ({
      id: p.id,
      amount: p.amount,
      method: p.method,
      accountNumber: p.account_number,
      accountName: p.account_name,
      status: p.status,
      note: p.note,
      createdAt: p.created_at,
    })),
  };
}

export type PayoutResult = 'ok' | 'invalid_account' | 'already_requested' | 'below_minimum';

/** Asks for a payout of the whole balance; the admin transfers it by hand */
export async function requestPayout(
  supabase: SupabaseClient,
  inviterId: string,
  account: { method?: unknown; accountNumber?: unknown; accountName?: unknown },
): Promise<PayoutResult> {
  const { method } = account;
  const number = typeof account.accountNumber === 'string' ? account.accountNumber.replace(/[\s-]/g, '') : '';
  const name = typeof account.accountName === 'string' ? account.accountName.trim() : '';
  if (
    typeof method !== 'string' ||
    !PAYOUT_METHODS.includes(method) ||
    !/^\d{8,20}$/.test(number) ||
    name.length < 3 ||
    name.length > 60
  ) {
    return 'invalid_account';
  }
  const { data, error } = await supabase.rpc('request_affiliate_payout', {
    p_user: inviterId,
    p_minimum: REFERRAL_RULES.minimumPayout,
    p_method: method,
    p_account_number: number,
    p_account_name: name,
  });
  if (error) throw new Error(error.message);
  return data as PayoutResult;
}

/** Whether this account may still enter a friend's code */
export async function canClaimReferral(
  supabase: SupabaseClient,
  profile: { id: string; created_at: string },
): Promise<boolean> {
  const ageMs = Date.now() - Date.parse(profile.created_at);
  if (ageMs > REFERRAL_RULES.newAccountDays * 24 * 60 * 60 * 1000) return false;
  const { data, error } = await supabase
    .from('referrals')
    .select('invitee_id')
    .eq('invitee_id', profile.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return !data;
}
