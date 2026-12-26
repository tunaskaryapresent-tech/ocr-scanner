import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Infinity as InfinityIcon,
  Loader2,
  Monitor,
  Printer,
  QrCode,
  RefreshCw,
  ScanText,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  checkPaymentStatus,
  createPaymentOrder,
  type KlikDoAuthUser,
  type PaymentOrder,
} from '../utils/authAndBilling';
import {
  FREE_MONTHLY_LIMIT,
  PAYMENT_CONFIG,
  formatActiveUntil,
  formatOrderLabel,
  formatPlanLabel,
  formatRupiah,
  type LicenseStatus,
  type MonthlyUsage,
  type PlanTier,
  type ProPlanType,
} from '../utils/licenseManager';
import { isSupabaseConfigured } from '../utils/supabaseClient';

interface UpgradeProModalProps {
  isOpen: boolean;
  reason?: string | null;
  /** The plan to show first */
  initialTier: PlanTier;
  authUser: KlikDoAuthUser | null;
  authBusy?: boolean;
  license: LicenseStatus;
  usage: MonthlyUsage;
  onSignInGoogle: () => void;
  onLicenseActivated: (next: LicenseStatus) => void;
  onClose: () => void;
  onNotify: (msg: string, systemTitle?: string) => void;
}

export function GoogleLogoSvg() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  const diff = Math.max(0, Date.parse(expiresAtIso) - nowMs);
  const mins = Math.floor(diff / 60000);
  const secs = Math.floor((diff % 60000) / 1000);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function UpgradeProModal({
  isOpen,
  reason,
  initialTier,
  authUser,
  authBusy = false,
  license,
  usage,
  onSignInGoogle,
  onLicenseActivated,
  onClose,
  onNotify,
}: UpgradeProModalProps) {
  const [selectedPlan, setSelectedPlan] = useState<ProPlanType>('yearly');
  const [tier, setTier] = useState<PlanTier>(initialTier);
  const [creatingQr, setCreatingQr] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [activeOrder, setActiveOrder] = useState<PaymentOrder | null>(null);
  const [orderStatus, setOrderStatus] = useState<'idle' | 'pending' | 'paid' | 'expired' | 'failed'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isOpen) {
      setErrorMsg(null);
      if (orderStatus === 'paid' || orderStatus === 'expired' || orderStatus === 'failed') {
        setActiveOrder(null);
        setOrderStatus('idle');
      }
    }
  }, [isOpen, orderStatus]);

  // Someone who already has Pro Windows most likely wants to extend it
  const hasWindowsPlan = license.windowsExpiresAt !== null;
  useEffect(() => {
    if (isOpen) setTier(hasWindowsPlan ? 'windows' : initialTier);
  }, [isOpen, initialTier, hasWindowsPlan]);

  const pollStatus = useCallback(
    async (orderId: string, manual = false) => {
      if (manual) setCheckingStatus(true);
      try {
        const res = await checkPaymentStatus(orderId);
        if (res.status === 'paid') {
          setOrderStatus('paid');
          onLicenseActivated(res.license);
          onNotify(
            `Pembayaran diterima! KlikDo ${formatOrderLabel(res.plan)} aktif otomatis.`,
            'KlikDo Pro Aktif Otomatis',
          );
        } else if (res.status === 'expired' || res.status === 'cancelled') {
          setOrderStatus('expired');
        } else if (res.status === 'failed') {
          setOrderStatus('failed');
        } else if (manual) {
          onNotify('Pembayaran belum terdeteksi. Selesaikan pembayaran lalu coba cek kembali.');
        }
      } catch (err) {
        if (manual) {
          setErrorMsg(err instanceof Error ? err.message : 'Gagal memeriksa status pembayaran.');
        }
      } finally {
        if (manual) setCheckingStatus(false);
      }
    },
    [onLicenseActivated, onNotify],
  );

  // Automatic polling + 1-second countdown while the payment is pending
  useEffect(() => {
    if (!isOpen || !activeOrder || orderStatus !== 'pending') return;

    const tickTimer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    const pollTimer = window.setInterval(() => {
      void pollStatus(activeOrder.orderId, false);
    }, activeOrder.checkoutUrl ? 6000 : 3500);

    return () => {
      window.clearInterval(tickTimer);
      window.clearInterval(pollTimer);
    };
  }, [isOpen, activeOrder, orderStatus, pollStatus]);

  if (!isOpen) return null;

  const isWindowsTier = tier === 'windows';
  const monthlyPrice = isWindowsTier ? PAYMENT_CONFIG.windowsMonthlyPrice : PAYMENT_CONFIG.monthlyPrice;
  const yearlyPrice = isWindowsTier ? PAYMENT_CONFIG.windowsYearlyPrice : PAYMENT_CONFIG.yearlyPrice;
  const selectedPrice = selectedPlan === 'yearly' ? yearlyPrice : monthlyPrice;
  const planName = isWindowsTier ? 'KlikDo Pro Windows' : 'KlikDo Pro';

  const handleCreateQris = async () => {
    setErrorMsg(null);
    setCreatingQr(true);
    try {
      const order = await createPaymentOrder(
        isWindowsTier ? `windows_${selectedPlan}` : selectedPlan,
      );
      setActiveOrder(order);
      setOrderStatus('pending');
      setNowMs(Date.now());
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal membuat pembayaran. Coba lagi sebentar.',
      );
    } finally {
      setCreatingQr(false);
    }
  };

  return (
    <div
      className="cs-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Upgrade KlikDo Pro"
    >
      <div className="cs-sheet kd-pro-modal">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="kd-pro-modal-top">
          <div className="kd-pro-modal-title">
            <span className="kd-pro-icon-badge">
              {license.isPro ? <ShieldCheck size={20} /> : <Zap size={20} />}
            </span>
            <div>
              <h3>KlikDo Pro</h3>
              <p>
                {license.isPro
                  ? `${formatPlanLabel(license)} • Aktif s/d ${formatActiveUntil(license)}`
                  : `Gratis ${usage.count}/${FREE_MONTHLY_LIMIT} dok bulan ini`}
              </p>
            </div>
          </div>

          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        {reason && !activeOrder && (
          <div className="kd-pro-reason-banner">
            <Sparkles size={15} />
            <span>{reason}</span>
          </div>
        )}

        <div className="kd-pro-modal-body">
          {/* Paid Success Screen */}
          {orderStatus === 'paid' && activeOrder ? (
            <div className="kd-qris-success-box">
              <div className="kd-qris-success-icon">
                <CheckCircle2 size={44} />
              </div>
              <h4>Pembayaran Berhasil!</h4>
              <p>
                <strong>
                  KlikDo {formatOrderLabel(activeOrder.plan)} ({activeOrder.days} Hari)
                </strong>{' '}
                sudah aktif otomatis di akun Google Anda tanpa perlu memasukkan kode apa pun.
              </p>
              <div className="kd-qris-order-meta">
                <span>Order: {activeOrder.orderId}</span>
                <strong>{formatRupiah(activeOrder.amount)}</strong>
              </div>
              <button
                type="button"
                className="kd-save-primary-btn"
                onClick={() => {
                  setActiveOrder(null);
                  setOrderStatus('idle');
                  onClose();
                }}
              >
                <ShieldCheck size={17} />
                <span>Mulai Pakai KlikDo Pro</span>
              </button>
            </div>
          ) : activeOrder ? (
            /* Waiting for payment: a payment page to open, or a QRIS code to scan */
            <div className="kd-qris-box">
              <div className="kd-qris-head">
                <div className="kd-qris-head-left">
                  <span className="kd-qris-badge">AKTIF OTOMATIS</span>
                  {activeOrder.isSandbox && <span className="kd-qris-sandbox">SANDBOX</span>}
                </div>
                {!activeOrder.checkoutUrl && (
                  <span className="kd-qris-timer">
                    <Clock size={13} />
                    {formatCountdown(activeOrder.expiresAt, nowMs)}
                  </span>
                )}
              </div>

              <div className="kd-qris-amount-row">
                <div>
                  <small>
                    KlikDo {formatOrderLabel(activeOrder.plan)} ({activeOrder.days} Hari)
                  </small>
                  <strong>{formatRupiah(activeOrder.amount)}</strong>
                </div>
                <span className="kd-qris-order-id">{activeOrder.orderId}</span>
              </div>

              {orderStatus === 'expired' || orderStatus === 'failed' ? (
                <div className="kd-qris-expired">
                  <AlertCircle size={28} />
                  <strong>
                    {orderStatus === 'expired' ? 'Pembayaran Kedaluwarsa' : 'Pembayaran Gagal'}
                  </strong>
                  <p>Buat pembayaran baru untuk melanjutkan aktivasi KlikDo Pro otomatis.</p>
                  <button
                    type="button"
                    className="kd-save-primary-btn"
                    onClick={() => {
                      setActiveOrder(null);
                      setOrderStatus('idle');
                    }}
                  >
                    Buat Pembayaran Baru
                  </button>
                </div>
              ) : (
                <>
                  {activeOrder.checkoutUrl ? (
                    <>
                      <a
                        href={activeOrder.checkoutUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="kd-save-primary-btn kd-pay-link"
                      >
                        <ExternalLink size={17} />
                        <span>Buka Halaman Pembayaran</span>
                      </a>
                      <p className="kd-qris-hint">
                        Selesaikan pembayaran di halaman Mayar yang terbuka, lalu kembali ke KlikDo. Pro
                        langsung aktif otomatis di akun ini.
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="kd-qris-img-wrap">
                        {activeOrder.qrUrl ? (
                          <img
                            src={activeOrder.qrUrl}
                            alt="Kode QRIS Midtrans KlikDo Pro"
                            className="kd-qris-img"
                          />
                        ) : (
                          <div className="kd-qris-fallback">
                            <QrCode size={64} />
                            <span>QR Code sedang disiapkan...</span>
                          </div>
                        )}
                      </div>

                      <p className="kd-qris-hint">
                        Scan dengan <strong>GoPay, DANA, OVO, ShopeePay, SeaBank, BCA, BRI, Mandiri</strong>, atau semua aplikasi berlogo QRIS. Pro langsung aktif otomatis setelah pembayaran berhasil.
                      </p>
                    </>
                  )}

                  <div className="kd-qris-live-pill">
                    <Loader2 size={14} className="kd-spin" />
                    <span>Menunggu pembayaran... mengecek otomatis</span>
                  </div>

                  {errorMsg && <div className="kd-key-error">{errorMsg}</div>}

                  <div className="kd-qris-actions">
                    <button
                      type="button"
                      className="kd-save-primary-btn"
                      disabled={checkingStatus}
                      onClick={() => void pollStatus(activeOrder.orderId, true)}
                    >
                      <RefreshCw size={16} className={checkingStatus ? 'kd-spin' : ''} />
                      <span>{checkingStatus ? 'Mengecek...' : 'Cek Status Sekarang'}</span>
                    </button>

                    <div className="kd-qris-sub-actions">
                      {activeOrder.qrUrl && (
                        <a
                          href={activeOrder.qrUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          download={`${activeOrder.orderId}.png`}
                          className="cs-btn cs-btn-secondary cs-btn-sm"
                        >
                          <Download size={14} />
                          <span>Buka / Simpan QR</span>
                        </a>
                      )}
                      <button
                        type="button"
                        className="cs-btn cs-btn-secondary cs-btn-sm"
                        onClick={() => {
                          setActiveOrder(null);
                          setOrderStatus('idle');
                        }}
                      >
                        Ganti Paket
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : (
            /* Plan Selection + Google Sign-In / QRIS Trigger */
            <>
              {license.isPro && (
                <div className="kd-pro-active-box">
                  <ShieldCheck size={20} />
                  <div>
                    <strong>KlikDo {formatPlanLabel(license)} Aktif</strong>
                    <span>
                      Berlaku s/d {formatActiveUntil(license)}.{' '}
                      {isWindowsTier && !hasWindowsPlan
                        ? 'Paket Pro Windows langsung aktif, dan sisa masa Pro tidak hangus.'
                        : 'Anda dapat memperpanjang kapan saja (masa aktif otomatis ditambah).'}
                    </span>
                  </div>
                </div>
              )}

              <div className="cs-conv-tabs kd-plan-tabs" role="tablist" aria-label="Pilih paket">
                {(['pro', 'windows'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={tier === t}
                    className={`cs-conv-tab ${tier === t ? 'active' : ''}`}
                    onClick={() => setTier(t)}
                  >
                    {t === 'windows' ? <Monitor size={15} /> : <Zap size={15} />}
                    <span>{t === 'windows' ? 'Pro Windows' : 'Pro'}</span>
                  </button>
                ))}
              </div>
              {isWindowsTier && (
                <p className="kd-machine-note">
                  Semua fitur Pro, ditambah scan langsung dari mesin scanner di{' '}
                  {PAYMENT_CONFIG.windowsMaxComputers} komputer Windows.
                </p>
              )}

              <div className="kd-plan-cards">
                <button
                  type="button"
                  className={`kd-plan-card ${selectedPlan === 'monthly' ? 'active' : ''}`}
                  onClick={() => setSelectedPlan('monthly')}
                >
                  <div className="kd-plan-head">
                    <strong>Bulanan</strong>
                    <span className="kd-plan-tag">30 Hari</span>
                  </div>
                  <div className="kd-plan-price">
                    {formatRupiah(monthlyPrice)}
                  </div>
                  <span className="kd-plan-desc">Bayar fleksibel per bulan</span>
                </button>

                <button
                  type="button"
                  className={`kd-plan-card ${selectedPlan === 'yearly' ? 'active' : ''}`}
                  onClick={() => setSelectedPlan('yearly')}
                >
                  <div className="kd-plan-head">
                    <strong>Tahunan</strong>
                    <span className="kd-plan-tag best">HEMAT 17%</span>
                  </div>
                  <div className="kd-plan-price">
                    {formatRupiah(yearlyPrice)}
                  </div>
                  <span className="kd-plan-desc">{formatRupiah(yearlyPrice / 12)}/bln • 365 hari penuh</span>
                </button>
              </div>

              <div className="kd-pro-benefit-grid">
                {isWindowsTier && (
                  <>
                    <div className="kd-pro-benefit-chip">
                      <Printer size={15} />
                      <span>Scan dari Mesin</span>
                    </div>
                    <div className="kd-pro-benefit-chip">
                      <Monitor size={15} />
                      <span>{PAYMENT_CONFIG.windowsMaxComputers} Komputer Windows</span>
                    </div>
                  </>
                )}
                <div className="kd-pro-benefit-chip">
                  <InfinityIcon size={15} />
                  <span>Tanpa Batas & HD</span>
                </div>
                <div className="kd-pro-benefit-chip">
                  <FileSpreadsheet size={15} />
                  <span>PDF → Word & Excel</span>
                </div>
                <div className="kd-pro-benefit-chip">
                  <Wrench size={15} />
                  <span>Semua 10 Alat PDF</span>
                </div>
                <div className="kd-pro-benefit-chip">
                  <ScanText size={15} />
                  <span>Hapus Coretan & OCR</span>
                </div>
              </div>

              {errorMsg && <div className="kd-key-error">{errorMsg}</div>}

              {!isSupabaseConfigured ? (
                <div className="kd-pay-card">
                  <div className="kd-pay-header">
                    <QrCode size={16} />
                    <strong>Pembayaran</strong>
                    <span className="kd-pay-nominal">{formatRupiah(selectedPrice)}</span>
                  </div>
                  <p className="kd-qris-setup-note">
                    Integrasi Supabase & pembayaran siap diaktifkan. Isi Environment Variables di Vercel (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `MAYAR_API_KEY`) untuk mengaktifkan pembayaran otomatis.
                  </p>
                </div>
              ) : !authUser ? (
                <div className="kd-pay-card">
                  <div className="kd-pay-header">
                    <QrCode size={16} />
                    <strong>Masuk untuk Lanjut</strong>
                    <span className="kd-pay-nominal">{formatRupiah(selectedPrice)}</span>
                  </div>
                  <p className="kd-qris-setup-note">
                    Masuk dengan akun Google agar paket {planName} langsung aktif otomatis setelah pembayaran dan tersinkron di Web maupun APK Android.
                  </p>
                  <button
                    type="button"
                    className="kd-google-btn"
                    disabled={authBusy}
                    onClick={onSignInGoogle}
                  >
                    <GoogleLogoSvg />
                    <span>{authBusy ? 'Menghubungkan Google...' : 'Masuk dengan Google untuk Lanjut'}</span>
                  </button>
                </div>
              ) : (
                <div className="kd-pay-card">
                  <div className="kd-qris-account-strip">
                    {authUser.avatarUrl ? (
                      <img src={authUser.avatarUrl} alt="" className="kd-avatar-sm" referrerPolicy="no-referrer" />
                    ) : (
                      <span className="kd-avatar-fallback">{authUser.fullName.slice(0, 1).toUpperCase()}</span>
                    )}
                    <div className="kd-qris-account-meta">
                      <strong>{authUser.fullName}</strong>
                      <span>{authUser.email}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="kd-save-primary-btn"
                    disabled={creatingQr}
                    onClick={() => void handleCreateQris()}
                  >
                    {creatingQr ? (
                      <Loader2 size={18} className="kd-spin" />
                    ) : (
                      <QrCode size={18} />
                    )}
                    <span>
                      {creatingQr
                        ? 'Menyiapkan Pembayaran...'
                        : `Bayar Sekarang • ${formatRupiah(selectedPrice)}`}
                    </span>
                  </button>
                  <p className="kd-qris-subnote">
                    Pro langsung aktif otomatis tanpa kode aktivasi.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
