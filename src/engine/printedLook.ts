import type {
  PrintedBox,
  PrintedCell,
  PrintedFont,
  PrintedLine,
  PrintedPage,
  PrintedPicture,
  PrintedRule,
  PrintedText,
  PrintedWord,
  StructuredBlock,
} from '../types/ocr';
import { isUnclear, groupWordsIntoLines, type LayoutWord } from './layoutAnalysis';
import { isKeyValueTable } from '../utils/structuredText';
import { loadPageFonts, PAGE_FONTS, textInk } from './pageFonts';
import { chroma, luminance, median, PageReader, toHex, type Rgb } from './pageReader';
import type { PageLines } from './tableGrid';

export interface PageSizeMm {
  widthMm: number;
  heightMm: number;
}

const PT_PER_MM = 72 / 25.4;
const PAPERS: { paper: PrintedPage['paper']; widthMm: number; heightMm: number }[] = [
  { paper: 'A4', widthMm: 210, heightMm: 297 },
  { paper: 'F4', widthMm: 215, heightMm: 330 },
  { paper: 'Letter', widthMm: 215.9, heightMm: 279.4 },
];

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

interface FontScores {
  /** How well the words of a part of the page fit each font; higher is better */
  scores: Map<PrintedFont, number>;
  wordCount: number;
}

function scoreFonts(reader: PageReader, words: LayoutWord[], fonts: PrintedFont[]): FontScores {
  const sample = words
    .filter((w) => /^\p{L}{4,}$/u.test(w.text) && w.confidence >= 80)
    .sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0))
    .slice(0, 30);
  const scores = new Map<PrintedFont, number>();
  for (const font of fonts) {
    const likeness: number[] = [];
    const sizes: number[] = [];
    for (const word of sample) {
      const match = reader.compare(word, font);
      if (!match) continue;
      const ink = textInk(word.text, font, match.weight > 0.6);
      likeness.push(match.likeness);
      sizes.push(Math.log((word.x1 - word.x0) / (ink.right - ink.left)));
    }
    // In the right font, all words come out at the same size
    const center = median(sizes);
    const spread = median(sizes.map((v) => Math.abs(v - center)));
    scores.set(font, likeness.reduce((x, y) => x + y, 0) / Math.max(1, likeness.length) - spread * 0.3);
  }
  return { scores, wordCount: sample.length };
}

/**
 * Chooses the font of each part. A page has one font, or one for the text and one for its tables, so
 * another font is only taken up when a part clearly asks for it.
 */
function chooseFonts(parts: FontScores[], fonts: PrintedFont[]): PrintedFont[] {
  const chosen: PrintedFont[] = [];
  const bestOf = (part: FontScores, among: PrintedFont[]) =>
    among.reduce((x, y) => ((part.scores.get(y) ?? 0) > (part.scores.get(x) ?? 0) ? y : x));
  const known = parts.filter((p) => p.wordCount >= 3);
  while (known.length > 0 && chosen.length < fonts.length) {
    let next: { font: PrintedFont; gain: number } | null = null;
    for (const font of fonts) {
      if (chosen.includes(font)) continue;
      const gain = known.reduce((sum, part) => {
        const now = chosen.length > 0 ? part.scores.get(bestOf(part, chosen))! : 0;
        const needed = chosen.length === 0 ? 0 : part.wordCount < 8 ? 0.15 : 0.03;
        const step = part.scores.get(font)! - now;
        return step > needed ? sum + step * part.wordCount : sum;
      }, 0);
      if (gain > (next?.gain ?? 0)) next = { font, gain };
    }
    if (!next) break;
    chosen.push(next.font);
  }
  if (chosen.length === 0) return parts.map(() => 'Arial');
  return parts.map((part) => {
    const best = bestOf(part, chosen);
    // One or two words only count when they are clear
    const isClear = part.wordCount >= 3 || (part.scores.get(best) ?? 0) > (part.scores.get(chosen[0]) ?? 0) + 0.12;
    return isClear ? best : chosen[0];
  });
}

interface WordLook {
  /** 0 for the regular weight of the font, 1 for bold; blur and thick ink raise it. Null for unclear ink. */
  weight: number | null;
  /** How much more the word looks like italic than like upright letters */
  lean: number;
}

function readWord(reader: PageReader, word: LayoutWord, font: PrintedFont): WordLook {
  const upright = reader.compare(word, font);
  if (!upright) return { weight: null, lean: 0 };
  return { weight: upright.weight, lean: reader.lean(word) ?? 0 };
}

/** Font size of a line in pixels, from the width of its words. */
function measureSize(words: LayoutWord[], font: PrintedFont, isBold: boolean): number {
  let width = 0;
  let drawn = 0;
  const heights: number[] = [];
  for (const word of words) {
    const ink = textInk(word.text, font, isBold);
    heights.push((word.y1 - word.y0) / Math.max(0.1, ink.ascent + ink.descent));
    if (word.text.length < 2) continue;
    width += word.x1 - word.x0;
    drawn += ink.right - ink.left;
  }
  const byHeight = median(heights);
  // Wide letter spacing would otherwise pass for a larger font
  return drawn > 0 ? Math.min(width / drawn, byHeight * 1.2) : byHeight;
}

/** Chooses between two states for each word in a row; changing the state in between costs something. */
function smoothStates(evidence: number[], switchCost: number, usual: boolean): boolean[] {
  let off = usual ? -switchCost : 0;
  let on = usual ? 0 : -switchCost;
  const from: [boolean, boolean][] = [];
  for (const e of evidence) {
    const offFromOn = on - switchCost > off;
    const onFromOff = off - switchCost > on;
    from.push([offFromOn, onFromOff]);
    [off, on] = [Math.max(off, on - switchCost) - e, Math.max(on, off - switchCost) + e];
  }
  let state = usual ? on >= off - switchCost : on - switchCost > off;
  const states: boolean[] = [];
  for (let i = evidence.length - 1; i >= 0; i--) {
    states.unshift(state);
    if (from[i][state ? 1 : 0]) state = !state;
  }
  return states;
}

const letterCount = (word: LayoutWord) => word.text.replace(/[^\p{L}\d]/gu, '').length;

/** Bold, leaning and underlined words within a text, and where its lines stand on the paper. */
function readRows(
  text: PageText,
  reader: PageReader,
  looks: Map<LayoutWord, WordLook>,
  font: PrintedFont,
  usualWeight: number,
  weightSpread: number,
  pxPerPt: number,
  paper: Rgb,
): PrintedLine[] {
  const { place, words, cell, block } = text;
  const lines = groupWordsIntoLines(words);
  const inOrder = lines.flatMap((l) => l.words);
  const sizePx = place.sizePt * pxPerPt;
  const isTitle = block.kind === 'heading' || block.kind === 'kop';

  const height = median(inOrder.map((w) => w.y1 - w.y0));
  const isBoldCell = Boolean(cell && !text.isPairs && place.bold);
  const isMixed = !isTitle && !isBoldCell && inOrder.filter((w) => letterCount(w) > 1).length > 1;
  const bold = isMixed
    ? smoothStates(
        inOrder.map((w) => {
          const weight = looks.get(w)?.weight;
          if (weight === null || weight === undefined || letterCount(w) < 2) return 0;
          const sure = Math.min(1, letterCount(w) / 4);
          return Math.max(-0.35, Math.min(0.35, weight - usualWeight - 0.5)) * sure;
        }),
        // Cells rarely hold bold and regular words together
        Math.max(0.14, Math.min(0.45, weightSpread * 2)) * (cell && !text.isPairs ? 2 : 1),
        Boolean(place.bold),
      )
    : inOrder.map(() => Boolean(place.bold));
  const italic = smoothStates(
    inOrder.map((w) => {
      const lean = /\p{L}{3}/u.test(w.text) ? looks.get(w)?.lean : null;
      if (!lean) return 0;
      // Capitals such as S, A and W lean a little by themselves
      const usual = w.text === w.text.toUpperCase() ? 0.02 : 0.27;
      return Math.max(-0.4, Math.min(0.4, lean + usual));
    }),
    0.25,
    false,
  );
  if (!isTitle && inOrder.length <= 5) {
    // Short texts are rarely mixed; the exception is an unclear word
    const letters = (all: LayoutWord[]) => all.reduce((n, w) => n + letterCount(w), 0);
    const share = letters(inOrder.filter((_, i) => bold[i])) / Math.max(1, letters(inOrder));
    if (share > 0.6) bold.fill(true);
    else if (height < 24) bold.fill(false);
  }

  let at = 0;
  return lines.map((line) => {
    const feet: number[] = [];
    const result = line.words.map((w) => {
      const isBold = bold[at];
      const ink = textInk(w.text, font, isBold);
      const drawn: PrintedWord = { text: w.text, x: w.x0, width: w.x1 - w.x0 };
      if (isUnclear(w)) drawn.isUnsure = true;
      if (isBold) drawn.bold = true;
      if (italic[at]) drawn.italic = true;
      if (!place.underline && /[\p{L}\d]/u.test(w.text)) feet.push(w.y1 - ink.descent * sizePx);
      if (/[\p{L}\d]/u.test(w.text)) feet.push(w.y0 + ink.ascent * sizePx);
      at++;
      return drawn;
    });
    const baseline = feet.length > 0 ? median(feet) : line.y1;
    line.words.forEach((w, i) => {
      if (cell?.fill || letterCount(w) < 2) return;
      if (place.underline || reader.hasUnderline(boxOf(w), paper, [baseline + sizePx * 0.05, baseline + sizePx * 0.26])) {
        result[i].underline = true;
      }
    });
    return {
      x: line.x0,
      width: line.x1 - line.x0,
      baseline,
      words: result,
    };
  });
}

const boxOf = (w: LayoutWord): PrintedBox => ({ x: w.x0, y: w.y0, width: w.x1 - w.x0, height: w.y1 - w.y0 });

/** Text is justified when the lines that go on below all end at the same right margin. */
function markJustified(blocks: StructuredBlock[], pxPerMm: number): void {
  const wrapped = blocks.flatMap((block) => {
    if (block.kind !== 'paragraph' || block.align !== 'left' || !block.printed?.rows) return [];
    const ends = block.printed.rows.slice(0, -1).map((r) => r.x + r.width);
    return ends.length > 0 ? [{ block, ends }] : [];
  });
  const all = wrapped.flatMap((w) => w.ends).sort((a, b) => a - b);
  if (all.length < 2) return;
  const margin = all[Math.floor(all.length * 0.75)];
  const reaches = (x: number) => Math.abs(x - margin) < 1.1 * pxPerMm;
  const isJustifiedPage = all.filter(reaches).length >= all.length * 0.8;
  for (const { block, ends } of wrapped) {
    // Long paragraphs speak for themselves, short ones follow the page
    const isEven = ends.every(reaches) || (ends.length > 1 && Math.max(...ends) - Math.min(...ends) < 1.1 * pxPerMm);
    block.justified = isEven && (isJustifiedPage || ends.length > 2) ? true : undefined;
  }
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
    // Next to a clearly bolder text, a thin title was printed thin
    const ownWeight = measured.length > 0 ? median(measured) : 1;
    const isThinTitle = isTitle && ownWeight < 0.45 && known.some((w) => w > ownWeight + 0.6);
    const isOneSmallText = height < 24 && (first.isPairs || measured.length < 2);
    const needed = isThinTitle ? 9 : isTitle ? -0.4 : isOneSmallText ? (first.isPairs ? 1.05 : neededWhenSmall) : letters < 10 ? 0.75 : 0.5;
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
  const isInside = (w: LayoutWord, box: { x0: number; y0: number; x1: number; y1: number }) =>
    (w.x0 + w.x1) / 2 > box.x0 && (w.x0 + w.x1) / 2 < box.x1 && (w.y0 + w.y1) / 2 > box.y0 && (w.y0 + w.y1) / 2 < box.y1;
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
    // The lines of a crooked table around its text, which would show up behind that text
    if (words.filter((w) => isInside(w, box)).length >= 6) continue;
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
  const fonts: PrintedFont[] = (await loadPageFonts()) ? PAGE_FONTS : ['Arial', 'Times New Roman'];
  const paper = reader.background(pad, pad, canvas.width - pad, canvas.height - pad);
  const texts = collectTexts(blocks, words);
  for (const block of blocks) {
    if (block.kind !== 'table') continue;
    readFills(reader, block, paper);
    readCellAlignment(block);
  }

  // Titles and tables are often set in another font than the text around them
  const usualHeight = median(texts.flatMap((t) => t.words.map((w) => w.y1 - w.y0)));
  const parts = new Map<StructuredBlock | 'title' | null, PageText[]>();
  for (const t of texts) {
    const isLarge = !t.cell && median(t.words.map((w) => w.y1 - w.y0)) > usualHeight * 1.25;
    const part = t.cell && !t.isPairs ? t.block : isLarge ? 'title' : null;
    parts.set(part, [...(parts.get(part) || []), t]);
  }
  const partTexts = [...parts.values()];
  const partFonts = chooseFonts(
    partTexts.map((own) =>
      scoreFonts(
        reader,
        own.flatMap((t) => t.words),
        fonts,
      ),
    ),
    fonts,
  );
  // The page is named after the font of the text around the tables
  const bodyPart = [...parts.keys()].indexOf(null);
  const font = partFonts[bodyPart] ?? partFonts[0] ?? 'Arial';
  partTexts.forEach((own, i) => {
    if (partFonts[i] !== font) own.forEach((t) => (t.place.font = partFonts[i]));
  });

  const looks = new Map<LayoutWord, WordLook>();
  for (const t of texts) {
    for (const word of t.words) looks.set(word, readWord(reader, word, t.place.font || font));
  }
  const weights = texts.map((t) => {
    const measured = [...t.words]
      .filter((w) => /[\p{L}\d]{2}/u.test(w.text))
      .sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0))
      .slice(0, 5)
      .flatMap((w) => looks.get(w)?.weight ?? []);
    return measured.length > 0 ? median(measured) : null;
  });
  markBold(texts, weights);

  texts.forEach(({ place, words: inside, cell }) => {
    const lines = groupWordsIntoLines(inside);
    const sizes = lines.map((line) => measureSize(line.words, place.font || font, Boolean(place.bold)) * mm * PT_PER_MM);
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

  // Text of nearly the same size is one size; small differences come from the measuring. Only texts with
  // enough letters found a size of their own, the others follow the nearest one.
  const lettersOf = (t: PageText) => t.words.reduce((n, w) => n + letterCount(w), 0);
  const bySize = texts.filter((t) => t.words.length > 0).sort((a, b) => a.place.sizePt - b.place.sizePt);
  const founders = bySize.filter((t) => lettersOf(t) >= 12);
  const shared: number[] = [];
  for (let from = 0; from < founders.length; ) {
    let to = from + 1;
    while (to < founders.length && founders[to].place.sizePt <= founders[from].place.sizePt * 1.09) to++;
    shared.push(median(founders.slice(from, to).flatMap((t) => t.words.map(() => t.place.sizePt))));
    from = to;
  }
  for (const { place } of bySize) {
    const own = place.sizePt;
    const near = shared.filter((size) => own > size / 1.17 && own < size * 1.17);
    const size = near.length > 0 ? near.reduce((a, b) => (Math.abs(b - own) < Math.abs(a - own) ? b : a)) : own;
    place.sizePt = Math.max(5, Math.round(size * 2) / 2);
  }

  const weightsOf = (some: PageText[]) =>
    some
      .filter((t) => !t.place.bold)
      .flatMap((t) => t.words.filter((w) => letterCount(w) > 2).flatMap((w) => looks.get(w)?.weight ?? []));
  const wordWeights = weightsOf(texts);
  const usualWeight = Math.min(0.75, median(wordWeights));
  const weightSpread = median(wordWeights.map((w) => Math.abs(w - usualWeight)));
  // The small letters of a table look heavier than the text around it when a photo is blurry
  const usualIn = new Map(
    blocks.map((block) => {
      const own = block.kind === 'table' ? weightsOf(texts.filter((t) => t.block === block)) : [];
      const usual = median(own);
      return [block, own.length >= 8 && usual < 0.75 ? Math.max(usualWeight, usual) : usualWeight];
    }),
  );
  for (const t of texts) {
    if (t.words.length === 0) continue;
    const rows = readRows(
      t,
      reader,
      looks,
      t.place.font || font,
      usualIn.get(t.block) ?? usualWeight,
      weightSpread,
      1 / (mm * PT_PER_MM),
      paper,
    );
    const all = rows.flatMap((r) => r.words);
    if (t.block.kind !== 'heading' && t.block.kind !== 'kop') t.place.bold = all.every((w) => w.bold) || undefined;
    t.place.italic = all.every((w) => w.italic) || undefined;
    t.place.underline = all.every((w) => w.underline || !/[\p{L}\d]/u.test(w.text)) || undefined;
    t.place.rows = rows;
  }

  markJustified(blocks, 1 / mm);

  const pictures = await cutPictures(canvas, pageLines.cleanCanvas, words, pageLines, pad, mm);
  const toMm = (box: { x: number; y: number; width: number; height: number } | undefined) => {
    if (!box) return;
    box.x = (box.x - pad) * mm;
    box.y = (box.y - pad) * mm;
    box.width *= mm;
    box.height *= mm;
  };
  const placeRule = (rule: PrintedRule | undefined) => {
    if (!rule) return;
    Object.assign(rule, reader.ruleLook(rule));
    toMm(rule);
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
      table.rules?.forEach(placeRule);
    } else if (block.kind === 'kop') placeRule(block.printedRule);
    else if (block.kind === 'rule') placeRule(block.printed);
  }
  texts.forEach((t) => {
    toMm(t.place);
    for (const row of t.place.rows || []) {
      row.x = (row.x - pad) * mm;
      row.width *= mm;
      row.baseline = (row.baseline - pad) * mm;
      for (const word of row.words) {
        word.x = (word.x - pad) * mm;
        word.width *= mm;
      }
    }
  });
  pictures.forEach(toMm);
  return { ...size, font, pictures };
}

