import { useMemo, useState } from 'react';
import { Download, QrCode, Share2, X } from 'lucide-react';
import { useBackButton } from '../utils/backButton';
import { saveDownloadedBlob, shareFileBlob } from '../utils/fileDownload';
import { buildLink, buildWhatsAppLink, buildWifi, drawQr } from '../utils/qrCode';

type QrKind = 'link' | 'whatsapp' | 'wifi' | 'text';

interface QrMakerSheetProps {
  onClose: () => void;
  onNotify: (msg: string, systemTitle?: string) => void;
}

const KINDS: { id: QrKind; label: string; hint: string }[] = [
  { id: 'link', label: 'Tautan', hint: 'Isi alamat situs, misalnya tokosaya.com' },
  { id: 'whatsapp', label: 'WhatsApp', hint: 'Isi nomor WhatsApp, misalnya 0812 3456 7890' },
  { id: 'wifi', label: 'WiFi', hint: 'Isi nama WiFi persis seperti di HP' },
  { id: 'text', label: 'Teks', hint: 'Tulis teks yang ingin dijadikan kode QR' },
];

/** Turns a link, WhatsApp number, WiFi login or text into a QR picture. Nothing typed here leaves the device. */
export function QrMakerSheet({ onClose, onNotify }: QrMakerSheetProps) {
  const [kind, setKind] = useState<QrKind>('link');
  const [link, setLink] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [wifiName, setWifiName] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [text, setText] = useState('');

  useBackButton(true, onClose);

  const payloads: Record<QrKind, string | null> = {
    link: buildLink(link),
    whatsapp: buildWhatsAppLink(phone, message),
    wifi: buildWifi(wifiName, wifiPassword),
    text: text.trim() || null,
  };
  const payload = payloads[kind];
  const { label: kindLabel, hint } = KINDS.find((k) => k.id === kind)!;

  const picture = useMemo(() => {
    const canvas = payload === null ? null : drawQr(payload);
    return canvas && { canvas, url: canvas.toDataURL('image/png') };
  }, [payload]);

  const withPng = (use: (blob: Blob, fileName: string) => Promise<void> | void) => {
    picture?.canvas.toBlob((blob) => {
      if (!blob) {
        onNotify('Gagal membuat gambar QR.');
        return;
      }
      const now = new Date();
      const date = `${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}`;
      void use(blob, `KlikDo_QR-${kindLabel}_${date}.png`);
    }, 'image/png');
  };

  const handleSave = () =>
    withPng((blob, fileName) => {
      saveDownloadedBlob(blob, fileName);
      onNotify(
        'Gambar QR tersimpan',
        window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'Gambar QR Tersimpan',
      );
    });

  const handleShare = () =>
    withPng(async (blob, fileName) => {
      const status = await shareFileBlob(blob, fileName, 'Kode QR', 'Kode QR, dibuat dengan KlikDo');
      if (status === 'downloaded') {
        onNotify('Perangkat ini tidak bisa berbagi langsung, jadi gambar diunduh.');
      }
    });

  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Buat QR">
      <div className="cs-sheet">
        <div className="cs-sheet-handle" aria-hidden="true" />
        <div className="cs-sheet-head">
          <div>
            <h3>Buat QR</h3>
            <p>Gratis, tanpa watermark, dan tidak kedaluwarsa</p>
          </div>
          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        <div className="kd-preset-row" role="group" aria-label="Jenis QR">
          {KINDS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className={`kd-preset-chip kd-qr-kind ${kind === id ? 'active' : ''}`}
              aria-pressed={kind === id}
              onClick={() => setKind(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {kind === 'link' && (
          <label className="cs-field">
            <span>Alamat tautan</span>
            <input
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoComplete="off"
              maxLength={1500}
              placeholder="https://tokosaya.com"
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
          </label>
        )}

        {kind === 'whatsapp' && (
          <>
            <label className="cs-field">
              <span>Nomor WhatsApp</span>
              <input
                type="tel"
                autoComplete="off"
                maxLength={25}
                placeholder="0812 3456 7890"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
            <label className="cs-field">
              <span>Pesan awal (boleh kosong)</span>
              <input
                type="text"
                autoComplete="off"
                maxLength={200}
                placeholder="Halo, saya mau pesan"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </label>
          </>
        )}

        {kind === 'wifi' && (
          <>
            <label className="cs-field">
              <span>Nama WiFi</span>
              <input
                type="text"
                autoCapitalize="none"
                autoComplete="off"
                maxLength={32}
                value={wifiName}
                onChange={(e) => setWifiName(e.target.value)}
              />
            </label>
            <label className="cs-field">
              <span>Sandi (kosongkan jika tanpa sandi)</span>
              <input
                type="text"
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={63}
                value={wifiPassword}
                onChange={(e) => setWifiPassword(e.target.value)}
              />
            </label>
          </>
        )}

        {kind === 'text' && (
          <label className="cs-field">
            <span>Isi teks</span>
            <textarea
              rows={3}
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        )}

        <div className={`kd-qr-preview ${picture ? 'filled' : ''}`}>
          {picture ? (
            <img src={picture.url} alt="Kode QR yang dibuat" />
          ) : (
            <>
              <QrCode size={34} />
              <p>{payload === null ? hint : 'Isinya terlalu panjang untuk satu kode QR'}</p>
            </>
          )}
        </div>

        <button type="button" className="kd-save-primary-btn" disabled={!picture} onClick={handleSave}>
          <Download size={16} />
          <span>Simpan Gambar</span>
        </button>
        <div className="cs-conv-actions">
          <button type="button" className="cs-btn cs-btn-secondary" disabled={!picture} onClick={handleShare}>
            <Share2 size={15} />
            <span>Bagikan</span>
          </button>
        </div>
      </div>
    </div>
  );
}
