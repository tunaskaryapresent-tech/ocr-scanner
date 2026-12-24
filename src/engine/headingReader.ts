import type { Worker } from 'tesseract.js';
import type { LayoutWord } from './layoutAnalysis';

/** Letter heights, in pixels, that Tesseract reads most reliably; the second is for a failed first try */
const TARGET_HEIGHTS = [34, 46];
const ROW_HEIGHT = 120;
const MARGIN = 40;
const MAX_HEADINGS = 12;
const MIN_CONFIDENCE = 72;
const INK = 110;

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Heading extends Box {
  letters: Box[];
  /** Height of its capital letters */
  height: number;
}

/** Copies one horizontal part of a heading to the sheet, so that wide letter spacing can be closed up. */
interface Slice {
  from: number;
  to: number;
  at: number;
}

const heightOf = (b: Box) => b.y1 - b.y0;
const widthOf = (b: Box) => b.x1 - b.x0;

/** Bounding boxes of connected ink, found on runs of dark pixels per row. */
function findInkBoxes(data: Uint8ClampedArray, width: number, height: number): Box[] {
  const parent: number[] = [];
  const boxes: Box[] = [];
  const find = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  let above: { from: number; to: number; id: number }[] = [];
  for (let y = 0; y < height; y++) {
    const row: { from: number; to: number; id: number }[] = [];
    let k = 0;
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4] >= INK) continue;
      const from = x;
      while (x < width && data[(y * width + x) * 4] < INK) x++;
      const to = x;
      let id = -1;
      while (k < above.length && above[k].to < from) k++;
      for (let j = k; j < above.length && above[j].from <= to; j++) {
        const root = find(above[j].id);
        if (id < 0) id = root;
        else if (id !== root) {
          parent[root] = id;
          const a = boxes[id];
          const b = boxes[root];
          boxes[id] = {
            x0: Math.min(a.x0, b.x0),
            y0: Math.min(a.y0, b.y0),
            x1: Math.max(a.x1, b.x1),
            y1: Math.max(a.y1, b.y1),
          };
        }
      }
      if (id < 0) {
        id = parent.length;
        parent.push(id);
        boxes.push({ x0: from, y0: y, x1: to, y1: y + 1 });
      } else {
        const b = boxes[id];
        b.x0 = Math.min(b.x0, from);
        b.x1 = Math.max(b.x1, to);
        b.y1 = y + 1;
      }
      row.push({ from, to, id });
    }
    above = row;
  }
  return boxes.filter((_, i) => parent[i] === i);
}

/** Finds rows of letters that are clearly larger than the text of the page. */
function findHeadings(boxes: Box[], pageWidth: number): Heading[] {
  const heights = boxes
    .filter((b) => heightOf(b) >= 9 && heightOf(b) <= 120 && widthOf(b) <= heightOf(b) * 3)
    .map(heightOf)
    .sort((a, b) => a - b);
  if (heights.length === 0) return [];
  // Capitals and tall letters of the running text; a page with little else than a heading has none
  const body = heights.length < 40 ? 26 : heights[Math.floor(heights.length * 0.7)];
  const minHeight = Math.max(30, body * 1.3);
  const isLetter = (b: Box) =>
    heightOf(b) <= pageWidth * 0.16 && widthOf(b) <= heightOf(b) * 3.2 && widthOf(b) >= 3;
  const large = boxes
    .filter((b) => heightOf(b) >= minHeight && isLetter(b))
    .sort((a, b) => a.x0 - b.x0);

  const rows: Box[][] = [];
  for (const box of large) {
    const row = rows.find((r) => {
      const last = r[r.length - 1];
      const tallest = Math.max(heightOf(box), heightOf(last));
      const overlap = Math.min(box.y1, last.y1) - Math.max(box.y0, last.y0);
      return (
        overlap >= tallest * 0.55 &&
        Math.min(heightOf(box), heightOf(last)) >= tallest * 0.55 &&
        box.x0 - last.x1 <= tallest * 2.2
      );
    });
    if (row) row.push(box);
    else rows.push([box]);
  }

  return rows
    .filter((r) => r.length >= 2)
    .map((r) => {
      const y0 = Math.min(...r.map((b) => b.y0));
      const y1 = Math.max(...r.map((b) => b.y1));
      const sorted = r.map(heightOf).sort((a, b) => a - b);
      const height = sorted[Math.floor((sorted.length - 1) * 0.8)];
      // Letters just under the size limit continue the row on both sides
      const beside = boxes.filter(
        (b) =>
          b.y0 >= y0 - height * 0.35 &&
          b.y1 <= y1 + height * 0.35 &&
          heightOf(b) >= height * 0.5 &&
          isLetter(b),
      );
      let x0 = r[0].x0;
      let x1 = Math.max(...r.map((b) => b.x1));
      for (let size = 0; size !== x1 - x0; ) {
        size = x1 - x0;
        for (const b of beside) {
          if (b.x1 < x0 - height * 0.9 || b.x0 > x1 + height * 0.9) continue;
          x0 = Math.min(x0, b.x0);
          x1 = Math.max(x1, b.x1);
        }
      }
      // Small letters, dots and commas belong to the heading when they stand between its large letters
      const letters = boxes.filter(
        (b) =>
          b.y0 >= y0 - height * 0.35 &&
          b.y1 <= y1 + height * 0.35 &&
          b.x0 >= x0 - 2 &&
          b.x1 <= x1 + height * 0.5 &&
          heightOf(b) >= height * 0.1,
      );
      return {
        x0: Math.min(...letters.map((b) => b.x0)),
        y0: Math.min(...letters.map((b) => b.y0)),
        x1: Math.max(...letters.map((b) => b.x1)),
        y1: Math.max(...letters.map((b) => b.y1)),
        letters,
        height,
      };
    })
    .filter((h) => {
      // A few tall marks in a line of normal text do not make it a heading
      const tall = h.letters.filter((b) => heightOf(b) >= minHeight).length;
      const others = h.letters.filter((b) => heightOf(b) >= body * 0.8).length - tall;
      return tall >= others;
    })
    .slice(0, MAX_HEADINGS);
}

/** Splits a heading at the empty strips between its letters and closes them up when they are wide. */
function planSlices(heading: Heading, scale: number): Slice[] {
  const spans: { x0: number; x1: number }[] = [];
  for (const b of [...heading.letters].sort((a, c) => a.x0 - c.x0)) {
    const last = spans[spans.length - 1];
    if (last && b.x0 <= last.x1) last.x1 = Math.max(last.x1, b.x1);
    else spans.push({ x0: b.x0, x1: b.x1 });
  }
  const gaps = spans.slice(1).map((s, i) => s.x0 - spans[i].x1);
  const sorted = [...gaps].sort((a, b) => a - b);
  const usual = sorted[Math.floor(sorted.length * 0.4)] || 0;
  const normal = heading.height * 0.13;
  const excess = usual > heading.height * 0.26 ? usual - normal : 0;

  const slices: Slice[] = [];
  let at = MARGIN;
  spans.forEach((span, i) => {
    const gap = i === 0 ? 0 : Math.max(1, gaps[i - 1] - excess);
    // With the letter spacing gone, whatever is still wide is the space between two words
    const isSpace = excess > 0 && gap > normal * 2;
    at += (isSpace ? Math.max(gap, heading.height * 0.42) : gap) * scale;
    slices.push({ from: span.x0, to: span.x1, at });
    at += (span.x1 - span.x0) * scale;
  });
  return slices;
}

/** Turns a position on the sheet back into a position on the page. */
function toPageX(slices: Slice[], scale: number, x: number): number {
  let best = slices[0];
  for (const s of slices) if (s.at <= x + 1) best = s;
  return Math.round(Math.max(best.from, Math.min(best.to, best.from + (x - best.at) / scale)));
}

interface Reading {
  words: LayoutWord[];
  confidence: number;
}

/** Puts every heading on its own row of a sheet, at the given letter height, and reads the sheet. */
async function readSheet(
  worker: Worker,
  page: HTMLCanvasElement,
  headings: Heading[],
  letterHeight: number,
): Promise<Reading[]> {
  const plans = headings.map((heading) => {
    const scale = letterHeight / heading.height;
    return { heading, scale, slices: planSlices(heading, scale) };
  });
  const sheet = document.createElement('canvas');
  sheet.width = Math.ceil(
    Math.max(
      ...plans.map(({ slices, scale }) => {
        const last = slices[slices.length - 1];
        return last.at + (last.to - last.from) * scale;
      }),
    ) + MARGIN,
  );
  sheet.height = ROW_HEIGHT * plans.length + MARGIN;
  const found: LayoutWord[][] = plans.map(() => []);
  const ctx = sheet.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.imageSmoothingQuality = 'high';
    const topOf = (row: number) =>
      MARGIN / 2 +
      row * ROW_HEIGHT +
      (ROW_HEIGHT - heightOf(plans[row].heading) * plans[row].scale) / 2;
    plans.forEach(({ heading, scale, slices }, row) => {
      for (const s of slices) {
        ctx.drawImage(
          page,
          s.from,
          heading.y0,
          s.to - s.from,
          heightOf(heading),
          s.at,
          topOf(row),
          (s.to - s.from) * scale,
          heightOf(heading) * scale,
        );
      }
    });

    const result = await worker.recognize(sheet, {}, { text: false, blocks: true });
    const read = (result.data.blocks || []).flatMap((block) =>
      block.paragraphs.flatMap((para) => para.lines.flatMap((line) => line.words)),
    );
    for (const { text, bbox, confidence } of read) {
      const row = Math.floor(((bbox.y0 + bbox.y1) / 2 - MARGIN / 2) / ROW_HEIGHT);
      if (!found[row] || !text.trim()) continue;
      const { heading, scale, slices } = plans[row];
      found[row].push({
        text: text.trim(),
        x0: toPageX(slices, scale, bbox.x0),
        x1: toPageX(slices, scale, bbox.x1),
        y0: Math.round(heading.y0 + (bbox.y0 - topOf(row)) / scale),
        y1: Math.round(heading.y0 + (bbox.y1 - topOf(row)) / scale),
        confidence: Math.round(confidence),
      });
    }
  }
  return found.map((words) => {
    const letters = words.reduce((n, w) => n + w.text.length, 0);
    const sum = words.reduce((n, w) => n + w.confidence * w.text.length, 0);
    return { words, confidence: sum / Math.max(1, letters) };
  });
}

/** Drawings, stamps and signatures give scraps, and those stay with the normal reading. */
function isReadable({ words, confidence }: Reading): boolean {
  return (
    confidence >= MIN_CONFIDENCE && /[\p{L}\d]{2}/u.test(words.map((w) => w.text).join(''))
  );
}

/**
 * Reads large headings on their own. Tesseract judges a page by its running text and drops letters that
 * are much larger, or splits them up ("INVOICE" became "| NV OICE"). Here every heading is brought to
 * the size of normal text, with wide letter spacing closed up. The headings that were read well are
 * wiped from the page, so that they do not disturb the reading of the rest.
 */
export async function readHeadings(
  worker: Worker,
  page: HTMLCanvasElement,
): Promise<{ words: LayoutWord[]; page: HTMLCanvasElement }> {
  const nothing = { words: [], page };
  const pageCtx = page.getContext('2d', { willReadFrequently: true });
  if (!pageCtx) return nothing;
  const image = pageCtx.getImageData(0, 0, page.width, page.height);
  let open = findHeadings(findInkBoxes(image.data, page.width, page.height), page.width);
  if (open.length === 0) return nothing;

  const cleaned = document.createElement('canvas');
  cleaned.width = page.width;
  cleaned.height = page.height;
  const ctx = cleaned.getContext('2d', { willReadFrequently: true });
  if (!ctx) return nothing;
  ctx.drawImage(page, 0, 0);
  ctx.fillStyle = '#ffffff';
  const words: LayoutWord[] = [];
  for (const letterHeight of TARGET_HEIGHTS) {
    if (open.length === 0) break;
    const readings = await readSheet(worker, page, open, letterHeight);
    readings.forEach((reading, i) => {
      if (!isReadable(reading)) return;
      words.push(...reading.words);
      for (const b of open[i].letters) {
        ctx.fillRect(b.x0 - 3, b.y0 - 3, widthOf(b) + 6, heightOf(b) + 6);
      }
    });
    open = open.filter((_, i) => !isReadable(readings[i]));
  }
  return words.length > 0 ? { words, page: cleaned } : nothing;
}
