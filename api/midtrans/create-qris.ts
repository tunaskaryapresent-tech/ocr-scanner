import {
  PLAN_CATALOG,
  getMidtransAuthHeader,
  getMidtransBaseUrl,
  isMidtransConfigured,
  isMidtransProduction,
  jsonResponse,
  optionsResponse,
  verifyAuthenticatedProfile,
  type ServerPlanType,
} from '../_lib/server.js';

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
  return jsonResponse({ ready: isMidtransConfigured() && isMidtransProduction() });
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    const body = (await req.json().catch(() => ({}))) as { plan?: string };
    const plan: ServerPlanType = body.plan === 'yearly' ? 'yearly' : 'monthly';
    const spec = PLAN_CATALOG[plan];

    const shortRand = Math.random().toString(36).slice(2, 6).toUpperCase();
    const orderId = `KD-${plan === 'yearly' ? 'Y' : 'M'}-${Date.now()}-${shortRand}`;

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
