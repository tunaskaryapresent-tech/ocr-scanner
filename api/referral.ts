import {
  REFERRAL_RULES,
  canClaimReferral,
  claimReferral,
  getOrCreateReferralCode,
  parseDeviceId,
  settleReferralRewards,
  type ClaimResult,
} from './_lib/referral.js';
import {
  computeEffectivePlan,
  fetchProfile,
  jsonResponse,
  optionsResponse,
  verifyAuthenticatedProfile,
} from './_lib/server.js';

const CLAIM_MESSAGES: Record<ClaimResult, string> = {
  ok: `Selamat! KlikDo Pro ${REFERRAL_RULES.days} hari sudah aktif.`,
  already_claimed: 'Akun ini sudah pernah memakai kode ajakan.',
  unknown_code: 'Kode ajakan tidak ditemukan. Periksa lagi kodenya.',
  own_code: 'Ini kode Anda sendiri. Bagikan ke teman, ya.',
  not_new: 'Kode ajakan hanya untuk akun baru KlikDo.',
  device_used: 'Perangkat ini sudah pernah dipakai untuk Ajak Teman.',
};

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

/** The signed-in user's own code and results */
export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    const deviceId = parseDeviceId(new URL(req.url).searchParams.get('deviceId'));
    const code = await getOrCreateReferralCode(auth.supabase, auth.profile.id, deviceId);
    const [totals, canClaim] = await Promise.all([
      settleReferralRewards(auth.supabase, auth.profile.id),
      canClaimReferral(auth.supabase, auth.profile),
    ]);
    // Settling may just have added Pro days
    const profile = (await fetchProfile(auth.supabase, auth.profile.id)) || auth.profile;
    const effective = computeEffectivePlan(profile);
    return jsonResponse({
      code,
      friends: totals.friends,
      rewarded: totals.rewarded,
      canClaim,
      license: {
        isPro: effective.isPro,
        plan: effective.plan,
        expiresAt: effective.expiresAtMs,
      },
    });
  } catch (err) {
    console.error('[api/referral] GET error:', err);
    return jsonResponse({ error: 'Ajak Teman belum bisa dibuka. Coba lagi sebentar lagi.' }, 500);
  }
}

/** Uses a friend's code. A refused code is a normal answer with ok: false, not an error. */
export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    const body = (await req.json().catch(() => ({}))) as { code?: unknown; deviceId?: unknown };
    const deviceId = parseDeviceId(body.deviceId);
    if (typeof body.code !== 'string' || !deviceId) {
      return jsonResponse({ error: 'Kode ajakan atau ID perangkat tidak valid.' }, 400);
    }

    const result = await claimReferral(auth.supabase, auth.profile.id, body.code, deviceId);
    return jsonResponse({ ok: result === 'ok', message: CLAIM_MESSAGES[result] });
  } catch (err) {
    console.error('[api/referral] POST error:', err);
    return jsonResponse({ error: 'Kode ajakan belum bisa diproses. Coba lagi sebentar lagi.' }, 500);
  }
}
