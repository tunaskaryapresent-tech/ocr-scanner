import { useEffect, useState } from 'react';
import { Check, Download, Gift, Globe, Smartphone } from 'lucide-react';
import convertImage from '../assets/pro-convert.webp';
import eraserImage from '../assets/pro-eraser.webp';
import { FREE_MONTHLY_LIMIT, PAYMENT_CONFIG, formatRupiah } from '../utils/licenseManager';
import {
  REFERRAL_DAYS,
  buildAppInviteLink,
  buildInviteClipboardText,
  buildInviteLink,
  inviteFromAddress,
} from '../utils/referral';
import { fetchTransferInfo } from '../utils/transferPayment';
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

const FREE_FEATURES = [
  `${FREE_MONTHLY_LIMIT} dokumen HD tanpa watermark per bulan`,
  'Tepi kertas dipotong dan diluruskan otomatis',
  'Gabung PDF dan foto jadi PDF',
  'Pindai dan buat kode QR',
];

const PRO_FEATURES = [
  'Dokumen tanpa batas, HD tanpa watermark',
  'Ubah PDF dan hasil scan jadi Word atau Excel',
  'Hapus coretan dari lembar soal',
  'KTP ke A4 dan pas foto siap cetak',
];

const QUESTIONS = [
  {
    q: 'Apakah dokumen saya diunggah ke server?',
    a: 'Tidak. Scan, OCR, dan alat PDF berjalan di perangkat Anda. Backup ke Google Drive hanya terjadi kalau Anda menyalakannya.',
  },
  {
    q: 'Apakah harus punya akun?',
    a: 'Tidak untuk versi gratis. Akun Google hanya diperlukan untuk KlikDo Pro dan kode ajakan.',
  },
  {
    q: 'Bagaimana cara membayar Pro?',
    a: 'Transfer ke rekening atau e-wallet yang tampil di aplikasi, lalu unggah buktinya. Pro aktif setelah admin memeriksa. Tidak ada tagihan otomatis.',
  },
  {
    q: 'Bisa dipakai di iPhone?',
    a: 'Bisa, lewat browser. Tidak perlu memasang apa pun.',
  },
];

/** The promotion page, also behind an affiliate's QR code: gets the right app and carries the code into it */
export function DownloadPage() {
  const [code] = useState(inviteFromAddress);
  const [device] = useState(detectDevice);
  const [fee, setFee] = useState('');

  useEffect(() => {
    document.title = 'KlikDo: scan dokumen dari HP jadi PDF, Word, dan Excel';
    void fetchTransferInfo().then(({ feeLabel, feePercent }) => {
      if (feePercent > 0) setFee(`Belum termasuk ${feeLabel.toLowerCase()} ${feePercent.toLocaleString('id-ID')}%.`);
    });
  }, []);

  const isAndroid = device === 'android';
  return (
    <main className="kd-download">
      <BrandLogo size={64} />
      <h1>Scan dokumen dari HP, hasilnya rapi siap kirim</h1>
      <p>Foto kertasnya, KlikDo meluruskan dan membersihkannya. Simpan jadi PDF, Word, atau Excel.</p>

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

      <section className="kd-landing-section">
        <h2>Tidak perlu mengetik ulang</h2>
        <p>Ubah hasil scan jadi Word atau Excel yang bisa diedit, atau susun KTP di kertas A4.</p>
        <img src={convertImage} alt="Hasil scan sebagai file Word, file Excel, dan kartu identitas di kertas A4" width={800} height={720} loading="lazy" />
      </section>

      <section className="kd-landing-section">
        <h2>Soal lama jadi bersih lagi</h2>
        <p>Hapus jawaban dan nilai dari lembar soal, lalu cetak ulang untuk latihan.</p>
        <img src={eraserImage} alt="Lembar soal penuh coretan, dan lembar yang sama setelah coretannya dihapus" width={800} height={720} loading="lazy" />
        <small>Kedua gambar adalah contoh, bukan dokumen pengguna.</small>
      </section>

      <section className="kd-landing-section">
        <h2>Harga</h2>
        <div className="kd-landing-plan">
          <h3>Gratis</h3>
          <ul>
            {FREE_FEATURES.map((f) => (
              <li key={f}>
                <Check size={16} strokeWidth={3} />
                <span>{f}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="kd-landing-plan pro">
          <h3>KlikDo Pro</h3>
          <p>
            <strong>{formatRupiah(PAYMENT_CONFIG.monthlyPrice)}</strong> per bulan, atau{' '}
            <strong>{formatRupiah(PAYMENT_CONFIG.yearlyPrice)}</strong> per tahun
          </p>
          <ul>
            {PRO_FEATURES.map((f) => (
              <li key={f}>
                <Check size={16} strokeWidth={3} />
                <span>{f}</span>
              </li>
            ))}
          </ul>
          {fee && <small>{fee}</small>}
        </div>
        <p>
          Punya mesin scanner di kantor? Paket Pro Windows mulai{' '}
          {formatRupiah(PAYMENT_CONFIG.windowsMonthlyPrice)} per bulan.
        </p>
      </section>

      <section className="kd-landing-section">
        <h2>Yang sering ditanyakan</h2>
        {QUESTIONS.map(({ q, a }) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </section>

      <footer className="kd-landing-footer">
        <a href="/syarat">Syarat & Ketentuan</a>
        <a href="/privasi">Kebijakan Privasi</a>
        <a href={`https://wa.me/${PAYMENT_CONFIG.whatsappIntl}`} target="_blank" rel="noopener noreferrer">
          Hubungi kami
        </a>
      </footer>
    </main>
  );
}
