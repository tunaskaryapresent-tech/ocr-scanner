import {
  getSupabaseAdmin,
  jsonResponse,
  mapMidtransStatus,
  optionsResponse,
  settlePaidTransaction,
  verifyMidtransSignature,
  type TransactionRow,
} from '../_lib/server.js';

// Midtrans resends a notification once after a 500 but four times after a 503
const RETRY_LATER = 503;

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

    // A database error is not an unknown order: ask Midtrans to send it again
    if (error) {
      console.error('[api/midtrans/webhook] Failed to load tx:', error);
      return jsonResponse({ error: 'Gagal membaca transaksi.' }, RETRY_LATER);
    }
    if (!tx) {
      console.error('[api/midtrans/webhook] Unknown order_id:', payload.order_id);
      return jsonResponse({ ok: true, ignored: 'unknown_order' }, 200);
    }

    // Idempotency: never double-activate an already paid transaction
    if (tx.status === 'paid') {
      return jsonResponse({ ok: true, status: 'already_paid' }, 200);
    }

    const mapped = mapMidtransStatus(payload.transaction_status, payload.fraud_status);

    if (mapped === 'paid') {
      // Throws on failure -> RETRY_LATER below -> Midtrans retries, and the order is not yet marked paid
      await settlePaidTransaction(supabase, tx, {
        paymentType: payload.payment_type,
        transactionId: payload.transaction_id,
        rawPayload: payload,
      });
      return jsonResponse({ ok: true, orderId: tx.order_id, status: mapped }, 200);
    }

    const { error: updErr } = await supabase
      .from('transactions')
      .update({
        status: mapped,
        payment_type: payload.payment_type || tx.payment_type,
        midtrans_transaction_id: payload.transaction_id || tx.midtrans_transaction_id,
        raw_payload: payload,
        updated_at: new Date().toISOString(),
      })
      .eq('id', tx.id)
      .neq('status', 'paid');

    if (updErr) {
      console.error('[api/midtrans/webhook] Failed to update tx:', updErr);
      return jsonResponse({ error: 'Gagal memperbarui status transaksi.' }, RETRY_LATER);
    }

    return jsonResponse({ ok: true, orderId: tx.order_id, status: mapped }, 200);
  } catch (err) {
    console.error('[api/midtrans/webhook] Unexpected error:', err);
    return jsonResponse({ error: 'Kesalahan internal webhook Midtrans.' }, RETRY_LATER);
  }
}
