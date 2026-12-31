import type { PDFDocument } from 'pdf-lib';
import type { PDFPageProxy } from 'pdfjs-dist';
import { FULL_QUAD } from '../types/ocr';
import { flattenTransparentImage, loadImageFromSource, renderDocumentCanvas } from './documentScanner';
import { saveDownloadedBlob } from './fileDownload';
import { encryptPdfBytes } from './pdfEncryptor';
import { loadEditablePdf, openPdfForReading } from './pdfFile';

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
    .replace(/\s*[-\u2013]\s*/g, '-')
    .split(/[,;\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    if (token.includes('-')) {
      const [aRaw, bRaw] = token.split('-');
      const from = parseInt(aRaw, 10);
      const to = parseInt(bRaw, 10);
      if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
      // "7-9" of a 5-page file selects nothing, not page 5
      if (Math.min(from, to) > totalPages || Math.max(from, to) < 1) continue;
      const a = Math.max(1, Math.min(totalPages, from));
      const b = Math.max(1, Math.min(totalPages, to));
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
    const src = await loadEditablePdf(file);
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
  const src = await loadEditablePdf(file);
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
  const src = await loadEditablePdf(file);
  const total = src.getPageCount();

  const removeSet = new Set(parsePageRangeExpression(options.removeExpr, total));
  if (options.removeExpr.trim() && removeSet.size === 0) {
    throw new Error(`Halaman yang dihapus tidak ada. Dokumen memiliki ${total} halaman (contoh: 2, 4).`);
  }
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

export type CompressPreset = 'light' | 'medium' | 'high' | 'target200' | 'target500' | 'target1000';

const TARGET_BYTES: Partial<Record<CompressPreset, number>> = {
  target200: 198 * 1024,
  target500: 495 * 1024,
  target1000: 990 * 1024,
};

/** Rewrites the PDF without touching its content; null when the file cannot be rewritten. */
async function repackPdf(file: File): Promise<Uint8Array | null> {
  try {
    const doc = await loadEditablePdf(file);
    return await doc.save({ useObjectStreams: true });
  } catch {
    return null;
  }
}

/**
 * Compresses a PDF by re-rendering pages at a controlled DPI & JPEG quality, for file-size caps
 * such as <200KB on CPNS, PPPK & job portals. Text PDFs are often smaller than their pictures, so
 * the original content is kept whenever that gives the smaller file or already meets the cap.
 */
export async function compressPdfFile(
  file: File,
  level: CompressPreset,
  onProgress: (pct: number) => void,
  outputName?: string,
): Promise<{
  originalBytes: number;
  compressedBytes: number;
  pageCount: number;
  reachedTarget: boolean;
}> {
  const { PDFDocument } = await import('pdf-lib');
  const srcPdf = await openPdfForReading(file);
  const total = srcPdf.numPages;

  const renderWithSettings = async (
    scale: number,
    quality: number,
    basePct: number,
    spanPct: number,
  ): Promise<Uint8Array> => {
    const outPdf = await PDFDocument.create();
    outPdf.setCreator('KlikDo');

    for (let i = 1; i <= total; i++) {
      onProgress(Math.min(96, Math.round(basePct + ((i - 1) / total) * spanPct)));
      const page = await srcPdf.getPage(i);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Perangkat tidak dapat menggambar halaman PDF.');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;

      const jpgBytes = await canvasToJpegBytes(canvas, quality);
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

    return outPdf.save({ useObjectStreams: true });
  };

  const original = new Uint8Array(await file.arrayBuffer());
  const repacked = await repackPdf(file);
  const smaller = (a: Uint8Array, b: Uint8Array) => (b.byteLength < a.byteLength ? b : a);
  let outBytes = repacked ? smaller(original, repacked) : original;

  const limit = TARGET_BYTES[level];
  if (limit) {
    const attempts: [number, number][] = [
      [1.3, 0.65],
      [1.05, 0.48],
      [0.85, 0.36],
      [0.7, 0.26],
      [0.58, 0.18],
      [0.46, 0.12],
    ];
    const span = 90 / attempts.length;
    for (let a = 0; a < attempts.length && outBytes.byteLength > limit; a++) {
      const attempt = await renderWithSettings(...attempts[a], 5 + a * span, span);
      outBytes = smaller(outBytes, attempt);
    }
  } else {
    const preset =
      level === 'light'
        ? { scale: 1.1, quality: 0.48 }
        : level === 'medium'
          ? { scale: 1.45, quality: 0.7 }
          : { scale: 1.85, quality: 0.85 };
    outBytes = smaller(outBytes, await renderWithSettings(preset.scale, preset.quality, 5, 90));
  }

  onProgress(98);
  const customBase = (outputName || '').trim().replace(/\.pdf$/i, '');
  const safeName = `${customBase || `${file.name.replace(/\.pdf$/i, '')}_kompres`}.pdf`;
  triggerDownload(new Blob([outBytes as BlobPart], { type: 'application/pdf' }), safeName);
  onProgress(100);

  return {
    originalBytes: file.size,
    compressedBytes: outBytes.byteLength,
    pageCount: total,
    reachedTarget: !limit || outBytes.byteLength <= limit,
  };
}

/**
 * Encrypts a PDF file with a standard RC4-128 user password.
 */
export async function protectPdfWithPassword(
  file: File,
  password: string,
  outputName?: string,
): Promise<number> {
  await loadEditablePdf(file);
  const buf = new Uint8Array(await file.arrayBuffer());
  const encrypted = await encryptPdfBytes(buf, password);
  const customBase = (outputName || '').trim().replace(/\.pdf$/i, '');
  const safeName = `${customBase || `${file.name.replace(/\.pdf$/i, '')}_terkunci`}.pdf`;
  triggerDownload(
    new Blob([encrypted.buffer as ArrayBuffer], { type: 'application/pdf' }),
    safeName,
  );
  return encrypted.byteLength;
}

async function renderPageToJpeg(page: PDFPageProxy, scale: number): Promise<Uint8Array> {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Perangkat tidak dapat menggambar halaman PDF.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  return canvasToJpegBytes(canvas, 0.92);
}

/** 300 dpi, the usual setting of a scanner */
const SCAN_SCALE = 300 / 72;
const MAX_SCAN_SIDE = 3600;

/** Turns a scanned PDF back into page pictures, so that it can be edited like any other scan */
export async function pdfToPageImages(
  file: File,
  onPage?: (page: number, total: number) => void,
): Promise<File[]> {
  const pdf = await openPdfForReading(file);
  const baseName = file.name.replace(/\.pdf$/i, '');
  const images: File[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    onPage?.(i, pdf.numPages);
    const page = await pdf.getPage(i);
    const { width, height } = page.getViewport({ scale: 1 });
    const jpeg = await renderPageToJpeg(page, Math.min(SCAN_SCALE, MAX_SCAN_SIDE / Math.max(width, height)));
    images.push(new File([jpeg.buffer as ArrayBuffer], `${baseName}_${i}.jpg`, { type: 'image/jpeg' }));
  }
  return images;
}

/** Replaces every PDF among the files by pictures of its pages. One unreadable PDF does not stop the others. */
export async function expandPdfFiles(
  files: File[],
  onFailed: (file: File) => void,
  onPage?: (file: File, page: number, total: number) => void,
): Promise<File[]> {
  const pages: File[] = [];
  for (const file of files) {
    if (!isPdf(file)) {
      pages.push(file);
      continue;
    }
    try {
      pages.push(...(await pdfToPageImages(file, (page, total) => onPage?.(file, page, total))));
    } catch (err) {
      console.error('[klikdo-pdf] PDF failed:', err);
      onFailed(file);
    }
  }
  return pages;
}

export function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

/**
 * Renders every page of a PDF file to high-clarity JPG images and downloads them.
 */
export async function convertPdfToJpgImages(
  file: File,
  onProgress: (pct: number) => void,
  outputName?: string,
): Promise<number> {
  const srcPdf = await openPdfForReading(file);
  const total = srcPdf.numPages;
  const baseName = (outputName || '').trim().replace(/\.(pdf|jpg|jpeg)$/i, '') || file.name.replace(/\.pdf$/i, '');

  for (let i = 1; i <= total; i++) {
    onProgress(Math.round(((i - 1) / total) * 95) + 3);
    const jpgBytes = await renderPageToJpeg(await srcPdf.getPage(i), 2.0);
    const suffix = total > 1 ? `_hal-${i}` : '';
    triggerDownload(
      new Blob([jpgBytes.buffer as ArrayBuffer], { type: 'image/jpeg' }),
      `${baseName}${suffix}.jpg`,
    );
  }
  onProgress(100);
  return total;
}

/**
 * Converts multiple gallery photos into a single crisp A4 / F4 / Fit PDF document.
 */
export async function convertImagesToPdf(
  files: File[],
  options: {
    fileName: string;
    pageSize: 'a4' | 'f4' | 'fit';
    applyAiClean: boolean;
    addPageNumbers: boolean;
  },
  onProgress: (pct: number) => void,
): Promise<{ byteLength: number; pageCount: number }> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setCreator('KlikDo');
  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);

  for (let idx = 0; idx < files.length; idx++) {
    onProgress(Math.round((idx / files.length) * 90) + 5);
    const url = URL.createObjectURL(await flattenTransparentImage(files[idx]));
    try {
      const img = await loadImageFromSource(url);
      const canvas = await renderDocumentCanvas(
        img,
        {
          filter: options.applyAiClean ? 'ai_clean' : 'none',
          contrast: 0,
          sharpness: 30,
          rotation: 0,
          quad: FULL_QUAD,
        },
        1900,
      );
      const jpgBytes = await canvasToJpegBytes(canvas, 0.88);
      const embedded = await pdfDoc.embedJpg(jpgBytes);

      let pageW = 595.28;
      let pageH = 841.89;
      let drawX = 0;
      let drawY = 0;
      let drawW = pageW;
      let drawH = pageH;

      if (options.pageSize === 'fit') {
        pageW = 595.28;
        pageH = Math.max(200, (canvas.height / canvas.width) * pageW);
        drawW = pageW;
        drawH = pageH;
      } else {
        const isLandscape = canvas.width > canvas.height * 1.15;
        const baseW = options.pageSize === 'f4' ? 609.45 : 595.28;
        const baseH = options.pageSize === 'f4' ? 935.43 : 841.89;
        pageW = isLandscape ? baseH : baseW;
        pageH = isLandscape ? baseW : baseH;

        const mX = 18;
        const mTop = 18;
        const mBot = options.addPageNumbers ? 30 : 18;
        const scale = Math.min((pageW - mX * 2) / canvas.width, (pageH - mTop - mBot) / canvas.height);
        drawW = canvas.width * scale;
        drawH = canvas.height * scale;
        drawX = (pageW - drawW) / 2;
        drawY = mBot + (pageH - mTop - mBot - drawH) / 2;
      }

      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(embedded, { x: drawX, y: drawY, width: drawW, height: drawH });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  if (options.addPageNumbers) {
    const allPages = pdfDoc.getPages();
    allPages.forEach((p, i) => {
      const label = `Halaman ${i + 1} / ${allPages.length}`;
      const w = helvetica.widthOfTextAtSize(label, 9);
      p.drawText(label, {
        x: (p.getSize().width - w) / 2,
        y: 12,
        size: 9,
        font: helvetica,
        color: rgb(0.35, 0.4, 0.48),
      });
    });
  }

  onProgress(98);
  const outBytes = await pdfDoc.save({ useObjectStreams: true });
  const safeName = (options.fileName.trim() || 'KlikDo_Foto_PDF').replace(/\.pdf$/i, '');
  triggerDownload(
    new Blob([outBytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
    `${safeName}.pdf`,
  );
  onProgress(100);
  return { byteLength: outBytes.byteLength, pageCount: files.length };
}

export type WatermarkColor = 'blue' | 'red' | 'gray';
export type WatermarkPosition = 'diagonal' | 'center' | 'footer';

export interface WatermarkStyle {
  opacity?: number;
  color?: WatermarkColor;
  position?: WatermarkPosition;
}

/** Draws the watermark on every page of an open PDF. The preview and the saved file both use this. */
async function stampWatermark(
  pdfDoc: PDFDocument,
  watermarkText: string,
  options: WatermarkStyle,
): Promise<void> {
  const { StandardFonts, degrees, rgb } = await import('pdf-lib');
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
    const box = page.getCropBox();
    const turn = ((page.getRotation().angle % 360) + 360) % 360;
    const isSideways = turn === 90 || turn === 270;
    // Page size as the reader sees it
    const width = isSideways ? box.height : box.width;
    const height = isSideways ? box.width : box.height;

    /** Draws the text centered on a point of the visible page, whatever the page rotation is */
    const drawCentered = (
      centerX: number,
      centerY: number,
      maxSize: number,
      angle: number,
      textOpacity: number,
    ) => {
      const rad = (angle * Math.PI) / 180;
      const unitWidth = font.widthOfTextAtSize(safeText, 1);
      // Long text shrinks, so it never runs off the page
      const size = Math.min(
        maxSize,
        (width * 0.9) / (unitWidth * Math.cos(rad) + Math.sin(rad)),
      );
      const half = (unitWidth * size) / 2;
      const vx = centerX - half * Math.cos(rad) + size * 0.35 * Math.sin(rad);
      const vy = centerY - half * Math.sin(rad) - size * 0.35 * Math.cos(rad);
      const [x, y] =
        turn === 90
          ? [box.width - vy, vx]
          : turn === 180
            ? [box.width - vx, box.height - vy]
            : turn === 270
              ? [vy, box.height - vx]
              : [vx, vy];
      page.drawText(safeText, {
        x: box.x + x,
        y: box.y + y,
        size,
        font,
        color,
        opacity: textOpacity,
        rotate: degrees(angle + turn),
      });
    };

    if (position === 'footer') {
      drawCentered(width / 2, 22, 10, 0, Math.min(0.9, opacity + 0.35));
    } else if (position === 'center') {
      const size = Math.max(18, Math.min(38, Math.round(width / 16)));
      drawCentered(width / 2, height / 2, size, 32, opacity);
    } else {
      const size = Math.max(16, Math.min(34, Math.round(width / 18)));
      for (const y of [0.22, 0.5, 0.78]) drawCentered(width / 2, height * y, size, 32, opacity);
    }
  }
}

/**
 * Adds a customizable protective watermark across every page of a PDF file.
 */
export async function addWatermarkToPdf(
  file: File,
  watermarkText: string,
  options: WatermarkStyle & { outputName?: string } = {},
): Promise<void> {
  const pdfDoc = await loadEditablePdf(file);
  await stampWatermark(pdfDoc, watermarkText, options);

  const outBytes = await pdfDoc.save({ useObjectStreams: true });
  const customBase = (options.outputName || '').trim().replace(/\.pdf$/i, '');
  const safeName = `${customBase || `${file.name.replace(/\.pdf$/i, '')}_watermark`}.pdf`;
  triggerDownload(new Blob([outBytes.buffer as ArrayBuffer], { type: 'application/pdf' }), safeName);
}

export interface WatermarkPreviewSource {
  pageCount: number;
  /** Draws one page (0-based) with the watermark. Empty text gives the page as it is. */
  render: (
    pageIndex: number,
    watermarkText: string,
    options: WatermarkStyle,
    longSidePx: number,
  ) => Promise<HTMLCanvasElement>;
}

/** Opens a PDF once, so its pages can be shown with the watermark before saving. */
export async function openWatermarkPreview(file: File): Promise<WatermarkPreviewSource> {
  const { PDFDocument } = await import('pdf-lib');
  const src = await loadEditablePdf(file);
  let single: { index: number; bytes: Uint8Array } | null = null;

  return {
    pageCount: src.getPageCount(),
    async render(pageIndex, watermarkText, options, longSidePx) {
      // Only the page on screen is processed, so long files stay quick
      if (single?.index !== pageIndex) {
        const onePage = await PDFDocument.create();
        const [copied] = await onePage.copyPages(src, [pageIndex]);
        onePage.addPage(copied);
        single = { index: pageIndex, bytes: await onePage.save() };
      }
      let bytes = single.bytes;
      if (watermarkText.trim()) {
        const doc = await PDFDocument.load(bytes);
        await stampWatermark(doc, watermarkText, options);
        bytes = await doc.save();
      }

      const pdf = await openPdfForReading(new File([bytes as BlobPart], file.name));
      try {
        const page = await pdf.getPage(1);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: longSidePx / Math.max(base.width, base.height),
        });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        await page.render({ canvas, viewport }).promise;
        return canvas;
      } finally {
        void pdf.loadingTask.destroy();
      }
    },
  };
}
