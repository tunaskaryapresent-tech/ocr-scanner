import { parseDeviceId } from './_lib/referral.js';
import {
  MAX_WINDOWS_DEVICES,
  buildLicense,
  jsonResponse,
  optionsResponse,
  verifyAuthenticatedProfile,
} from './_lib/server.js';

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

/**
 * Computers that scan from a machine with the Pro Windows plan. "register" is asked before a scan;
 * "release" frees a place for another computer. A refusal is a normal answer, not an error.
 */
export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    const body = (await req.json().catch(() => ({}))) as { action?: unknown; deviceId?: unknown };
    const deviceId = parseDeviceId(body.deviceId);
    if (!deviceId || (body.action !== 'register' && body.action !== 'release')) {
      return jsonResponse({ error: 'Permintaan komputer tidak valid.' }, 400);
    }

    if (body.action === 'release') {
      const { error } = await auth.supabase
        .from('windows_devices')
        .delete()
        .eq('user_id', auth.profile.id)
        .eq('device_id', deviceId);
      if (error) throw new Error(error.message);
      return jsonResponse({ result: 'ok' });
    }

    if (!buildLicense(auth.profile, auth.isAdmin).machineScan) {
      return jsonResponse({ result: 'no_plan' });
    }
    const { data: allowed, error } = await auth.supabase.rpc('register_windows_device', {
      p_user: auth.profile.id,
      p_device_id: deviceId,
      p_max: MAX_WINDOWS_DEVICES,
    });
    if (error) throw new Error(error.message);
    if (allowed) return jsonResponse({ result: 'ok' });

    const { data: devices, error: listError } = await auth.supabase
      .from('windows_devices')
      .select('device_id, last_used_at')
      .eq('user_id', auth.profile.id)
      .order('last_used_at', { ascending: false })
      .returns<{ device_id: string; last_used_at: string }[]>();
    if (listError) throw new Error(listError.message);
    return jsonResponse({
      result: 'full',
      devices: (devices || []).map((d) => ({ id: d.device_id, lastUsedAt: d.last_used_at })),
    });
  } catch (err) {
    console.error('[api/windows-devices] POST error:', err);
    return jsonResponse({ error: 'Komputer ini belum bisa diperiksa. Coba lagi sebentar lagi.' }, 500);
  }
}
