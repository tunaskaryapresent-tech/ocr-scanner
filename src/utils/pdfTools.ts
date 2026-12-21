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

/** Parses human-friendly 1-based page expressions like "1-3, 5, 8-10" into 0-based unique indices. */
export function parsePageRangeExpression(expr: string, totalPages: number): number[] {
  const result: number[] = [];
  const seen = new Set<number>();
  const tokens = expr
    .split(/[,;\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    if (token.includes('-')) {
      const [aRaw, bRaw] = token.split('-');
      const a = Math.max(1, Math.min(totalPages, parseInt(aRaw, 10)));
      const b = Math.max(1, Math.min(totalPages, parseInt(bRaw, 10)));
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      const step = a <= b ? 1 : -1;
      for (let p = a; step > 0 ? p <= b : p >= b; p += step) {
        const idx = p - 1;
        if (!seen.has(idx)) {
          seen.add(idx);
          result.push(idx);
        }
      }
    } else {
      const p = parseInt(token, 10);
      if (Number.isFinite(p) && p >= 1 && p <= totalPages) {
        const idx = p - 1;
        if (!seen.has(idx)) {
          seen.add(idx);
          result.push(idx);
        }
      }
    }
  }
  return result;
}

/** Reads total page count of any uploaded PDF quickly in-browser. */
export async function getPdfPageCount(file: File): Promise<number> {
  const { PDFDocument } = await import('pdf-lib');
  const bytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return doc.getPageCount();
}

/** Merges 2 or more PDF files into a single PDF document cleanly in-browser. */
export async function mergePdfFiles(
  files: File[],
  outputName: string,
): Promise<{ byteLength: number; pageCount: number }> {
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
  return { byteLength: outBytes.byteLength, pageCount: merged.getPageCount() };
}

/** Extracts selected pages (e.g. "1-3, 5") from a PDF into a clean new PDF. */
export async function splitPdfPages(
  file: File,
  rangeExpr: string,
  outputName: string,
): Promise<{ byteLength: number; pageCount: number }> {
  const { PDFDocument } = await import('pdf-lib');
  const bytes = await file.arrayBuffer();
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const total = src.getPageCount();
  const indices = parsePageRangeExpression(rangeExpr, total);

  if (indices.length === 0) {
    throw new Error(`Rentang halaman tidak valid. Dokumen memiliki ${total} halaman (contoh: 1-3, 5).`);
  }

  const outPdf = await PDFDocument.create();
  outPdf.setCreator('KlikDo');
  const copied = await outPdf.copyPages(src, indices);
  copied.forEach((p) => outPdf.addPage(p));

  const outBytes = await outPdf.save({ useObjectStreams: true });
  const safeName =
    (outputName.trim() || `${file.name.replace(/\.pdf$/i, '')}_pisah`).replace(/\.pdf$/i, '');
  triggerDownload(
    new Blob([outBytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
    `${safeName}.pdf`,
  );
  return { byteLength: outBytes.byteLength, pageCount: indices.length };
}

/** Rotates all pages and/or removes unwanted pages from a PDF. */
export async function organizePdfPages(
  file: File,
  options: { rotateDeg: 0 | 90 | 180 | 270; removeExpr: string; outputName: string },
): Promise<{ byteLength: number; pageCount: number }> {
  const { PDFDocument, degrees } = await import('pdf-lib');
  const bytes = await file.arrayBuffer();
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const total = src.getPageCount();

  const removeSet = new Set(parsePageRangeExpression(options.removeExpr, total));
  const keepIndices = src.getPageIndices().filter((i) => !removeSet.has(i));
  if (keepIndices.length === 0) {
    throw new Error('Minimal 1 halaman harus tersisa pada dokumen PDF.');
  }

  const outPdf = await PDFDocument.create();
  outPdf.setCreator('KlikDo');
  const copied = await outPdf.copyPages(src, keepIndices);
  copied.forEach((p) => {
    if (options.rotateDeg !== 0) {
      const curr = p.getRotation().angle;
      p.setRotation(degrees((curr + options.rotateDeg) % 360));
    }
    outPdf.addPage(p);
  });

  const outBytes = await outPdf.save({ useObjectStreams: true });
  const safeName =
    (options.outputName.trim() || `${file.name.replace(/\.pdf$/i, '')}_rapi`).replace(/\.pdf$/i, '');
  triggerDownload(
    new Blob([outBytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
    `${safeName}.pdf`,
  );
  return { byteLength: outBytes.byteLength, pageCount: keepIndices.length };
}

/**
 * Compresses any uploaded PDF by re-rendering pages cleanly at controlled DPI & JPEG quality.
 */
export async function compressPdfFile(
  file: File,
  level: 'light' | 'medium' | 'high',
  onProgress: (pct: number) => void,
): Promise<{ originalBytes: number; compressedBytes: number; pageCount: number }> {
  const [{ PDFDocument }, pdfjsLib, workerMod] = await Promise.all([
    import('pdf-lib'),
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
  const preset =
    level === 'light'
      ? { scale: 1.1, quality: 0.48 }
      : level === 'medium'
        ? { scale: 1.45, quality: 0.7 }
        : { scale: 1.85, quality: 0.85 };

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

  return { originalBytes: file.size, compressedBytes: outBytes.byteLength, pageCount: total };
}

export type WatermarkColor = 'blue' | 'red' | 'gray';
export type WatermarkPosition = 'diagonal' | 'center' | 'footer';

/**
 * Adds a customizable protective watermark across every page of a PDF file.
 */
export async function addWatermarkToPdf(
  file: File,
  watermarkText: string,
  options: { opacity?: number; color?: WatermarkColor; position?: WatermarkPosition } = {},
): Promise<void> {
  const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib');
  const buf = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(buf, { ignoreEncryption: true });
  const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const safeText = sanitizeWinAnsi(watermarkText.trim() || 'DOKUMEN VERIFIKASI');
  const opacity = options.opacity ?? 0.24;
  const position = options.position ?? 'diagonal';
  const color =
    options.color === 'red'
      ? rgb(0.82, 0.14, 0.18)
      : options.color === 'gray'
        ? rgb(0.28, 0.33, 0.41)
        : rgb(0.1, 0.35, 0.85);

  for (const page of pdfDoc.getPages()) {
    const { width, height } = page.getSize();
    if (position === 'footer') {
      const size = 10;
      const textW = font.widthOfTextAtSize(safeText, size);
      page.drawText(safeText, {
        x: Math.max(20, (width - textW) * 0.5),
        y: 18,
        size,
        font,
        color,
        opacity: Math.min(0.9, opacity + 0.35),
      });
    } else if (position === 'center') {
      const fontSize = Math.max(18, Math.min(38, Math.round(width / 16)));
      const textW = font.widthOfTextAtSize(safeText, fontSize);
      page.drawText(safeText, {
        x: Math.max(24, (width - textW * 0.82) * 0.5),
        y: height * 0.46,
        size: fontSize,
        font,
        color,
        opacity,
        rotate: degrees(32),
      });
    } else {
      const fontSize = Math.max(16, Math.min(34, Math.round(width / 18)));
      const textW = font.widthOfTextAtSize(safeText, fontSize);
      const yPositions = [height * 0.22, height * 0.5, height * 0.78];
      for (const yPos of yPositions) {
        page.drawText(safeText, {
          x: Math.max(24, (width - textW * 0.78) * 0.5),
          y: yPos,
          size: fontSize,
          font,
          color,
          opacity,
          rotate: degrees(32),
        });
      }
    }
  }

  const outBytes = await pdfDoc.save({ useObjectStreams: true });
  const safeName = file.name.replace(/\.pdf$/i, '') + '_watermark.pdf';
  triggerDownload(new Blob([outBytes.buffer as ArrayBuffer], { type: 'application/pdf' }), safeName);
}
