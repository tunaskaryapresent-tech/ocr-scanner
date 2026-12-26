import { createMayarPayment, isMayarConfigured } from '../_lib/mayar.js';
import {
  MAYAR_PAYMENT_TYPE,
  PLAN_CATALOG,
  getMidtransAuthHeader,
  getMidtransBaseUrl,
  isMidtransConfigured,
  isMidtransProduction,
  isServerPlan,
  jsonResponse,
  optionsResponse,
  reconcilePendingTransaction,
  verifyAuthenticatedProfile,
  type ServerPlanType,
  type TransactionRow,
} from '../_lib/server.js';

type Auth = Exclude<Awaited<ReturnType<typeof verifyAuthenticatedProfile>>, Response>;

interface MidtransAction {
  name: string;
  method: string;
  url: string;
}

interface MidtransChargeResponse {
  status_code?: string;
  status_message?: string;
  transaction_id?: string;
  order_id?: string;
  transaction_status?: string;
  qr_string?: string;
  expiry_time?: string;
  actions?: MidtransAction[];
}

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

/** Tells the app whether real payments work yet, so that it only offers Pro for sale when they do */
export async function GET(): Promise<Response> {
  return jsonResponse({
    ready: isMayarConfigured() || (isMidtransConfigured() && isMidtransProduction()),
  });
}

function makeOrderId(plan: ServerPlanType): string {
  const shortRand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `KD-${PLAN_CATALOG[plan].orderCode}-${Date.now()}-${shortRand}`;
}

const MAYAR_ORDER_MS = 24 * 60 * 60 * 1000;
// An order about to expire is not worth offering again
const MAYAR_REUSE_MARGIN_MS = 60 * 60 * 1000;

async function createMayarOrder({ supabase, profile }: Auth, plan: ServerPlanType): Promise<Response> {
  const spec = PLAN_CATALOG[plan];
  const answer = (order: { order_id: string; qr_url: string | null; expires_at: string | null }) =>
    jsonResponse({
      orderId: order.order_id,
      plan,
      amount: spec.price,
      days: spec.days,
      checkoutUrl: order.qr_url,
      qrUrl: null,
      qrString: null,
      expiresAt: order.expires_at,
      isSandbox: false,
    });

  // Opening the same plan again gives the same page: no pile of open orders and no double payment
  const { data: open, error: openErr } = await supabase
    .from('transactions')
    .select('*')
    .eq('user_id', profile.id)
    .eq('plan', plan)
    .eq('amount', spec.price)
    .eq('payment_type', MAYAR_PAYMENT_TYPE)
    .eq('status', 'pending')
    .gt('expires_at', new Date(Date.now() + MAYAR_REUSE_MARGIN_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<TransactionRow>();
  if (openErr) {
    console.error('[api/midtrans/create-qris] Failed to look for an open Mayar order:', openErr);
    return jsonResponse({ error: 'Gagal membaca transaksi.' }, 500);
  }
  if (open) {
    // It may have been paid or closed at Mayar in the meantime
    const status = await reconcilePendingTransaction(supabase, open).then(
      (result) => result.status,
      (err) => {
        console.error('[api/midtrans/create-qris] Failed to check the open Mayar order:', err);
        return open.status;
      },
    );
    if (status === 'pending' || status === 'paid') return answer(open);
  }

  const orderId = makeOrderId(plan);
  const expiresAt = new Date(Date.now() + MAYAR_ORDER_MS).toISOString();
  let payment;
  try {
    payment = await createMayarPayment({
      orderId,
      name: spec.label,
      amount: spec.price,
      email: profile.email,
      expiresAt,
    });
  } catch (err) {
    console.error('[api/midtrans/create-qris] Mayar error:', err);
    return jsonResponse({ error: 'Halaman pembayaran belum bisa dibuat. Coba lagi sebentar.' }, 502);
  }

  const order = {
    order_id: orderId,
    user_id: profile.id,
    user_email: profile.email,
    plan,
    amount: spec.price,
    status: 'pending',
    payment_type: MAYAR_PAYMENT_TYPE,
    // For Mayar orders these two hold the Mayar payment id and the link of the payment page
    midtrans_transaction_id: payment.id,
    qr_url: payment.link,
    expires_at: expiresAt,
  };
  const { error } = await supabase.from('transactions').insert(order);
  if (error) {
    console.error('[api/midtrans/create-qris] DB insert error:', error);
    return jsonResponse({ error: 'Gagal mencatat transaksi ke database.' }, 500);
  }
  return answer(order);
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    const body = (await req.json().catch(() => ({}))) as {
      plan?: string;
      checkout?: boolean;
    };
    const plan = isServerPlan(body.plan) ? body.plan : 'monthly';
    const spec = PLAN_CATALOG[plan];

    if (isMayarConfigured()) {
      // App versions from before Mayar can only show a QR image, not open a payment page
      if (!body.checkout) {
        return jsonResponse(
          { error: 'Perbarui aplikasi KlikDo ke versi terbaru untuk membayar, atau bayar lewat web KlikDo.' },
          426,
        );
      }
      return await createMayarOrder(auth, plan);
    }

    const orderId = makeOrderId(plan);

    const chargePayload = {
      payment_type: 'qris',
      transaction_details: {
        order_id: orderId,
        gross_amount: spec.price,
      },
      item_details: [
        {
          id: spec.itemId,
          price: spec.price,
          quantity: 1,
          name: spec.label,
        },
      ],
      customer_details: {
        first_name: (auth.profile.full_name || 'Pengguna KlikDo').slice(0, 50),
        email: auth.profile.email,
      },
      qris: {
        acquirer: 'gopay',
      },
      custom_expiry: {
        expiry_duration: 15,
        unit: 'minute',
      },
    };

    const res = await fetch(`${getMidtransBaseUrl()}/v2/charge`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: getMidtransAuthHeader(),
      },
      body: JSON.stringify(chargePayload),
    });

    const data = (await res.json().catch(() => ({}))) as MidtransChargeResponse;
    if (!res.ok || (data.status_code && !['200', '201'].includes(data.status_code))) {
      console.error('[api/midtrans/create-qris] Midtrans error:', data);
      return jsonResponse(
        {
          error:
            data.status_message ||
            'Midtrans gagal membuat QRIS. Pastikan MIDTRANS_SERVER_KEY & QRIS aktif di dashboard Midtrans.',
        },
        502,
      );
    }

    const qrAction = (data.actions || []).find(
      (a) => a.name === 'generate-qr-code-v2' || a.name === 'generate-qr-code',
    );
    const qrUrl = qrAction?.url || null;
    const qrString = data.qr_string || null;
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const { error: insertErr } = await auth.supabase.from('transactions').insert({
      order_id: orderId,
      user_id: auth.profile.id,
      user_email: auth.profile.email,
      plan,
      amount: spec.price,
      status: 'pending',
      payment_type: 'qris',
      midtrans_transaction_id: data.transaction_id || null,
      qr_url: qrUrl,
      qr_string: qrString,
      expires_at: expiresAt,
      raw_payload: data,
    });

    if (insertErr) {
      console.error('[api/midtrans/create-qris] DB insert error:', insertErr);
      return jsonResponse({ error: 'Gagal mencatat transaksi ke database.' }, 500);
    }

    return jsonResponse({
      orderId,
      plan,
      amount: spec.price,
      days: spec.days,
      qrUrl,
      qrString,
      expiresAt,
      isSandbox: !isMidtransProduction(),
    });
  } catch (err) {
    console.error('[api/midtrans/create-qris] Unexpected error:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Gagal membuat pembayaran QRIS.' },
      500,
    );
  }
}
