import { apiRequest } from './authAndBilling';
import type { LicenseStatus, OrderPlanType } from './licenseManager';
import { getApiBaseUrl } from './supabaseClient';

export interface TransferInfo {
  ready: boolean;
  banks: string[];
  feeLabel: string;
  feePercent: number;
}

export interface TransferOrder {
  orderId: string;
  plan: OrderPlanType;
  days: number;
  baseAmount: number;
  feeAmount: number;
  amount: number;
  /** "pending" with a proof waits for the admin; "failed" means the proof was rejected */
  status: 'pending' | 'paid' | 'expired' | 'failed' | 'cancelled';
  account: { bank: string; number: string; name: string } | null;
  senderName: string | null;
  proofUploadedAt: string | null;
  adminNote: string | null;
  createdAt: string;
}

export interface TransferSettings {
  accounts: { bank: string; number: string; name: string }[];
  feeLabel: string;
  feePercent: number;
}

export interface AdminTransferOrder extends TransferOrder {
  userEmail: string;
  proofUrl: string | null;
  paidAt: string | null;
}

const CLOSED: TransferInfo = { ready: false, banks: [], feeLabel: '', feePercent: 0 };
const MAX_PROOF_SIDE = 1600;

/** Whether an admin accepts transfers now. Needs no login. */
export async function fetchTransferInfo(): Promise<TransferInfo> {
  try {
    const res = await fetch(`${getApiBaseUrl()}/api/transfer`);
    const data = (await res.json()) as Partial<TransferInfo>;
    return res.ok && data.ready === true ? { ...CLOSED, ...data } : CLOSED;
  } catch {
    return CLOSED;
  }
}

/** Same rounding as transferFee in api/_lib/transfer.ts */
export function transferFee(price: number, feePercent: number): number {
  return Math.round((price * feePercent) / 100);
}

export async function fetchMyTransferOrder(): Promise<{
  order: TransferOrder | null;
  license: LicenseStatus;
}> {
  return apiRequest('/api/transfer?view=order', { method: 'GET' });
}

function post<T>(body: Record<string, unknown>): Promise<T> {
  return apiRequest<T>('/api/transfer', { method: 'POST', body: JSON.stringify(body) });
}

export async function createTransferOrder(
  plan: OrderPlanType,
  bankIndex: number,
  bank: string,
): Promise<TransferOrder> {
  return (await post<{ order: TransferOrder }>({ action: 'create', plan, bankIndex, bank })).order;
}

export async function cancelTransferOrder(orderId: string): Promise<void> {
  await post({ action: 'cancel', orderId });
}

export async function uploadTransferProof(
  orderId: string,
  senderName: string,
  photo: File,
): Promise<TransferOrder> {
  const image = await photoToJpegBase64(photo);
  const res = await post<{ order: TransferOrder }>({
    action: 'upload_proof',
    orderId,
    senderName,
    image,
  });
  return res.order;
}

/** Small enough for the server, and still sharp enough to read the receipt */
async function photoToJpegBase64(photo: File): Promise<string> {
  const url = URL.createObjectURL(photo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error('Foto tidak bisa dibuka. Pilih foto atau screenshot JPG atau PNG.');
    });
    const scale = Math.min(1, MAX_PROOF_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Foto tidak bisa diproses di perangkat ini.');
    // Transparent screenshots would turn black in a JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82).split(',')[1] || '';
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function fetchAdminTransfers(): Promise<{
  settings: TransferSettings;
  /** Whether the server has the key for the payment emails */
  emailReady: boolean;
  orders: AdminTransferOrder[];
}> {
  return apiRequest('/api/transfer?view=admin', { method: 'GET' });
}

/** Proofs that wait for an admin, and when the newest one came in */
export async function fetchTransferAlerts(): Promise<{ count: number; latest: string | null }> {
  return apiRequest('/api/transfer?view=alerts', { method: 'GET' });
}

export async function sendTestEmail(): Promise<{ message: string }> {
  return post({ action: 'test_email' });
}

export async function approveTransfer(orderId: string): Promise<{ message: string }> {
  return post({ action: 'approve', orderId });
}

export async function rejectTransfer(orderId: string, note: string): Promise<{ message: string }> {
  return post({ action: 'reject', orderId, note });
}

export async function saveTransferSettings(
  settings: TransferSettings,
): Promise<{ message: string; settings: TransferSettings }> {
  return post({ action: 'save_settings', settings });
}
