import type { Worker } from 'tesseract.js';
import type { LayoutWord } from './layoutAnalysis';
import type { TableGrid } from './tableGrid';

const MAX_ROWS = 6;
const MARGIN = 24;

/**
 * Copies one row of a table and turns its tint into plain white. Returns null when the row holds no ink.
 */
function cutRow(
  page: HTMLCanvasElement,
  x: number,
  y: number,
  width: number,
  height: number,
): HTMLCanvasElement | null {
  const source = page.getContext('2d', { willReadFrequently: true });
  const row = document.createElement('canvas');
  row.width = width + MARGIN * 2;
  row.height = height + MARGIN * 2;
  const ctx = row.getContext('2d', { willReadFrequently: true });
  if (!source || !ctx || width < 20 || height < 12) return null;
  const image = source.getImageData(x, y, width, height);
  const d = image.data;
  const counts = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) counts[d[i]]++;
  const total = d.length / 4;
  let background = 0;
  for (let below = counts[0]; below < total / 2; below += counts[++background]);
  const white = background * 0.8;
  let ink = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] < white * 0.5) ink++;
    d[i] = d[i + 1] = d[i + 2] = Math.min(255, (d[i] * 255) / Math.max(1, white));
  }
  if (background < 120 || ink < total * 0.004) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, row.width, row.height);
  ctx.putImageData(image, MARGIN, MARGIN);
  return row;
}

/**
 * Reads table rows again that hold ink but gave no words. The grey or coloured header of a table on a
 * photo has a texture that can make Tesseract take the whole row for a picture.
 */
export async function rereadEmptyRows(
  worker: Worker,
  page: HTMLCanvasElement,
  words: LayoutWord[],
  grids: TableGrid[],
): Promise<LayoutWord[]> {
  const found: LayoutWord[] = [];
  let rowsLeft = MAX_ROWS;
  for (const grid of grids) {
    const rowOf = (w: LayoutWord) => grid.cellAt((w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2)?.row;
    const filled = new Set(words.map(rowOf));
    for (let r = 0; r < grid.rowCount && rowsLeft > 0; r++) {
      if (filled.has(r) || !grid.cells.some((c) => c.row === r && c.rowSpan === 1)) continue;
      const x = Math.max(0, Math.round(grid.x0));
      const y = Math.max(0, Math.round(grid.ys[r]) - 4);
      const row = cutRow(
        page,
        x,
        y,
        Math.min(page.width, Math.round(grid.x1)) - x,
        Math.min(page.height, Math.round(grid.ys[r + 1]) + 4) - y,
      );
      if (!row) continue;
      rowsLeft--;
      const result = await worker.recognize(row, {}, { text: false, blocks: true });
      for (const block of result.data.blocks || []) {
        for (const line of block.paragraphs.flatMap((p) => p.lines)) {
          for (const w of line.words) {
            const word: LayoutWord = {
              text: w.text,
              confidence: w.confidence,
              x0: w.bbox.x0 - MARGIN + x,
              y0: w.bbox.y0 - MARGIN + y,
              x1: w.bbox.x1 - MARGIN + x,
              y1: w.bbox.y1 - MARGIN + y,
            };
            if (w.confidence >= 50 && /[\p{L}\d]/u.test(w.text) && rowOf(word) === r) found.push(word);
          }
        }
      }
    }
  }
  return found.length > 0 ? [...words, ...found] : words;
}
