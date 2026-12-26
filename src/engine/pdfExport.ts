import type { OcrWordBox, PdfAnnotation, ScannedPage } from '../types/ocr';
import { saveDownloadedBlob, shareFileBlob } from '../utils/fileDownload';
import { isWordBrushed } from './brushEraser';
import { prepareEraser, renderDocumentCanvas } from '../utils/documentScanner';
import { FREE_MONTHLY_LIMIT } from '../utils/licenseManager';

export type PdfPageSize = 'a4' | 'f4' | 'letter' | 'fit';

export interface HybridPdfOptions {
  fileName: string;
  pageSize: PdfPageSize;
  jpgQuality: number;
  embedSearchableOcr: boolean;
  /** Draws "Halaman X / N" footer on every PDF page */
  addPageNumbers?: boolean;
  /** Combines 2 scanned pages onto 1 A4 sheet (top & bottom) to save paper */
  twoUpLayout?: boolean;
  /** Applied only when a Free user exceeds the monthly document quota */
  freeLimitDegraded?: boolean;
}

function sanitizeWinAnsi(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, ' ');
}

function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Gagal mengonversi halaman ke JPG.'));
          return;
        }
        const buf = await blob.arrayBuffer();
        resolve(new Uint8Array(buf));
      },
      'image/jpeg',
      quality,
    );
  });
}

function renderProcessedPageHighRes(page: ScannedPage, maxDimension = 2500): Promise<HTMLCanvasElement> {
  return renderDocumentCanvas(page.image, page.options, maxDimension);
}

const hidesContent = (ann: PdfAnnotation) => ann.type === 'redact' || ann.type === 'whiteout';

/** True when a privacy block or whiteout covers the word, so its text must not be exported. */
function isWordHidden(word: OcrWordBox, annotations: PdfAnnotation[]): boolean {
  const area = Math.max(1e-9, (word.x1 - word.x0) * (word.y1 - word.y0));
  return annotations.some((ann) => {
    if (!hidesContent(ann)) return false;
    const w = Math.min(word.x1, ann.x + ann.width) - Math.max(word.x0, ann.x);
    const h = Math.min(word.y1, ann.y + ann.height) - Math.max(word.y0, ann.y);
    return w > 0 && h > 0 && (w * h) / area > 0.2;
  });
}

const TEXT_FONT = '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
/** Page width, in font-size units, that text annotations are measured against */
const TEXT_BASE_WIDTH = 720;
const TEXT_LINE_HEIGHT = 1.3;

/** Size of a text annotation in 0..1 page coordinates. */
export function measureTextAnnotation(
  ctx: CanvasRenderingContext2D,
  ann: PdfAnnotation,
  w: number,
  h: number,
): { width: number; height: number } {
  const px = (ann.fontSize || 16) * (w / TEXT_BASE_WIDTH);
  const lines = (ann.text || '').split('\n');
  ctx.save();
  ctx.font = `600 ${px}px ${TEXT_FONT}`;
  const width = Math.max(...lines.map((line) => ctx.measureText(line).width));
  ctx.restore();
  return { width: width / w, height: (lines.length * px * TEXT_LINE_HEIGHT) / h };
}

/**
 * The page as OCR should see it: hidden parts stay hidden, so they never reach the text,
 * Word or Excel, and typed text is read along.
 */
export async function renderPageForOcr(page: ScannedPage, maxDimension = 2400): Promise<HTMLCanvasElement> {
  const canvas = await renderDocumentCanvas(page.image, { ...page.options, filter: 'none' }, maxDimension);
  const ctx = canvas.getContext('2d');
  const visible = page.annotations.filter((ann) => hidesContent(ann) || ann.type === 'text');
  if (ctx) drawAnnotationsOnCanvas(ctx, visible, canvas.width, canvas.height);
  return canvas;
}

/**
 * Draws user annotations (whiteout, privacy redact, highlight, freehand signature, text boxes)
 * onto a canvas for JPG export or WYSIWYG preview.
 */
export function drawAnnotationsOnCanvas(
  ctx: CanvasRenderingContext2D,
  annotations: PdfAnnotation[],
  w: number,
  h: number,
): void {
  for (const ann of annotations) {
    ctx.save();
    if (ann.type === 'whiteout') {
      ctx.fillStyle = ann.color || '#ffffff';
      ctx.fillRect(ann.x * w, ann.y * h, ann.width * w, ann.height * h);
    } else if (ann.type === 'redact') {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(ann.x * w, ann.y * h, ann.width * w, ann.height * h);
    } else if (ann.type === 'highlight') {
      ctx.fillStyle = ann.color || '#fde047';
      ctx.globalAlpha = 0.36;
      ctx.fillRect(ann.x * w, ann.y * h, ann.width * w, ann.height * h);
    } else if (ann.type === 'draw' && ann.points && ann.points.length > 1) {
      ctx.strokeStyle = ann.color || '#0f172a';
      ctx.lineWidth = Math.max(2, w * 0.0032);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(ann.points[0].x * w, ann.points[0].y * h);
      for (let i = 1; i < ann.points.length; i++) {
        ctx.lineTo(ann.points[i].x * w, ann.points[i].y * h);
      }
      ctx.stroke();
    } else if (ann.type === 'text' && ann.text) {
      const pxSize = (ann.fontSize || 16) * (w / TEXT_BASE_WIDTH);
      ctx.fillStyle = ann.color || '#0f172a';
      ctx.font = `600 ${pxSize}px ${TEXT_FONT}`;
      ctx.textBaseline = 'top';
      const lines = ann.text.split('\n');
      const lineHeight = pxSize * TEXT_LINE_HEIGHT;
      lines.forEach((line, idx) => {
        ctx.fillText(line, ann.x * w, ann.y * h + idx * lineHeight);
      });
    }
    ctx.restore();
  }
}

export async function renderAnnotatedPageCanvas(
  page: ScannedPage,
  maxDimension = 2400,
): Promise<HTMLCanvasElement> {
  const canvas = await renderProcessedPageHighRes(page, maxDimension);
  if (page.annotations.length > 0) {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      drawAnnotationsOnCanvas(ctx, page.annotations, canvas.width, canvas.height);
    }
  }
  return canvas;
}

function drawFreeLimitWatermarkOnCanvas(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-Math.PI / 5.5);
  const bigSize = Math.max(22, Math.round(w * 0.052));
  ctx.font = `800 ${bigSize}px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif`;
  ctx.fillStyle = 'rgba(25, 103, 255, 0.22)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('KlikDo Free • Upgrade Pro', 0, -bigSize * 1.4);
  ctx.fillText('KlikDo Free • Upgrade Pro', 0, bigSize * 1.4);
  ctx.restore();

  const barH = Math.max(26, Math.round(h * 0.032));
  ctx.save();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fillRect(0, h - barH, w, barH);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${Math.max(11, Math.round(barH * 0.48))}px "Plus Jakarta Sans", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `KlikDo Gratis (>${FREE_MONTHLY_LIMIT} dok/bln) • Upgrade Pro Rp 9.900/bln untuk HD tanpa watermark`,
    w / 2,
    h - barH / 2,
  );
  ctx.restore();
}

export async function exportPageAsJpg(
  page: ScannedPage,
  fileName: string,
  quality = 0.94,
  freeLimitDegraded = false,
): Promise<void> {
  const maxDim = freeLimitDegraded ? 1020 : 2600;
  const effectiveQuality = freeLimitDegraded ? 0.42 : quality;
  await prepareEraser(page.image, page.options);
  const canvas = await renderAnnotatedPageCanvas(page, maxDim);
  if (freeLimitDegraded) {
    const ctx = canvas.getContext('2d');
    if (ctx) drawFreeLimitWatermarkOnCanvas(ctx, canvas.width, canvas.height);
  }
  const bytes = await canvasToJpegBytes(canvas, effectiveQuality);
  const safeName = fileName.replace(/\.jpe?g$/i, '') || 'scan-dokumen';
  saveDownloadedBlob(
    new Blob([bytes.buffer as ArrayBuffer], { type: 'image/jpeg' }),
    `${safeName}.jpg`,
  );
}

/** Exports extracted OCR text cleanly as a UTF-8 .txt file */
export function exportOcrTextAsTxt(text: string, fileName: string): void {
  const safeName = (fileName.trim() || 'KlikDo-OCR').replace(/\.txt$/i, '');
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  saveDownloadedBlob(blob, `${safeName}.txt`);
}

/**
 * Builds a High-Quality Searchable Multi-Page PDF:
 * - Preserves full high resolution (up to 2500px) & crisp JPEG quality (0.93)
 * - Embeds a TRUE coordinate-aligned invisible OCR word layer directly behind each scanned word
 * - Supports A4, F4 (Indonesian Folio), Letter, Fit, 2-in-1 A4, and optional page numbers
 */
export async function buildHybridEditablePdfBlob(
  pages: ScannedPage[],
  options: HybridPdfOptions,
): Promise<{ blob: Blob; filename: string }> {
  const {
    PDFDocument,
    StandardFonts,
    rgb,
    degrees,
    pushGraphicsState,
    popGraphicsState,
    rectangle,
    clip,
    endPath,
  } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(options.fileName || 'Dokumen KlikDo');
  pdfDoc.setCreator('KlikDo Scanner');
  pdfDoc.setProducer('KlikDo Engine (pdf-lib)');

  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const degraded = Boolean(options.freeLimitDegraded);
  // High-resolution export (2500px / 0.93 quality) unless Free quota exceeded
  const maxDim = degraded ? 1020 : 2500;
  const effectiveJpgQuality = degraded
    ? Math.min(0.42, options.jpgQuality)
    : Math.max(0.92, options.jpgQuality);

  const drawFreeWmOnPage = (
    pdfPage: ReturnType<typeof pdfDoc.addPage>,
    pageW: number,
    pageH: number,
  ) => {
    if (!degraded) return;
    const wmText = 'KlikDo Free - Upgrade Pro';
    const wmSize = Math.max(24, Math.min(40, pageW * 0.062));
    pdfPage.drawText(wmText, {
      x: pageW * 0.14,
      y: pageH * 0.34,
      size: wmSize,
      font: helveticaBold,
      color: rgb(0.1, 0.4, 0.95),
      opacity: 0.22,
      rotate: degrees(34),
    });
    pdfPage.drawText(wmText, {
      x: pageW * 0.14,
      y: pageH * 0.62,
      size: wmSize,
      font: helveticaBold,
      color: rgb(0.1, 0.4, 0.95),
      opacity: 0.22,
      rotate: degrees(34),
    });
    pdfPage.drawText(
      `KlikDo Gratis (>${FREE_MONTHLY_LIMIT} dok/bln) - Upgrade Pro Rp 9.900/bln untuk kualitas HD tanpa watermark`,
      {
        x: 24,
        y: 12,
        size: 8.5,
        font: helveticaBold,
        color: rgb(0.25, 0.35, 0.55),
        opacity: 0.85,
      },
    );
  };

  const embedSearchableWordLayer = (
    pdfPage: ReturnType<typeof pdfDoc.addPage>,
    pageItem: ScannedPage,
    drawX: number,
    drawY: number,
    drawW: number,
    drawH: number,
  ) => {
    if (!options.embedSearchableOcr) return;

    // Preferred: True coordinate-aligned word boxes matching visual ink 1:1
    if (pageItem.ocrWords && pageItem.ocrWords.length > 0) {
      for (const wd of pageItem.ocrWords) {
        const centerX = (wd.x0 + wd.x1) / 2;
        const centerY = (wd.y0 + wd.y1) / 2;
        // Cropped away after OCR, or covered by a privacy block or whiteout
        if (centerX < 0 || centerX > 1 || centerY < 0 || centerY > 1) continue;
        if (isWordHidden(wd, pageItem.annotations)) continue;
        if (isWordBrushed(wd, pageItem.options.brush, drawW, drawH)) continue;
        const cleanWord = sanitizeWinAnsi(wd.text).trim();
        if (!cleanWord) continue;
        const boxW = Math.max(4, (wd.x1 - wd.x0) * drawW);
        const boxH = Math.max(5, (wd.y1 - wd.y0) * drawH);
        let fontSize = Math.max(5, Math.min(36, boxH * 0.92));
        const measured = helvetica.widthOfTextAtSize(cleanWord, fontSize);
        if (measured > boxW * 1.15 && measured > 1) {
          fontSize = Math.max(4, fontSize * (boxW / measured));
        }
        const tx = drawX + wd.x0 * drawW;
        const ty = drawY + drawH - wd.y1 * drawH;
        pdfPage.drawText(cleanWord, {
          x: tx,
          y: ty,
          size: fontSize,
          font: helvetica,
          color: rgb(0, 0, 0),
          opacity: 0,
        });
      }
      return;
    }

    // Fallback: line-by-line invisible text layer
    if (pageItem.ocrText.trim() && !pageItem.annotations.some(hidesContent) && !pageItem.options.brush?.length) {
      const safeText = sanitizeWinAnsi(pageItem.ocrText.trim());
      const lines = safeText.split('\n').filter((l) => l.trim().length > 0);
      if (lines.length > 0) {
        const stepY = Math.min(18, (drawH - 24) / Math.max(1, lines.length));
        const fontSize = Math.max(6, Math.min(11, stepY * 0.78));
        lines.forEach((line, idx) => {
          const yPos = drawY + drawH - 16 - idx * stepY;
          if (yPos > drawY + 4) {
            pdfPage.drawText(line.slice(0, 140), {
              x: drawX + 12,
              y: yPos,
              size: fontSize,
              font: helvetica,
              color: rgb(0, 0, 0),
              opacity: 0,
            });
          }
        });
      }
    }
  };

  if (options.twoUpLayout && pages.length >= 2) {
    const pageW = 595.28;
    const pageH = 841.89;
    const marginX = 24;
    const marginTop = 22;
    const marginBottom = options.addPageNumbers || degraded ? 34 : 22;
    const gap = 14;
    const slotW = pageW - marginX * 2;
    const slotH = (pageH - marginTop - marginBottom - gap) / 2;

    for (let i = 0; i < pages.length; i += 2) {
      const pdfPage = pdfDoc.addPage([pageW, pageH]);
      const pair = [pages[i], pages[i + 1]].filter(Boolean);

      for (let slot = 0; slot < pair.length; slot++) {
        const item = pair[slot];
        await prepareEraser(item.image, item.options);
        const annotated = await renderAnnotatedPageCanvas(item, maxDim);
        const imgBytes = await canvasToJpegBytes(annotated, effectiveJpgQuality);
        const embeddedImg = await pdfDoc.embedJpg(imgBytes);
        const scale = Math.min(slotW / annotated.width, slotH / annotated.height);
        const drawW = annotated.width * scale;
        const drawH = annotated.height * scale;
        const drawX = marginX + (slotW - drawW) / 2;
        const slotTopY = slot === 0 ? pageH - marginTop : pageH - marginTop - slotH - gap;
        const drawY = slotTopY - slotH + (slotH - drawH) / 2;

        embedSearchableWordLayer(pdfPage, item, drawX, drawY, drawW, drawH);
        pdfPage.drawImage(embeddedImg, { x: drawX, y: drawY, width: drawW, height: drawH });
      }

      if (pair.length === 2) {
        const midY = pageH - marginTop - slotH - gap / 2;
        pdfPage.drawLine({
          start: { x: marginX + 12, y: midY },
          end: { x: pageW - marginX - 12, y: midY },
          thickness: 0.6,
          color: rgb(0.82, 0.85, 0.9),
          dashArray: [4, 4],
        });
      }

      drawFreeWmOnPage(pdfPage, pageW, pageH);
    }
  } else {
    for (const pageItem of pages) {
      await prepareEraser(pageItem.image, pageItem.options);
      const cleanCanvas = await renderProcessedPageHighRes(pageItem, maxDim);
      // Privacy blocks and whiteout, and anything below them, become part of the image itself.
      // A rectangle drawn on top could simply be removed to read the original again.
      const burnCount = pageItem.annotations.map(hidesContent).lastIndexOf(true) + 1;
      const burnCtx = burnCount > 0 ? cleanCanvas.getContext('2d') : null;
      if (burnCount > 0 && !burnCtx) throw new Error('Gagal menerapkan sensor pada halaman.');
      if (burnCtx) {
        drawAnnotationsOnCanvas(
          burnCtx,
          pageItem.annotations.slice(0, burnCount),
          cleanCanvas.width,
          cleanCanvas.height,
        );
      }
      const imgBytes = await canvasToJpegBytes(cleanCanvas, effectiveJpgQuality);
      const embeddedImg = await pdfDoc.embedJpg(imgBytes);

      const imgW = cleanCanvas.width;
      const imgH = cleanCanvas.height;

      let pageW = 595.28;
      let pageH = 841.89;
      let drawX = 0;
      let drawY = 0;
      let drawW = pageW;
      let drawH = pageH;

      if (options.pageSize === 'fit') {
        const targetW = 595.28;
        pageW = targetW;
        pageH = Math.max(200, (imgH / imgW) * targetW);
        drawW = pageW;
        drawH = pageH;
      } else {
        const isLandscape = imgW > imgH * 1.15;
        const baseW =
          options.pageSize === 'letter' ? 612 : options.pageSize === 'f4' ? 609.45 : 595.28;
        const baseH =
          options.pageSize === 'letter' ? 792 : options.pageSize === 'f4' ? 935.43 : 841.89;
        pageW = isLandscape ? baseH : baseW;
        pageH = isLandscape ? baseW : baseH;

        const marginX = 16;
        const marginTop = 16;
        const marginBottom = options.addPageNumbers || degraded ? 28 : 16;
        const availW = pageW - marginX * 2;
        const availH = pageH - marginTop - marginBottom;
        const scale = Math.min(availW / imgW, availH / imgH);
        drawW = imgW * scale;
        drawH = imgH * scale;
        drawX = (pageW - drawW) / 2;
        drawY = marginBottom + (availH - drawH) / 2;
      }

      const pdfPage = pdfDoc.addPage([pageW, pageH]);

      // 1. Coordinate-aligned invisible searchable OCR text layer behind scanned image
      embedSearchableWordLayer(pdfPage, pageItem, drawX, drawY, drawW, drawH);

      // 2. High-resolution crisp scanned document image
      pdfPage.drawImage(embeddedImg, { x: drawX, y: drawY, width: drawW, height: drawH });

      // 3. Native editable vector PDF annotations
      pdfPage.pushOperators(
        pushGraphicsState(),
        rectangle(drawX, drawY, drawW, drawH),
        clip(),
        endPath(),
      );
      for (const ann of pageItem.annotations.slice(burnCount)) {
        const c = hexToRgb01(ann.color || '#0f172a');
        if (ann.type === 'highlight') {
          const rw = ann.width * drawW;
          const rh = ann.height * drawH;
          const rx = drawX + ann.x * drawW;
          const ry = drawY + drawH - (ann.y * drawH + rh);
          pdfPage.drawRectangle({
            x: rx,
            y: ry,
            width: rw,
            height: rh,
            color: rgb(c.r, c.g, c.b),
            opacity: 0.36,
          });
        } else if (ann.type === 'draw' && ann.points && ann.points.length > 1) {
          for (let i = 1; i < ann.points.length; i++) {
            const p0 = ann.points[i - 1];
            const p1 = ann.points[i];
            pdfPage.drawLine({
              start: { x: drawX + p0.x * drawW, y: drawY + drawH - p0.y * drawH },
              end: { x: drawX + p1.x * drawW, y: drawY + drawH - p1.y * drawH },
              thickness: 1.8,
              color: rgb(c.r, c.g, c.b),
            });
          }
        } else if (ann.type === 'text' && ann.text) {
          const fontSize = (ann.fontSize || 16) * (drawW / TEXT_BASE_WIDTH);
          const lines = sanitizeWinAnsi(ann.text).split('\n');
          const lineHeight = fontSize * TEXT_LINE_HEIGHT;
          lines.forEach((line, idx) => {
            const tx = drawX + ann.x * drawW;
            const ty = drawY + drawH - ann.y * drawH - fontSize - idx * lineHeight;
            pdfPage.drawText(line, {
              x: tx,
              y: ty,
              size: fontSize,
              font: helveticaBold,
              color: rgb(c.r, c.g, c.b),
            });
          });
        }
      }
      pdfPage.pushOperators(popGraphicsState());

      drawFreeWmOnPage(pdfPage, pageW, pageH);
    }
  }

  if (options.addPageNumbers) {
    const allPages = pdfDoc.getPages();
    const total = allPages.length;
    allPages.forEach((p, idx) => {
      const { width } = p.getSize();
      const label = `Halaman ${idx + 1} / ${total}`;
      const size = 9;
      const textW = helvetica.widthOfTextAtSize(label, size);
      p.drawText(label, {
        x: (width - textW) / 2,
        y: degraded ? 22 : 11,
        size,
        font: helvetica,
        color: rgb(0.35, 0.4, 0.48),
      });
    });
  }

  const pdfBytes = await pdfDoc.save();
  const safeName = (options.fileName || 'dokumen-scan').replace(/\.pdf$/i, '');
  return {
    blob: new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
    filename: `${safeName}.pdf`,
  };
}

export async function exportHybridEditablePdf(
  pages: ScannedPage[],
  options: HybridPdfOptions,
): Promise<void> {
  const { blob, filename } = await buildHybridEditablePdfBlob(pages, options);
  saveDownloadedBlob(blob, filename);
}

export async function shareHybridEditablePdf(
  pages: ScannedPage[],
  options: HybridPdfOptions,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const { blob, filename } = await buildHybridEditablePdfBlob(pages, options);
  return shareFileBlob(blob, filename, options.fileName || 'Dokumen KlikDo');
}
