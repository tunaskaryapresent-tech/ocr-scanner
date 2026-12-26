import type { PayoutRow } from '../_lib/referral.js';
import { jsonResponse, optionsResponse, verifyAuthenticatedProfile } from '../_lib/server.js';

interface CommissionRow {
  id: string;
  order_id: string;
  inviter_id: string;
  invitee_id: string | null;
  payment_amount: number;
  percent: number;
  amount: number;
  payout_id: string | null;
  voided_at: string | null;
  created_at: string;
}

const LIST_LIMIT = 200;

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

/** Payouts and commissions, newest first, with the payouts still to be transferred on top */
export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;
    if (!auth.isAdmin) {
      return jsonResponse({ error: 'Akses ditolak. Khusus Admin KlikDo.' }, 403);
    }

    const payoutQuery = () =>
      auth.supabase.from('affiliate_payouts').select('*').limit(LIST_LIMIT);
    const [open, finished, commissions] = await Promise.all([
      payoutQuery()
        .eq('status', 'requested')
        .order('created_at', { ascending: true })
        .returns<PayoutRow[]>(),
      payoutQuery()
        .neq('status', 'requested')
        .order('finished_at', { ascending: false })
        .returns<PayoutRow[]>(),
      auth.supabase
        .from('affiliate_commissions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(LIST_LIMIT)
        .returns<CommissionRow[]>(),
    ]);
    const error = open.error || finished.error || commissions.error;
    if (error) throw new Error(error.message);

    const payouts = [...(open.data || []), ...(finished.data || [])];
    const userIds = new Set<string>(payouts.map((p) => p.user_id));
    for (const c of commissions.data || []) {
      userIds.add(c.inviter_id);
      if (c.invitee_id) userIds.add(c.invitee_id);
    }
    const emails = new Map<string, string>();
    const ids = [...userIds];
    // In parts, because the ids travel in the address of the request
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error: emailError } = await auth.supabase
        .from('profiles')
        .select('id, email')
        .in('id', ids.slice(i, i + 100))
        .returns<{ id: string; email: string }[]>();
      if (emailError) throw new Error(emailError.message);
      for (const p of data) emails.set(p.id, p.email);
    }

    return jsonResponse({
      payouts: payouts.map((p) => ({
        id: p.id,
        userEmail: emails.get(p.user_id) || '-',
        amount: p.amount,
        method: p.method,
        accountNumber: p.account_number,
        accountName: p.account_name,
        status: p.status,
        createdAt: p.created_at,
        finishedAt: p.finished_at,
      })),
      commissions: (commissions.data || []).map((c) => ({
        id: c.id,
        orderId: c.order_id,
        inviterEmail: emails.get(c.inviter_id) || '-',
        inviteeEmail: c.invitee_id ? emails.get(c.invitee_id) || '-' : 'Akun dihapus',
        paymentAmount: c.payment_amount,
        percent: c.percent,
        amount: c.amount,
        state: c.voided_at ? 'voided' : c.payout_id ? 'in_payout' : 'open',
        createdAt: c.created_at,
      })),
    });
  } catch (err) {
    console.error('[api/admin/affiliate] GET error:', err);
    return jsonResponse({ error: 'Gagal memuat data affiliate.' }, 500);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;
    if (!auth.isAdmin) {
      return jsonResponse({ error: 'Akses ditolak. Khusus Admin KlikDo.' }, 403);
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: 'payout_paid' | 'payout_rejected' | 'void_commission';
      id?: string;
      note?: string;
    };
    if (typeof body.id !== 'string' || !body.id) {
      return jsonResponse({ error: 'id wajib diisi.' }, 400);
    }

    if (body.action === 'payout_paid' || body.action === 'payout_rejected') {
      const paid = body.action === 'payout_paid';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
      const { data, error } = await auth.supabase.rpc('finish_affiliate_payout', {
        p_payout: body.id,
        p_paid: paid,
        p_note: note || null,
      });
      if (error) throw new Error(error.message);
      if (!data) return jsonResponse({ error: 'Pencairan ini sudah selesai diproses.' }, 409);
      return jsonResponse({
        ok: true,
        message: paid
          ? 'Pencairan ditandai sudah ditransfer.'
          : 'Pencairan ditolak. Saldonya kembali ke pengajak.',
      });
    }

    if (body.action === 'void_commission') {
      const { data, error } = await auth.supabase.rpc('void_affiliate_commission', {
        p_commission: body.id,
      });
      if (error) throw new Error(error.message);
      if (!data) {
        return jsonResponse({ error: 'Komisi ini sudah ikut pencairan atau sudah dibatalkan.' }, 409);
      }
      return jsonResponse({ ok: true, message: 'Komisi dibatalkan.' });
    }

    return jsonResponse({ error: 'Aksi admin tidak dikenali.' }, 400);
  } catch (err) {
    console.error('[api/admin/affiliate] POST error:', err);
    return jsonResponse({ error: 'Gagal menjalankan aksi affiliate.' }, 500);
  }
}
