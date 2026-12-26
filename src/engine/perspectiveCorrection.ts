import type { DocumentQuad, Point2D } from '../types/ocr';
import { createCanvas, photoSize, type PhotoSource } from './canvas';

export function isFullQuad(quad: DocumentQuad | null): boolean {
  if (!quad) return true;
  const whole = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  // Corners can lie outside the photo when a tilted page was straightened, and that is not the whole photo
  return quad.every((p, i) => Math.abs(p.x - whole[i][0]) <= 0.004 && Math.abs(p.y - whole[i][1]) <= 0.004);
}

/** Size of the photo once rotated, and made smaller when a side is longer than maxDimension */
export function rotatedSize(
  img: PhotoSource,
  rotation: 0 | 90 | 180 | 270,
  maxDimension: number,
): { width: number; height: number } {
  const photo = photoSize(img);
  const swapped = rotation === 90 || rotation === 270;
  const rotW = swapped ? photo.height : photo.width;
  const rotH = swapped ? photo.width : photo.height;
  const scale = Math.min(1, maxDimension / Math.max(1, Math.max(rotW, rotH)));
  return {
    width: Math.max(1, Math.round(rotW * scale)),
    height: Math.max(1, Math.round(rotH * scale)),
  };
}

/**
 * Renders the source image rotated by 0/90/180/270 degrees onto a high-resolution canvas.
 */
export function renderRotatedCanvas(
  img: PhotoSource,
  rotation: 0 | 90 | 180 | 270,
  maxDimension = 2600,
): HTMLCanvasElement {
  const swapped = rotation === 90 || rotation === 270;
  const { width: w, height: h } = rotatedSize(img, rotation, maxDimension);

  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(w / 2, h / 2);
  ctx.rotate((rotation * Math.PI) / 180);

  const drawW = swapped ? h : w;
  const drawH = swapped ? w : h;
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  return canvas;
}

/** Solves exact 8x8 linear system for 3x3 inverse projective homography (dst -> src) */
export function solveInverseHomography(
  src: [Point2D, Point2D, Point2D, Point2D],
  dstW: number,
  dstH: number,
): number[] {
  const dst: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: dstW, y: 0 },
    { x: dstW, y: dstH },
    { x: 0, y: dstH },
  ];

  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const u = dst[i].x;
    const v = dst[i].y;
    const x = src[i].x;
    const y = src[i].y;
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivotRow][col])) pivotRow = row;
    }
    [A[col], A[pivotRow]] = [A[pivotRow], A[col]];
    [b[col], b[pivotRow]] = [b[pivotRow], b[col]];

    const pivot = A[col][col];
    if (Math.abs(pivot) < 1e-10) return [1, 0, 0, 0, 1, 0, 0, 0, 1];

    for (let j = col; j < n; j++) A[col][j] /= pivot;
    b[col] /= pivot;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      for (let j = col; j < n; j++) A[row][j] -= factor * A[col][j];
      b[row] -= factor * b[col];
    }
  }

  return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
}

/**
 * Projective 3D Rectangle Aspect-Ratio Estimator (Zhang's method):
 * Recovers authentic physical width/height proportions of tilted sheets (e.g. A4, F4, ID cards)
 * directly from the 4 perspective-projected corners relative to the optical image center.
 */
export function estimateProjectedDimensions(
  pxQuad: [Point2D, Point2D, Point2D, Point2D],
  imgW: number,
  imgH: number,
): { outW: number; outH: number } {
  const dist = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);
  const topW = dist(pxQuad[0], pxQuad[1]);
  const botW = dist(pxQuad[3], pxQuad[2]);
  const leftH = dist(pxQuad[0], pxQuad[3]);
  const rightH = dist(pxQuad[1], pxQuad[2]);

  const maxW = Math.max(40, Math.max(topW, botW));
  const maxH = Math.max(40, Math.max(leftH, rightH));
  const minW = Math.max(1, Math.min(topW, botW));
  const minH = Math.max(1, Math.min(leftH, rightH));

  // Center coordinates relative to optical axis (u0, v0)
  const u0 = imgW * 0.5;
  const v0 = imgH * 0.5;
  const m1x = pxQuad[0].x - u0, m1y = pxQuad[0].y - v0;
  const m2x = pxQuad[1].x - u0, m2y = pxQuad[1].y - v0;
  const m3x = pxQuad[3].x - u0, m3y = pxQuad[3].y - v0;
  const m4x = pxQuad[2].x - u0, m4y = pxQuad[2].y - v0;

  const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
  const denom = cross(m2x - m4x, m2y - m4y, m3x - m4x, m3y - m4y);
  let targetAspect: number | null = null;

  if (Math.abs(denom) > 1e-3) {
    const k2 = cross(m1x - m4x, m1y - m4y, m3x - m4x, m3y - m4y) / denom;
    const k3 = cross(m2x - m4x, m2y - m4y, m1x - m4x, m1y - m4y) / denom;

    if (k2 > 0.25 && k2 < 4 && k3 > 0.25 && k3 < 4 && Math.abs(k2 - 1) + Math.abs(k3 - 1) > 0.03) {
      const fSqNum =
        -((k3 * m3y - m1y) * (k2 * m2y - m1y) + (k3 * m3x - m1x) * (k2 * m2x - m1x));
      const fSqDen = (k3 - 1) * (k2 - 1);
      if (Math.abs(fSqDen) > 1e-4) {
        const fSq = fSqNum / fSqDen;
        const minF = Math.min(imgW, imgH) * 0.45;
        const maxF = Math.max(imgW, imgH) * 4.0;
        if (fSq > minF * minF && fSq < maxF * maxF) {
          const wSq =
            Math.pow(k2 * m2x - m1x, 2) + Math.pow(k2 * m2y - m1y, 2) + Math.pow(k2 - 1, 2) * fSq;
          const hSq =
            Math.pow(k3 * m3x - m1x, 2) + Math.pow(k3 * m3y - m1y, 2) + Math.pow(k3 - 1, 2) * fSq;
          if (wSq > 1 && hSq > 1) {
            const ar = Math.sqrt(wSq / hSq);
            const rawAr = maxW / maxH;
            // Accept projective aspect ratio only within tight natural bounds so tilted shots never stretch/squish
            if (ar > rawAr * 0.78 && ar < rawAr * 1.28) {
              targetAspect = ar;
            }
          }
        }
      }
    }
  }

  if (targetAspect !== null) {
    if (targetAspect >= 1) {
      return {
        outW: Math.max(40, Math.round(maxW)),
        outH: Math.max(40, Math.round(maxW / targetAspect)),
      };
    }
    return {
      outW: Math.max(40, Math.round(maxH * targetAspect)),
      outH: Math.max(40, Math.round(maxH)),
    };
  }

  // Smooth foreshortening compensation fallback when near-frontoparallel
  const tiltY = Math.min(1.24, Math.max(1, 1 + ((maxW - minW) / maxW) * 0.45));
  const tiltX = Math.min(1.24, Math.max(1, 1 + ((maxH - minH) / maxH) * 0.45));
  return {
    outW: Math.max(40, Math.round(maxW * tiltX)),
    outH: Math.max(40, Math.round(maxH * tiltY)),
  };
}

/**
 * High-resolution Inverse Homography Perspective Transformation with smooth bilinear sampling.
 */
export function warpPerspectiveCanvas(
  sourceCanvas: HTMLCanvasElement,
  quad: DocumentQuad,
): HTMLCanvasElement {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;

  const pxQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: quad[0].x * (sw - 1), y: quad[0].y * (sh - 1) },
    { x: quad[1].x * (sw - 1), y: quad[1].y * (sh - 1) },
    { x: quad[2].x * (sw - 1), y: quad[2].y * (sh - 1) },
    { x: quad[3].x * (sw - 1), y: quad[3].y * (sh - 1) },
  ];

  const { outW, outH } = estimateProjectedDimensions(pxQuad, sw, sh);
  const H = solveInverseHomography(pxQuad, outW - 1, outH - 1);

  const sCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return sourceCanvas;
  const srcData = sCtx.getImageData(0, 0, sw, sh).data;

  const outCanvas = createCanvas(outW, outH);
  const oCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!oCtx) return sourceCanvas;
  const outImg = oCtx.createImageData(outW, outH);
  const dstData = outImg.data;

  const h0 = H[0], h1 = H[1], h2 = H[2];
  const h3 = H[3], h4 = H[4], h5 = H[5];
  const h6 = H[6], h7 = H[7], h8 = H[8];

  for (let y = 0; y < outH; y++) {
    const h1y2 = h1 * y + h2;
    const h4y5 = h4 * y + h5;
    const h7y8 = h7 * y + h8;
    const rowOffset = y * outW * 4;

    for (let x = 0; x < outW; x++) {
      const denom = h6 * x + h7y8;
      const sx = (h0 * x + h1y2) / denom;
      const sy = (h3 * x + h4y5) / denom;
      const dstIdx = rowOffset + x * 4;

      if (sx < 0 || sy < 0 || sx >= sw - 1 || sy >= sh - 1) {
        if (sx < -2 || sy < -2 || sx > sw + 1 || sy > sh + 1) {
          // Outside the photo: blank paper
          dstData.fill(255, dstIdx, dstIdx + 4);
          continue;
        }
        const cx = Math.max(0, Math.min(sw - 1, Math.round(sx)));
        const cy = Math.max(0, Math.min(sh - 1, Math.round(sy)));
        const si = (cy * sw + cx) * 4;
        dstData[dstIdx] = srcData[si];
        dstData[dstIdx + 1] = srcData[si + 1];
        dstData[dstIdx + 2] = srcData[si + 2];
        dstData[dstIdx + 3] = 255;
        continue;
      }

      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const fx1 = 1 - fx;
      const fy1 = 1 - fy;

      const i00 = (y0 * sw + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + sw * 4;
      const i11 = i01 + 4;

      const w00 = fx1 * fy1;
      const w10 = fx * fy1;
      const w01 = fx1 * fy;
      const w11 = fx * fy;

      dstData[dstIdx] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
      dstData[dstIdx + 1] = srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11;
      dstData[dstIdx + 2] = srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11;
      dstData[dstIdx + 3] = 255;
    }
  }

  oCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Projection-Profile Fine Deskew Estimator (-4.0° .. +4.0°):
 * Measures horizontal ink projection variance across candidate angles to straighten
 * slightly skewed full-frame text documents before OCR!
 */
export function estimateFineDeskewAngle(canvas: HTMLCanvasElement): number {
  const maxS = 1000;
  const scale = Math.min(1, maxS / Math.max(canvas.width, canvas.height));
  const w = Math.max(40, Math.round(canvas.width * scale));
  const h = Math.max(40, Math.round(canvas.height * scale));

  const work = createCanvas(w, h);
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 0;
  ctx.drawImage(canvas, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;

  // A heavily blurred copy gives the local paper brightness, so shadows are not counted as ink
  const small = createCanvas(Math.max(2, Math.round(w / 40)), Math.max(2, Math.round(h / 40)));
  const smallCtx = small.getContext('2d');
  if (!smallCtx) return 0;
  smallCtx.imageSmoothingQuality = 'high';
  smallCtx.drawImage(work, 0, 0, small.width, small.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, w, h);
  const paper = ctx.getImageData(0, 0, w, h).data;

  // Build dark-ink point sample list (skip margins)
  const inkPts: { x: number; y: number }[] = [];
  const mx = Math.round(w * 0.06);
  const my = Math.round(h * 0.06);
  for (let y = my; y < h - my; y++) {
    const row = y * w;
    for (let x = mx; x < w - mx; x += 2) {
      const i = (row + x) * 4;
      const lum = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      const paperLum = (paper[i] * 77 + paper[i + 1] * 150 + paper[i + 2] * 29) >> 8;
      if (lum < paperLum * 0.75) {
        inkPts.push({ x: x - w * 0.5, y: y - h * 0.5 });
      }
    }
  }

  if (inkPts.length < 40 || inkPts.length > w * h * 0.16) return 0;

  let bestAngle = 0;
  let bestVar = -1;
  let zeroVar = 0;
  const bins = new Int32Array(h);

  for (let deg = -4.0; deg <= 4.01; deg += 0.2) {
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    bins.fill(0);

    for (let k = 0; k < inkPts.length; k++) {
      const pt = inkPts[k];
      const ry = Math.round(pt.x * sinA + pt.y * cosA + h * 0.5);
      if (ry >= 0 && ry < h) bins[ry]++;
    }

    let score = 0;
    for (let y = 1; y < h; y++) {
      const diff = bins[y] - bins[y - 1];
      score += diff * diff;
    }

    if (Math.abs(deg) < 0.01) zeroVar = score;
    if (score > bestVar) {
      bestVar = score;
      bestAngle = deg;
    }
  }

  // Only deskew if variance improves meaningfully (>12%) over 0°
  if (Math.abs(bestAngle) < 0.3 || bestVar < zeroVar * 1.12) return 0;
  return bestAngle;
}

/** Rotates a document canvas by a subtle deskew angle with clean white paper margin fill */
export function applyFineDeskewCanvas(
  sourceCanvas: HTMLCanvasElement,
  angleDeg: number,
): HTMLCanvasElement {
  if (Math.abs(angleDeg) < 0.25) return sourceCanvas;
  const out = createCanvas(sourceCanvas.width, sourceCanvas.height);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return sourceCanvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(out.width * 0.5, out.height * 0.5);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.drawImage(sourceCanvas, -sourceCanvas.width * 0.5, -sourceCanvas.height * 0.5);
  return out;
}
