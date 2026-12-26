import type { DocumentQuad, PageMesh, Point2D } from '../types/ocr';
import { estimateProjectedDimensions, isFullQuad, solveInverseHomography, warpPerspectiveCanvas } from './perspectiveCorrection';
import { canvasToPlanes, runModel } from './onDeviceModel';

/** UVDoc by Tanguy Magne (MIT License, github.com/tanguymagne/UVDoc): finds how a sheet of paper is bent */
export const FLAT_MODEL = 'page-flat-1.bin';

/** Size of the picture the network looks at */
const LOOK_W = 488;
const LOOK_H = 712;
/** How much around the crop the network sees, so that paper bulging out of the crop is found as well */
const MARGIN = 0.07;

/** A page this close to flat (share of its size) is left to the ordinary crop */
const FLAT = 0.006;
/** Corners further than this from the crop mean that the network looked at something else */
const MAX_CORNER_SHIFT = 0.12;
const MAX_BEND = 0.14;

type Matrix = number[];

const applyMatrix = (m: Matrix, x: number, y: number): Point2D => {
  const z = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / z, y: (m[3] * x + m[4] * y + m[5]) / z };
};

/** Largest distance between the grid and the best flat page through its corners, in shares of the page */
function measureBend(grid: Point2D[], cols: number, rows: number): number {
  const corners: DocumentQuad = [
    grid[0],
    grid[cols - 1],
    grid[rows * cols - 1],
    grid[(rows - 1) * cols],
  ];
  const flat = solveInverseHomography(corners, 1, 1);
  let sumX = 0;
  let sumY = 0;
  const off = grid.map((p, i) => {
    const q = applyMatrix(flat, (i % cols) / (cols - 1), Math.floor(i / cols) / (rows - 1));
    sumX += p.x - q.x;
    sumY += p.y - q.y;
    return { x: p.x - q.x, y: p.y - q.y };
  });
  const [mx, my] = [sumX / grid.length, sumY / grid.length];
  const distances = off.map((d) => Math.hypot(d.x - mx, d.y - my)).sort((a, b) => a - b);
  return distances[Math.floor(distances.length * 0.98)];
}

/** Every cell must keep its orientation, otherwise the page would fold over itself */
function isSmooth(grid: Point2D[], cols: number, rows: number): boolean {
  const cell = 1 / ((cols - 1) * (rows - 1));
  for (let y = 0; y + 1 < rows; y++) {
    for (let x = 0; x + 1 < cols; x++) {
      const a = grid[y * cols + x];
      const b = grid[y * cols + x + 1];
      const c = grid[(y + 1) * cols + x];
      const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (area < cell * 0.2 || area > cell * 4) return false;
    }
  }
  return true;
}

export interface BentPage {
  mesh: PageMesh;
  /** How far the sheet is from flat, in shares of its size */
  bend: number;
}

/**
 * Finds how a folded, curled or wavy sheet lies in the photo. Returns null when the page is flat already or the
 * answer cannot be trusted; the ordinary crop is used then.
 */
export async function findPageMesh(photo: HTMLCanvasElement, quad: DocumentQuad): Promise<BentPage | null> {
  const toPhoto = solveInverseHomography(quad, 1, 1);
  // Around a page that fills the photo there is nothing more to see
  const margin = isFullQuad(quad) ? 0 : MARGIN;
  const wide = [
    [-margin, -margin],
    [1 + margin, -margin],
    [1 + margin, 1 + margin],
    [-margin, 1 + margin],
  ].map(([x, y]) => applyMatrix(toPhoto, x, y)) as DocumentQuad;
  const page = warpPerspectiveCanvas(photo, wide);
  const look = document.createElement('canvas');
  look.width = LOOK_W;
  look.height = LOOK_H;
  const ctx = look.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(page, 0, 0, LOOK_W, LOOK_H);

  const { data: output, dims } = await runModel(FLAT_MODEL, canvasToPlanes(look, 1 / 255, 0), [1, 3, LOOK_H, LOOK_W]);
  const [rows, cols] = [dims[2], dims[3]];
  const size = rows * cols;
  // From -1..1 in the wide picture to 0..1 on the cropped page
  const toPage = (v: number) => ((v + 1) / 2) * (1 + 2 * margin) - margin;
  const grid = Array.from({ length: size }, (_, i): Point2D => ({
    x: toPage(output[i]),
    y: toPage(output[i + size]),
  }));

  const shift = Math.max(
    ...[
      [0, 0, 0],
      [cols - 1, 1, 0],
      [size - 1, 1, 1],
      [size - cols, 0, 1],
    ].map(([i, x, y]) => Math.hypot(grid[i].x - x, grid[i].y - y)),
  );
  const bend = measureBend(grid, cols, rows);
  if (shift > MAX_CORNER_SHIFT || bend < FLAT || bend > MAX_BEND || !isSmooth(grid, cols, rows)) return null;

  // The flat page is as wide and tall as the bent one is long along its surface
  const px = quad.map((p) => ({ x: p.x * photo.width, y: p.y * photo.height })) as DocumentQuad;
  const { outW, outH } = estimateProjectedDimensions(px, photo.width, photo.height);
  const step = (from: number, to: number) =>
    Math.hypot((grid[to].x - grid[from].x) * outW, (grid[to].y - grid[from].y) * outH);
  let across = 0;
  let down = 0;
  for (let i = 0; i < size; i++) {
    if (i % cols < cols - 1) across += step(i, i + 1);
    if (i + cols < size) down += step(i, i + cols);
  }
  const round = (v: number) => Math.round(v * 1e5) / 1e5;
  const mesh: PageMesh = {
    cols,
    rows,
    points: grid.flatMap((p) => {
      const q = applyMatrix(toPhoto, p.x, p.y);
      return [round(q.x), round(q.y)];
    }),
    width: round(across / rows / photo.width),
    height: round(down / cols / photo.height),
  };
  return { mesh, bend };
}

/** Position in the photo of a point on the flat page, both in 0..1 */
export function meshToPhoto(mesh: PageMesh, p: Point2D): Point2D {
  const { cols, rows, points } = mesh;
  const gx = p.x * (cols - 1);
  const gy = p.y * (rows - 1);
  // Points just outside the page continue the last cell
  const x0 = Math.max(0, Math.min(cols - 2, Math.floor(gx)));
  const y0 = Math.max(0, Math.min(rows - 2, Math.floor(gy)));
  const fx = gx - x0;
  const fy = gy - y0;
  const at = (x: number, y: number, c: number) => points[(y * cols + x) * 2 + c];
  const mix = (c: number) =>
    (at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx) * (1 - fy) +
    (at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx) * fy;
  return { x: mix(0), y: mix(1) };
}

/** Reverse of meshToPhoto, found step by step */
export function photoToMesh(mesh: PageMesh, target: Point2D): Point2D {
  let p = { x: 0.5, y: 0.5 };
  const h = 0.02;
  for (let round = 0; round < 12; round++) {
    const at = meshToPhoto(mesh, p);
    const ex = target.x - at.x;
    const ey = target.y - at.y;
    if (Math.abs(ex) + Math.abs(ey) < 1e-6) break;
    const right = meshToPhoto(mesh, { x: p.x + h, y: p.y });
    const below = meshToPhoto(mesh, { x: p.x, y: p.y + h });
    const [a, b] = [(right.x - at.x) / h, (below.x - at.x) / h];
    const [c, d] = [(right.y - at.y) / h, (below.y - at.y) / h];
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-9) break;
    p = { x: p.x + (d * ex - b * ey) / det, y: p.y + (a * ey - c * ex) / det };
  }
  return p;
}

/** Turns the mesh a quarter turn clockwise, together with the photo */
export function rotateMeshClockwise(mesh: PageMesh): PageMesh {
  const { cols, rows, points } = mesh;
  const turned: number[] = [];
  for (let y = 0; y < cols; y++) {
    for (let x = 0; x < rows; x++) {
      const from = ((rows - 1 - x) * cols + y) * 2;
      turned.push(Math.round((1 - points[from + 1]) * 1e5) / 1e5, points[from]);
    }
  }
  return { cols: rows, rows: cols, points: turned, width: mesh.height, height: mesh.width };
}

/** Grid lines between the known ones, along a smooth curve so that no kinks show in lines of text */
const FINER = 4;

function refine(values: Float32Array, cols: number, rows: number): { data: Float32Array; cols: number; rows: number } {
  const along = (src: Float32Array, count: number, lines: number, read: (line: number, k: number) => number) => {
    const fine = (count - 1) * FINER + 1;
    const out = new Float32Array(fine * lines);
    for (let line = 0; line < lines; line++) {
      const v = (k: number) => {
        // Past the end the curve goes on straight
        if (k < 0) return 2 * src[read(line, 0)] - src[read(line, 1)];
        if (k >= count) return 2 * src[read(line, count - 1)] - src[read(line, count - 2)];
        return src[read(line, k)];
      };
      for (let i = 0; i < fine; i++) {
        const k = Math.min(count - 2, Math.floor(i / FINER));
        const t = i / FINER - k;
        const [a, b, c, d] = [v(k - 1), v(k), v(k + 1), v(k + 2)];
        out[line * fine + i] =
          b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      }
    }
    return { out, fine };
  };
  const { out: wide, fine: fineCols } = along(values, cols, rows, (line, k) => line * cols + k);
  const { out: tall, fine: fineRows } = along(wide, rows, fineCols, (line, k) => k * fineCols + line);
  // `tall` is stored column by column
  const data = new Float32Array(fineCols * fineRows);
  for (let y = 0; y < fineRows; y++) {
    for (let x = 0; x < fineCols; x++) data[y * fineCols + x] = tall[x * fineRows + y];
  }
  return { data, cols: fineCols, rows: fineRows };
}

/** Draws the page as if the sheet had been pressed flat */
export function warpMeshCanvas(source: HTMLCanvasElement, mesh: PageMesh): HTMLCanvasElement {
  const { width: sw, height: sh } = source;
  const w = Math.max(40, Math.round(mesh.width * sw));
  const h = Math.max(40, Math.round(mesh.height * sh));
  const sourceCtx = source.getContext('2d', { willReadFrequently: true });
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!sourceCtx || !ctx) return source;
  const src = sourceCtx.getImageData(0, 0, sw, sh).data;
  const image = ctx.createImageData(w, h);
  const out = image.data;

  const pick = (c: number, scale: number) =>
    refine(Float32Array.from({ length: mesh.cols * mesh.rows }, (_, i) => mesh.points[i * 2 + c] * scale), mesh.cols, mesh.rows);
  const gridX = pick(0, sw - 1);
  const gridY = pick(1, sh - 1);
  const { cols, rows } = gridX;
  const rowX = new Float32Array(cols);
  const rowY = new Float32Array(cols);

  for (let y = 0; y < h; y++) {
    const gy = (y / (h - 1)) * (rows - 1);
    const y0 = Math.min(rows - 2, Math.floor(gy));
    const fy = gy - y0;
    for (let k = 0; k < cols; k++) {
      const a = y0 * cols + k;
      rowX[k] = gridX.data[a] * (1 - fy) + gridX.data[a + cols] * fy;
      rowY[k] = gridY.data[a] * (1 - fy) + gridY.data[a + cols] * fy;
    }
    for (let x = 0; x < w; x++) {
      const gx = (x / (w - 1)) * (cols - 1);
      const x0 = Math.min(cols - 2, Math.floor(gx));
      const fx = gx - x0;
      const px = rowX[x0] * (1 - fx) + rowX[x0 + 1] * fx;
      const py = rowY[x0] * (1 - fx) + rowY[x0 + 1] * fx;
      const o = (y * w + x) * 4;
      out[o + 3] = 255;
      if (px < -2 || py < -2 || px > sw + 1 || py > sh + 1) {
        // Outside the photo: blank paper
        out[o] = out[o + 1] = out[o + 2] = 255;
        continue;
      }
      const cx = Math.max(0, Math.min(sw - 1.001, px));
      const cy = Math.max(0, Math.min(sh - 1.001, py));
      const ix = Math.floor(cx);
      const iy = Math.floor(cy);
      const ax = cx - ix;
      const ay = cy - iy;
      const i = (iy * sw + ix) * 4;
      const below = i + sw * 4;
      for (let c = 0; c < 3; c++) {
        out[o + c] =
          (src[i + c] * (1 - ax) + src[i + 4 + c] * ax) * (1 - ay) +
          (src[below + c] * (1 - ax) + src[below + 4 + c] * ax) * ay +
          0.5;
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
