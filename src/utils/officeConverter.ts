import type { OcrLanguage, OcrProgress } from '../types/ocr';
import { runOcrOnCanvas } from './ocrEngine';

export interface ExtractedParagraph {
  text: string;
  isHeading: boolean;
}

export interface ExtractedPdfPage {
  pageNumber: number;
  source: 'digital' | 'ocr';
  paragraphs: ExtractedParagraph[];
  rows: string[][];
}

interface PositionedToken {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Splits plain or OCR text into clean tabular rows for Excel export.
 * Recognizes tab-separated, pipe-separated, multi-space columns, and "Key : Value" / price pairs.
 */
export function parseTextToTableRows(text: string): string[][] {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  return lines.map((line) => {
    if (line.includes('\t')) {
      return line.split('\t').map((c) => c.trim());
    }
    if (line.includes('|')) {
      return line
        .split('|')
        .map((c) => c.trim())
        .filter((c, i, arr) => !(c === '' && (i === 0 || i === arr.length - 1)));
    }
    if (/\s{2,}/.test(line)) {
      return line.split(/\s{2,}/).map((c) => c.trim());
    }
    // Common receipt/invoice format: "Item name   Rp 48.000"
    const rpMatch = line.match(/^(.*?)\s+(Rp\.?\s*[\d.,]+)$/i);
    if (rpMatch && rpMatch[1].trim()) {
      return [rpMatch[1].trim(), rpMatch[2].trim()];
    }
    // Common form format: "No. Transaksi : INV-2026-0841"
    const kvMatch = line.match(/^([^:]{2,36})\s*:\s*(.+)$/);
    if (kvMatch) {
      return [kvMatch[1].trim(), kvMatch[2].trim()];
    }
    return [line];
  });
}

function buildPageFromTokens(tokens: PositionedToken[], pageNumber: number): ExtractedPdfPage {
  if (tokens.length === 0) {
    return { pageNumber, source: 'digital', paragraphs: [], rows: [] };
  }

  // Median font height for heading & gap detection
  const heights = tokens.map((t) => t.height).sort((a, b) => a - b);
  const medianH = Math.max(8, heights[Math.floor(heights.length / 2)] || 11);

  // Sort top-to-bottom (higher y first in PDF coordinates), then left-to-right
  const sorted = [...tokens].sort((a, b) => {
    if (Math.abs(a.y - b.y) > medianH * 0.52) return b.y - a.y;
    return a.x - b.x;
  });

  // Group tokens into visual lines
  const lines: { y: number; height: number; items: PositionedToken[] }[] = [];
  for (const token of sorted) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && Math.abs(lastLine.y - token.y) <= Math.max(4, medianH * 0.55)) {
      lastLine.items.push(token);
      lastLine.height = Math.max(lastLine.height, token.height);
    } else {
      lines.push({ y: token.y, height: token.height, items: [token] });
    }
  }

  // Build clean Word paragraphs & Excel rows
  const paragraphs: ExtractedParagraph[] = [];
  const rows: string[][] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    line.items.sort((a, b) => a.x - b.x);

    // Reconstruct text with natural spacing AND split into Excel columns by X-gaps
    let lineText = '';
    const cells: string[] = [];
    let currentCell = '';

    for (let j = 0; j < line.items.length; j++) {
      const item = line.items[j];
      const text = item.str;
      if (j === 0) {
        lineText = text;
        currentCell = text;
        continue;
      }

      const prev = line.items[j - 1];
      const prevEnd = prev.x + prev.width;
      const gap = item.x - prevEnd;
      const charW = Math.max(3.5, prev.height * 0.45);

      if (gap > Math.max(14, charW * 3.0)) {
        // Large horizontal gap => new Excel column
        cells.push(currentCell.trim());
        currentCell = text;
        lineText += '   ' + text;
      } else if (gap > charW * 0.35 && !lineText.endsWith(' ') && !text.startsWith(' ')) {
        currentCell += ' ' + text;
        lineText += ' ' + text;
      } else {
        currentCell += text;
        lineText += text;
      }
    }

    if (currentCell.trim()) cells.push(currentCell.trim());

    const trimmedLine = lineText.trim();
    if (!trimmedLine) continue;

    rows.push(cells.length > 0 ? cells : [trimmedLine]);

    const isHeading = line.height >= medianH * 1.24 && trimmedLine.length <= 120;
    const prevLine = i > 0 ? lines[i - 1] : null;
    const verticalGap = prevLine ? prevLine.y - line.y : 0;
    const startsNewPara =
      paragraphs.length === 0 ||
      isHeading ||
      paragraphs[paragraphs.length - 1].isHeading ||
      verticalGap > medianH * 1.65 ||
      cells.length >= 2 ||
      /^(\d+[.)]|[-•*])\s/.test(trimmedLine);

    if (startsNewPara) {
      paragraphs.push({ text: trimmedLine, isHeading });
    } else {
      paragraphs[paragraphs.length - 1].text += ' ' + trimmedLine;
    }
  }

  return { pageNumber, source: 'digital', paragraphs, rows };
}

/**
 * Extracts text paragraphs and table rows from every page of a PDF file.
 * Digital PDFs are parsed directly via pdfjs-dist; scanned image-only PDFs automatically fall back to OCR.
 */
export async function extractPdfDocument(
  file: File,
  ocrLanguage: OcrLanguage,
  onProgress: (p: OcrProgress) => void,
): Promise<ExtractedPdfPage[]> {
  onProgress({ status: 'Memuat pembaca PDF...', progress: 5 });

  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const results: ExtractedPdfPage[] = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const basePct = Math.round(((pageNum - 1) / totalPages) * 90) + 5;
    onProgress({
      status: `Membaca halaman ${pageNum} dari ${totalPages}...`,
      progress: basePct,
    });

    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();

    const tokens: PositionedToken[] = [];
    let rawCharCount = 0;

    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      const str = item.str;
      if (!str || !str.trim()) continue;
      rawCharCount += str.trim().length;
      const tr = item.transform;
      const height = Math.hypot(tr[2], tr[3]) || Math.abs(tr[0]) || 11;
      tokens.push({
        str,
        x: tr[4],
        y: tr[5],
        width: item.width || str.length * height * 0.48,
        height,
      });
    }

    if (rawCharCount >= 12) {
      results.push(buildPageFromTokens(tokens, pageNum));
    } else {
      // Scanned PDF page: render to offscreen canvas and run OCR automatically
      onProgress({
        status: `Halaman ${pageNum}/${totalPages} berupa scan — menjalankan OCR...`,
        progress: basePct + 3,
      });

      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');

      if (ctx) {
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        const ocr = await runOcrOnCanvas(canvas, ocrLanguage, (ocrProg) => {
          const slice = Math.round((ocrProg.progress / 100) * (88 / totalPages));
          onProgress({
            status: `OCR Hal ${pageNum}/${totalPages}: ${ocrProg.status}`,
            progress: Math.min(98, basePct + slice),
          });
        });

        const cleanLines = ocr.text
          .replace(/\r\n/g, '\n')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);

        results.push({
          pageNumber: pageNum,
          source: 'ocr',
          paragraphs: cleanLines.map((line, idx) => ({
            text: line,
            isHeading: idx === 0 && line.length <= 70,
          })),
          rows: parseTextToTableRows(ocr.text),
        });
      } else {
        results.push({ pageNumber: pageNum, source: 'ocr', paragraphs: [], rows: [] });
      }
    }
  }

  onProgress({ status: 'Selesai mengekstrak PDF', progress: 100 });
  return results;
}

/**
 * Exports extracted pages or plain text into a native Microsoft Word (.docx) document.
 */
export async function exportToWordDocx(
  pages: ExtractedPdfPage[],
  fileName: string,
): Promise<void> {
  const { Document, HeadingLevel, Packer, PageBreak, Paragraph, TextRun } = await import('docx');

  const children: InstanceType<typeof Paragraph>[] = [];

  pages.forEach((page, pageIdx) => {
    if (pageIdx > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    if (page.paragraphs.length === 0) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: '(Halaman kosong)', italics: true, color: '64748B' })],
        }),
      );
      return;
    }

    for (const para of page.paragraphs) {
      if (para.isHeading) {
        children.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 120 },
            children: [
              new TextRun({
                text: para.text,
                bold: true,
                font: 'Calibri',
              }),
            ],
          }),
        );
      } else {
        children.push(
          new Paragraph({
            spacing: { after: 140, line: 276 },
            children: [
              new TextRun({
                text: para.text,
                font: 'Calibri',
                size: 22, // 11pt
              }),
            ],
          }),
        );
      }
    }
  });

  const doc = new Document({
    creator: 'CamScan Lite',
    title: fileName,
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(doc);
  const safeName = (fileName || 'dokumen-word').replace(/\.(docx|pdf)$/i, '');
  triggerDownload(blob, `${safeName}.docx`);
}

export async function exportPlainTextToWordDocx(text: string, fileName: string): Promise<void> {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const page: ExtractedPdfPage = {
    pageNumber: 1,
    source: 'ocr',
    paragraphs: lines.map((line, i) => ({
      text: line,
      isHeading: i === 0 && line.length <= 75,
    })),
    rows: parseTextToTableRows(text),
  };

  await exportToWordDocx([page], fileName);
}

/**
 * Exports extracted tabular rows into a native Microsoft Excel (.xlsx) workbook.
 * Supports merging all pages into 1 sheet or splitting each PDF page into its own sheet.
 */
export async function exportToExcelXlsx(
  pages: ExtractedPdfPage[],
  fileName: string,
  mergeIntoSingleSheet = false,
): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  type CellType = import('write-excel-file/browser').Cell;

  const toCell = (raw: string, isHeader: boolean): CellType => {
    const trimmed = raw.trim();
    // Parse plain integers/decimals as Excel numbers while preserving IDs/phone numbers starting with 0
    const isNumeric =
      /^-?\d+(\.\d+)?$/.test(trimmed) &&
      trimmed.length <= 14 &&
      !(trimmed.length > 1 && trimmed.startsWith('0') && !trimmed.startsWith('0.'));

    const style = {
      fontWeight: isHeader ? ('bold' as const) : undefined,
      backgroundColor: isHeader ? '#E6F7F3' : undefined,
      wrap: true,
    };

    if (isNumeric) {
      return { value: Number(trimmed), type: Number, ...style };
    }
    return { value: trimmed, type: String, ...style };
  };

  const buildSheet = (rows: string[][], sheetName: string) => {
    const safeRows = rows.length > 0 ? rows : [['(Tidak ada data)']];
    const maxCols = Math.max(1, ...safeRows.map((r) => r.length));

    const colWidths = Array.from({ length: maxCols }, (_, colIdx) => {
      let maxLen = 10;
      for (const r of safeRows) {
        const len = (r[colIdx] || '').length;
        if (len > maxLen) maxLen = len;
      }
      return { width: Math.min(48, maxLen + 4) };
    });

    const data = safeRows.map((row, rowIdx) => {
      const padded = Array.from({ length: maxCols }, (_, i) => row[i] || '');
      return padded.map((cell) => toCell(cell, rowIdx === 0));
    });

    return {
      sheet: sheetName.slice(0, 31),
      columns: colWidths,
      data,
    };
  };

  const safeName = (fileName || 'dokumen-excel').replace(/\.(xlsx|pdf)$/i, '');

  if (mergeIntoSingleSheet || pages.length <= 1) {
    const mergedRows: string[][] = [];
    pages.forEach((p, idx) => {
      if (idx > 0 && p.rows.length > 0) {
        mergedRows.push([]);
      }
      mergedRows.push(...p.rows);
    });
    const sheet = buildSheet(mergedRows, 'Data');
    await writeXlsxFile([sheet]).toFile(`${safeName}.xlsx`);
  } else {
    const sheets = pages.map((p) => buildSheet(p.rows, `Halaman ${p.pageNumber}`));
    await writeXlsxFile(sheets).toFile(`${safeName}.xlsx`);
  }
}

export async function exportPlainTextToExcelXlsx(text: string, fileName: string): Promise<void> {
  const page: ExtractedPdfPage = {
    pageNumber: 1,
    source: 'ocr',
    paragraphs: [],
    rows: parseTextToTableRows(text),
  };
  await exportToExcelXlsx([page], fileName, true);
}
