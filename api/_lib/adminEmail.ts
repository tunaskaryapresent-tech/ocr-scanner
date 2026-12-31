import type { SupabaseClient } from '@supabase/supabase-js';
import { getAdminEmailSet } from './server.js';

/** Sent through Resend. Its own address only reaches the owner of the Resend account, which is enough here. */
const DEFAULT_SENDER = 'KlikDo <onboarding@resend.dev>';
const SEND_TIMEOUT_MS = 6000;

export function isAdminEmailReady(): boolean {
  return Boolean((process.env.RESEND_API_KEY || '').trim());
}

async function adminAddresses(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('email')
    .eq('role', 'admin')
    .returns<{ email: string }[]>();
  if (error) throw new Error(error.message);
  return [...new Set([...getAdminEmailSet(), ...(data || []).map((p) => p.email.toLowerCase())])];
}

/** Writes to every admin apart, so one refused address does not stop the others. Throws when none got it. */
export async function emailAdmins(
  supabase: SupabaseClient,
  subject: string,
  text: string,
): Promise<string[]> {
  const key = (process.env.RESEND_API_KEY || '').trim();
  if (!key) throw new Error('RESEND_API_KEY belum diisi di Vercel.');
  const addresses = await adminAddresses(supabase);
  const results = await Promise.allSettled(
    addresses.map(async (to) => {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: (process.env.EMAIL_FROM || '').trim() || DEFAULT_SENDER,
          to: [to],
          subject,
          text,
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message || `Resend menjawab ${res.status}`);
      }
      return to;
    }),
  );
  const sent: string[] = [];
  let reason = 'Belum ada email admin.';
  for (const r of results) {
    if (r.status === 'fulfilled') sent.push(r.value);
    else {
      reason = r.reason instanceof Error ? r.reason.message : String(r.reason);
      console.error('[klikdo-email] Not sent:', reason);
    }
  }
  if (sent.length === 0) throw new Error(reason);
  return sent;
}
