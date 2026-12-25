import { markReferralActive } from './_lib/referral.js';
import {
  computeEffectivePlan,
  getGoogleOAuthClient,
  jakartaDay,
  jsonResponse,
  optionsResponse,
  recoverPendingPayments,
  verifyAuthenticatedProfile,
} from './_lib/server.js';

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

export async function GET(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url);
    const deviceHint = url.searchParams.get('device') || undefined;
    const auth = await verifyAuthenticatedProfile(req, deviceHint);
    if (auth instanceof Response) return auth;

    const recovered = await recoverPendingPayments(auth.supabase, auth.profile.id).catch((err) => {
      console.error('[api/me] Payment recovery error:', err);
      return null;
    });
    const effective = computeEffectivePlan(recovered || auth.profile);
    return jsonResponse({
      user: {
        id: auth.profile.id,
        email: auth.profile.email,
        fullName: auth.profile.full_name,
        avatarUrl: auth.profile.avatar_url,
        role: auth.isAdmin ? 'admin' : auth.profile.role,
        isAdmin: auth.isAdmin,
      },
      license: {
        isPro: effective.isPro,
        plan: effective.plan,
        expiresAt: effective.expiresAtMs,
      },
      usage: {
        monthlyExports: auth.profile.monthly_exports || 0,
        exportMonth: auth.profile.export_month,
      },
      driveBackupReady: getGoogleOAuthClient() !== null,
    });
  } catch (err) {
    console.error('[api/me] GET error:', err);
    return jsonResponse({ error: 'Gagal memuat profil akun.' }, 500);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      deviceInfo?: string;
    };

    if (body.action === 'track_export') {
      const now = new Date();
      const monthKey = jakartaDay(now.getTime()).slice(0, 7);
      const sameMonth = auth.profile.export_month === monthKey;
      const nextCount = (sameMonth ? auth.profile.monthly_exports : 0) + 1;

      const { error } = await auth.supabase
        .from('profiles')
        .update({
          monthly_exports: nextCount,
          export_month: monthKey,
          device_info: body.deviceInfo ? body.deviceInfo.slice(0, 120) : auth.profile.device_info,
          last_seen_at: now.toISOString(),
          updated_at: now.toISOString(),
        })
        .eq('id', auth.profile.id);

      if (error) {
        console.error('[api/me] track_export error:', error);
      }
      await markReferralActive(auth.supabase, auth.profile.id);
      return jsonResponse({ ok: true, monthlyExports: nextCount, exportMonth: monthKey });
    }

    return jsonResponse({ ok: true });
  } catch (err) {
    console.error('[api/me] POST error:', err);
    return jsonResponse({ error: 'Gagal memperbarui aktivitas akun.' }, 500);
  }
}
