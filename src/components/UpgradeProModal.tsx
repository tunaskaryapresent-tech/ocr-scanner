import { useEffect, useState } from 'react';
import {
  Check,
  ChevronRight,
  Clock,
  Copy,
  FileSpreadsheet,
  Infinity as InfinityIcon,
  KeyRound,
  Landmark,
  MessageCircle,
  ScanText,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  FREE_MONTHLY_LIMIT,
  PAYMENT_CONFIG,
  TRIAL_DURATION_DAYS,
  activateLicenseKey,
  buildWhatsAppOrderUrl,
  formatIndonesianDate,
  formatRupiah,
  formatTrialRemaining,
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
  onStartFreeTrial: () => void;
  onLicenseActivated: (next: LicenseStatus) => void;
  onClose: () => void;
  onNotify: (msg: string, systemTitle?: string) => void;
}

export function UpgradeProModal({
  isOpen,
  initialTab = 'plans',
  reason,
  license,
  usage,
  deviceId,
  onStartFreeTrial,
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
      onNotify(`${label} disalin`);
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
        const msg =
          next.plan === 'lifetime'
            ? 'KlikDo Pro Selamanya aktif di perangkat Anda!'
            : `KlikDo Pro aktif s/d ${next.expiresAt ? formatIndonesianDate(next.expiresAt) : ''}`;
        onNotify(msg, 'KlikDo Pro Aktif');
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
  const canStartTrial = !license.isPro && !license.trialUsed;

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
            <span className="kd-pro-icon-badge">
              {license.isPro ? <ShieldCheck size={20} /> : <Zap size={20} />}
            </span>
            <div>
              <h3>KlikDo Pro</h3>
              <p>
                {license.plan === 'lifetime'
                  ? 'Pro Selamanya Aktif'
                  : license.plan === 'trial' && license.expiresAt
                    ? `Trial Pro • ${formatTrialRemaining(license.expiresAt)}`
                    : license.isPro
                      ? `Aktif s/d ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : ''}`
                      : `Gratis ${usage.count}/${FREE_MONTHLY_LIMIT} dok bulan ini`}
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
            <Zap size={15} />
            <span>Paket Pro</span>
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
                      ? 'KlikDo Pro Selamanya Aktif'
                      : license.plan === 'trial'
                        ? 'Masa Coba Pro 3 Hari Aktif'
                        : 'KlikDo Pro Bulanan Aktif'}
                  </strong>
                  <span>
                    {license.plan === 'lifetime'
                      ? 'Semua 9 alat PDF, Word/Excel & OCR Tata Letak Rapi aktif permanen.'
                      : license.plan === 'trial' && license.expiresAt
                        ? `Sisa waktu: ${formatTrialRemaining(license.expiresAt)}. Upgrade kapan saja agar tidak terputus.`
                        : `Berlaku sampai ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : '-'}.`}
                  </span>
                </div>
              </div>
            )}

            {/* 3-Day Free Trial Banner (1x per device) */}
            {canStartTrial && (
              <button
                type="button"
                className="kd-trial-banner-btn"
                onClick={() => {
                  onStartFreeTrial();
                  onClose();
                }}
              >
                <span className="kd-trial-icon">
                  <Clock size={18} />
                </span>
                <span className="kd-trial-copy">
                  <strong>Coba Pro Gratis {TRIAL_DURATION_DAYS} Hari</strong>
                  <small>Buka semua 9 alat PDF, Word/Excel & OCR Rapi tanpa bayar</small>
                </span>
                <ChevronRight size={18} />
              </button>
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
                  {formatRupiah(PAYMENT_CONFIG.monthlyPrice)}
                </div>
                <span className="kd-plan-desc">Bebas perpanjang</span>
              </button>

              <button
                type="button"
                className={`kd-plan-card ${selectedPlan === 'lifetime' ? 'active' : ''}`}
                onClick={() => setSelectedPlan('lifetime')}
              >
                <div className="kd-plan-head">
                  <strong>Selamanya</strong>
                  <span className="kd-plan-tag best">HEMAT</span>
                </div>
                <div className="kd-plan-price">
                  {formatRupiah(PAYMENT_CONFIG.lifetimePrice)}
                </div>
                <span className="kd-plan-desc">Bayar 1x aktif terus</span>
              </button>
            </div>

            <div className="kd-pro-benefit-grid">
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
                <span>Semua Alat PDF</span>
              </div>
              <div className="kd-pro-benefit-chip">
                <ScanText size={15} />
                <span>OCR Tata Letak Rapi</span>
              </div>
            </div>

            <div className="kd-pay-card">
              <div className="kd-pay-header">
                <Landmark size={15} />
                <strong>Transfer {PAYMENT_CONFIG.bankName}</strong>
                <span className="kd-pay-nominal">{formatRupiah(selectedPrice)}</span>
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
                  <span>{copiedField === 'rek' ? 'Disalin' : 'Salin'}</span>
                </button>
              </div>

              <div className="kd-pay-row">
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
                  <span>{copiedField === 'device' ? 'Disalin' : 'Salin'}</span>
                </button>
              </div>

              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="kd-wa-cta"
              >
                <span className="kd-wa-cta-icon">
                  <MessageCircle size={18} />
                </span>
                <span className="kd-wa-cta-text">Konfirmasi via WhatsApp</span>
                <ChevronRight size={18} />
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
                <span>{copiedField === 'device' ? 'Disalin' : 'Salin'}</span>
              </button>
            </div>

            <label className="cs-field">
              <span>Kode Aktivasi KlikDo Pro</span>
              <textarea
                className="kd-key-textarea"
                rows={4}
                value={keyInput}
                onChange={(e) => {
                  setKeyInput(e.target.value);
                  setKeyError(null);
                }}
                placeholder="Tempel kode KD1.... di sini"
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
              <span>{activating ? 'Memverifikasi...' : 'Aktifkan KlikDo Pro'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
