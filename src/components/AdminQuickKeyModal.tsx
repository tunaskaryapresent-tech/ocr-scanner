import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  clearSavedMasterKey,
  formatIndonesianDate,
  loadSavedMasterKey,
  signLicenseKeyWithMaster,
  validateAndSaveMasterKey,
  type ProPlanType,
} from '../utils/licenseManager';

interface AdminQuickKeyModalProps {
  isOpen: boolean;
  initialDeviceId: string;
  initialPlan: ProPlanType;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

/**
 * Mobile-friendly 1-Click Admin Key Generator opened directly from links inside
 * buyer WhatsApp messages (?admin=1&d=KD-XXXXXX&p=m).
 * Owner enters Master Key ONCE on their phone -> saved in localStorage -> future WA links
 * instantly auto-generate the signed Pro key ready to paste/send back to WhatsApp!
 */
export function AdminQuickKeyModal({
  isOpen,
  initialDeviceId,
  initialPlan,
  onClose,
  onNotify,
}: AdminQuickKeyModalProps) {
  const [masterKey, setMasterKey] = useState<string | null>(() => loadSavedMasterKey());
  const [masterInput, setMasterInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [verifyingMaster, setVerifyingMaster] = useState(false);

  const [deviceId, setDeviceId] = useState(initialDeviceId);
  const [plan, setPlan] = useState<ProPlanType>(initialPlan);
  const [days, setDays] = useState(30);

  const [generated, setGenerated] = useState<{
    key: string;
    expiresAt: number | null;
    replyText: string;
  } | null>(null);
  const [copiedType, setCopiedType] = useState<'wa' | 'key' | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDeviceId(initialDeviceId);
      setPlan(initialPlan);
    }
  }, [isOpen, initialDeviceId, initialPlan]);

  const runGenerate = useCallback(
    async (activeMaster: string, targetPlan: ProPlanType, targetDays: number, targetDevice: string) => {
      try {
        const res = await signLicenseKeyWithMaster(activeMaster, {
          plan: targetPlan,
          days: targetDays,
          deviceId: targetDevice || '*',
        });
        setGenerated(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Gagal membuat kode lisensi.');
      }
    },
    [onNotify],
  );

  // Auto-generate immediately when owner opens a 1-click WA link and Master Key is already saved!
  useEffect(() => {
    if (isOpen && masterKey) {
      void runGenerate(masterKey, plan, days, deviceId);
    }
  }, [isOpen, masterKey, plan, days, deviceId, runGenerate]);

  if (!isOpen) return null;

  const handleSaveMaster = async () => {
    setAuthError(null);
    setVerifyingMaster(true);
    try {
      const ok = await validateAndSaveMasterKey(masterInput);
      if (!ok) {
        setAuthError('Kunci Master Admin tidak cocok. Pastikan salinan KDM-... lengkap.');
        return;
      }
      const saved = loadSavedMasterKey();
      setMasterKey(saved);
      setMasterInput('');
      onNotify('Kunci Admin tersimpan di HP ini! Kode Pro langsung dibuat otomatis.');
    } finally {
      setVerifyingMaster(false);
    }
  };

  const handleLogoutMaster = () => {
    clearSavedMasterKey();
    setMasterKey(null);
    setGenerated(null);
    onNotify('Kunci Admin dihapus dari perangkat ini');
  };

  const copyText = async (text: string, type: 'wa' | 'key', label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      onNotify(`${label} berhasil disalin — tinggal tempel di WA!`);
      window.setTimeout(() => setCopiedType(null), 2000);
    } catch {
      onNotify('Gagal menyalin otomatis, blok & salin manual.');
    }
  };

  const waShareUrl = generated
    ? `https://wa.me/?text=${encodeURIComponent(generated.replyText)}`
    : '#';

  return (
    <div
      className="cs-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Panel Admin 1-Klik KlikDo"
    >
      <div className="cs-sheet kd-pro-modal">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="kd-pro-modal-top">
          <div className="kd-pro-modal-title">
            <span className="kd-pro-crown-mini">
              {masterKey ? <ShieldCheck size={20} /> : <Lock size={20} />}
            </span>
            <div>
              <h3>Admin 1-Klik KlikDo Pro</h3>
              <p>
                {masterKey
                  ? 'Mode Pemilik Aktif — buat kode langsung dari link WA'
                  : 'Khusus Pemilik • Kunci Master cukup dimasukkan 1x di HP ini'}
              </p>
            </div>
          </div>

          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        {!masterKey ? (
          <div className="kd-pro-modal-body">
            <div className="kd-pro-reason-banner">
              <Sparkles size={15} />
              <span>
                Masukkan <strong>Kunci Master Admin (KDM-...)</strong> sekali saja di HP Anda.
                Setelah itu, setiap klik link dari WA pembeli langsung otomatis keluar kodenya!
              </span>
            </div>

            <label className="cs-field">
              <span>Kunci Master Admin (Rahasia Pemilik)</span>
              <input
                type="password"
                value={masterInput}
                onChange={(e) => {
                  setMasterInput(e.target.value);
                  setAuthError(null);
                }}
                placeholder="KDM-..."
                autoComplete="off"
              />
            </label>

            {authError && <div className="kd-key-error">{authError}</div>}

            <button
              type="button"
              className="kd-save-primary-btn"
              disabled={verifyingMaster || !masterInput.trim()}
              onClick={() => void handleSaveMaster()}
            >
              <KeyRound size={17} />
              <span>{verifyingMaster ? 'Memverifikasi...' : 'Simpan Kunci Admin di HP Ini'}</span>
            </button>
          </div>
        ) : (
          <div className="kd-pro-modal-body">
            <div className="kd-plan-cards">
              <button
                type="button"
                className={`kd-plan-card ${plan === 'monthly' ? 'active' : ''}`}
                onClick={() => setPlan('monthly')}
              >
                <div className="kd-plan-head">
                  <strong>Pro Bulanan</strong>
                  <span className="kd-plan-tag">{days} Hari</span>
                </div>
                <div className="kd-plan-price">Rp 5.000</div>
              </button>

              <button
                type="button"
                className={`kd-plan-card ${plan === 'lifetime' ? 'active' : ''}`}
                onClick={() => setPlan('lifetime')}
              >
                <div className="kd-plan-head">
                  <strong>Pro Selamanya</strong>
                  <span className="kd-plan-tag best">LIFETIME</span>
                </div>
                <div className="kd-plan-price">Rp 100.000</div>
              </button>
            </div>

            <div className="cs-sheet-form">
              <label className="cs-field">
                <span>ID Perangkat Pembeli</span>
                <input
                  type="text"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value.toUpperCase())}
                  placeholder="KD-7X92AB (kosong = universal)"
                />
              </label>

              {plan === 'monthly' && (
                <label className="cs-field" style={{ maxWidth: 110 }}>
                  <span>Hari</span>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={days}
                    onChange={(e) => setDays(Math.max(1, parseInt(e.target.value, 10) || 30))}
                  />
                </label>
              )}
            </div>

            {generated && (
              <>
                <div className="kd-admin-key-box">
                  <div className="kd-admin-key-meta">
                    <span>
                      Kode Siap Kirim • Berlaku:{' '}
                      <strong>
                        {generated.expiresAt
                          ? formatIndonesianDate(generated.expiresAt)
                          : 'Selamanya'}
                      </strong>
                    </span>
                  </div>
                  <code>{generated.key}</code>
                </div>

                <button
                  type="button"
                  className="kd-wa-cta"
                  style={{ border: 'none', cursor: 'pointer' }}
                  onClick={() => void copyText(generated.replyText, 'wa', 'Pesan balasan WA')}
                >
                  {copiedType === 'wa' ? <Check size={18} /> : <Copy size={18} />}
                  <span>
                    {copiedType === 'wa'
                      ? 'Tersalin! Tinggal Tempel ke Chat WA Pembeli'
                      : 'Salin Pesan Balasan WA (Kode + Panduan)'}
                  </span>
                </button>

                <div className="cs-office-mini-row">
                  <button
                    type="button"
                    className="cs-btn cs-btn-secondary"
                    onClick={() => void copyText(generated.key, 'key', 'Kode lisensi')}
                  >
                    {copiedType === 'key' ? <Check size={15} /> : <Copy size={15} />}
                    <span>{copiedType === 'key' ? 'Tersalin' : 'Salin Kode Saja'}</span>
                  </button>
                  <a
                    href={waShareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="cs-btn cs-btn-primary"
                    style={{ textDecoration: 'none' }}
                  >
                    <MessageCircle size={15} />
                    <span>Kirim via WA</span>
                  </a>
                </div>
              </>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="cs-btn cs-btn-ghost cs-btn-sm"
                onClick={handleLogoutMaster}
              >
                <LogOut size={13} />
                <span>Kunci / Hapus Akses Admin</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
