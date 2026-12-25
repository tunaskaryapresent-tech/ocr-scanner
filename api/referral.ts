import {
  REFERRAL_RULES,
  canClaimReferral,
  claimReferral,
  fetchAffiliateSummary,
  getOrCreateReferralCode,
  parseDeviceId,
  requestPayout,
  type ClaimResult,
  type PayoutResult,
} from './_lib/referral.js';
import {
  buildLicense,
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
  device_used: 'Perangkat ini sudah pernah dipakai untuk kode ajakan.',
};

const PAYOUT_MESSAGES: Record<PayoutResult, string> = {
  ok: 'Permintaan pencairan terkirim. Komisi akan ditransfer oleh admin KlikDo.',
  invalid_account: 'Periksa lagi tujuan, nomor (8 sampai 20 angka), dan nama pemiliknya.',
  already_requested: 'Pencairan sebelumnya masih diproses.',
  below_minimum: `Pencairan bisa diminta setelah saldo mencapai Rp ${REFERRAL_RULES.minimumPayout.toLocaleString('id-ID')}.`,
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
    const [summary, canClaim] = await Promise.all([
      fetchAffiliateSummary(auth.supabase, auth.profile.id),
      canClaimReferral(auth.supabase, auth.profile),
    ]);
    return jsonResponse({
      code,
      ...summary,
      // Older APKs still show the former reward of Pro days
      rewarded: 0,
      canClaim,
      license: buildLicense(auth.profile, auth.isAdmin),
    });
  } catch (err) {
    console.error('[api/referral] GET error:', err);
    return jsonResponse({ error: 'Affiliate belum bisa dibuka. Coba lagi sebentar lagi.' }, 500);
  }
}

/** Uses a friend's code, or asks for a payout. A refusal is a normal answer with ok: false, not an error. */
export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    const body = (await req.json().catch(() => ({}))) as {
      action?: unknown;
      code?: unknown;
      deviceId?: unknown;
      method?: unknown;
      accountNumber?: unknown;
      accountName?: unknown;
    };

    if (body.action === 'request_payout') {
      const result = await requestPayout(auth.supabase, auth.profile.id, body);
      return jsonResponse({ ok: result === 'ok', message: PAYOUT_MESSAGES[result] });
    }

    const deviceId = parseDeviceId(body.deviceId);
    if (typeof body.code !== 'string' || !deviceId) {
      return jsonResponse({ error: 'Kode ajakan atau ID perangkat tidak valid.' }, 400);
    }

    const result = await claimReferral(auth.supabase, auth.profile.id, body.code, deviceId);
    return jsonResponse({ ok: result === 'ok', message: CLAIM_MESSAGES[result] });
  } catch (err) {
    console.error('[api/referral] POST error:', err);
    return jsonResponse({ error: 'Permintaan belum bisa diproses. Coba lagi sebentar lagi.' }, 500);
  }
}
