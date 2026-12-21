/**
 * Generates a realistic tilted official Indonesian letter ("Surat Keterangan") with Kop Surat,
 * emblem logo, double divider rule, centered title, key-value fields, and right-aligned signature
 * so users can immediately test Auto-Crop + Putih Bersih + Layout-Aware OCR -> Word/PDF!
 */
export function createSampleDocumentDataUrl(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1120;
  canvas.height = 960;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Dark walnut desk
  const desk = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  desk.addColorStop(0, '#2b221d');
  desk.addColorStop(0.55, '#3d2f27');
  desk.addColorStop(1, '#1d1713');
  ctx.fillStyle = desk;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(560, 480);
  ctx.rotate(-0.038);

  const pw = 800;
  const ph = 780;
  const px = -pw / 2;
  const py = -ph / 2;

  ctx.shadowColor = 'rgba(0,0,0,0.52)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetX = 10;
  ctx.shadowOffsetY = 14;

  const paper = ctx.createLinearGradient(px, py, px + pw, py + ph);
  paper.addColorStop(0, '#faf8f2');
  paper.addColorStop(0.7, '#efeae0');
  paper.addColorStop(1, '#dad2c4');
  ctx.fillStyle = paper;
  ctx.fillRect(px, py, pw, ph);
  ctx.shadowColor = 'transparent';

  // Kop Surat emblem on left
  ctx.save();
  ctx.translate(px + 92, py + 86);
  ctx.fillStyle = '#1967ff';
  ctx.beginPath();
  ctx.arc(0, 0, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 18, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Kop Surat centered text
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
  ctx.fillText('PT TUNAS KARYA NUSANTARA', px + pw * 0.54, py + 72);
  ctx.font = '700 18px "Segoe UI", Arial, sans-serif';
  ctx.fillText('DIVISI ADMINISTRASI & OPERASIONAL', px + pw * 0.54, py + 100);
  ctx.fillStyle = '#334155';
  ctx.font = '400 15px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Jl. Jenderal Sudirman No. 48, Jakarta Pusat | Telp (021) 555-0192', px + pw * 0.54, py + 124);

  // Double horizontal Kop Surat line
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(px + 48, py + 144);
  ctx.lineTo(px + pw - 48, py + 144);
  ctx.stroke();
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(px + 48, py + 151);
  ctx.lineTo(px + pw - 48, py + 151);
  ctx.stroke();

  // Centered Document Title
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
  ctx.fillText('SURAT KETERANGAN', px + pw * 0.5, py + 206);
  ctx.font = '400 16px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Nomor: 048/SK-TKN/XII/2026', px + pw * 0.5, py + 232);

  // Body & Key-Value Table
  ctx.textAlign = 'left';
  ctx.font = '400 18px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Yang bertanda tangan di bawah ini menerangkan bahwa:', px + 56, py + 286);

  ctx.font = '500 18px "Consolas", "Courier New", monospace';
  ctx.fillText('Nama Lengkap   : Rina Kartika Putri', px + 76, py + 336);
  ctx.fillText('Jabatan        : Staf Keuangan & Umum', px + 76, py + 372);
  ctx.fillText('Unit Kerja     : Kantor Pusat Jakarta', px + 76, py + 408);
  ctx.fillText('Status         : Karyawan Tetap Aktif', px + 76, py + 444);

  ctx.font = '400 18px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Demikian surat keterangan ini dibuat dengan sebenarnya untuk', px + 56, py + 506);
  ctx.fillText('dipergunakan sebagaimana mestinya.', px + 56, py + 536);

  // Right-aligned Date & Signature Block
  ctx.textAlign = 'left';
  ctx.font = '400 18px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Jakarta, 21 Desember 2026', px + pw - 275, py + 608);
  ctx.fillText('Kepala Bagian Umum,', px + pw - 275, py + 636);
  ctx.font = '700 18px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Budi Santoso, S.E.', px + pw - 275, py + 724);

  ctx.restore();
  return canvas.toDataURL('image/jpeg', 0.93);
}
