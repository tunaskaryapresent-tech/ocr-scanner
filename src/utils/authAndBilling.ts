import type { LicenseStatus, OrderPlanType } from './licenseManager';
import { getAccessToken, getApiBaseUrl } from './supabaseClient';
import { fetchTransferInfo } from './transferPayment';

export interface KlikDoAuthUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  role: 'user' | 'admin';
  isAdmin: boolean;
}

export interface AccountMeResponse {
  user: KlikDoAuthUser;
  license: LicenseStatus;
  usage: {
    monthlyExports: number;
    exportMonth: string | null;
  };
  /** False until the server has the keys for Google Drive backup */
  driveBackupReady?: boolean;
}

export interface QrisOrderData {
  orderId: string;
  plan: OrderPlanType;
  amount: number;
  days: number;
  qrUrl: string | null;
  qrString: string | null;
  expiresAt: string;
  isSandbox: boolean;
}

export interface QrisStatusResponse {
  orderId: string;
  status: 'pending' | 'paid' | 'expired' | 'failed' | 'cancelled';
  plan: OrderPlanType;
  amount: number;
  license: LicenseStatus;
}

export interface AdminUserItem {
  id: string;
  email: string;
  fullName: string | null;
  avatarUrl: string | null;
  role: 'user' | 'admin';
  plan: 'free' | 'monthly' | 'yearly';
  isPro: boolean;
  proExpiresAt: number | null;
  windowsExpiresAt: number | null;
  monthlyExports: number;
  deviceInfo: string | null;
  lastSeenAt: string;
  createdAt: string;
}

export interface AdminTransactionItem {
  id: string;
  orderId: string;
  userEmail: string;
  plan: OrderPlanType;
  amount: number;
  status: 'pending' | 'paid' | 'expired' | 'failed' | 'cancelled';
  paymentType: string;
  paidAt: string | null;
  createdAt: string;
}

export interface AdminOverviewData {
  stats: {
    totalUsers: number;
    activeProUsers: number;
    freeUsers: number;
    monthlyProUsers: number;
    yearlyProUsers: number;
    windowsProUsers: number;
    newUsersToday: number;
    newUsers7d: number;
    totalExports: number;
    totalRevenue: number;
    revenueThisMonth: number;
    paidTransactionsCount: number;
    pendingTransactionsCount: number;
    /** Proofs of transfer waiting for an admin */
    transfersToReview: number;
  };
  dailyStats: { date: string; label: string; users: number; revenue: number }[];
  users: AdminUserItem[];
  transactions: AdminTransactionItem[];
  system: {
    midtransMode: 'production' | 'sandbox';
    midtransConfigured: boolean;
    webhookUrl: string;
    serverTime: number;
  };
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('Silakan login dengan akun Google terlebih dahulu.');
  }

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Permintaan gagal (${res.status}).`);
  }
  return data;
}

export async function fetchMyAccount(deviceHint?: string): Promise<AccountMeResponse> {
  const q = deviceHint ? `?device=${encodeURIComponent(deviceHint)}` : '';
  return apiRequest<AccountMeResponse>(`/api/me${q}`, { method: 'GET' });
}

export async function trackCloudExport(deviceInfo?: string): Promise<void> {
  try {
    const token = await getAccessToken();
    if (!token) return;
    await fetch(`${getApiBaseUrl()}/api/me`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action: 'track_export', deviceInfo }),
    });
  } catch {
    // non-blocking telemetry
  }
}

/** Whether Pro can really be bought now. Needs no login, so guests get an answer too. */
export async function fetchPaymentReady(): Promise<boolean> {
  const [midtrans, transfer] = await Promise.all([fetchMidtransReady(), fetchTransferInfo()]);
  return midtrans || transfer.ready;
}

async function fetchMidtransReady(): Promise<boolean> {
  try {
    const res = await fetch(`${getApiBaseUrl()}/api/midtrans/create-qris`);
    const data = (await res.json()) as { ready?: boolean };
    return res.ok && data.ready === true;
  } catch {
    return false;
  }
}

export async function createMidtransQrisOrder(plan: OrderPlanType): Promise<QrisOrderData> {
  return apiRequest<QrisOrderData>('/api/midtrans/create-qris', {
    method: 'POST',
    body: JSON.stringify({ plan }),
  });
}

export async function checkMidtransOrderStatus(orderId: string): Promise<QrisStatusResponse> {
  return apiRequest<QrisStatusResponse>(
    `/api/midtrans/status?order_id=${encodeURIComponent(orderId)}`,
    { method: 'GET' },
  );
}

export async function fetchAdminOverview(): Promise<AdminOverviewData> {
  return apiRequest<AdminOverviewData>('/api/admin/overview', { method: 'GET' });
}

export interface AdminAffiliateData {
  /** Payouts still to be transferred come first */
  payouts: {
    id: string;
    userEmail: string;
    amount: number;
    method: string;
    accountNumber: string;
    accountName: string;
    status: 'requested' | 'paid' | 'rejected';
    createdAt: string;
    finishedAt: string | null;
  }[];
  commissions: {
    id: string;
    orderId: string;
    inviterEmail: string;
    inviteeEmail: string;
    paymentAmount: number;
    percent: number;
    amount: number;
    state: 'open' | 'in_payout' | 'voided';
    createdAt: string;
  }[];
}

export async function fetchAdminAffiliate(): Promise<AdminAffiliateData> {
  return apiRequest<AdminAffiliateData>('/api/admin/affiliate', { method: 'GET' });
}

export async function runAdminAffiliateAction(payload: {
  action: 'payout_paid' | 'payout_rejected' | 'void_commission';
  id: string;
  note?: string;
}): Promise<{ ok: boolean; message: string }> {
  return apiRequest<{ ok: boolean; message: string }>('/api/admin/affiliate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function runAdminUserAction(payload: {
  action: 'set_plan' | 'set_role' | 'delete_user';
  userId: string;
  plan?: 'free' | OrderPlanType;
  days?: number;
  role?: 'user' | 'admin';
}): Promise<{ ok: boolean; message: string }> {
  return apiRequest<{ ok: boolean; message: string }>('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
