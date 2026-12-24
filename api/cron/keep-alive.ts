import { getSupabaseAdmin, jsonResponse } from '../_lib/server.js';

/**
 * Called by the schedules in vercel.json. Supabase pauses free projects after about a week
 * with little database activity, so this reads one id from each table and throws it away.
 * It needs no login: it changes nothing and never returns data.
 */
export async function GET(): Promise<Response> {
  try {
    const supabase = getSupabaseAdmin();
    for (const table of ['profiles', 'transactions']) {
      const { error } = await supabase.from(table).select('id').limit(1);
      if (error) throw new Error(`${table}: ${error.message}`);
    }
    return jsonResponse({ ok: true });
  } catch (err) {
    console.error('[api/cron/keep-alive] Database read failed:', err);
    return jsonResponse({ ok: false }, 500);
  }
}
