import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Crown,
  KeyRound,
  Landmark,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import {
  FREE_MONTHLY_LIMIT,
  PAYMENT_CONFIG,
  activateLicenseKey,
  buildWhatsAppOrderUrl,
  formatIndonesianDate,
  formatRupiah,
  type LicenseStatus,
  type MonthlyUsage,
  type ProPlanType,
} from '../utils/licenseManager';

interface UpgradeProModalProps {
  isOpen: boolean;
  initialTab?: 'plans' | 'activate';
  reason?: string | null;
  license: LicenseStatus;
  usage: MonthlyUsage;
  deviceId: string;
  onLicenseActivated: (next: LicenseStatus) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function UpgradeProModal({
  isOpen,
  initialTab = 'plans',
  reason,
  license,
  usage,
  deviceId,
  onLicenseActivated,
  onClose,
  onNotify,
}: UpgradeProModalProps) {
  const [tab, setTab] = useState<'plans' | 'activate'>(initialTab);
  const [selectedPlan, setSelectedPlan] = useState<ProPlanType>('monthly');
  const [keyInput, setKeyInput] = useState('');
  const [activating, setActivating] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<'rek' | 'device' | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setKeyError(null);
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const copyText = async (text: string, field: 'rek' | 'device', label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      onNotify(`${label} berhasil disalin`);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      onNotify(`Salin manual: ${text}`);
    }
  };

  const handleActivate = async () => {
    setKeyError(null);
    setActivating(true);
    try {
      const next = await activateLicenseKey(keyInput);
      if (next.isPro) {
        onLicenseActivated(next);
        setKeyInput('');
        onNotify(
          next.plan === 'lifetime'
            ? 'KlikDo Pro Selamanya aktif! Terima kasih!'
            : `KlikDo Pro Bulanan aktif s/d ${next.expiresAt ? formatIndonesianDate(next.expiresAt) : ''}!`,
        );
        onClose();
      } else {
        setKeyError(next.error || 'Kode lisensi tidak valid.');
      }
    } finally {
      setActivating(false);
    }
  };

  const selectedPrice =
    selectedPlan === 'lifetime' ? PAYMENT_CONFIG.lifetimePrice : PAYMENT_CONFIG.monthlyPrice;

  const waUrl = buildWhatsAppOrderUrl(selectedPlan, deviceId);

  return (
    <div
      className="cs-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="KlikDo Pro & Aktivasi"
    >
      <div className="cs-sheet kd-pro-modal">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="kd-pro-modal-top">
          <div className="kd-pro-modal-title">
            <span className="kd-pro-crown-mini">
              <Crown size={20} />
            </span>
            <div>
              <h3>KlikDo Pro</h3>
              <p>
                {license.isPro
                  ? license.plan === 'lifetime'
                    ? 'Status: Pro Selamanya Aktif'
                    : `Status: Pro Aktif s/d ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : ''}`
                  : `Gratis: ${usage.count}/${FREE_MONTHLY_LIMIT} dokumen bulan ini`}
              </p>
            </div>
          </div>

          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        {reason && !license.isPro && (
          <div className="kd-pro-reason-banner">
            <Sparkles size={15} />
            <span>{reason}</span>
          </div>
        )}

        <div className="cs-conv-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'plans'}
            className={`cs-conv-tab ${tab === 'plans' ? 'active' : ''}`}
            onClick={() => setTab('plans')}
          >
            <Crown size={15} />
            <span>Upgrade Pro</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'activate'}
            className={`cs-conv-tab ${tab === 'activate' ? 'active' : ''}`}
            onClick={() => setTab('activate')}
          >
            <KeyRound size={15} />
            <span>Aktivasi Kode</span>
          </button>
        </div>

        {tab === 'plans' ? (
          <div className="kd-pro-modal-body">
            {license.isPro && (
              <div className="kd-pro-active-box">
                <ShieldCheck size={20} />
                <div>
                  <strong>
                    {license.plan === 'lifetime'
                      ? 'KlikDo Pro Selamanya Aktif!'
                      : 'KlikDo Pro Bulanan Aktif!'}
                  </strong>
                  <span>
                    {license.plan === 'lifetime'
                      ? 'Semua fitur PDF, OCR Kop Surat & Mode Offline terbuka selamanya.'
                      : `Aktif sampai ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : '-'}. Anda bisa perpanjang kapan saja.`}
                  </span>
                </div>
              </div>
            )}

            <div className="kd-plan-cards">
              <button
                type="button"
                className={`kd-plan-card ${selectedPlan === 'monthly' ? 'active' : ''}`}
                onClick={() => setSelectedPlan('monthly')}
              >
                <div className="kd-plan-head">
                  <strong>Pro Bulanan</strong>
                  <span className="kd-plan-tag">30 Hari</span>
                </div>
                <div className="kd-plan-price">
                  {formatRupiah(PAYMENT_CONFIG.monthlyPrice)}
                  <small>/bulan</small>
                </div>
                <span className="kd-plan-desc">Ringan & bebas perpanjang kapan saja</span>
              </button>

              <button
                type="button"
                className={`kd-plan-card ${selectedPlan === 'lifetime' ? 'active' : ''}`}
                onClick={() => setSelectedPlan('lifetime')}
              >
                <div className="kd-plan-head">
                  <strong>Pro Selamanya</strong>
                  <span className="kd-plan-tag best">HEMAT</span>
                </div>
                <div className="kd-plan-price">
                  {formatRupiah(PAYMENT_CONFIG.lifetimePrice)}
                  <small> sekali</small>
                </div>
                <span className="kd-plan-desc">Bayar sekali, aktif terus tanpa bulanan</span>
              </button>
            </div>

            <ul className="kd-pro-checklist">
              <li>
                <CheckCircle2 size={15} />
                <span>Tanpa batas 20 dokumen/bln — bebas watermark & PDF HD selamanya</span>
              </li>
              <li>
                <CheckCircle2 size={15} />
                <span>Buka PDF → Word & Excel + OCR Tata Letak Kop Surat, Garis & Tabel</span>
              </li>
              <li>
                <CheckCircle2 size={15} />
                <span>Buka Kompres PDF, KTP 2 Sisi A4 & Watermark Dokumen</span>
              </li>
              <li>
                <WifiOff size={15} />
                <span>Mode 100% Offline (scan, edit & OCR tanpa internet di HP/APK)</span>
              </li>
            </ul>

            <div className="kd-pay-card">
              <div className="kd-pay-header">
                <Landmark size={16} />
                <strong>Cara Pembayaran via Transfer {PAYMENT_CONFIG.bankName}</strong>
              </div>

              <div className="kd-pay-row">
                <div>
                  <small>No. Rekening {PAYMENT_CONFIG.bankName}</small>
                  <strong>{PAYMENT_CONFIG.accountNumber}</strong>
                </div>
                <button
                  type="button"
                  className="cs-btn cs-btn-secondary cs-btn-sm"
                  onClick={() =>
                    void copyText(
                      PAYMENT_CONFIG.accountNumber,
                      'rek',
                      `Rekening ${PAYMENT_CONFIG.bankName}`,
                    )
                  }
                >
                  {copiedField === 'rek' ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedField === 'rek' ? 'Tersalin' : 'Salin'}</span>
                </button>
              </div>

              <div className="kd-pay-row">
                <div>
                  <small>ID Perangkat Anda (otomatis terisi di WA)</small>
                  <strong>{deviceId}</strong>
                </div>
                <button
                  type="button"
                  className="cs-btn cs-btn-secondary cs-btn-sm"
                  onClick={() => void copyText(deviceId, 'device', 'ID Perangkat')}
                >
                  {copiedField === 'device' ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedField === 'device' ? 'Tersalin' : 'Salin'}</span>
                </button>
              </div>

              <p className="kd-pay-steps">
                1. Transfer <strong>{formatRupiah(selectedPrice)}</strong> ke{' '}
                <strong>
                  {PAYMENT_CONFIG.bankName} {PAYMENT_CONFIG.accountNumber}
                </strong>
                .<br />
                2. Klik tombol WhatsApp di bawah untuk kirim bukti transfer.<br />
                3. Anda langsung menerima <strong>Kode Aktivasi Pro</strong> lalu masukkan di tab{' '}
                <strong>Aktivasi Kode</strong>.
              </p>

              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="kd-wa-cta"
              >
                <MessageCircle size={18} />
                <span>Konfirmasi Bayar via WhatsApp ({PAYMENT_CONFIG.whatsappDisplay})</span>
              </a>
            </div>
          </div>
        ) : (
          <div className="kd-pro-modal-body">
            <div className="kd-device-pill">
              <div>
                <small>ID Perangkat Anda</small>
                <strong>{deviceId}</strong>
              </div>
              <button
                type="button"
                className="cs-btn cs-btn-secondary cs-btn-sm"
                onClick={() => void copyText(deviceId, 'device', 'ID Perangkat')}
              >
                {copiedField === 'device' ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedField === 'device' ? 'Tersalin' : 'Salin'}</span>
              </button>
            </div>

            <label className="cs-field">
              <span>Tempel Kode Aktivasi KlikDo Pro (berfungsi 100% offline)</span>
              <textarea
                className="kd-key-textarea"
                rows={4}
                value={keyInput}
                onChange={(e) => {
                  setKeyInput(e.target.value);
                  setKeyError(null);
                }}
                placeholder="KD1.eyJwIjoibCIsImUiOm51bGx9...."
                spellCheck={false}
              />
            </label>

            {keyError && <div className="kd-key-error">{keyError}</div>}

            <button
              type="button"
              className="kd-save-primary-btn"
              disabled={activating || !keyInput.trim()}
              onClick={() => void handleActivate()}
            >
              <KeyRound size={17} />
              <span>{activating ? 'Memverifikasi...' : 'Aktifkan KlikDo Pro Sekarang'}</span>
            </button>

            <p className="kd-pay-steps" style={{ textAlign: 'center' }}>
              Belum punya kode? Pindah ke tab <strong>Upgrade Pro</strong> untuk transfer via{' '}
              {PAYMENT_CONFIG.bankName} mulai {formatRupiah(PAYMENT_CONFIG.monthlyPrice)}/bulan.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
