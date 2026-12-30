import type { Cell } from 'write-excel-file/browser';
import type {
  LayoutAlign,
  PrintedBox,
  PrintedFont,
  PrintedLine,
  PrintedPage,
  PrintedRule,
  PrintedText,
  StructuredBlock,
  StructuredOcrDocument,
} from '../types/ocr';
import { textWidth } from '../engine/pageFonts';
import { isKeyValueTable, parseIndonesianNumber } from './structuredText';
import { styleWords, type StyledWord } from './wordPage';

type TableBlock = Extract<StructuredBlock, { kind: 'table' }>;
type CellObject = Exclude<Cell, null | undefined | string | number | boolean | Date>;
type BorderStyle = 'thin' | 'medium' | 'double';

const PT_PER_MM = 72 / 25.4;
const PX_PER_MM = 96 / 25.4;
/** Width of one digit in Excel's standard font, the unit of its column widths */
const PX_PER_COLUMN_UNIT = 7;
/** Room that Excel keeps free on both sides of a cell */
const CELL_PADDING_MM = 0.7;
/** One step of the "indent" setting: three spaces in the first font of the file */
const INDENT_MM = 2.79;
/** Borders closer than this become one */
const SNAP_MM = 1.4;
const MAX_ROW_PT = 400;

/** A text outside the main table. It is put in the column where it starts and may run over empty cells. */
interface FreeText {
  text: string;
  place: PrintedText;
  align: LayoutAlign;
  justified?: boolean;
}

interface Line extends PrintedBox {
  style: BorderStyle;
  color: string;
}

export interface ExcelPage {
  data: Cell[][];
  columns: { width: number }[];
  images: {
    content: Blob;
    contentType: string;
    width: number;
    height: number;
    dpi: number;
    anchor: { row: number; column: number };
    offsetX: number;
    offsetY: number;
  }[];
  page: PrintedPage;
  /** Texts with more than one style, as XML by cell address */
  richTexts: Map<string, string>;
  /** Page margins in inches that put the content where it is on the paper */
  margins: { left: number; right: number; top: number; bottom: number };
}

const right = (b: PrintedBox) => b.x + b.width;
const bottom = (b: PrintedBox) => b.y + b.height;

/** Adds a border position unless there is already one close by. */
function addEdge(edges: number[], value: number): void {
  if (edges.every((e) => Math.abs(e - value) > SNAP_MM)) {
    edges.push(value);
    edges.sort((a, b) => a - b);
  }
}

function nearest(edges: number[], value: number): number {
  let best = 0;
  edges.forEach((e, i) => {
    if (Math.abs(e - value) < Math.abs(edges[best] - value)) best = i;
  });
  return best;
}

/** Index of the column or row that holds a position. */
function slotOf(edges: number[], value: number): number {
  let slot = 0;
  for (let i = 0; i < edges.length - 1; i++) if (edges[i] <= value) slot = i;
  return slot;
}

/** Tables that keep their own rows and columns: those with borders, or else the largest open one. */
function pickGridTables(blocks: StructuredBlock[]): TableBlock[] {
  const tables = blocks.filter((b): b is TableBlock => b.kind === 'table' && Boolean(b.printed));
  const bordered = tables.filter((t) => t.printed?.borderWidth);
  if (bordered.length > 0) return bordered;
  return tables
    .filter((t) => !isKeyValueTable(t) && t.rows[0].length >= 3)
    .sort((a, b) => b.rows.length * b.rows[0].length - a.rows.length * a.rows[0].length)
    .slice(0, 1);
}

function freeTextsOf(block: StructuredBlock): FreeText[] {
  if (block.kind === 'kop') {
    return block.lines.flatMap((l) =>
      l.printed ? [{ text: l.text, place: l.printed, align: l.side ?? ('center' as const) }] : [],
    );
  }
  if (block.kind === 'heading' || block.kind === 'paragraph') {
    if (!block.printed) return [];
    return [{ text: block.text, place: block.printed, align: block.align, justified: block.kind === 'paragraph' && block.justified }];
  }
  if (block.kind !== 'table') return [];
  const cells = block.printed?.cells || [];
  const isPairs = isKeyValueTable(block);
  return block.rows.flatMap((row, r) =>
    row.flatMap((text, c): FreeText[] => {
      const place = cells[r]?.[c]?.text;
      if (!text || !place) return [];
      if (!isPairs) return [{ text, place, align: block.colAligns?.[c] || 'left' }];
      if (c === 1) return [];
      const colon = cells[r][1].text;
      if (c === 0 || !colon) return [{ text, place, align: 'left' }];
      // The colon and the value share a cell, as they stand together on paper
      return [
        {
          text: `: ${text}`,
          place: {
            ...place,
            x: colon.x,
            width: right(place) - colon.x,
            rows: place.rows?.map((r, i) =>
              i > 0 ? r : { ...r, words: [{ ...r.words[0], text: ':', x: colon.x, width: 0.5 }, ...r.words] },
            ),
          },
          align: 'left',
        },
      ];
    }),
  );
}

/** Gives text that was typed in by the user a place below the block before it. */
export function placeAddedBlocks(blocks: StructuredBlock[], page: PrintedPage): StructuredBlock[] {
  let shift = 0;
  let y = 15;
  let x = 15;
  const moved = <T extends PrintedBox & { rows?: PrintedLine[] }>(box: T): T => ({
    ...box,
    y: box.y + shift,
    rows: box.rows?.map((row) => ({ ...row, baseline: row.baseline + shift })),
  });
  const topOf = (block: StructuredBlock) => {
    if (block.kind === 'kop') return block.lines[0]?.printed?.y;
    return block.kind === 'table' ? block.printed?.ys[0] : block.printed?.y;
  };
  return blocks.map((block, index): StructuredBlock => {
    /** Moves the blocks below only as far as the added block needs */
    const makeRoom = (end: number) => {
      const next = blocks.slice(index + 1).map(topOf).find((top) => top !== undefined);
      if (next !== undefined) shift += Math.max(0, end + 2 - (next + shift));
      y = end + 2;
    };
    const sizePt = 10;
    const lineHeight = (sizePt / PT_PER_MM) * 1.5;
    const width = page.widthMm - x * 2;
    const added = (text: string, top: number): PrintedText => {
      const lines = Math.max(1, Math.ceil((textWidth(text, page.font, false) * sizePt) / PT_PER_MM / width));
      return { x, y: top, width, height: lineHeight * lines, lines, sizePt };
    };
    if (block.kind === 'rule') return block.printed ? { ...block, printed: moved(block.printed) } : block;
    if (block.kind === 'kop') {
      const lines = block.lines.map((l) => (l.printed ? { ...l, printed: moved(l.printed) } : l));
      const ends = lines.flatMap((l) => (l.printed ? [bottom(l.printed)] : []));
      if (ends.length > 0) y = Math.max(...ends) + 2;
      return { ...block, lines, printedRule: block.printedRule && moved(block.printedRule) };
    }
    if (block.kind === 'table') {
      if (block.printed) {
        const table = block.printed;
        const printed = {
          ...table,
          ys: table.ys.map((v) => v + shift),
          rules: table.rules?.map(moved),
          cells: table.cells.map((row) =>
            row.map((cell) => (cell.text ? { ...cell, text: moved(cell.text) } : cell)),
          ),
        };
        y = printed.ys[printed.ys.length - 1] + 2;
        return { ...block, printed };
      }
      const top = y;
      const colWidth = width / block.rows[0].length;
      const printed = {
        xs: Array.from({ length: block.rows[0].length + 1 }, (_, c) => x + colWidth * c),
        ys: Array.from({ length: block.rows.length + 1 }, (_, r) => top + lineHeight * r),
        cells: block.rows.map((row, r) =>
          row.map((text, c) =>
            text
              ? {
                  text: {
                    ...added(text, top + lineHeight * r),
                    x: x + colWidth * c + 1,
                    width: colWidth - 2,
                    height: lineHeight,
                    lines: 1,
                  },
                }
              : {},
          ),
        ),
        borderWidth: block.borderless ? undefined : 0.2,
      };
      makeRoom(top + lineHeight * block.rows.length);
      return { ...block, printed };
    }
    if (block.printed) {
      const printed = moved(block.printed);
      y = bottom(printed) + 2;
      x = Math.min(x, printed.x);
      return { ...block, printed };
    }
    const printed = added(block.text, y);
    makeRoom(bottom(printed));
    return { ...block, printed };
  });
}

/** Rows for the texts outside tables: texts side by side share a row, and tall ones span several. */
function findBands(texts: FreeText[]): [number, number][] {
  const bands: [number, number][] = [];
  const byHeight = [...texts].sort((a, b) => a.place.height - b.place.height);
  for (const { place } of byHeight) {
    const [from, to] = [place.y, bottom(place)];
    const shared = bands.filter(([a, b]) => {
      const overlap = Math.min(to, b) - Math.max(from, a);
      return overlap > Math.min(to - from, b - a) * 0.4;
    });
    if (shared.length === 0) bands.push([from, to]);
    else if (shared.length === 1 && to - from < (shared[0][1] - shared[0][0]) * 1.8) {
      shared[0][0] = Math.min(shared[0][0], from);
      shared[0][1] = Math.max(shared[0][1], to);
    }
  }
  return bands.sort((a, b) => a[0] - b[0]);
}

function addTextRows(ys: number[], texts: FreeText[], isInGrid: (y: number) => boolean): void {
  const outside = texts.filter((t) => !isInGrid(t.place.y + t.place.height / 2));
  const bands = findBands(outside).map(([from, to]) => {
    // Ink is lower than a line of text, so each row gets the room for its font
    const sizes = outside
      .filter((t) => t.place.lines === 1 && t.place.y >= from - 1 && bottom(t.place) <= to + 1)
      .map((t) => t.place.sizePt / PT_PER_MM);
    const needed = Math.max(0, ...sizes) * 1.3;
    const pad = Math.max(0.5, (needed - (to - from)) / 2);
    return { from, to, top: from - pad, end: to + pad };
  });
  bands.forEach((band, i) => {
    const above = bands[i - 1];
    if (above && above.end > band.top) {
      const middle = (above.to + band.from) / 2;
      above.end = middle;
      band.top = middle;
    }
  });
  for (const band of bands) {
    for (const edge of [band.top, band.end]) if (!isInGrid(edge)) addEdge(ys, edge);
  }
}

export const widthMm = (text: string, font: PrintedFont, isBold: boolean, sizePt: number) =>
  (textWidth(text, font, isBold) * sizePt) / PT_PER_MM;

/** The words with which new lines start when a text is wrapped. */
export function wrapAt(text: string, font: PrintedFont, isBold: boolean, sizePt: number, room: number): number[] {
  const starts: number[] = [];
  let line = '';
  text.split(/\s+/).forEach((word, i) => {
    const next = line ? `${line} ${word}` : word;
    if (line && widthMm(next, font, isBold, sizePt) > room) {
      starts.push(i);
      line = word;
    } else line = next;
  });
  return starts;
}

/** Keeps text on its printed lines: a font that would run too wide in Excel is made a little smaller. */
function fitSize(text: string, place: PrintedText, font: PrintedFont, room: number): number {
  const fits = (size: number) =>
    wrapAt(text, font, Boolean(place.bold), size, room).length < place.lines &&
    (place.lines > 1 || widthMm(text, font, Boolean(place.bold), size) <= room);
  let size = place.sizePt;
  // Text that the user made much longer wraps instead of shrinking away
  while (size > place.sizePt * 0.8 && !fits(size)) size -= 0.5;
  return Math.max(5, size);
}

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Writes a text whose words differ in style, or null when one style is enough. */
function richText(words: StyledWord[], breaks: number[], place: PrintedText, font: PrintedFont, sizePt: number): string | null {
  const styleOf = (w: StyledWord) => `${w.bold ? '<b/>' : ''}${w.italic ? '<i/>' : ''}${w.underline ? '<u/>' : ''}`;
  if (new Set(words.map(styleOf)).size < 2) return null;
  const runs: { style: string; text: string }[] = [];
  words.forEach((w, i) => {
    const last = runs[runs.length - 1];
    const text = (i === 0 ? '' : breaks.includes(i) ? '\n' : ' ') + w.text;
    if (last?.style === styleOf(w)) last.text += text;
    else {
      // The space goes with the word before, so that an underline starts at its word
      if (last) last.text += text[0];
      runs.push({ style: styleOf(w), text: last ? text.slice(1) : text });
    }
  });
  return runs
    .map(
      ({ style, text }) =>
        `<r><rPr>${style}<sz val="${sizePt}"/><color rgb="FF${(place.color || '#000000').slice(1)}"/><rFont val="${font}"/></rPr>` +
        `<t xml:space="preserve">${escapeXml(text)}</t></r>`,
    )
    .join('');
}

const columnName = (index: number): string =>
  (index >= 26 ? columnName(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26));

/**
 * Excel groups digits by the language of the computer. For amounts printed with points the points are
 * made part of the format, so that "1.312.500" looks the same on every computer and stays a number.
 */
function numberFormatFor(text: string, format: string): string {
  if (!/^(rp\.?\s*)?\d{1,3}(\.\d{3})+$/i.test(text.trim())) return format;
  const prefix = /^rp/i.test(text.trim()) ? '"Rp "' : '';
  return `[>=1000000000]${prefix}#\\.###\\.###\\.##0;[>=1000000]${prefix}#\\.###\\.##0;${prefix}#\\.##0`;
}

/** Keeps a number away from the right border: "_0" in a format leaves the room of a digit, "_i" of an i. */
function paddedFormat(format: string, freeMm: number, font: PrintedFont, sizePt: number): string {
  const digit = widthMm('0', font, false, sizePt);
  const narrow = widthMm('i', font, false, sizePt);
  const digits = Math.floor((freeMm + narrow * 0.4) / digit);
  const rest = Math.max(0, Math.round((freeMm - digits * digit) / narrow));
  const room = '_0'.repeat(Math.max(0, digits)) + '_i'.repeat(rest);
  return format.split(';').map((section) => section + room).join(';');
}

function borderStyleFor(widthMm: number): BorderStyle {
  return widthMm >= 0.42 ? 'medium' : 'thin';
}

/**
 * Lays a page out on a sheet the way it stands on paper. Column widths and row heights come from the
 * paper, so the sheet has the same size on screen and in print. Table cells stay separate cells.
 */
export function buildExcelPage(doc: StructuredOcrDocument): ExcelPage | null {
  const page = doc.page;
  if (!page) return null;
  const blocks = placeAddedBlocks(doc.blocks, page);
  const tables = pickGridTables(blocks);
  const texts = blocks.filter((b) => !tables.includes(b as TableBlock)).flatMap(freeTextsOf);
  if (tables.length === 0 && texts.length === 0) return null;

  const lines: Line[] = blocks.flatMap((block): Line[] => {
    const toLine = (box: PrintedRule, style: 'single' | 'double'): Line => ({
      ...box,
      style: style === 'double' || box.isDouble ? 'double' : borderStyleFor(box.height || 0.5),
      color: box.color || '#000000',
    });
    if (block.kind === 'rule') return block.printed ? [toLine(block.printed, block.style)] : [];
    if (block.kind === 'kop') {
      return block.printedRule ? [toLine(block.printedRule, block.ruleStyle)] : [];
    }
    if (block.kind !== 'table') return [];
    return (block.printed?.rules || []).map((r) => toLine(r, r.style));
  });

  // Columns
  const xs: number[] = [];
  const ys: number[] = [];
  for (const { printed } of tables) {
    printed?.xs.forEach((x) => addEdge(xs, x));
    printed?.ys.forEach((y) => addEdge(ys, y));
  }
  const boxes: PrintedBox[] = [...texts.map((t) => t.place), ...lines, ...page.pictures];
  if (boxes.length > 0) {
    addEdge(xs, Math.min(...boxes.map((b) => b.x), ...xs));
    addEdge(xs, Math.max(...boxes.map(right), ...xs));
  }
  if (!tables.some((t) => t.printed?.borderWidth)) {
    // Room for the padding of the outer cells, so that full lines of text do not wrap early
    xs[0] -= CELL_PADDING_MM;
    xs[xs.length - 1] = Math.max(xs[xs.length - 1], ...boxes.map(right)) + CELL_PADDING_MM * 1.6;
  }
  const isInGrid = (y: number) =>
    tables.some(({ printed }) => printed && y > printed.ys[0] && y < printed.ys[printed.ys.length - 1]);
  addTextRows(ys, texts, isInGrid);
  for (const line of lines) if (!isInGrid(line.y)) addEdge(ys, line.y);
  if (ys.length < 2) return null;

  if (tables.length === 0) {
    // Without a table to keep whole, each text can start its own column at exactly the right place
    for (const { place, align } of texts) {
      if (align === 'left' && place.x - xs[0] > CELL_PADDING_MM + 0.8) addEdge(xs, place.x - CELL_PADDING_MM);
    }
  }

  const pageMiddle = (xs[0] + xs[xs.length - 1]) / 2;
  const isPageCentered = (t: FreeText) =>
    t.align === 'center' && Math.abs(t.place.x + t.place.width / 2 - pageMiddle) < page.widthMm * 0.05;
  /** Column that a text is tied to: where it starts, or where it ends when it is aligned right */
  const anchorOf = (t: FreeText) =>
    t.align === 'right' ? slotOf(xs, right(t.place) - 0.5) : slotOf(xs, t.place.x + 0.5);
  const rowsOf = (t: FreeText): [number, number] => {
    const first = slotOf(ys, t.place.y + Math.min(1, t.place.height * 0.3));
    return [first, Math.max(first, slotOf(ys, bottom(t.place) - Math.min(1, t.place.height * 0.3)))];
  };
  // A text only runs over empty cells, so the next text in its row must start in a column after it
  for (const a of texts) {
    for (const b of texts) {
      if (a === b || a.place.x > b.place.x || isPageCentered(a) || isPageCentered(b)) continue;
      const [a0, a1] = rowsOf(a);
      const [b0, b1] = rowsOf(b);
      if (a1 < b0 || b1 < a0 || xs[anchorOf(b)] >= right(a.place) - SNAP_MM) continue;
      addEdge(xs, Math.max(right(a.place) + 0.3, b.place.x - CELL_PADDING_MM));
    }
  }

  /** Indent steps of a text; rounded down for texts that would otherwise run off the paper */
  const indentOf = (t: FreeText, from: number, to: number) => {
    if (isPageCentered(t)) return 0;
    const isRight = t.align === 'right' && t.place.lines === 1;
    const steps = (isRight ? to - right(t.place) : t.place.x - from) - CELL_PADDING_MM;
    const isLast = right(t.place) > xs[xs.length - 1] - INDENT_MM;
    return Math.max(0, isLast ? Math.floor(steps / INDENT_MM + 0.15) : Math.round(steps / INDENT_MM));
  };
  if (!tables.some((t) => t.printed?.borderWidth)) {
    // Room for the whole of the last text, as Excel prints an extra column for what sticks out
    const ends = texts.flatMap((t) => {
      if (t.align !== 'left' || t.place.lines > 1) return [];
      const from = xs[anchorOf(t)];
      const drawn = widthMm(t.text, t.place.font || page.font, Boolean(t.place.bold), t.place.sizePt);
      return [from + CELL_PADDING_MM * 2.4 + indentOf(t, from, 0) * INDENT_MM + drawn];
    });
    xs[xs.length - 1] = Math.min(page.widthMm - 1, Math.max(xs[xs.length - 1], ...ends));
  }

  const colCount = xs.length - 1;
  const rowCount = ys.length - 1;
  const data: (CellObject | null)[][] = Array.from({ length: rowCount }, () =>
    new Array<CellObject | null>(colCount).fill(null),
  );
  /** Cells that a merged cell or a table already uses, with the cell that owns them */
  const owner: (CellObject | null)[][] = data.map((r) => [...r]);
  const put = (cell: CellObject, r0: number, c0: number, r1: number, c1: number) => {
    data[r0][c0] = {
      ...cell,
      rowSpan: r1 > r0 ? r1 - r0 + 1 : undefined,
      columnSpan: c1 > c0 ? c1 - c0 + 1 : undefined,
    } as CellObject;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) owner[r][c] = data[r0][c0];
  };
  /** Row heights in points for text that was made longer than it is on paper */
  const neededHeights = new Array<number>(rowCount).fill(1);
  const isFree = (r0: number, c0: number, r1: number, c1: number) => {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (owner[r][c]) return false;
    return true;
  };
  const fontOf = (place: PrintedText, sizePt: number) => ({
    fontFamily: place.font || page.font,
    fontSize: sizePt,
    fontWeight: place.bold ? ('bold' as const) : undefined,
    fontStyle: place.italic ? ('italic' as const) : undefined,
    textColor: place.color,
  });

  const richTexts = new Map<string, string>();
  /** The text with the line breaks of the paper, where Excel would break it elsewhere */
  const textWithStyles = (
    text: string,
    place: PrintedText,
    size: number,
    room: number,
    row: number,
    col: number,
    isJustified = false,
  ) => {
    if (!place.rows) return text;
    const font = place.font || page.font;
    const { words, isUnchanged } = styleWords(place, text);
    let breaks: number[] = [];
    if (isUnchanged && place.lines > 1) {
      const printed = words.flatMap((w, i) => (i > 0 && w.line !== words[i - 1].line ? [i] : []));
      // Programs differ a little in how wide they draw text. Only justified text is left to wrap by itself,
      // as Excel does not stretch a line that ends in a break, and only when there is no doubt about it.
      const isSure = [0.99, 1.01].every(
        (share) => wrapAt(text, font, Boolean(place.bold), size, room * share).join() === printed.join(),
      );
      if (!isJustified || !isSure) breaks = printed;
    }
    const rich = richText(words, breaks, place, font, size);
    if (rich) richTexts.set(`${columnName(col)}${row + 1}`, rich);
    return breaks.length === 0 ? text : words.map((w, i) => (i === 0 ? '' : breaks.includes(i) ? '\n' : ' ') + w.text).join('');
  };

  for (const table of tables) {
    const printed = table.printed;
    if (!printed) continue;
    const border = printed.borderWidth
      ? { borderStyle: borderStyleFor(printed.borderWidth), borderColor: printed.borderColor || '#000000' }
      : {};
    // The cells of a column share one distance to the border
    const usualIndent = (align: LayoutAlign, col: number) => {
      const free = printed.cells
        .flatMap((row, r) => {
          const cell = row[col];
          const isMerged = table.merges?.some((m) => m.row === r && m.col === col);
          const own = cell?.align || table.colAligns?.[col] || 'left';
          if (!cell?.text || isMerged || own !== align) return [];
          return align === 'right'
            ? printed.xs[col + 1] - right(cell.text)
            : cell.text.x - printed.xs[col];
        })
        .sort((a, b) => a - b);
      return free[free.length >> 1];
    };
    table.rows.forEach((row, r) => {
      row.forEach((text, c) => {
        const merge = table.merges?.find(
          (m) => r >= m.row && r < m.row + m.rowSpan && c >= m.col && c < m.col + m.colSpan,
        );
        if (merge && (merge.row !== r || merge.col !== c)) return;
        const look = printed.cells[r]?.[c] || {};
        const x0 = printed.xs[c];
        const x1 = printed.xs[c + (merge?.colSpan || 1)];
        const c0 = nearest(xs, x0);
        const c1 = Math.max(c0, nearest(xs, x1) - 1);
        const r0 = nearest(ys, printed.ys[r]);
        const r1 = Math.max(r0, nearest(ys, printed.ys[r + (merge?.rowSpan || 1)]) - 1);
        if (r0 >= rowCount || c0 >= colCount || !isFree(r0, c0, r1, c1)) return;
        const base = { ...border, backgroundColor: look.fill };
        if (!text) {
          if (printed.borderWidth || look.fill) put(base as CellObject, r0, c0, r1, c1);
          return;
        }
        const align = look.align || table.colAligns?.[c] || 'left';
        const place = look.text || {
          x: x0,
          y: printed.ys[r],
          width: x1 - x0,
          height: 4,
          lines: 1,
          sizePt: 10,
        };
        const own = align === 'right' ? x1 - right(place) : place.x - x0;
        const isOpenTitle = !printed.borderWidth && r === 0;
        const free = merge || isOpenTitle ? own : (usualIndent(align, c) ?? own);
        const inside = x1 - x0 - CELL_PADDING_MM * 2;
        // A text that nearly fills its column needs the room more than its distance to the border
        const spare = place.lines > 1 ? inside * 0.3 : inside - place.width * 1.05;
        const steps = Math.min(
          Math.round((free - CELL_PADDING_MM) / INDENT_MM + 0.12),
          Math.floor(spare / INDENT_MM),
        );
        const indent = align === 'center' ? 0 : Math.max(0, Math.min(15, steps));
        const room = inside - indent * INDENT_MM;
        const size = fitSize(text, place, place.font || page.font, room);
        const isTooWide =
          widthMm(text, place.font || page.font, Boolean(place.bold), size) > room;
        const number = table.hasHeader && r === 0 ? null : parseIndonesianNumber(text);
        const style = {
          ...base,
          ...fontOf(place, size),
          align,
          alignVertical: look.alignVertical || ('center' as const),
          indent: indent || undefined,
          wrap: place.lines > 1 || isTooWide || undefined,
        };
        // Excel shows #### for a number that does not fit, so such a number stays text
        const value = textWithStyles(text, place, size, room, r0, c0);
        if (isTooWide && r0 === r1 && !value.includes('\n')) {
          const lineCount = 1 + wrapAt(text, place.font || page.font, Boolean(place.bold), size, room).length;
          if (lineCount > place.lines) neededHeights[r0] = Math.max(neededHeights[r0], lineCount * size * 1.25);
        }
        put(
          (number && !isTooWide
            ? {
                value: number.value,
                type: Number,
                ...style,
                format:
                  align === 'right'
                    ? paddedFormat(
                        numberFormatFor(text, number.format),
                        Math.min(free, x1 - x0 - place.width - 1) - CELL_PADDING_MM,
                        place.font || page.font,
                        size,
                      )
                    : numberFormatFor(text, number.format),
                indent: align === 'right' ? undefined : style.indent,
              }
            : { value, type: String, ...style }) as CellObject,
          r0,
          c0,
          r1,
          c1,
        );
      });
    });
  }

  for (const item of [...texts].sort((a, b) => a.place.y - b.place.y || a.place.x - b.place.x)) {
    const { place, text } = item;
    const [r0, r1] = rowsOf(item);
    const isWrapped = place.lines > 1;
    const isCentered = isPageCentered(item);
    let c0 = isCentered ? 0 : anchorOf(item);
    let c1 = isCentered ? colCount - 1 : c0;
    // Merged cells cut off their text, so a tall text takes all the columns it covers
    if ((isWrapped || r1 > r0) && !isCentered) {
      c0 = slotOf(xs, place.x + 0.5);
      c1 = Math.max(c0, nearest(xs, right(place)) - 1);
      if (xs[c1 + 1] < right(place) - 1 && c1 < colCount - 1) c1++;
    }
    if (!isFree(r0, c0, r1, c1)) {
      const taken = data[r0][c0] as { value?: unknown; type?: unknown } | null;
      if (taken && taken.type === String) {
        taken.value = `${String(taken.value)} ${text}`;
        richTexts.delete(`${columnName(c0)}${r0 + 1}`);
      }
      else if (isFree(r0, anchorOf(item), r0, anchorOf(item))) {
        put({ value: text, type: String, ...fontOf(place, place.sizePt) } as CellObject, r0, anchorOf(item), r0, anchorOf(item));
      }
      continue;
    }
    const isRight = item.align === 'right' && !isWrapped;
    const indent = indentOf(item, xs[c0], xs[c1 + 1]);
    const room = xs[c1 + 1] - xs[c0] - CELL_PADDING_MM * 2 - indent * INDENT_MM;
    const size = isWrapped ? fitSize(text, place, place.font || page.font, room) : place.sizePt;
    const value = textWithStyles(text, place, size, room, r0, c0, item.justified);
    const align = isCentered ? 'center' : isRight ? 'right' : 'left';
    put(
      {
        value,
        type: String,
        ...fontOf(place, size),
        align: (item.justified && isWrapped && !value.includes('\n') ? 'justify' : align) as 'left',
        // "justify" spreads wrapped lines over the height of the paragraph, as on paper
        alignVertical: (isWrapped ? 'justify' : 'center') as 'center',
        indent: indent || undefined,
        wrap: isWrapped || undefined,
        textDecoration: place.underline ? { underline: true } : undefined,
      } as CellObject,
      r0,
      c0,
      r1,
      c1,
    );
  }

  for (const line of lines) {
    const edge = nearest(ys, line.y);
    const from = nearest(xs, line.x);
    const to = Math.max(from + 1, nearest(xs, right(line)));
    const isAbove = edge === 0;
    const row = isAbove ? 0 : edge - 1;
    for (let c = from; c < to; c++) {
      const cell = (owner[row][c] ?? {}) as Record<string, unknown>;
      cell[isAbove ? 'topBorderStyle' : 'bottomBorderStyle'] = line.style;
      cell[isAbove ? 'topBorderColor' : 'bottomBorderColor'] = line.color;
      if (!owner[row][c]) put(cell as unknown as CellObject, row, c, row, c);
    }
  }

  // Row heights are set through any cell of the row
  for (let r = 0; r < rowCount; r++) {
    const height = Math.min(MAX_ROW_PT, Math.max(neededHeights[r], (ys[r + 1] - ys[r]) * PT_PER_MM));
    const at = data[r].findIndex((cell) => cell !== null);
    if (at >= 0) (data[r][at] as { height?: number }).height = height;
    else {
      const free = owner[r].findIndex((cell) => cell === null);
      if (free >= 0) data[r][free] = { height } as CellObject;
    }
  }

  return {
    data: data as Cell[][],
    columns: xs.slice(1).map((x, i) => ({
      width: Math.max(0.5, Math.round((((x - xs[i]) * PX_PER_MM) / PX_PER_COLUMN_UNIT) * 256) / 256),
    })),
    images: page.pictures.map((p) => {
      const column = slotOf(xs, p.x);
      const row = slotOf(ys, p.y);
      return {
        content: new Blob([p.png as BlobPart], { type: 'image/png' }),
        contentType: 'image/png',
        width: Math.round(p.width * PX_PER_MM),
        height: Math.round(p.height * PX_PER_MM),
        dpi: 96,
        anchor: { row: row + 1, column: column + 1 },
        offsetX: Math.round(Math.max(0, p.x - xs[column]) * PX_PER_MM),
        offsetY: Math.round(Math.max(0, p.y - ys[row]) * PX_PER_MM),
      };
    }),
    page,
    richTexts,
    margins: {
      left: Math.max(0, xs[0]) / 25.4,
      top: Math.max(0, ys[0]) / 25.4,
      // A little room to spare keeps the page on one sheet
      right: Math.max(0, page.widthMm - xs[xs.length - 1] - 3) / 25.4,
      bottom: Math.max(0, page.heightMm - ys[ys.length - 1] - 3) / 25.4,
    },
  };
}

const PAPER_CODES: Record<PrintedPage['paper'], number> = { Letter: 1, A4: 9, F4: 14, custom: 9 };

/** Adds the print settings that the Excel library has no options for: real margins, paper and one page. */
export function printSetup(pages: (ExcelPage | null)[]) {
  return {
    files: {
      transform: {
        'xl/styles.xml': {
          // Excel counts column widths in digits of the first font. In this one a digit is as wide on
          // screen as on paper, so columns come out the same everywhere.
          transform: (xml: string) =>
            xml.replace(/<font>(?!<name)/, '<font><sz val="9.5"/><name val="Arial"/>'),
        },
        'xl/worksheets/sheet{id}.xml': {
          transform: (xml: string, _options: unknown, { sheetIndex }: { sheetIndex: number }) => {
            const sheet = pages[sheetIndex];
            if (!sheet) return xml;
            const { page, margins, richTexts } = sheet;
            const attributes = Object.entries(margins)
              .map(([side, inches]) => `${side}="${inches.toFixed(3)}"`)
              .join(' ');
            const orientation = page.widthMm > page.heightMm ? 'landscape' : 'portrait';
            const setup =
              `<pageMargins ${attributes} header="0" footer="0"/>` +
              `<pageSetup paperSize="${PAPER_CODES[page.paper]}" orientation="${orientation}" fitToWidth="1" fitToHeight="1"/>`;
            return xml
              .replace(/<c r="([A-Z]+\d+)"([^>]*) t="s"><v>\d+<\/v><\/c>/g, (cell, address: string, rest: string) => {
                const rich = richTexts.get(address);
                return rich ? `<c r="${address}"${rest} t="inlineStr"><is>${rich}</is></c>` : cell;
              })
              .replace(/<worksheet[^>]*>/, (tag) => `${tag}<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`)
              .replace(/<drawing |<\/worksheet>/, (tag) => `${setup}${tag}`);
          },
        },
      },
    },
  };
}
