import {
  computeEffectivePlan,
  fetchProfile,
  jsonResponse,
  optionsResponse,
  reconcilePendingTransaction,
  verifyAuthenticatedProfile,
  type TransactionRow,
} from '../_lib/server.js';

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

    // Active reconciliation with Midtrans when still pending so activation is instant.
    // If it fails, the order stays pending and the next poll or webhook tries again.
    if (tx.status === 'pending') {
      try {
        const result = await reconcilePendingTransaction(auth.supabase, tx);
        finalStatus = result.status;
        latestProfile = result.profile || latestProfile;
      } catch (pollErr) {
        console.error('[api/midtrans/status] Midtrans poll error:', pollErr);
      }
    } else if (tx.status === 'paid') {
      // The webhook may have activated Pro after auth.profile was read above
      latestProfile = (await fetchProfile(auth.supabase, tx.user_id)) || latestProfile;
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
