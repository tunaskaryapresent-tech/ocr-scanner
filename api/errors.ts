import { createHash } from 'node:crypto';
import {
  getSupabaseAdmin,
  jsonResponse,
  optionsResponse,
  verifyAuthenticatedProfile,
} from './_lib/server.js';

/*
 * Faults in the app, sent by src/utils/errorReporter.ts without a login or an account, and shown to
 * admins. The same fault is one row with a counter, and the database keeps at most 200 rows.
 */

const MAX_BODY = 4000;

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replaceAll('\u0000', '').trim().slice(0, max) : '';

/** ?clear=1 is an admin emptying the list; anything else is a report */
export async function POST(req: Request): Promise<Response> {
  try {
    if (new URL(req.url).searchParams.get('clear')) return await clearErrors(req);

    const raw = await req.text();
    if (raw.length > MAX_BODY) return jsonResponse({ error: 'Laporan terlalu besar.' }, 413);
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw) || {};
    } catch {
      return jsonResponse({ error: 'Laporan tidak terbaca.' }, 400);
    }
    const message = text(body.message, 300);
    if (!message) return jsonResponse({ error: 'Laporan kosong.' }, 400);
    const platform = text(body.platform, 80);
    const { error } = await getSupabaseAdmin().rpc('report_app_error', {
      p_fingerprint: createHash('sha256').update(`${message}|${platform}`).digest('hex').slice(0, 32),
      p_message: message,
      p_stack: text(body.stack, 1500),
      p_platform: platform,
      p_path: text(body.path, 60),
    });
    if (error) throw new Error(error.message);
    return jsonResponse({ ok: true });
  } catch (err) {
    console.error('[api/errors] POST error:', err);
    return jsonResponse({ error: 'Laporan gagal disimpan.' }, 500);
  }
}

async function clearErrors(req: Request): Promise<Response> {
  const auth = await verifyAuthenticatedProfile(req);
  if (auth instanceof Response) return auth;
  if (!auth.isAdmin) return jsonResponse({ error: 'Akses ditolak. Khusus Admin KlikDo.' }, 403);
  const { error } = await auth.supabase.from('app_errors').delete().gte('id', 0);
  if (error) throw new Error(error.message);
  return jsonResponse({ ok: true });
}

export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;
    if (!auth.isAdmin) return jsonResponse({ error: 'Akses ditolak. Khusus Admin KlikDo.' }, 403);
    const { data, error } = await auth.supabase
      .from('app_errors')
      .select('id, message, stack, platform, path, count, last_seen_at')
      .order('last_seen_at', { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return jsonResponse({ errors: data || [] });
  } catch (err) {
    console.error('[api/errors] GET error:', err);
    return jsonResponse({ error: 'Gagal memuat laporan error.' }, 500);
  }
}
