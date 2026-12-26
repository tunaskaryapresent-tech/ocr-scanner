import type { DocumentQuad, Point2D } from '../types/ocr';
import { renderRotatedCanvas, solveInverseHomography, warpPerspectiveCanvas } from './perspectiveCorrection';
import type { PhotoSource } from './canvas';

/** The general detector is about 1% off, which shows as a strip of table beside a card. All are shares of the card. */
const MARGIN = 0.08;
const REACH = 0.03;
/** The rounded corners are left out */
const FROM = 0.12;
const SAMPLES = 70;
const STEPS = 24;

const mapPoint = (m: number[], x: number, y: number): Point2D => {
  const z = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / z, y: (m[3] * x + m[4] * y + m[5]) / z };
};

type Line = { a: Point2D; b: Point2D };

function cross(p: Line, q: Line): Point2D {
  const px = p.b.x - p.a.x;
  const py = p.b.y - p.a.y;
  const qx = q.b.x - q.a.x;
  const qy = q.b.y - q.a.y;
  const t = ((q.a.x - p.a.x) * qy - (q.a.y - p.a.y) * qx) / (px * qy - py * qx);
  return { x: p.a.x + t * px, y: p.a.y + t * py };
}

/**
 * Moves each side of a card outline, found by the general detector, to the straight edge right beside it.
 * A side without a clear edge stays where it is.
 */
export function refineCardQuad(img: PhotoSource, quad: DocumentQuad): DocumentQuad {
  const photo = renderRotatedCanvas(img, 0, 2000);
  const toPhoto = solveInverseHomography(quad, 1, 1);
  const lo = -MARGIN;
  const hi = 1 + MARGIN;
  const wider = [
    mapPoint(toPhoto, lo, lo),
    mapPoint(toPhoto, hi, lo),
    mapPoint(toPhoto, hi, hi),
    mapPoint(toPhoto, lo, hi),
  ] as DocumentQuad;
  const view = warpPerspectiveCanvas(photo, wider);
  const { width: w, height: h } = view;
  const ctx = view.getContext('2d', { willReadFrequently: true });
  if (!ctx) return quad;
  const { data } = ctx.getImageData(0, 0, w, h);

  // Card coordinates 0..1 to a pixel of the view
  const pixel = (x: number, y: number) => {
    const px = Math.max(0, Math.min(w - 1, Math.round(((x - lo) / (hi - lo)) * (w - 1))));
    const py = Math.max(0, Math.min(h - 1, Math.round(((y - lo) / (hi - lo)) * (h - 1))));
    return (py * w + px) * 4;
  };

  const fitSide = (at: 0 | 1, upright: boolean): Line => {
    const point = (along: number, off: number): Point2D =>
      upright ? { x: at + off, y: along } : { x: along, y: at + off };
    const gap = 2.5 / (upright ? w : h);

    // Color difference across the side, for every place along it and every distance from it
    const strength = new Float32Array(SAMPLES * (2 * STEPS + 1));
    for (let s = 0; s < SAMPLES; s++) {
      const along = FROM + ((1 - 2 * FROM) * s) / (SAMPLES - 1);
      for (let o = -STEPS; o <= STEPS; o++) {
        const off = (o / STEPS) * REACH;
        const p = point(along, off - gap);
        const q = point(along, off + gap);
        const i = pixel(p.x, p.y);
        const j = pixel(q.x, q.y);
        const diff =
          Math.abs(data[i] - data[j]) +
          Math.abs(data[i + 1] - data[j + 1]) +
          Math.abs(data[i + 2] - data[j + 2]);
        // Capped, so that a few dark letters do not outweigh an edge along the whole side
        strength[s * (2 * STEPS + 1) + o + STEPS] = Math.min(60, diff);
      }
    }

    let best = 0;
    let line = { start: 0, end: 0 };
    for (let start = -STEPS; start <= STEPS; start++) {
      for (let end = -STEPS; end <= STEPS; end++) {
        let sum = 0;
        for (let s = 0; s < SAMPLES; s++) {
          const o = Math.round(start + ((end - start) * s) / (SAMPLES - 1));
          sum += strength[s * (2 * STEPS + 1) + o + STEPS];
        }
        if (sum > best) {
          best = sum;
          line = { start, end };
        }
      }
    }
    if (best / SAMPLES < 22) line = { start: 0, end: 0 };
    return {
      a: point(FROM, (line.start / STEPS) * REACH),
      b: point(1 - FROM, (line.end / STEPS) * REACH),
    };
  };

  const top = fitSide(0, false);
  const right = fitSide(1, true);
  const bottom = fitSide(1, false);
  const left = fitSide(0, true);
  return [cross(top, left), cross(top, right), cross(bottom, right), cross(bottom, left)].map((p) =>
    mapPoint(toPhoto, p.x, p.y),
  ) as DocumentQuad;
}
