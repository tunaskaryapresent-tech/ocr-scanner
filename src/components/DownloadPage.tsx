import { useEffect, useState } from 'react';
import { Download, Gift, Globe, Smartphone } from 'lucide-react';
import { PAYMENT_CONFIG } from '../utils/licenseManager';
import {
  REFERRAL_DAYS,
  buildAppInviteLink,
  buildInviteClipboardText,
  buildInviteLink,
  inviteFromAddress,
} from '../utils/referral';
import { WINDOWS_APP_URL } from '../utils/windowsApp';
import { BrandLogo } from './BrandLogo';

type Device = 'android' | 'windows' | 'other';

function detectDevice(): Device {
  if (/android/i.test(navigator.userAgent)) return 'android';
  return /windows nt/i.test(navigator.userAgent) ? 'windows' : 'other';
}

/** Works in browsers without clipboard access too, as long as it runs during a tap */
function copyText(text: string): void {
  const copyOldWay = () => {
    const field = document.createElement('textarea');
    field.value = text;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    document.execCommand('copy');
    field.remove();
  };
  if (navigator.clipboard) navigator.clipboard.writeText(text).catch(copyOldWay);
  else copyOldWay();
}

/** The page behind an affiliate's QR code: gets the right app and carries the invite code into it */
export function DownloadPage() {
  const [code] = useState(inviteFromAddress);
  const [device] = useState(detectDevice);

  useEffect(() => {
    document.title = 'Unduh KlikDo';
  }, []);

  const isAndroid = device === 'android';
  return (
    <main className="kd-download">
      <BrandLogo size={64} />
      <h1>Unduh KlikDo</h1>
      <p>Scan dokumen dengan kamera HP, baca teksnya, lalu simpan jadi PDF, Word, atau Excel.</p>

      {code && (
        <>
          <p className="kd-welcome-gift">
            <Gift size={20} />
            <span>Teman Anda memberi {REFERRAL_DAYS} hari KlikDo Pro gratis untuk akun baru.</span>
          </p>
          <div className="kd-invite-code">
            <small>Kode ajakan</small>
            <strong>{code}</strong>
          </div>
        </>
      )}

      {device !== 'other' && (
        <a
          className="kd-btn kd-btn-primary"
          href={isAndroid ? PAYMENT_CONFIG.apkDownloadUrl : WINDOWS_APP_URL}
          onClick={() => {
            if (code) copyText(isAndroid ? buildInviteClipboardText(code) : code);
          }}
        >
          <Download size={18} />
          <span>{isAndroid ? 'Unduh untuk Android' : 'Unduh untuk Windows'}</span>
        </a>
      )}

      {device !== 'other' && code && (
        <>
          <ol className="kd-invite-steps">
            <li>Ketuk tombol unduh. Kode ajakan ikut disalin.</li>
            <li>{isAndroid ? 'Pasang KlikDo, lalu langsung buka.' : 'Pasang KlikDo di komputer ini.'}</li>
            <li>
              {isAndroid
                ? 'Masuk dengan Google. Hadiah Pro langsung aktif.'
                : 'Kembali ke halaman ini, ketuk "Buka KlikDo", lalu masuk dengan Google.'}
            </li>
          </ol>
          <a className="kd-btn cs-btn-secondary" href={buildAppInviteLink(code)}>
            <Smartphone size={18} />
            <span>Sudah dipasang? Buka KlikDo</span>
          </a>
        </>
      )}

      <a
        className={`kd-btn ${device === 'other' ? 'kd-btn-primary' : 'cs-btn-secondary'}`}
        href={code ? buildInviteLink(code) : '/'}
      >
        <Globe size={18} />
        <span>Pakai di browser tanpa memasang</span>
      </a>
      {code && (
        <p className="kd-invite-note">
          Kalau hadiahnya tidak muncul, ketik kode {code} di layar pertama KlikDo atau di menu Affiliate.
        </p>
      )}
    </main>
  );
}
