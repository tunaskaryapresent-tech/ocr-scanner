import {
  activateUserProPlan,
  getSupabaseAdmin,
  jsonResponse,
  mapMidtransStatus,
  optionsResponse,
  verifyMidtransSignature,
  type TransactionRow,
} from '../_lib/server.js';

interface MidtransWebhookPayload {
  order_id?: string;
  status_code?: string;
  gross_amount?: string;
  signature_key?: string;
  transaction_status?: string;
  fraud_status?: string;
  transaction_id?: string;
  payment_type?: string;
}

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

export async function POST(req: Request): Promise<Response> {
  try {
    const payload = (await req.json().catch(() => null)) as MidtransWebhookPayload | null;
    if (!payload || !payload.order_id) {
      return jsonResponse({ error: 'Payload Midtrans tidak valid.' }, 400);
    }

    const validSig = verifyMidtransSignature(
      String(payload.order_id || ''),
      String(payload.status_code || ''),
      String(payload.gross_amount || ''),
      String(payload.signature_key || ''),
    );

    if (!validSig) {
      console.error('[api/midtrans/webhook] Invalid signature for order:', payload.order_id);
      return jsonResponse({ error: 'Signature Midtrans tidak sah.' }, 403);
    }

    const supabase = getSupabaseAdmin();
    const { data: tx, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('order_id', payload.order_id)
      .maybeSingle<TransactionRow>();

    if (error || !tx) {
      console.error('[api/midtrans/webhook] Unknown order_id:', payload.order_id);
      return jsonResponse({ ok: true, ignored: 'unknown_order' }, 200);
    }

    // Idempotency: never double-activate an already paid transaction
    if (tx.status === 'paid') {
      return jsonResponse({ ok: true, status: 'already_paid' }, 200);
    }

    const mapped = mapMidtransStatus(payload.transaction_status, payload.fraud_status);
    const nowIso = new Date().toISOString();

    const { data: updatedTx, error: updErr } = await supabase
      .from('transactions')
      .update({
        status: mapped,
        payment_type: payload.payment_type || tx.payment_type,
        midtrans_transaction_id: payload.transaction_id || tx.midtrans_transaction_id,
        paid_at: mapped === 'paid' ? nowIso : tx.paid_at,
        raw_payload: payload,
        updated_at: nowIso,
      })
      .eq('id', tx.id)
      .neq('status', 'paid')
      .select('*')
      .maybeSingle<TransactionRow>();

    if (updErr) {
      console.error('[api/midtrans/webhook] Failed to update tx:', updErr);
      return jsonResponse({ error: 'Gagal memperbarui status transaksi.' }, 500);
    }

    if (mapped === 'paid' && updatedTx) {
      await activateUserProPlan(supabase, tx.user_id, tx.plan);
    }

    return jsonResponse({ ok: true, orderId: tx.order_id, status: mapped }, 200);
  } catch (err) {
    console.error('[api/midtrans/webhook] Unexpected error:', err);
    return jsonResponse({ error: 'Kesalahan internal webhook Midtrans.' }, 500);
  }
}
