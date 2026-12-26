import type { LayoutWord } from '../layoutAnalysis';

/** Height of the picture strip that the reading network takes */
export const STRIP_HEIGHT = 48;
const MAX_STRIP_WIDTH = 3200;
const TEXT = 0.3;
const MIN_SCORE = 0.6;
/** The network marks only the core of a line; this widens it to the full letters */
const WIDEN = 1.5;

/** RGB or RGBA pixels, row by row */
export interface Pixels {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/**
 * One line of text. It follows its own curve, because lines on folded or curled paper are not straight.
 * Along the line is `u`, across it is `v`, both in pixels of the text map.
 */
export interface TextLine {
  /** The line runs from top to bottom instead of from left to right */
  isVertical: boolean;
  start: number;
  length: number;
  /** Height of the core of the letters */
  core: number;
  /** Room around the core */
  margin: number;
  /** Middle of the line as a polynomial of -1..1 over its length, lowest power first */
  curve: number[];
}

/** A line cut out of the page and pulled straight, as RGB of STRIP_HEIGHT rows */
export interface Strip {
  rgb: Uint8Array;
  width: number;
}

/** Fits a polynomial by weighted least squares */
function fitCurve(t: number[], y: number[], weight: number[], degree: number): number[] {
  const n = degree + 1;
  const m = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i < t.length; i++) {
    const powers = [1];
    for (let k = 1; k < n * 2; k++) powers.push(powers[k - 1] * t[i]);
    const w = weight[i] * weight[i];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) m[r][c] += w * powers[r + c];
      m[r][n] += w * powers[r] * y[i];
    }
  }
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    [m[c], m[pivot]] = [m[pivot], m[c]];
    if (Math.abs(m[c][c]) < 1e-9) return fitCurve(t, y, weight, 0);
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

function middleAt(line: TextLine, u: number): number {
  const t = (u - line.length / 2) / (line.length / 2);
  const inside = Math.max(-1, Math.min(1, t));
  let value = 0;
  let slope = 0;
  for (let k = line.curve.length - 1; k >= 0; k--) {
    slope = slope * inside + value;
    value = value * inside + line.curve[k];
  }
  // Straight on past both ends, where the curve says nothing
  return value + (t - inside) * slope;
}

/** Turns the text map of the network, one probability per pixel, into lines of text. */
export function findTextLines(map: Float32Array, width: number, height: number): TextLine[] {
  const seen = new Uint8Array(map.length);
  const stack = new Int32Array(map.length);
  const blobs: { pixels: number[]; x0: number; y0: number; w: number; h: number }[] = [];
  for (let seed = 0; seed < map.length; seed++) {
    if (seen[seed] || map[seed] <= TEXT) continue;
    const pixels: number[] = [];
    let top = 0;
    stack[top++] = seed;
    seen[seed] = 1;
    let [x0, x1, y0, y1, sum] = [width, 0, height, 0, 0];
    while (top > 0) {
      const at = stack[--top];
      const x = at % width;
      const y = (at - x) / width;
      pixels.push(at);
      sum += map[at];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx;
          if (seen[next] || map[next] <= TEXT) continue;
          seen[next] = 1;
          stack[top++] = next;
        }
      }
    }
    const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
    if (pixels.length < 8 || Math.min(w, h) < 2 || sum / pixels.length < MIN_SCORE) continue;
    blobs.push({ pixels, x0, y0, w, h });
  }

  const heights = blobs.map((b) => Math.min(b.w, b.h)).sort((a, b) => a - b);
  const usual = heights[heights.length >> 1] ?? 0;
  return blobs.map(({ pixels, x0, y0, w, h }): TextLine => {
    // A single digit is also taller than wide, but no taller than the other lines
    const isVertical = h >= w * 1.5 && h > usual * 2.2;
    const length = isVertical ? h : w;
    const start = isVertical ? y0 : x0;
    const thickness = new Float64Array(length);
    const weighted = new Float64Array(length);
    for (const at of pixels) {
      const x = at % width;
      const y = (at - x) / width;
      const u = (isVertical ? y : x) - start;
      thickness[u]++;
      weighted[u] += isVertical ? x : y;
    }
    const sorted = [...thickness].filter((n) => n > 0).sort((a, b) => a - b);
    const core = sorted[Math.floor((sorted.length - 1) * 0.6)];
    const degree =
      length < core * 2.5 ? 0 : length < core * 8 ? 1 : length > core * 16 ? 3 : 2;
    const t: number[] = [];
    const middle: number[] = [];
    const weight: number[] = [];
    for (let u = 0; u < length; u++) {
      if (thickness[u] === 0) continue;
      t.push((u - length / 2) / (length / 2));
      middle.push(weighted[u] / thickness[u] + 0.5);
      // The ends of a line taper off and say less about its middle
      weight.push(Math.min(thickness[u], core));
    }
    return {
      isVertical,
      start,
      length,
      core,
      margin: (length * core * WIDEN) / (2 * (length + core)),
      curve: fitCurve(t, middle, weight, degree),
    };
  });
}

/** Relation between a strip, the text map and the page */
interface StripFrame {
  width: number;
  /** Place on the page, in pixels, of a point on the strip */
  toPage: (x: number, y: number) => { x: number; y: number };
  /** Page pixels per strip pixel */
  zoom: number;
}

function frameOf(line: TextLine, scaleX: number, scaleY: number): StripFrame {
  const half = line.core / 2 + line.margin;
  const total = line.length + line.margin * 2;
  const alongScale = line.isVertical ? scaleY : scaleX;
  const acrossScale = line.isVertical ? scaleX : scaleY;
  const zoom = (half * 2 * acrossScale) / STRIP_HEIGHT;
  const width = Math.max(16, Math.min(MAX_STRIP_WIDTH, Math.ceil((total * alongScale) / zoom)));
  return {
    width,
    zoom,
    toPage: (x, y) => {
      const u = -line.margin + (x * total) / width;
      const v = (y / STRIP_HEIGHT) * half * 2 - half;
      const along = (line.start + u) * alongScale;
      if (!line.isVertical) return { x: along, y: (middleAt(line, u) + v) * acrossScale };
      // Read from bottom to top, as the text on the side of a page usually is
      const back = line.length - u;
      return {
        x: (middleAt(line, back) + v) * acrossScale,
        y: (line.start + back) * alongScale,
      };
    },
  };
}

/** Cuts a line out of the page and pulls it straight. */
export function cutStrip(page: Pixels, line: TextLine, scaleX: number, scaleY: number): Strip {
  const { width, toPage, zoom } = frameOf(line, scaleX, scaleY);
  const channels = page.data.length / (page.width * page.height);
  const rgb = new Uint8Array(width * STRIP_HEIGHT * 3);
  // Several samples per pixel when the letters are made smaller, so that thin strokes survive
  const samples = Math.max(1, Math.min(4, Math.round(zoom)));
  const d = page.data;
  const maxX = page.width - 1;
  const maxY = page.height - 1;
  for (let sx = 0; sx < width; sx++) {
    for (let y = 0; y < STRIP_HEIGHT; y++) {
      let [r, g, b] = [0, 0, 0];
      for (let i = 0; i < samples; i++) {
        const from = toPage(sx + (i + 0.5) / samples, y);
        const to = toPage(sx + (i + 0.5) / samples, y + 1);
        for (let k = 0; k < samples; k++) {
          const f = (k + 0.5) / samples;
          const px = Math.max(0, Math.min(maxX, from.x + (to.x - from.x) * f - 0.5));
          const py = Math.max(0, Math.min(maxY, from.y + (to.y - from.y) * f - 0.5));
          const ix = Math.min(maxX - 1, Math.floor(px));
          const iy = Math.min(maxY - 1, Math.floor(py));
          const fx = px - ix;
          const fy = py - iy;
          const a = (iy * page.width + ix) * channels;
          const below = a + page.width * channels;
          const w00 = (1 - fx) * (1 - fy);
          const w10 = fx * (1 - fy);
          const w01 = (1 - fx) * fy;
          const w11 = fx * fy;
          r += d[a] * w00 + d[a + channels] * w10 + d[below] * w01 + d[below + channels] * w11;
          g += d[a + 1] * w00 + d[a + channels + 1] * w10 + d[below + 1] * w01 + d[below + channels + 1] * w11;
          b += d[a + 2] * w00 + d[a + channels + 2] * w10 + d[below + 2] * w01 + d[below + channels + 2] * w11;
        }
      }
      const n = samples * samples;
      const o = (y * width + sx) * 3;
      rgb[o] = r / n + 0.5;
      rgb[o + 1] = g / n + 0.5;
      rgb[o + 2] = b / n + 0.5;
    }
  }
  return { rgb, width };
}

/** The same strip upside down */
export function turnStrip({ rgb, width }: Strip): Strip {
  const out = new Uint8Array(rgb.length);
  for (let i = 0; i < rgb.length; i += 3) {
    const to = rgb.length - 3 - i;
    out[to] = rgb[i];
    out[to + 1] = rgb[i + 1];
    out[to + 2] = rgb[i + 2];
  }
  return { rgb: out, width };
}

/** What the network read in a strip: every character with the middle of its place in the strip */
export interface StripText {
  chars: { text: string; x: number; score: number }[];
  score: number;
}

/** Marks the ink of a strip, whether the text is darker or lighter than what is behind it. */
function findInk({ rgb, width }: Strip): Uint8Array {
  const lum = new Uint8Array(width * STRIP_HEIGHT);
  const counts = new Uint32Array(256);
  for (let i = 0; i < lum.length; i++) {
    lum[i] = (rgb[i * 3] * 77 + rgb[i * 3 + 1] * 150 + rgb[i * 3 + 2] * 29) >> 8;
    counts[lum[i]]++;
  }
  const quantile = (q: number) => {
    let v = 0;
    for (let n = counts[0]; n < lum.length * q; n += counts[++v]);
    return v;
  };
  const [dark, middle, light] = [quantile(0.03), quantile(0.5), quantile(0.97)];
  const isInverted = light - middle > middle - dark;
  const limit = isInverted ? middle + (light - middle) * 0.45 : middle - (middle - dark) * 0.45;
  const ink = new Uint8Array(lum.length);
  for (let i = 0; i < lum.length; i++) ink[i] = (isInverted ? lum[i] > limit : lum[i] < limit) ? 1 : 0;
  return ink;
}

/** Splits a line into words and places each word on the page, tight around its ink. */
export function placeWords(
  line: TextLine,
  strip: Strip,
  { chars }: StripText,
  scaleX: number,
  scaleY: number,
): LayoutWord[] {
  const { toPage, width } = frameOf(line, scaleX, scaleY);
  const ink = findInk(strip);
  // The outer rows can hold parts of the lines above and below
  const band = [STRIP_HEIGHT * 0.12, STRIP_HEIGHT * 0.88].map(Math.round);
  const inkAt = (x: number) => {
    for (let y = band[0]; y < band[1]; y++) if (ink[y * width + x]) return true;
    return false;
  };
  const hasInk = Array.from({ length: width }, (_, x) => inkAt(x));

  /** Widest empty strip between two characters */
  const gapBetween = (from: number, to: number) => {
    let best = { from: (from + to) / 2, to: (from + to) / 2 };
    let open = -1;
    const last = Math.min(width - 1, Math.floor(to));
    for (let x = Math.max(0, Math.ceil(from)); x <= last + 1; x++) {
      if (x <= last && !hasInk[x]) {
        if (open < 0) open = x;
      } else if (open >= 0) {
        if (x - open > best.to - best.from) best = { from: open, to: x };
        open = -1;
      }
    }
    return best;
  };

  const printed = chars.filter((c) => c.text.trim());
  if (printed.length === 0) return [];
  const gaps = printed.slice(1).map((c, i) => gapBetween(printed[i].x, c.x));
  const inner = gaps
    .filter((_, i) => chars.indexOf(printed[i + 1]) - chars.indexOf(printed[i]) === 1)
    .map((g) => g.to - g.from)
    .sort((a, b) => a - b);
  const usual = inner[inner.length >> 1] ?? 0;
  // A space that the network left out still shows as an empty place on the paper
  const wide = Math.max(STRIP_HEIGHT * 0.42, usual * 3);

  const words: LayoutWord[] = [];
  let first = 0;
  const reach = STRIP_HEIGHT;
  const outerLeft = (x: number) => {
    let edge = Math.round(x);
    for (let at = edge, blank = 0; at >= 0 && x - at < reach && blank < STRIP_HEIGHT * 0.2; at--) {
      if (hasInk[at]) [edge, blank] = [at, 0];
      else blank++;
    }
    return edge;
  };
  const outerRight = (x: number) => {
    let edge = Math.round(x);
    for (let at = edge, blank = 0; at < width && at - x < reach && blank < STRIP_HEIGHT * 0.2; at++) {
      if (hasInk[at]) [edge, blank] = [at, 0];
      else blank++;
    }
    return edge + 1;
  };
  for (let i = 0; i < printed.length; i++) {
    const isLast = i === printed.length - 1;
    const isSpace =
      !isLast && chars.indexOf(printed[i + 1]) - chars.indexOf(printed[i]) > 1;
    if (!isLast && !isSpace && gaps[i].to - gaps[i].from < wide) continue;
    const letters = printed.slice(first, i + 1);
    const x0 = Math.max(0, first === 0 ? outerLeft(printed[0].x) : gaps[first - 1].to);
    const x1 = Math.min(width, Math.max(x0 + 1, isLast ? outerRight(printed[i].x) : gaps[i].from));
    let [y0, y1] = [STRIP_HEIGHT, 0];
    for (let y = band[0] - 3; y < band[1] + 3; y++) {
      for (let x = x0; x < x1; x++) {
        if (!ink[y * width + x]) continue;
        if (y < y0) y0 = y;
        y1 = y + 1;
        break;
      }
    }
    if (y1 <= y0) [y0, y1] = [STRIP_HEIGHT * 0.25, STRIP_HEIGHT * 0.75];
    const corners = [toPage(x0, y0), toPage(x1, y0), toPage(x1, y1), toPage(x0, y1)];
    // On a sloping line the box is as high as the word itself, not as its slope
    const left = [(corners[0].x + corners[3].x) / 2, (corners[0].y + corners[3].y) / 2];
    const right = [(corners[1].x + corners[2].x) / 2, (corners[1].y + corners[2].y) / 2];
    const middle = (left[1] + right[1]) / 2;
    const tall = Math.abs(corners[3].y - corners[0].y) / 2;
    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    words.push({
      text: letters.map((c) => c.text).join(''),
      x0: Math.min(...xs),
      x1: Math.max(...xs),
      y0: line.isVertical ? Math.min(...ys) : middle - tall,
      y1: line.isVertical ? Math.max(...ys) : middle + tall,
      confidence: Math.round((letters.reduce((sum, c) => sum + c.score, 0) / letters.length) * 100),
    });
    first = i + 1;
  }
  return words;
}

/**
 * How far the text on curled paper runs above or below its place on flat paper, in page pixels. It is
 * known from the slopes of all lines together. Null when the page is flat.
 */
export type Bend = (x: number, y: number) => number;

const POWERS = [1, 2, 3].flatMap((i) => [0, 1, 2].map((j) => [i, j]));

export function findBend(
  lines: TextLine[],
  scaleX: number,
  scaleY: number,
  pageWidth: number,
  pageHeight: number,
): Bend | null {
  const long = lines.filter((l) => !l.isVertical && l.length > l.core * 6);
  if (long.length < 4) return null;
  const n = POWERS.length;
  const m = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
  const samples: { x: number; y: number; slope: number; weight: number }[] = [];
  for (const line of long) {
    const steps = Math.max(2, Math.min(12, Math.round(line.length / (line.core * 5))));
    for (let k = 0; k < steps; k++) {
      const u = ((k + 0.5) / steps) * line.length;
      const du = line.length / steps / 2;
      const rise = (middleAt(line, u + du) - middleAt(line, u - du)) * scaleY;
      samples.push({
        x: ((line.start + u) * scaleX * 2) / pageWidth - 1,
        y: (middleAt(line, u) * scaleY * 2) / pageHeight - 1,
        slope: (rise / (du * 2 * scaleX)) * (pageWidth / 2),
        weight: line.length / steps,
      });
    }
  }
  const slopeTerms = (x: number, y: number) => POWERS.map(([i, j]) => i * x ** (i - 1) * y ** j);
  const total = samples.reduce((sum, p) => sum + p.weight, 0);
  for (const p of samples) {
    const row = slopeTerms(p.x, p.y);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) m[r][c] += p.weight * row[r] * row[c];
      m[r][n] += p.weight * row[r] * p.slope;
    }
  }
  // Keeps the curve calm where a page has no text
  for (let r = 0; r < n; r++) m[r][r] += total * 0.004;
  for (let c = 0; c < n; c++) {
    for (let r = c + 1; r < n; r++) {
      const f = m[r][c] / m[c][c];
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  const factors = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let value = m[r][n];
    for (let c = r + 1; c < n; c++) value -= m[r][c] * factors[c];
    factors[r] = value / m[r][r];
  }

  const bend: Bend = (px, py) => {
    const x = Math.max(-1, Math.min(1, (px * 2) / pageWidth - 1));
    const y = Math.max(-1, Math.min(1, (py * 2) / pageHeight - 1));
    return POWERS.reduce((sum, [i, j], k) => sum + factors[k] * x ** i * y ** j, 0);
  };
  const height = long.map((l) => l.core * scaleY).sort((a, b) => a - b)[long.length >> 1];
  const bends = samples.map((p) => Math.abs(bend(((p.x + 1) * pageWidth) / 2, ((p.y + 1) * pageHeight) / 2)));
  const isFlat = Math.max(...bends) < height * 0.35;
  // Lines that disagree with each other, as on a crumpled page, are better left alone
  const before = samples.reduce((sum, p) => sum + p.weight * p.slope ** 2, 0);
  const after = samples.reduce((sum, p) => {
    const row = slopeTerms(p.x, p.y);
    const fitted = row.reduce((v, term, k) => v + term * factors[k], 0);
    return sum + p.weight * (p.slope - fitted) ** 2;
  }, 0);
  return isFlat || after > before * 0.5 ? null : bend;
}

/** Copies the page with every column of pixels moved so that its lines run straight. */
export function flattenCanvas(source: HTMLCanvasElement, bend: Bend): HTMLCanvasElement {
  const { width, height } = source;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const from = source.getContext('2d', { willReadFrequently: true });
  const to = out.getContext('2d', { willReadFrequently: true });
  if (!from || !to) return source;
  const old = from.getImageData(0, 0, width, height).data;
  const image = to.createImageData(width, height);
  const d = image.data;
  const STEP = 16;
  for (let x = 0; x < width; x++) {
    for (let top = 0; top < height; top += STEP) {
      const first = bend(x, top);
      const change = (bend(x, top + STEP) - first) / STEP;
      for (let y = top; y < Math.min(height, top + STEP); y++) {
        const at = Math.max(0, Math.min(height - 1.001, y + first + change * (y - top)));
        const row = Math.floor(at);
        const part = at - row;
        const a = (row * width + x) * 4;
        const b = a + width * 4;
        const o = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) d[o + c] = old[a + c] * (1 - part) + old[b + c] * part;
        d[o + 3] = 255;
      }
    }
  }
  to.putImageData(image, 0, 0);
  return out;
}

/** Moves words to where they are on the flattened page. */
export function flattenWords(words: LayoutWord[], bend: Bend): LayoutWord[] {
  return words.map((w) => {
    const shift = bend((w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2);
    return { ...w, y0: w.y0 - shift, y1: w.y1 - shift };
  });
}
