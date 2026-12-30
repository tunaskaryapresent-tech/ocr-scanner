/**
 * Finds the printed lines on a page (table borders and divider rules), turns connected borders
 * into table grids, and can paint those lines out so they do not confuse the text recognizer.
 */

/** Straight line stored as running sums so that pieces of the same line can be merged exactly. */
interface LineFit {
  /** Extent along the line's main axis (x for horizontal, y for vertical). */
  start: number;
  end: number;
  weight: number;
  sumU: number;
  sumV: number;
  sumUU: number;
  sumUV: number;
}

interface Segment extends LineFit {
  slope: number;
  thickness: number;
  /** Pixel runs that make up the segment, as [v, uStart, uEnd] in the segment's own axes. */
  runs: [number, number, number][];
}

/** One grid border. `at(u)` gives its position across the main axis at `u`. */
interface GridLine {
  at: (u: number) => number;
  pieces: { start: number; end: number }[];
}

/** Dark filled strip, usually a table header with light text. */
interface FilledBand {
  start: number;
  end: number;
  top: number;
  bottom: number;
  edges: [Segment, Segment];
}

export interface GridCell {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
}

export interface TableGrid {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  rowCount: number;
  colCount: number;
  /** Column widths as fractions of the table width. */
  colWidths: number[];
  /** Positions of the column and row borders, taken at the middle of the table. */
  xs: number[];
  ys: number[];
  /** Typical thickness of the borders in pixels. */
  thickness: number;
  cells: GridCell[];
  /** Returns the cell that holds the point, or null when it is outside the table. */
  cellAt: (x: number, y: number) => GridCell | null;
  /** Horizontal bounds of a cell at its vertical middle. */
  cellBoundsX: (cell: GridCell) => { x0: number; x1: number };
}

export interface PageRule {
  y: number;
  xStart: number;
  xEnd: number;
  style: 'single' | 'double';
}

export interface PageLines {
  grids: TableGrid[];
  rules: PageRule[];
  /** Copy of the page without table borders and rules, or the same canvas when there are none. */
  cleanCanvas: HTMLCanvasElement;
}

const DARK_LUMINANCE = 178;
const MAX_LINE_SLOPE = 0.07;
const TOUCH_TOLERANCE = 14;
const SAME_LINE_TOLERANCE = 13;

function fitSlope(f: LineFit): number {
  const denom = f.weight * f.sumUU - f.sumU * f.sumU;
  return Math.abs(denom) < 1e-6 ? 0 : (f.weight * f.sumUV - f.sumU * f.sumV) / denom;
}

/** Ordinary union-find over array indices. */
function createGroups(size: number) {
  const parent = Array.from({ length: size }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  return {
    find,
    join: (a: number, b: number) => {
      parent[find(a)] = find(b);
    },
  };
}

function groupBy<T>(items: T[], keyOf: (item: T, index: number) => number): T[][] {
  const map = new Map<number, T[]>();
  items.forEach((item, i) => {
    const key = keyOf(item, i);
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  });
  return [...map.values()];
}

/** Rows of letters can touch and look like a stroke, but they scatter around the fitted line. */
function isStraightStroke(seg: Segment): boolean {
  const meanU = seg.sumU / seg.weight;
  const meanV = seg.sumV / seg.weight;
  let deviation = 0;
  let total = 0;
  for (const [v, start, end] of seg.runs) {
    const n = end - start + 1;
    deviation += Math.abs(v - meanV - seg.slope * ((start + end) / 2 - meanU)) * n;
    total += n;
  }
  const covered = total / Math.max(1, seg.end - seg.start);
  // The two halves of a double rule can lie so close that they form one stroke
  const isSolid = seg.runs.every(([, start, end]) => end - start > (seg.end - seg.start) * 0.95);
  return (
    (deviation / total <= seg.thickness * 0.5 + 1.2 || (isSolid && seg.runs.length <= 16)) && covered >= Math.min(3, seg.thickness) * 0.8
  );
}

/**
 * Finds long, thin, nearly axis-aligned dark strokes. `dark` is row-major with `width` columns, so
 * passing a transposed mask finds vertical strokes. Thick dark areas (filled table headers) add
 * their top and bottom edges as strokes.
 */
function findSegments(
  dark: Uint8Array,
  width: number,
  height: number,
  minRun: number,
  minLength: number,
  maxThickness: number,
): { segments: Segment[]; bands: FilledBand[] } {
  // Length of the dark stroke through each pixel across the line direction, capped to a byte
  const thickness = new Uint8Array(width * height);
  for (let u = 0; u < width; u++) {
    let v = 0;
    while (v < height) {
      if (!dark[v * width + u]) {
        v++;
        continue;
      }
      const from = v;
      while (v < height && dark[v * width + u]) v++;
      const size = Math.min(255, v - from);
      for (let k = from; k < v; k++) thickness[k * width + u] = size;
    }
  }

  interface Run {
    v: number;
    start: number;
    end: number;
    thin: boolean;
    thicknessSum: number;
  }
  const runs: Run[] = [];
  // Looking one pixel to each side keeps slightly tilted thin lines in one piece
  const strokeAt = (row: number, u: number) =>
    Math.max(thickness[row + u], thickness[row - width + u], thickness[row + width + u]);
  for (let v = 1; v < height - 1; v++) {
    const row = v * width;
    let start = -1;
    let last = -1;
    let thickSince = -1;
    const close = (end: number) => {
      if (start >= 0 && end - start + 1 >= minRun) {
        let thinCount = 0;
        let thicknessSum = 0;
        for (let u = start; u <= end; u++) {
          const t = strokeAt(row, u);
          thicknessSum += t;
          if (t <= maxThickness) thinCount++;
        }
        const count = end - start + 1;
        const isThin = thinCount >= count * 0.8;
        runs.push({ v, start, end, thin: isThin, thicknessSum: thicknessSum / count });
      }
      start = -1;
    };
    for (let u = 0; u < width; u++) {
      const t = strokeAt(row, u);
      if (t === 0) {
        if (start >= 0 && u - last > 1) close(last);
        if (start < 0) thickSince = -1;
        continue;
      }
      if (start < 0) {
        start = u;
        thickSince = -1;
      }
      // A border that runs into a filled area ends there; crossing another border is shorter
      if (t > maxThickness) {
        if (thickSince < 0) thickSince = u;
        if (u - thickSince === maxThickness + 4 && thickSince - start >= minRun) {
          const thickStart = thickSince;
          close(thickStart - 1);
          start = thickStart;
        }
      } else {
        if (thickSince >= 0 && u - thickSince > maxThickness + 4) {
          close(u - 1);
          start = u;
        }
        thickSince = -1;
      }
      last = u;
    }
    close(last);
  }

  const groups = createGroups(runs.length);
  let windowStart = 0;
  for (let i = 0; i < runs.length; i++) {
    while (runs[windowStart].v < runs[i].v - 2) windowStart++;
    for (let j = windowStart; j < i; j++) {
      if (
        runs[j].thin === runs[i].thin &&
        runs[j].start <= runs[i].end + 12 &&
        runs[j].end >= runs[i].start - 12
      ) {
        groups.join(i, j);
      }
    }
  }

  const segments: Segment[] = [];
  const bands: FilledBand[] = [];
  const toSegment = (parts: Run[], v?: number): Segment => {
    const seg: Segment = {
      start: Infinity,
      end: -Infinity,
      weight: 0,
      sumU: 0,
      sumV: 0,
      sumUU: 0,
      sumUV: 0,
      slope: 0,
      thickness: 0,
      runs: [],
    };
    let thicknessSum = 0;
    for (const run of parts) {
      const y = v ?? run.v;
      const n = run.end - run.start + 1;
      seg.start = Math.min(seg.start, run.start);
      seg.end = Math.max(seg.end, run.end);
      for (const u of [run.start, (run.start + run.end) / 2, run.end]) {
        const w = n / 3;
        seg.weight += w;
        seg.sumU += w * u;
        seg.sumV += w * y;
        seg.sumUU += w * u * u;
        seg.sumUV += w * u * y;
      }
      thicknessSum += run.thicknessSum * n;
      if (v === undefined) seg.runs.push([run.v, run.start, run.end]);
    }
    seg.slope = fitSlope(seg);
    seg.thickness = thicknessSum / Math.max(1, seg.weight);
    return seg;
  };

  for (const parts of groupBy(runs, (_, i) => groups.find(i))) {
    if (parts[0].thin) {
      const seg = toSegment(parts);
      if (
        seg.end - seg.start >= minLength &&
        Math.abs(seg.slope) <= MAX_LINE_SLOPE &&
        isStraightStroke(seg)
      ) {
        segments.push(seg);
      }
      continue;
    }
    const top = parts[0].v;
    const bottom = parts[parts.length - 1].v;
    const start = Math.min(...parts.map((p) => p.start));
    const end = Math.max(...parts.map((p) => p.end));
    const covered = parts.reduce((sum, p) => sum + p.end - p.start + 1, 0);
    const bandHeight = bottom - top + 1;
    const isFilledBand =
      end - start >= minLength * 2 &&
      bandHeight >= 24 &&
      bandHeight <= height * 0.1 &&
      covered >= bandHeight * (end - start) * 0.4;
    if (isFilledBand) {
      const edge = { start, end, thin: true, thicknessSum: 1 };
      const edges: FilledBand['edges'] = [
        toSegment([{ ...edge, v: top }]),
        toSegment([{ ...edge, v: bottom }]),
      ];
      segments.push(...edges);
      bands.push({ start, end, top, bottom, edges });
    }
  }
  return { segments, bands };
}

/** Merges pieces of the same border, using the group's typical slope for short pieces. */
function toGridLines(segments: Segment[], center: number): GridLine[] {
  const longest = Math.max(...segments.map((s) => s.end - s.start));
  const slopes = segments
    .filter((s) => s.end - s.start >= longest * 0.35)
    .map((s) => s.slope)
    .sort((a, b) => a - b);
  const typicalSlope = slopes[Math.floor(slopes.length / 2)] || 0;

  const positioned = segments
    .map((seg) => {
      const slope = seg.end - seg.start >= longest * 0.35 ? seg.slope : typicalSlope;
      return { seg, pos: seg.sumV / seg.weight + slope * (center - seg.sumU / seg.weight) };
    })
    .sort((a, b) => a.pos - b.pos);

  const clusters: (typeof positioned)[] = [];
  for (const item of positioned) {
    const cluster = clusters[clusters.length - 1];
    if (cluster && item.pos - cluster[cluster.length - 1].pos <= SAME_LINE_TOLERANCE) {
      cluster.push(item);
    } else {
      clusters.push([item]);
    }
  }

  return clusters.map((cluster) => {
    const sum: LineFit = {
      start: Infinity,
      end: -Infinity,
      weight: 0,
      sumU: 0,
      sumV: 0,
      sumUU: 0,
      sumUV: 0,
    };
    for (const { seg } of cluster) {
      sum.start = Math.min(sum.start, seg.start);
      sum.end = Math.max(sum.end, seg.end);
      sum.weight += seg.weight;
      sum.sumU += seg.sumU;
      sum.sumV += seg.sumV;
      sum.sumUU += seg.sumUU;
      sum.sumUV += seg.sumUV;
    }
    const slope = sum.end - sum.start >= longest * 0.35 ? fitSlope(sum) : typicalSlope;
    const meanU = sum.sumU / sum.weight;
    const meanV = sum.sumV / sum.weight;
    return {
      at: (u: number) => meanV + slope * (u - meanU),
      pieces: cluster.map(({ seg }) => ({ start: seg.start, end: seg.end })),
    };
  });
}

/** Adds outer borders for tables whose lines run past the last crossing line (open left/right/top/bottom). */
function closeOpenSides(lines: GridLine[], crossing: GridLine[]): void {
  if (crossing.length === 0 || lines.length === 0) return;
  const starts = crossing
    .map((l) => Math.min(...l.pieces.map((p) => p.start)))
    .sort((a, b) => a - b);
  const ends = crossing.map((l) => Math.max(...l.pieces.map((p) => p.end))).sort((a, b) => b - a);
  const mid = crossing[0].at(0);
  const outerStart = starts[Math.min(1, starts.length - 1)];
  const outerEnd = ends[Math.min(1, ends.length - 1)];
  const span = { start: -Infinity, end: Infinity };
  if (lines[0].at(mid) - outerStart > 40) {
    lines.unshift({ at: () => outerStart, pieces: [span] });
  }
  if (outerEnd - lines[lines.length - 1].at(mid) > 40) {
    lines.push({ at: () => outerEnd, pieces: [span] });
  }
}

function hasBorder(line: GridLine, from: number, to: number): boolean {
  let covered = 0;
  for (const p of line.pieces) {
    covered += Math.max(0, Math.min(p.end, to) - Math.max(p.start, from));
  }
  return covered >= (to - from) * 0.5;
}

function buildGrid(
  horizontal: Segment[],
  vertical: Segment[],
  bands: FilledBand[],
): TableGrid | null {
  if (horizontal.length === 0 || vertical.length === 0) return null;
  const centerX =
    (Math.min(...horizontal.map((s) => s.start)) + Math.max(...horizontal.map((s) => s.end))) / 2;
  const centerY =
    (Math.min(...vertical.map((s) => s.start)) + Math.max(...vertical.map((s) => s.end))) / 2;
  const hLines = toGridLines(horizontal, centerX);
  const vLines = toGridLines(vertical, centerY);
  closeOpenSides(vLines, hLines);
  closeOpenSides(hLines, vLines);

  const rowCount = hLines.length - 1;
  const colCount = vLines.length - 1;
  if (rowCount < 1 || colCount < 1 || rowCount * colCount < 2) return null;

  const xs = vLines.map((l) => l.at(centerY));
  const ys = hLines.map((l) => l.at(centerX));

  // Join neighbouring cells that have no border between them
  const groups = createGroups(rowCount * colCount);
  for (let r = 0; r < rowCount; r++) {
    // Column borders are invisible inside a dark header, so its cells are kept apart
    const middle = (ys[r] + ys[r + 1]) / 2;
    const isFilled = bands.some(
      (b) => middle > b.top && middle < b.bottom && b.end > xs[0] && b.start < xs[colCount],
    );
    for (let c = 0; c < colCount; c++) {
      const id = r * colCount + c;
      if (c + 1 < colCount && !isFilled && !hasBorder(vLines[c + 1], ys[r], ys[r + 1])) {
        groups.join(id, id + 1);
      }
      if (r + 1 < rowCount && !hasBorder(hLines[r + 1], xs[c], xs[c + 1])) {
        groups.join(id, id + colCount);
      }
    }
  }

  const cells: GridCell[] = [];
  const owner: GridCell[] = new Array(rowCount * colCount);
  const ids = Array.from({ length: rowCount * colCount }, (_, i) => i);
  for (const members of groupBy(ids, (id) => groups.find(id))) {
    const rows = members.map((id) => Math.floor(id / colCount));
    const cols = members.map((id) => id % colCount);
    const row = Math.min(...rows);
    const col = Math.min(...cols);
    const rowSpan = Math.max(...rows) - row + 1;
    const colSpan = Math.max(...cols) - col + 1;
    if (rowSpan * colSpan === members.length) {
      const cell = { row, col, rowSpan, colSpan };
      cells.push(cell);
      for (const id of members) owner[id] = cell;
    } else {
      // Not a rectangle, so a border was probably missed: keep the cells separate
      for (const id of members) {
        const cell = { row: Math.floor(id / colCount), col: id % colCount, rowSpan: 1, colSpan: 1 };
        cells.push(cell);
        owner[id] = cell;
      }
    }
  }
  if (cells.length < 2) return null;

  const totalWidth = Math.max(1, xs[colCount] - xs[0]);
  const strokes = [...horizontal, ...vertical].map((s) => s.thickness).sort((a, b) => a - b);
  return {
    x0: xs[0],
    y0: ys[0],
    x1: xs[colCount],
    y1: ys[rowCount],
    rowCount,
    colCount,
    colWidths: xs.slice(1).map((x, i) => (x - xs[i]) / totalWidth),
    xs,
    ys,
    thickness: strokes[Math.floor(strokes.length / 2)],
    cells,
    cellAt: (x, y) => {
      const col = vLines.filter((l) => l.at(y) <= x).length - 1;
      const row = hLines.filter((l) => l.at(x) <= y).length - 1;
      if (col < 0 || col >= colCount || row < 0 || row >= rowCount) return null;
      return owner[row * colCount + col];
    },
    cellBoundsX: (cell) => {
      const y = (ys[cell.row] + ys[cell.row + cell.rowSpan]) / 2;
      return { x0: vLines[cell.col].at(y), x1: vLines[cell.col + cell.colSpan].at(y) };
    },
  };
}

/**
 * Paints the segments over with the paper colour found just beside each stroke, and turns light text
 * on dark headers into dark text on light.
 */
function eraseSegments(
  source: HTMLCanvasElement,
  horizontal: Segment[],
  vertical: Segment[],
  bands: FilledBand[],
): HTMLCanvasElement {
  if (horizontal.length === 0 && vertical.length === 0) return source;
  const { width: w, height: h } = source;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;
  ctx.drawImage(source, 0, 0);
  const image = ctx.getImageData(0, 0, w, h);
  const original = new Uint8ClampedArray(image.data);
  const d = image.data;

  const erase = (seg: Segment, isHorizontal: boolean) => {
    const near = Math.ceil(seg.thickness) + 2;
    const acrossLimit = isHorizontal ? h : w;
    const offset = (u: number, v: number) => (isHorizontal ? v * w + u : u * w + v) * 4;
    for (const [v, start, end] of seg.runs) {
      // The brightest nearby pixel is paper even when a letter sits close to the line
      const paper: number[] = [];
      for (let u = start; u <= end; u++) {
        let best = -1;
        for (const distance of [-near - 3, -near, near, near + 3]) {
          const at = v + distance;
          if (at < 0 || at >= acrossLimit) continue;
          const candidate = offset(u, at);
          if (best < 0 || original[candidate + 1] > original[best + 1]) best = candidate;
        }
        if (best >= 0 && original[best + 1] > DARK_LUMINANCE) paper.push(best);
      }
      // One even colour per stretch leaves no trace of nearby letters behind
      const stretch = 48;
      for (let from = start; from <= end; from += stretch) {
        const share = (from - start) / (end - start + 1);
        const middle = Math.floor(share * paper.length);
        const samples = paper.slice(Math.max(0, middle - stretch), middle + stretch);
        const fill = [0, 1, 2].map((ch) =>
          samples.length === 0
            ? 255
            : samples.map((i) => original[i + ch]).sort((a, b) => a - b)[samples.length >> 1],
        );
        for (let u = from; u <= Math.min(end, from + stretch - 1); u++) {
          for (let k = -1; k <= 1; k++) {
            const vk = v + k;
            if (vk < 0 || vk >= acrossLimit) continue;
            const target = offset(u, vk);
            for (let ch = 0; ch < 3; ch++) d[target + ch] = fill[ch];
          }
        }
      }
    }
  };
  horizontal.forEach((s) => erase(s, true));
  vertical.forEach((s) => erase(s, false));

  for (const band of bands) {
    const inset = 3;
    const x0 = Math.max(0, Math.round(band.start) + inset);
    const x1 = Math.min(w, Math.round(band.end) - inset);
    for (let y = band.top; y <= band.bottom; y++) {
      const isEdge = y < band.top + inset || y > band.bottom - inset;
      for (let x = Math.max(0, x0 - inset * 2); x < Math.min(w, x1 + inset * 2); x++) {
        const i = (y * w + x) * 4;
        const lum = 0.299 * original[i] + 0.587 * original[i + 1] + 0.114 * original[i + 2];
        // Dark fill becomes paper; only clearly light strokes become ink
        const v = isEdge || x < x0 || x >= x1 ? 255 : Math.max(0, Math.min(255, 330 - lum * 1.35));
        d[i] = d[i + 1] = d[i + 2] = v;
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  return out;
}

/** True for a divider or underline with empty paper beside it, false for a row of touching letters. */
function isFreeStanding(seg: Segment, dark: Uint8Array, width: number, height: number): boolean {
  const meanU = seg.sumU / seg.weight;
  const meanV = seg.sumV / seg.weight;
  const paperShare = (side: number) => {
    let paper = 0;
    let total = 0;
    for (let u = seg.start; u <= seg.end; u += 2) {
      const v = Math.round(meanV + seg.slope * (u - meanU) + side * (seg.thickness / 2 + 4));
      if (v < 0 || v >= height) continue;
      total++;
      if (!dark[v * width + u]) paper++;
    }
    return total > 0 ? paper / total : 1;
  };
  const sides = [paperShare(-1), paperShare(1)].sort((a, b) => a - b);
  return sides[0] >= 0.7 && sides[1] >= 0.9;
}

/** The two halves of a double rule: close together along their whole length, with paper around the pair. */
function isHalfOfDouble(seg: Segment, all: Segment[], dark: Uint8Array, width: number, height: number): boolean {
  const at = (s: Segment) => s.sumV / s.weight;
  const length = seg.end - seg.start;
  const other = all.find(
    (s) =>
      s !== seg &&
      Math.abs(at(s) - at(seg)) <= 12 &&
      Math.min(s.end, seg.end) - Math.max(s.start, seg.start) > Math.max(length, s.end - s.start) * 0.95,
  );
  if (!other || length < width * 0.2) return false;
  const distance = Math.abs(at(other) - at(seg));
  return isFreeStanding(
    { ...seg, sumV: ((at(seg) + at(other)) / 2) * seg.weight, thickness: distance + Math.max(seg.thickness, other.thickness) },
    dark,
    width,
    height,
  );
}

function toRules(segments: Segment[], pageHeight: number): PageRule[] {
  const sorted = segments
    .map((s) => ({ y: s.sumV / s.weight, xStart: s.start, xEnd: s.end, thickness: s.thickness }))
    .sort((a, b) => a.y - b.y);
  const rules: PageRule[] = [];
  for (const line of sorted) {
    const last = rules[rules.length - 1];
    if (last && line.y - last.y <= Math.max(16, pageHeight * 0.012)) {
      last.style = 'double';
      last.xStart = Math.min(last.xStart, line.xStart);
      last.xEnd = Math.max(last.xEnd, line.xEnd);
    } else {
      rules.push({ y: line.y, xStart: line.xStart, xEnd: line.xEnd, style: 'single' });
    }
  }
  return rules;
}

export function detectPageLines(canvas: HTMLCanvasElement, pad: number): PageLines {
  const none: PageLines = { grids: [], rules: [], cleanCanvas: canvas };
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return none;
  const { width: w, height: h } = canvas;
  const data = ctx.getImageData(0, 0, w, h).data;
  const dark = new Uint8Array(w * h);
  const darkTransposed = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] < DARK_LUMINANCE) {
        dark[y * w + x] = 1;
        darkTransposed[x * h + y] = 1;
      }
    }
  }

  const scale = Math.max(w, h) / 2170;
  const maxThickness = Math.max(6, Math.round(13 * scale));
  const { segments: horizontal, bands } = findSegments(
    dark,
    w,
    h,
    40 * scale,
    70 * scale,
    maxThickness,
  );
  const { segments: vertical } = findSegments(
    darkTransposed,
    h,
    w,
    32 * scale,
    40 * scale,
    maxThickness,
  );

  // Borders that touch or cross belong to the same table
  const groups = createGroups(horizontal.length + vertical.length);
  const position = (s: Segment, u: number) => s.sumV / s.weight + s.slope * (u - s.sumU / s.weight);
  horizontal.forEach((hs, i) => {
    vertical.forEach((vs, j) => {
      const x = position(vs, hs.sumV / hs.weight);
      const y = position(hs, x);
      if (
        x >= hs.start - TOUCH_TOLERANCE &&
        x <= hs.end + TOUCH_TOLERANCE &&
        y >= vs.start - TOUCH_TOLERANCE &&
        y <= vs.end + TOUCH_TOLERANCE
      ) {
        groups.join(i, horizontal.length + j);
      }
    });
  });

  for (const { edges } of bands) {
    groups.join(horizontal.indexOf(edges[0]), horizontal.indexOf(edges[1]));
  }

  const all = [
    ...horizontal.map((seg) => ({ seg, isHorizontal: true })),
    ...vertical.map((seg) => ({ seg, isHorizontal: false })),
  ];
  const grids: TableGrid[] = [];
  const eraseH: Segment[] = [];
  const eraseV: Segment[] = [];
  const freeH: Segment[] = [];
  for (const members of groupBy(all, (_, i) => groups.find(i))) {
    const hs = members.filter((m) => m.isHorizontal).map((m) => m.seg);
    const vs = members.filter((m) => !m.isHorizontal).map((m) => m.seg);
    const grid = buildGrid(hs, vs, bands);
    if (grid && grid.x1 - grid.x0 > 120 * scale && grid.y1 - grid.y0 > 40 * scale) {
      grids.push(grid);
      eraseH.push(...hs);
      eraseV.push(...vs);
    } else if (hs.length >= 2 && vs.length >= 2) {
      // A single frame around text: remove it, but do not treat it as a table or a divider
      eraseH.push(...hs);
      eraseV.push(...vs);
    } else {
      freeH.push(...hs.filter((seg) => isFreeStanding(seg, dark, w, h) || isHalfOfDouble(seg, hs, dark, w, h)));
    }
  }

  const innerWidth = Math.max(1, w - pad * 2);
  // A line along the very top or bottom is the edge of the paper, not a printed one
  const margin = pad + (h - pad * 2) * 0.015;
  const ruleSegments = freeH.filter((s) => {
    const y = s.sumV / s.weight;
    return s.end - s.start >= innerWidth * 0.44 && y > margin && y < h - margin;
  });
  eraseH.push(...freeH.filter((s) => s.end - s.start >= 160 * scale));

  return {
    grids: grids.sort((a, b) => a.y0 - b.y0),
    rules: toRules(ruleSegments, h),
    cleanCanvas: eraseSegments(canvas, eraseH, eraseV, bands),
  };
}
