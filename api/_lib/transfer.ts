import type { SupabaseClient } from '@supabase/supabase-js';

export const PROOF_BUCKET = 'payment-proofs';
export const MAX_PROOF_BYTES = 3 * 1024 * 1024;
const SETTINGS_KEY = 'transfer';
const MAX_ACCOUNTS = 6;
const MAX_FEE_PERCENT = 25;

export interface TransferAccount {
  bank: string;
  number: string;
  name: string;
}

export interface TransferSettings {
  enabled: boolean;
  accounts: TransferAccount[];
  /** What the buyer sees beside the extra amount, e.g. "Pajak" */
  feeLabel: string;
  feePercent: number;
}

const DEFAULT_SETTINGS: TransferSettings = {
  enabled: false,
  accounts: [],
  feeLabel: 'Biaya layanan',
  feePercent: 0,
};

export async function loadTransferSettings(supabase: SupabaseClient): Promise<TransferSettings> {
  const { data, error } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', SETTINGS_KEY)
    .maybeSingle<{ value: Partial<TransferSettings> }>();
  if (error) throw new Error(error.message);
  return { ...DEFAULT_SETTINGS, ...(data?.value || {}) };
}

export async function saveTransferSettings(
  supabase: SupabaseClient,
  settings: TransferSettings,
): Promise<void> {
  const { error } = await supabase
    .from('app_settings')
    .upsert({ key: SETTINGS_KEY, value: settings, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

export function isTransferOpen(settings: TransferSettings): boolean {
  return settings.enabled && settings.accounts.length > 0;
}

export function transferFee(price: number, settings: TransferSettings): number {
  return Math.round((price * settings.feePercent) / 100);
}

export function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, maxLength) : '';
}

/** Checks what the admin typed. Returns the reason in Indonesian when something is wrong. */
export function parseTransferSettings(input: unknown): TransferSettings | string {
  const raw = (input || {}) as Record<string, unknown>;
  const rows = Array.isArray(raw.accounts) ? raw.accounts : [];
  const accounts: TransferAccount[] = [];
  for (const row of rows as Record<string, unknown>[]) {
    const bank = cleanText(row?.bank, 30);
    const name = cleanText(row?.name, 60);
    const number = cleanText(row?.number, 40).replace(/[\s.-]/g, '');
    // A row without a number is one the admin does not use
    if (!number) continue;
    if (!/^\d{6,20}$/.test(number)) return `Nomor ${bank || 'rekening'} harus 6 sampai 20 angka.`;
    if (!bank) return 'Nama bank atau e-wallet wajib diisi.';
    if (!name) return `Nama pemilik ${bank} wajib diisi.`;
    accounts.push({ bank, number, name });
  }
  if (accounts.length > MAX_ACCOUNTS) return `Paling banyak ${MAX_ACCOUNTS} rekening.`;
  if (new Set(accounts.map((a) => `${a.bank}-${a.number}`)).size !== accounts.length) {
    return 'Ada rekening yang sama dua kali.';
  }

  const enabled = raw.enabled === true;
  if (enabled && accounts.length === 0) return 'Isi minimal satu rekening sebelum menerima transfer.';

  const feePercent = Number(raw.feePercent ?? 0);
  if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > MAX_FEE_PERCENT) {
    return `Persentase harus antara 0 dan ${MAX_FEE_PERCENT}.`;
  }
  return {
    enabled,
    accounts,
    feeLabel: cleanText(raw.feeLabel, 30) || DEFAULT_SETTINGS.feeLabel,
    feePercent: Math.round(feePercent * 100) / 100,
  };
}

/** Removes a user's proof photos, which the database does not delete along with the account */
export async function deleteTransferProofs(supabase: SupabaseClient, userId: string): Promise<void> {
  const bucket = supabase.storage.from(PROOF_BUCKET);
  const { data, error } = await bucket.list(userId, { limit: 1000 });
  if (error) throw new Error(`Gagal membaca bukti transfer: ${error.message}`);
  if (!data?.length) return;
  const { error: removeErr } = await bucket.remove(data.map((f) => `${userId}/${f.name}`));
  if (removeErr) throw new Error(`Gagal menghapus bukti transfer: ${removeErr.message}`);
}
