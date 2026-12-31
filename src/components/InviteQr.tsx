import { useMemo } from 'react';
import { Download, Share2 } from 'lucide-react';
import { saveDownloadedBlob, shareFileBlob } from '../utils/fileDownload';
import { drawQr } from '../utils/qrCode';
import { REFERRAL_DAYS, buildDownloadLink } from '../utils/referral';

const WIDTH = 1080;
const HEIGHT = 1440;
const QR_SIDE = 640;
const FONT = "'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif";

/** A poster that can be printed or sent: the QR code with the affiliate's own code below it */
function drawPoster(code: string): HTMLCanvasElement | null {
  const qr = drawQr(buildDownloadLink(code));
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!qr || !ctx) return null;

  const blue = ctx.createLinearGradient(WIDTH, 0, 0, HEIGHT);
  blue.addColorStop(0, '#3b8bff');
  blue.addColorStop(0.45, '#1967ff');
  blue.addColorStop(1, '#0b34b4');
  ctx.fillStyle = blue;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const write = (text: string, y: number, size: number, weight: number) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillText(text, WIDTH / 2, y);
  };
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  write('KlikDo', 190, 120, 800);
  write('Scan dokumen rapi langsung dari HP', 260, 40, 500);

  const card = QR_SIDE + 100;
  const left = (WIDTH - card) / 2;
  const top = 330;
  const round = 60;
  ctx.beginPath();
  ctx.moveTo(left + round, top);
  ctx.arcTo(left + card, top, left + card, top + card, round);
  ctx.arcTo(left + card, top + card, left, top + card, round);
  ctx.arcTo(left, top + card, left, top, round);
  ctx.arcTo(left, top, left + card, top, round);
  ctx.fill();
  ctx.drawImage(qr, (WIDTH - QR_SIDE) / 2, top + 50, QR_SIDE, QR_SIDE);

  write('Scan untuk unduh KlikDo', 1175, 56, 800);
  write(`Akun baru dapat ${REFERRAL_DAYS} hari Pro gratis`, 1245, 40, 500);
  write(`Kode ajakan: ${code}`, 1340, 48, 800);
  return canvas;
}

export function InviteQr({ code, onNotify }: { code: string; onNotify: (msg: string) => void }) {
  const poster = useMemo(() => {
    const canvas = drawPoster(code);
    return canvas && { canvas, url: canvas.toDataURL('image/png') };
  }, [code]);
  if (!poster) return null;

  const fileName = `KlikDo_QR-Affiliate_${code}.png`;
  const withPng = (use: (blob: Blob) => Promise<void> | void) =>
    poster.canvas.toBlob((blob) => {
      if (blob) void use(blob);
      else onNotify('Gagal membuat gambar QR.');
    }, 'image/png');

  return (
    <div className="kd-invite-qr">
      <img src={poster.url} alt={`QR affiliate dengan kode ajakan ${code}`} width={WIDTH} height={HEIGHT} />
      <div className="kd-invite-actions">
        <button
          type="button"
          className="kd-btn cs-btn-secondary"
          onClick={() =>
            withPng((blob) => {
              saveDownloadedBlob(blob, fileName);
              onNotify('Gambar QR tersimpan');
            })
          }
        >
          <Download size={17} />
          <span>Simpan QR</span>
        </button>
        <button
          type="button"
          className="kd-btn cs-btn-secondary"
          onClick={() =>
            withPng(async (blob) => {
              const text = `Scan untuk unduh KlikDo: ${buildDownloadLink(code)}`;
              const status = await shareFileBlob(blob, fileName, 'QR KlikDo', text);
              if (status === 'downloaded') {
                onNotify('Perangkat ini tidak bisa berbagi langsung, jadi gambar diunduh.');
              }
            })
          }
        >
          <Share2 size={17} />
          <span>Bagikan QR</span>
        </button>
      </div>
    </div>
  );
}
