import type { DocumentQuad, Point2D } from '../types/ocr';

/**
 * Fits the four sides of a sheet of paper to the edges that are really in the photo.
 *
 * The neural detector finds the sheet but is only accurate to a few percent, and it guesses when the sheet
 * runs out of the frame. Here its corners are only a starting point: straight edges are collected from the
 * photo, combined into quads, and a quad is accepted only when every side is backed by an edge with a
 * different surface on its two sides. All coordinates are pixels, because angles measured in 0..1
 * coordinates are wrong for photos that are not square.
 */

interface Line {
  /** Unit normal and offset: nx * x + ny * y = d */
  nx: number;
  ny: number;
  d: number;
  /** Index of the frame side (top, right, bottom, left), or -1 for an edge seen in the photo */
  frame: number;
  /** Position along the line of the first support sample */
  start: number;
  /** Prefix sum of supported samples, one sample every STEP pixels */
  support: Uint16Array;
}

export interface PaperFit {
  quad: DocumentQuad;
  /** 0.5..1, how sure the choice of this outline is */
  confidence: number;
}

const STEP = 2;
const ANGLES = 180;
const FRAME_SUPPORT = 0.62;

interface EdgeField {
  w: number;
  h: number;
  /** Blurred colour, three floats per pixel */
  color: Float32Array;
  mag: Float32Array;
  gx: Float32Array;
  gy: Float32Array;
}

function boxBlur(src: Float32Array, w: number, h: number, channels: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = (y * w + Math.max(0, x - 1)) * channels;
      const m = (y * w + x) * channels;
      const r = (y * w + Math.min(w - 1, x + 1)) * channels;
      for (let c = 0; c < channels; c++) tmp[m + c] = (src[l + c] + 2 * src[m + c] + src[r + c]) / 4;
    }
  }
  for (let y = 0; y < h; y++) {
    const up = Math.max(0, y - 1) * w * channels;
    const mid = y * w * channels;
    const down = Math.min(h - 1, y + 1) * w * channels;
    for (let i = 0; i < w * channels; i++) out[mid + i] = (tmp[up + i] + 2 * tmp[mid + i] + tmp[down + i]) / 4;
  }
  return out;
}

/** Running max (sign 1) or min (sign -1) in both directions */
function extremeFilter(src: Float32Array, w: number, h: number, radius: number, sign: 1 | -1): Float32Array {
  const pass = (input: Float32Array, stride: number, count: number, otherStride: number, other: number) => {
    const out = new Float32Array(input.length);
    for (let o = 0; o < other; o++) {
      const base = o * otherStride;
      for (let k = 0; k < count; k++) {
        let best = -Infinity;
        const from = Math.max(0, k - radius);
        const to = Math.min(count - 1, k + radius);
        for (let j = from; j <= to; j++) {
          const v = input[base + j * stride] * sign;
          if (v > best) best = v;
        }
        out[base + k * stride] = best * sign;
      }
    }
    return out;
  };
  return pass(pass(src, 1, w, w, h), w, h, 1, w);
}

/** Per-pixel edge strength. With `eraseText`, thin dark marks on lighter paper are filled in first. */
function buildEdgeField(rgba: Uint8ClampedArray, w: number, h: number, eraseText: boolean): EdgeField {
  const total = w * h;
  let color = new Float32Array(total * 3);
  if (eraseText) {
    const radius = Math.max(2, Math.round(Math.max(w, h) * 0.008));
    for (let c = 0; c < 3; c++) {
      const plane = new Float32Array(total);
      for (let p = 0; p < total; p++) plane[p] = rgba[p * 4 + c];
      const closed = extremeFilter(extremeFilter(plane, w, h, radius, 1), w, h, radius, -1);
      for (let p = 0; p < total; p++) color[p * 3 + c] = closed[p];
    }
  } else {
    for (let p = 0; p < total; p++) {
      color[p * 3] = rgba[p * 4];
      color[p * 3 + 1] = rgba[p * 4 + 1];
      color[p * 3 + 2] = rgba[p * 4 + 2];
    }
  }
  color = boxBlur(color, w, h, 3) as Float32Array<ArrayBuffer>;

  const mag = new Float32Array(total);
  const gx = new Float32Array(total);
  const gy = new Float32Array(total);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      for (let c = 0; c < 3; c++) {
        const at = (q: number) => color[q * 3 + c];
        const dx =
          (at(p - w + 1) + 2 * at(p + 1) + at(p + w + 1) - at(p - w - 1) - 2 * at(p - 1) - at(p + w - 1)) / 8;
        const dy =
          (at(p + w - 1) + 2 * at(p + w) + at(p + w + 1) - at(p - w - 1) - 2 * at(p - w) - at(p - w + 1)) / 8;
        const m = Math.hypot(dx, dy);
        if (m > mag[p]) {
          mag[p] = m;
          gx[p] = dx / m;
          gy[p] = dy / m;
        }
      }
    }
  }
  return { w, h, color, mag, gx, gy };
}

const MIN_EDGE = 1.6;

/** Straight edges by a Hough transform in which each pixel only votes for its own gradient direction */
function findLines(field: EdgeField, limit: number): { nx: number; ny: number; d: number }[] {
  const { w, h, mag, gx, gy } = field;
  const diag = Math.ceil(Math.hypot(w, h));
  const width = 2 * diag + 1;
  const votes = new Float32Array(ANGLES * width);
  const cos = new Float32Array(ANGLES);
  const sin = new Float32Array(ANGLES);
  for (let a = 0; a < ANGLES; a++) {
    cos[a] = Math.cos((a * Math.PI) / ANGLES);
    sin[a] = Math.sin((a * Math.PI) / ANGLES);
  }
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const p = y * w + x;
      const m = mag[p];
      if (m < MIN_EDGE) continue;
      // Keep only the ridge of each edge
      const sx = Math.round(gx[p]);
      const sy = Math.round(gy[p]);
      if (mag[p + sy * w + sx] > m || mag[p - sy * w - sx] > m) continue;
      const angle = ((Math.atan2(gy[p], gx[p]) * ANGLES) / Math.PI + ANGLES) % ANGLES;
      const weight = Math.min(1, 0.35 + m / 16);
      for (let k = -4; k <= 4; k++) {
        const a = (Math.round(angle) + k + ANGLES) % ANGLES;
        votes[a * width + Math.round(x * cos[a] + y * sin[a]) + diag] += weight;
      }
    }
  }

  const lines: { nx: number; ny: number; d: number }[] = [];
  const minVotes = Math.min(w, h) * 0.09;
  while (lines.length < limit) {
    let best = minVotes;
    let at = -1;
    for (let i = 1; i < votes.length - 1; i++) {
      const v = votes[i] + 0.5 * (votes[i - 1] + votes[i + 1]);
      if (v > best) {
        best = v;
        at = i;
      }
    }
    if (at < 0) break;
    const a = Math.floor(at / width);
    const r = (at % width) - diag;
    lines.push({ nx: cos[a], ny: sin[a], d: r });
    // Clear the neighbourhood so the next line is a different edge
    for (let k = -4; k <= 4; k++) {
      let aa = a + k;
      let rr = r;
      if (aa < 0 || aa >= ANGLES) {
        aa = (aa + ANGLES) % ANGLES;
        rr = -r;
      }
      for (let q = Math.max(0, rr + diag - 3); q <= Math.min(width - 1, rr + diag + 3); q++) {
        votes[aa * width + q] = 0;
      }
    }
  }
  return lines;
}

/** Distance from the line to the strongest matching edge pixel within `reach`, or null */
function edgeOffset(fields: EdgeField[], line: { nx: number; ny: number; d: number }, x: number, y: number, reach: number): number | null {
  let best = 0;
  let offset: number | null = null;
  for (const f of fields) {
    for (let s = -reach; s <= reach; s++) {
      const px = Math.round(x + line.nx * s);
      const py = Math.round(y + line.ny * s);
      if (px < 1 || py < 1 || px >= f.w - 1 || py >= f.h - 1) continue;
      const p = py * f.w + px;
      const m = f.mag[p];
      if (m < MIN_EDGE || Math.abs(f.gx[p] * line.nx + f.gy[p] * line.ny) < 0.9) continue;
      const strength = Math.min(m, 24) * (1 - (0.3 * Math.abs(s)) / (reach + 1));
      if (strength > best) {
        best = strength;
        offset = (px - x) * line.nx + (py - y) * line.ny;
      }
    }
  }
  return offset;
}

/** Part of an infinite line that is inside the photo, as positions along its direction (-ny, nx) */
function insideRange(line: { nx: number; ny: number; d: number }, w: number, h: number): [number, number] | null {
  let from = -Infinity;
  let to = Infinity;
  const clip = (origin: number, dir: number, max: number) => {
    if (Math.abs(dir) < 1e-9) {
      if (origin < -0.5 || origin > max + 0.5) to = -Infinity;
      return;
    }
    const a = (0 - origin) / dir;
    const b = (max - origin) / dir;
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  };
  clip(line.nx * line.d, -line.ny, w - 1);
  clip(line.ny * line.d, line.nx, h - 1);
  return to - from > 8 ? [from, to] : null;
}

function buildLine(
  fields: EdgeField[],
  raw: { nx: number; ny: number; d: number },
  segment?: [number, number],
): Line | null {
  const { w, h } = fields[0];
  let line = raw;
  // Least-squares fit to the edge pixels next to the line, first loosely and then tightly
  for (const reach of [3, 2, 2]) {
    const range = segment ?? insideRange(line, w, h);
    if (!range) return null;
    let n = 0;
    let st = 0;
    let so = 0;
    let stt = 0;
    let sto = 0;
    for (let t = range[0]; t <= range[1]; t += STEP) {
      const off = edgeOffset(fields, line, line.nx * line.d - line.ny * t, line.ny * line.d + line.nx * t, reach);
      if (off === null) continue;
      n++;
      st += t;
      so += off;
      stt += t * t;
      sto += t * off;
    }
    if (n < 8) break;
    const den = n * stt - st * st;
    const slope = den > 1e-6 ? (n * sto - st * so) / den : 0;
    if (Math.abs(slope) > 0.06) break;
    const shift = (so - slope * st) / n;
    // The offset grows by `slope` along the direction, which is a small rotation of the normal
    const nx = line.nx + slope * line.ny;
    const ny = line.ny - slope * line.nx;
    const norm = Math.hypot(nx, ny);
    line = { nx: nx / norm, ny: ny / norm, d: (line.d + shift) / norm };
  }

  const range = insideRange(line, w, h);
  if (!range) return null;
  const count = Math.floor((range[1] - range[0]) / STEP) + 1;
  const support = new Uint16Array(count + 1);
  for (let k = 0; k < count; k++) {
    const t = range[0] + k * STEP;
    const off = edgeOffset(fields, line, line.nx * line.d - line.ny * t, line.ny * line.d + line.nx * t, 1);
    support[k + 1] = support[k] + (off === null ? 0 : 1);
  }
  return { ...line, frame: -1, start: range[0], support };
}

function coverage(line: Line, a: Point2D, b: Point2D): number {
  if (line.frame >= 0) return FRAME_SUPPORT;
  const ta = -a.x * line.ny + a.y * line.nx;
  const tb = -b.x * line.ny + b.y * line.nx;
  const max = line.support.length - 1;
  const i = Math.max(0, Math.min(max, Math.round((Math.min(ta, tb) - line.start) / STEP)));
  const j = Math.max(0, Math.min(max, Math.round((Math.max(ta, tb) - line.start) / STEP)));
  return j - i < 5 ? 0 : (line.support[j] - line.support[i]) / (j - i);
}

function intersect(a: Line, b: Line): Point2D | null {
  const det = a.nx * b.ny - b.nx * a.ny;
  if (Math.abs(det) < 0.2) return null;
  return { x: (a.d * b.ny - b.d * a.ny) / det, y: (a.nx * b.d - b.nx * a.d) / det };
}

function polygonArea(poly: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/** Intersection of two convex polygons that are both clockwise on screen */
function clipConvex(subject: Point2D[], clip: Point2D[]): Point2D[] {
  let out = subject;
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const side = (p: Point2D) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const next: Point2D[] = [];
    for (let k = 0; k < out.length; k++) {
      const p = out[k];
      const q = out[(k + 1) % out.length];
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) next.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        next.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    }
    out = next;
  }
  return out;
}

function overlap(a: Point2D[], b: Point2D[]): number {
  const both = clipConvex(a, b);
  const inter = both.length > 2 ? Math.abs(polygonArea(both)) : 0;
  return inter / Math.max(1, Math.abs(polygonArea(a)) + Math.abs(polygonArea(b)) - inter);
}

/** Corner angles and side ratios that a flat rectangular sheet can have in a photo */
function isPlausibleSheet(q: Point2D[], w: number, h: number): boolean {
  const side: number[] = [];
  for (let i = 0; i < 4; i++) {
    const p = q[(i + 3) % 4];
    const c = q[i];
    const n = q[(i + 1) % 4];
    const ax = p.x - c.x;
    const ay = p.y - c.y;
    const bx = n.x - c.x;
    const by = n.y - c.y;
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (lb < Math.min(w, h) * 0.08) return false;
    if (bx * ay - by * ax <= 0) return false;
    const cosine = (ax * bx + ay * by) / (la * lb);
    if (Math.abs(cosine) > 0.62) return false;
    side.push(lb);
  }
  return (
    Math.min(side[0], side[2]) / Math.max(side[0], side[2]) > 0.45 &&
    Math.min(side[1], side[3]) / Math.max(side[1], side[3]) > 0.45
  );
}

interface SideStep {
  /** Median colour step between the surfaces inside and outside the outline */
  contrast: number;
  /** Share of the side where the step goes the same way as the median step */
  steady: number;
  /** The same for the better half of the side, because fingers often cover part of an edge */
  steadyHalf: number;
}

function measureSide(field: EdgeField, q: Point2D[], side: number): SideStep {
  const { w, h, color } = field;
  const a = q[side];
  const b = q[(side + 1) % 4];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  // Corners run clockwise, so this normal points out of the sheet
  const nx = (b.y - a.y) / len;
  const ny = -(b.x - a.x) / len;
  const steps: number[][] = [[], [], []];
  for (let t = 0.04; t <= 0.96; t += 0.02) {
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const sum = [0, 0, 0];
    let n = 0;
    for (let off = 3; off <= 6; off++) {
      const ox = Math.round(x + nx * off);
      const oy = Math.round(y + ny * off);
      const ix = Math.round(x - nx * off);
      const iy = Math.round(y - ny * off);
      if (ox < 0 || oy < 0 || ox >= w || oy >= h || ix < 0 || iy < 0 || ix >= w || iy >= h) continue;
      for (let c = 0; c < 3; c++) sum[c] += color[(iy * w + ix) * 3 + c] - color[(oy * w + ox) * 3 + c];
      n++;
    }
    if (n) for (let c = 0; c < 3; c++) steps[c].push(sum[c] / n);
  }
  const count = steps[0].length;
  if (count < 10) return { contrast: 0, steady: 0, steadyHalf: 0 };
  const median = steps.map((s) => [...s].sort((m, n) => m - n)[count >> 1]);
  const size = median.reduce((s, v) => s + v * v, 0);
  const half = count >> 1;
  let agree = 0;
  let agreeFirst = 0;
  for (let k = 0; k < count; k++) {
    const dot = steps[0][k] * median[0] + steps[1][k] * median[1] + steps[2][k] * median[2];
    if (dot > 0.4 * size) agree++;
    if (k === half - 1) agreeFirst = agree;
  }
  if (size === 0) return { contrast: 0, steady: 0, steadyHalf: 0 };
  return {
    contrast: Math.max(...median.map(Math.abs)),
    steady: agree / count,
    steadyHalf: Math.max(agreeFirst / half, (agree - agreeFirst) / (count - half)),
  };
}

/** How much the edges run on past the corners. The outline of a sheet stops there, a table or a desk does not. */
function overrun(sides: Line[], q: Point2D[]): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < 4; i++) {
    if (sides[i].frame >= 0) continue;
    const a = q[i];
    const b = q[(i + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    for (const [p, dir] of [[a, -1], [b, 1]] as const) {
      const from = { x: p.x + ux * dir * 5, y: p.y + uy * dir * 5 };
      const to = { x: p.x + ux * dir * 29, y: p.y + uy * dir * 29 };
      sum += coverage(sides[i], from, to);
      n++;
    }
  }
  return n ? sum / n : 0;
}

interface Candidate {
  corners: Point2D[];
  sides: Line[];
  coverage: number[];
  agreement: number;
}

/**
 * Weights of the measurements in `rate`, from logistic fits on about 2500 labelled photos: SmartDoc 2015 phone
 * photos, and documents, receipts and cards pasted on photos of desks and held up in front of people. The first set picks the best outline
 * of a photo, the second decides whether that outline is good enough to crop. Refit both when a measurement
 * changes.
 */
const CHOICE_WEIGHTS = [
  5.464, 12.064, 8.972, 14.227, 1.105, 0.329, -0.347, 4.824, 3.177, 8.202, -9.449, 0.555,
  3.107, 3.641, 3.886, -1.144, -2.46, 0.474,
];
const ACCEPT_WEIGHTS = [
  2.243, 6.854, 5.284, 6.903, 0.725, 0.298, 0.24, -0.972, -0.257, 3.169, -0.121, 1.802,
  4.706, 5.554, 3.104, -1.704, -0.073, 1.193,
];
const ACCEPT_BIAS = -26.104;
/** Higher crops fewer photos and makes fewer wrong crops */
const ACCEPT_LEVEL = 1.05;

/** What is known about a candidate outline, in the order of the weights */
export interface RatedOutline {
  corners: Point2D[];
  features: number[];
  frameSides: number;
}

const byValue = (a: number, b: number) => a - b;
const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;

function rate(field: EdgeField, c: Candidate): RatedOutline {
  const steps = c.sides.map((s, i) =>
    s.frame >= 0 ? { contrast: 10, steady: 0.7, steadyHalf: 0.7 } : measureSide(field, c.corners, i),
  );
  const contrast = steps.map((s) => s.contrast).sort(byValue);
  const steady = steps.map((s) => s.steady).sort(byValue);
  const cover = [...c.coverage].sort(byValue);
  const coverHalf = c.sides.map((s, i) => {
    const a = c.corners[i];
    const b = c.corners[(i + 1) % 4];
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return Math.max(coverage(s, a, middle), coverage(s, middle, b));
  });
  const steadyHalf = steps.map((s) => s.steadyHalf);
  const level = (v: number) => Math.log1p(Math.min(v, 30));
  const frameSides = c.sides.filter((s) => s.frame >= 0).length;
  return {
    corners: c.corners,
    frameSides,
    features: [
      cover[0],
      cover[1],
      mean(cover),
      c.agreement,
      level(contrast[0]),
      level(contrast[1]),
      level(mean(contrast)),
      steady[0],
      steady[1],
      mean(steady),
      overrun(c.sides, c.corners),
      frameSides === 1 ? 1 : 0,
      frameSides === 2 ? 1 : 0,
      frameSides >= 3 ? 1 : 0,
      Math.min(...coverHalf),
      mean(coverHalf),
      Math.min(...steadyHalf),
      mean(steadyHalf),
    ],
  };
}

/**
 * Lists the outlines that could be the sheet, with the measurements used to choose between them.
 * @param priors corner guesses in 0..1 coordinates
 */
export function ratePaperOutlines(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  priors: DocumentQuad[],
): RatedOutline[] {
  const fields = [buildEdgeField(rgba, w, h, true), buildEdgeField(rgba, w, h, false)];
  const guesses = priors.map((q) => q.map((p) => ({ x: p.x * (w - 1), y: p.y * (h - 1) })));

  const lines: Line[] = [];
  const add = (line: Line | null) => {
    if (!line) return;
    const range = insideRange(line, w, h);
    if (!range) return;
    // Two lines are the same edge when they are within 1.5 px of each other across the photo
    const same = lines.some((o) =>
      range.every((t) => {
        const x = line.nx * line.d - line.ny * t;
        const y = line.ny * line.d + line.nx * t;
        return Math.abs(o.nx * x + o.ny * y - o.d) < 1.5;
      }),
    );
    if (!same) lines.push(line);
  };
  for (const g of guesses) {
    for (let i = 0; i < 4; i++) {
      const a = g[i];
      const b = g[(i + 1) % 4];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 10) continue;
      const nx = (b.y - a.y) / len;
      const ny = -(b.x - a.x) / len;
      const line = { nx, ny, d: nx * a.x + ny * a.y };
      const ta = -a.x * ny + a.y * nx;
      const tb = -b.x * ny + b.y * nx;
      add(buildLine(fields, line, [Math.min(ta, tb), Math.max(ta, tb)]));
    }
  }
  for (const l of findLines(fields[0], 26)) add(buildLine(fields, l));
  for (const l of findLines(fields[1], 14)) add(buildLine(fields, l));

  const none = new Uint16Array(1);
  const frameLines: Line[] = [
    { nx: 0, ny: 1, d: 0, frame: 0, start: 0, support: none },
    { nx: 1, ny: 0, d: w - 1, frame: 1, start: 0, support: none },
    { nx: 0, ny: 1, d: h - 1, frame: 2, start: 0, support: none },
    { nx: 1, ny: 0, d: 0, frame: 3, start: 0, support: none },
  ];

  const found: (Candidate & { score: number })[] = [];
  const seen = new Set<string>();
  const slack = 2.5;
  for (const g of guesses) {
    const cx = mean(g.map((p) => p.x));
    const cy = mean(g.map((p) => p.y));
    // Lines that can be the top, right, bottom and left side of this guess
    const [tops, rights, bottoms, lefts] = [0, 1, 2, 3].map((i) => {
      const a = g[i];
      const b = g[(i + 1) % 4];
      const len = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
      const nx = (b.y - a.y) / len;
      const ny = -(b.x - a.x) / len;
      return [...lines, ...frameLines].filter((l) => {
        const dot = l.nx * nx + l.ny * ny;
        if (Math.abs(dot) < 0.82) return false;
        const outward = (l.d - l.nx * cx - l.ny * cy) * Math.sign(dot);
        return outward > Math.min(w, h) * 0.04;
      });
    });
    const inFrame = (p: Point2D | null): p is Point2D =>
      p !== null && p.x >= -slack && p.y >= -slack && p.x <= w - 1 + slack && p.y <= h - 1 + slack;
    for (const t of tops) {
      for (const r of rights) {
        const tr = intersect(t, r);
        if (!inFrame(tr)) continue;
        for (const b of bottoms) {
          const br = intersect(r, b);
          if (b === t || !inFrame(br)) continue;
          for (const l of lefts) {
            const tl = intersect(l, t);
            const bl = intersect(b, l);
            if (l === r || !inFrame(tl) || !inFrame(bl)) continue;
            const corners = [tl, tr, br, bl];
            const sides = [t, r, b, l];
            const cover = sides.map((s, i) => coverage(s, corners[i], corners[(i + 1) % 4]));
            const low = Math.min(...cover);
            if (low < 0.35 || !isPlausibleSheet(corners, w, h)) continue;
            const key = corners.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ');
            if (seen.has(key)) continue;
            seen.add(key);
            const agreement = Math.max(...guesses.map((o) => overlap(corners, o)));
            found.push({
              corners,
              sides,
              coverage: cover,
              agreement,
              score: mean(cover) + 0.5 * low + 1.2 * agreement,
            });
          }
        }
      }
    }
  }
  found.sort((a, b) => b.score - a.score);
  return found.slice(0, 120).map((c) => rate(fields[0], c));
}

/** A side cut by the frame is not parallel to the sheet when the photo is tilted, and would skew the page */
function isSkewedByFrame(outline: RatedOutline): boolean {
  if (outline.frameSides === 0) return false;
  const q = outline.corners;
  const angle = (i: number) => {
    const a = q[i];
    const b = q[(i + 1) % 4];
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  const between = (i: number) => {
    const turn = Math.abs(angle(i) - angle(i + 2)) % (2 * Math.PI);
    return Math.abs(turn - Math.PI);
  };
  return Math.max(between(0), between(1)) > (12 * Math.PI) / 180;
}

const weigh = (features: number[], weights: number[]) =>
  features.reduce((sum, v, i) => sum + v * weights[i], 0);

/** Best outline of the sheet, or null when no outline is convincing enough to crop */
export function fitPaperEdges(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  priors: DocumentQuad[],
): PaperFit | null {
  let best: RatedOutline | null = null;
  let bestScore = -Infinity;
  for (const outline of ratePaperOutlines(rgba, w, h, priors)) {
    const score = weigh(outline.features, CHOICE_WEIGHTS);
    if (score > bestScore) {
      best = outline;
      bestScore = score;
    }
  }
  if (!best || isSkewedByFrame(best)) return null;
  const trust = weigh(best.features, ACCEPT_WEIGHTS) + ACCEPT_BIAS;
  if (trust < ACCEPT_LEVEL) return null;
  const unit = (v: number, size: number) => Math.max(0, Math.min(1, v / (size - 1)));
  return {
    quad: best.corners.map((p) => ({ x: unit(p.x, w), y: unit(p.y, h) })) as DocumentQuad,
    confidence: 1 / (1 + Math.exp(-trust)),
  };
}
