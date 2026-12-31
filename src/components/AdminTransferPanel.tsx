import { useCallback, useEffect, useState } from 'react';
import { Bell, ExternalLink, Loader2, Mail, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { isNotificationsEnabled, requestDeviceNotificationPermission } from '../utils/deviceNotifier';
import { formatOrderLabel, formatRupiah } from '../utils/licenseManager';
import {
  approveTransfer,
  fetchAdminTransfers,
  rejectTransfer,
  saveTransferSettings,
  sendTestEmail,
  transferFee,
  type AdminTransferOrder,
  type TransferSettings,
} from '../utils/transferPayment';
import { TRANSFER_ALERT_EVENT, TRANSFER_DECIDED_EVENT } from '../utils/useTransferAlerts';

interface AdminTransferPanelProps {
  onNotify: (msg: string) => void;
  /** An order was decided or the settings were saved, so the other tabs are out of date */
  onDecided: () => void;
}

const USUAL_BANKS = ['SeaBank', 'BRI', 'ShopeePay'];
const EXAMPLE_PRICE = 9900;

function formatTime(iso: string | null): string {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function withUsualBanks(settings: TransferSettings): TransferSettings {
  if (settings.accounts.length > 0) return settings;
  return { ...settings, accounts: USUAL_BANKS.map((bank) => ({ bank, number: '', name: '' })) };
}

/** Admin tab: check proofs of transfer, activate Pro, and set the accounts buyers transfer to */
export function AdminTransferPanel({ onNotify, onDecided }: AdminTransferPanelProps) {
  const [orders, setOrders] = useState<AdminTransferOrder[] | null>(null);
  const [form, setForm] = useState<TransferSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [emailReady, setEmailReady] = useState(false);
  const [deviceAlerts, setDeviceAlerts] = useState(isNotificationsEnabled);

  // The form is filled once, so that refreshing the orders never wipes what is being typed
  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await fetchAdminTransfers();
      setOrders(data.orders);
      setEmailReady(data.emailReady);
      setForm((prev) => prev || withUsualBanks(data.settings));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data transfer.');
    }
  }, []);

  useEffect(() => {
    void load();
    const onAlert = () => void load();
    window.addEventListener(TRANSFER_ALERT_EVENT, onAlert);
    return () => window.removeEventListener(TRANSFER_ALERT_EVENT, onAlert);
  }, [load]);

  const decide = async (action: () => Promise<{ message: string }>) => {
    setBusy(true);
    try {
      onNotify((await action()).message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memproses pesanan.');
    }
    await load();
    onDecided();
    window.dispatchEvent(new Event(TRANSFER_DECIDED_EVENT));
    setBusy(false);
  };

  const handleDeviceAlerts = async () => {
    const ok = await requestDeviceNotificationPermission();
    setDeviceAlerts(ok);
    onNotify(ok ? 'Notifikasi aktif di perangkat ini' : 'Izinkan notifikasi KlikDo di pengaturan browser atau HP.');
  };

  const handleTestEmail = async () => {
    setBusy(true);
    try {
      onNotify((await sendTestEmail()).message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Email belum terkirim.');
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    if (!form) return;
    setBusy(true);
    try {
      const res = await saveTransferSettings(form);
      setForm(withUsualBanks(res.settings));
      onNotify(res.message);
      onDecided();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setBusy(false);
    }
  };

  if (!orders || !form) {
    return error ? (
      <div className="kd-admin-panel" role="alert">
        <p className="kd-admin-empty">{error}</p>
        <button type="button" className="kd-admin-link-btn" onClick={() => void load()}>
          Coba lagi
        </button>
      </div>
    ) : (
      <div className="kd-admin-loading">
        <Loader2 size={28} className="kd-spin" />
        <span>Memuat data transfer...</span>
      </div>
    );
  }

  const toReview = orders.filter((o) => o.status === 'pending' && o.proofUploadedAt);
  const withoutProof = orders.filter((o) => o.status === 'pending' && !o.proofUploadedAt);
  const decided = orders.filter((o) => o.status !== 'pending');

  const setAccount = (index: number, patch: Partial<TransferSettings['accounts'][number]>) =>
    setForm({
      ...form,
      accounts: form.accounts.map((a, i) => (i === index ? { ...a, ...patch } : a)),
    });

  const approveButton = (o: AdminTransferOrder) => (
    <button
      type="button"
      className="kd-admin-act-btn pro"
      disabled={busy}
      onClick={() => {
        const question = `${formatRupiah(o.amount)} sudah masuk ke ${o.account?.bank || 'rekening'}? ${formatOrderLabel(o.plan)} akan aktif untuk ${o.userEmail}.`;
        if (window.confirm(question)) void decide(() => approveTransfer(o.orderId));
      }}
    >
      <ShieldCheck size={13} /> Aktifkan Pro
    </button>
  );

  return (
    <div className="kd-admin-section">
      {error && (
        <div className="kd-error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}

      <div className="kd-admin-panel">
        <div className="kd-admin-panel-head">
          <h3>Perlu Dikonfirmasi ({toReview.length})</h3>
          <button type="button" className="kd-admin-link-btn" disabled={busy} onClick={() => void load()}>
            <RefreshCw size={13} /> Muat ulang
          </button>
        </div>
        <p className="kd-admin-sys-desc">
          Cocokkan nominal dan nama pengirim dengan mutasi di aplikasi bank. Foto bukti bisa diedit,
          jadi jangan hanya mengandalkan foto.
        </p>
        {toReview.length === 0 ? (
          <p className="kd-admin-empty">Tidak ada bukti transfer yang menunggu.</p>
        ) : (
          <div className="kd-tf-review-list">
            {toReview.map((o) => (
              <article key={o.orderId} className="kd-tf-review">
                {o.proofUrl ? (
                  <a href={o.proofUrl} target="_blank" rel="noopener noreferrer" title="Buka foto penuh">
                    <img src={o.proofUrl} alt={`Bukti transfer ${o.userEmail}`} />
                    <span>
                      <ExternalLink size={12} /> Buka foto
                    </span>
                  </a>
                ) : (
                  <span className="kd-admin-empty">Foto tidak ditemukan</span>
                )}
                <div>
                  <strong className="kd-tf-review-amount">{formatRupiah(o.amount)}</strong>
                  <dl>
                    <dt>Pengirim</dt>
                    <dd>{o.senderName}</dd>
                    <dt>Masuk ke</dt>
                    <dd>{o.account ? `${o.account.bank} ${o.account.number}` : '-'}</dd>
                    <dt>Akun</dt>
                    <dd>{o.userEmail}</dd>
                    <dt>Paket</dt>
                    <dd>{formatOrderLabel(o.plan)}</dd>
                    <dt>Dikirim</dt>
                    <dd>{formatTime(o.proofUploadedAt)}</dd>
                    <dt>Pesanan</dt>
                    <dd>{o.orderId}</dd>
                  </dl>
                  <div className="kd-admin-user-actions">
                    {approveButton(o)}
                    <button
                      type="button"
                      className="kd-admin-act-btn warn"
                      disabled={busy}
                      onClick={() => {
                        const note = window.prompt('Alasan penolakan (dilihat pembeli):', 'Uang belum masuk');
                        if (note?.trim()) void decide(() => rejectTransfer(o.orderId, note));
                      }}
                    >
                      Tolak
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      <div className="kd-admin-panel">
        <h3>Notifikasi Pembayaran</h3>
        <div className="kd-admin-sys-grid">
          <div className="kd-admin-sys-item">
            <Bell size={18} className={deviceAlerts ? 'ok' : 'warn'} />
            <div>
              <strong>Di aplikasi {deviceAlerts ? '(aktif)' : '(belum aktif)'}</strong>
              <span>Muncul paling lambat semenit setelah bukti dikirim, selama KlikDo terbuka.</span>
              {!deviceAlerts && (
                <button type="button" className="kd-admin-act-btn" onClick={() => void handleDeviceAlerts()}>
                  Aktifkan di perangkat ini
                </button>
              )}
            </div>
          </div>
          <div className="kd-admin-sys-item">
            <Mail size={18} className={emailReady ? 'ok' : 'warn'} />
            <div>
              <strong>Email {emailReady ? '(aktif)' : '(belum aktif)'}</strong>
              <span>
                {emailReady
                  ? 'Dikirim ke email admin setiap ada bukti transfer baru, juga saat KlikDo tertutup.'
                  : 'Buat kunci gratis di resend.com dengan email admin, lalu isi RESEND_API_KEY di Vercel dan Redeploy.'}
              </span>
              {emailReady && (
                <button
                  type="button"
                  className="kd-admin-act-btn"
                  disabled={busy}
                  onClick={() => void handleTestEmail()}
                >
                  Kirim email uji
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="kd-admin-panel">
        <h3>Rekening Tujuan & Biaya</h3>
        <p className="kd-admin-sys-desc">
          Pembayaran selalu terbuka selama ada rekening di sini. Baris tanpa nomor tidak ditampilkan ke
          pembeli. Perubahan berlaku untuk pesanan baru.
        </p>
        <form
          className="kd-tf-form"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave();
          }}
        >
          {form.accounts.map((a, i) => (
            <div key={i} className="kd-tf-form-row">
              <label className="kd-tf-field">
                <span>Bank / e-wallet</span>
                <input value={a.bank} maxLength={30} onChange={(e) => setAccount(i, { bank: e.target.value })} />
              </label>
              <label className="kd-tf-field">
                <span>Nomor</span>
                <input
                  value={a.number}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={40}
                  onChange={(e) => setAccount(i, { number: e.target.value })}
                />
              </label>
              <label className="kd-tf-field">
                <span>Atas nama</span>
                <input
                  value={a.name}
                  autoComplete="off"
                  maxLength={60}
                  onChange={(e) => setAccount(i, { name: e.target.value })}
                />
              </label>
              <button
                type="button"
                className="kd-admin-act-btn warn"
                aria-label={`Hapus baris ${a.bank || i + 1}`}
                onClick={() => setForm({ ...form, accounts: form.accounts.filter((_, n) => n !== i) })}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          {form.accounts.length < 6 && (
            <button
              type="button"
              className="kd-admin-act-btn kd-tf-add"
              onClick={() =>
                setForm({ ...form, accounts: [...form.accounts, { bank: '', number: '', name: '' }] })
              }
            >
              <Plus size={13} /> Tambah rekening
            </button>
          )}

          <div className="kd-tf-form-row">
            <label className="kd-tf-field">
              <span>Nama biaya tambahan</span>
              <input
                value={form.feeLabel}
                maxLength={30}
                onChange={(e) => setForm({ ...form, feeLabel: e.target.value })}
              />
            </label>
            <label className="kd-tf-field">
              <span>Persentase (%)</span>
              <input
                type="number"
                min={0}
                max={25}
                step={0.01}
                value={form.feePercent}
                onChange={(e) => setForm({ ...form, feePercent: Number(e.target.value) })}
              />
            </label>
          </div>
          <p className="kd-admin-sys-desc">
            Contoh: {formatRupiah(EXAMPLE_PRICE)} menjadi{' '}
            <strong>{formatRupiah(EXAMPLE_PRICE + transferFee(EXAMPLE_PRICE, form.feePercent))}</strong>.
            Pakai nama Pajak atau PPN hanya jika usaha Anda memang berhak memungutnya (PKP).
          </p>

          <button type="submit" className="kd-save-primary-btn" disabled={busy}>
            Simpan Pengaturan
          </button>
        </form>
      </div>

      {[
        { title: 'Belum Mengunggah Bukti', rows: withoutProof },
        { title: 'Riwayat Transfer', rows: decided },
      ].map(({ title, rows }) => (
        <div key={title} className="kd-admin-panel">
          <h3>{title}</h3>
          {rows.length === 0 ? (
            <p className="kd-admin-empty">Belum ada.</p>
          ) : (
            <div className="kd-admin-tx-list">
              {rows.map((o) => (
                <div key={o.orderId} className="kd-admin-tx-row">
                  <div>
                    <strong>{o.userEmail}</strong>
                    <span>
                      {o.orderId} • {formatOrderLabel(o.plan)} • {o.account?.bank}
                      {o.senderName && ` dari ${o.senderName}`} • {formatTime(o.paidAt || o.createdAt)}
                      {o.status === 'failed' && ` • Ditolak: ${o.adminNote}`}
                    </span>
                    <div className="kd-admin-user-actions">
                      {o.proofUrl && (
                        <a className="kd-admin-act-btn" href={o.proofUrl} target="_blank" rel="noopener noreferrer">
                          Lihat bukti
                        </a>
                      )}
                      {o.status !== 'paid' && approveButton(o)}
                    </div>
                  </div>
                  <div className="kd-admin-tx-right">
                    <strong>{formatRupiah(o.amount)}</strong>
                    <span className={`kd-status-pill ${o.status}`}>
                      {o.status === 'paid' ? 'LUNAS' : o.status === 'failed' ? 'DITOLAK' : 'BELUM BAYAR'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
