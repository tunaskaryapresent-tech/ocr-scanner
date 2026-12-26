import type {
  PrintedCell,
  PrintedFont,
  PrintedPage,
  PrintedPicture,
  PrintedText,
  StructuredBlock,
} from '../types/ocr';
import { groupWordsIntoLines, type LayoutWord } from './layoutAnalysis';
import { isKeyValueTable } from '../utils/structuredText';
import type { PageLines } from './tableGrid';

export interface PageSizeMm {
  widthMm: number;
  heightMm: number;
}

type Rgb = [number, number, number];
type FontName = PrintedFont;

const PT_PER_MM = 72 / 25.4;
/** Font size at which glyphs are drawn for comparing them with the page */
const PROBE = 64;
const FALLBACKS: Record<FontName, string> = {
  Arial: 'Arial, Helvetica, "Liberation Sans", sans-serif',
  'Times New Roman': '"Times New Roman", Times, "Liberation Serif", serif',
};

const PAPERS: { paper: PrintedPage['paper']; widthMm: number; heightMm: number }[] = [
  { paper: 'A4', widthMm: 210, heightMm: 297 },
  { paper: 'F4', widthMm: 215, heightMm: 330 },
  { paper: 'Letter', widthMm: 215.9, heightMm: 279.4 },
];

const luminance = ([r, g, b]: Rgb) => 0.299 * r + 0.587 * g + 0.114 * b;
const chroma = (c: Rgb) => Math.max(...c) - Math.min(...c);
const toHex = (c: Rgb) =>
  `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? 0;
}

/**
 * Decides the real size of the paper. A photo has no scale, so the shape of the page picks A4, F4 or
 * Letter. Any other shape is taken as a size of its own, on which the running text measures 10 pt.
 */
function choosePaper(width: number, height: number, capHeight: number): Omit<PrintedPage, 'font' | 'pictures'> {
  const isLandscape = width > height;
  const ratio = Math.min(width, height) / Math.max(width, height);
  const closest = PAPERS.map((p) => ({ ...p, off: Math.abs(p.widthMm / p.heightMm - ratio) })).sort(
    (a, b) => a.off - b.off,
  )[0];
  if (closest.off <= 0.035) {
    const { paper, widthMm, heightMm } = closest;
    return isLandscape
      ? { paper, widthMm: heightMm, heightMm: widthMm }
      : { paper, widthMm, heightMm };
  }
  // Capitals are 0.72 of the font size
  const mmPerPixel = capHeight > 0 ? (10 * 0.72) / PT_PER_MM / capHeight : Infinity;
  const limit = Math.min(
    (isLandscape ? 297 : 210) / width,
    (isLandscape ? 210 : 297) / height,
  );
  const scale = Math.max(limit * 0.25, Math.min(limit, mmPerPixel));
  return { paper: 'custom', widthMm: width * scale, heightMm: height * scale };
}

/** Reads colours and ink from the scanned page. */
class PageReader {
  private readonly data: Uint8ClampedArray;
  private readonly width: number;
  private readonly height: number;
  /** Contrast of solid black on this page */
  fullContrast = 0;
  private readonly probe = document.createElement('canvas');

  constructor(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
    this.width = canvas.width;
    this.height = canvas.height;
    this.data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  }

  pixels(x0: number, y0: number, x1: number, y1: number, maxCount = 4000): Rgb[] {
    const left = Math.max(0, Math.round(x0));
    const top = Math.max(0, Math.round(y0));
    const right = Math.min(this.width, Math.round(x1));
    const bottom = Math.min(this.height, Math.round(y1));
    const step = Math.max(1, Math.floor(Math.sqrt(((right - left) * (bottom - top)) / maxCount)));
    const result: Rgb[] = [];
    for (let y = top; y < bottom; y += step) {
      for (let x = left; x < right; x += step) {
        const i = (y * this.width + x) * 4;
        result.push([this.data[i], this.data[i + 1], this.data[i + 2]]);
      }
    }
    return result;
  }

  /** The colour that covers most of an area; text covers less than half of it. */
  background(x0: number, y0: number, x1: number, y1: number): Rgb {
    const all = this.pixels(x0, y0, x1, y1, 900);
    return [0, 1, 2].map((c) => median(all.map((p) => p[c]))) as Rgb;
  }

  /** The colour of the ink: the pixels that differ most from the background. */
  ink(box: PrintedText, background: Rgb): Rgb {
    const all = this.pixels(box.x, box.y, box.x + box.width, box.y + box.height);
    const distance = (p: Rgb) => Math.abs(luminance(p) - luminance(background)) + chroma(p) * 0.3;
    const strongest = all.sort((a, b) => distance(b) - distance(a));
    const used = strongest.slice(0, Math.max(1, Math.round(all.length * 0.06)));
    return [0, 1, 2].map((c) => used.reduce((n, p) => n + p[c], 0) / used.length) as Rgb;
  }

  /** Looks for a line drawn just below a text. */
  hasUnderline(box: PrintedText, paper: Rgb): boolean {
    // Letters reach into a thin strip here and there; an underline does so along the whole text
    const count = Math.max(8, Math.floor(box.width / 4));
    const strip = Math.max(3, box.height * 0.14);
    for (let y = box.y + box.height * 0.55; y < box.y + box.height * 1.4; y += strip / 2) {
      let inked = 0;
      for (let i = 0; i < count; i++) {
        const x = box.x + (box.width * i) / count;
        const column = this.pixels(x, y, x + 1, y + strip);
        if (column.some((p) => luminance(paper) - luminance(p) > 60)) inked++;
      }
      if (inked >= count * 0.92) return true;
    }
    return false;
  }

  /** Compares a word on the page with the same word drawn in a font. */
  compare(word: LayoutWord, font: FontName): { likeness: number; weight: number } | null {
    const w = 96;
    const h = 24;
    const page = this.inkMap(word, w, h);
    const regular = this.drawnMap(word.text, font, false, w, h);
    const bold = this.drawnMap(word.text, font, true, w, h);
    if (!page || !regular || !bold) return null;
    const sum = (m: Float32Array) => m.reduce((a, b) => a + b, 0);
    const spread = sum(bold) - sum(regular);
    if (spread <= 0) return null;
    return {
      likeness: Math.max(correlation(page, regular), correlation(page, bold)),
      weight: (sum(page) - sum(regular)) / spread,
    };
  }

  /**
   * Thickness of the upright borders of a table in pixels. Adding up how dark the pixels across a
   * border are gives the same answer on a sharp scan and on a blurry photo.
   */
  borderWidth(xs: number[], ys: number[]): number {
    const reach = 7;
    const widths: number[] = [];
    for (const x of xs) {
      for (let r = Math.min(1, ys.length - 2); r < ys.length - 1; r++) {
        const y = (ys[r] + ys[r + 1]) / 2;
        const across: number[] = [];
        for (let dx = -reach; dx <= reach; dx++) {
          const column = this.pixels(x + dx, y - 2, x + dx + 1, y + 3).map(luminance);
          if (column.length) across.push(median(column));
        }
        const around = Math.max(...across);
        const ink = across.reduce((sum, value) => sum + Math.max(0, around - value - 6), 0);
        widths.push(ink / Math.max(60, around - 25));
      }
    }
    return median(widths);
  }

  /** How far the ink of a word stands out from the paper around it. */
  contrast(word: LayoutWord): number {
    const paper = luminance(this.background(word.x0 - 4, word.y0 - 4, word.x1 + 4, word.y1 + 4));
    const steps = this.pixels(word.x0, word.y0, word.x1, word.y1).map((p) =>
      Math.abs(paper - luminance(p)),
    );
    return steps.sort((a, b) => b - a)[Math.floor(steps.length * 0.02)] || 0;
  }

  /** Ink of a word from 0 to 1, cut to the ink itself and brought to a fixed size. */
  private inkMap(word: LayoutWord, w: number, h: number): Float32Array | null {
    const own = this.contrast(word);
    if (own < 40) return null;
    // Thin strokes look grey when blurred. Measured against full black they do not pass for thick ones.
    const full = own > this.fullContrast * 0.55 ? Math.max(own, this.fullContrast) : own;
    const paper = luminance(this.background(word.x0 - 4, word.y0 - 4, word.x1 + 4, word.y1 + 4));
    const left = Math.max(0, Math.round(word.x0) - 2);
    const top = Math.max(0, Math.round(word.y0) - 2);
    const width = Math.min(this.width, Math.round(word.x1) + 2) - left;
    const height = Math.min(this.height, Math.round(word.y1) + 2) - top;
    if (width < 4 || height < 4) return null;
    const inkAt = (x: number, y: number) => {
      const i = ((top + y) * this.width + left + x) * 4;
      return Math.abs(paper - luminance([this.data[i], this.data[i + 1], this.data[i + 2]])) / full;
    };
    let x0 = width;
    let x1 = 0;
    let y0 = height;
    let y1 = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (inkAt(x, y) < 0.42) continue;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x + 1);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y + 1);
      }
    }
    if (x1 - x0 < 4 || y1 - y0 < 4) return null;
    const map = new Float32Array(w * h);
    const samples = Math.max(1, Math.ceil(Math.max((x1 - x0) / w, (y1 - y0) / h)));
    for (let i = 0; i < map.length; i++) {
      for (let s = 0; s < samples * samples; s++) {
        const u = ((i % w) + ((s % samples) + 0.5) / samples) / w;
        const v = (Math.floor(i / w) + (Math.floor(s / samples) + 0.5) / samples) / h;
        const ink = inkAt(Math.floor(x0 + u * (x1 - x0)), Math.floor(y0 + v * (y1 - y0)));
        map[i] += (ink < 0.12 ? 0 : Math.min(1, ink)) / (samples * samples);
      }
    }
    return map;
  }

  private drawnMap(
    text: string,
    font: FontName,
    isBold: boolean,
    w: number,
    h: number,
  ): Float32Array | null {
    const css = `${isBold ? 'bold ' : ''}${PROBE}px ${FALLBACKS[font]}`;
    this.probe.width = w;
    this.probe.height = h;
    const ctx = this.probe.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.font = css;
    const m = ctx.measureText(text);
    const width = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
    const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    if (width <= 0 || height <= 0) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#000000';
    ctx.scale(w / width, h / height);
    ctx.fillText(text, m.actualBoundingBoxLeft, m.actualBoundingBoxAscent);
    const data = ctx.getImageData(0, 0, w, h).data;
    return Float32Array.from({ length: w * h }, (_, i) => 1 - data[i * 4] / 255);
  }
}

function correlation(a: Float32Array, b: Float32Array): number {
  const mean = (m: Float32Array) => m.reduce((x, y) => x + y, 0) / m.length;
  const ma = mean(a);
  const mb = mean(b);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return ab / Math.sqrt(Math.max(1e-9, aa * bb));
}

let measureCtx: CanvasRenderingContext2D | null = null;

/** Width of a text in points at a font size of 1 pt. */
export function textWidth(text: string, font: FontName, isBold: boolean): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 0.5;
  measureCtx.font = `${isBold ? 'bold ' : ''}100px ${FALLBACKS[font]}`;
  return measureCtx.measureText(text).width / 100;
}

interface PageText {
  block: StructuredBlock;
  blockIndex: number;
  place: PrintedText;
  words: LayoutWord[];
  cell?: PrintedCell;
  row: number;
  col: number;
  isPairs: boolean;
}

/** Every text on the page, with the words it was made from. */
function collectTexts(blocks: StructuredBlock[], words: LayoutWord[]) {
  const texts: PageText[] = [];
  const add = (
    blockIndex: number,
    place: PrintedText | undefined,
    cell?: PrintedCell,
    row = 0,
    col = 0,
  ) => {
    if (!place) return;
    const inside = words.filter((w) => {
      const x = (w.x0 + w.x1) / 2;
      const y = (w.y0 + w.y1) / 2;
      return (
        x >= place.x && x <= place.x + place.width && y >= place.y && y <= place.y + place.height
      );
    });
    const block = blocks[blockIndex];
    const isPairs = block.kind === 'table' && isKeyValueTable(block);
    texts.push({ block, blockIndex, place, words: inside, cell, row, col, isPairs });
  };
  blocks.forEach((block, i) => {
    if (block.kind === 'kop') block.lines.forEach((l) => add(i, l.printed));
    else if (block.kind === 'table') {
      block.printed?.cells.forEach((row, r) =>
        row.forEach((cell, c) => add(i, cell.text, cell, r, c)),
      );
    } else if (block.kind !== 'rule') add(i, block.printed);
  });
  return texts;
}

function chooseFont(reader: PageReader, words: LayoutWord[], usual: FontName = 'Arial'): FontName {
  const sample = words
    .filter((w) => /^\p{L}{4,}$/u.test(w.text) && w.confidence >= 80)
    .sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0))
    .slice(0, 24);
  let votes = 0;
  for (const word of sample) {
    const sans = reader.compare(word, 'Arial');
    const serif = reader.compare(word, 'Times New Roman');
    if (sans && serif) votes += serif.likeness - sans.likeness;
  }
  if (sample.length < 3 || Math.abs(votes) < sample.length * 0.02) return usual;
  return votes > 0 ? 'Times New Roman' : 'Arial';
}

/** A header with merged cells, such as a day above its classes, takes more than one row. */
function headerRowCount(block: Extract<StructuredBlock, { kind: 'table' }>): number {
  if (!block.hasHeader) return 0;
  const merges = block.merges?.filter((m) => m.row === 0) || [];
  const spansColumns = merges.some((m) => m.colSpan > 1 && m.rowSpan === 1);
  const depth = Math.max(1, ...merges.map((m) => m.rowSpan));
  return spansColumns && depth < block.rows.length ? depth : 1;
}

/**
 * Decides which texts are bold. One short word says little on a blurry photo, so the cells of a table
 * decide per row, and "Label : Value" lists per column.
 */
function markBold(texts: PageText[], weights: (number | null)[]): void {
  // Blur and thick ink raise the weight of everything on a photo, so bold is judged against the page,
  // and a row of a table against its table
  const known = weights.filter((w): w is number => w !== null);
  const pageUsual = Math.min(0.6, median(known));
  // On a sharp page the weights lie close together, so a small difference already means bold
  const spread = median(known.map((w) => Math.abs(w - median(known))));
  const neededWhenSmall = Math.max(0.6, Math.min(1.05, spread * 4));
  const usualHeight = median(texts.flatMap((t) => t.words.map((w) => w.y1 - w.y0)));
  const tallestIn = (blockIndex: number) =>
    Math.max(
      ...texts
        .filter((t) => t.blockIndex === blockIndex)
        .map((t) => median(t.words.map((w) => w.y1 - w.y0))),
    );
  const groups = new Map<string, number[]>();
  texts.forEach((t, i) => {
    const key = t.cell ? `${t.blockIndex}:${t.isPairs ? `column ${t.col}` : `row ${t.row}`}` : `${i}`;
    groups.set(key, [...(groups.get(key) || []), i]);
  });
  for (const members of groups.values()) {
    const first = texts[members[0]];
    const measured = members.flatMap((i) => weights[i] ?? []);
    const letters = members.reduce(
      (n, i) => n + texts[i].words.reduce((sum, w) => sum + w.text.length, 0),
      0,
    );
    const height = median(members.flatMap((i) => texts[i].words.map((w) => w.y1 - w.y0)));
    const isHeader = first.block.kind === 'table' && first.row < headerRowCount(first.block);
    // Titles are nearly always bold, and very small letters measure too heavy
    const text = first.words.map((w) => w.text).join('');
    const isTitle =
      first.block.kind === 'heading' ||
      (first.block.kind === 'kop' &&
        ((height > usualHeight * 1.25 && height > tallestIn(first.blockIndex) * 0.9) || (text === text.toUpperCase() && first.block.lines.length === 1)));
    const isOneSmallText = height < 24 && (first.isPairs || measured.length < 2);
    const needed = isTitle ? -0.4 : isOneSmallText ? (first.isPairs ? 1.05 : neededWhenSmall) : letters < 10 ? 0.75 : 0.5;
    const inTable =
      first.cell && !first.isPairs
        ? texts.flatMap((t, i) =>
            t.blockIndex === first.blockIndex && t.row > 0 ? (weights[i] ?? []) : [],
          )
        : [];
    const usual = inTable.length >= 6 ? Math.max(pageUsual, median(inTable)) : pageUsual;
    const heavy = measured.filter((w) => w - usual > needed).length;
    const isBold = isHeader || (measured.length > 0 && heavy >= measured.length * 0.7);
    if (isBold) for (const i of members) texts[i].place.bold = true;
  }
}

/** Cells of one row usually share their colour, so a row decides together where it can. */
function readFills(
  reader: PageReader,
  block: Extract<StructuredBlock, { kind: 'table' }>,
  paper: Rgb,
): void {
  const table = block.printed;
  if (!table?.borderWidth) return;
  const { xs, ys, cells } = table;
  cells.forEach((row, r) => {
    const fills = row.map((_, c): Rgb | null => {
      const merge = block.merges?.find(
        (m) => r >= m.row && r < m.row + m.rowSpan && c >= m.col && c < m.col + m.colSpan,
      );
      if (merge && (merge.row !== r || merge.col !== c)) return null;
      const right = xs[c + (merge?.colSpan || 1)];
      const bottom = ys[r + (merge?.rowSpan || 1)];
      const insetX = Math.min(12, (right - xs[c]) * 0.15);
      const insetY = Math.min(12, (bottom - ys[r]) * 0.2);
      return reader.background(xs[c] + insetX, ys[r] + insetY, right - insetX, bottom - insetY);
    });
    const difference = (c: Rgb) =>
      Math.max(luminance(paper) - luminance(c), (chroma(c) - chroma(paper)) * 0.8);
    const known = fills.filter((f): f is Rgb => f !== null);
    const filled = known.filter((f) => difference(f) > 7);
    const isRowFilled = filled.length > 0 && filled.length >= known.length * 0.7;
    const shared = [0, 1, 2].map((c) => median(filled.map((f) => f[c]))) as Rgb;
    fills.forEach((fill, c) => {
      if (!fill) return;
      if (isRowFilled && difference(fill) <= difference(shared) * 2.5) row[c].fill = toHex(shared);
      else if (difference(fill) > 16) row[c].fill = toHex(fill);
    });
  });
}

/** Sees from the free space around a text how it is aligned in its cell. */
function readCellAlignment(block: Extract<StructuredBlock, { kind: 'table' }>): void {
  const table = block.printed;
  if (!table?.borderWidth) return;
  const { xs, ys, cells } = table;
  const headerRows = headerRowCount(block);
  // Values of equal width line up on both sides, and then the free space tells the alignment
  const aligns = block.colAligns?.map((align, c) => {
    const body = cells.slice(headerRows).flatMap((row) => row[c]?.text || []);
    const left = median(body.map((t) => t.x - xs[c]));
    const right = median(body.map((t) => xs[c + 1] - t.x - t.width));
    if (align === 'right' && left < right * 0.4) return 'left';
    if (align === 'left' && right < left * 0.4) return 'right';
    return align;
  });
  cells.forEach((row, r) => {
    row.forEach((cell, c) => {
      if (!cell.text) return;
      const merge = block.merges?.find((m) => m.row === r && m.col === c);
      const { x, y, width, height } = cell.text;
      const right = xs[c + (merge?.colSpan || 1)];
      const bottom = ys[r + (merge?.rowSpan || 1)];
      const free = { left: x - xs[c], right: right - x - width, top: y - ys[r], bottom: bottom - y - height };
      const isBody = !merge && r >= headerRows;
      const slack = free.left + free.right;
      const isCentered = Math.abs(free.left - free.right) < Math.max(6, slack * 0.16);
      cell.align =
        isBody && aligns?.[c]
          ? aligns[c]
          : isCentered
            ? 'center'
            : free.left < free.right
              ? 'left'
              : 'right';
      const lineHeight = height / cell.text.lines;
      if (Math.abs(free.top - free.bottom) < lineHeight * 0.8) cell.alignVertical = 'center';
      else cell.alignVertical = free.top < free.bottom ? 'top' : 'bottom';
    });
  });
}

/** Finds ink that is neither text nor a line, such as a logo, a stamp or a signature. */
async function cutPictures(
  canvas: HTMLCanvasElement,
  cleanCanvas: HTMLCanvasElement,
  words: LayoutWord[],
  pageLines: PageLines,
  pad: number,
  mmPerPixel: number,
): Promise<PrintedPicture[]> {
  const cell = 8;
  const cols = Math.ceil(canvas.width / cell);
  const rows = Math.ceil(canvas.height / cell);
  const data = cleanCanvas
    .getContext('2d', { willReadFrequently: true })
    ?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!data) return [];
  const mask = new Uint8Array(cols * rows);
  for (let y = 0; y < canvas.height; y += 2) {
    for (let x = 0; x < canvas.width; x += 2) {
      const i = (y * canvas.width + x) * 4;
      const c: Rgb = [data[i], data[i + 1], data[i + 2]];
      if (luminance(c) < 150 || chroma(c) > 70) mask[Math.floor(y / cell) * cols + Math.floor(x / cell)]++;
    }
  }
  const clear = (x0: number, y0: number, x1: number, y1: number) => {
    for (let r = Math.max(0, Math.floor(y0 / cell)); r <= Math.min(rows - 1, Math.floor(y1 / cell)); r++) {
      mask.fill(0, r * cols + Math.max(0, Math.floor(x0 / cell)), r * cols + Math.min(cols, Math.floor(x1 / cell) + 1));
    }
  };
  for (const w of words) {
    const margin = (w.y1 - w.y0) * 0.25;
    clear(w.x0 - margin, w.y0 - margin, w.x1 + margin, w.y1 + margin);
  }
  // Ink inside tables stays out: it is mostly text that was not read or leftovers of borders
  for (const g of pageLines.grids) clear(g.x0 - 10, g.y0 - 10, g.x1 + 10, g.y1 + 10);

  const seen = new Uint8Array(cols * rows);
  const found: { x0: number; y0: number; x1: number; y1: number; count: number }[] = [];
  const reach = Math.max(1, Math.round(2 / mmPerPixel / cell));
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] < 2 || seen[start]) continue;
    const area = { x0: cols, y0: rows, x1: 0, y1: 0, count: 0 };
    const queue = [start];
    seen[start] = 1;
    while (queue.length > 0) {
      const at = queue.pop() as number;
      const cx = at % cols;
      const cy = Math.floor(at / cols);
      area.count++;
      area.x0 = Math.min(area.x0, cx);
      area.x1 = Math.max(area.x1, cx + 1);
      area.y0 = Math.min(area.y0, cy);
      area.y1 = Math.max(area.y1, cy + 1);
      for (let y = Math.max(0, cy - reach); y <= Math.min(rows - 1, cy + reach); y++) {
        for (let x = Math.max(0, cx - reach); x <= Math.min(cols - 1, cx + reach); x++) {
          const next = y * cols + x;
          if (mask[next] >= 2 && !seen[next]) {
            seen[next] = 1;
            queue.push(next);
          }
        }
      }
    }
    found.push(area);
  }

  const edge = pad + 6;
  const pictures: PrintedPicture[] = [];
  for (const a of found.sort((p, q) => q.count - p.count)) {
    const box = {
      x0: a.x0 * cell - 4,
      y0: a.y0 * cell - 4,
      x1: a.x1 * cell + 4,
      y1: a.y1 * cell + 4,
    };
    const width = (box.x1 - box.x0) * mmPerPixel;
    const height = (box.y1 - box.y0) * mmPerPixel;
    // The desk and shadows show at the edge of a crop, and scraps of letters are small
    const touchesEdge =
      box.x0 < edge || box.y0 < edge || box.x1 > canvas.width - edge || box.y1 > canvas.height - edge;
    if (touchesEdge || width < 9 || height < 6 || width > 120 || height > 90) continue;
    if (pictures.length >= 4) break;
    const cut = document.createElement('canvas');
    cut.width = box.x1 - box.x0;
    cut.height = box.y1 - box.y0;
    const ctx = cut.getContext('2d', { willReadFrequently: true });
    if (!ctx) break;
    ctx.drawImage(cleanCanvas, -box.x0, -box.y0);
    // Paper becomes transparent, so that a stamp or signature can lie over text
    const image = ctx.getImageData(0, 0, cut.width, cut.height);
    const brightness: number[] = [];
    for (let i = 0; i < image.data.length; i += 28) {
      brightness.push(luminance([image.data[i], image.data[i + 1], image.data[i + 2]]));
    }
    // Paper on a photo has a texture; a picture that fills its box has no paper to measure
    const paper = median(brightness);
    const clearFrom = paper > 190 ? Math.min(245, paper - 26) : 245;
    for (let i = 0; i < image.data.length; i += 4) {
      const c: Rgb = [image.data[i], image.data[i + 1], image.data[i + 2]];
      const strength = Math.max(clearFrom - luminance(c), (chroma(c) - 18) * 1.5);
      image.data[i + 3] = Math.max(0, Math.min(255, strength * 4));
    }
    ctx.putImageData(image, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => cut.toBlob(resolve, 'image/png'));
    if (!blob) continue;
    pictures.push({
      x: box.x0,
      y: box.y0,
      width: box.x1 - box.x0,
      height: box.y1 - box.y0,
      png: new Uint8Array(await blob.arrayBuffer()),
    });
  }
  return pictures;
}

/**
 * Measures how the page looks on paper: real sizes, font sizes, bold text, colours and pictures. The
 * blocks arrive with positions in page pixels and leave with positions in millimetres.
 */
export async function applyPrintedLook(
  blocks: StructuredBlock[],
  canvas: HTMLCanvasElement,
  words: LayoutWord[],
  pageLines: PageLines,
  pad: number,
  pageSize?: PageSizeMm,
): Promise<PrintedPage | undefined> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return undefined;
  const reader = new PageReader(canvas, ctx);
  const contentWidth = Math.max(1, canvas.width - pad * 2);
  const contentHeight = Math.max(1, canvas.height - pad * 2);
  const capitals = words.filter((w) => /^[A-Z0-9]/.test(w.text) && !/[gjpqy,()]/.test(w.text));
  const size = choosePaper(contentWidth, contentHeight, median(capitals.map((w) => w.y1 - w.y0)));
  // PDFs made from photos often count pixels as points, which gives pages of half a metre and more
  const isRealSize = pageSize && Math.max(pageSize.widthMm, pageSize.heightMm) <= 430;
  if (pageSize && isRealSize) {
    const known = PAPERS.find(
      (p) =>
        Math.abs(p.widthMm - Math.min(pageSize.widthMm, pageSize.heightMm)) < 4 &&
        Math.abs(p.heightMm - Math.max(pageSize.widthMm, pageSize.heightMm)) < 4,
    );
    Object.assign(size, pageSize, { paper: known?.paper || 'custom' });
  }
  const mm = size.widthMm / contentWidth;

  const contrasts = words
    .filter((w) => /[\p{L}\d]{3}/u.test(w.text))
    .map((w) => reader.contrast(w))
    .sort((a, b) => a - b);
  reader.fullContrast = contrasts[Math.floor(contrasts.length * 0.9)] || 0;
  const font = chooseFont(reader, words);
  const paper = reader.background(pad, pad, canvas.width - pad, canvas.height - pad);
  const texts = collectTexts(blocks, words);
  for (const block of blocks) {
    if (block.kind !== 'table') continue;
    readFills(reader, block, paper);
    readCellAlignment(block);
  }

  // A table is often set in another font than the text around it
  const parts = new Map<StructuredBlock | null, PageText[]>();
  for (const t of texts) {
    const part = t.cell && !t.isPairs ? t.block : null;
    parts.set(part, [...(parts.get(part) || []), t]);
  }
  for (const own of parts.values()) {
    const used = chooseFont(
      reader,
      own.flatMap((t) => t.words),
      font,
    );
    if (used !== font) own.forEach((t) => (t.place.font = used));
  }

  const weights = texts.map((t) => {
    const measured = t.words
      .filter((w) => /[\p{L}\d]{2}/u.test(w.text))
      .sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0))
      .slice(0, 5)
      .flatMap((w) => reader.compare(w, t.place.font || font)?.weight ?? []);
    return measured.length > 0 ? median(measured) : null;
  });
  markBold(texts, weights);

  texts.forEach(({ place, words: inside, cell }) => {
    const lines = groupWordsIntoLines(inside);
    const sizes = lines.map((line) => {
      const width = line.x1 - line.x0;
      const drawn = textWidth(line.text, place.font || font, Boolean(place.bold));
      const byWidth = (width * mm * PT_PER_MM) / Math.max(0.1, drawn);
      const byHeight = (line.height * mm * PT_PER_MM) / (pageSize ? 1 : 0.72);
      // Wide letter spacing would otherwise pass for a larger font
      return line.text.length < 3 ? byHeight : Math.min(byWidth, byHeight * 1.2);
    });
    place.sizePt = median(sizes) || 10;
    const background = cell?.fill
      ? (cell.fill.match(/[0-9A-F]{2}/g)?.map((v) => parseInt(v, 16)) as Rgb)
      : paper;
    if (!cell && place.lines === 1 && reader.hasUnderline(place, paper)) place.underline = true;
    const ink = reader.ink(place, background);
    if (luminance(background) < 140) place.color = '#FFFFFF';
    else if (chroma(ink) > 60 && luminance(ink) < 190) place.color = toHex(ink);
  });

  // Texts below each other that start at nearly the same place start at the same place
  const starts = texts.filter((t) => !t.cell || t.isPairs).sort((a, b) => a.place.x - b.place.x);
  for (let from = 0; from < starts.length; ) {
    let to = from + 1;
    while (to < starts.length && starts[to].place.x - starts[from].place.x < 1.6 / mm) to++;
    const x = median(starts.slice(from, to).map((t) => t.place.x));
    for (const { place } of starts.slice(from, to)) {
      place.width += place.x - x;
      place.x = x;
    }
    from = to;
  }

  // Short cells are hard to measure, so a table settles on one size for all but clear exceptions
  for (const block of blocks) {
    if (block.kind !== 'table') continue;
    const own = texts.filter((t) => t.block === block && t.words.length > 0);
    const shared = median(own.flatMap((t) => [...t.words.map((w) => w.text).join('')].map(() => t.place.sizePt)));
    for (const { place, words: inside } of own) {
      const isShort = inside.map((w) => w.text).join('').length < 3;
      if (isShort || (place.sizePt > shared * 0.72 && place.sizePt < shared * 1.4)) place.sizePt = shared;
    }
  }

  // Text of nearly the same size is one size; small differences come from the measuring
  const bySize = texts.filter((t) => t.words.length > 0).sort((a, b) => a.place.sizePt - b.place.sizePt);
  for (let from = 0; from < bySize.length; ) {
    let to = from + 1;
    while (to < bySize.length && bySize[to].place.sizePt <= bySize[from].place.sizePt * 1.16) to++;
    const group = bySize.slice(from, to);
    const shared = Math.round(
      median(group.flatMap((t) => t.words.map(() => t.place.sizePt))) * 2,
    ) / 2;
    for (const t of group) t.place.sizePt = Math.max(5, shared);
    from = to;
  }

  const pictures = await cutPictures(canvas, pageLines.cleanCanvas, words, pageLines, pad, mm);
  const toMm = (box: { x: number; y: number; width: number; height: number } | undefined) => {
    if (!box) return;
    box.x = (box.x - pad) * mm;
    box.y = (box.y - pad) * mm;
    box.width *= mm;
    box.height *= mm;
  };
  for (const block of blocks) {
    if (block.kind === 'table' && block.printed) {
      const table = block.printed;
      if (table.borderWidth) {
        // The darkest point of each row of pixels across the left border
        const y = Math.round((table.ys[table.ys.length - 2] + table.ys[table.ys.length - 1]) / 2);
        const points = Array.from({ length: 13 }, (_, i) => {
          const across = reader.pixels(table.xs[0] - 10, y - 6 + i, table.xs[0] + 10, y - 5 + i);
          return across.reduce((a, b) => (luminance(b) < luminance(a) ? b : a), [255, 255, 255] as Rgb);
        });
        const color = [0, 1, 2].map((c) => median(points.map((p) => p[c]))) as Rgb;
        table.borderColor = luminance(color) < 140 && chroma(color) < 50 ? '#000000' : toHex(color);
        table.borderWidth = Math.max(0.1, reader.borderWidth(table.xs, table.ys) * mm);
      }
      table.xs = table.xs.map((x) => (x - pad) * mm);
      table.ys = table.ys.map((y) => (y - pad) * mm);
      table.rules?.forEach(toMm);
    } else if (block.kind === 'kop') toMm(block.printedRule);
    else if (block.kind === 'rule') toMm(block.printed);
  }
  texts.forEach((t) => toMm(t.place));
  pictures.forEach(toMm);
  return { ...size, font, pictures };
}

