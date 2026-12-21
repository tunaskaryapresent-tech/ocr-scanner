import { FULL_QUAD, type DocumentQuad, type Point2D, type PreprocessOptions } from '../types/ocr';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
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

function quadArea(quad: DocumentQuad): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function isConvexQuad(quad: DocumentQuad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const p0 = quad[i];
    const p1 = quad[(i + 1) % 4];
    const p2 = quad[(i + 2) % 4];
    const cross = (p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x);
    if (Math.abs(cross) < 1e-6) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

function orderQuadPoints(pts: Point2D[]): DocumentQuad {
  let tl = pts[0];
  let tr = pts[0];
  let br = pts[0];
  let bl = pts[0];

  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;

  for (const p of pts) {
    const sum = p.x + p.y;
    const diff = p.x - p.y;
    if (sum < minSum) {
      minSum = sum;
      tl = p;
    }
    if (sum > maxSum) {
      maxSum = sum;
      br = p;
    }
    if (diff > maxDiff) {
      maxDiff = diff;
      tr = p;
    }
    if (diff < minDiff) {
      minDiff = diff;
      bl = p;
    }
  }

  return [tl, tr, br, bl];
}

function computeOtsu(hist: Uint32Array, total: number): number {
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const d = mB - mF;
    const v = wB * wF * d * d;
    if (v > maxVar) {
      maxVar = v;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Automatically detects the 4 corners of a paper document in a photo.
 * Uses a fast dual-pass CV pipeline (border-aware paper region segmentation + Sobel edge envelope).
 * Returns `{ quad, detected }` where `detected=true` means a distinct paper boundary was found.
 */
export function detectDocumentQuad(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
): { quad: DocumentQuad; detected: boolean } {
  const workCanvas = renderRotatedCanvas(img, rotation, 320);
  const w = workCanvas.width;
  const h = workCanvas.height;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || w < 32 || h < 32) {
    return { quad: FULL_QUAD, detected: false };
  }

  const rgba = ctx.getImageData(0, 0, w, h).data;
  const total = w * h;
  const luma = new Uint8Array(total);
  const sat = new Uint8Array(total);
  const hist = new Uint32Array(256);

  for (let p = 0, i = 0; p < total; p++, i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    luma[p] = y;
    sat[p] = mx > 0 ? Math.round(((mx - mn) * 255) / mx) : 0;
    hist[y]++;
  }

  // 3x3 Gaussian-like smooth on luma to suppress paper text/grain
  const smooth = new Uint8Array(total);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      smooth[idx] =
        (luma[idx - w - 1] +
          2 * luma[idx - w] +
          luma[idx - w + 1] +
          2 * luma[idx - 1] +
          4 * luma[idx] +
          2 * luma[idx + 1] +
          luma[idx + w - 1] +
          2 * luma[idx + w] +
          luma[idx + w + 1]) >>
        4;
    }
  }

  // Estimate border brightness vs center brightness to check if paper sits on a darker/colored surface
  let borderSum = 0;
  let borderCount = 0;
  let centerSum = 0;
  let centerCount = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const isBorder = x < w * 0.06 || x > w * 0.94 || y < h * 0.06 || y > h * 0.94;
      const isCenter = x > w * 0.28 && x < w * 0.72 && y > h * 0.28 && y < h * 0.72;
      const v = smooth[y * w + x];
      if (isBorder) {
        borderSum += v;
        borderCount++;
      } else if (isCenter) {
        centerSum += v;
        centerCount++;
      }
    }
  }

  const borderMean = borderSum / Math.max(1, borderCount);
  const centerMean = centerSum / Math.max(1, centerCount);

  // Pass 1: Bright low-saturation paper region segmentation (works best for white/cream paper on desk/floor)
  if (centerMean - borderMean > 18) {
    const otsu = computeOtsu(hist, total);
    const paperThresh = Math.max(otsu - 10, Math.round((borderMean + centerMean) * 0.48));

    const mask = new Uint8Array(total);
    for (let p = 0; p < total; p++) {
      if (smooth[p] >= paperThresh && sat[p] < 95) {
        mask[p] = 1;
      }
    }

    // Find largest connected component via iterative BFS
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let bestComp: number[] = [];

    for (let p = 0; p < total; p++) {
      if (!mask[p] || visited[p]) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = p;
      visited[p] = 1;
      const comp: number[] = [];

      while (head < tail) {
        const cur = queue[head++];
        comp.push(cur);
        const cx = cur % w;
        const cy = (cur - cx) / w;

        if (cx > 0 && mask[cur - 1] && !visited[cur - 1]) {
          visited[cur - 1] = 1;
          queue[tail++] = cur - 1;
        }
        if (cx < w - 1 && mask[cur + 1] && !visited[cur + 1]) {
          visited[cur + 1] = 1;
          queue[tail++] = cur + 1;
        }
        if (cy > 0 && mask[cur - w] && !visited[cur - w]) {
          visited[cur - w] = 1;
          queue[tail++] = cur - w;
        }
        if (cy < h - 1 && mask[cur + w] && !visited[cur + w]) {
          visited[cur + w] = 1;
          queue[tail++] = cur + w;
        }
      }

      if (comp.length > bestComp.length) {
        bestComp = comp;
      }
    }

    const areaRatio = bestComp.length / total;
    if (areaRatio >= 0.14 && areaRatio <= 0.94) {
      const boundaryPts: Point2D[] = [];
      for (const idx of bestComp) {
        const x = idx % w;
        const y = (idx - x) / w;
        if (
          x === 0 ||
          x === w - 1 ||
          y === 0 ||
          y === h - 1 ||
          !mask[idx - 1] ||
          !mask[idx + 1] ||
          !mask[idx - w] ||
          !mask[idx + w]
        ) {
          boundaryPts.push({ x: x / (w - 1), y: y / (h - 1) });
        }
      }

      if (boundaryPts.length >= 16) {
        const candidate = orderQuadPoints(boundaryPts);
        const qArea = quadArea(candidate);
        if (isConvexQuad(candidate) && qArea >= 0.14 && qArea <= 0.96) {
          return { quad: candidate, detected: true };
        }
      }
    }
  }

  // Pass 2: Sobel edge envelope fallback (handles textured/colored documents or light desks)
  const edges = new Uint16Array(total);
  let maxGrad = 0;
  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      const i = row + x;
      const gx =
        -smooth[i - w - 1] +
        smooth[i - w + 1] -
        2 * smooth[i - 1] +
        2 * smooth[i + 1] -
        smooth[i + w - 1] +
        smooth[i + w + 1];
      const gy =
        -smooth[i - w - 1] -
        2 * smooth[i - w] -
        smooth[i - w + 1] +
        smooth[i + w - 1] +
        2 * smooth[i + w] +
        smooth[i + w + 1];
      const mag = Math.abs(gx) + Math.abs(gy);
      edges[i] = mag;
      if (mag > maxGrad) maxGrad = mag;
    }
  }

  if (maxGrad > 90) {
    const edgeThreshold = maxGrad * 0.28;
    const edgePts: Point2D[] = [];
    for (let y = 2; y < h - 2; y++) {
      const row = y * w;
      for (let x = 2; x < w - 2; x++) {
        if (edges[row + x] >= edgeThreshold) {
          edgePts.push({ x: x / (w - 1), y: y / (h - 1) });
        }
      }
    }

    if (edgePts.length >= 40) {
      const candidate = orderQuadPoints(edgePts);
      const qArea = quadArea(candidate);
      const isAlmostFull =
        candidate[0].x < 0.03 &&
        candidate[0].y < 0.03 &&
        candidate[2].x > 0.97 &&
        candidate[2].y > 0.97;

      if (!isAlmostFull && isConvexQuad(candidate) && qArea >= 0.22 && qArea <= 0.93) {
        return { quad: candidate, detected: true };
      }
    }
  }

  return { quad: FULL_QUAD, detected: false };
}

/**
 * Solves an 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
 * Used to compute the exact 3x3 inverse perspective homography matrix.
 */
function solveHomography(src: [Point2D, Point2D, Point2D, Point2D], dstW: number, dstH: number): number[] {
  // Maps destination rectangle (0,0)-(dstW,0)-(dstW,dstH)-(0,dstH) -> source pixel coordinates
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
      if (Math.abs(A[row][col]) > Math.abs(A[pivotRow][col])) {
        pivotRow = row;
      }
    }
    [A[col], A[pivotRow]] = [A[pivotRow], A[col]];
    [b[col], b[pivotRow]] = [b[pivotRow], b[col]];

    const pivot = A[col][col];
    if (Math.abs(pivot) < 1e-10) {
      return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    }

    for (let j = col; j < n; j++) A[col][j] /= pivot;
    b[col] /= pivot;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      for (let j = col; j < n; j++) {
        A[row][j] -= factor * A[col][j];
      }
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

/**
 * Perspective-flattens the chosen 4-point paper quad into a straight rectangular canvas
 * using bilinear interpolation for sharp, clean output.
 */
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

  const outW = Math.max(40, Math.round(Math.max(topW, botW)));
  const outH = Math.max(40, Math.round(Math.max(leftH, rightH)));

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

/**
 * Fast O(N) separable box blur on a single-channel Float32Array to estimate local paper illumination.
 */
function boxBlurChannel(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const temp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const win = radius * 2 + 1;

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = src[row] * (radius + 1);
    for (let x = 1; x <= radius; x++) {
      sum += src[row + Math.min(w - 1, x)];
    }
    for (let x = 0; x < w; x++) {
      temp[row + x] = sum / win;
      const addIdx = Math.min(w - 1, x + radius + 1);
      const remIdx = Math.max(0, x - radius);
      sum += src[row + addIdx] - src[row + remIdx];
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sum = temp[x] * (radius + 1);
    for (let y = 1; y <= radius; y++) {
      sum += temp[Math.min(h - 1, y) * w + x];
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / win;
      const addY = Math.min(h - 1, y + radius + 1);
      const remY = Math.max(0, y - radius);
      sum += temp[addY * w + x] - temp[remY * w + x];
    }
  }

  return out;
}

/**
 * Fast 3x3 Unsharp Mask sharpening to make photographed text crisp and legible.
 */
function applyUnsharpMask(data: Uint8ClampedArray, w: number, h: number, amount: number): void {
  if (amount <= 0) return;
  const copy = new Uint8ClampedArray(data);
  const strength = amount * 0.9;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = (row + x) * 4;
      const up = i - w * 4;
      const dn = i + w * 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[i + c];
        const avg = (copy[up + c] + copy[dn + c] + copy[i - 4 + c] + copy[i + 4 + c]) * 0.25;
        data[i + c] = clampByte(center + (center - avg) * strength);
      }
    }
  }
}

/**
 * Complete Document Scanner Pipeline:
 * 1. Rotate
 * 2. Perspective-flatten 4-point paper quad (auto-cropped or user-adjusted)
 * 3. Crystal-clear enhancement (shadow removal, white paper normalization, contrast, unsharp mask)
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

  const { filter, contrast, sharpness } = options;
  if (filter === 'original' && contrast === 0 && sharpness === 0) {
    return outCanvas;
  }

  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return outCanvas;

  const w = outCanvas.width;
  const h = outCanvas.height;
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;
  const total = w * h;

  const cVal = contrast * 2.0;
  const contrastFactor = (259 * (cVal + 255)) / (255 * (259 - cVal));

  if (filter === 'magic' || filter === 'bw') {
    // Illumination normalization: divides image by local smoothed background to erase shadows
    const luma = new Float32Array(total);
    for (let p = 0, i = 0; p < total; p++, i += 4) {
      luma[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }

    const blurRadius = Math.max(12, Math.min(36, Math.round(Math.min(w, h) * 0.032)));
    const bg = boxBlurChannel(luma, w, h, blurRadius);

    if (filter === 'magic') {
      // Crystal-clear white paper + vivid dark ink & preserved colored stamps/headers
      for (let p = 0, i = 0; p < total; p++, i += 4) {
        const localBg = Math.max(55, bg[p]);
        const gain = 252 / localBg;

        let r = data[i] * gain;
        let g = data[i + 1] * gain;
        let b = data[i + 2] * gain;

        // Clean paper white clipping & ink deepening
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum > 224) {
          // Smoothly push paper background to pure clean white
          const t = Math.min(1, (lum - 224) / 24);
          r = r + (255 - r) * t;
          g = g + (255 - g) * t;
          b = b + (255 - b) * t;
        } else if (lum < 175) {
          // Deepen ink strokes for scanner-like clarity
          const boost = 1.18;
          r = (r - 175) * boost + 175;
          g = (g - 175) * boost + 175;
          b = (b - 175) * boost + 175;
        }

        data[i] = clampByte(contrastFactor * (r - 128) + 128);
        data[i + 1] = clampByte(contrastFactor * (g - 128) + 128);
        data[i + 2] = clampByte(contrastFactor * (b - 128) + 128);
      }
    } else {
      // Adaptive B&W (shadow-free crisp black text on pure white)
      const bias = 18 - contrast * 0.28;
      for (let p = 0, i = 0; p < total; p++, i += 4) {
        const localBg = Math.max(40, bg[p]);
        const normalized = (luma[p] / localBg) * 255;
        const val = normalized < 255 - bias ? 0 : 255;
        data[i] = val;
        data[i + 1] = val;
        data[i + 2] = val;
      }
    }
  } else if (filter === 'color') {
    // Vibrant clean document color (preserves photos/seals while lifting dull gray paper)
    const luma = new Float32Array(total);
    for (let p = 0, i = 0; p < total; p++, i += 4) {
      luma[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    const blurRadius = Math.max(14, Math.min(40, Math.round(Math.min(w, h) * 0.04)));
    const bg = boxBlurChannel(luma, w, h, blurRadius);

    for (let p = 0, i = 0; p < total; p++, i += 4) {
      const localBg = Math.max(70, bg[p]);
      const softGain = 1 + (246 / localBg - 1) * 0.55;
      const r = data[i] * softGain;
      const g = data[i + 1] * softGain;
      const b = data[i + 2] * softGain;
      data[i] = clampByte(contrastFactor * (r - 128) + 128);
      data[i + 1] = clampByte(contrastFactor * (g - 128) + 128);
      data[i + 2] = clampByte(contrastFactor * (b - 128) + 128);
    }
  } else if (filter === 'grayscale') {
    // Shadow-normalized clean grayscale document
    const luma = new Float32Array(total);
    for (let p = 0, i = 0; p < total; p++, i += 4) {
      luma[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    const blurRadius = Math.max(12, Math.min(34, Math.round(Math.min(w, h) * 0.032)));
    const bg = boxBlurChannel(luma, w, h, blurRadius);

    for (let p = 0, i = 0; p < total; p++, i += 4) {
      const localBg = Math.max(55, bg[p]);
      let g = (luma[p] / localBg) * 250;
      if (g > 226) g = 255;
      const adj = clampByte(contrastFactor * (g - 128) + 128);
      data[i] = adj;
      data[i + 1] = adj;
      data[i + 2] = adj;
    }
  } else if (contrast !== 0) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = clampByte(contrastFactor * (data[i] - 128) + 128);
      data[i + 1] = clampByte(contrastFactor * (data[i + 1] - 128) + 128);
      data[i + 2] = clampByte(contrastFactor * (data[i + 2] - 128) + 128);
    }
  }

  if (sharpness > 0 && filter !== 'bw') {
    applyUnsharpMask(data, w, h, sharpness / 100);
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
  return thumb.toDataURL('image/jpeg', 0.72);
}

/**
 * Generates real miniature preview thumbnails for all 5 CamScanner filters
 * on a tiny 150px working canvas so users visually compare filters instantly.
 */
export function generateFilterPreviews(
  img: HTMLImageElement,
  options: PreprocessOptions,
): Record<PreprocessOptions['filter'], string> {
  const modes: PreprocessOptions['filter'][] = ['original', 'color', 'magic', 'grayscale', 'bw'];
  const result = {} as Record<PreprocessOptions['filter'], string>;

  for (const mode of modes) {
    try {
      const mini = renderDocumentCanvas(img, { ...options, filter: mode, sharpness: mode === 'original' ? 0 : 25 }, 160);
      result[mode] = mini.toDataURL('image/jpeg', 0.74);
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
