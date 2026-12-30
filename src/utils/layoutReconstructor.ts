import { applyPrintedLook, type PageSizeMm } from '../engine/printedLook';
import type { LayoutAlign, StructuredBlock, StructuredOcrDocument } from '../types/ocr';
import {
  analyzeLayout,
  groupWordsIntoLines,
  isNoise,
  placeRule,
  placeText,
  splitSides,
  takeSideHeadings,
  withoutDrawings,
  type LayoutWord,
  type PageFrame,
  type VisualLine,
} from '../engine/layoutAnalysis';
import type { PageLines } from '../engine/tableGrid';
import { saveDownloadedBlob } from './fileDownload';
import { isKeyValueTable } from './structuredText';
import { loadPageFonts } from '../engine/pageFonts';
import { drawPage } from './pageDrawing';
import { addDrawnPage } from './pagePdf';
import { buildWordPage, hasPrintedPage } from './wordPage';

const A4_SHORT_TWIPS = 11906;
const A4_LONG_TWIPS = 16838;
const PAGE_MARGIN_TWIPS = 1134; // 2 cm

type TableBlock = Extract<StructuredBlock, { kind: 'table' }>;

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
 * Checks if a Kop Surat has an emblem/logo graphic on the left or right of the header text,
 * and crops it cleanly as PNG bytes to embed inside Word & PDF headers.
 */
async function detectAndCropKopLogo(
  canvas: HTMLCanvasElement,
  kopLines: VisualLine[],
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

  const checkRegion = (
    rx0: number,
    rx1: number,
  ): { x0: number; y0: number; x1: number; y1: number; density: number } | null => {
    const rw = rx1 - rx0;
    if (rw < 28) return null;
    const imgData = ctx.getImageData(rx0, topY, rw, bandH).data;
    // Ink is judged against the paper around it, or a shadow over the corner would pass for a logo
    const levels = new Uint32Array(256);
    for (let i = 0; i < imgData.length; i += 4) {
      levels[Math.round(0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2])]++;
    }
    let paper = 255;
    for (let brighter = levels[255]; paper > 0 && brighter < rw * bandH * 0.1; ) {
      brighter += levels[--paper];
    }
    const inkLimit = Math.min(210, paper * 0.78);
    let dark = 0;
    let minX = rw;
    let maxX = 0;
    let minY = bandH;
    let maxY = 0;

    for (let y = 0; y < bandH; y++) {
      for (let x = 0; x < rw; x++) {
        const i = (y * rw + x) * 4;
        const lum = 0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2];
        if (lum < inkLimit) {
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
    // A drawing has sharp edges, a shadow fades slowly
    const lumAt = (x: number, y: number) => {
      const i = (y * rw + x) * 4;
      return 0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2];
    };
    let edges = 0;
    for (let y = minY; y <= maxY; y++) {
      for (let x = Math.max(4, minX); x <= maxX; x++) {
        if (Math.abs(lumAt(x, y) - lumAt(x - 4, y)) > 35) edges++;
      }
    }
    if (edges < boxH) return null;
    return { x0: rx0 + minX, y0: topY + minY, x1: rx0 + maxX, y1: topY + maxY, density };
  };

  const leftLogo = checkRegion(pad + 4, Math.max(pad + 4, Math.round(textMinX) - 10));
  const rightLogo = checkRegion(Math.min(w - pad - 4, Math.round(textMaxX) + 10), w - pad - 4);
  const chosen = leftLogo
    ? { box: leftLogo, side: 'left' as const }
    : rightLogo
      ? { box: rightLogo, side: 'right' as const }
      : null;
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

/**
 * Rebuilds the document structure (kop surat with logo, headings, paragraphs, tables, rules) from the
 * recognized words and the lines printed on the page. Works the same for every recognizer.
 */
export async function buildStructuredDocument(
  canvas: HTMLCanvasElement,
  allWords: LayoutWord[],
  pageLines: PageLines,
  pad: number,
  pageSize?: PageSizeMm,
): Promise<StructuredOcrDocument> {
  const frame: PageFrame = { left: pad, right: canvas.width - pad };
  // The edge of the paper on a photo is sometimes read as a lone colon or dash
  const edge = (frame.right - frame.left) * 0.035;
  const isEdgeScrap = (w: LayoutWord) =>
    !/[\p{L}\d]/u.test(w.text) && (w.x1 < frame.left + edge || w.x0 > frame.right - edge);
  const words = withoutDrawings(allWords.filter((w) => !isNoise(w) && !isEdgeScrap(w)));
  const { grids, rules } = pageLines;
  const blocks: StructuredBlock[] = [];
  let bodyWords = words;
  let bodyRules = rules;

  // Kop surat: a rule in the top third of the page with one to six text lines above it
  const kopRule = rules.find((r) => r.y < pad + (canvas.height - pad * 2) * 0.34);
  const isAboveTables = kopRule && grids.every((g) => g.y0 > kopRule.y);
  const wordsAboveRule =
    kopRule && isAboveTables ? words.filter((w) => (w.y0 + w.y1) / 2 < kopRule.y) : [];
  const sides = splitSides(wordsAboveRule, frame);
  // A title beside an address is not a centred letterhead
  const kopWords =
    !sides && takeSideHeadings(wordsAboveRule).headings.length > 0 ? [] : wordsAboveRule;
  const kopLines = sides ? [...sides.left, ...sides.right] : groupWordsIntoLines(kopWords);
  if (kopRule && kopLines.length >= 1 && kopLines.length <= (sides ? 10 : 6)) {
    const bodyLines = groupWordsIntoLines(words.filter((w) => !kopWords.includes(w)));
    const heights = bodyLines.map((l) => l.height).sort((a, b) => a - b);
    const bodyHeight =
      heights[Math.floor(heights.length / 2)] || kopLines[kopLines.length - 1].height;
    const logo = sides ? null : await detectAndCropKopLogo(canvas, kopLines, kopRule.y, pad);
    blocks.push({
      kind: 'kop',
      lines: kopLines.map((l, idx) => {
        const ratio = l.height / bodyHeight;
        const printed = placeText([l], 1);
        if (sides) {
          const side = idx < sides.left.length ? ('left' as const) : ('right' as const);
          return {
            text: l.text,
            bold: ratio >= 1.2,
            sizePt: Math.max(9.5, Math.min(20, Math.round(11 * ratio))),
            printed,
            side,
          };
        }
        const isAddress = idx === kopLines.length - 1 && kopLines.length >= 2 && ratio <= 1.05;
        return {
          text: l.text,
          bold: !isAddress && (ratio >= 1.08 || l.text === l.text.toUpperCase() || idx === 0),
          sizePt: isAddress ? 9.5 : Math.max(11, Math.min(16, Math.round(11 * ratio))),
          printed,
        };
      }),
      ruleStyle: kopRule.style,
      logoPng: logo?.png,
      logoSide: logo?.side,
      printedRule: placeRule(kopRule),
    });
    bodyWords = words.filter((w) => !kopWords.includes(w));
    bodyRules = rules.filter((r) => r !== kopRule);
  }

  blocks.push(...analyzeLayout(bodyWords, grids, bodyRules, frame));
  const page = await applyPrintedLook(blocks, canvas, words, pageLines, pad, pageSize);
  return {
    blocks,
    page,
    hasKopSurat: blocks[0]?.kind === 'kop',
    ruleCount: blocks.filter((b) => b.kind === 'rule' || b.kind === 'kop').length,
    tableCount: blocks.filter((b) => b.kind === 'table').length,
    landscape: canvas.width > canvas.height * 1.05,
  };
}

/** Column widths in the given unit, never narrower than a few characters. */
function resolveColumnWidths(block: TableBlock, colCount: number, total: number): number[] {
  const source =
    block.colWidths?.length === colCount ? block.colWidths : new Array<number>(colCount).fill(1);
  const smallest = isKeyValueTable(block) ? 0.02 : Math.min(0.05, 0.6 / colCount);
  const raised = source.map((w) => Math.max(smallest, w));
  const sum = raised.reduce((a, b) => a + b, 0);
  return raised.map((w) => (w / sum) * total);
}

/** Returns the merge that starts at a cell, and whether another cell's merge covers it. */
function mergeAt(block: TableBlock, row: number, col: number) {
  const merge = block.merges?.find(
    (m) => row >= m.row && row < m.row + m.rowSpan && col >= m.col && col < m.col + m.colSpan,
  );
  const isOrigin = merge?.row === row && merge.col === col;
  return { merge: isOrigin ? merge : undefined, isCovered: Boolean(merge) && !isOrigin };
}

/**
 * Exports a StructuredOcrDocument to a faithful Microsoft Word (.docx) file
 * preserving Kop Surat (+ cropped logo + double bottom border), horizontal rules, alignment, and tables.
 */
export async function exportStructuredLayoutToWord(
  source: StructuredOcrDocument | StructuredOcrDocument[],
  fileName: string,
): Promise<void> {
  const docx = await import('docx');
  await loadPageFonts();
  const {
    AlignmentType,
    BorderStyle,
    Document,
    ImageRun,
    Packer,
    PageOrientation,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableLayoutType,
    TableRow,
    TextRun,
    UnderlineType,
    VerticalAlign,
    WidthType,
  } = docx;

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

  const buildSection = (doc: StructuredOcrDocument) => {
    const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [];
    const textWidth = (doc.landscape ? A4_LONG_TWIPS : A4_SHORT_TWIPS) - PAGE_MARGIN_TWIPS * 2;

    for (const blk of doc.blocks) {
      if (blk.kind === 'kop') {
        const kopBorder = {
          style: blk.ruleStyle === 'double' ? BorderStyle.DOUBLE : BorderStyle.SINGLE,
          size: blk.ruleStyle === 'double' ? 12 : 8,
          color: '1E293B',
        };

        const hasSides = blk.lines.some((l) => l.side);
        const textParas = blk.lines.map(
          (ln) =>
            new Paragraph({
              alignment: toDocxAlign(ln.side ?? 'center'),
              spacing: { after: 40 },
              children: [
                new TextRun({
                  text: ln.text,
                  bold: ln.bold || ln.printed?.bold,
                  font: 'Calibri',
                  size: Math.round(ln.sizePt * 2),
                }),
              ],
            }),
        );

        if (hasSides) {
          const cells = (['left', 'right'] as const).map(
            (side) =>
              new TableCell({
                width: { size: Math.round(textWidth / 2), type: WidthType.DXA },
                borders: { ...noBorders, bottom: kopBorder },
                margins: { bottom: 80 },
                verticalAlign: VerticalAlign.CENTER,
                children: textParas.filter((_, i) => blk.lines[i].side === side),
              }),
          );
          children.push(
            new Table({
              width: { size: textWidth, type: WidthType.DXA },
              columnWidths: [Math.round(textWidth / 2), Math.round(textWidth / 2)],
              layout: TableLayoutType.FIXED,
              rows: [new TableRow({ children: cells })],
            }),
          );
          children.push(new Paragraph({ spacing: { after: 140 }, children: [] }));
        } else if (blk.logoPng) {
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
            alignment: blk.justified ? AlignmentType.JUSTIFIED : toDocxAlign(blk.align),
            indent: blk.indent ? { left: Math.round(blk.indent * textWidth) } : undefined,
            spacing: {
              before: (blk.blankLinesBefore || 0) * 264,
              after: blk.indent ? 20 : 110,
              line: 264,
            },
            children: [
              new TextRun({
                text: blk.text,
                bold: blk.bold || blk.printed?.bold,
                font: 'Calibri',
                size: 22,
              }),
            ],
          }),
        );
      } else if (blk.kind === 'table') {
        const colCount = Math.max(1, ...blk.rows.map((r) => r.length));
        const isKv = isKeyValueTable(blk);
        const widths = resolveColumnWidths(blk, colCount, textWidth).map(Math.round);
        const fontSize = colCount >= 8 ? 17 : colCount >= 6 ? 19 : isKv ? 22 : 21;
        const line = { style: BorderStyle.SINGLE, size: 4, color: '64748B' };
        const cellBorder = blk.borderless
          ? noBorders
          : { top: line, bottom: line, left: line, right: line };

        const rows = blk.rows.map((r, rowIdx) => {
          const isHeader = Boolean(blk.hasHeader) && rowIdx === 0;
          const cells: InstanceType<typeof TableCell>[] = [];
          for (let c = 0; c < colCount; c++) {
            const { merge, isCovered } = mergeAt(blk, rowIdx, c);
            // Word adds the cells below a vertical merge itself, and a wide cell replaces its neighbours
            if (isCovered) continue;
            const colSpan = merge?.colSpan || 1;
            cells.push(
              new TableCell({
                width: {
                  size: widths.slice(c, c + colSpan).reduce((a, b) => a + b, 0),
                  type: WidthType.DXA,
                },
                columnSpan: colSpan > 1 ? colSpan : undefined,
                rowSpan: merge && merge.rowSpan > 1 ? merge.rowSpan : undefined,
                borders: cellBorder,
                verticalAlign: isHeader || merge ? VerticalAlign.CENTER : VerticalAlign.TOP,
                margins: isKv ? { left: 0, right: 60 } : { left: 80, right: 80 },
                shading:
                  isHeader && !blk.borderless
                    ? { type: ShadingType.CLEAR, color: 'auto', fill: 'E8EFFF' }
                    : undefined,
                children: [
                  new Paragraph({
                    alignment: isHeader
                      ? AlignmentType.CENTER
                      : toDocxAlign(colSpan > 1 ? 'left' : blk.colAligns?.[c] || 'left'),
                    spacing: { before: 30, after: 30 },
                    children: [
                      new TextRun({
                        text: r[c] || '',
                        font: 'Calibri',
                        size: fontSize,
                        bold: isHeader,
                      }),
                    ],
                  }),
                ],
              }),
            );
          }
          return new TableRow({ children: cells, tableHeader: isHeader, cantSplit: true });
        });

        children.push(
          new Table({
            width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
            columnWidths: widths,
            layout: TableLayoutType.FIXED,
            rows,
          }),
        );
        children.push(new Paragraph({ spacing: { after: 60 }, children: [] }));
      }
    }

    if (children.length === 0) children.push(new Paragraph({ children: [] }));
    return {
      properties: {
        page: {
          size: {
            width: A4_SHORT_TWIPS,
            height: A4_LONG_TWIPS,
            orientation: doc.landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
          },
          margin: {
            top: PAGE_MARGIN_TWIPS,
            right: PAGE_MARGIN_TWIPS,
            bottom: PAGE_MARGIN_TWIPS,
            left: PAGE_MARGIN_TWIPS,
          },
        },
      },
      children,
    };
  };

  const wordDoc = new Document({
    creator: 'KlikDo',
    title: fileName,
    // One section per scanned page, so each page starts on a new sheet with its own orientation
    sections: (Array.isArray(source) ? source : [source]).map((doc) =>
      hasPrintedPage(doc) ? buildWordPage(docx, doc) : buildSection(doc),
    ),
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
  source: StructuredOcrDocument | StructuredOcrDocument[],
  fileName: string,
): Promise<void> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  await loadPageFonts();
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(fileName || 'KlikDo Dokumen');
  pdfDoc.setCreator('KlikDo');

  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  let pageW = 595.28; // A4
  let pageH = 841.89;
  const marginX = 52;
  let maxW = pageW - marginX * 2;
  const marginBottom = 52;

  let page!: ReturnType<typeof pdfDoc.addPage>;
  let cursorY = 0;

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < marginBottom) {
      page = pdfDoc.addPage([pageW, pageH]);
      cursorY = pageH - 52;
    }
  };

  const wrapText = (text: string, font: typeof regular, size: number, limit: number): string[] => {
    const lines: string[] = [];
    let current = '';
    for (const word of sanitizeWinAnsi(text).split(/\s+/).filter(Boolean)) {
      let rest = word;
      const joined = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(joined, size) <= limit) {
        current = joined;
        continue;
      }
      if (current) lines.push(current);
      // Words wider than the cell are cut, so nothing runs into the next column
      while (rest.length > 1 && font.widthOfTextAtSize(rest, size) > limit) {
        let cut = rest.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > limit) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      current = rest;
    }
    if (current) lines.push(current);
    return lines;
  };

  const drawTable = (block: TableBlock) => {
    const colCount = Math.max(1, ...block.rows.map((r) => r.length));
    const isKv = isKeyValueTable(block);
    const widths = resolveColumnWidths(block, colCount, maxW);
    const size = colCount >= 8 ? 8 : colCount >= 6 ? 9 : 10;
    const lineH = size * 1.3;
    const padX = isKv ? 1 : 4;
    const padY = isKv ? 2 : 4;
    const ink = rgb(0.08, 0.11, 0.18);

    const cellsByRow = block.rows.map((row, r) =>
      row.flatMap((text, c) => {
        const { merge, isCovered } = mergeAt(block, r, c);
        if (isCovered) return [];
        const colSpan = merge?.colSpan || 1;
        const isHeader = Boolean(block.hasHeader) && r === 0;
        const font = isHeader ? bold : regular;
        const width = widths.slice(c, c + colSpan).reduce((a, b) => a + b, 0);
        const lines = wrapText(text, font, size, width - padX * 2);
        const align: LayoutAlign = isHeader
          ? 'center'
          : colSpan > 1
            ? 'left'
            : block.colAligns?.[c] || 'left';
        const x = marginX + widths.slice(0, c).reduce((a, b) => a + b, 0);
        return [{ x, width, lines, font, align, isHeader, rowSpan: merge?.rowSpan || 1 }];
      }),
    );
    const heights = cellsByRow.map((cells) => {
      const tallest = Math.max(1, ...cells.map((c) => (c.rowSpan > 1 ? 1 : c.lines.length)));
      return tallest * lineH + padY * 2;
    });

    cellsByRow.forEach((cells, r) => {
      ensureSpace(heights[r]);
      const top = cursorY + size;
      for (const cell of cells) {
        const cellHeight = heights.slice(r, r + cell.rowSpan).reduce((a, b) => a + b, 0);
        if (!block.borderless) {
          page.drawRectangle({
            x: cell.x,
            y: top - cellHeight,
            width: cell.width,
            height: cellHeight,
            borderColor: rgb(0.39, 0.45, 0.55),
            borderWidth: 0.6,
            color: cell.isHeader ? rgb(0.91, 0.94, 1) : undefined,
          });
        }
        cell.lines.forEach((text, i) => {
          const free = cell.width - padX * 2 - cell.font.widthOfTextAtSize(text, size);
          const shift = cell.align === 'right' ? free : cell.align === 'center' ? free / 2 : 0;
          page.drawText(text, {
            x: cell.x + padX + shift,
            y: top - padY - size * 0.95 - i * lineH,
            size,
            font: cell.font,
            color: ink,
          });
        });
      }
      cursorY -= heights[r];
    });
    cursorY -= 10;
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
    const wrapped = wrapText(text, font, size, widthLimit);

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

  for (const doc of Array.isArray(source) ? source : [source]) {
    if (hasPrintedPage(doc)) {
      await addDrawnPage(pdfDoc, drawPage(doc), sanitizeWinAnsi);
      continue;
    }
    pageW = doc.landscape ? 841.89 : 595.28;
    pageH = doc.landscape ? 595.28 : 841.89;
    maxW = pageW - marginX * 2;
    page = pdfDoc.addPage([pageW, pageH]);
    cursorY = pageH - 52;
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

        const half = maxW / 2 - 6;
        const bottoms = (['left', 'right', undefined] as const).map((side) => {
          cursorY = kopStartY;
          for (const ln of blk.lines.filter((l) => l.side === side)) {
            const [x, limit] = side ? [side === 'left' ? marginX : marginX + maxW - half, half] : [textX, textW];
            drawWrapped(ln.text, ln.bold || ln.printed?.bold ? bold : regular, ln.sizePt, side ?? 'center', x, limit);
          }
          return cursorY;
        });
        cursorY = Math.min(...bottoms);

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
        const indent = (blk.indent || 0) * maxW;
        cursorY -= (blk.blankLinesBefore || 0) * 13;
        drawWrapped(
          blk.text,
          blk.bold || blk.printed?.bold ? bold : regular,
          10.5,
          blk.align,
          marginX + indent,
          maxW - indent,
        );
        cursorY -= blk.indent ? 0 : 5;
      } else if (blk.kind === 'table') {
        drawTable(blk);
      }
    }
  }

  const pdfBytes = await pdfDoc.save();
  const safeName = (fileName || 'KlikDo-Rapi').replace(/\.pdf$/i, '');
  triggerDownload(
    new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
    `${safeName}.pdf`,
  );
}
