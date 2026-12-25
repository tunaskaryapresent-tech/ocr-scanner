import { randomInt } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export const REFERRAL_RULES = {
  /** Pro days for the invited friend, and again for the inviter */
  days: 7,
  /** An account can use an invite code this long after it was created */
  newAccountDays: 7,
  /** Rewards an inviter can get per window; further ones wait for the next window */
  maxRewards: 4,
  windowDays: 30,
} as const;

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

/** Gives the inviter every reward that is due and returns their totals */
export async function settleReferralRewards(
  supabase: SupabaseClient,
  inviterId: string,
): Promise<{ friends: number; rewarded: number }> {
  const { data, error } = await supabase
    .rpc('settle_referral_rewards', {
      p_inviter: inviterId,
      p_days: REFERRAL_RULES.days,
      p_max_rewards: REFERRAL_RULES.maxRewards,
      p_window_days: REFERRAL_RULES.windowDays,
    })
    .single<{ friends: number; rewarded: number }>();
  if (error || !data) throw new Error(error?.message || 'No referral totals');
  return data;
}

/** An invited friend saved a document: their inviter's reward is due. Never throws. */
export async function markReferralActive(supabase: SupabaseClient, inviteeId: string): Promise<void> {
  const { error } = await supabase.rpc('mark_referral_active', {
    p_invitee: inviteeId,
    p_days: REFERRAL_RULES.days,
    p_max_rewards: REFERRAL_RULES.maxRewards,
    p_window_days: REFERRAL_RULES.windowDays,
  });
  if (error) console.error('[klikdo-referral] mark_referral_active error:', error);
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
