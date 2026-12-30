import type {
  LayoutAlign,
  PrintedFont,
  PrintedPage,
  PrintedPicture,
  PrintedRule,
  PrintedText,
  StructuredBlock,
  StructuredOcrDocument,
} from '../types/ocr';
import { placeAddedBlocks, widthMm, wrapAt } from './excelPage';
import { isKeyValueTable } from './structuredText';
import { styleWords, type StyledWord } from './wordPage';

/** Where a text belongs in the document, so that a drawn text can be edited */
export interface TextKey {
  block: number;
  /** Line of a letterhead, or row of a table */
  row: number;
  col: number;
}

/** A word or a run of words in one style. All sizes are in millimetres, from the top left of the paper. */
export interface DrawnText {
  key: TextKey;
  text: string;
  x: number;
  baseline: number;
  /** Width it had on the paper */
  width: number;
  font: PrintedFont;
  sizePt: number;
  bold: boolean;
  italic: boolean;
  color: string;
  isUnsure: boolean;
}

export interface DrawnLine {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  thickness: number;
  color: string;
}

export interface DrawnBox {
  key: TextKey;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageDrawing {
  widthMm: number;
  heightMm: number;
  fills: (Omit<DrawnBox, 'key'> & { color: string })[];
  lines: DrawnLine[];
  texts: DrawnText[];
  /** The area of each text, for choosing it with a finger */
  areas: DrawnBox[];
  pictures: PrintedPicture[];
}

const PT_PER_MM = 72 / 25.4;

/** The text that a key points at. */
export function textAt(doc: StructuredOcrDocument, { block, row, col }: TextKey): string {
  const target = doc.blocks[block];
  if (!target || target.kind === 'rule') return '';
  if (target.kind === 'kop') return target.lines[row]?.text ?? '';
  return target.kind === 'table' ? (target.rows[row]?.[col] ?? '') : target.text;
}

export function withTextAt(doc: StructuredOcrDocument, key: TextKey, text: string): StructuredOcrDocument {
  const clean = text.replace(/\s+/g, ' ').trim();
  const blocks = doc.blocks.map((block, i): StructuredBlock => {
    if (i !== key.block || block.kind === 'rule') return block;
    if (block.kind === 'kop') {
      return { ...block, lines: block.lines.map((l, r) => (r === key.row ? { ...l, text: clean } : l)) };
    }
    if (block.kind !== 'table') return { ...block, text: clean };
    const rows = block.rows.map((row, r) =>
      r === key.row ? row.map((cell, c) => (c === key.col ? clean : cell)) : row,
    );
    return { ...block, rows };
  });
  return { ...doc, blocks };
}

/**
 * Works out where every word, line and picture of a page goes. The preview and the PDF both draw from
 * this, so they show the same page.
 */
export function drawPage(doc: StructuredOcrDocument & { page: PrintedPage }): PageDrawing {
  const { page } = doc;
  const drawing: PageDrawing = {
    widthMm: page.widthMm,
    heightMm: page.heightMm,
    fills: [],
    lines: [],
    texts: [],
    areas: [],
    pictures: page.pictures,
  };

  const underline = (x0: number, x1: number, baseline: number, sizePt: number, color: string) => {
    const size = sizePt / PT_PER_MM;
    const y = baseline + size * 0.13;
    drawing.lines.push({ x0, y0: y, x1, y1: y, thickness: size * 0.06, color });
  };

  const addText = (key: TextKey, text: string, place: PrintedText, align: LayoutAlign, room?: [number, number]) => {
    if (!text.trim()) return;
    drawing.areas.push({ key, x: place.x, y: place.y, width: place.width, height: place.height });
    const font = place.font || page.font;
    const color = place.color || '#000000';
    const { words, isUnchanged } = styleWords(place, text);
    const add = (word: StyledWord, x: number, baseline: number, width: number, isUnsure = false) =>
      drawing.texts.push({
        key,
        text: word.text,
        x,
        baseline,
        width,
        font,
        sizePt: place.sizePt,
        bold: Boolean(word.bold),
        italic: Boolean(word.italic),
        color,
        isUnsure,
      });
    const rows = place.rows || [];
    if (isUnchanged && rows.length > 0) {
      let at = 0;
      for (const row of rows) {
        row.words.forEach((printed, i) => {
          add(words[at++], printed.x, row.baseline, printed.width, printed.isUnsure);
          const next = row.words[i + 1];
          if (printed.underline) {
            const end = next?.underline ? next.x : printed.x + printed.width;
            underline(printed.x, end, row.baseline, place.sizePt, color);
          }
        });
      }
      return;
    }

    // A changed text is set anew, starting where the old one stood
    const bold = Boolean(place.bold);
    const space = widthMm(' ', font, bold, place.sizePt);
    const margin = Math.max(place.x + 20, page.widthMm - Math.min(place.x, 18));
    const [left, right] = room ?? (align === 'left' ? [place.x, place.lines > 1 ? place.x + place.width + 1 : margin] : [10, page.widthMm - 10]);
    const start = align === 'left' ? Math.max(left, place.x) : left;
    const breaks = wrapAt(text, font, bold, place.sizePt, Math.max(5, right - start));
    const pitch =
      rows.length > 1
        ? (rows[rows.length - 1].baseline - rows[0].baseline) / (rows.length - 1)
        : (place.sizePt * 1.2) / PT_PER_MM;
    const first = rows[0]?.baseline ?? place.y + (place.sizePt * 0.95) / PT_PER_MM;
    [0, ...breaks].forEach((from, n) => {
      const line = words.slice(from, breaks[n] ?? words.length);
      const widths = line.map((w) => widthMm(w.text, font, Boolean(w.bold), place.sizePt));
      const total = widths.reduce((a, b) => a + b, 0) + space * (line.length - 1);
      const middle = place.x + place.width / 2;
      let x = align === 'left' ? start : align === 'right' ? place.x + place.width - total : middle - total / 2;
      line.forEach((word, i) => {
        add(word, x, first + n * pitch, widths[i]);
        if (word.underline) {
          underline(x, x + widths[i] + (line[i + 1]?.underline ? space : 0), first + n * pitch, place.sizePt, color);
        }
        x += widths[i] + space;
      });
    });
  };

  const addRule = (rule: PrintedRule, style: 'single' | 'double') => {
    const color = rule.color || '#000000';
    const line = { x0: rule.x, x1: rule.x + rule.width, color };
    const height = rule.height || 0.3;
    if (rule.isDouble || (style === 'double' && height > 0.7)) {
      const thickness = height / 3;
      for (const y of [rule.y - thickness, rule.y + thickness]) drawing.lines.push({ ...line, y0: y, y1: y, thickness });
    } else drawing.lines.push({ ...line, y0: rule.y, y1: rule.y, thickness: height });
  };

  placeAddedBlocks(doc.blocks, page).forEach((block, i) => {
    if (block.kind === 'rule') {
      if (block.printed) addRule(block.printed, block.style);
      return;
    }
    if (block.kind === 'kop') {
      block.lines.forEach((line, row) => {
        if (line.printed) addText({ block: i, row, col: 0 }, line.text, line.printed, line.side ?? 'center');
      });
      if (block.printedRule) addRule(block.printedRule, block.ruleStyle);
      return;
    }
    if (block.kind !== 'table') {
      if (block.printed) addText({ block: i, row: 0, col: 0 }, block.text, block.printed, block.align);
      return;
    }
    const table = block.printed;
    if (!table) return;
    const { xs, ys } = table;
    const isPairs = isKeyValueTable(block);
    table.cells.forEach((cells, row) =>
      cells.forEach((cell, col) => {
        const merge = block.merges?.find(
          (m) => row >= m.row && row < m.row + m.rowSpan && col >= m.col && col < m.col + m.colSpan,
        );
        if (merge && (merge.row !== row || merge.col !== col)) return;
        const x1 = xs[col + (merge?.colSpan || 1)];
        const y1 = ys[row + (merge?.rowSpan || 1)];
        const box = { x: xs[col], y: ys[row], width: x1 - xs[col], height: y1 - ys[row] };
        if (cell.fill) drawing.fills.push({ ...box, color: cell.fill });
        if (table.borderWidth) {
          const line = { thickness: table.borderWidth, color: table.borderColor || '#000000' };
          drawing.lines.push(
            { ...line, x0: box.x, y0: box.y, x1, y1: box.y },
            { ...line, x0: box.x, y0: y1, x1, y1 },
            { ...line, x0: box.x, y0: box.y, x1: box.x, y1 },
            { ...line, x0: x1, y0: box.y, x1, y1 },
          );
        }
        const text = block.rows[row]?.[col] ?? '';
        if (!cell.text || (isPairs && col === 1 && !cell.text.rows)) return;
        const align = isPairs ? 'left' : cell.align || block.colAligns?.[col] || 'left';
        const room: [number, number] | undefined = table.borderWidth ? [xs[col] + 0.7, x1 - 0.7] : undefined;
        addText({ block: i, row, col }, text, cell.text, align, room);
      }),
    );
    table.rules?.forEach((rule) => addRule(rule, rule.style));
  });
  return drawing;
}
