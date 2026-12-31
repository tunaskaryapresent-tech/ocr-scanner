import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  ImagePlus,
  Loader2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { formatOrderLabel, formatRupiah } from '../utils/licenseManager';
import { cancelTransferOrder, uploadTransferProof, type TransferOrder } from '../utils/transferPayment';

interface TransferOrderPanelProps {
  order: TransferOrder;
  feeLabel: string;
  onOrderChange: (next: TransferOrder | null) => void;
  onDone: () => void;
  onNotify: (msg: string) => void;
}

/** One transfer order: where to send the money, the proof, and the wait for the admin */
export function TransferOrderPanel({
  order,
  feeLabel,
  onOrderChange,
  onDone,
  onNotify,
}: TransferOrderPanelProps) {
  const [senderName, setSenderName] = useState(order.senderName || '');
  const [photo, setPhoto] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!photo) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`${what} disalin`);
    } catch {
      onNotify(text);
    }
  };

  const handleUpload = async () => {
    if (!senderName.trim()) {
      setError('Isi nama pemilik rekening pengirim.');
      return;
    }
    if (!photo) {
      setError('Pilih foto atau screenshot bukti transfer.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const next = await uploadTransferProof(order.orderId, senderName, photo);
      setPhoto(null);
      onOrderChange(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim bukti transfer.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    setError(null);
    setBusy(true);
    try {
      await cancelTransferOrder(order.orderId);
      onOrderChange(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengganti pesanan.');
      setBusy(false);
    }
  };

  const orderName = `KlikDo ${formatOrderLabel(order.plan)} (${order.days} Hari)`;
  const isWaiting = order.status === 'pending' && order.proofUploadedAt !== null;

  if (order.status === 'paid') {
    return (
      <div className="kd-qris-success-box">
        <div className="kd-qris-success-icon">
          <CheckCircle2 size={44} />
        </div>
        <h4>Pembayaran Diterima!</h4>
        <p>
          <strong>{orderName}</strong> sudah aktif di akun Google Anda.
        </p>
        <button type="button" className="kd-save-primary-btn" onClick={onDone}>
          <ShieldCheck size={17} />
          <span>Mulai Pakai KlikDo Pro</span>
        </button>
      </div>
    );
  }

  const summary = (
    <div className="kd-qris-amount-row">
      <div>
        <small>{orderName}</small>
        <strong>{formatRupiah(order.amount)}</strong>
        {order.feeAmount > 0 && (
          <small>
            {formatRupiah(order.baseAmount)} + {feeLabel || 'Biaya layanan'}{' '}
            {formatRupiah(order.feeAmount)}
          </small>
        )}
      </div>
      <span className="kd-qris-order-id">{order.orderId}</span>
    </div>
  );

  if (isWaiting) {
    return (
      <div className="kd-qris-box">
        {summary}
        <div className="kd-tf-wait" role="status">
          <Clock size={26} />
          <strong>Menunggu konfirmasi admin</strong>
          <p>
            Bukti transfer dari {order.senderName} sudah terkirim. Admin memeriksa pembayaran secara
            berkala, lalu Pro aktif di akun ini. Halaman ini boleh ditutup.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="kd-qris-box">
      {order.status === 'failed' && (
        <div className="kd-key-error kd-tf-rejected" role="alert">
          <AlertCircle size={16} />
          <span>
            Bukti ditolak: {order.adminNote || 'tidak cocok dengan uang masuk'}. Unggah bukti yang
            benar di bawah.
          </span>
        </div>
      )}
      {summary}

      {order.account && (
        <div className="kd-tf-account">
          <small>Transfer ke {order.account.bank}</small>
          <div className="kd-tf-copy-row">
            <strong>{order.account.number}</strong>
            <button
              type="button"
              className="cs-btn cs-btn-secondary cs-btn-sm"
              onClick={() => void copy(order.account?.number || '', 'Nomor tujuan')}
            >
              <Copy size={14} />
              <span>Salin</span>
            </button>
          </div>
          <span>a.n. {order.account.name}</span>
          <div className="kd-tf-copy-row">
            <span>
              Nominal persis <strong>{formatRupiah(order.amount)}</strong>
            </span>
            <button
              type="button"
              className="cs-btn cs-btn-secondary cs-btn-sm"
              onClick={() => void copy(String(order.amount), 'Nominal')}
            >
              <Copy size={14} />
              <span>Salin</span>
            </button>
          </div>
        </div>
      )}

      <label className="kd-tf-field">
        <span>Nama pemilik rekening pengirim</span>
        <input
          type="text"
          value={senderName}
          maxLength={60}
          autoComplete="name"
          placeholder="Sesuai nama di aplikasi bank"
          onChange={(e) => setSenderName(e.target.value)}
        />
      </label>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        aria-label="Foto bukti transfer"
        onChange={(e) => {
          setPhoto(e.target.files?.[0] || null);
          setError(null);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        className="kd-tf-pick"
        disabled={busy}
        onClick={() => fileRef.current?.click()}
      >
        {previewUrl ? (
          <img src={previewUrl} alt="Bukti transfer yang dipilih" />
        ) : (
          <ImagePlus size={24} />
        )}
        <span>{previewUrl ? 'Ganti foto' : 'Pilih foto bukti transfer'}</span>
      </button>

      {error && (
        <div className="kd-key-error" role="alert">
          {error}
        </div>
      )}

      <button
        type="button"
        className="kd-save-primary-btn"
        disabled={busy}
        onClick={() => void handleUpload()}
      >
        {busy ? <Loader2 size={17} className="kd-spin" /> : <Upload size={17} />}
        <span>{busy ? 'Memproses...' : 'Kirim Bukti Transfer'}</span>
      </button>
      <button
        type="button"
        className="cs-btn cs-btn-secondary cs-btn-sm"
        disabled={busy}
        onClick={() => void handleCancel()}
      >
        Ganti Paket atau Rekening
      </button>
    </div>
  );
}
