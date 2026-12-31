import { getSupabaseAdmin, jsonResponse } from '../_lib/server.js';

/**
 * Called by the schedules in vercel.json. Supabase pauses free projects after about a week
 * with little database activity, so this reads one id from each table and throws it away.
 * It also clears error reports that did not come back for 30 days, and free quotas of past months.
 * It needs no login: nobody notices an extra call, and it never returns data.
 */
export async function GET(): Promise<Response> {
  try {
    const supabase = getSupabaseAdmin();
    for (const table of ['profiles', 'transactions']) {
      const { error } = await supabase.from(table).select('id').limit(1);
      if (error) throw new Error(`${table}: ${error.message}`);
    }
    const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { error: cleanErr } = await supabase.from('app_errors').delete().lt('last_seen_at', monthAgo);
    if (cleanErr) console.error('[api/cron/keep-alive] Old error reports:', cleanErr);
    const lastMonths = new Date(Date.now() - 70 * 24 * 60 * 60 * 1000).toISOString().slice(0, 7);
    const { error: usageErr } = await supabase.from('free_usage').delete().lt('month', lastMonths);
    if (usageErr) console.error('[api/cron/keep-alive] Old free quotas:', usageErr);
    return jsonResponse({ ok: true });
  } catch (err) {
    console.error('[api/cron/keep-alive] Database read failed:', err);
    return jsonResponse({ ok: false }, 500);
  }
}
