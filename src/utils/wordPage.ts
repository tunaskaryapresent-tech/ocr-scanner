import type { FileChild, IRunOptions, ParagraphChild } from 'docx';
import { textInk, textWidth } from '../engine/pageFonts';
import type {
  LayoutAlign,
  PrintedFont,
  PrintedPage,
  PrintedRule,
  PrintedText,
  PrintedWord,
  StructuredBlock,
  StructuredOcrDocument,
  TableMerge,
} from '../types/ocr';
import { isKeyValueTable } from './structuredText';

type Docx = typeof import('docx');
type TableBlock = Extract<StructuredBlock, { kind: 'table' }>;

const PT_PER_MM = 72 / 25.4;
const twips = (mm: number) => Math.round(mm * PT_PER_MM * 20);
/** With an exact line height, Word puts the letters at this share of the line */
const BASELINE = 0.8;
/** Height of the empty paragraphs that Word needs in some places */
const SPACER_MM = 0.4;

export interface StyledWord {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** The printed line the word stands on, or -1 for words the user added */
  line: number;
}

/** Looks up the printed style of each word of a text that may have been edited since. */
export function styleWords(place: PrintedText, text: string): { words: StyledWord[]; isUnchanged: boolean } {
  const printed: (PrintedWord & { line: number })[] = (place.rows || []).flatMap((row, line) =>
    row.words.map((w) => ({ ...w, line })),
  );
  const wanted = text.split(/\s+/).filter(Boolean);
  const same = (i: number, j: number) => printed[i].text === wanted[j];
  const best = Array.from({ length: printed.length + 1 }, () => new Uint16Array(wanted.length + 1));
  for (let i = printed.length - 1; i >= 0; i--) {
    for (let j = wanted.length - 1; j >= 0; j--) {
      best[i][j] = same(i, j) ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
    }
  }
  const words: StyledWord[] = [];
  let i = 0;
  for (let j = 0; j < wanted.length; j++) {
    while (i < printed.length && !same(i, j) && best[i + 1][j] === best[i][j] && best[i][j + 1] < best[i][j]) i++;
    if (i < printed.length && same(i, j)) {
      const { bold, italic, underline, line } = printed[i++];
      words.push({ text: wanted[j], bold, italic, underline, line });
    } else {
      // A corrected word looks like the word it replaces
      const near = printed[Math.min(i, printed.length - 1)];
      words.push({
        text: wanted[j],
        bold: near ? near.bold : place.bold,
        italic: near ? near.italic : place.italic,
        underline: near ? near.underline : place.underline,
        line: -1,
      });
    }
  }
  return { words, isUnchanged: words.length === printed.length && words.every((w) => w.line >= 0) };
}

/** Something that stands on the page, and how to write it once the place above it is known. */
interface PageItem {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Not on the paper: added by the user, so it goes wherever the text before it ends */
  isAdded?: boolean;
  write: (area: Area, y: number) => { nodes: FileChild[]; y: number };
}

/** The room that a text can use, in millimetres from the left edge of the paper */
interface Area {
  left: number;
  right: number;
}

interface TextStyle {
  align: LayoutAlign;
  justified?: boolean;
  font: PrintedFont;
  /** Lowest place the text may reach, such as the bottom of its cell */
  limit?: number;
}

class WordPageWriter {
  private readonly bodySize: number;

  constructor(
    private readonly docx: Docx,
    private readonly page: PrintedPage,
    blocks: StructuredBlock[],
  ) {
    const sizes = blocks.flatMap((b) => (b.kind === 'paragraph' && b.printed ? [b.printed.sizePt] : []));
    this.bodySize = sizes.sort((a, b) => a - b)[sizes.length >> 1] || 11;
  }

  private align(align: LayoutAlign, justified?: boolean) {
    const { AlignmentType } = this.docx;
    if (justified) return AlignmentType.JUSTIFIED;
    if (align === 'center') return AlignmentType.CENTER;
    return align === 'right' ? AlignmentType.RIGHT : AlignmentType.LEFT;
  }

  private run(text: string, font: PrintedFont, sizePt: number, style: Partial<StyledWord>, more: IRunOptions = {}) {
    return new this.docx.TextRun({
      ...more,
      text,
      font,
      size: Math.round(sizePt * 2),
      bold: style.bold || undefined,
      italics: style.italic || undefined,
      underline: style.underline ? { type: this.docx.UnderlineType.SINGLE } : undefined,
    });
  }

  spacer(heightMm = SPACER_MM, children: ParagraphChild[] = []): FileChild {
    return new this.docx.Paragraph({
      spacing: { before: 0, after: 0, line: Math.max(1, twips(heightMm)), lineRule: this.docx.LineRuleType.EXACT },
      children: children.length > 0 ? children : [this.run('', this.page.font, 1, {})],
    });
  }

  /** Line height and vertical extent of a printed text. */
  private extentOf(place: PrintedText, limit = Infinity) {
    const rows = place.rows!;
    const first = rows[0].baseline;
    const last = rows[rows.length - 1].baseline;
    const natural = (place.sizePt * 1.17) / PT_PER_MM;
    let line = rows.length > 1 ? (last - first) / (rows.length - 1) : natural;
    if (rows.length === 1) line = Math.max(natural * 0.8, Math.min(natural, (limit - last) / (1 - BASELINE)));
    return { line, y0: first - line * BASELINE, y1: last + line * (1 - BASELINE) };
  }

  /** A text on one or more lines, wrapped where the paper wraps it. */
  textItem(place: PrintedText, text: string, style: TextStyle): PageItem {
    const extent = this.extentOf(place, style.limit);
    const { words, isUnchanged } = styleWords(place, text);
    return {
      x0: place.x,
      x1: place.x + place.width,
      ...extent,
      write: (area, y) => {
        const rows = place.rows!;
        const { font } = style;
        const size = place.sizePt;
        const widthOf = (list: StyledWord[]) =>
          list.reduce(
            (sum, w, i) => sum + textWidth((i > 0 ? ' ' : '') + w.text, font, Boolean(w.bold)) * size,
            0,
          ) / PT_PER_MM;
        const lines = rows.map((_, n) => words.filter((w) => w.line === n));

        // Half a point too much or too little adds up over a line; a hair of letter spacing evens it out
        const letters = rows.reduce((n, r) => n + r.words.reduce((k, w) => k + w.text.length, 0), 0);
        const drawn = rows.reduce(
          (sum, r) =>
            sum + r.words.reduce((k, w) => k + textWidth(w.text, font, Boolean(w.bold)) * size, 0) / PT_PER_MM,
          0,
        );
        const printed = rows.reduce((sum, r) => {
          const gaps = r.words.length - 1;
          if (style.justified || gaps < 1) return sum + r.words.reduce((k, w) => k + w.width, 0);
          return sum + r.width - (gaps * textWidth(' ', font, false) * size) / PT_PER_MM;
        }, 0);
        const spacing =
          letters >= 8 ? Math.round(Math.max(-0.4, Math.min(0.6, ((printed - drawn) * PT_PER_MM) / letters)) * 20) : 0;
        const spaced = (list: StyledWord[]) =>
          widthOf(list) + (list.reduce((n, w) => n + w.text.length + 1, 0) * spacing) / 20 / PT_PER_MM;

        // A list marker or tab leaves a gap that is wider than the spaces around it
        const spaceMm = (textWidth(' ', font, false) * size) / PT_PER_MM;
        const usualGap = (r: (typeof rows)[number]) =>
          r.words
            .slice(1)
            .map((w, i) => w.x - r.words[i].x - r.words[i].width)
            .sort((a, b) => a - b)[(r.words.length - 1) >> 1] || spaceMm;
        const tabs: { word: number; x: number }[] = [];
        if (isUnchanged && style.align === 'left' && !place.underline) {
          let at = 0;
          rows.forEach((r) => {
            const usual = usualGap(r);
            r.words.forEach((w, i) => {
              if (i > 0) {
                const gap = w.x - r.words[i - 1].x - r.words[i - 1].width;
                const isMarker = i === 1 && /^([•·\-–*▪●]|\(?[\da-zA-Z]{1,3}[.)])$/.test(r.words[0].text);
                const needed = isMarker ? spaceMm * 1.6 : Math.max(spaceMm * 3, usual * 2.2);
                if (gap > needed && (rows.length === 1 || i === 1 || !style.justified)) tabs.push({ word: at, x: w.x });
              }
              at++;
            });
          });
        }

        const bearing = (textInk(words[0]?.text || 'n', font, Boolean(words[0]?.bold)).left * size) / PT_PER_MM;
        const startX = rows[0].x - bearing;
        const isMarked = tabs[0]?.word === 1;
        const restX =
          rows.length > 1 ? Math.min(...rows.slice(1).map((r) => r.x)) : isMarked ? tabs[0].x : startX;
        // Measured starts differ a little even when they are the same
        const left = Math.abs(restX - startX) < 0.9 ? startX : restX;
        const firstLine = startX - left;

        const breaks = new Set<number>();
        let right = area.right;
        if (style.align === 'left') {
          const measured = Math.max(...rows.map((r) => r.x + r.width));
          if (style.justified) right = measured;
          if (isUnchanged && rows.length > 1) {
            const starts = lines.map((_, n) => (n === 0 ? startX : left));
            const jump = tabs.length > 0 && tabs[0].word < lines[0].length ? tabs[0] : null;
            const ends = lines.map((line, n) =>
              n === 0 && jump ? jump.x + spaced(line.slice(jump.word)) : starts[n] + spaced(line),
            );
            // To justify a line, Word also narrows its spaces when that lets one more word in
            const slack = lines.map((line) => (style.justified ? line.length * spaceMm * 0.3 : 0));
            const next = lines
              .slice(0, -1)
              .map((_, n) => ends[n] + spaceMm + spaced(lines[n + 1].slice(0, 1)) - slack[n]);
            const low = Math.max(...ends);
            const high = Math.min(...next);
            if (!style.justified && low + 0.5 < high) {
              const room = Math.min(0.8, (high - low) / 3);
              right = Math.min(high - room, Math.max(low + room, right));
            } else {
              right = Math.max(right, low - (style.justified ? spaceMm : -0.6));
              let at = 0;
              lines.slice(0, -1).forEach((line, n) => {
                at += line.length;
                if (next[n] <= right + 0.3) breaks.add(at);
              });
            }
          } else {
            // One line stays one line, also when the font of the reader's computer is a little wider
            right = Math.max(right, startX + spaced(words) + (rows.length === 1 && isUnchanged ? 1 : -Infinity));
          }
        }

        const indent: { left?: number; right?: number; firstLine?: number; hanging?: number } = {};
        if (style.align === 'left') {
          indent.left = twips(left - area.left);
          indent.right = twips(area.right - right);
          if (Math.abs(firstLine) > 0.3) {
            if (firstLine > 0) indent.firstLine = twips(firstLine);
            else indent.hanging = twips(-firstLine);
          }
        } else if (style.align === 'right') {
          indent.right = twips(area.right - Math.max(...rows.map((r) => r.x + r.width)));
          indent.left = Math.min(0, twips(area.right - area.left - Math.max(...lines.map(spaced)) - 1) - indent.right);
        } else {
          const center = rows.reduce((sum, r) => sum + r.x + r.width / 2, 0) / rows.length;
          const half = Math.max(
            Math.min(center - area.left, area.right - center),
            Math.max(...(isUnchanged ? lines : [words.slice(0, 1)]).map(spaced)) / 2 + 0.6,
          );
          indent.left = twips(center - half - area.left);
          indent.right = twips(area.right - center - half);
          if (isUnchanged) {
            let at = 0;
            lines.slice(0, -1).forEach((line, n) => {
              at += line.length;
              if (spaced([...line, ...lines[n + 1].slice(0, 1)]) < half * 2) breaks.add(at);
            });
          }
        }

        const children: ParagraphChild[] = [];
        const isAlike = (a: StyledWord, b: StyledWord) =>
          !a.bold === !b.bold && !a.italic === !b.italic && !a.underline === !b.underline;
        const more: IRunOptions = {
          color: place.color?.slice(1),
          characterSpacing: spacing || undefined,
        };
        for (let i = 0; i < words.length; ) {
          let to = i + 1;
          const isJoint = (k: number) => breaks.has(k) || tabs.some((t) => t.word === k);
          while (to < words.length && isAlike(words[i], words[to]) && !isJoint(to)) to++;
          const ends = to < words.length && !isJoint(to);
          const joined = words.slice(i, to).map((w) => w.text).join(' ');
          if (tabs.some((t) => t.word === i)) children.push(new this.docx.TextRun({ text: '\t', font, size: Math.round(size * 2) }));
          // The space between two styles belongs to the plainer one, as an underline should not run into it
          const giveSpace = ends && words[i].underline && !words[to].underline;
          const takeSpace = i > 0 && !isJoint(i) && words[i - 1].underline && !words[i].underline;
          children.push(
            this.run(`${takeSpace ? ' ' : ''}${joined}${ends && !giveSpace ? ' ' : ''}`, font, size, words[i], {
              ...more,
              break: breaks.has(i) ? 1 : undefined,
            }),
          );
          i = to;
        }

        const before = Math.max(0, extent.y0 - y);
        const paragraph = new this.docx.Paragraph({
          alignment: this.align(style.align, style.justified),
          indent,
          tabStops: tabs
            .filter((t, i) => tabs.findIndex((o) => Math.abs(o.x - t.x) < 0.5) === i)
            .map((t) => ({ type: this.docx.TabStopType.LEFT, position: twips(t.x - area.left) })),
          spacing: {
            before: twips(before),
            after: 0,
            line: twips(extent.line),
            lineRule: this.docx.LineRuleType.EXACT,
          },
          widowControl: false,
          children,
        });
        const from = y + twips(before) / 20 / PT_PER_MM;
        return { nodes: [paragraph], y: from + (twips(extent.line) * rows.length) / 20 / PT_PER_MM };
      },
    };
  }

  /** Text that is not on the paper, because the user typed it. */
  private addedText(text: string, style: Partial<TextStyle> & { bold?: boolean; sizePt?: number }): PageItem {
    const size = style.sizePt || this.bodySize;
    return {
      x0: 0,
      x1: 0,
      y0: 0,
      y1: 0,
      isAdded: true,
      write: (area, y) => {
        const width = (textWidth(text, this.page.font, Boolean(style.bold)) * size) / PT_PER_MM;
        const lines = Math.max(1, Math.ceil((width * 1.03) / (area.right - area.left)));
        return {
          nodes: [
            new this.docx.Paragraph({
              alignment: this.align(style.align || 'left', style.justified),
              spacing: { before: 60, after: 60 },
              children: [this.run(text, this.page.font, size, style)],
            }),
          ],
          y: y + 2.1 + (lines * size * 1.17) / PT_PER_MM,
        };
      },
    };
  }

  /** "Label : Value" lines, written with tabs as people do in Word. */
  private pairItem(table: TableBlock): PageItem {
    const printed = table.printed!;
    const rows = printed.cells.flatMap((cells, r): PageItem[] => {
      const [key, colon, value] = cells.map((c) => c.text);
      if (!key?.rows || !value?.rows) return [];
      const font = value.font || this.page.font;
      const valueText = table.rows[r][2];
      // The colon was sometimes read as the first letter of the value
      const colonX = Math.min(colon?.rows?.[0].x ?? colon?.x ?? value.x, value.x);
      const first = value.rows[0];
      const valueX = first.words[0].text.startsWith(':') && first.words[0].text.length > 1 ? null : first.x;
      const joint: PrintedText = {
        ...value,
        bold: undefined,
        rows: [{ ...first, x: valueX ?? first.x }, ...value.rows.slice(1)],
      };
      const extent = this.extentOf(joint);
      const styled = [styleWords(key, table.rows[r][0]).words, styleWords(joint, valueText).words];
      const isBlank = !valueText.trim();
      return [
        {
          x0: key.x,
          x1: value.x + value.width,
          ...extent,
          write: (area, y) => {
            const left = valueX ?? colonX + 1.6;
            const before = Math.max(0, extent.y0 - y);
            const runs = (words: StyledWord[], place: PrintedText) => {
              const result: ParagraphChild[] = [];
              words.forEach((w, i) =>
                result.push(
                  this.run(`${i > 0 ? ' ' : ''}${w.text.replace(/^:(?=.)/, i === 0 ? '' : ':')}`, font, place.sizePt, w, {
                    color: place.color?.slice(1),
                  }),
                ),
              );
              return result;
            };
            const lines = isBlank ? 1 : joint.rows!.length;
            const nodes = [
              new this.docx.Paragraph({
                indent: {
                  left: twips(left - area.left),
                  hanging: twips(left - key.rows![0].x),
                  right: twips(Math.min(0, area.right - value.x - value.width - 1)),
                },
                tabStops: [colonX, left].map((x) => ({
                  type: this.docx.TabStopType.LEFT,
                  position: twips(x - area.left),
                })),
                spacing: {
                  before: twips(before),
                  after: 0,
                  line: twips(extent.line),
                  lineRule: this.docx.LineRuleType.EXACT,
                },
                widowControl: false,
                children: [
                  ...runs(styled[0], key),
                  this.run('\t:\t', font, value.sizePt, {}),
                  ...runs(styled[1], value),
                ],
              }),
            ];
            return { nodes, y: y + (twips(before) + twips(extent.line) * lines) / 20 / PT_PER_MM };
          },
        },
      ];
    });
    return {
      x0: Math.min(...rows.map((r) => r.x0)),
      x1: Math.max(...rows.map((r) => r.x1)),
      y0: Math.min(...rows.map((r) => r.y0)),
      y1: Math.max(...rows.map((r) => r.y1)),
      write: (area, y) => this.write(rows, area, y),
    };
  }

  private border(color = '#000000', widthMm = 0.2, style?: 'single' | 'double') {
    const { BorderStyle } = this.docx;
    // Eighths of a point; for a double line the width of each of its lines
    const eighths = widthMm * PT_PER_MM * 8;
    return style === 'double'
      ? { style: BorderStyle.DOUBLE, size: Math.max(2, Math.round(eighths / 3)), color: color.slice(1), space: 0 }
      : { style: BorderStyle.SINGLE, size: Math.max(2, Math.round(eighths)), color: color.slice(1), space: 0 };
  }

  private ruleItem(rule: PrintedRule, style: 'single' | 'double'): PageItem {
    const line = SPACER_MM;
    const top = rule.y - rule.height / 2;
    return {
      x0: rule.x,
      x1: rule.x + rule.width,
      y0: top - line,
      y1: top + rule.height,
      write: (area, y) => {
        const before = Math.max(0, top - line - y);
        const node = new this.docx.Paragraph({
          indent: { left: twips(rule.x - area.left), right: twips(area.right - rule.x - rule.width) },
          spacing: {
            before: twips(before),
            after: 0,
            line: twips(line),
            lineRule: this.docx.LineRuleType.EXACT,
          },
          border: { bottom: this.border(rule.color, rule.height || 0.25, rule.isDouble ? 'double' : style === 'double' && rule.height > 0.7 ? 'double' : 'single') },
          children: [this.run('', this.page.font, 1, {})],
        });
        return { nodes: [node], y: y + before + line + rule.height };
      },
    };
  }

  private tableItem(table: TableBlock): PageItem {
    const printed = table.printed!;
    const { xs } = printed;
    const ys = [...printed.ys];
    const ruleAt = new Map<number, PrintedRule & { style: 'single' | 'double' }>();
    for (const rule of printed.rules || []) {
      const edge = ys.reduce((best, y, i) => (Math.abs(y - rule.y) < Math.abs(ys[best] - rule.y) ? i : best), 0);
      ys[edge] = rule.y;
      ruleAt.set(edge, rule);
    }
    const { BorderStyle, HeightRule, ShadingType, Table, TableCell, TableLayoutType, TableRow, WidthType } = this.docx;
    const none = { style: BorderStyle.NONE, size: 0, color: 'auto' };
    const line = printed.borderWidth ? this.border(printed.borderColor, printed.borderWidth) : none;
    const colCount = xs.length - 1;
    const edges = xs.map(twips);
    const merges = table.merges || [];
    const mergeAt = (row: number, col: number): TableMerge | undefined =>
      merges.find((m) => row >= m.row && row < m.row + m.rowSpan && col >= m.col && col < m.col + m.colSpan);

    return {
      x0: xs[0],
      x1: xs[colCount],
      y0: ys[0],
      y1: ys[ys.length - 1],
      write: (area, y) => {
        const nodes: FileChild[] = [];
        const gap = ys[0] - y;
        if (gap > SPACER_MM / 2) nodes.push(this.spacer(gap));
        const sizes = printed.cells.flatMap((row) => row.flatMap((c) => (c.text ? [c.text.sizePt] : [])));
        const usualSize = sizes.sort((a, b) => a - b)[sizes.length >> 1] || this.bodySize;
        const usualFont = printed.cells.flat().find((c) => c.text)?.text?.font || this.page.font;
        const rows = table.rows.map((texts, r) => {
          const cells: InstanceType<Docx['TableCell']>[] = [];
          for (let c = 0; c < colCount; c++) {
            const merge = mergeAt(r, c);
            if (merge && (merge.row !== r || merge.col !== c)) continue;
            const colSpan = merge?.colSpan || 1;
            const rowSpan = merge?.rowSpan || 1;
            const cell = printed.cells[r]?.[c] || {};
            const inside: Area = { left: xs[c], right: xs[c + colSpan] };
            const bottom = ys[r + rowSpan];
            const text = texts[c] || '';
            const align = cell.align || table.colAligns?.[c] || 'left';
            let children: FileChild[];
            // The border takes its own room at the top of the cell
            const top = ys[r] + (printed.borderWidth || 0) / 2;
            if (cell.text?.rows && text.trim()) {
              const style = { align, font: cell.text.font || this.page.font, limit: bottom - 0.2 };
              children = this.textItem(cell.text, text, style).write(inside, top).nodes;
            } else {
              const height = Math.max(1, Math.min((usualSize * 1.17) / PT_PER_MM, bottom - ys[r] - 0.6));
              children = [
                new this.docx.Paragraph({
                  alignment: this.align(align),
                  indent: { left: 80, right: 80 },
                  spacing: {
                    before: text ? twips((bottom - ys[r] - height) / 2) : 0,
                    after: 0,
                    line: twips(height),
                    lineRule: this.docx.LineRuleType.EXACT,
                  },
                  children: [this.run(text, usualFont, usualSize, {})],
                }),
              ];
            }
            const ruled = (edge: number) => {
              const rule = ruleAt.get(edge);
              return rule ? this.border(rule.color, rule.height || 0.25, rule.isDouble ? 'double' : 'single') : line;
            };
            cells.push(
              new TableCell({
                width: { size: edges[c + colSpan] - edges[c], type: WidthType.DXA },
                columnSpan: colSpan > 1 ? colSpan : undefined,
                rowSpan: rowSpan > 1 ? rowSpan : undefined,
                margins: { top: 0, bottom: 0, left: 0, right: 0 },
                borders: { top: ruled(r), bottom: ruled(r + rowSpan), left: line, right: line },
                shading: cell.fill
                  ? { type: ShadingType.CLEAR, color: 'auto', fill: cell.fill.slice(1) }
                  : undefined,
                children: children as InstanceType<Docx['Paragraph']>[],
              }),
            );
          }
          return new TableRow({
            children: cells,
            cantSplit: true,
            tableHeader: (Boolean(table.hasHeader) && r === 0) || undefined,
            height: { value: twips(ys[r + 1]) - twips(ys[r]), rule: HeightRule.ATLEAST },
          });
        });
        nodes.push(
          new Table({
            width: { size: edges[colCount] - edges[0], type: WidthType.DXA },
            indent: { size: edges[0] - twips(area.left), type: WidthType.DXA },
            columnWidths: edges.slice(1).map((e, i) => e - edges[i]),
            layout: TableLayoutType.FIXED,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            rows,
          }),
        );
        return { nodes, y: Math.max(y, ys[0]) + ys[ys.length - 1] - ys[0] };
      },
    };
  }

  /** A table without measurements: the user added it, or changed its shape. */
  private addedTable(table: TableBlock): PageItem {
    const { BorderStyle, Table, TableCell, TableRow, WidthType, TableLayoutType } = this.docx;
    return {
      x0: 0,
      x1: 0,
      y0: 0,
      y1: 0,
      isAdded: true,
      write: (area, y) => {
        const count = Math.max(1, ...table.rows.map((r) => r.length));
        const total = area.right - area.left;
        const shares = table.colWidths?.length === count ? table.colWidths : Array(count).fill(1 / count);
        const sum = shares.reduce((a, b) => a + b, 0);
        const widths = shares.map((s) => twips((total * s) / sum));
        const border = table.borderless
          ? { style: BorderStyle.NONE, size: 0, color: 'auto' }
          : { style: BorderStyle.SINGLE, size: 4, color: '000000' };
        const rows = table.rows.map(
          (row, r) =>
            new TableRow({
              cantSplit: true,
              children: widths.map(
                (width, c) =>
                  new TableCell({
                    width: { size: width, type: WidthType.DXA },
                    margins: { top: 30, bottom: 30, left: 80, right: 80 },
                    borders: { top: border, bottom: border, left: border, right: border },
                    children: [
                      new this.docx.Paragraph({
                        alignment: this.align(table.colAligns?.[c] || 'left'),
                        children: [
                          this.run(row[c] || '', this.page.font, this.bodySize, {
                            bold: Boolean(table.hasHeader) && r === 0,
                          }),
                        ],
                      }),
                    ],
                  }),
              ),
            }),
        );
        return {
          nodes: [
            this.spacer(1),
            new Table({
              width: { size: twips(total), type: WidthType.DXA },
              columnWidths: widths,
              layout: TableLayoutType.FIXED,
              rows,
            }),
            this.spacer(1),
          ],
          y: y + 2 + table.rows.length * ((this.bodySize * 1.2) / PT_PER_MM + 1),
        };
      },
    };
  }

  itemsOf(block: StructuredBlock): PageItem[] {
    const { font } = this.page;
    const textOf = (text: string, place: PrintedText | undefined, align: LayoutAlign, more: { justified?: boolean; bold?: boolean; sizePt?: number } = {}) => {
      if (!text.trim()) return [];
      if (!place?.rows) return [this.addedText(text, { align, ...more })];
      return [this.textItem(place, text, { align, justified: more.justified, font: place.font || font })];
    };
    switch (block.kind) {
      case 'kop':
        return [
          ...block.lines.flatMap((l) => textOf(l.text, l.printed, l.side ?? 'center', { bold: l.bold, sizePt: l.sizePt })),
          ...(block.printedRule ? [this.ruleItem(block.printedRule, block.ruleStyle)] : []),
        ];
      case 'rule':
        return block.printed ? [this.ruleItem(block.printed, block.style)] : [];
      case 'heading':
        return textOf(block.text, block.printed, block.align, { bold: true, sizePt: block.sizePt });
      case 'paragraph':
        return textOf(block.text, block.printed, block.align, { justified: block.justified, bold: block.bold });
      case 'table':
        if (!block.printed || block.printed.xs.length < 2) return [this.addedTable(block)];
        return [isKeyValueTable(block) ? this.pairItem(block) : this.tableItem(block)];
    }
  }

  /** Writes items from top to bottom; items beside each other go into the columns of an invisible table. */
  write(items: PageItem[], area: Area, from: number): { nodes: FileChild[]; y: number } {
    const nodes: FileChild[] = [];
    let y = from;
    const bands: PageItem[][] = [];
    let reach = -Infinity;
    // Added texts have no place of their own and stay behind the text before them
    let previous = -Infinity;
    const ordered = items
      .map((item) => ({ item, at: (previous = item.isAdded ? previous : item.y0) }))
      .sort((a, b) => a.at - b.at)
      .map((o) => o.item);
    for (const item of ordered) {
      const band = bands[bands.length - 1];
      const overlap = reach - item.y0;
      const isBeside =
        band &&
        !item.isAdded &&
        !band[0].isAdded &&
        overlap > Math.min(item.y1 - item.y0, ...band.map((b) => b.y1 - b.y0)) * 0.35 &&
        band.every((b) => item.x0 >= b.x1 || item.x1 <= b.x0 || item.y0 >= b.y1 - 0.8 || b.y0 >= item.y1 - 0.8);
      if (isBeside) band.push(item);
      else bands.push([item]);
      reach = isBeside ? Math.max(reach, item.y1) : item.y1;
    }
    for (const band of bands) {
      const columns: { x0: number; x1: number; items: PageItem[] }[] = [];
      for (const item of [...band].sort((a, b) => a.x0 - b.x0)) {
        const last = columns[columns.length - 1];
        if (last && item.x0 < last.x1) {
          last.items.push(item);
          last.x1 = Math.max(last.x1, item.x1);
        } else columns.push({ x0: item.x0, x1: item.x1, items: [item] });
      }
      if (columns.length === 1) {
        for (const item of band) {
          const written = item.write(area, y);
          nodes.push(...written.nodes);
          y = written.y;
        }
        continue;
      }
      const written = this.writeColumns(columns, area, y);
      nodes.push(...written.nodes);
      y = written.y;
    }
    return { nodes, y };
  }

  private writeColumns(columns: { x0: number; x1: number; items: PageItem[] }[], area: Area, from: number) {
    const { BorderStyle, Table, TableCell, TableLayoutType, TableRow, WidthType } = this.docx;
    const top = Math.max(from, Math.min(...columns.flatMap((c) => c.items.map((i) => i.y0))) - 0.1);
    const nodes: FileChild[] = [];
    if (top - from > SPACER_MM / 2) nodes.push(this.spacer(top - from));
    const none = { style: BorderStyle.NONE, size: 0, color: 'auto' };
    const xs = [
      Math.min(area.left, columns[0].x0),
      ...columns.slice(1).map((c, i) => Math.max((columns[i].x1 + c.x0) / 2, c.x0 - 2)),
      Math.max(area.right, columns[columns.length - 1].x1),
    ];
    const edges = xs.map(twips);
    let y = top;
    const cells = columns.map((column, c) => {
      const items = [...column.items].sort((a, b) => a.y0 - b.y0);
      const written = this.write(items, { left: xs[c], right: xs[c + 1] }, top);
      y = Math.max(y, written.y);
      const isTableLast = !(written.nodes[written.nodes.length - 1] instanceof this.docx.Paragraph);
      if (isTableLast) written.nodes.push(this.spacer());
      return new TableCell({
        width: { size: edges[c + 1] - edges[c], type: WidthType.DXA },
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
        borders: { top: none, bottom: none, left: none, right: none },
        children: written.nodes as InstanceType<Docx['Paragraph']>[],
      });
    });
    nodes.push(
      new Table({
        width: { size: edges[columns.length] - edges[0], type: WidthType.DXA },
        indent: { size: edges[0] - twips(area.left), type: WidthType.DXA },
        columnWidths: edges.slice(1).map((e, i) => e - edges[i]),
        layout: TableLayoutType.FIXED,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
        rows: [new TableRow({ children: cells })],
      }),
    );
    return { nodes, y };
  }
}

/** Whether the document still knows what its paper looked like. */
export function hasPrintedPage(doc: StructuredOcrDocument): doc is StructuredOcrDocument & { page: PrintedPage } {
  return Boolean(
    doc.page &&
      doc.blocks.some((b) => {
        if (b.kind === 'table') return b.printed?.cells.some((row) => row.some((c) => c.text?.rows));
        if (b.kind === 'kop') return b.lines.some((l) => l.printed?.rows);
        return b.kind !== 'rule' && b.printed?.rows;
      }),
  );
}

/** One page of a Word file with every text, line, table and picture where it stands on the paper. */
export function buildWordPage(docx: Docx, doc: StructuredOcrDocument & { page: PrintedPage }) {
  const { page } = doc;
  const writer = new WordPageWriter(docx, page, doc.blocks);
  const items = doc.blocks.flatMap((b) => writer.itemsOf(b));
  const placed = items.filter((i) => !i.isAdded);
  const area: Area = {
    left: Math.max(4, Math.min(...placed.map((i) => i.x0))),
    right: Math.min(page.widthMm - 4, Math.max(...placed.map((i) => i.x1))),
  };
  const top = Math.max(1, Math.min(...placed.map((i) => i.y0)) - SPACER_MM);
  const pictures = page.pictures.map(
    (p) =>
      new docx.ImageRun({
        type: 'png',
        data: p.png,
        transformation: {
          width: (p.width / 25.4) * 96,
          height: (p.height / 25.4) * 96,
        },
        floating: {
          horizontalPosition: {
            relative: docx.HorizontalPositionRelativeFrom.PAGE,
            offset: Math.round(p.x * 36000),
          },
          verticalPosition: {
            relative: docx.VerticalPositionRelativeFrom.PAGE,
            offset: Math.round(p.y * 36000),
          },
          behindDocument: true,
          wrap: { type: docx.TextWrappingType.NONE },
        },
      }),
  );
  const { nodes, y } = writer.write(items, area, top + SPACER_MM);
  const children = [writer.spacer(SPACER_MM, pictures), ...nodes];
  if (!(children[children.length - 1] instanceof docx.Paragraph)) children.push(writer.spacer());

  return {
    properties: {
      page: {
        size: {
          // Word wants the short side first and turns the paper itself
          width: twips(Math.min(page.widthMm, page.heightMm)),
          height: twips(Math.max(page.widthMm, page.heightMm)),
          orientation:
            page.widthMm > page.heightMm ? docx.PageOrientation.LANDSCAPE : docx.PageOrientation.PORTRAIT,
        },
        margin: {
          top: twips(top),
          left: twips(area.left),
          right: twips(page.widthMm - area.right),
          // Leaves some slack, so that a small difference in fonts does not start a second page
          bottom: twips(Math.max(3, Math.min(12.7, page.heightMm - y - 6))),
          header: 0,
          footer: 0,
        },
      },
    },
    children,
  };
}
