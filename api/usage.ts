import { createHmac } from 'node:crypto';
import {
  getSupabaseAdmin,
  jakartaDay,
  jsonResponse,
  optionsResponse,
  verifyAuthenticatedProfile,
} from './_lib/server.js';

/*
 * The free monthly quota, counted for each device and account, so that installing KlikDo again or
 * clearing its data gives no new one. The network is only recorded: phones change their IP address
 * all the time and many people share one, so it must never decide who may use KlikDo.
 */

const DEVICE = /^(a:[0-9a-f]{64}|w:KD-[A-Z0-9]{6})$/;
const MAX_COUNT = 100_000;
/** Around the first of the month a phone in another time zone is right, not cheating */
const CLOCK_TOLERANCE_MS = 48 * 60 * 60 * 1000;
/** Networks with fewer devices are ordinary homes */
const BUSY_NETWORK = 4;

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

/** A fingerprint that shows whether two devices share a network, without keeping the address */
function networkOf(req: Request): string {
  const ip = (req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (!ip) return '';
  // A home gets a whole IPv6 block, and every device in it changes its own part
  const network = ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
  return createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY || '')
    .update(network)
    .digest('hex')
    .slice(0, 16);
}

export async function POST(req: Request): Promise<Response> {
  try {
    const body = ((await req.json().catch(() => null)) || {}) as Record<string, unknown>;
    if (typeof body.device !== 'string' || !DEVICE.test(body.device)) {
      return jsonResponse({ error: 'ID perangkat tidak valid.' }, 400);
    }
    const now = Date.now();
    const month = jakartaDay(now).slice(0, 7);
    // A count from another month only matters when the phone's clock was moved to get a new quota
    const clockIsWrong = Math.abs(now - Number(body.now)) > CLOCK_TOLERANCE_MS;
    const isUsable = body.month === month || clockIsWrong;
    const reported = Math.min(MAX_COUNT, Math.max(0, Math.floor(Number(body.count) || 0)));

    const supabase = getSupabaseAdmin();
    const owners = [body.device];
    const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (token) {
      const { data } = await supabase.auth.getUser(token.trim());
      if (data?.user) owners.push(`u:${data.user.id}`);
    }
    const { data, error } = await supabase.rpc('sync_free_usage', {
      p_owners: owners,
      p_month: month,
      p_count: isUsable ? reported : 0,
      p_platform: typeof body.platform === 'string' ? body.platform.slice(0, 80) : '',
      p_network: networkOf(req),
    });
    if (error) throw new Error(error.message);
    return jsonResponse({ count: Number(data) || 0, applies: isUsable });
  } catch (err) {
    console.error('[api/usage] POST error:', err);
    return jsonResponse({ error: 'Kuota belum bisa disinkronkan.' }, 500);
  }
}

interface UsageRow {
  owner: string;
  count: number;
  platform: string;
  network: string;
  last_seen_at: string;
}

/** Admin: how many devices were active this month, and which networks have suspiciously many */
export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;
    if (!auth.isAdmin) return jsonResponse({ error: 'Akses ditolak. Khusus Admin KlikDo.' }, 403);
    const { data, error } = await auth.supabase
      .from('free_usage')
      .select('owner, count, platform, network, last_seen_at')
      .eq('month', jakartaDay(Date.now()).slice(0, 7))
      .order('last_seen_at', { ascending: false })
      .limit(1000)
      .returns<UsageRow[]>();
    if (error) throw new Error(error.message);

    const devices = (data || []).filter((r) => !r.owner.startsWith('u:'));
    const networks = new Map<string, UsageRow[]>();
    for (const d of devices) {
      if (d.network) networks.set(d.network, [...(networks.get(d.network) || []), d]);
    }
    return jsonResponse({
      devices: devices.length,
      busyNetworks: [...networks.entries()]
        .filter(([, list]) => list.length >= BUSY_NETWORK)
        .map(([id, list]) => ({
          id: id.slice(0, 6).toUpperCase(),
          devices: list.length,
          documents: list.reduce((sum, d) => sum + d.count, 0),
          platforms: [...new Set(list.map((d) => d.platform))].slice(0, 6),
          lastSeenAt: list[0].last_seen_at,
        }))
        .sort((a, b) => b.devices - a.devices)
        .slice(0, 20),
    });
  } catch (err) {
    console.error('[api/usage] GET error:', err);
    return jsonResponse({ error: 'Gagal memuat data perangkat.' }, 500);
  }
}
