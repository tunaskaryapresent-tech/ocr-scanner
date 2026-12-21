/**
 * Generates a realistic photographed paper document sitting slightly tilted on a dark desk
 * with soft uneven lighting shadow so users can immediately see Auto-Crop + Perspective Flatten + Magic Clear in action.
 */
export function createSampleDocumentDataUrl(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1100;
  canvas.height = 860;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Dark walnut desk surface
  const deskGrad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  deskGrad.addColorStop(0, '#2a221d');
  deskGrad.addColorStop(0.5, '#3b2e26');
  deskGrad.addColorStop(1, '#1e1814');
  ctx.fillStyle = deskGrad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Draw slightly tilted paper sheet in the center
  ctx.save();
  ctx.translate(550, 430);
  ctx.rotate(-0.045);

  const pw = 800;
  const ph = 640;
  const px = -pw / 2;
  const py = -ph / 2;

  // Drop shadow beneath paper
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetX = 10;
  ctx.shadowOffsetY = 16;

  // Paper with warm uneven camera lighting gradient
  const paperGrad = ctx.createLinearGradient(px, py, px + pw, py + ph);
  paperGrad.addColorStop(0, '#f7f4ec');
  paperGrad.addColorStop(0.65, '#ece6d9');
  paperGrad.addColorStop(1, '#d3cbbd');
  ctx.fillStyle = paperGrad;
  ctx.fillRect(px, py, pw, ph);

  ctx.shadowColor = 'transparent';

  // Header accent bar
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 30px "Segoe UI", Arial, sans-serif';
  ctx.fillText('NOTA PEMBAYARAN - KOPI NUSANTARA', px + 48, py + 76);

  ctx.fillStyle = '#334155';
  ctx.font = '400 19px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Jl. Sudirman No. 48, Jakarta Pusat | Telp: (021) 555-0192', px + 48, py + 110);

  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(px + 48, py + 134);
  ctx.lineTo(px + pw - 48, py + 134);
  ctx.stroke();

  ctx.fillStyle = '#111827';
  ctx.font = '600 20px "Consolas", "Courier New", monospace';
  ctx.fillText('No. Transaksi : INV-2026-0841', px + 48, py + 178);
  ctx.fillText('Tanggal       : 21 Desember 2026, 15:30 WIB', px + 48, py + 212);
  ctx.fillText('Kasir         : Rina Kartika', px + 48, py + 246);

  ctx.beginPath();
  ctx.moveTo(px + 48, py + 272);
  ctx.lineTo(px + pw - 48, py + 272);
  ctx.stroke();

  ctx.font = '500 21px "Consolas", "Courier New", monospace';
  const rows = [
    ['1. Es Kopi Susu Gula Aren (2x)', 'Rp 48.000'],
    ['2. Croissant Mentega Hangat (1x)', 'Rp 26.000'],
    ['3. Teh Tarik Dingin (1x)', 'Rp 22.000'],
  ];

  let y = py + 320;
  for (const [item, price] of rows) {
    ctx.fillText(item, px + 48, y);
    ctx.fillText(price, px + pw - 195, y);
    y += 44;
  }

  ctx.beginPath();
  ctx.moveTo(px + 48, py + 458);
  ctx.lineTo(px + pw - 48, py + 458);
  ctx.stroke();

  ctx.font = '700 25px "Consolas", "Courier New", monospace';
  ctx.fillText('TOTAL BAYAR', px + 48, py + 506);
  ctx.fillText('Rp 96.000', px + pw - 210, py + 506);

  // Subtle colored "LUNAS" stamp to showcase color preservation in Magic Clear
  ctx.save();
  ctx.translate(px + pw - 140, py + 565);
  ctx.rotate(-0.14);
  ctx.strokeStyle = '#059669';
  ctx.lineWidth = 3;
  ctx.strokeRect(-65, -24, 130, 44);
  ctx.fillStyle = '#059669';
  ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText('LUNAS', -36, 6);
  ctx.restore();

  ctx.fillStyle = '#334155';
  ctx.font = '400 18px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Terima kasih atas kunjungan Anda. Simpan struk ini sebagai bukti.', px + 48, py + 585);

  ctx.restore();
  return canvas.toDataURL('image/jpeg', 0.92);
}
