import type { Point2D } from '../types/ocr';
import { createCanvas } from './canvas';

/** Part of a photo, in 0..1 coordinates */
export interface Region {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Box around the corners, widened by `margin` of its size and kept inside the photo */
export function regionAround(points: Point2D[], margin: number): Region {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const mx = (x1 - x0) * margin;
  const my = (y1 - y0) * margin;
  return {
    x0: Math.max(0, x0 - mx),
    y0: Math.max(0, y0 - my),
    x1: Math.min(1, x1 + mx),
    y1: Math.min(1, y1 + my),
  };
}

/** Copies part of the photo to a canvas of w by h pixels, which can change its proportions */
export function stretchRegion(source: HTMLCanvasElement, region: Region, w: number, h = w): HTMLCanvasElement {
  const out = createCanvas(w, h);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    source,
    region.x0 * source.width,
    region.y0 * source.height,
    (region.x1 - region.x0) * source.width,
    (region.y1 - region.y0) * source.height,
    0,
    0,
    w,
    h,
  );
  return out;
}

/** Copies part of the photo to a canvas whose long side is `size` */
export function cutRegion(source: HTMLCanvasElement, region: Region, size: number): HTMLCanvasElement {
  const sw = (region.x1 - region.x0) * source.width;
  const sh = (region.y1 - region.y0) * source.height;
  const scale = size / Math.max(sw, sh, 1);
  return stretchRegion(source, region, Math.max(1, Math.round(sw * scale)), Math.max(1, Math.round(sh * scale)));
}
