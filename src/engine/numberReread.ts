import type { Worker } from 'tesseract.js';
import type { LayoutWord } from './layoutAnalysis';

const SCALE = 2;
const ROW_GAP = 26;
const MAX_WORDS = 220;

const isNumberLike = (text: string) =>
  /\d/.test(text) &&
  text.length <= 16 &&
  (text.match(/[\d.,%]/g)?.length || 0) >= text.length * 0.7;

/**
 * Decides between two readings of one number. The second one is used only when it agrees on the digits
 * and adds a lost separator, or when one reading shows that the last two digits were a percent sign.
 */
function chooseReading(first: string, second: string): string {
  const digits = (t: string) => t.replace(/\D/g, '');
  const marks = (t: string) => t.length - digits(t).length;
  if (digits(first) === digits(second)) return marks(second) > marks(first) ? second : first;
  const isMisreadPercent =
    second.endsWith('%') &&
    /^\d{2}$/.test(first.slice(second.length - 1)) &&
    first.startsWith(second.slice(0, -1));
  return isMisreadPercent ? second : first;
}

/**
 * Reads the numbers on a page a second time, enlarged and one per row on a single sheet. Commas,
 * points and percent signs are only a few pixels large and are easily lost in the first pass.
 */
export async function rereadNumbers(
  worker: Worker,
  page: HTMLCanvasElement,
  words: LayoutWord[],
): Promise<LayoutWord[]> {
  const targets = words.filter((w) => isNumberLike(w.text)).slice(0, MAX_WORDS);
  if (targets.length === 0) return words;

  const heights = targets.map((w) => w.y1 - w.y0).sort((a, b) => a - b);
  const typical = heights[heights.length >> 1];
  const usable = targets.filter((w) => w.y1 - w.y0 <= typical * 1.8);
  const rowHeight = Math.round(typical * 1.8 * SCALE) + ROW_GAP;
  const margin = Math.round(typical * 0.22);
  const sheet = document.createElement('canvas');
  sheet.width = Math.round(Math.max(...usable.map((w) => w.x1 - w.x0 + margin * 2)) * SCALE) + 80;
  sheet.height = rowHeight * usable.length + 40;
  const ctx = sheet.getContext('2d');
  if (!ctx) return words;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.imageSmoothingQuality = 'high';
  usable.forEach((w, i) => {
    const width = w.x1 - w.x0 + margin * 2;
    const height = w.y1 - w.y0 + margin * 2;
    ctx.drawImage(
      page,
      w.x0 - margin,
      w.y0 - margin,
      width,
      height,
      40,
      20 + i * rowHeight + (rowHeight - height * SCALE) / 2,
      width * SCALE,
      height * SCALE,
    );
  });

  await worker.setParameters({ tessedit_char_whitelist: '0123456789.,%-/()' });
  try {
    const result = await worker.recognize(sheet, {}, { text: false, blocks: true });
    const rows = new Map<number, { text: string; confidence: number }>();
    for (const block of result.data.blocks || []) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
          const row = Math.floor(((line.bbox.y0 + line.bbox.y1) / 2 - 20) / rowHeight);
          const text = line.words.map((w) => w.text).join('');
          const confidence = Math.min(...line.words.map((w) => w.confidence));
          rows.set(row, { text, confidence });
        }
      }
    }
    const replaced = new Map<LayoutWord, LayoutWord>();
    usable.forEach((word, i) => {
      const second = rows.get(i);
      if (!second || second.confidence < 60) return;
      const text = chooseReading(word.text, second.text);
      if (text !== word.text) replaced.set(word, { ...word, text });
    });
    return words.map((w) => replaced.get(w) || w);
  } finally {
    await worker.setParameters({ tessedit_char_whitelist: '' });
  }
}
