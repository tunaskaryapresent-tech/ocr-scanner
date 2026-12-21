import type { Block, Word } from 'tesseract.js';
import type { LayoutAlign, StructuredBlock, StructuredOcrDocument } from '../types/ocr';
import { saveDownloadedBlob } from './fileDownload';

interface DetectedRule {
  y: number;
  thickness: number;
  style: 'single' | 'double';
  xStart: number;
  xEnd: number;
}

interface ParsedOcrLine {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  height: number;
  words: { text: string; x0: number; x1: number }[];
}

function triggerDownload(blob: Blob, filename: string): void {
  saveDownloadedBlob(blob, filename);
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

/**
 * Scans the binarized/clean canvas for horizontal divider rules (single & double Kop Surat lines).
 */
function detectHorizontalRules(canvas: HTMLCanvasElement, pad: number): DetectedRule[] {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  const w = canvas.width;
  const h = canvas.height;
  const data = ctx.getImageData(0, 0, w, h).data;

  const innerW = Math.max(1, w - pad * 2);
  const darkRuns: { y: number; xStart: number; xEnd: number; span: number }[] = [];

  for (let y = pad + 4; y < h - pad - 4; y++) {
    let runStart = -1;
    let bestStart = 0;
    let bestEnd = 0;
    let bestSpan = 0;
    let gapAllowance = 0;

    for (let x = pad; x < w - pad; x++) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const isDark = lum < 155;

      if (isDark) {
        if (runStart < 0) runStart = x;
        gapAllowance = 0;
        const span = x - runStart;
        if (span > bestSpan) {
          bestSpan = span;
          bestStart = runStart;
          bestEnd = x;
        }
      } else if (runStart >= 0) {
        gapAllowance++;
        if (gapAllowance > Math.max(3, Math.round(innerW * 0.008))) {
          runStart = -1;
        }
      }
    }

    if (bestSpan >= innerW * 0.44) {
      darkRuns.push({ y, xStart: bestStart, xEnd: bestEnd, span: bestSpan });
    }
  }

  // Merge adjacent Y rows into single line bands
  const bands: { yTop: number; yBot: number; xStart: number; xEnd: number }[] = [];
  for (const r of darkRuns) {
    const last = bands[bands.length - 1];
    if (last && r.y <= last.yBot + 2) {
      last.yBot = r.y;
      last.xStart = Math.min(last.xStart, r.xStart);
      last.xEnd = Math.max(last.xEnd, r.xEnd);
    } else {
      bands.push({ yTop: r.y, yBot: r.y, xStart: r.xStart, xEnd: r.xEnd });
    }
  }

  // Filter out thick filled banners (> 18px) and merge closely spaced double-lines (Kop Surat)
  const validBands = bands.filter((b) => b.yBot - b.yTop + 1 <= Math.max(18, h * 0.015));
  const rules: DetectedRule[] = [];

  for (let i = 0; i < validBands.length; i++) {
    const curr = validBands[i];
    const next = validBands[i + 1];
    if (next && next.yTop - curr.yBot <= Math.max(14, Math.round(h * 0.012))) {
      rules.push({
        y: (curr.yTop + next.yBot) * 0.5,
        thickness: next.yBot - curr.yTop + 1,
        style: 'double',
        xStart: Math.min(curr.xStart, next.xStart),
        xEnd: Math.max(curr.xEnd, next.xEnd),
      });
      i++; // consumed pair
    } else {
      rules.push({
        y: (curr.yTop + curr.yBot) * 0.5,
        thickness: curr.yBot - curr.yTop + 1,
        style: 'single',
        xStart: curr.xStart,
        xEnd: curr.xEnd,
      });
    }
  }

  return rules;
}

/**
 * Checks if a Kop Surat has an emblem/logo graphic on the left or right of the header text,
 * and crops it cleanly as PNG bytes to embed inside Word & PDF headers.
 */
async function detectAndCropKopLogo(
  canvas: HTMLCanvasElement,
  kopLines: ParsedOcrLine[],
  ruleY: number,
  pad: number,
): Promise<{ png: Uint8Array; side: 'left' | 'right' } | null> {
  if (kopLines.length === 0) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const w = canvas.width;
  const textMinX = Math.min(...kopLines.map((l) => l.x0));
  const textMaxX = Math.max(...kopLines.map((l) => l.x1));
  const topY = Math.max(pad, Math.min(...kopLines.map((l) => l.y0)) - 12);
  const botY = Math.max(topY + 24, Math.min(canvas.height - pad, Math.round(ruleY) - 6));
  const bandH = botY - topY;
  if (bandH < 24) return null;

  const checkRegion = (rx0: number, rx1: number): { x0: number; y0: number; x1: number; y1: number; density: number } | null => {
    const rw = rx1 - rx0;
    if (rw < 28) return null;
    const imgData = ctx.getImageData(rx0, topY, rw, bandH).data;
    let dark = 0;
    let minX = rw;
    let maxX = 0;
    let minY = bandH;
    let maxY = 0;

    for (let y = 0; y < bandH; y++) {
      for (let x = 0; x < rw; x++) {
        const i = (y * rw + x) * 4;
        const lum = 0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2];
        if (lum < 210) {
          dark++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    const density = dark / (rw * bandH);
    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    if (density < 0.05 || boxW < 24 || boxH < 24) return null;
    return { x0: rx0 + minX, y0: topY + minY, x1: rx0 + maxX, y1: topY + maxY, density };
  };

  const leftLogo = checkRegion(pad + 4, Math.max(pad + 4, Math.round(textMinX) - 10));
  const rightLogo = checkRegion(Math.min(w - pad - 4, Math.round(textMaxX) + 10), w - pad - 4);
  const chosen = leftLogo ? { box: leftLogo, side: 'left' as const } : rightLogo ? { box: rightLogo, side: 'right' as const } : null;
  if (!chosen) return null;

  const cw = chosen.box.x1 - chosen.box.x0 + 1;
  const ch = chosen.box.y1 - chosen.box.y0 + 1;
  const crop = document.createElement('canvas');
  crop.width = cw;
  crop.height = ch;
  const cCtx = crop.getContext('2d');
  if (!cCtx) return null;
  cCtx.drawImage(canvas, chosen.box.x0, chosen.box.y0, cw, ch, 0, 0, cw, ch);

  const blob = await new Promise<Blob | null>((resolve) => crop.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  const buf = await blob.arrayBuffer();
  return { png: new Uint8Array(buf), side: chosen.side };
}

function splitLineIntoColumns(line: ParsedOcrLine): string[] | null {
  const txt = line.text.trim();
  // Pattern 1: "Label : Value" (classic Indonesian letter/form/receipt)
  const kv = txt.match(/^([^:]{2,34})\s*:\s*(.+)$/);
  if (kv) {
    return [kv[1].trim(), ':', kv[2].trim()];
  }
  // Pattern 2: "Item description   Rp 48.000"
  const rp = txt.match(/^(.*?)\s+(Rp\.?\s*[\d.,]+)$/i);
  if (rp && rp[1].trim()) {
    return [rp[1].trim(), rp[2].trim()];
  }
  // Pattern 3: Wide spatial gap between OCR word bounding boxes (table columns!)
  if (line.words.length >= 2) {
    const gapCutoff = Math.max(26, line.height * 2.35);
    const cols: string[] = [];
    let current = line.words[0].text;
    for (let i = 1; i < line.words.length; i++) {
      const gap = line.words[i].x0 - line.words[i - 1].x1;
      if (gap >= gapCutoff) {
        cols.push(current.trim());
        current = line.words[i].text;
      } else {
        current += ' ' + line.words[i].text;
      }
    }
    cols.push(current.trim());
    if (cols.length >= 2) return cols;
  }
  return null;
}

/**
 * Reconstructs a rich layout-aware document (Kop Surat + logo + horizontal rules + alignment + tables)
 * from Tesseract.js structured `blocks` and the scanned canvas.
 */
export async function buildStructuredDocumentFromOcr(
  ocrCanvas: HTMLCanvasElement,
  blocks: Block[] | null,
  fallbackText: string,
  pad: number,
): Promise<StructuredOcrDocument> {
  const w = ocrCanvas.width;
  const h = ocrCanvas.height;
  const innerW = Math.max(1, w - pad * 2);

  // Extract flat sorted OCR lines with exact coordinates
  const lines: ParsedOcrLine[] = [];
  if (blocks) {
    for (const blk of blocks) {
      for (const para of blk.paragraphs || []) {
        for (const ln of para.lines || []) {
          const clean = (ln.text || '').replace(/\s+/g, ' ').trim();
          if (!clean) continue;
          const b = ln.bbox;
          const words = (ln.words || [])
            .filter((wd: Word) => (wd.text || '').trim().length > 0)
            .map((wd: Word) => ({
              text: wd.text.trim(),
              x0: wd.bbox.x0,
              x1: wd.bbox.x1,
            }));
          lines.push({
            text: clean,
            x0: b.x0,
            y0: b.y0,
            x1: b.x1,
            y1: b.y1,
            height: Math.max(10, b.y1 - b.y0),
            words,
          });
        }
      }
    }
  }

  lines.sort((a, b) => a.y0 - b.y0);

  // Fallback if blocks weren't populated
  if (lines.length === 0) {
    const rawLines = fallbackText
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    return {
      blocks: rawLines.map((text, idx) =>
        idx === 0 && text.length <= 75
          ? { kind: 'heading', text, align: 'center', sizePt: 14 }
          : { kind: 'paragraph', text, align: 'left' },
      ),
      hasKopSurat: false,
      ruleCount: 0,
      tableCount: 0,
    };
  }

  const heights = lines.map((l) => l.height).sort((a, b) => a - b);
  const medianH = heights[Math.floor(heights.length / 2)] || 22;

  const rules = detectHorizontalRules(ocrCanvas, pad);
  const outputBlocks: StructuredBlock[] = [];

  // Detect Kop Surat: a horizontal rule inside top 34% of page with 1..6 lines above it
  const kopRule = rules.find((r) => r.y < pad + (h - pad * 2) * 0.34);
  let consumedLineCount = 0;
  let hasKopSurat = false;
  let usedKopRuleY = -1;

  if (kopRule) {
    const above = lines.filter((l) => l.y1 <= kopRule.y + 8);
    if (above.length >= 1 && above.length <= 6) {
      hasKopSurat = true;
      consumedLineCount = above.length;
      usedKopRuleY = kopRule.y;

      const logo = await detectAndCropKopLogo(ocrCanvas, above, kopRule.y, pad);
      outputBlocks.push({
        kind: 'kop',
        lines: above.map((l, idx) => {
          const ratio = l.height / medianH;
          const isAddress = idx === above.length - 1 && above.length >= 2 && ratio <= 1.05;
          return {
            text: l.text,
            bold: !isAddress && (ratio >= 1.08 || l.text === l.text.toUpperCase() || idx === 0),
            sizePt: isAddress ? 9.5 : Math.max(11, Math.min(16, Math.round(11 * ratio))),
          };
        }),
        ruleStyle: kopRule.style,
        logoPng: logo?.png,
        logoSide: logo?.side,
      });
    }
  }

  // Merge remaining lines & remaining horizontal rules in strict top-to-bottom Y order
  const remainingLines = lines.slice(consumedLineCount);
  const remainingRules = rules.filter((r) => Math.abs(r.y - usedKopRuleY) > 4);

  type TimelineItem =
    | { kind: 'line'; y: number; line: ParsedOcrLine }
    | { kind: 'rule'; y: number; rule: DetectedRule };

  const timeline: TimelineItem[] = [
    ...remainingLines.map((line) => ({ kind: 'line' as const, y: line.y0, line })),
    ...remainingRules.map((rule) => ({ kind: 'rule' as const, y: rule.y, rule })),
  ].sort((a, b) => a.y - b.y);

  const pageCenterX = pad + innerW * 0.5;
  const detectAlign = (l: ParsedOcrLine): LayoutAlign => {
    const lineW = l.x1 - l.x0;
    const lineCenter = (l.x0 + l.x1) * 0.5;
    const leftMargin = l.x0 - pad;
    const rightMargin = w - pad - l.x1;

    if (leftMargin > innerW * 0.44 && rightMargin < innerW * 0.25) return 'right';
    if (
      lineW < innerW * 0.82 &&
      Math.abs(lineCenter - pageCenterX) < innerW * 0.085 &&
      leftMargin > innerW * 0.09 &&
      rightMargin > innerW * 0.09
    ) {
      return 'center';
    }
    return 'left';
  };

  let pendingTableRows: string[][] = [];
  let pendingTableColCount = 0;

  const flushTable = () => {
    if (pendingTableRows.length === 0) return;
    const isKv = pendingTableColCount === 3 && pendingTableRows.every((r) => r[1] === ':');
    const isPriceList =
      pendingTableColCount === 2 && pendingTableRows.some((r) => /^Rp/i.test(r[1] || ''));
    outputBlocks.push({
      kind: 'table',
      rows: pendingTableRows,
      borderless: isKv || isPriceList,
      colAligns: isPriceList ? ['left', 'right'] : undefined,
    });
    pendingTableRows = [];
    pendingTableColCount = 0;
  };

  for (const item of timeline) {
    if (item.kind === 'rule') {
      flushTable();
      outputBlocks.push({ kind: 'rule', style: item.rule.style });
      continue;
    }

    const l = item.line;
    const align = detectAlign(l);
    const cols = align === 'left' ? splitLineIntoColumns(l) : null;

    if (cols && cols.length >= 2) {
      if (pendingTableColCount !== 0 && pendingTableColCount !== cols.length) {
        flushTable();
      }
      pendingTableColCount = cols.length;
      pendingTableRows.push(cols);
      continue;
    }

    flushTable();

    const heightRatio = l.height / medianH;
    const isAllCapsShort = l.text.length <= 68 && l.text === l.text.toUpperCase() && /[A-Z]/.test(l.text);
    const isHeading = (heightRatio >= 1.2 || (align === 'center' && isAllCapsShort)) && l.text.length <= 95;

    if (isHeading) {
      outputBlocks.push({
        kind: 'heading',
        text: l.text,
        align,
        sizePt: Math.max(12, Math.min(16, Math.round(11.5 * heightRatio))),
        underline: align === 'center' && /SURAT|BERITA ACARA|NOTA|KWITANSI|INVOICE/i.test(l.text),
      });
    } else {
      outputBlocks.push({
        kind: 'paragraph',
        text: l.text,
        align,
        bold: isAllCapsShort,
      });
    }
  }

  flushTable();

  return {
    blocks: outputBlocks,
    hasKopSurat,
    ruleCount: rules.length,
    tableCount: outputBlocks.filter((b) => b.kind === 'table').length,
  };
}

/**
 * Exports a StructuredOcrDocument to a faithful Microsoft Word (.docx) file
 * preserving Kop Surat (+ cropped logo + double bottom border), horizontal rules, alignment, and tables.
 */
export async function exportStructuredLayoutToWord(
  doc: StructuredOcrDocument,
  fileName: string,
): Promise<void> {
  const {
    AlignmentType,
    BorderStyle,
    Document,
    ImageRun,
    Packer,
    Paragraph,
    Table,
    TableCell,
    TableRow,
    TextRun,
    UnderlineType,
    WidthType,
  } = await import('docx');

  const toDocxAlign = (align: LayoutAlign) => {
    if (align === 'center') return AlignmentType.CENTER;
    if (align === 'right') return AlignmentType.RIGHT;
    return AlignmentType.LEFT;
  };

  const noBorders = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };

  const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [];

  for (const blk of doc.blocks) {
    if (blk.kind === 'kop') {
      const kopBorder = {
        style: blk.ruleStyle === 'double' ? BorderStyle.DOUBLE : BorderStyle.SINGLE,
        size: blk.ruleStyle === 'double' ? 12 : 8,
        color: '1E293B',
      };

      const textParas = blk.lines.map(
        (ln) =>
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 40 },
            children: [
              new TextRun({
                text: ln.text,
                bold: ln.bold,
                font: 'Calibri',
                size: Math.round(ln.sizePt * 2),
              }),
            ],
          }),
      );

      if (blk.logoPng) {
        const logoCell = new TableCell({
          width: { size: 16, type: WidthType.PERCENTAGE },
          borders: { ...noBorders, bottom: kopBorder },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new ImageRun({
                  type: 'png',
                  data: blk.logoPng,
                  transformation: { width: 58, height: 58 },
                }),
              ],
            }),
          ],
        });
        const textCell = new TableCell({
          width: { size: 84, type: WidthType.PERCENTAGE },
          borders: { ...noBorders, bottom: kopBorder },
          children: textParas,
        });

        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: blk.logoSide === 'right' ? [textCell, logoCell] : [logoCell, textCell],
              }),
            ],
          }),
        );
        children.push(new Paragraph({ spacing: { after: 140 }, children: [] }));
      } else {
        textParas.forEach((p, idx) => {
          if (idx === textParas.length - 1) {
            children.push(
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 180 },
                border: { bottom: kopBorder },
                children: [
                  new TextRun({
                    text: blk.lines[idx].text,
                    bold: blk.lines[idx].bold,
                    font: 'Calibri',
                    size: Math.round(blk.lines[idx].sizePt * 2),
                  }),
                ],
              }),
            );
          } else {
            children.push(p);
          }
        });
      }
    } else if (blk.kind === 'rule') {
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 120 },
          border: {
            bottom: {
              style: blk.style === 'double' ? BorderStyle.DOUBLE : BorderStyle.SINGLE,
              size: blk.style === 'double' ? 10 : 6,
              color: '334155',
            },
          },
          children: [],
        }),
      );
    } else if (blk.kind === 'heading') {
      children.push(
        new Paragraph({
          alignment: toDocxAlign(blk.align),
          spacing: { before: 160, after: 120 },
          children: [
            new TextRun({
              text: blk.text,
              bold: true,
              font: 'Calibri',
              size: Math.round(blk.sizePt * 2),
              underline: blk.underline ? { type: UnderlineType.SINGLE } : undefined,
            }),
          ],
        }),
      );
    } else if (blk.kind === 'paragraph') {
      children.push(
        new Paragraph({
          alignment: toDocxAlign(blk.align),
          spacing: { after: 110, line: 276 },
          children: [
            new TextRun({
              text: blk.text,
              bold: blk.bold,
              font: 'Calibri',
              size: 22,
            }),
          ],
        }),
      );
    } else if (blk.kind === 'table') {
      const colCount = Math.max(1, ...blk.rows.map((r) => r.length));
      const isKv = colCount === 3 && blk.rows.every((r) => r[1] === ':');
      const cellBorder = blk.borderless
        ? noBorders
        : {
            top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
          };

      const rows = blk.rows.map(
        (r) =>
          new TableRow({
            children: Array.from({ length: colCount }, (_, cIdx) => {
              const widthPct = isKv
                ? cIdx === 0
                  ? 28
                  : cIdx === 1
                    ? 4
                    : 68
                : Math.floor(100 / colCount);
              const colAlign = blk.colAligns?.[cIdx] || 'left';
              return new TableCell({
                width: { size: widthPct, type: WidthType.PERCENTAGE },
                borders: cellBorder,
                children: [
                  new Paragraph({
                    alignment: toDocxAlign(colAlign),
                    spacing: { before: 30, after: 40 },
                    children: [
                      new TextRun({
                        text: r[cIdx] || '',
                        font: 'Calibri',
                        size: 22,
                        bold: isKv && cIdx === 0,
                      }),
                    ],
                  }),
                ],
              });
            }),
          }),
      );

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows,
        }),
      );
      children.push(new Paragraph({ spacing: { after: 100 }, children: [] }));
    }
  }

  const wordDoc = new Document({
    creator: 'KlikDo',
    title: fileName,
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(wordDoc);
  const safeName = (fileName || 'KlikDo-Dokumen').replace(/\.(docx|pdf)$/i, '');
  triggerDownload(blob, `${safeName}.docx`);
}

/**
 * Exports a StructuredOcrDocument to a clean rebuilt vector PDF preserving
 * Kop Surat (+ logo + double line), horizontal rules, alignment, and aligned tables.
 */
export async function exportStructuredLayoutToPdf(
  doc: StructuredOcrDocument,
  fileName: string,
): Promise<void> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(fileName || 'KlikDo Dokumen');
  pdfDoc.setCreator('KlikDo');

  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageW = 595.28; // A4
  const pageH = 841.89;
  const marginX = 52;
  const maxW = pageW - marginX * 2;
  const marginBottom = 52;

  let page = pdfDoc.addPage([pageW, pageH]);
  let cursorY = pageH - 52;

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < marginBottom) {
      page = pdfDoc.addPage([pageW, pageH]);
      cursorY = pageH - 52;
    }
  };

  const drawWrapped = (
    text: string,
    font: typeof regular,
    size: number,
    align: LayoutAlign,
    xStart = marginX,
    widthLimit = maxW,
    underline = false,
  ) => {
    const safe = sanitizeWinAnsi(text);
    const words = safe.split(/\s+/);
    let line = '';
    const wrapped: string[] = [];

    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(test, size) <= widthLimit || !line) {
        line = test;
      } else {
        wrapped.push(line);
        line = word;
      }
    }
    if (line) wrapped.push(line);

    const lh = size * 1.45;
    for (const l of wrapped) {
      ensureSpace(lh);
      const tw = font.widthOfTextAtSize(l, size);
      let x = xStart;
      if (align === 'center') x = xStart + (widthLimit - tw) * 0.5;
      else if (align === 'right') x = xStart + widthLimit - tw;
      page.drawText(l, { x, y: cursorY, size, font, color: rgb(0.06, 0.09, 0.16) });
      if (underline) {
        page.drawLine({
          start: { x, y: cursorY - 2 },
          end: { x: x + tw, y: cursorY - 2 },
          thickness: 0.8,
          color: rgb(0.06, 0.09, 0.16),
        });
      }
      cursorY -= lh;
    }
  };

  for (const blk of doc.blocks) {
    if (blk.kind === 'kop') {
      const kopStartY = cursorY;
      let textX = marginX;
      let textW = maxW;

      if (blk.logoPng) {
        try {
          const logoImg = await pdfDoc.embedPng(blk.logoPng);
          const logoSize = 48;
          const lx = blk.logoSide === 'right' ? pageW - marginX - logoSize : marginX;
          page.drawImage(logoImg, {
            x: lx,
            y: kopStartY - logoSize + 10,
            width: logoSize,
            height: logoSize,
          });
          if (blk.logoSide !== 'right') textX = marginX + logoSize + 10;
          textW = maxW - logoSize - 10;
        } catch {
          // Skip invalid PNG crop safely
        }
      }

      for (const ln of blk.lines) {
        drawWrapped(ln.text, ln.bold ? bold : regular, ln.sizePt, 'center', textX, textW);
      }

      cursorY -= 4;
      page.drawLine({
        start: { x: marginX, y: cursorY },
        end: { x: pageW - marginX, y: cursorY },
        thickness: blk.ruleStyle === 'double' ? 2 : 1.2,
        color: rgb(0.1, 0.14, 0.2),
      });
      if (blk.ruleStyle === 'double') {
        page.drawLine({
          start: { x: marginX, y: cursorY - 3.2 },
          end: { x: pageW - marginX, y: cursorY - 3.2 },
          thickness: 0.8,
          color: rgb(0.1, 0.14, 0.2),
        });
        cursorY -= 4;
      }
      cursorY -= 16;
    } else if (blk.kind === 'rule') {
      ensureSpace(16);
      page.drawLine({
        start: { x: marginX, y: cursorY + 4 },
        end: { x: pageW - marginX, y: cursorY + 4 },
        thickness: blk.style === 'double' ? 1.8 : 0.9,
        color: rgb(0.25, 0.32, 0.42),
      });
      if (blk.style === 'double') {
        page.drawLine({
          start: { x: marginX, y: cursorY + 1 },
          end: { x: pageW - marginX, y: cursorY + 1 },
          thickness: 0.7,
          color: rgb(0.25, 0.32, 0.42),
        });
      }
      cursorY -= 14;
    } else if (blk.kind === 'heading') {
      cursorY -= 4;
      drawWrapped(blk.text, bold, blk.sizePt, blk.align, marginX, maxW, blk.underline);
      cursorY -= 4;
    } else if (blk.kind === 'paragraph') {
      drawWrapped(blk.text, blk.bold ? bold : regular, 10.5, blk.align);
      cursorY -= 3;
    } else if (blk.kind === 'table') {
      const colCount = Math.max(1, ...blk.rows.map((r) => r.length));
      const isKv = colCount === 3 && blk.rows.every((r) => r[1] === ':');

      for (const r of blk.rows) {
        ensureSpace(18);
        if (isKv) {
          page.drawText(sanitizeWinAnsi(r[0] || '').slice(0, 34), {
            x: marginX,
            y: cursorY,
            size: 10.5,
            font: bold,
            color: rgb(0.08, 0.11, 0.18),
          });
          page.drawText(':', {
            x: marginX + 132,
            y: cursorY,
            size: 10.5,
            font: regular,
            color: rgb(0.08, 0.11, 0.18),
          });
          page.drawText(sanitizeWinAnsi(r[2] || '').slice(0, 72), {
            x: marginX + 144,
            y: cursorY,
            size: 10.5,
            font: regular,
            color: rgb(0.08, 0.11, 0.18),
          });
        } else {
          const colW = maxW / colCount;
          r.forEach((cell, cIdx) => {
            const safe = sanitizeWinAnsi(cell || '').slice(0, 48);
            const colAlign = blk.colAligns?.[cIdx] || 'left';
            const tw = regular.widthOfTextAtSize(safe, 10);
            const x =
              colAlign === 'right'
                ? marginX + (cIdx + 1) * colW - tw - 4
                : marginX + cIdx * colW + 2;
            page.drawText(safe, {
              x,
              y: cursorY,
              size: 10,
              font: regular,
              color: rgb(0.08, 0.11, 0.18),
            });
          });
        }
        cursorY -= 16;
      }
      cursorY -= 6;
    }
  }

  const pdfBytes = await pdfDoc.save();
  const safeName = (fileName || 'KlikDo-Rapi').replace(/\.pdf$/i, '');
  triggerDownload(
    new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
    `${safeName}.pdf`,
  );
}
