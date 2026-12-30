import type { OcrLanguage, OcrProgress, StructuredOcrDocument } from '../types/ocr';
import type { LayoutWord } from '../engine/layoutAnalysis';
import { loadPageFonts, textWidth } from '../engine/pageFonts';
import { detectPageLines } from '../engine/tableGrid';
import { buildExcelPage, printSetup } from './excelPage';
import { saveDownloadedBlob } from './fileDownload';
import { buildStructuredDocument } from './layoutReconstructor';
import { runOcrOnCanvas } from './ocrEngine';
import { openPdfForReading } from './pdfFile';
import { isKeyValueTable, parseIndonesianNumber } from './structuredText';

export interface ExtractedPdfPage {
  pageNumber: number;
  source: 'digital' | 'ocr';
  structured: StructuredOcrDocument;
}

/** Splits a PDF text item into words, sharing its width out as the letters of a common font would. */
function pdfItemToWords(
  text: string,
  x: number,
  baseline: number,
  width: number,
  height: number,
): LayoutWord[] {
  const scale = width / Math.max(0.01, textWidth(text, 'Arial', false));
  const at = (index: number) => x + textWidth(text.slice(0, index), 'Arial', false) * scale;
  return [...text.matchAll(/\S+/g)].map((m) => ({
    text: m[0],
    x0: at(m.index),
    x1: at(m.index + m[0].length),
    y0: baseline - height * 0.78,
    y1: baseline + height * 0.22,
    confidence: 100,
  }));
}

/** PDF writers often split one word into several items, so touching pieces are joined again. */
function joinTouchingWords(words: LayoutWord[]): LayoutWord[] {
  const result: LayoutWord[] = [];
  for (const word of words) {
    const last = result[result.length - 1];
    const height = word.y1 - word.y0;
    if (
      last &&
      Math.abs(last.y1 - word.y1) < height * 0.2 &&
      word.x0 - last.x1 < height * 0.12 &&
      word.x0 - last.x1 > -height * 0.3
    ) {
      last.text += word.text;
      last.x1 = Math.max(last.x1, word.x1);
    } else {
      result.push({ ...word });
    }
  }
  return result;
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

  const pdf = await openPdfForReading(file);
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
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({
      scale: Math.min(3, 2100 / Math.max(base.width, base.height)),
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Perangkat tidak dapat menggambar halaman PDF.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;

    const items = textContent.items.flatMap((item) =>
      'str' in item && item.str.trim() ? [item] : [],
    );
    const charCount = items.reduce((sum, item) => sum + item.str.trim().length, 0);
    if (charCount >= 12) {
      // The text layer gives exact words, and the drawn page shows the table borders
      const words = items.flatMap((item) => {
        const height = (Math.hypot(item.transform[2], item.transform[3]) || 11) * viewport.scale;
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        const width = item.width * viewport.scale || item.str.length * height * 0.48;
        return pdfItemToWords(item.str, x, y, width, height);
      });
      const structured = await buildStructuredDocument(
        canvas,
        joinTouchingWords(words),
        detectPageLines(canvas, 0),
        0,
        { widthMm: (base.width / 72) * 25.4, heightMm: (base.height / 72) * 25.4 },
      );
      results.push({ pageNumber: pageNum, source: 'digital', structured });
    } else {
      onProgress({
        status: `Halaman ${pageNum}/${totalPages} berupa scan — menjalankan OCR...`,
        progress: basePct + 3,
      });
      const ocr = await runOcrOnCanvas(canvas, ocrLanguage, (ocrProg) => {
        const slice = Math.round((ocrProg.progress / 100) * (88 / totalPages));
        onProgress({
          status: `OCR Hal ${pageNum}/${totalPages}: ${ocrProg.status}`,
          progress: Math.min(98, basePct + slice),
        });
      });
      results.push({ pageNumber: pageNum, source: 'ocr', structured: ocr.structured });
    }
  }

  onProgress({ status: 'Selesai mengekstrak PDF', progress: 100 });
  return results;
}

/** Spreadsheet rows for on-screen preview. */
export function documentToRows(doc: StructuredOcrDocument): string[][] {
  return doc.blocks.flatMap((block): string[][] => {
    if (block.kind === 'rule') return [];
    if (block.kind === 'kop') return block.lines.map((l) => [l.text]);
    if (block.kind !== 'table') return [[block.text]];
    return isKeyValueTable(block) ? block.rows.map((r) => [r[0], r[2]]) : block.rows;
  });
}

/**
 * Writes scanned pages to a Microsoft Excel (.xlsx) workbook, one sheet per page. A sheet copies the
 * paper: sizes, borders, colours, fonts and the place of every text. Amounts become real numbers that
 * formulas can use. Pages without measurements, or merged into one sheet, get a plain list of rows.
 */
export async function exportStructuredDocumentToExcel(
  docs: StructuredOcrDocument[],
  fileName: string,
  mergeIntoSingleSheet = false,
): Promise<void> {
  // The widths of the page's fonts decide where lines wrap
  await loadPageFonts();
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  type SheetCell = import('write-excel-file/browser').Cell;

  const buildSheet = (pages: StructuredOcrDocument[], sheetName: string) => {
    const data: SheetCell[][] = [];
    const textLengths: number[] = [];
    const noteWidth = (col: number, text: string) => {
      textLengths[col] = Math.max(textLengths[col] || 0, text.length);
    };
    const addGap = () => {
      if (data.length > 0 && data[data.length - 1].length > 0) data.push([]);
    };

    pages.forEach((doc) => {
      addGap();
      for (const block of doc.blocks) {
        if (block.kind === 'rule') continue;
        if (block.kind === 'kop') {
          for (const line of block.lines) {
            data.push([
              { value: line.text, type: String, fontWeight: line.bold ? 'bold' : undefined },
            ]);
          }
          addGap();
          continue;
        }
        if (block.kind !== 'table') {
          const isBold = block.kind === 'heading' || block.bold;
          data.push([{ value: block.text, type: String, fontWeight: isBold ? 'bold' : undefined }]);
          continue;
        }

        addGap();
        const isPairs = isKeyValueTable(block);
        const rows = isPairs ? block.rows.map((r) => [r[0], r[2]]) : block.rows;
        rows.forEach((row, r) => {
          const isHeader = Boolean(block.hasHeader) && r === 0;
          data.push(
            row.map((text, c): SheetCell => {
              const merge = isPairs
                ? undefined
                : block.merges?.find(
                    (m) =>
                      r >= m.row && r < m.row + m.rowSpan && c >= m.col && c < m.col + m.colSpan,
                  );
              if (merge && (merge.row !== r || merge.col !== c)) return null;
              if (!merge || merge.colSpan === 1) noteWidth(c, text);
              const number = isHeader ? null : parseIndonesianNumber(text);
              const align = isPairs ? 'left' : isHeader ? 'center' : block.colAligns?.[c];
              const style = {
                align,
                alignVertical: 'center' as const,
                wrap: true,
                fontWeight: isHeader ? ('bold' as const) : undefined,
                backgroundColor: isHeader ? '#E8EFFF' : undefined,
                ...(block.borderless
                  ? {}
                  : { borderStyle: 'thin' as const, borderColor: '#94A3B8' }),
                columnSpan: merge && merge.colSpan > 1 ? merge.colSpan : undefined,
                rowSpan: merge && merge.rowSpan > 1 ? merge.rowSpan : undefined,
              };
              return number
                ? { value: number.value, type: Number, format: number.format, ...style }
                : { value: text, type: String, ...style };
            }),
          );
        });
        addGap();
      }
    });

    if (data.length === 0) data.push([{ value: '(Tidak ada data)', type: String }]);
    const colCount = Math.max(1, textLengths.length, ...data.map((r) => r.length));
    return {
      sheet: sheetName.slice(0, 31),
      columns: Array.from({ length: colCount }, (_, c) => ({
        width: Math.min(46, Math.max(6, (textLengths[c] || 0) + 3)),
      })),
      data,
    };
  };

  const isMerged = mergeIntoSingleSheet && docs.length > 1;
  const copies = isMerged ? [] : docs.map(buildExcelPage);
  const sheets = isMerged
    ? [buildSheet(docs, 'Data')]
    : docs.map((doc, i) => {
        const name = docs.length > 1 ? `Halaman ${i + 1}` : 'Data';
        const copy = copies[i];
        if (!copy) return buildSheet([doc], name);
        const { data, columns, images } = copy;
        return {
          sheet: name,
          data,
          columns,
          images: images.length > 0 ? images : undefined,
          showGridLines: false,
        };
      });
  const blob = await writeXlsxFile(sheets, { features: [printSetup(copies)] }).toBlob();
  const safeName = (fileName || 'dokumen-excel').replace(/\.(xlsx|pdf)$/i, '');
  saveDownloadedBlob(blob, `${safeName}.xlsx`);
}
