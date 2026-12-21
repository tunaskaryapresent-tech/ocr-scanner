/**
 * Generates a realistic Indonesian receipt/note image in-memory via Canvas
 * so users can test OCR immediately with zero external image downloads.
 */
export function createSampleDocumentDataUrl(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 920;
  canvas.height = 680;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Paper background
  ctx.fillStyle = '#faf8f3';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle paper border
  ctx.strokeStyle = '#d6d3cd';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

  // Header
  ctx.fillStyle = '#111827';
  ctx.font = '700 34px "Segoe UI", Arial, sans-serif';
  ctx.fillText('NOTA PEMBAYARAN - KOPI NUSANTARA', 64, 96);

  ctx.fillStyle = '#374151';
  ctx.font = '400 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Jl. Sudirman No. 48, Jakarta Pusat | Telp: (021) 555-0192', 64, 134);

  // Divider
  ctx.strokeStyle = '#9ca3af';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(64, 160);
  ctx.lineTo(856, 160);
  ctx.stroke();

  // Metadata
  ctx.fillStyle = '#111827';
  ctx.font = '600 23px "Consolas", "Courier New", monospace';
  ctx.fillText('No. Transaksi : INV-2026-0841', 64, 206);
  ctx.fillText('Tanggal       : 21 Desember 2026, 15:30 WIB', 64, 242);
  ctx.fillText('Kasir         : Rina Kartika', 64, 278);

  // Divider
  ctx.beginPath();
  ctx.moveTo(64, 304);
  ctx.lineTo(856, 304);
  ctx.stroke();

  // Line items
  ctx.font = '500 24px "Consolas", "Courier New", monospace';
  const rows = [
    ['1. Es Kopi Susu Gula Aren (2x)', 'Rp 48.000'],
    ['2. Croissant Mentega Hangat (1x)', 'Rp 26.000'],
    ['3. Teh Tarik Dingin (1x)', 'Rp 22.000'],
  ];

  let y = 354;
  for (const [item, price] of rows) {
    ctx.fillText(item, 64, y);
    ctx.fillText(price, 690, y);
    y += 46;
  }

  // Divider
  ctx.beginPath();
  ctx.moveTo(64, 496);
  ctx.lineTo(856, 496);
  ctx.stroke();

  // Total
  ctx.font = '700 28px "Consolas", "Courier New", monospace';
  ctx.fillText('TOTAL BAYAR', 64, 546);
  ctx.fillText('Rp 96.000', 670, 546);

  // Footer
  ctx.fillStyle = '#4b5563';
  ctx.font = '400 21px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Terima kasih atas kunjungan Anda. Simpan struk ini sebagai bukti pembayaran.', 64, 612);

  return canvas.toDataURL('image/png');
}
