import { useState, type MouseEvent } from 'react';
import { ChevronRight, Gift } from 'lucide-react';
import convertImage from '../assets/pro-convert.webp';
import { BrandLogo } from './BrandLogo';
import { GoogleLogoSvg } from './UpgradeProModal';
import type { LegalDocKind } from './LegalHelpModal';
import { LEGAL_PATHS } from './LegalText';
import { FREE_MONTHLY_LIMIT } from '../utils/licenseManager';
import { REFERRAL_DAYS, normalizeInviteCode } from '../utils/referral';

interface WelcomeViewProps {
  authBusy: boolean;
  /** Opened through a friend's invite link */
  isInvited: boolean;
  onSignInGoogle: () => void;
  /** Keeps a friend's code until the user signs in */
  onInviteCode: (code: string) => boolean;
  onContinueAsGuest: () => void;
  onOpenLegal: (kind: LegalDocKind) => void;
  onOpenProPromo: () => void;
}

/** First screen on a new device: sign in with Google or go on without an account */
export function WelcomeView({
  authBusy,
  isInvited,
  onSignInGoogle,
  onInviteCode,
  onContinueAsGuest,
  onOpenLegal,
  onOpenProPromo,
}: WelcomeViewProps) {
  const [codeOpen, setCodeOpen] = useState(false);
  const [code, setCode] = useState('');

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
        <button type="button" className="kd-pro-banner" onClick={onOpenProPromo}>
          <span className="kd-pro-banner-copy">
            <span className="kd-promo-badge">KlikDo Pro</span>
            <strong>Scan jadi Word dan Excel, tanpa batas</strong>
            <span className="kd-pro-banner-more">
              Lihat isinya
              <ChevronRight size={15} />
            </span>
          </span>
          <img src={convertImage} alt="" width={800} height={720} />
        </button>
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
        {!isInvited &&
          (codeOpen ? (
            <form
              className="kd-invite-claim"
              onSubmit={(e) => {
                e.preventDefault();
                onInviteCode(code);
              }}
            >
              <label htmlFor="kd-welcome-code">Kode ajakan dari teman</label>
              <div className="kd-invite-claim-row">
                <input
                  id="kd-welcome-code"
                  value={code}
                  onChange={(e) => setCode(normalizeInviteCode(e.target.value))}
                  placeholder="Contoh: ABC234"
                  autoComplete="off"
                  autoCapitalize="characters"
                />
                <button type="submit" className="kd-btn kd-btn-primary" disabled={code.length !== 6}>
                  Pakai Kode
                </button>
              </div>
            </form>
          ) : (
            <button type="button" className="kd-welcome-guest" onClick={() => setCodeOpen(true)}>
              Punya kode ajakan?
            </button>
          ))}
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
