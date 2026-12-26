const MAYAR_API = 'https://api.mayar.id/hl/v2/payments';

function getMayarKey(): string {
  return (process.env.MAYAR_API_KEY || '').trim();
}

export function isMayarConfigured(): boolean {
  return getMayarKey() !== '';
}

interface MayarResponse<T> {
  statusCode?: number;
  messages?: string;
  data?: T;
}

async function mayarRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getMayarKey()}`,
    },
    signal: AbortSignal.timeout(init.method === 'POST' ? 15000 : 5000),
  });
  const body = (await res.json().catch(() => ({}))) as MayarResponse<T>;
  if (!res.ok || !body.data) {
    throw new Error(`Mayar ${res.status}: ${body.messages || 'no data'}`);
  }
  return body.data;
}

export interface MayarPayment {
  id: string;
  link: string;
}

/** One payment page for one order, so the payment always belongs to the right account */
export async function createMayarPayment(order: {
  orderId: string;
  name: string;
  amount: number;
  email: string;
  expiresAt: string;
}): Promise<MayarPayment> {
  const data = await mayarRequest<Partial<MayarPayment>>(`${MAYAR_API}/create`, {
    method: 'POST',
    body: JSON.stringify({
      name: order.name,
      amount: order.amount,
      email: order.email,
      description: `Order ${order.orderId}`,
      expiredAt: order.expiresAt,
      extraData: { orderId: order.orderId },
    }),
  });
  if (!data.id || !data.link?.startsWith('https://')) {
    throw new Error('Mayar did not return a payment page');
  }
  return { id: data.id, link: data.link };
}

/** "unpaid", "paid" or "closed" according to Mayar's documentation */
export async function fetchMayarPaymentStatus(paymentId: string): Promise<string> {
  const data = await mayarRequest<{ status?: string }>(`${MAYAR_API}/${encodeURIComponent(paymentId)}`);
  return (data.status || '').toLowerCase();
}
