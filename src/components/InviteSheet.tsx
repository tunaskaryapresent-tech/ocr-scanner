import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Gift, Loader2, MessageCircle, X } from 'lucide-react';
import { fetchPaymentReady, type KlikDoAuthUser } from '../utils/authAndBilling';
import { PAYMENT_CONFIG, formatRupiah, type LicenseStatus } from '../utils/licenseManager';
import {
  COMMISSION_FREQUENCY,
  COMMISSION_PERCENT,
  REFERRAL_DAYS,
  REFERRAL_NEW_ACCOUNT_DAYS,
  buildInviteLink,
  buildInviteWhatsAppUrl,
  claimInviteCode,
  fetchReferralSummary,
  loadPendingInvite,
  normalizeInviteCode,
  type ReferralSummary,
} from '../utils/referral';
import { AffiliateEarnings } from './AffiliateEarnings';
import { InviteQr } from './InviteQr';
import { GoogleLogoSvg } from './UpgradeProModal';

interface InviteSheetProps {
  isOpen: boolean;
  authUser: KlikDoAuthUser | null;
  authBusy: boolean;
  deviceId: string;
  onSignInGoogle: () => void;
  onLicenseChanged: (license: LicenseStatus) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

/** "Affiliate KlikDo": share the own invite code, follow the commission, or enter a friend's code */
export function InviteSheet({
  isOpen,
  authUser,
  authBusy,
  deviceId,
  onSignInGoogle,
  onLicenseChanged,
  onClose,
  onNotify,
}: InviteSheetProps) {
  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  const [friendCode, setFriendCode] = useState('');
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [paymentReady, setPaymentReady] = useState(true);
  const onLicenseChangedRef = useRef(onLicenseChanged);
  onLicenseChangedRef.current = onLicenseChanged;

  const userId = authUser?.id ?? null;

  useEffect(() => {
    setSummary(null);
    setLoadError(null);
    if (!isOpen || !userId) return;
    let stale = false;
    fetchReferralSummary(deviceId)
      .then((next) => {
        if (stale) return;
        setSummary(next);
        onLicenseChangedRef.current(next.license);
      })
      .catch((err) => {
        if (stale) return;
        setLoadError(err instanceof Error ? err.message : 'Affiliate belum bisa dibuka.');
      });
    return () => {
      stale = true;
    };
  }, [isOpen, userId, deviceId, attempt]);

  useEffect(() => {
    if (!isOpen) return;
    let stale = false;
    void fetchPaymentReady().then((ready) => {
      if (!stale) setPaymentReady(ready);
    });
    return () => {
      stale = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const invitedBy = authUser ? null : loadPendingInvite();

  const handleCopy = async (code: string) => {
    const link = buildInviteLink(code);
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      onNotify('Link ajakan disalin');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify(`Kode ajakan Anda: ${code}`);
    }
  };

  const handleClaim = async () => {
    setClaimBusy(true);
    setClaimError(null);
    try {
      const outcome = await claimInviteCode(friendCode, deviceId);
      if (outcome.ok) {
        onNotify(outcome.message);
        setFriendCode('');
        setAttempt((n) => n + 1);
      } else {
        setClaimError(outcome.message);
      }
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : 'Kode ajakan belum bisa diproses.');
    } finally {
      setClaimBusy(false);
    }
  };

  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Affiliate KlikDo">
      <div className="cs-sheet kd-pro-modal">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="kd-pro-modal-top">
          <div className="kd-pro-modal-title">
            <span className="kd-pro-icon-badge">
              <Gift size={19} />
            </span>
            <div>
              <h3>{invitedBy ? 'Hadiah dari teman Anda' : 'Affiliate KlikDo'}</h3>
              <p>
                {invitedBy
                  ? `${REFERRAL_DAYS} hari KlikDo Pro gratis untuk akun baru`
                  : `Ajak teman, dapat komisi ${COMMISSION_PERCENT}% saat mereka berlangganan Pro`}
              </p>
            </div>
          </div>
          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        {!authUser && (
          <>
            <p className="kd-invite-text">
              {invitedBy
                ? 'Masuk dengan Google, lalu Pro langsung aktif. Tidak perlu membayar.'
                : 'Masuk dengan Google untuk mendapatkan kode ajakan Anda.'}
            </p>
            <button
              type="button"
              className="kd-google-btn"
              disabled={authBusy}
              onClick={onSignInGoogle}
            >
              <GoogleLogoSvg />
              <span>{authBusy ? 'Menghubungkan...' : 'Masuk dengan Google (Gmail)'}</span>
            </button>
          </>
        )}

        {authUser && loadError && (
          <div className="kd-invite-status" role="alert">
            <span>{loadError}</span>
            <button
              type="button"
              className="kd-setting-pill"
              onClick={() => setAttempt((n) => n + 1)}
            >
              Coba lagi
            </button>
          </div>
        )}

        {authUser && !summary && !loadError && (
          <div className="kd-invite-status" role="status">
            <Loader2 size={18} className="kd-spin" />
            <span>Menyiapkan kode Anda...</span>
          </div>
        )}

        {authUser && summary && (
          <>
            <div className="kd-invite-code">
              <small>Kode ajakan Anda</small>
              <strong>{summary.code}</strong>
            </div>

            <div className="kd-invite-actions">
              <a
                className="kd-btn kd-btn-primary"
                href={buildInviteWhatsAppUrl(summary.code)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <MessageCircle size={17} />
                <span>Kirim ke WhatsApp</span>
              </a>
              <button
                type="button"
                className="kd-btn cs-btn-secondary"
                onClick={() => void handleCopy(summary.code)}
              >
                {copied ? <Check size={17} /> : <Copy size={17} />}
                <span>{copied ? 'Tersalin' : 'Salin Link'}</span>
              </button>
            </div>

            <InviteQr code={summary.code} onNotify={onNotify} />

            <AffiliateEarnings
              key={summary.code}
              summary={summary}
              onPayoutRequested={(message) => {
                onNotify(message);
                setAttempt((n) => n + 1);
              }}
            />
          </>
        )}

        {!invitedBy && (
          <ol className="kd-invite-steps">
            <li>Teman memindai QR atau membuka link Anda, lalu masuk dengan Google.</li>
            <li>Pro teman langsung aktif {REFERRAL_DAYS} hari, gratis.</li>
            <li>
              Anda dapat {COMMISSION_PERCENT}% {COMMISSION_FREQUENCY}. Contoh: paket{' '}
              {formatRupiah(PAYMENT_CONFIG.yearlyPrice)} memberi Anda{' '}
              {formatRupiah((PAYMENT_CONFIG.yearlyPrice * COMMISSION_PERCENT) / 100)}.
            </li>
          </ol>
        )}

        {!invitedBy && !paymentReady && (
          <p className="kd-invite-soon">
            Pembayaran Pro segera dibuka. Anda sudah bisa mengajak teman sekarang, komisi dihitung
            saat mereka mulai berlangganan.
          </p>
        )}

        {authUser && summary?.canClaim && (
          <form
            className="kd-invite-claim"
            onSubmit={(e) => {
              e.preventDefault();
              void handleClaim();
            }}
          >
            <label htmlFor="kd-invite-friend-code">Punya kode dari teman?</label>
            <div className="kd-invite-claim-row">
              <input
                id="kd-invite-friend-code"
                value={friendCode}
                onChange={(e) => {
                  setFriendCode(normalizeInviteCode(e.target.value));
                  setClaimError(null);
                }}
                placeholder="Contoh: ABC234"
                autoComplete="off"
                autoCapitalize="characters"
              />
              <button
                type="submit"
                className="kd-btn kd-btn-primary"
                disabled={claimBusy || friendCode.length !== 6}
              >
                {claimBusy ? 'Memeriksa...' : 'Pakai Kode'}
              </button>
            </div>
            {claimError && (
              <p className="kd-invite-error" role="alert">
                {claimError}
              </p>
            )}
          </form>
        )}

        <p className="kd-invite-note">
          Kode ajakan berlaku untuk akun baru (maksimal {REFERRAL_NEW_ACCOUNT_DAYS} hari sejak daftar) di
          perangkat yang belum pernah dipakai untuk kode ajakan.
        </p>
      </div>
    </div>
  );
}
