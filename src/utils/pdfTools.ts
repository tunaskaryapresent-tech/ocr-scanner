import { detectDocumentQuad, loadImageFromSource, renderDocumentCanvas } from './documentScanner';
import { saveDownloadedBlob } from './fileDownload';

function triggerDownload(blob: Blob, filename: string): void {
  saveDownloadedBlob(blob, filename);
}

function sanitizeWinAnsi(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Gagal mengonversi gambar.'));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      'image/jpeg',
      quality,
    );
  });
}

/** Merges 2 or more PDF files into a single PDF document cleanly in-browser. */
export async function mergePdfFiles(files: File[], outputName: string): Promise<number> {
  const { PDFDocument } = await import('pdf-lib');
  const merged = await PDFDocument.create();
  merged.setCreator('KlikDo');

  for (const file of files) {
    const bytes = await file.arrayBuffer();
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const copied = await merged.copyPages(src, src.getPageIndices());
    copied.forEach((p) => merged.addPage(p));
  }

  const outBytes = await merged.save({ useObjectStreams: true });
  const safeName = (outputName.trim() || 'KlikDo_Gabungan').replace(/\.pdf$/i, '');
  triggerDownload(
    new Blob([outBytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
    `${safeName}.pdf`,
  );
  return outBytes.byteLength;
}

/**
 * Compresses any uploaded PDF by re-rendering pages cleanly at controlled DPI & JPEG quality.
 * Returns `{ originalBytes, compressedBytes }`.
 */
export async function compressPdfFile(
  file: File,
  level: 'light' | 'medium' | 'high',
  onProgress: (pct: number) => void,
): Promise<{ originalBytes: number; compressedBytes: number }> {
  const [{ PDFDocument }, pdfjsLib, workerMod] = await Promise.all([
    import('pdf-lib'),
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
  const preset =
    level === 'light'
      ? { scale: 1.15, quality: 0.52 }
      : level === 'medium'
        ? { scale: 1.45, quality: 0.72 }
        : { scale: 1.85, quality: 0.86 };

  const buf = await file.arrayBuffer();
  const srcPdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
  const outPdf = await PDFDocument.create();
  outPdf.setCreator('KlikDo');

  const total = srcPdf.numPages;
  for (let i = 1; i <= total; i++) {
    onProgress(Math.round(((i - 1) / total) * 90) + 5);
    const page = await srcPdf.getPage(i);
    const vp = page.getViewport({ scale: preset.scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;

    const jpgBytes = await canvasToJpegBytes(canvas, preset.quality);
    const embedded = await outPdf.embedJpg(jpgBytes);
    const origVp = page.getViewport({ scale: 1 });
    const outPage = outPdf.addPage([origVp.width, origVp.height]);
    outPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: origVp.width,
      height: origVp.height,
    });
  }

  onProgress(98);
  const outBytes = await outPdf.save({ useObjectStreams: true });
  const safeName = file.name.replace(/\.pdf$/i, '') + '_kompres.pdf';
  triggerDownload(new Blob([outBytes.buffer as ArrayBuffer], { type: 'application/pdf' }), safeName);
  onProgress(100);

  return { originalBytes: file.size, compressedBytes: outBytes.byteLength };
}

/**
 * Adds a repeating diagonal security watermark across every page of a PDF file.
 */
export async function addWatermarkToPdf(
  file: File,
  watermarkText: string,
  opacity = 0.24,
): Promise<void> {
  const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib');
  const buf = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(buf, { ignoreEncryption: true });
  const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const safeText = sanitizeWinAnsi(watermarkText.trim() || 'DOKUMEN VERIFIKASI');

  for (const page of pdfDoc.getPages()) {
    const { width, height } = page.getSize();
    const fontSize = Math.max(16, Math.min(34, Math.round(width / 18)));
    const textW = font.widthOfTextAtSize(safeText, fontSize);

    // Draw clean diagonal watermark across center + upper/lower thirds
    const yPositions = [height * 0.22, height * 0.5, height * 0.78];
    for (const yPos of yPositions) {
      page.drawText(safeText, {
        x: Math.max(24, (width - textW * 0.78) * 0.5),
        y: yPos,
        size: fontSize,
        font,
        color: rgb(0.1, 0.28, 0.65),
        opacity,
        rotate: degrees(32),
      });
    }
  }

  const outBytes = await pdfDoc.save({ useObjectStreams: true });
  const safeName = file.name.replace(/\.pdf$/i, '') + '_watermark.pdf';
  triggerDownload(new Blob([outBytes.buffer as ArrayBuffer], { type: 'application/pdf' }), safeName);
}

/**
 * Auto-crops Front & Back ID Card / e-KTP photos and arranges them cleanly on a single A4 page
 * with optional protective diagonal watermark, exporting to A4 PDF or A4 JPG.
 */
export async function exportIdCardA4Sheet(
  frontFile: File,
  backFile: File | null,
  options: {
    format: 'pdf' | 'jpg';
    watermarkText: string;
    fileName: string;
  },
): Promise<void> {
  const processCard = async (file: File): Promise<HTMLCanvasElement> => {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImageFromSource(url);
      const detected = detectDocumentQuad(img, 0);
      return renderDocumentCanvas(
        img,
        {
          filter: 'magic',
          contrast: 0,
          sharpness: 32,
          rotation: 0,
          quad: detected.quad,
        },
        1600,
      );
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const frontCanvas = await processCard(frontFile);
  const backCanvas = backFile ? await processCard(backFile) : null;

  // Build clean 1240x1754 (150 DPI A4) sheet
  const sheet = document.createElement('canvas');
  sheet.width = 1240;
  sheet.height = 1754;
  const ctx = sheet.getContext('2d');
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  // Standard ID card (85.6mm x 54mm) scaled nicely for A4 readability
  const targetW = 760;
  const drawCard = (card: HTMLCanvasElement, centerY: number) => {
    const aspect = card.height / Math.max(1, card.width);
    const drawW = targetW;
    const drawH = Math.min(540, Math.round(drawW * aspect));
    const x = Math.round((sheet.width - drawW) * 0.5);
    const y = Math.round(centerY - drawH * 0.5);

    ctx.save();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.drawImage(card, x, y, drawW, drawH);
    ctx.strokeRect(x, y, drawW, drawH);
    ctx.restore();
  };

  if (backCanvas) {
    drawCard(frontCanvas, 560);
    drawCard(backCanvas, 1180);
  } else {
    drawCard(frontCanvas, 780);
  }

  // Optional protective watermark over KTP sheet
  if (options.watermarkText.trim()) {
    ctx.save();
    ctx.translate(sheet.width * 0.5, sheet.height * 0.5);
    ctx.rotate((-28 * Math.PI) / 180);
    ctx.fillStyle = 'rgba(25, 103, 255, 0.24)';
    ctx.font = '700 42px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(options.watermarkText.trim(), 0, -260);
    ctx.fillText(options.watermarkText.trim(), 0, 260);
    ctx.restore();
  }

  const jpgBytes = await canvasToJpegBytes(sheet, 0.92);
  const safeName = (options.fileName.trim() || 'Scan_KTP_A4').replace(/\.(pdf|jpg)$/i, '');

  if (options.format === 'jpg') {
    triggerDownload(
      new Blob([jpgBytes.buffer as ArrayBuffer], { type: 'image/jpeg' }),
      `${safeName}.jpg`,
    );
    return;
  }

  const { PDFDocument } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(safeName);
  pdfDoc.setCreator('KlikDo');
  const embedded = await pdfDoc.embedJpg(jpgBytes);
  const page = pdfDoc.addPage([595.28, 841.89]);
  page.drawImage(embedded, { x: 0, y: 0, width: 595.28, height: 841.89 });
  const pdfBytes = await pdfDoc.save();
  triggerDownload(
    new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
    `${safeName}.pdf`,
  );
}
