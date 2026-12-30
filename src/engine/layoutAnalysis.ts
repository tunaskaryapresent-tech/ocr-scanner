import type {
  LayoutAlign,
  PrintedCell,
  PrintedText,
  StructuredBlock,
  TableMerge,
} from '../types/ocr';
import type { GridCell, PageRule, TableGrid } from './tableGrid';

export interface LayoutWord {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  confidence: number;
}

/** One printed line across the page, with its words ordered left to right. */
export interface VisualLine {
  words: LayoutWord[];
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  height: number;
}

export interface PageFrame {
  /** Left and right limits of the printable area, in page pixels */
  left: number;
  right: number;
}

type TableBlock = Extract<StructuredBlock, { kind: 'table' }>;
type ParagraphBlock = Extract<StructuredBlock, { kind: 'paragraph' }>;

const LIST_MARKER = /^(\(?(\d{1,3}|[a-zA-Z]|[ivxIVX]{1,4})[.)]|[-•*–])\s+\S/;

function median(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Drops specks that recognizers report as text: leftover border strokes and unreadable single marks. */
export function isNoise(word: LayoutWord): boolean {
  if (/^[|¦_~`]+$/.test(word.text)) return true;
  return (
    word.confidence < 30 &&
    !/[a-zA-Z0-9\u0600-\u06FF\u3040-\u30FF\u4E00-\u9FFF]{2,}|\d/.test(word.text)
  );
}

/**
 * Drops logos and drawings that were read as a few odd characters, such as "(A;", much taller than the
 * text. A lone small letter of that size is a signature: a wave of the pen reads as a clear "m".
 */
export function withoutDrawings(words: LayoutWord[]): LayoutWord[] {
  const typical = median(
    words.map((w) => w.y1 - w.y0),
    22,
  );
  return words.filter(
    (w) =>
      w.y1 - w.y0 < typical * 2.2 ||
      (w.confidence >= 85 && !/^\p{Ll}$/u.test(w.text)) ||
      /[\p{L}\d]{2}/u.test(w.text),
  );
}

function makeLine(words: LayoutWord[]): VisualLine {
  const sorted = [...words].sort((a, b) => a.x0 - b.x0);
  const heights = sorted.map((w) => w.y1 - w.y0).sort((a, b) => a - b);
  return {
    words: sorted,
    text: sorted.map((w) => w.text).join(' '),
    x0: sorted[0].x0,
    x1: Math.max(...sorted.map((w) => w.x1)),
    y0: Math.min(...sorted.map((w) => w.y0)),
    y1: Math.max(...sorted.map((w) => w.y1)),
    height: Math.max(8, heights[Math.floor((heights.length - 1) * 0.8)]),
  };
}

/** Groups words into printed lines. Each word is compared with its nearest neighbour, so tilt is tolerated. */
export function groupWordsIntoLines(words: LayoutWord[]): VisualLine[] {
  const typicalHeight = median(
    words.map((w) => w.y1 - w.y0),
    22,
  );
  const lines: LayoutWord[][] = [];
  for (const word of [...words].sort((a, b) => a.x0 - b.x0)) {
    const center = (word.y0 + word.y1) / 2;
    let best: LayoutWord[] | null = null;
    let bestDistance = Infinity;
    for (const line of lines) {
      const last = line[line.length - 1];
      const distance = Math.abs(center - (last.y0 + last.y1) / 2);
      const overlap = Math.min(word.y1, last.y1) - Math.max(word.y0, last.y0);
      const smaller = Math.min(word.y1 - word.y0, last.y1 - last.y0);
      if (
        distance < bestDistance &&
        overlap >= smaller * 0.5 &&
        (distance <= typicalHeight * 0.75 || overlap >= smaller * 0.85) &&
        word.x0 >= last.x1 - typicalHeight
      ) {
        best = line;
        bestDistance = distance;
      }
    }
    if (best) best.push(word);
    else lines.push([word]);
  }
  return lines.map(makeLine).sort((a, b) => a.y0 + a.y1 - (b.y0 + b.y1));
}

interface Extent {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function placeRule(rule: PageRule) {
  return { x: rule.xStart, y: rule.y, width: rule.xEnd - rule.xStart, height: 0 };
}

/** Words that the user should check against the page */
export const isUnclear = (w: LayoutWord) =>
  w.confidence > 0 && w.confidence < 52 && /[a-zA-Z0-9]{2,}/.test(w.text);

/** Notes where a text stands, still in page pixels. `applyPrintedLook` adds the size and turns it into mm. */
export function placeText(parts: Extent[], lines: number): PrintedText {
  const x = Math.min(...parts.map((p) => p.x0));
  const y = Math.min(...parts.map((p) => p.y0));
  return {
    x,
    y,
    width: Math.max(...parts.map((p) => p.x1)) - x,
    height: Math.max(...parts.map((p) => p.y1)) - y,
    lines,
    sizePt: 0,
  };
}

/** Makes a text place grow with a line that continues it. */
function extendPlace(place: PrintedText, line: Extent): PrintedText {
  const { x, y, width, height, lines } = place;
  return placeText([{ x0: x, y0: y, x1: x + width, y1: y + height }, line], lines + 1);
}

/** Row borders halfway between the printed rows; rows without text share the room between their neighbours. */
function rowEdges(rows: (Extent | null)[], height: number): number[] {
  const edges: number[] = [];
  let previous: Extent | null = null;
  let blanks = 0;
  for (const row of rows) {
    if (!row) {
      blanks++;
      continue;
    }
    if (!previous) edges.push(row.y0 - height * 0.4);
    else if (blanks === 0) edges.push((previous.y1 + row.y0) / 2);
    else {
      const from = previous.y1 + height * 0.3;
      const to = row.y0 - height * 0.3;
      for (let n = 0; n <= blanks; n++) edges.push(from + ((to - from) * n) / blanks);
    }
    previous = row;
    blanks = 0;
  }
  if (previous) edges.push(previous.y1 + height * 0.4);
  return edges;
}

function joinWords(words: LayoutWord[]): string {
  return groupWordsIntoLines(words)
    .map((l) => l.text)
    .reduce(appendLine, '');
}

/** Joins two printed lines, undoing end-of-line hyphenation but keeping words such as "anak-anak". */
function appendLine(text: string, next: string): string {
  if (!text) return next;
  const split = text.match(/([\p{L}]+)-$/u);
  const following = next.match(/^\p{Ll}+/u);
  if (split && following) {
    const isRepeatedWord = split[1].toLowerCase() === following[0];
    return isRepeatedWord ? text + next : text.slice(0, -1) + next;
  }
  return `${text} ${next}`;
}

export function isNumericText(text: string): boolean {
  return /^(rp\.?\s*)?[-(]?\d[\d.,\s]*\)?\s*%?(,-)?$/i.test(text.trim());
}

/** Picks the alignment whose edge moves least from row to row. */
function alignmentFrom(
  extents: { left: number; right: number }[],
  texts: string[],
  height: number,
): LayoutAlign {
  if (extents.length < 2) {
    return texts.length > 0 && texts.every(isNumericText) ? 'right' : 'left';
  }
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
  const left = spread(extents.map((e) => e.left));
  const right = spread(extents.map((e) => e.right));
  const center = spread(extents.map((e) => (e.left - e.right) / 2));
  if (texts.length > 0 && texts.every(isNumericText) && right <= height * 0.5) {
    // Numbers of equal length line up on both sides, so the free space decides
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    const offset = mean(extents.map((e) => e.left - e.right));
    // They stand at the very start of the column, such as the numbers in front of names
    if (left <= height * 0.5 && mean(extents.map((e) => e.left)) < height * 0.25 && offset < -height) return 'left';
    return left <= height * 0.5 && Math.abs(offset) <= height * 0.7 ? 'center' : 'right';
  }
  if (left <= height * 0.5) return 'left';
  if (right <= height * 0.5) return 'right';
  if (center <= height * 0.6) return 'center';
  if (texts.every(isNumericText)) return 'right';
  return left <= right ? 'left' : 'right';
}

/**
 * Small percent signs are often read as "96" or "90". When the other values in a column are
 * percentages with the same number of decimals, "110,196" can only be "110,1%".
 */
function repairPercentColumns(rows: string[][]): void {
  const percent = /^\d{1,3}(?:[.,](\d{1,2}))?%$/;
  for (let c = 0; c < (rows[0]?.length || 0); c++) {
    const cells = rows.map((r) => r[c]).filter((t) => percent.test(t));
    if (cells.length < 2) continue;
    const decimals = new Set(cells.map((t) => t.match(percent)?.[1]?.length || 0));
    for (const row of rows) {
      const misread = row[c].match(/^(\d{1,3}(?:[.,](\d{1,2}))?)9[06]$/);
      if (misread && misread[2] && decimals.has(misread[2].length)) row[c] = `${misread[1]}%`;
    }
  }
}

/**
 * A decimal comma that is only a few pixels large can be read as a point. A column of "82,0" and "77,7"
 * shows that "78.7" has a comma too. Points before three digits mark thousands and stay.
 */
function repairDecimalColumns(rows: string[][]): void {
  for (let c = 0; c < (rows[0]?.length || 0); c++) {
    const cells = rows.map((r) => r[c]);
    const commas = cells.filter((t) => /^\d+,\d{1,2}$/.test(t)).length;
    const points = cells.filter((t) => /^\d+\.\d{1,2}$/.test(t)).length;
    if (commas < 2 || commas <= points) continue;
    for (const row of rows) if (/^\d+\.\d{1,2}$/.test(row[c])) row[c] = row[c].replace('.', ',');
  }
}

function looksLikeHeader(rows: string[][]): boolean {
  if (rows.length < 2) return false;
  const first = rows[0].filter(Boolean);
  if (first.length < 2 || first.some(isNumericText)) return false;
  // Column titles stand above numbers, or above a numbered first column
  return rows.slice(1).some((r) => r.some(isNumericText)) || /^no\.?$/i.test(rows[0][0] || '');
}

/** Fills a bordered table with the words that lie inside each cell. */
function gridToTable(grid: TableGrid, words: LayoutWord[]): TableBlock {
  const contents = new Map<GridCell, LayoutWord[]>();
  for (const word of words) {
    const cell = grid.cellAt((word.x0 + word.x1) / 2, (word.y0 + word.y1) / 2);
    if (!cell) continue;
    const list = contents.get(cell);
    if (list) list.push(word);
    else contents.set(cell, [word]);
  }

  const rows = Array.from({ length: grid.rowCount }, () =>
    new Array<string>(grid.colCount).fill(''),
  );
  const merges: TableMerge[] = [];
  const height = median(
    words.map((w) => w.y1 - w.y0),
    22,
  );
  const extents: { left: number; right: number }[][] = Array.from(
    { length: grid.colCount },
    () => [],
  );
  const texts: string[][] = Array.from({ length: grid.colCount }, () => []);
  const printedCells: PrintedCell[][] = rows.map((row) => row.map(() => ({})));

  for (const cell of grid.cells) {
    if (cell.rowSpan > 1 || cell.colSpan > 1) merges.push({ ...cell });
    const inside = contents.get(cell);
    if (!inside) continue;
    const text = joinWords(inside);
    rows[cell.row][cell.col] = text;
    printedCells[cell.row][cell.col].text = placeText(inside, groupWordsIntoLines(inside).length);
    if (cell.colSpan === 1 && cell.row > 0) {
      const bounds = grid.cellBoundsX(cell);
      extents[cell.col].push({
        left: Math.min(...inside.map((w) => w.x0)) - bounds.x0,
        right: bounds.x1 - Math.max(...inside.map((w) => w.x1)),
      });
      texts[cell.col].push(text);
    }
  }

  repairPercentColumns(rows);
  repairDecimalColumns(rows);
  return {
    kind: 'table',
    rows,
    borderless: false,
    colWidths: grid.colWidths,
    colAligns: extents.map((e, c) => alignmentFrom(e, texts[c], height)),
    merges: merges.length > 0 ? merges : undefined,
    hasHeader: looksLikeHeader(rows),
    printed: {
      xs: [...grid.xs],
      ys: [...grid.ys],
      cells: printedCells,
      borderWidth: grid.thickness,
    },
  };
}

interface KeyValue {
  key: string;
  value: string;
  valueX: number;
  colonX: number;
  hasGap: boolean;
}

/** Reads "Label : Value", where the colon stands alone or touches one of its neighbours. */
function parseKeyValue(line: VisualLine): KeyValue | null {
  for (let i = 0; i < Math.min(line.words.length, 7); i++) {
    const word = line.words[i];
    const starts = word.text.startsWith(':');
    const ends = word.text.endsWith(':');
    if (!starts && !ends) continue;
    const keyWords = line.words.slice(0, i).map((w) => w.text);
    if (ends && word.text !== ':') keyWords.push(word.text.slice(0, -1));
    const valueWords = line.words.slice(i + 1);
    const value = [starts ? word.text.slice(1) : '', ...valueWords.map((w) => w.text)]
      .filter(Boolean)
      .join(' ');
    const key = keyWords.join(' ');
    if (!key || key.length > 40 || !value) return null;
    const previous = line.words[i - 1];
    // A wide space later in the line means more columns, which the column finder handles
    const hasMoreColumns = valueWords.some((w, k) => {
      const before = k === 0 ? word : valueWords[k - 1];
      return k > 0 && w.x0 - before.x1 > line.height * 1.8;
    });
    if (hasMoreColumns) return null;
    return {
      key,
      value,
      valueX:
        starts && word.text.length > 1
          ? word.x0 + line.height * 0.4
          : (valueWords[0]?.x0 ?? word.x1),
      colonX: starts ? word.x0 : word.x1,
      hasGap: starts && previous !== undefined && word.x0 - previous.x1 > line.height * 0.9,
    };
  }
  return null;
}

/** Collects consecutive "Label : Value" lines, including values that wrap onto the next line. */
function takeKeyValueTable(
  lines: VisualLine[],
  start: number,
  frame: PageFrame,
): { block: TableBlock; next: number } | null {
  const first = parseKeyValue(lines[start]);
  if (!first) return null;
  const rows: string[][] = [[first.key, ':', first.value]];
  const place = (line: VisualLine, pair: KeyValue): PrintedCell[] => [
    { text: placeText([{ ...line, x1: Math.max(line.x0 + 1, pair.colonX - 2) }], 1) },
    { text: placeText([{ ...line, x0: pair.colonX, x1: pair.colonX + line.height * 0.2 }], 1) },
    { text: placeText([{ ...line, x0: Math.min(pair.valueX, line.x1 - 1) }], 1) },
  ];
  const cells = [place(lines[start], first)];
  const extents: Extent[] = [{ ...lines[start] }];
  let last = first;
  let anyGap = first.hasGap;
  let next = start + 1;
  for (; next < lines.length; next++) {
    const line = lines[next];
    const previous = lines[next - 1];
    if (line.y0 - previous.y1 > previous.height * 2.2) break;
    const pair = parseKeyValue(line);
    if (
      pair &&
      (Math.abs(pair.colonX - last.colonX) < line.height * 1.6 ||
        Math.abs(line.x0 - lines[start].x0) < line.height)
    ) {
      rows.push([pair.key, ':', pair.value]);
      cells.push(place(line, pair));
      extents.push({ ...line });
      anyGap = anyGap || pair.hasGap;
      last = pair;
      continue;
    }
    if (
      !pair &&
      Math.abs(line.x0 - last.valueX) < line.height * 1.2 &&
      last.valueX - lines[start].x0 > line.height * 3
    ) {
      const row = rows[rows.length - 1];
      row[2] = appendLine(row[2], line.text);
      const value = cells[cells.length - 1][2];
      if (value.text) value.text = extendPlace(value.text, line);
      extents[extents.length - 1].y1 = line.y1;
      continue;
    }
    break;
  }
  if (rows.length < 2 && !anyGap) return null;
  const width = Math.max(1, frame.right - frame.left);
  const keyWidth = Math.min(0.5, Math.max(0.12, (last.colonX - lines[start].x0) / width));
  return {
    block: {
      kind: 'table',
      rows,
      borderless: true,
      colWidths: [keyWidth, 0.03, 0.97 - keyWidth],
      printed: {
        xs: [
          Math.min(...extents.map((e) => e.x0)),
          last.colonX,
          last.valueX,
          Math.max(...extents.map((e) => e.x1)),
        ],
        ys: rowEdges(extents, lines[start].height),
        cells,
      },
    },
    next,
  };
}

interface Gutter {
  from: number;
  to: number;
}

function gapsOf(line: VisualLine, minGap: number): Gutter[] {
  const gaps: Gutter[] = [];
  let reach = line.words[0].x1;
  for (const word of line.words.slice(1)) {
    if (word.x0 - reach >= minGap) gaps.push({ from: reach, to: word.x0 });
    reach = Math.max(reach, word.x1);
  }
  return gaps;
}

/** Keeps the parts of the gutters that the line leaves empty. */
function narrowGutters(gutters: Gutter[], line: VisualLine, minWidth: number): Gutter[] {
  const result: Gutter[] = [];
  for (const gutter of gutters) {
    let from = gutter.from;
    for (const word of line.words) {
      if (word.x1 <= from || word.x0 >= gutter.to) continue;
      if (word.x0 - from >= minWidth) result.push({ from, to: word.x0 });
      from = Math.max(from, word.x1);
    }
    if (gutter.to - from >= minWidth) result.push({ from, to: gutter.to });
  }
  return result;
}

/**
 * Finds a table without vertical borders: consecutive lines that leave the same vertical strips empty.
 * Rows with a missing value stay in the table because the strips still run through them.
 */
function takeAlignedColumns(
  lines: VisualLine[],
  start: number,
  frame: PageFrame,
): { block: TableBlock; next: number } | null {
  const height = lines[start].height;
  const wideGap = height * 1.3;
  const minGutter = height * 0.95;
  if (gapsOf(lines[start], wideGap).length === 0) return null;

  const pageGutter = [{ from: frame.left - height * 4, to: frame.right + height * 4 }];
  const inner = (gutters: Gutter[], members: VisualLine[]) => {
    const left = Math.min(...members.map((l) => l.x0));
    const right = Math.max(...members.map((l) => l.x1));
    return gutters.filter((g) => g.from >= left && g.to <= right);
  };

  let gutters = narrowGutters(pageGutter, lines[start], minGutter);
  const members = [lines[start]];
  let next = start + 1;
  for (; next < lines.length; next++) {
    const line = lines[next];
    const previous = members[members.length - 1];
    const isSignatureGap =
      line.y0 - previous.y1 > height * 2.6 &&
      line.y0 - previous.y1 < height * 9 &&
      members.length >= 2 &&
      inner(gutters, members).length === 1 &&
      gapsOf(line, wideGap).length === 1;
    if (line.y0 - previous.y1 > height * 2.6 && !isSignatureGap) break;
    const narrowed = narrowGutters(gutters, line, minGutter);
    const before = inner(gutters, members).length;
    const after = inner(narrowed, [...members, line]).length;
    if (after === 0) break;
    const hasOwnGap = gapsOf(line, wideGap).length > 0;
    if (after < before && !hasOwnGap) break;
    // Losing most columns means that a different table starts here
    if (after < before * 0.6) break;
    gutters = narrowed;
    members.push(line);
  }

  const separators = inner(gutters, members).map((g) => (g.from + g.to) / 2);
  if (separators.length === 0) return null;
  const withGaps = members.filter((l) => gapsOf(l, wideGap).length > 0).length;
  if (
    members.length === 1 &&
    Math.max(...gapsOf(lines[start], wideGap).map((g) => g.to - g.from)) < height * 3
  ) {
    return null;
  }
  if (members.length > 1 && withGaps < 2) return null;

  const colCount = separators.length + 1;
  const columnOf = (w: LayoutWord) => separators.filter((s) => (w.x0 + w.x1) / 2 > s).length;
  const left = Math.min(...members.map((l) => l.x0));
  const right = Math.max(...members.map((l) => l.x1));
  const edges = [left, ...separators, right];

  const extents: { left: number; right: number }[][] = Array.from({ length: colCount }, () => []);
  const rows: string[][] = [];
  const printedRows: { cells: PrintedCell[]; extent: Extent | null }[] = [];
  members.forEach((line, rowIndex) => {
    const cells: LayoutWord[][] = Array.from({ length: colCount }, () => []);
    for (const word of line.words) cells[columnOf(word)].push(word);
    const texts = cells.map((c) => c.map((w) => w.text).join(' '));
    // A row that only continues one text column belongs to the row above it
    const filled = texts.flatMap((t, c) => (t ? [c] : []));
    const previousRow = rows[rows.length - 1];
    const previousLine = members[rowIndex - 1];
    if (
      colCount >= 3 &&
      previousRow &&
      filled.length === 1 &&
      filled[0] > 0 &&
      !isNumericText(texts[filled[0]]) &&
      previousRow[filled[0]] &&
      line.y0 - previousLine.y1 < height * 0.45
    ) {
      previousRow[filled[0]] = appendLine(previousRow[filled[0]], texts[filled[0]]);
      const above = printedRows[printedRows.length - 1];
      const cell = above.cells[filled[0]];
      if (cell.text) cell.text = extendPlace(cell.text, line);
      if (above.extent) above.extent.y1 = line.y1;
      return;
    }
    if (previousLine) {
      // Keep the room left for signatures between the title and the name
      const blankLines = Math.round((line.y0 - previousLine.y1) / (height * 1.6)) - 1;
      for (let n = 0; n < Math.min(5, blankLines); n++) {
        rows.push(texts.map(() => ''));
        printedRows.push({ cells: texts.map(() => ({})), extent: null });
      }
    }
    rows.push(texts);
    printedRows.push({
      cells: cells.map((c) => (c.length > 0 ? { text: placeText(c, 1) } : {})),
      extent: { x0: line.x0, y0: line.y0, x1: line.x1, y1: line.y1 },
    });
    if (rowIndex === 0 && members.length > 2) return;
    cells.forEach((c, i) => {
      if (c.length > 0)
        extents[i].push({ left: c[0].x0 - edges[i], right: edges[i + 1] - c[c.length - 1].x1 });
    });
  });

  repairPercentColumns(rows);
  repairDecimalColumns(rows);
  const hasHeader = colCount >= 3 && looksLikeHeader(rows);
  const bodyRows = hasHeader ? rows.slice(1) : rows;
  return {
    block: {
      kind: 'table',
      rows,
      borderless: !(colCount >= 3 && rows.length >= 3 && hasHeader),
      colWidths: edges.slice(1).map((e, i) => (e - edges[i]) / Math.max(1, right - left)),
      colAligns: extents.map((e, c) =>
        alignmentFrom(e, bodyRows.map((r) => r[c]).filter(Boolean), height),
      ),
      hasHeader,
      printed: {
        xs: edges,
        ys: rowEdges(
          printedRows.map((r) => r.extent),
          height,
        ),
        cells: printedRows.map((r) => r.cells),
      },
    },
    next,
  };
}

function lineAlignment(line: VisualLine, frame: PageFrame): LayoutAlign {
  const width = Math.max(1, frame.right - frame.left);
  const leftMargin = line.x0 - frame.left;
  const rightMargin = frame.right - line.x1;
  const isCentered = Math.abs(leftMargin - rightMargin) < width * 0.08;
  return isCentered && leftMargin > width * 0.07 && rightMargin > width * 0.07 ? 'center' : 'left';
}

/** Lines that end at the same place but start at different ones, such as a company address on the right. */
function isRightAligned(lines: VisualLine[], index: number, frame: PageFrame): boolean {
  const from = frame.left + (frame.right - frame.left) * 0.35;
  const continues = (a: VisualLine | undefined, b: VisualLine | undefined) =>
    a !== undefined &&
    b !== undefined &&
    Math.min(a.x0, b.x0) > from &&
    Math.abs(a.x1 - b.x1) < a.height * 0.5 &&
    b.y0 - a.y1 < a.height * 2;
  let first = index;
  let last = index;
  while (continues(lines[first - 1], lines[first])) first--;
  while (continues(lines[last], lines[last + 1])) last++;
  const starts = lines.slice(first, last + 1).map((l) => l.x0);
  return Math.max(...starts) - Math.min(...starts) > lines[index].height;
}

/** Turns free text lines into headings and paragraphs, joining lines that were only wrapped. */
/** An employee or account number has no small letters, which does not make it a title */
const isMostlyDigits = (text: string) =>
  (text.match(/\d/g)?.length ?? 0) > (text.match(/\p{L}/gu)?.length ?? 0);

function linesToTextBlocks(
  lines: VisualLine[],
  frame: PageFrame,
  bodyHeight: number,
): StructuredBlock[] {
  const blocks: StructuredBlock[] = [];
  const width = Math.max(1, frame.right - frame.left);
  const pitches = lines
    .slice(1)
    .map((l, i) => l.y0 + l.y1 - lines[i].y0 - lines[i].y1)
    .map((d) => d / 2)
    .filter((d) => d > 0 && d < bodyHeight * 3.2);
  const pitch = median(pitches, bodyHeight * 1.6);

  let open: { block: ParagraphBlock; lines: VisualLine[]; isList: boolean } | null = null;
  const closeParagraph = () => {
    if (!open) return;
    const wrapped = open.lines.slice(0, -1);
    open.block.justified =
      wrapped.length >= 2 && wrapped.every((l) => frame.right - l.x1 < bodyHeight * 0.6);
    open = null;
  };

  lines.forEach((line, index) => {
    const align = isRightAligned(lines, index, frame) ? 'right' : lineAlignment(line, frame);
    const isCaps =
      line.text.length <= 80 && line.text === line.text.toUpperCase() && /[A-Z]{2}/.test(line.text);
    const ratio = line.height / bodyHeight;
    const isHeading =
      line.text.length <= 95 &&
      !/[.,;]$/.test(line.text) &&
      (ratio >= 1.28 || (align === 'center' && isCaps)) &&
      /\p{L}{2}/u.test(line.text);

    if (isHeading) {
      closeParagraph();
      blocks.push({
        kind: 'heading',
        text: line.text,
        align,
        sizePt: Math.max(12, Math.min(18, Math.round(11.5 * ratio))),
        underline: align === 'center' && /^(SURAT|BERITA ACARA)\b/i.test(line.text),
        printed: placeText([line], 1),
      });
      return;
    }

    if (open && align === 'left') {
      const previous = open.lines[open.lines.length - 1];
      const firstWordWidth = line.words[0].x1 - line.words[0].x0;
      const step = (line.y0 + line.y1 - previous.y0 - previous.y1) / 2;
      const previousIsFull = frame.right - previous.x1 < firstWordWidth + bodyHeight * 1.2;
      const isIndented = line.x0 - previous.x0 > bodyHeight * 1.1;
      // A signature block at the right reaches the margin on every line without being one paragraph
      const startsFarRight = previous.x0 - frame.left > width * 0.4;
      if (
        previousIsFull &&
        !startsFarRight &&
        step <= pitch * 1.35 &&
        (!isIndented || (open.isList && open.lines.length === 1)) &&
        !LIST_MARKER.test(line.text)
      ) {
        open.block.text = appendLine(open.block.text, line.text);
        open.lines.push(line);
        open.block.printed = placeText(open.lines, open.lines.length);
        return;
      }
    }

    const above = lines[index - 1];
    const blankLines = above ? Math.round((line.y0 - above.y1) / pitch) : 0;
    closeParagraph();
    const indent = (line.x0 - frame.left) / width;
    const block: ParagraphBlock = {
      kind: 'paragraph',
      text: line.text,
      align,
      bold: isCaps && line.text.length <= 68 && !isMostlyDigits(line.text),
      blankLinesBefore: blankLines >= 2 ? Math.min(5, blankLines) : undefined,
      indent: align === 'left' && indent > 0.12 ? Math.round(indent * 100) / 100 : undefined,
      printed: placeText([line], 1),
    };
    blocks.push(block);
    if (align === 'left') open = { block, lines: [line], isList: LIST_MARKER.test(line.text) };
  });
  closeParagraph();
  return blocks;
}

/**
 * Splits a letterhead with a name on one side and an address on the other. Read straight across, the name
 * would end up between the lines of the address. Returns null when the text does not stand on two sides.
 */
export function splitSides(
  words: LayoutWord[],
  frame: PageFrame,
): { left: VisualLine[]; right: VisualLine[] } | null {
  if (words.length < 2) return null;
  const width = Math.max(1, frame.right - frame.left);
  const sorted = [...words].sort((a, b) => a.x0 - b.x0);
  let gutter = { from: 0, to: 0 };
  let reach = sorted[0].x1;
  for (const word of sorted) {
    if (word.x0 - reach > gutter.to - gutter.from) gutter = { from: reach, to: word.x0 };
    reach = Math.max(reach, word.x1);
  }
  if (gutter.to - gutter.from < width * 0.1) return null;
  const left = groupWordsIntoLines(words.filter((w) => w.x1 <= gutter.from));
  const right = groupWordsIntoLines(words.filter((w) => w.x0 >= gutter.to));
  if (left.length + right.length < 3) return null;
  // Both sides reach their margin and stand beside each other
  const starts = Math.min(...left.map((l) => l.x0)) - frame.left < width * 0.15;
  const ends = frame.right - Math.max(...right.map((l) => l.x1)) < width * 0.15;
  const overlap =
    Math.min(left[left.length - 1].y1, right[right.length - 1].y1) - Math.max(left[0].y0, right[0].y0);
  return starts && ends && overlap > 0 ? { left, right } : null;
}

/** Shadows and paper texture come back as whole lines of low-confidence scraps. */
function isTrustedLine(line: VisualLine): boolean {
  const letters = line.words.reduce((n, w) => n + w.text.length, 0);
  const confidence = line.words.reduce((n, w) => n + w.confidence * w.text.length, 0) / letters;
  return confidence >= (letters <= 2 ? 80 : letters < 6 ? 60 : 40);
}

/**
 * Takes out large headings that stand beside several lines of small text, such as "INVOICE" next to an
 * address. Sorted by height on the page, such a heading would end up inside one of those lines.
 */
export function takeSideHeadings(words: LayoutWord[]): { headings: VisualLine[]; rest: LayoutWord[] } {
  const typical = median(
    words.map((w) => w.y1 - w.y0),
    22,
  );
  const isLarge = (w: LayoutWord) => w.y1 - w.y0 >= typical * 1.6;
  const smallLines = groupWordsIntoLines(words.filter((w) => !isLarge(w)));
  const headings = groupWordsIntoLines(words.filter(isLarge)).filter((heading) => {
    if (!/\p{L}{2}/u.test(heading.text)) return false;
    const beside = smallLines.filter((l) => {
      const overlap = Math.min(l.y1, heading.y1) - Math.max(l.y0, heading.y0);
      return overlap > l.height * 0.3 && (l.x0 >= heading.x1 || l.x1 <= heading.x0);
    });
    return beside.length >= 2;
  });
  const taken = new Set(headings.flatMap((h) => h.words));
  return { headings, rest: words.filter((w) => !taken.has(w)) };
}

/**
 * Splits "Nomor : 045/XII/2026          Bandung, 18 Desember 2026" after the value when the lines around it
 * are plain "Label : Value" lines. The text on the right would otherwise become part of the value.
 */
function takeSideNotes(lines: VisualLine[], frame: PageFrame): { lines: VisualLine[]; notes: VisualLine[] } {
  const notes: VisualLine[] = [];
  const width = frame.right - frame.left;
  const result = lines.map((line, i) => {
    const gaps = gapsOf(line, Math.max(line.height * 3, width * 0.06)).filter((g) =>
      line.words.some((w) => w.x1 <= g.from && w.text.includes(':')),
    );
    if (gaps.length !== 1) return line;
    const left = groupWordsIntoLines(line.words.filter((w) => w.x1 <= gaps[0].from));
    const right = groupWordsIntoLines(line.words.filter((w) => w.x0 >= gaps[0].to));
    if (left.length !== 1 || right.length !== 1 || right[0].text.includes(':')) return line;
    const pair = parseKeyValue(left[0]);
    if (!pair || pair.valueX > gaps[0].from) return line;
    const isPlainPair = (other: VisualLine | undefined) =>
      other !== undefined &&
      Math.abs(other.x0 - line.x0) < line.height &&
      Math.abs(other.y0 - line.y0) < line.height * 4 &&
      other.x1 < right[0].x0 &&
      parseKeyValue(other) !== null;
    if (!isPlainPair(lines[i + 1]) && !isPlainPair(lines[i - 1])) return line;
    notes.push(right[0]);
    return left[0];
  });
  return { lines: result, notes };
}

/**
 * Builds the ordered document blocks for a page from recognized words, table grids and rules.
 * The same code serves Tesseract, ML Kit and the text layer of digital PDFs.
 */
export function analyzeLayout(
  allWords: LayoutWord[],
  grids: TableGrid[],
  rules: PageRule[],
  frame: PageFrame,
): StructuredBlock[] {
  const words = allWords.filter((w) => w.text.trim() && !isNoise(w));
  const gridWords = new Map<TableGrid, LayoutWord[]>(grids.map((g) => [g, []]));
  const freeWords: LayoutWord[] = [];
  for (const word of words) {
    const x = (word.x0 + word.x1) / 2;
    const y = (word.y0 + word.y1) / 2;
    const grid = grids.find((g) => g.cellAt(x, y));
    if (grid) gridWords.get(grid)?.push(word);
    else freeWords.push(word);
  }

  const { headings, rest } = takeSideHeadings(freeWords);
  const sideHeadings = headings.filter(isTrustedLine);
  const allLines = groupWordsIntoLines(rest).filter(isTrustedLine);
  const bodyHeight = median(
    allLines.map((l) => l.height),
    22,
  );
  // Text margins come from the text itself, because photos rarely keep the full paper margin
  const textFrame: PageFrame = {
    left: Math.max(
      frame.left,
      Math.min(frame.right, ...[...allLines, ...sideHeadings].map((l) => l.x0), ...grids.map((g) => g.x0)),
    ),
    right: Math.min(
      frame.right,
      Math.max(frame.left, ...allLines.map((l) => l.x1), ...grids.map((g) => g.x1)),
    ),
  };
  if (textFrame.right - textFrame.left < (frame.right - frame.left) * 0.5) {
    textFrame.left = frame.left;
    textFrame.right = frame.right;
  }

  const { lines, notes } = takeSideNotes(allLines, textFrame);

  // Blank areas between text lines that hold a table or a rule split the text into sections
  const items: { y: number; blocks: StructuredBlock[] }[] = [];
  for (const grid of grids) {
    const inside = gridWords.get(grid) || [];
    if (inside.length > 0)
      items.push({ y: (grid.y0 + grid.y1) / 2, blocks: [gridToTable(grid, inside)] });
  }

  for (const heading of sideHeadings) {
    // It comes before all the lines beside it
    const beside = lines.filter((l) => l.y1 > heading.y0 && l.y0 < heading.y1);
    items.push({
      y: Math.min(heading.y0, ...beside.map((l) => (l.y0 + l.y1) / 2 - 1)),
      blocks: linesToTextBlocks([heading], textFrame, bodyHeight),
    });
  }

  for (const note of notes) {
    items.push({
      y: Math.min(...lines.filter((l) => l.y1 > note.y0 && l.y0 < note.y1).map((l) => (l.y0 + l.y1) / 2)) - 1,
      blocks: linesToTextBlocks([note], textFrame, bodyHeight),
    });
  }

  const breaks = [...grids.map((g) => (g.y0 + g.y1) / 2), ...rules.map((r) => r.y)];
  const isSeparated = (a: VisualLine, b: VisualLine) =>
    breaks.some((y) => y > (a.y0 + a.y1) / 2 && y < (b.y0 + b.y1) / 2);
  const tableRanges: { from: number; to: number; block: TableBlock }[] = [];

  let pending: VisualLine[] = [];
  const flush = () => {
    if (pending.length === 0) return;
    items.push({
      y: (pending[0].y0 + pending[0].y1) / 2,
      blocks: linesToTextBlocks(pending, textFrame, bodyHeight),
    });
    pending = [];
  };
  let i = 0;
  while (i < lines.length) {
    const gridEnd = lines.findIndex(
      (l, k) => k > i && grids.some((g) => g.y1 > lines[i].y1 && g.y0 < l.y0 && g.y0 > lines[i].y0),
    );
    const reachable = gridEnd < 0 ? lines : lines.slice(0, gridEnd);
    const table =
      takeKeyValueTable(reachable, i, textFrame) || takeAlignedColumns(reachable, i, textFrame);
    if (table) {
      flush();
      const from = (lines[i].y0 + lines[i].y1) / 2;
      const last = lines[table.next - 1];
      items.push({ y: from, blocks: [table.block] });
      if (table.next - i > 2) {
        tableRanges.push({
          from: lines[i].y0 - bodyHeight,
          to: last.y1 + bodyHeight,
          block: table.block,
        });
      }
      i = table.next;
      continue;
    }
    if (pending.length > 0 && isSeparated(pending[pending.length - 1], lines[i])) flush();
    pending.push(lines[i]);
    i++;
  }
  flush();

  for (const rule of rules) {
    // Lines printed between the rows of an open table are part of that table
    const table = tableRanges.find((t) => rule.y > t.from && rule.y < t.to)?.block;
    if (table) {
      if (table.printed) (table.printed.rules ??= []).push({ ...placeRule(rule), style: rule.style });
      continue;
    }
    items.push({
      y: rule.y,
      blocks: [{ kind: 'rule', style: rule.style, printed: placeRule(rule) }],
    });
  }
  return items.sort((a, b) => a.y - b.y).flatMap((item) => item.blocks);
}
