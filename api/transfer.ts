import type { SupabaseClient } from '@supabase/supabase-js';
import {
  PLAN_CATALOG,
  buildLicense,
  getSupabaseAdmin,
  isServerPlan,
  jsonResponse,
  optionsResponse,
  settlePaidTransaction,
  verifyAuthenticatedProfile,
  type ProfileRow,
  type TransactionRow,
} from './_lib/server.js';
import { emailAdmins, isAdminEmailReady } from './_lib/adminEmail.js';
import {
  MAX_PROOF_BYTES,
  PROOF_BUCKET,
  cleanText,
  isTransferOpen,
  loadTransferSettings,
  parseTransferSettings,
  saveTransferSettings,
  transferFee,
} from './_lib/transfer.js';

/*
 * Paying by bank transfer: the buyer orders, transfers and uploads a photo of the receipt, and an
 * admin checks the bank account and activates Pro. Buyers and admins share this one file because
 * Vercel's free plan allows 12 functions.
 */

const PROOF_LINK_SECONDS = 60 * 60;
const ADMIN_URL = 'https://ocr-scanner-rho.vercel.app/admin';
const UNIQUE_VIOLATION = '23505';
/** Orders the buyer may leave: not transferred yet, or rejected. One waiting for the admin stays. */
const LEFT_BEHIND = 'status.eq.failed,and(status.eq.pending,proof_path.is.null)';

type Auth = { supabase: SupabaseClient; profile: ProfileRow; isAdmin: boolean };

function describeOrder(tx: TransactionRow) {
  return {
    orderId: tx.order_id,
    plan: tx.plan,
    days: PLAN_CATALOG[tx.plan].days,
    baseAmount: tx.base_amount ?? tx.amount,
    feeAmount: tx.amount - (tx.base_amount ?? tx.amount),
    amount: tx.amount,
    status: tx.status,
    account: tx.transfer_account || null,
    senderName: tx.sender_name || null,
    proofUploadedAt: tx.proof_uploaded_at || null,
    adminNote: tx.admin_note || null,
    createdAt: tx.created_at,
  };
}

/** The newest order, unless it is one the buyer has already left behind */
async function loadLatestOrder(supabase: SupabaseClient, userId: string): Promise<TransactionRow | null> {
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('user_id', userId)
    .eq('payment_type', 'transfer')
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<TransactionRow>();
  if (error) throw new Error(error.message);
  return data;
}

async function loadOrder(supabase: SupabaseClient, orderId: string): Promise<TransactionRow | null> {
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('order_id', orderId)
    .eq('payment_type', 'transfer')
    .maybeSingle<TransactionRow>();
  if (error) throw new Error(error.message);
  return data;
}

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

/**
 * Without a view: whether transfers are open, for guests too, so without account numbers.
 * ?view=order: the buyer's own latest order. ?view=admin: settings and orders.
 * ?view=alerts: how many proofs wait, asked every minute by an admin's open app.
 */
export async function GET(req: Request): Promise<Response> {
  const view = new URL(req.url).searchParams.get('view');
  try {
    if (!view) {
      const settings = await loadTransferSettings(getSupabaseAdmin());
      return jsonResponse({
        ready: isTransferOpen(settings),
        // In the order of the accounts; "create" picks one by its position
        banks: settings.accounts.map((a) => a.bank),
        feeLabel: settings.feeLabel,
        feePercent: settings.feePercent,
      });
    }

    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    if (view === 'order') {
      const order = await loadLatestOrder(auth.supabase, auth.profile.id);
      return jsonResponse({
        order: order ? describeOrder(order) : null,
        license: buildLicense(auth.profile, auth.isAdmin),
      });
    }

    if (view === 'admin' || view === 'alerts') {
      if (!auth.isAdmin) return jsonResponse({ error: 'Akses ditolak. Khusus Admin KlikDo.' }, 403);
      return view === 'admin' ? await adminView(auth) : await alertsView(auth);
    }
    return jsonResponse({ error: 'Halaman tidak dikenali.' }, 400);
  } catch (err) {
    console.error('[api/transfer] GET error:', err);
    // Before the database is prepared, the app simply does not offer transfers
    if (!view) return jsonResponse({ ready: false });
    return jsonResponse(
      { error: 'Gagal memuat data transfer. Pastikan supabase/schema.sql terbaru sudah dijalankan.' },
      500,
    );
  }
}

async function alertsView({ supabase }: Auth): Promise<Response> {
  const { data, error } = await supabase
    .from('transactions')
    .select('proof_uploaded_at')
    .eq('payment_type', 'transfer')
    .eq('status', 'pending')
    .not('proof_path', 'is', null)
    .order('proof_uploaded_at', { ascending: false })
    .limit(200)
    .returns<Pick<TransactionRow, 'proof_uploaded_at'>[]>();
  if (error) throw new Error(error.message);
  return jsonResponse({ count: data.length, latest: data[0]?.proof_uploaded_at || null });
}

async function adminView({ supabase }: Auth): Promise<Response> {
  const orders = () => supabase.from('transactions').select('*').eq('payment_type', 'transfer');
  const [settings, open, done] = await Promise.all([
    loadTransferSettings(supabase),
    // Longest waiting first
    orders()
      .eq('status', 'pending')
      .order('proof_uploaded_at', { ascending: true, nullsFirst: false })
      .limit(200)
      .returns<TransactionRow[]>(),
    orders()
      .in('status', ['paid', 'failed'])
      .order('updated_at', { ascending: false })
      .limit(50)
      .returns<TransactionRow[]>(),
  ]);
  if (open.error) throw new Error(open.error.message);
  if (done.error) throw new Error(done.error.message);

  const rows = [...(open.data || []), ...(done.data || [])];
  const paths = rows.map((t) => t.proof_path).filter((p): p is string => Boolean(p));
  const links = new Map<string, string>();
  if (paths.length > 0) {
    const { data, error } = await supabase.storage
      .from(PROOF_BUCKET)
      .createSignedUrls(paths, PROOF_LINK_SECONDS);
    if (error) throw new Error(error.message);
    for (const link of data || []) {
      if (link.path && link.signedUrl) links.set(link.path, link.signedUrl);
    }
  }

  return jsonResponse({
    settings,
    emailReady: isAdminEmailReady(),
    orders: rows.map((t) => ({
      ...describeOrder(t),
      userEmail: t.user_email,
      proofUrl: (t.proof_path && links.get(t.proof_path)) || null,
      paidAt: t.paid_at,
    })),
  });
}

interface TransferBody {
  action?: string;
  plan?: string;
  bankIndex?: number;
  bank?: string;
  orderId?: string;
  senderName?: string;
  /** JPEG as base64 */
  image?: string;
  note?: string;
  settings?: unknown;
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;
    const body = (await req.json().catch(() => ({}))) as TransferBody;

    switch (body.action) {
      case 'create':
        return await createOrder(auth, body);
      case 'cancel':
        return await cancelOrder(auth, body);
      case 'upload_proof':
        return await uploadProof(auth, body);
      case 'approve':
      case 'reject':
      case 'save_settings':
      case 'test_email':
        if (!auth.isAdmin) return jsonResponse({ error: 'Akses ditolak. Khusus Admin KlikDo.' }, 403);
        if (body.action === 'approve') return await approveOrder(auth, body);
        if (body.action === 'reject') return await rejectOrder(auth, body);
        if (body.action === 'test_email') return await testEmail(auth);
        return await saveSettings(auth, body);
      default:
        return jsonResponse({ error: 'Aksi transfer tidak dikenali.' }, 400);
    }
  } catch (err) {
    console.error('[api/transfer] POST error:', err);
    return jsonResponse({ error: 'Terjadi kesalahan di server. Coba lagi sebentar.' }, 500);
  }
}

async function createOrder({ supabase, profile }: Auth, body: TransferBody): Promise<Response> {
  if (!isServerPlan(body.plan)) return jsonResponse({ error: 'Paket tidak dikenali.' }, 400);
  const settings = await loadTransferSettings(supabase);
  if (!isTransferOpen(settings)) {
    return jsonResponse({ error: 'Pembayaran transfer sedang ditutup.' }, 409);
  }
  const account = settings.accounts[Number(body.bankIndex)];
  // The list may have changed since the buyer opened the screen
  if (!account || account.bank !== body.bank) {
    return jsonResponse({ error: 'Pilihan rekening baru saja berubah. Tutup lalu buka lagi halaman ini.' }, 409);
  }

  // An order without a proof or with a rejected one is replaced; one with a proof waits for the admin
  const { error: cancelErr } = await supabase
    .from('transactions')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('user_id', profile.id)
    .eq('payment_type', 'transfer')
    .or(LEFT_BEHIND);
  if (cancelErr) throw new Error(cancelErr.message);

  const spec = PLAN_CATALOG[body.plan];
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
  const { data, error } = await supabase
    .from('transactions')
    .insert({
      order_id: `KD-TF-${spec.orderCode}-${Date.now()}-${rand}`,
      user_id: profile.id,
      user_email: profile.email,
      plan: body.plan,
      base_amount: spec.price,
      amount: spec.price + transferFee(spec.price, settings),
      status: 'pending',
      payment_type: 'transfer',
      transfer_account: { bank: account.bank, number: account.number, name: account.name },
    })
    .select('*')
    .single<TransactionRow>();
  if (error?.code === UNIQUE_VIOLATION) {
    const open = await loadLatestOrder(supabase, profile.id);
    if (open) return jsonResponse({ order: describeOrder(open) });
  }
  if (error || !data) throw new Error(error?.message || 'insert failed');
  return jsonResponse({ order: describeOrder(data) });
}

async function cancelOrder({ supabase, profile }: Auth, body: TransferBody): Promise<Response> {
  const { error } = await supabase
    .from('transactions')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('order_id', cleanText(body.orderId, 60))
    .eq('user_id', profile.id)
    .eq('payment_type', 'transfer')
    .or(LEFT_BEHIND);
  if (error) throw new Error(error.message);
  return jsonResponse({ ok: true });
}

async function uploadProof({ supabase, profile }: Auth, body: TransferBody): Promise<Response> {
  const senderName = cleanText(body.senderName, 60);
  if (!senderName) return jsonResponse({ error: 'Isi nama pemilik rekening pengirim.' }, 400);
  const image = Buffer.from(typeof body.image === 'string' ? body.image : '', 'base64');
  if (image.length > MAX_PROOF_BYTES) return jsonResponse({ error: 'Foto bukti terlalu besar.' }, 413);
  if (image.length < 4 || image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) {
    return jsonResponse({ error: 'Foto bukti tidak bisa dibaca. Pilih foto atau screenshot lain.' }, 400);
  }

  const tx = await loadOrder(supabase, cleanText(body.orderId, 60));
  if (!tx || tx.user_id !== profile.id) return jsonResponse({ error: 'Pesanan tidak ditemukan.' }, 404);
  if (tx.status !== 'pending' && tx.status !== 'failed') {
    return jsonResponse({ error: 'Pesanan ini sudah selesai.' }, 409);
  }

  // A new name each time, so a photo the admin is looking at never changes
  const path = `${profile.id}/${tx.order_id}-${Date.now()}.jpg`;
  const bucket = supabase.storage.from(PROOF_BUCKET);
  const { error: uploadErr } = await bucket.upload(path, image, { contentType: 'image/jpeg' });
  if (uploadErr) throw new Error(uploadErr.message);

  const nowIso = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from('transactions')
    .update({
      status: 'pending',
      sender_name: senderName,
      proof_path: path,
      proof_uploaded_at: nowIso,
      admin_note: null,
      updated_at: nowIso,
    })
    .eq('id', tx.id)
    // The admin may have decided while the photo was on its way
    .eq('status', tx.status)
    .select('*')
    .maybeSingle<TransactionRow>();
  if (error || !updated) {
    await bucket.remove([path]);
    if (error && error.code !== UNIQUE_VIOLATION) throw new Error(error.message);
    return jsonResponse({ error: 'Status pesanan baru saja berubah. Tutup lalu buka lagi halaman ini.' }, 409);
  }
  if (tx.proof_path) await bucket.remove([tx.proof_path]);
  // Not again for a better photo of a payment the admin already knows about
  if (isAdminEmailReady() && !(tx.status === 'pending' && tx.proof_path)) {
    await emailPayment(supabase, updated).catch((err) => {
      console.error('[api/transfer] Admin email error:', err);
    });
  }
  return jsonResponse({ order: describeOrder(updated) });
}

async function emailPayment(supabase: SupabaseClient, tx: TransactionRow): Promise<void> {
  const amount = `Rp ${tx.amount.toLocaleString('id-ID')}`;
  await emailAdmins(
    supabase,
    `Pembayaran masuk ${amount} dari ${tx.sender_name}`,
    [
      'Ada bukti transfer baru yang menunggu konfirmasi Anda.',
      '',
      `Nominal: ${amount}`,
      `Pengirim: ${tx.sender_name}`,
      `Masuk ke: ${tx.transfer_account?.bank || '-'}`,
      `Akun: ${tx.user_email}`,
      `Paket: ${PLAN_CATALOG[tx.plan].label}`,
      `Pesanan: ${tx.order_id}`,
      '',
      'Cek mutasi di aplikasi bank, lalu aktifkan Pro di Portal Admin, tab Transfer:',
      ADMIN_URL,
    ].join('\n'),
  );
}

async function testEmail({ supabase }: Auth): Promise<Response> {
  try {
    const sent = await emailAdmins(
      supabase,
      'Uji notifikasi KlikDo',
      `Email notifikasi pembayaran sudah aktif.\n\n${ADMIN_URL}`,
    );
    return jsonResponse({ ok: true, message: `Email uji terkirim ke ${sent.join(', ')}.` });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: `Email belum terkirim: ${reason}` }, 502);
  }
}

async function approveOrder({ supabase, profile }: Auth, body: TransferBody): Promise<Response> {
  const tx = await loadOrder(supabase, cleanText(body.orderId, 60));
  if (!tx) return jsonResponse({ error: 'Pesanan tidak ditemukan.' }, 404);
  if (tx.status === 'paid') return jsonResponse({ ok: true, message: 'Pesanan ini sudah aktif.' });
  if (tx.status === 'cancelled') {
    return jsonResponse({ error: 'Pesanan ini sudah dibatalkan pembeli.' }, 409);
  }
  await settlePaidTransaction(supabase, tx, { approvedBy: profile.email });
  return jsonResponse({
    ok: true,
    message: `${PLAN_CATALOG[tx.plan].label} aktif untuk ${tx.user_email}.`,
  });
}

async function rejectOrder({ supabase }: Auth, body: TransferBody): Promise<Response> {
  const note = cleanText(body.note, 200);
  if (!note) return jsonResponse({ error: 'Tulis alasan penolakan untuk pembeli.' }, 400);
  const { data, error } = await supabase
    .from('transactions')
    .update({ status: 'failed', admin_note: note, updated_at: new Date().toISOString() })
    .eq('order_id', cleanText(body.orderId, 60))
    .eq('payment_type', 'transfer')
    .eq('status', 'pending')
    .select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) return jsonResponse({ error: 'Pesanan ini sudah diputuskan sebelumnya.' }, 409);
  return jsonResponse({ ok: true, message: 'Bukti ditolak. Pembeli bisa mengunggah ulang.' });
}

async function saveSettings({ supabase }: Auth, body: TransferBody): Promise<Response> {
  const settings = parseTransferSettings(body.settings);
  if (typeof settings === 'string') return jsonResponse({ error: settings }, 400);
  await saveTransferSettings(supabase, settings);
  return jsonResponse({ ok: true, settings, message: 'Pengaturan transfer disimpan.' });
}
