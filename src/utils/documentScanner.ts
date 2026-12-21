import {
  FULL_QUAD,
  type DocumentQuad,
  type FilterMode,
  type Point2D,
  type PreprocessOptions,
} from '../types/ocr';
import { detectDocumentQuadFromRgba } from './objectDetector';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function loadImageFromSource(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar. Pastikan format file valid.'));
    img.src = src;
  });
}

/**
 * Renders the source image rotated by 0/90/180/270 degrees onto a canvas.
 */
export function renderRotatedCanvas(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270,
  maxDimension = 2200,
): HTMLCanvasElement {
  const swapped = rotation === 90 || rotation === 270;
  const rotW = swapped ? img.naturalHeight : img.naturalWidth;
  const rotH = swapped ? img.naturalWidth : img.naturalHeight;
  const scale = Math.min(1, maxDimension / Math.max(rotW, rotH));
  const w = Math.max(1, Math.round(rotW * scale));
  const h = Math.max(1, Math.round(rotH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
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

/**
 * Automatic Object Detection for Paper, e-KTP, SIM, Cards, Receipts, and Books.
 * Delegates to the multi-signal Color-ΔE + Color-Sobel Flood-Fill detector.
 */
export function detectDocumentQuad(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
): { quad: DocumentQuad; detected: boolean } {
  const workCanvas = renderRotatedCanvas(img, rotation, 380);
  const w = workCanvas.width;
  const h = workCanvas.height;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || w < 40 || h < 40) {
    return { quad: FULL_QUAD, detected: false };
  }
  const rgba = ctx.getImageData(0, 0, w, h).data;
  return detectDocumentQuadFromRgba(rgba, w, h);
}

/**
 * Lightweight real-time object detector for live camera viewfinder (~15-25ms per frame).
 */
export function detectDocumentQuadFromVideo(
  video: HTMLVideoElement,
  scratchCanvas: HTMLCanvasElement,
): { quad: DocumentQuad; detected: boolean } {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return { quad: FULL_QUAD, detected: false };

  const scale = Math.min(1, 220 / Math.max(vw, vh));
  const w = Math.max(40, Math.round(vw * scale));
  const h = Math.max(40, Math.round(vh * scale));
  scratchCanvas.width = w;
  scratchCanvas.height = h;
  const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { quad: FULL_QUAD, detected: false };

  ctx.drawImage(video, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  return detectDocumentQuadFromRgba(rgba, w, h);
}

/** Solves 8x8 linear system for exact 3x3 inverse perspective homography */
function solveHomography(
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

function isFullQuad(quad: DocumentQuad | null): boolean {
  if (!quad) return true;
  return (
    quad[0].x <= 0.004 &&
    quad[0].y <= 0.004 &&
    quad[1].x >= 0.996 &&
    quad[1].y <= 0.004 &&
    quad[2].x >= 0.996 &&
    quad[2].y >= 0.996 &&
    quad[3].x <= 0.004 &&
    quad[3].y >= 0.996
  );
}

/** Perspective-flattens the 4-corner paper quad with smooth bilinear sampling */
function warpPerspectiveQuad(sourceCanvas: HTMLCanvasElement, quad: DocumentQuad): HTMLCanvasElement {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;

  const pxQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: clamp01(quad[0].x) * (sw - 1), y: clamp01(quad[0].y) * (sh - 1) },
    { x: clamp01(quad[1].x) * (sw - 1), y: clamp01(quad[1].y) * (sh - 1) },
    { x: clamp01(quad[2].x) * (sw - 1), y: clamp01(quad[2].y) * (sh - 1) },
    { x: clamp01(quad[3].x) * (sw - 1), y: clamp01(quad[3].y) * (sh - 1) },
  ];

  const dist = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);
  const topW = dist(pxQuad[0], pxQuad[1]);
  const botW = dist(pxQuad[3], pxQuad[2]);
  const leftH = dist(pxQuad[0], pxQuad[3]);
  const rightH = dist(pxQuad[1], pxQuad[2]);

  // Compensate mild perspective foreshortening when a sheet is photographed at an angle
  const maxW = Math.max(topW, botW);
  const minW = Math.min(topW, botW);
  const maxH = Math.max(leftH, rightH);
  const minH = Math.min(leftH, rightH);
  const tiltFactorY = maxW > 1 ? Math.min(1.22, Math.max(1, 1 + ((maxW - minW) / maxW) * 0.45)) : 1;
  const tiltFactorX = maxH > 1 ? Math.min(1.22, Math.max(1, 1 + ((maxH - minH) / maxH) * 0.45)) : 1;

  const outW = Math.max(40, Math.round(maxW * tiltFactorX));
  const outH = Math.max(40, Math.round(maxH * tiltFactorY));

  const H = solveHomography(pxQuad, outW - 1, outH - 1);

  const sCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return sourceCanvas;
  const srcData = sCtx.getImageData(0, 0, sw, sh).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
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

/** Fast O(N) separable box blur on a Float32Array */
function boxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const temp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const win = radius * 2 + 1;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = src[row] * (radius + 1);
    for (let x = 1; x <= radius; x++) sum += src[row + Math.min(w - 1, x)];
    for (let x = 0; x < w; x++) {
      temp[row + x] = sum / win;
      sum += src[row + Math.min(w - 1, x + radius + 1)] - src[row + Math.max(0, x - radius)];
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = temp[x] * (radius + 1);
    for (let y = 1; y <= radius; y++) sum += temp[Math.min(h - 1, y) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / win;
      sum += temp[Math.min(h - 1, y + radius + 1) * w + x] - temp[Math.max(0, y - radius) * w + x];
    }
  }

  return out;
}

/** Fast separable morphological dilation (local maximum) to ignore dark ink when estimating paper illumination */
function maxFilter(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const temp = new Float32Array(w * h);
  const out = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let mx = 0;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      for (let k = x0; k <= x1; k++) {
        const v = src[row + k];
        if (v > mx) mx = v;
      }
      temp[row + x] = mx;
    }
  }

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let mx = 0;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      for (let k = y0; k <= y1; k++) {
        const v = temp[k * w + x];
        if (v > mx) mx = v;
      }
      out[y * w + x] = mx;
    }
  }

  return out;
}

/**
 * Estimates smooth per-channel RGB paper illumination using downsampled morphological closing + blur.
 * Completely ignores dark text & headings (ZERO muddy halos!) and auto-white-balances yellow lamp tint to pure #FFFFFF.
 */
function estimateRgbPaperBackground(
  canvas: HTMLCanvasElement,
): { bgR: Float32Array; bgG: Float32Array; bgB: Float32Array; sw: number; sh: number } {
  const sw = Math.max(24, Math.min(180, Math.round(canvas.width / 8)));
  const sh = Math.max(24, Math.min(180, Math.round(canvas.height / 8)));

  const small = document.createElement('canvas');
  small.width = sw;
  small.height = sh;
  const sCtx = small.getContext('2d', { willReadFrequently: true });
  if (!sCtx) {
    const fill = new Float32Array(sw * sh).fill(255);
    return { bgR: fill, bgG: fill, bgB: fill, sw, sh };
  }

  sCtx.imageSmoothingEnabled = true;
  sCtx.imageSmoothingQuality = 'medium';
  sCtx.drawImage(canvas, 0, 0, sw, sh);
  const d = sCtx.getImageData(0, 0, sw, sh).data;
  const total = sw * sh;

  const r = new Float32Array(total);
  const g = new Float32Array(total);
  const b = new Float32Array(total);
  for (let p = 0, i = 0; p < total; p++, i += 4) {
    r[p] = d[i];
    g[p] = d[i + 1];
    b[p] = d[i + 2];
  }

  // Morphological dilation pushes past dark ink/lines onto the true paper surface, then smooths shadows evenly
  const dilateR = Math.max(3, Math.min(9, Math.round(Math.min(sw, sh) * 0.045)));
  const blurR = Math.max(5, Math.min(14, Math.round(Math.min(sw, sh) * 0.075)));

  const bgR = boxBlur(maxFilter(r, sw, sh, dilateR), sw, sh, blurR);
  const bgG = boxBlur(maxFilter(g, sw, sh, dilateR), sw, sh, blurR);
  const bgB = boxBlur(maxFilter(b, sw, sh, dilateR), sw, sh, blurR);

  return { bgR, bgG, bgB, sw, sh };
}

function sampleBilinear(grid: Float32Array, sw: number, sh: number, u: number, v: number): number {
  const gx = u * (sw - 1);
  const gy = v * (sh - 1);
  const x0 = gx | 0;
  const y0 = gy | 0;
  const x1 = Math.min(sw - 1, x0 + 1);
  const y1 = Math.min(sh - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;

  const v00 = grid[y0 * sw + x0];
  const v10 = grid[y0 * sw + x1];
  const v01 = grid[y1 * sw + x0];
  const v11 = grid[y1 * sw + x1];
  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
}

/** Noise-gated 3x3 sharpening: sharpens real text edges while keeping flat white paper 100% spotless */
function applyCleanEdgeSharpen(data: Uint8ClampedArray, w: number, h: number, strength: number): void {
  if (strength <= 0) return;
  const copy = new Uint8ClampedArray(data);
  const threshold = 11;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = (row + x) * 4;
      // Skip already pure-white paper pixels so background never gets grainy
      if (copy[i] > 246 && copy[i + 1] > 246 && copy[i + 2] > 246) continue;
      const up = i - w * 4;
      const dn = i + w * 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[i + c];
        const avg = (copy[up + c] + copy[dn + c] + copy[i - 4 + c] + copy[i + 4 + c]) * 0.25;
        const diff = center - avg;
        if (Math.abs(diff) > threshold) {
          data[i + c] = clampByte(center + diff * strength);
        }
      }
    }
  }
}

/**
 * Complete Document Scanner Pipeline:
 * 1. Rotate
 * 2. Perspective-flatten 4-point auto-detected paper quad
 * 3. Studio-grade enhancement:
 *    - 'none': 100% untouched photo (zero filter)
 *    - 'magic': Snow-white shadow-free paper + vivid ink/stamps + noise-gated crispness
 *    - 'color': Gentle white-balance & brightness lift preserving full photo tone
 *    - 'grayscale': Pure white background + smooth anti-aliased grayscale ink
 *    - 'bw': Smooth anti-aliased high-contrast laser-print black & white (zero jagged fax pixels!)
 */
export function renderDocumentCanvas(
  img: HTMLImageElement,
  options: PreprocessOptions,
  maxDimension = 2000,
): HTMLCanvasElement {
  const rotated = renderRotatedCanvas(img, options.rotation, maxDimension);
  const outCanvas =
    options.quad && !isFullQuad(options.quad)
      ? warpPerspectiveQuad(rotated, options.quad)
      : rotated;

  const { filter } = options;
  if (filter === 'none') {
    return outCanvas;
  }

  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return outCanvas;

  const w = outCanvas.width;
  const h = outCanvas.height;
  const { bgR, bgG, bgB, sw, sh } = estimateRgbPaperBackground(outCanvas);
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;

  const invW = 1 / Math.max(1, w - 1);
  const invH = 1 / Math.max(1, h - 1);

  if (filter === 'ai_clean') {
    // CamScanner-grade "AI Bersih" Document Reconstruction:
    // Removes 100% of shadows, folds, creases, yellow lamp cast, and paper grain so the sheet
    // looks freshly printed on pure #FFFFFF white paper while keeping crisp dark text & vivid color stamps!
    const fineBgR = boxBlur(bgR, sw, sh, Math.max(2, Math.round(Math.min(sw, sh) * 0.025)));
    const fineBgG = boxBlur(bgG, sw, sh, Math.max(2, Math.round(Math.min(sw, sh) * 0.025)));
    const fineBgB = boxBlur(bgB, sw, sh, Math.max(2, Math.round(Math.min(sw, sh) * 0.025)));

    for (let y = 0; y < h; y++) {
      const v = y * invH;
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        const u = x * invW;
        const i = row + x * 4;

        // Dual-scale local paper white reference kills both broad lamp gradients & tight fold shadows
        const lr = Math.max(48, Math.min(sampleBilinear(bgR, sw, sh, u, v), sampleBilinear(fineBgR, sw, sh, u, v) * 1.04));
        const lg = Math.max(48, Math.min(sampleBilinear(bgG, sw, sh, u, v), sampleBilinear(fineBgG, sw, sh, u, v) * 1.04));
        const lb = Math.max(48, Math.min(sampleBilinear(bgB, sw, sh, u, v), sampleBilinear(fineBgB, sw, sh, u, v) * 1.04));

        let r = Math.min(255, (data[i] / lr) * 255);
        let g = Math.min(255, (data[i + 1] / lg) * 255);
        let b = Math.min(255, (data[i + 2] / lb) * 255);

        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const chroma = mx - mn;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        if (lum >= 186 && chroma < 46) {
          // Aggressive clean-paper floor: eliminate gray cast, paper grain, & bleed-through completely to #FFFFFF
          const whiteMix = smoothstep(186, 214, lum);
          r = r + (255 - r) * whiteMix;
          g = g + (255 - g) * whiteMix;
          b = b + (255 - b) * whiteMix;
        } else {
          // Deepen ink & lines cleanly while keeping smooth anti-aliased edges (never jagged!)
          const norm = Math.max(0, Math.min(1, lum / 255));
          const targetLum = Math.pow(norm, 1.82) * 242;
          const scale = lum > 1 ? targetLum / lum : 0;
          r = r * scale;
          g = g * scale;
          b = b * scale;

          // Preserve vivid stamps, signatures, logos & colored headers
          if (chroma >= 24) {
            const avg = (r + g + b) / 3;
            r = avg + (r - avg) * 1.32;
            g = avg + (g - avg) * 1.32;
            b = avg + (b - avg) * 1.32;
          } else {
            // Pull neutral gray ink cleanly toward crisp charcoal/black
            const mono = 0.299 * r + 0.587 * g + 0.114 * b;
            r = r * 0.35 + mono * 0.65;
            g = g * 0.35 + mono * 0.65;
            b = b * 0.35 + mono * 0.65;
          }
        }

        data[i] = clampByte(r);
        data[i + 1] = clampByte(g);
        data[i + 2] = clampByte(b);
      }
    }

    // Isolated 1px dark speckle cleanup on spotless white paper
    const snap = new Uint8ClampedArray(data);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = (row + x) * 4;
        if (snap[i] < 235) {
          const whiteNeighbors =
            (snap[i - 4] > 246 ? 1 : 0) +
            (snap[i + 4] > 246 ? 1 : 0) +
            (snap[i - w * 4] > 246 ? 1 : 0) +
            (snap[i + w * 4] > 246 ? 1 : 0);
          if (whiteNeighbors === 4) {
            data[i] = 255;
            data[i + 1] = 255;
            data[i + 2] = 255;
          }
        }
      }
    }

    applyCleanEdgeSharpen(data, w, h, 0.52);
  } else if (filter === 'magic') {
    // Check whether the document background is colored (e.g. blue e-KTP / SIM / colorful card)
    // or neutral white/cream paper so e-KTP keeps crisp authentic blue while white paper turns spotless #FFFFFF!
    let chromaSum = 0;
    const bgCount = sw * sh;
    for (let k = 0; k < bgCount; k++) {
      const mx = Math.max(bgR[k], bgG[k], bgB[k]);
      const mn = Math.min(bgR[k], bgG[k], bgB[k]);
      chromaSum += mx - mn;
    }
    const isColoredCard = chromaSum / Math.max(1, bgCount) >= 34;

    if (isColoredCard) {
      // Smart Color-Card Clarity (ideal for blue e-KTP, SIM, BPJS, photo ID cards):
      // Equalizes shadows via luminance ONLY so card colors stay vivid & natural, never bleached!
      for (let y = 0; y < h; y++) {
        const v = y * invH;
        const row = y * w * 4;
        for (let x = 0; x < w; x++) {
          const u = x * invW;
          const i = row + x * 4;

          const lr = sampleBilinear(bgR, sw, sh, u, v);
          const lg = sampleBilinear(bgG, sw, sh, u, v);
          const lb = sampleBilinear(bgB, sw, sh, u, v);
          const localBgLum = Math.max(75, 0.299 * lr + 0.587 * lg + 0.114 * lb);
          const gain = Math.min(1.42, 1 + (235 / localBgLum - 1) * 0.55);

          let r = data[i] * gain;
          let g = data[i + 1] * gain;
          let b = data[i + 2] * gain;

          // Subtle crisp S-curve contrast without distorting hue
          const avg = (r + g + b) / 3;
          r = avg + (r - avg) * 1.1;
          g = avg + (g - avg) * 1.1;
          b = avg + (b - avg) * 1.1;

          data[i] = clampByte(r);
          data[i + 1] = clampByte(g);
          data[i + 2] = clampByte(b);
        }
      }
      applyCleanEdgeSharpen(data, w, h, 0.32);
    } else {
      // Pro Studio "Putih Bersih" for white/cream paper:
      // Pure #FFFFFF shadow-free background, deep crisp black ink, vivid preserved colored stamps/logos
      for (let y = 0; y < h; y++) {
        const v = y * invH;
        const row = y * w * 4;
        for (let x = 0; x < w; x++) {
          const u = x * invW;
          const i = row + x * 4;

          const lr = Math.max(55, sampleBilinear(bgR, sw, sh, u, v));
          const lg = Math.max(55, sampleBilinear(bgG, sw, sh, u, v));
          const lb = Math.max(55, sampleBilinear(bgB, sw, sh, u, v));

          let r = Math.min(255, (data[i] / lr) * 255);
          let g = Math.min(255, (data[i + 1] / lg) * 255);
          let b = Math.min(255, (data[i + 2] / lb) * 255);

          const mx = Math.max(r, g, b);
          const mn = Math.min(r, g, b);
          const chroma = mx - mn;
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;

          if (lum > 206 && chroma < 42) {
            // Pull near-white paper & faint creases cleanly to spotless #FFFFFF
            const whiteMix = smoothstep(206, 232, lum);
            r = r + (255 - r) * whiteMix;
            g = g + (255 - g) * whiteMix;
            b = b + (255 - b) * whiteMix;
          } else if (lum < 208) {
            // Deepen dark ink & fine lines for high-contrast readability
            const norm = lum / 255;
            const targetLum = Math.pow(norm, 1.48) * 255;
            const scale = lum > 1 ? targetLum / lum : 0;
            r = r * scale;
            g = g * scale;
            b = b * scale;

            if (chroma > 20) {
              const avg = (r + g + b) / 3;
              r = avg + (r - avg) * 1.24;
              g = avg + (g - avg) * 1.24;
              b = avg + (b - avg) * 1.24;
            }
          }

          data[i] = clampByte(r);
          data[i + 1] = clampByte(g);
          data[i + 2] = clampByte(b);
        }
      }
      applyCleanEdgeSharpen(data, w, h, 0.42);
    }
  } else if (filter === 'color') {
    // Daylight Studio Enhance: balanced shadow lift + crisp contrast + natural vivid colors
    for (let y = 0; y < h; y++) {
      const v = y * invH;
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        const u = x * invW;
        const i = row + x * 4;

        const lr = Math.max(65, sampleBilinear(bgR, sw, sh, u, v));
        const lg = Math.max(65, sampleBilinear(bgG, sw, sh, u, v));
        const lb = Math.max(65, sampleBilinear(bgB, sw, sh, u, v));

        let r = data[i] * (1 + (252 / lr - 1) * 0.68);
        let g = data[i + 1] * (1 + (252 / lg - 1) * 0.68);
        let b = data[i + 2] * (1 + (252 / lb - 1) * 0.68);

        // Gentle S-curve clarity & subtle saturation boost
        const avg = (r + g + b) / 3;
        r = (r - 128) * 1.07 + 128;
        g = (g - 128) * 1.07 + 128;
        b = (b - 128) * 1.07 + 128;
        r = avg + (r - avg) * 1.12;
        g = avg + (g - avg) * 1.12;
        b = avg + (b - avg) * 1.12;

        data[i] = clampByte(r);
        data[i + 1] = clampByte(g);
        data[i + 2] = clampByte(b);
      }
    }
    applyCleanEdgeSharpen(data, w, h, 0.28);
  } else if (filter === 'grayscale') {
    // Spotless pure white paper + smooth high-clarity grayscale ink
    for (let y = 0; y < h; y++) {
      const v = y * invH;
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        const u = x * invW;
        const i = row + x * 4;

        const lr = Math.max(55, sampleBilinear(bgR, sw, sh, u, v));
        const lg = Math.max(55, sampleBilinear(bgG, sw, sh, u, v));
        const lb = Math.max(55, sampleBilinear(bgB, sw, sh, u, v));

        const r = Math.min(255, (data[i] / lr) * 255);
        const g = Math.min(255, (data[i + 1] / lg) * 255);
        const b = Math.min(255, (data[i + 2] / lb) * 255);
        let lum = 0.299 * r + 0.587 * g + 0.114 * b;

        if (lum > 208) {
          lum = lum + (255 - lum) * smoothstep(208, 232, lum);
        } else {
          lum = Math.pow(lum / 255, 1.42) * 255;
        }

        const byte = clampByte(lum);
        data[i] = byte;
        data[i + 1] = byte;
        data[i + 2] = byte;
      }
    }
    applyCleanEdgeSharpen(data, w, h, 0.36);
  } else if (filter === 'bw') {
    // Laser-Scan Black & White (pure snow-white paper + razor-sharp smooth dark ink, zero fax speckles)
    for (let y = 0; y < h; y++) {
      const v = y * invH;
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        const u = x * invW;
        const i = row + x * 4;

        const lr = Math.max(55, sampleBilinear(bgR, sw, sh, u, v));
        const lg = Math.max(55, sampleBilinear(bgG, sw, sh, u, v));
        const lb = Math.max(55, sampleBilinear(bgB, sw, sh, u, v));

        const r = Math.min(255, (data[i] / lr) * 255);
        const g = Math.min(255, (data[i + 1] / lg) * 255);
        const b = Math.min(255, (data[i + 2] / lb) * 255);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        const t = smoothstep(148, 206, lum);
        const val = clampByte(8 + t * 247);
        data[i] = val;
        data[i + 1] = val;
        data[i + 2] = val;
      }
    }
    applyCleanEdgeSharpen(data, w, h, 0.24);
  }

  ctx.putImageData(imageData, 0, 0);
  return outCanvas;
}

export function createThumbnailDataUrl(sourceCanvas: HTMLCanvasElement, maxSize = 140): string {
  const scale = Math.min(1, maxSize / Math.max(sourceCanvas.width, sourceCanvas.height));
  const w = Math.max(1, Math.round(sourceCanvas.width * scale));
  const h = Math.max(1, Math.round(sourceCanvas.height * scale));
  const thumb = document.createElement('canvas');
  thumb.width = w;
  thumb.height = h;
  const ctx = thumb.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  return thumb.toDataURL('image/jpeg', 0.76);
}

/**
 * Generates real miniature preview thumbnails for all 5 document filter modes
 * (Tanpa Filter, Putih Bersih, Cerahkan, Abu-abu, Hitam Putih).
 */
export function generateFilterPreviews(
  img: HTMLImageElement,
  options: PreprocessOptions,
): Record<FilterMode, string> {
  const modes: FilterMode[] = ['ai_clean', 'magic', 'color', 'grayscale', 'bw', 'none'];
  const result = {} as Record<FilterMode, string>;

  for (const mode of modes) {
    try {
      const mini = renderDocumentCanvas(img, { ...options, filter: mode }, 180);
      result[mode] = mini.toDataURL('image/jpeg', 0.78);
    } catch {
      result[mode] = '';
    }
  }
  return result;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
