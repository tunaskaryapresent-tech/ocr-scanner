import type { PageCover } from '../types/ocr';
import { canvasToPlanes, runModel } from './onDeviceModel';

/** Finds hands, objects and strips of table on a page; trained for KlikDo on public photos */
export const COVER_MODEL = 'page-cover-1.bin';

/** Size of the picture the network looks at; its answer is half as large */
const LOOK = 320;
/** The outline is stored on this many cells per side */
const CELLS = 320;

/** More than this share of the page covered: rather something the network misread than a hand */
const MAX_COVERED = 0.45;
const MIN_PART = 0.0006;
/** With more bare paper than this inside its outline, a part is print or handwriting and not an object */
const MAX_PAPER = 0.35;

function drawTo(source: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return ctx;
}

/** Stored as the lengths of alternating runs, starting with a run of uncovered cells */
function toRuns(mask: Uint8Array): number[] {
  const runs: number[] = [];
  let value = 0;
  let length = 0;
  for (const cell of mask) {
    if (cell !== value) {
      runs.push(length);
      value = cell;
      length = 0;
    }
    length++;
  }
  runs.push(length);
  return runs;
}

function fromRuns(cover: PageCover): Uint8Array {
  const mask = new Uint8Array(cover.cols * cover.rows);
  let at = 0;
  cover.runs.forEach((length, i) => {
    if (i % 2 === 1) mask.fill(1, at, at + length);
    at += length;
  });
  return mask;
}

/** Turns the outline a quarter turn clockwise, together with the page */
export function rotateCoverClockwise(cover: PageCover): PageCover {
  const { cols, rows } = cover;
  const mask = fromRuns(cover);
  const turned = new Uint8Array(mask.length);
  for (let y = 0; y < cols; y++) {
    for (let x = 0; x < rows; x++) turned[y * rows + x] = mask[(rows - 1 - x) * cols + y];
  }
  return { ...cover, cols: rows, rows: cols, runs: toRuns(turned) };
}

/** Widens the mask by `radius` cells */
function grow(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  let current = mask;
  for (const vertical of [false, true]) {
    const out = new Uint8Array(current.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!current[y * w + x]) continue;
        for (let d = -radius; d <= radius; d++) {
          const nx = vertical ? x : x + d;
          const ny = vertical ? y + d : y;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h) out[ny * w + nx] = 1;
        }
      }
    }
    current = out;
  }
  return current;
}

interface Part {
  cells: number[];
  sureness: number;
  touchesBorder: boolean;
  /** How far the part reaches into the page, 0..1 */
  depth: number;
}

function findParts(chance: Float32Array, w: number, h: number): Part[] {
  const seen = new Uint8Array(w * h);
  const parts: Part[] = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || chance[start] < 0.5) continue;
    const cells = [start];
    seen[start] = 1;
    let sum = 0;
    let touchesBorder = false;
    let depth = 0;
    for (let k = 0; k < cells.length; k++) {
      const p = cells[k];
      const x = p % w;
      const y = (p - x) / w;
      sum += chance[p];
      const inside = Math.min(x, y, w - 1 - x, h - 1 - y);
      if (inside <= 1) touchesBorder = true;
      depth = Math.max(depth, inside / w);
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ]) {
        const n = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[n] || chance[n] < 0.5) continue;
        seen[n] = 1;
        cells.push(n);
      }
    }
    parts.push({ cells, sureness: sum / cells.length, touchesBorder, depth });
  }
  return parts;
}

/** True when print runs up to the outline, so that more of it is probably hidden underneath */
function printMeetsOutline(page: HTMLCanvasElement, mask: Uint8Array): boolean {
  const size = CELLS * 2;
  const ctx = drawTo(page, size, size);
  if (!ctx) return false;
  const { data } = ctx.getImageData(0, 0, size, size);
  const light = new Float32Array(size * size);
  for (let p = 0; p < light.length; p++) {
    light[p] = 0.299 * data[p * 4] + 0.587 * data[p * 4 + 1] + 0.114 * data[p * 4 + 2];
  }
  // The shadow right next to a hand is left out
  const near = grow(mask, CELLS, CELLS, 3);
  const far = grow(mask, CELLS, CELLS, 9);
  let ring = 0;
  let ink = 0;
  for (let y = 6; y < size - 6; y += 2) {
    for (let x = 6; x < size - 6; x += 2) {
      const cell = (y >> 1) * CELLS + (x >> 1);
      if (!far[cell] || near[cell]) continue;
      ring++;
      let darkest = 255;
      let brightest = 0;
      for (let d = -6; d <= 6; d += 2) {
        for (const v of [light[y * size + x + d], light[(y + d) * size + x]]) {
          if (v > brightest) brightest = v;
        }
      }
      for (const v of [light[y * size + x], light[y * size + x + 1], light[(y + 1) * size + x]]) {
        if (v < darkest) darkest = v;
      }
      if (darkest < brightest * 0.72) ink++;
    }
  }
  return ring > 40 && ink / ring > 0.06;
}

/** Share of the part that is as bright and as coloured as the bare paper around it */
function paperShare(pixels: Uint8ClampedArray, part: Part): number {
  const own = new Uint8Array(CELLS * CELLS);
  for (const p of part.cells) own[p] = 1;
  // The shadow right next to a hand is left out
  const near = grow(own, CELLS, CELLS, 4);
  const far = grow(own, CELLS, CELLS, 14);
  const around: number[] = [];
  far.forEach((v, p) => {
    if (v && !near[p]) around.push(p);
  });
  if (around.length < 40) return 0;
  const light = (p: number) => pixels[p * 4] + pixels[p * 4 + 1] + pixels[p * 4 + 2];
  around.sort((a, b) => light(b) - light(a));
  // Print is darker than the paper around it; the very brightest cells are glare
  const paper = around.slice(Math.floor(around.length * 0.1), Math.ceil(around.length * 0.5));
  const colour = [0, 1, 2].map((c) => paper.reduce((sum, p) => sum + pixels[p * 4 + c], 0) / paper.length);
  const like = part.cells.filter((p) => colour.every((v, c) => Math.abs(pixels[p * 4 + c] - v) < 0.09 * 255));
  return like.length / part.cells.length;
}

/** Finds what comes in over the edge of a cropped page: hands, objects, table. Null when the page is clear. */
export async function findPageCover(page: HTMLCanvasElement): Promise<PageCover | null> {
  const look = drawTo(page, LOOK, LOOK);
  if (!look) return null;
  const { data: output, dims } = await runModel(
    COVER_MODEL,
    canvasToPlanes(look.canvas, 1 / 127.5, -1),
    [1, 3, LOOK, LOOK],
  );
  const [rows, cols] = [dims[2], dims[3]];
  const chance = new Float32Array(CELLS * CELLS);
  for (let y = 0; y < CELLS; y++) {
    const gy = Math.max(0, Math.min(rows - 1.001, ((y + 0.5) * rows) / CELLS - 0.5));
    const y0 = Math.floor(gy);
    for (let x = 0; x < CELLS; x++) {
      const gx = Math.max(0, Math.min(cols - 1.001, ((x + 0.5) * cols) / CELLS - 0.5));
      const x0 = Math.floor(gx);
      const at = y0 * cols + x0;
      const top = output[at] * (1 - gx + x0) + output[at + 1] * (gx - x0);
      const low = output[at + cols] * (1 - gx + x0) + output[at + cols + 1] * (gx - x0);
      chance[y * CELLS + x] = 1 / (1 + Math.exp(-(top * (1 - gy + y0) + low * (gy - y0))));
    }
  }

  const pixels = look.getImageData(0, 0, CELLS, CELLS).data;
  const mask = new Uint8Array(CELLS * CELLS);
  const deep = new Uint8Array(CELLS * CELLS);
  let covered = 0;
  for (const part of findParts(chance, CELLS, CELLS)) {
    if (part.cells.length < mask.length * MIN_PART) continue;
    // Hands come in over the edge. In the middle of a page a stamp, a seal or a glued photo looks much like an
    // object lying there, and losing one of those is worse than leaving a pen in the picture.
    if (!part.touchesBorder || part.sureness < 0.7) continue;
    if (paperShare(pixels, part) > MAX_PAPER) continue;
    covered += part.cells.length;
    part.cells.forEach((p) => {
      mask[p] = 1;
      if (part.depth > 0.03) deep[p] = 1;
    });
  }
  if (covered === 0 || covered > mask.length * MAX_COVERED) return null;
  return {
    cols: CELLS,
    rows: CELLS,
    runs: toRuns(grow(mask, CELLS, CELLS, 4)),
    hidesText: deep.some((v) => v > 0) && printMeetsOutline(page, deep),
  };
}

/** Colour of the bare paper on a coarse grid, carried on underneath what covers it */
function paperUnderneath(page: HTMLCanvasElement, mask: Uint8Array, cover: PageCover): HTMLCanvasElement | null {
  const { width: w, height: h } = page;
  const ctx = page.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const { data } = ctx.getImageData(0, 0, w, h);
  const long = 48;
  const gw = Math.max(4, Math.round((long * w) / Math.max(w, h)));
  const gh = Math.max(4, Math.round((long * h) / Math.max(w, h)));
  // Keep away from the shadow and the soft outline of the hand
  const away = grow(mask, cover.cols, cover.rows, 3);
  let known = new Float32Array(gw * gh);
  let colours = new Float32Array(gw * gh * 3);
  const step = Math.max(1, Math.round(Math.max(w, h) / long / 14));
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const samples: [number, number][] = [];
      let total = 0;
      for (let y = Math.floor((gy * h) / gh); y < ((gy + 1) * h) / gh; y += step) {
        for (let x = Math.floor((gx * w) / gw); x < ((gx + 1) * w) / gw; x += step) {
          total++;
          const cell = Math.floor((y * cover.rows) / h) * cover.cols + Math.floor((x * cover.cols) / w);
          if (away[cell]) continue;
          const i = (y * w + x) * 4;
          samples.push([data[i] + data[i + 1] + data[i + 2], i]);
        }
      }
      if (samples.length < Math.max(4, total * 0.25)) continue;
      samples.sort((a, b) => b[0] - a[0]);
      // Print is darker than the paper around it; the very brightest pixels are grain
      const from = Math.floor(samples.length * 0.1);
      const to = Math.max(from + 1, Math.floor(samples.length * 0.4));
      const g = gy * gw + gx;
      for (let k = from; k < to; k++) {
        for (let c = 0; c < 3; c++) colours[g * 3 + c] += data[samples[k][1] + c] / (to - from);
      }
      known[g] = 1;
    }
  }
  if (!known.some((v) => v > 0)) return null;
  const isMeasured = known.slice();

  // Spread inwards from the outline until every cell has a colour, then smooth what was filled in
  const average = (g: number, x: number, y: number, c: number) => {
    let sum = 0;
    let weight = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh || !known[ny * gw + nx]) continue;
        sum += colours[(ny * gw + nx) * 3 + c];
        weight++;
      }
    }
    return weight > 0 ? sum / weight : colours[g * 3 + c];
  };
  for (let round = 0; round < long + 60; round++) {
    const nextKnown = known.slice();
    const nextColours = colours.slice();
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const g = y * gw + x;
        if (isMeasured[g]) continue;
        const hasNeighbour = [-1, 0, 1].some((dy) =>
          [-1, 0, 1].some((dx) => {
            const nx = x + dx;
            const ny = y + dy;
            return nx >= 0 && ny >= 0 && nx < gw && ny < gh && known[ny * gw + nx] > 0;
          }),
        );
        if (!hasNeighbour) continue;
        for (let c = 0; c < 3; c++) nextColours[g * 3 + c] = average(g, x, y, c);
        nextKnown[g] = 1;
      }
    }
    known = nextKnown;
    colours = nextColours;
  }

  const small = document.createElement('canvas');
  small.width = gw;
  small.height = gh;
  const smallCtx = small.getContext('2d');
  if (!smallCtx) return null;
  const image = smallCtx.createImageData(gw, gh);
  for (let g = 0; g < gw * gh; g++) {
    for (let c = 0; c < 3; c++) image.data[g * 4 + c] = colours[g * 3 + c];
    image.data[g * 4 + 3] = 255;
  }
  smallCtx.putImageData(image, 0, 0);
  return small;
}

/** Paints bare paper over everything that covers the page */
export function removeCover(page: HTMLCanvasElement, cover: PageCover): HTMLCanvasElement {
  const ctx = page.getContext('2d', { willReadFrequently: true });
  const mask = fromRuns(cover);
  const paper = ctx && paperUnderneath(page, mask, cover);
  if (!ctx || !paper) return page;

  const shape = document.createElement('canvas');
  shape.width = cover.cols;
  shape.height = cover.rows;
  const shapeCtx = shape.getContext('2d');
  const layer = document.createElement('canvas');
  layer.width = page.width;
  layer.height = page.height;
  const layerCtx = layer.getContext('2d');
  if (!shapeCtx || !layerCtx) return page;
  const image = shapeCtx.createImageData(cover.cols, cover.rows);
  mask.forEach((v, i) => {
    image.data[i * 4 + 3] = v * 255;
  });
  shapeCtx.putImageData(image, 0, 0);
  // Scaling the coarse outline up gives it a soft edge
  layerCtx.imageSmoothingQuality = 'high';
  layerCtx.drawImage(shape, 0, 0, layer.width, layer.height);
  layerCtx.globalCompositeOperation = 'source-in';
  layerCtx.drawImage(paper, 0, 0, layer.width, layer.height);
  ctx.save();
  ctx.resetTransform();
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
  return page;
}
