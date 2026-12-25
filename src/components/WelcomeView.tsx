import type { MouseEvent } from 'react';
import { Gift } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { GoogleLogoSvg } from './UpgradeProModal';
import type { LegalDocKind } from './LegalHelpModal';
import { LEGAL_PATHS } from './LegalText';
import { FREE_MONTHLY_LIMIT } from '../utils/licenseManager';
import { REFERRAL_DAYS } from '../utils/referral';

interface WelcomeViewProps {
  authBusy: boolean;
  /** Opened through a friend's invite link */
  isInvited: boolean;
  onSignInGoogle: () => void;
  onContinueAsGuest: () => void;
  onOpenLegal: (kind: LegalDocKind) => void;
}

/** First screen on a new device: sign in with Google or go on without an account */
export function WelcomeView({
  authBusy,
  isInvited,
  onSignInGoogle,
  onContinueAsGuest,
  onOpenLegal,
}: WelcomeViewProps) {
  // Real links, because Google checks that the home page links to the privacy policy
  const openLegal = (event: MouseEvent, kind: LegalDocKind) => {
    event.preventDefault();
    onOpenLegal(kind);
  };

  return (
    <main className="kd-welcome">
      <div className="kd-welcome-brand">
        <div className="kd-splash-logo">
          <BrandLogo size={84} />
        </div>
        <h1 className="kd-welcome-title">
          Klik<strong>Do</strong>
        </h1>
        <p className="kd-splash-tagline">Scan. Save. Organize.</p>
        <p className="kd-welcome-about">
          Scan dokumen dengan kamera HP, baca teksnya, lalu simpan jadi PDF, Word, atau Excel.
        </p>
      </div>

      <div className="kd-welcome-actions">
        {isInvited && (
          <p className="kd-welcome-gift">
            <Gift size={20} />
            <span>
              Teman Anda memberi {REFERRAL_DAYS} hari KlikDo Pro gratis. Masuk dengan Google untuk
              mengaktifkannya.
            </span>
          </p>
        )}
        <button
          type="button"
          className="kd-google-btn"
          disabled={authBusy}
          onClick={onSignInGoogle}
        >
          <GoogleLogoSvg />
          <span>{authBusy ? 'Menghubungkan...' : 'Masuk dengan Google (Gmail)'}</span>
        </button>
        <button type="button" className="kd-welcome-guest" onClick={onContinueAsGuest}>
          Lanjut tanpa akun
        </button>
        <p className="kd-welcome-note">
          Tanpa akun tetap gratis {FREE_MONTHLY_LIMIT} dokumen per bulan. Akun Google hanya
          diperlukan untuk KlikDo Pro, dan Anda bisa masuk kapan saja lewat Pengaturan.
        </p>
        <p className="kd-welcome-legal">
          <a href={LEGAL_PATHS.terms} onClick={(e) => openLegal(e, 'terms')}>
            Syarat &amp; Ketentuan
          </a>
          <span aria-hidden="true">·</span>
          <a href={LEGAL_PATHS.privacy} onClick={(e) => openLegal(e, 'privacy')}>
            Kebijakan Privasi
          </a>
        </p>
      </div>
    </main>
  );
}
