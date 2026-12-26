import type { BrushStroke } from '../types/ocr';

/** The new background is smooth, so it is worked out on at most this many cells per side */
const MAX_CELLS = 360;
/** Side of the squares in which the usual color of the background is measured, as a share of the page */
const BLOCKS = 40;
/** How far a pixel may be from that color and still be background instead of ink */
const TOLERANCE = 14;

interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Draws strokes in the current fill and stroke color, on a page of w by h pixels */
export function traceBrushStroke(ctx: CanvasRenderingContext2D, stroke: BrushStroke, w: number, h: number): void {
  const radius = stroke.radius * Math.max(w, h);
  const [first, ...rest] = stroke.points;
  if (!first) return;
  ctx.beginPath();
  if (rest.length === 0) {
    ctx.arc(first.x * w, first.y * h, radius, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.lineWidth = radius * 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.moveTo(first.x * w, first.y * h);
  for (const p of rest) ctx.lineTo(p.x * w, p.y * h);
  ctx.stroke();
}

/** The part of the page a stroke covers, with room around it to see the background */
function areaOf(stroke: BrushStroke, w: number, h: number): Area | null {
  const margin = stroke.radius * Math.max(w, h) + Math.max(w, h) / BLOCKS;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const p of stroke.points) {
    left = Math.min(left, p.x * w);
    right = Math.max(right, p.x * w);
    top = Math.min(top, p.y * h);
    bottom = Math.max(bottom, p.y * h);
  }
  const x = Math.max(0, Math.floor(left - margin));
  const y = Math.max(0, Math.floor(top - margin));
  const area = {
    x,
    y,
    w: Math.min(w, Math.ceil(right + margin)) - x,
    h: Math.min(h, Math.ceil(bottom + margin)) - y,
  };
  return area.w > 0 && area.h > 0 ? area : null;
}

function medianOf(hist: Uint32Array, count: number): number {
  let seen = 0;
  for (let v = 0; v < 256; v++) {
    seen += hist[v];
    if (seen * 2 >= count) return v;
  }
  return 255;
}

/**
 * Marks the pixels outside the stroke that show plain background. Most of any small square is background, on
 * white paper as well as in a colored table heading, so whatever is far from its middle color is ink.
 */
function findBackground(data: Uint8ClampedArray, mask: Uint8Array, w: number, h: number, block: number): Uint8Array {
  const background = new Uint8Array(w * h);
  const hists = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let by = 0; by < h; by += block) {
    for (let bx = 0; bx < w; bx += block) {
      for (const hist of hists) hist.fill(0);
      let count = 0;
      for (let y = Math.max(0, by - block); y < Math.min(h, by + block * 2); y += 2) {
        for (let x = Math.max(0, bx - block); x < Math.min(w, bx + block * 2); x += 2) {
          const p = y * w + x;
          if (mask[p]) continue;
          for (let c = 0; c < 3; c++) hists[c][data[p * 4 + c]]++;
          count++;
        }
      }
      if (count === 0) continue;
      const [r, g, b] = hists.map((hist) => medianOf(hist, count));
      for (let y = by; y < Math.min(h, by + block); y++) {
        for (let x = bx; x < Math.min(w, bx + block); x++) {
          const p = y * w + x;
          if (mask[p]) continue;
          const off = Math.max(
            Math.abs(data[p * 4] - r),
            Math.abs(data[p * 4 + 1] - g),
            Math.abs(data[p * 4 + 2] - b),
          );
          if (off <= TOLERANCE) background[p] = 1;
        }
      }
    }
  }
  return background;
}

/** Four numbers per cell: red, green and blue times the weight, and the weight */
interface Layer {
  w: number;
  h: number;
  cells: Float32Array;
}

function halve({ w, h, cells }: Layer): Layer {
  const half = { w: Math.ceil(w / 2), h: Math.ceil(h / 2) };
  const out = new Float32Array(half.w * half.h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = (y * w + x) * 4;
      const to = ((y >> 1) * half.w + (x >> 1)) * 4;
      for (let c = 0; c < 4; c++) out[to + c] += cells[from + c];
    }
  }
  return { ...half, cells: out };
}

/** Color at a spot between cells */
function sample({ w, h, cells }: Layer, x: number, y: number, out: number[]): void {
  const fx = Math.max(0, Math.min(w - 1, x));
  const fy = Math.max(0, Math.min(h - 1, y));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  for (let c = 0; c < 3; c++) {
    const top = cells[(y0 * w + x0) * 4 + c] * (1 - tx) + cells[(y0 * w + x1) * 4 + c] * tx;
    const bottom = cells[(y1 * w + x0) * 4 + c] * (1 - tx) + cells[(y1 * w + x1) * 4 + c] * tx;
    out[c] = top * (1 - ty) + bottom * ty;
  }
}

/** Gives every cell a color: its own as far as it has one, and otherwise that of the cells around it */
function fillGaps(layer: Layer): Layer {
  const { w, h, cells } = layer;
  const wider = w > 1 || h > 1 ? fillGaps(halve(layer)) : null;
  const filled = new Float32Array(cells.length);
  const around = [0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const weight = cells[p + 3];
      const own = Math.min(1, weight);
      if (wider && own < 1) sample(wider, (x + 0.5) / 2 - 0.5, (y + 0.5) / 2 - 0.5, around);
      for (let c = 0; c < 3; c++) {
        filled[p + c] = (weight > 0 ? (cells[p + c] / weight) * own : 0) + around[c] * (1 - own);
      }
    }
  }
  return { w, h, cells: filled };
}

/** Replaces everything under one stroke with the background around it */
export function eraseBrushStroke(canvas: HTMLCanvasElement, stroke: BrushStroke): void {
  const area = areaOf(stroke, canvas.width, canvas.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!area || !ctx) return;
  const cover = document.createElement('canvas');
  cover.width = area.w;
  cover.height = area.h;
  const coverCtx = cover.getContext('2d', { willReadFrequently: true });
  if (!coverCtx) return;
  coverCtx.translate(-area.x, -area.y);
  traceBrushStroke(coverCtx, stroke, canvas.width, canvas.height);

  const { w, h } = area;
  const alpha = coverCtx.getImageData(0, 0, w, h).data;
  const picture = ctx.getImageData(area.x, area.y, w, h);
  const { data } = picture;
  const mask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) mask[p] = alpha[p * 4 + 3];
  const block = Math.max(6, Math.round(Math.max(canvas.width, canvas.height) / BLOCKS));
  const background = findBackground(data, mask, w, h, block);

  const cell = Math.max(1, Math.ceil(Math.max(w, h) / MAX_CELLS));
  const layer: Layer = { w: Math.ceil(w / cell), h: Math.ceil(h / cell), cells: new Float32Array(0) };
  layer.cells = new Float32Array(layer.w * layer.h * 4);
  let any = false;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!background[p]) continue;
      const q = (Math.floor(y / cell) * layer.w + Math.floor(x / cell)) * 4;
      for (let c = 0; c < 3; c++) layer.cells[q + c] += data[p * 4 + c];
      layer.cells[q + 3]++;
      any = true;
    }
  }
  const paper = any ? fillGaps(layer) : null;
  const color = [255, 255, 255];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!mask[p]) continue;
      if (paper) sample(paper, (x + 0.5) / cell - 0.5, (y + 0.5) / cell - 0.5, color);
      const share = mask[p] / 255;
      for (let c = 0; c < 3; c++) data[p * 4 + c] += (color[c] - data[p * 4 + c]) * share;
    }
  }
  ctx.putImageData(picture, area.x, area.y);
}

/** True when a spot of the page (0..1) lies under a stroke */
function isBrushed(strokes: BrushStroke[], x: number, y: number, pageW: number, pageH: number): boolean {
  const px = x * pageW;
  const py = y * pageH;
  return strokes.some(({ radius, points }) => {
    const reach = radius * Math.max(pageW, pageH);
    return points.some((point, i) => {
      const from = points[Math.max(0, i - 1)];
      const ax = from.x * pageW;
      const ay = from.y * pageH;
      const dx = point.x * pageW - ax;
      const dy = point.y * pageH - ay;
      const length = dx * dx + dy * dy;
      const t = length > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
      return Math.hypot(px - ax - dx * t, py - ay - dy * t) <= reach;
    });
  });
}

/** True when most of a word was brushed away. The page size only matters for its proportions. */
export function isWordBrushed(
  word: { x0: number; y0: number; x1: number; y1: number },
  strokes: BrushStroke[] | undefined,
  pageW: number,
  pageH: number,
): boolean {
  if (!strokes?.length) return false;
  const y = (word.y0 + word.y1) / 2;
  const spots = [0.1, 0.3, 0.5, 0.7, 0.9].map((t) => word.x0 + (word.x1 - word.x0) * t);
  return spots.filter((x) => isBrushed(strokes, x, y, pageW, pageH)).length >= 3;
}
