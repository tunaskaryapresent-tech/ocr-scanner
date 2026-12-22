import {
  activateUserProPlan,
  computeEffectivePlan,
  getMidtransAuthHeader,
  getMidtransBaseUrl,
  jsonResponse,
  mapMidtransStatus,
  optionsResponse,
  verifyAuthenticatedProfile,
  type TransactionRow,
} from '../_lib/server.js';

interface MidtransStatusResponse {
  status_code?: string;
  transaction_status?: string;
  fraud_status?: string;
  transaction_id?: string;
}

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    const url = new URL(req.url);
    const orderId = (url.searchParams.get('order_id') || '').trim();
    if (!orderId) {
      return jsonResponse({ error: 'Parameter order_id wajib diisi.' }, 400);
    }

    const { data: tx, error } = await auth.supabase
      .from('transactions')
      .select('*')
      .eq('order_id', orderId)
      .eq('user_id', auth.profile.id)
      .maybeSingle<TransactionRow>();

    if (error || !tx) {
      return jsonResponse({ error: 'Transaksi tidak ditemukan.' }, 404);
    }

    let finalStatus = tx.status;
    let latestProfile = auth.profile;

    // Active reconciliation with Midtrans when still pending so activation is instant
    if (tx.status === 'pending') {
      try {
        const res = await fetch(
          `${getMidtransBaseUrl()}/v2/${encodeURIComponent(orderId)}/status`,
          {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              Authorization: getMidtransAuthHeader(),
            },
          },
        );
        if (res.ok) {
          const mt = (await res.json()) as MidtransStatusResponse;
          const mapped = mapMidtransStatus(mt.transaction_status, mt.fraud_status);
          if (mapped !== 'pending') {
            const nowIso = new Date().toISOString();
            const { data: updatedTx } = await auth.supabase
              .from('transactions')
              .update({
                status: mapped,
                midtrans_transaction_id: mt.transaction_id || tx.midtrans_transaction_id,
                paid_at: mapped === 'paid' ? nowIso : tx.paid_at,
                raw_payload: mt,
                updated_at: nowIso,
              })
              .eq('id', tx.id)
              .eq('status', 'pending')
              .select('*')
              .maybeSingle<TransactionRow>();

            finalStatus = mapped;
            if (mapped === 'paid' && updatedTx) {
              latestProfile = await activateUserProPlan(auth.supabase, tx.user_id, tx.plan);
            }
          }
        }
      } catch (pollErr) {
        console.error('[api/midtrans/status] Midtrans poll error:', pollErr);
      }
    }

    const effective = computeEffectivePlan(latestProfile);
    return jsonResponse({
      orderId: tx.order_id,
      status: finalStatus,
      plan: tx.plan,
      amount: tx.amount,
      license: {
        isPro: effective.isPro,
        plan: effective.plan,
        expiresAt: effective.expiresAtMs,
      },
    });
  } catch (err) {
    console.error('[api/midtrans/status] GET error:', err);
    return jsonResponse({ error: 'Gagal memeriksa status pembayaran.' }, 500);
  }
}
