import type { DocumentQuad, Point2D } from '../types/ocr';
import { cutRegion } from './neuralDocumentDetector';
import { solveInverseHomography, warpPerspectiveCanvas } from './perspectiveCorrection';

/**
 * Straightens a page by its own print: lines of text should run level and the upright strokes of letters and
 * tables should stand upright. This works when the edges of the paper are not in the photo.
 *
 * The angle is measured in a few bands down the page (text lines) and across the page (upright strokes).
 * Bands that disagree in a regular way mean the photo was taken at an angle, so the correction is a
 * perspective one and not only a rotation.
 */

const DEGREE = Math.PI / 180;
const MAX_ANGLE = 20;

interface Ink {
  w: number;
  h: number;
  x: Float32Array;
  y: Float32Array;
}

/** Tilt of the page along one direction: `at` degrees in the middle, `change` more from one end to the other */
interface Tilt {
  at: number;
  change: number;
  /** Number of bands that agree, and how clearly they show the angle */
  bands: number;
  clarity: number;
}

type Slant = Pick<Tilt, 'at' | 'change'>;

/** Pixels clearly darker than the paper around them */
function collectInk(canvas: HTMLCanvasElement): Ink | null {
  const { width: w, height: h } = canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const d = ctx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      lum[p] = 0.299 * d[p * 4] + 0.587 * d[p * 4 + 1] + 0.114 * d[p * 4 + 2];
      row += lum[p];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  const radius = 12;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 3; y < h - 3; y++) {
    for (let x = 3; x < w - 3; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w, x + radius + 1);
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h, y + radius + 1);
      const total =
        sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0];
      const around = total / ((x1 - x0) * (y1 - y0));
      if (around > 40 && lum[y * w + x] < around * 0.82) {
        xs.push(x);
        ys.push(y);
      }
    }
  }
  return { w, h, x: Float32Array.from(xs), y: Float32Array.from(ys) };
}

interface BandAngle {
  /** Middle of the band, 0..1 across the bands */
  position: number;
  angle: number;
  /** How far the best angle stands out from the others */
  clarity: number;
}

/**
 * Angle at which the ink of a band falls into the sharpest rows. `along` holds the coordinate in the reading
 * direction and `across` the other one. The band is cut into pieces so that short strokes count as well.
 */
function measureBand(
  along: Float32Array,
  across: Float32Array,
  picked: Int32Array,
  center: number,
  pieceSize: number,
  acrossSize: number,
): { angle: number; clarity: number } | null {
  if (picked.length < 400) return null;
  const step = Math.max(1, Math.floor(picked.length / 5000));
  const pieces = Math.ceil((2 * center) / pieceSize) + 1;
  const width = Math.ceil(acrossSize * 1.8);
  const bins = new Float32Array(pieces * width);
  const score = (deg: number) => {
    const slope = Math.tan(deg * DEGREE);
    bins.fill(0);
    for (let k = 0; k < picked.length; k += step) {
      const i = picked[k];
      const piece = Math.floor(along[i] / pieceSize);
      // Ink sits on whole pixels, which favours an angle of exactly zero unless the points are spread a little
      const spread = ((i * 0.618034) % 1) - 0.5;
      const pos = across[i] + spread - (along[i] - center) * slope + acrossSize * 0.4;
      const cell = Math.floor(pos);
      if (cell < 0 || cell >= width - 1) continue;
      const part = pos - cell;
      bins[piece * width + cell] += 1 - part;
      bins[piece * width + cell + 1] += part;
    }
    let sum = 0;
    for (let i = 2; i < bins.length; i++) {
      const diff = bins[i] - bins[i - 2];
      sum += diff * diff;
    }
    return sum;
  };
  const coarse: { deg: number; s: number }[] = [];
  for (let deg = -MAX_ANGLE; deg <= MAX_ANGLE; deg += 1) coarse.push({ deg, s: score(deg) });
  const best = coarse.reduce((a, b) => (b.s > a.s ? b : a));
  if (Math.abs(best.deg) > MAX_ANGLE - 1) return null;
  const typical = coarse.map((c) => c.s).sort((a, b) => a - b)[coarse.length >> 1];
  let angle = best.deg;
  let top = best.s;
  for (const step of [0.5, 0.25, 0.12]) {
    for (const deg of [angle - step, angle + step]) {
      const s = score(deg);
      if (s > top) {
        top = s;
        angle = deg;
      }
    }
  }
  return { angle, clarity: top / Math.max(1, typical) };
}

/**
 * How sharply the print falls into level rows and upright columns. Only comparable between two pictures of the same page.
 * Returns null when there is too little print to tell.
 */
export function measureLevelness(page: HTMLCanvasElement): number | null {
  const ink = collectInk(cutRegion(page, { x0: 0, y0: 0, x1: 1, y1: 1 }, 1000));
  if (!ink || ink.x.length < 1500) return null;
  const sharpness = (along: Float32Array, across: Float32Array, alongSize: number, acrossSize: number, parts: number) => {
    const bins = new Float32Array(parts * acrossSize);
    for (let i = 0; i < along.length; i++) {
      bins[Math.floor((along[i] / alongSize) * parts) * acrossSize + across[i]]++;
    }
    let sum = 0;
    for (let i = 2; i < bins.length; i++) sum += (bins[i] - bins[i - 2]) ** 2;
    return sum / along.length;
  };
  return sharpness(ink.x, ink.y, ink.w, ink.h, 2) + sharpness(ink.y, ink.x, ink.h, ink.w, 3);
}

function measureTilt(ink: Ink, direction: 'lines' | 'strokes'): Tilt | null {
  const lines = direction === 'lines';
  const along = lines ? ink.x : ink.y;
  const across = lines ? ink.y : ink.x;
  const alongSize = lines ? ink.w : ink.h;
  const acrossSize = lines ? ink.h : ink.w;
  const pieceSize = lines ? alongSize / 2 : alongSize / 14;
  const minClarity = lines ? 1.5 : 1.3;
  const bands: BandAngle[] = [];
  const count = 5;
  for (let b = 0; b < count; b++) {
    const position = (b + 0.5) / count;
    const from = (position - 0.13) * acrossSize;
    const to = (position + 0.13) * acrossSize;
    const picked: number[] = [];
    for (let i = 0; i < along.length; i++) if (across[i] >= from && across[i] < to) picked.push(i);
    const found = measureBand(along, across, Int32Array.from(picked), alongSize / 2, pieceSize, acrossSize);
    if (found && found.clarity > minClarity) bands.push({ position, ...found });
  }
  if (bands.length < 2) return null;

  // Line through the band angles that most bands agree with
  const tolerance = lines ? 0.6 : 0.9;
  let agreed: BandAngle[] = [];
  for (const a of bands) {
    for (const b of bands) {
      const change = a === b ? 0 : (b.angle - a.angle) / (b.position - a.position);
      if (Math.abs(change) > 16) continue;
      const near = bands.filter(
        (o) => Math.abs(o.angle - a.angle - change * (o.position - a.position)) < tolerance,
      );
      if (near.length > agreed.length) agreed = near;
    }
  }
  if (agreed.length < Math.max(2, Math.ceil(bands.length * 0.6))) return null;
  const n = agreed.length;
  const mp = agreed.reduce((s, o) => s + o.position, 0) / n;
  const ma = agreed.reduce((s, o) => s + o.angle, 0) / n;
  const spread = agreed.reduce((s, o) => s + (o.position - mp) ** 2, 0);
  const change =
    n >= 3 ? agreed.reduce((s, o) => s + (o.position - mp) * (o.angle - ma), 0) / Math.max(1e-6, spread) : 0;
  const clarity = agreed.map((o) => o.clarity).sort((a, b) => a - b)[n >> 1];
  return { at: ma + change * (0.5 - mp), change, bands: n, clarity };
}

const apply = (m: number[], p: Point2D): Point2D => {
  const z = m[6] * p.x + m[7] * p.y + m[8];
  return { x: (m[0] * p.x + m[1] * p.y + m[2]) / z, y: (m[3] * p.x + m[4] * p.y + m[5]) / z };
};

/**
 * Outline that follows the print, on a page of w by h pixels. With `keepAll` the sides are moved outwards
 * until the whole page is inside, otherwise they turn around their middle.
 */
function levelOutline(w: number, h: number, lines: Slant, strokes: Slant | null, keepAll: boolean): Point2D[] | null {
  // Without a reading of the upright strokes the page is only rotated
  const upright = strokes ?? { at: -lines.at, change: 0 };
  const side = (deg: number, middle: Point2D, vertical: boolean, outward: number) => {
    const slope = Math.tan(deg * DEGREE);
    // Normal form a * x + b * y = c
    const [a, b] = vertical ? [1, -slope] : [-slope, 1];
    let c = a * middle.x + b * middle.y;
    if (keepAll) {
      const all = [0, a * w, b * h, a * w + b * h];
      c = outward > 0 ? Math.max(...all) : Math.min(...all);
    }
    return { a, b, c };
  };
  const top = side(lines.at - lines.change / 2, { x: w / 2, y: 0 }, false, -1);
  const bottom = side(lines.at + lines.change / 2, { x: w / 2, y: h }, false, 1);
  const left = side(upright.at - upright.change / 2, { x: 0, y: h / 2 }, true, -1);
  const right = side(upright.at + upright.change / 2, { x: w, y: h / 2 }, true, 1);
  const cross = (p: typeof top, q: typeof top) => {
    const det = p.a * q.b - q.a * p.b;
    if (Math.abs(det) < 0.3) return null;
    return { x: (p.c * q.b - q.c * p.b) / det, y: (p.a * q.c - q.a * p.c) / det };
  };
  const q = [cross(top, left), cross(top, right), cross(bottom, right), cross(bottom, left)];
  return q.every((p): p is Point2D => p !== null) ? q : null;
}

const size = (t: Slant) => Math.abs(t.at) + Math.abs(t.change) / 2;

const ROUNDS = 3;

/**
 * Returns the corners turned so that the print is level. Corners may end up outside the photo.
 * @param onPaper the corners are the edges of the paper, so only a small correction is believable
 */
export function straightenQuad(photo: HTMLCanvasElement, quad: DocumentQuad, onPaper: boolean): DocumentQuad {
  const small = cutRegion(photo, { x0: 0, y0: 0, x1: 1, y1: 1 }, onPaper ? 1200 : 900);
  let current = quad;
  for (let round = 0; round < ROUNDS; round++) {
    const page = warpPerspectiveCanvas(small, current);
    // Print on a small page is too coarse to measure
    if (onPaper && Math.max(page.width, page.height) < 560) break;
    const ink = collectInk(page);
    if (!ink || ink.x.length < 1500) break;
    const lines = measureTilt(ink, 'lines');
    if (!lines || lines.bands < 3 || lines.clarity < 4) break;
    if (onPaper && size(lines) > 6) break;
    // The strokes can only be read once the lines are nearly level
    const strokes = !onPaper && size(lines) < 3 ? measureTilt(ink, 'strokes') : null;
    const clear = strokes && strokes.bands >= 4 && strokes.clarity > 1.7 && Math.abs(strokes.change) < 14;
    const level: Slant = { at: lines.at, change: Math.abs(lines.change) < 1 ? 0 : lines.change };
    const upright: Slant | null = clear
      ? { at: strokes.at, change: Math.abs(strokes.change) < 1.5 ? 0 : strokes.change }
      : null;
    const off = Math.max(size(level), !onPaper && upright ? size(upright) : 0);
    if (off < (onPaper ? 0.7 : 0.4)) break;
    // The long sides of the paper are the best measure of upright there is, so they stay where they are
    const sides = onPaper ? { at: 0, change: 0 } : upright;
    const outline = levelOutline(page.width, page.height, level, sides, !onPaper && round === 0);
    if (!outline) break;
    const toPhoto = solveInverseHomography(current, page.width, page.height);
    current = outline.map((p) => apply(toPhoto, p)) as DocumentQuad;
  }
  return current;
}
