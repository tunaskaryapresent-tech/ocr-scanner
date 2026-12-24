import type { StructuredBlock, StructuredOcrDocument } from '../types/ocr';

type TableBlock = Extract<StructuredBlock, { kind: 'table' }>;

export function isKeyValueTable(block: TableBlock): boolean {
  return block.rows.length > 0 && block.rows.every((r) => r.length === 3 && r[1] === ':');
}

function blockToLines(block: StructuredBlock): string[] {
  switch (block.kind) {
    case 'kop':
      return block.lines.map((l) => l.text);
    case 'rule':
      return [];
    case 'heading':
    case 'paragraph':
      return [block.text];
    case 'table':
      if (isKeyValueTable(block)) return block.rows.map((r) => `${r[0]} : ${r[2]}`);
      return block.rows.map((r) => r.join('\t').trimEnd());
  }
}

/** Blank lines go around tables and headings, and between paragraphs. */
export function documentToText(doc: StructuredOcrDocument): string {
  return doc.blocks
    .map((b) => blockToLines(b).join('\n'))
    .filter((t) => t.trim())
    .join('\n\n');
}

/** Builds document blocks from plain text: tab, pipe or wide-space columns become tables. */
export function textToBlocks(text: string): StructuredBlock[] {
  const blocks: StructuredBlock[] = [];
  let table: string[][] = [];
  let isPairs = false;
  const flush = () => {
    if (table.length === 0) return;
    const colCount = Math.max(...table.map((r) => r.length));
    blocks.push({
      kind: 'table',
      rows: table.map((r) => Array.from({ length: colCount }, (_, c) => r[c] || '')),
      borderless: isPairs || colCount < 3,
      colWidths: isPairs ? [0.28, 0.03, 0.69] : undefined,
    });
    table = [];
  };

  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const pair = line.match(/^([^:\t|]{2,40}?)\s+:\s+(.+)$/);
    const cells = pair
      ? [pair[1].trim(), ':', pair[2].trim()]
      : raw.includes('\t')
        ? raw.split('\t').map((c) => c.trim())
        : line.includes('|')
          ? line
              .replace(/^\||\|$/g, '')
              .split('|')
              .map((c) => c.trim())
          : line.split(/\s{3,}/);
    if (cells.length < 2) {
      flush();
      blocks.push({ kind: 'paragraph', text: line, align: 'left' });
      continue;
    }
    if (table.length > 0 && isPairs !== Boolean(pair)) flush();
    isPairs = Boolean(pair);
    table.push(cells);
  }
  flush();
  return blocks;
}

export function documentFromText(text: string): StructuredOcrDocument {
  const blocks = textToBlocks(text);
  const first = blocks[0];
  if (first?.kind === 'paragraph' && first.text.length <= 75 && blocks.length > 1) {
    blocks[0] = { kind: 'heading', text: first.text, align: 'center', sizePt: 14 };
  }
  return {
    blocks,
    hasKopSurat: false,
    ruleCount: 0,
    tableCount: blocks.filter((b) => b.kind === 'table').length,
  };
}

const pageMarker = (page: number) => `--- Halaman ${page} ---`;

export function pagesToText(docs: StructuredOcrDocument[]): string {
  if (docs.length === 1) return documentToText(docs[0]);
  return docs.map((doc, i) => `${pageMarker(i + 1)}\n${documentToText(doc)}`).join('\n\n');
}

/** Carries edits of the combined text back to each page; pages whose marker is gone are merged. */
export function applyPageTextEdits(
  docs: StructuredOcrDocument[],
  text: string,
): StructuredOcrDocument[] {
  if (docs.length === 1) return [applyTextEdits(docs[0], text)];
  const parts = text.split(/^--- Halaman \d+ ---$/m).slice(1);
  if (parts.length !== docs.length) return [documentFromText(text)];
  return docs.map((doc, i) => applyTextEdits(doc, parts[i]));
}

/** Puts edited lines back into a block of the same shape, or returns null when the shape changed. */
function updateBlock(block: StructuredBlock, lines: string[]): StructuredBlock | null {
  if (lines.length !== blockToLines(block).length || lines.some((l) => !l.trim())) return null;
  if (block.kind === 'heading' || block.kind === 'paragraph') {
    return /\t/.test(lines[0]) ? null : { ...block, text: lines[0].trim() };
  }
  if (block.kind === 'kop') {
    return { ...block, lines: block.lines.map((l, i) => ({ ...l, text: lines[i].trim() })) };
  }
  if (block.kind === 'rule') return block;
  if (isKeyValueTable(block)) {
    const rows = lines.map((l) => l.match(/^(.+?)\s*:\s+(.*)$/));
    return rows.every((m) => m) ? { ...block, rows: rows.map((m) => [m![1], ':', m![2]]) } : null;
  }
  const colCount = block.rows[0].length;
  const rows = lines.map((l) => l.split('\t').map((c) => c.trim()));
  if (rows.some((r) => r.length > colCount)) return null;
  return {
    ...block,
    rows: rows.map((r) => Array.from({ length: colCount }, (_, c) => r[c] || '')),
  };
}

/**
 * Carries the user's text edits into the document, so Word, Excel and PDF contain the corrected text.
 * Blocks before and after the edited area keep their formatting.
 */
export function applyTextEdits(doc: StructuredOcrDocument, text: string): StructuredOcrDocument {
  const edited = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim());
  const entries = doc.blocks.map((block) => ({
    block,
    lines: blockToLines(block).filter((l) => l.trim()),
  }));
  const matches = (lines: string[], at: number) =>
    at >= 0 && lines.every((l, i) => (edited[at + i] ?? '').trim() === l.trim());

  let head = 0;
  let from = 0;
  while (head < entries.length && matches(entries[head].lines, from)) {
    from += entries[head].lines.length;
    head++;
  }
  let tail = entries.length;
  let to = edited.length;
  while (
    tail > head &&
    to - entries[tail - 1].lines.length >= from &&
    matches(entries[tail - 1].lines, to - entries[tail - 1].lines.length)
  ) {
    to -= entries[tail - 1].lines.length;
    tail--;
  }

  const middle = entries.slice(head, tail);
  const changed = edited.slice(from, to);
  let replacement: StructuredBlock[] | null = [];
  let at = 0;
  for (const { block, lines } of middle) {
    // Table rows left empty on purpose have no line in the text box, so compare with all block lines
    const updated =
      lines.length === blockToLines(block).length
        ? updateBlock(block, changed.slice(at, at + lines.length))
        : null;
    if (!updated) {
      replacement = null;
      break;
    }
    replacement.push(updated);
    at += lines.length;
  }
  if (!replacement || at !== changed.length) replacement = textToBlocks(changed.join('\n'));

  const blocks = [
    ...entries.slice(0, head).map((e) => e.block),
    ...replacement,
    ...entries.slice(tail).map((e) => e.block),
  ];
  return {
    ...doc,
    blocks,
    hasKopSurat: blocks.some((b) => b.kind === 'kop'),
    tableCount: blocks.filter((b) => b.kind === 'table').length,
  };
}

export interface ParsedNumber {
  value: number;
  format: string;
}

/**
 * Reads numbers the way they are written in Indonesia ("1.312.500", "87,7", "Rp 48.000", "85%").
 * Returns null for anything that must stay text, such as IDs, phone numbers, dates and long codes.
 */
export function parseIndonesianNumber(raw: string): ParsedNumber | null {
  const text = raw.trim().replace(/,-$/, '');
  const m = text.match(/^(rp\.?\s*)?(-)?(\d[\d.,]*)\s*(%)?$/i);
  if (!m) return null;
  const [, currency, minus, digits, percent] = m;

  let plain: string;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(digits)) {
    plain = digits.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3}){2,}(\.\d{1,2})?$|^\d{1,3},\d{3}\.\d{1,2}$/.test(digits)) {
    plain = digits.replace(/,/g, '');
  } else if (/^\d+([.,]\d{1,2})?$/.test(digits)) {
    plain = digits.replace(',', '.');
  } else {
    return null;
  }
  if (/^0\d/.test(plain) || plain.replace('.', '').length > 13) return null;
  // Long unseparated digits are account or ID numbers, not amounts
  if (!currency && /^\d{9,}$/.test(digits)) return null;

  const decimals = plain.split('.')[1]?.length || 0;
  const fraction = decimals > 0 ? `.${'0'.repeat(decimals)}` : '';
  const isGrouped = /[.,]\d{3}/.test(digits);
  const base = isGrouped || currency ? `#,##0${fraction}` : `0${fraction}`;
  const value = Number(plain) * (minus ? -1 : 1);
  return percent
    ? { value: value / 100, format: `0${fraction}%` }
    : { value, format: currency ? `"Rp" ${base}` : base };
}
