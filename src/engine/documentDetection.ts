/**
 * Modular Document Detection Engine (Pure TypeScript CV Pipeline).
 * Implements OpenCV-grade multi-signal segmentation:
 * 1. Separable 5x5 Gaussian Smoothing
 * 2. Multi-Channel Color Sobel + Non-Maximum Suppression + Hysteresis Canny Edge Detection
 * 3. Integral-Image Local Adaptive Thresholding (handles heavy shadows & uneven lighting)
 * 4. 4-Side Perceptual Color-Distance (ΔE) Surface Model + Otsu Thresholding
 * 5. Morphological Cleanup & Outer Flood-Fill Interior Recovery
 */

export interface CannyResult {
  edges: Uint8Array;
  gradientMag: Uint16Array;
  maxGrad: number;
}

export interface ConnectedRegion {
  area: number;
  areaRatio: number;
  centroidX: number;
  centroidY: number;
  boundary: { x: number; y: number }[];
}

export function medianOf(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function computeOtsuThreshold(hist: Uint32Array, total: number): number {
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 48;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const diff = mB - mF;
    const variance = wB * wF * diff * diff;
    if (variance > maxVar) {
      maxVar = variance;
      threshold = t;
    }
  }
  return threshold;
}

export function morphBinary(
  mask: Uint8Array,
  w: number,
  h: number,
  mode: 'erode' | 'dilate',
): Uint8Array {
  const out = new Uint8Array(w * h);
  const want = mode === 'dilate' ? 1 : 0;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      let hit = false;
      for (let dy = -1; dy <= 1 && !hit; dy++) {
        const r = (y + dy) * w;
        for (let dx = -1; dx <= 1; dx++) {
          if (mask[r + x + dx] === want) {
            hit = true;
            break;
          }
        }
      }
      out[idx] = hit ? want : 1 - want;
    }
  }
  return out;
}

/** Separable 5x5 Gaussian blur ([1, 4, 6, 4, 1]/16) per RGB channel for noise-free Canny edges */
export function gaussianBlurRgba(rgba: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const temp = new Float32Array(w * h * 3);
  const out = new Uint8ClampedArray(w * h * 4);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 2);
      const x1 = Math.max(0, x - 1);
      const x3 = Math.min(w - 1, x + 1);
      const x4 = Math.min(w - 1, x + 2);
      const i0 = (row + x0) * 4;
      const i1 = (row + x1) * 4;
      const i2 = (row + x) * 4;
      const i3 = (row + x3) * 4;
      const i4 = (row + x4) * 4;
      const tIdx = (row + x) * 3;
      for (let c = 0; c < 3; c++) {
        temp[tIdx + c] =
          (rgba[i0 + c] + 4 * rgba[i1 + c] + 6 * rgba[i2 + c] + 4 * rgba[i3 + c] + rgba[i4 + c]) *
          0.0625;
      }
    }
  }

  // Vertical pass
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 2) * w;
    const y1 = Math.max(0, y - 1) * w;
    const y2 = y * w;
    const y3 = Math.min(h - 1, y + 1) * w;
    const y4 = Math.min(h - 1, y + 2) * w;
    for (let x = 0; x < w; x++) {
      const i0 = (y0 + x) * 3;
      const i1 = (y1 + x) * 3;
      const i2 = (y2 + x) * 3;
      const i3 = (y3 + x) * 3;
      const i4 = (y4 + x) * 3;
      const oIdx = (y2 + x) * 4;
      for (let c = 0; c < 3; c++) {
        out[oIdx + c] = Math.round(
          (temp[i0 + c] + 4 * temp[i1 + c] + 6 * temp[i2 + c] + 4 * temp[i3 + c] + temp[i4 + c]) *
            0.0625,
        );
      }
      out[oIdx + 3] = 255;
    }
  }

  return out;
}

/**
 * Multi-Channel Color Canny Edge Detector:
 * - Computes Sobel (gx, gy) on Gaussian-smoothed RGB picking strongest color edge channel
 * - Applies Non-Maximum Suppression (NMS) along 4 gradient directions
 * - Applies Otsu-adaptive Double-Threshold Hysteresis BFS
 */
export function detectCannyEdges(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  sensitivity: 'standard' | 'sensitive' = 'standard',
): CannyResult {
  const total = w * h;
  const smooth = gaussianBlurRgba(rgba, w, h);
  const gradMag = new Uint16Array(total);
  const gradDir = new Uint8Array(total); // 0=0deg, 1=45deg, 2=90deg, 3=135deg
  let maxGrad = 0;

  for (let y = 1; y < h - 1; y++) {
    const rUp = (y - 1) * w;
    const rMid = y * w;
    const rDn = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      let bestMag = 0;
      let bestGx = 0;
      let bestGy = 0;

      for (let c = 0; c < 3; c++) {
        const tl = smooth[(rUp + x - 1) * 4 + c];
        const tc = smooth[(rUp + x) * 4 + c];
        const tr = smooth[(rUp + x + 1) * 4 + c];
        const ml = smooth[(rMid + x - 1) * 4 + c];
        const mr = smooth[(rMid + x + 1) * 4 + c];
        const bl = smooth[(rDn + x - 1) * 4 + c];
        const bc = smooth[(rDn + x) * 4 + c];
        const br = smooth[(rDn + x + 1) * 4 + c];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const mag = Math.abs(gx) + Math.abs(gy);
        if (mag > bestMag) {
          bestMag = mag;
          bestGx = gx;
          bestGy = gy;
        }
      }

      const idx = rMid + x;
      gradMag[idx] = bestMag;
      if (bestMag > maxGrad) maxGrad = bestMag;

      let angle = (Math.atan2(bestGy, bestGx) * 180) / Math.PI;
      if (angle < 0) angle += 180;
      if (angle < 22.5 || angle >= 157.5) gradDir[idx] = 0;
      else if (angle < 67.5) gradDir[idx] = 1;
      else if (angle < 112.5) gradDir[idx] = 2;
      else gradDir[idx] = 3;
    }
  }

  // Non-Maximum Suppression (NMS)
  const nms = new Uint16Array(total);
  const hist = new Uint32Array(256);
  let nonZeroCount = 0;

  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      const idx = row + x;
      const m = gradMag[idx];
      if (m === 0) continue;
      const dir = gradDir[idx];
      let n1 = 0;
      let n2 = 0;
      if (dir === 0) {
        n1 = gradMag[idx - 1];
        n2 = gradMag[idx + 1];
      } else if (dir === 1) {
        n1 = gradMag[idx - w + 1];
        n2 = gradMag[idx + w - 1];
      } else if (dir === 2) {
        n1 = gradMag[idx - w];
        n2 = gradMag[idx + w];
      } else {
        n1 = gradMag[idx - w - 1];
        n2 = gradMag[idx + w + 1];
      }

      if (m >= n1 && m >= n2) {
        nms[idx] = m;
        hist[Math.min(255, m >> 2)]++;
        nonZeroCount++;
      }
    }
  }

  const edges = new Uint8Array(total);
  if (maxGrad < 30 || nonZeroCount < 30) {
    return { edges, gradientMag: gradMag, maxGrad };
  }

  const otsuBin = computeOtsuThreshold(hist, Math.max(1, nonZeroCount));
  const otsuGrad = otsuBin << 2;
  const highThresh =
    sensitivity === 'sensitive'
      ? Math.max(28, Math.min(72, Math.round(otsuGrad * 0.72)))
      : Math.max(46, Math.min(130, Math.round(Math.max(otsuGrad, maxGrad * 0.14))));
  const lowThresh = Math.max(14, Math.round(highThresh * 0.42));

  // Double-Threshold Hysteresis via BFS
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let p = 0; p < total; p++) {
    if (nms[p] >= highThresh) {
      edges[p] = 1;
      queue[tail++] = p;
    }
  }

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % w;
    const cy = (cur - cx) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 1 || ny >= h - 1) continue;
      const nRow = ny * w;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        if (nx < 1 || nx >= w - 1) continue;
        const nIdx = nRow + nx;
        if (!edges[nIdx] && nms[nIdx] >= lowThresh) {
          edges[nIdx] = 1;
          queue[tail++] = nIdx;
        }
      }
    }
  }

  return { edges, gradientMag: gradMag, maxGrad };
}

/**
 * Flood-fills the outer frame background around dilated Canny edges to recover enclosed document sheets
 * (excels on white paper over light/white desks and textured documents).
 */
export function buildInteriorMaskFromEdges(edges: Uint8Array, w: number, h: number): Uint8Array {
  const total = w * h;
  let sealed = morphBinary(edges, w, h, 'dilate');
  sealed = morphBinary(sealed, w, h, 'dilate');

  const outside = new Uint8Array(total);
  const q = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const push = (idx: number) => {
    if (!outside[idx] && !sealed[idx]) {
      outside[idx] = 1;
      q[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + (w - 1));
  }

  while (head < tail) {
    const cur = q[head++];
    const cx = cur % w;
    const cy = (cur - cx) / w;
    if (cx > 0) push(cur - 1);
    if (cx < w - 1) push(cur + 1);
    if (cy > 0) push(cur - w);
    if (cy < h - 1) push(cur + w);
  }

  let interior: Uint8Array = new Uint8Array(total);
  for (let p = 0; p < total; p++) {
    if (!outside[p]) interior[p] = 1;
  }

  interior = morphBinary(interior, w, h, 'erode');
  interior = morphBinary(interior, w, h, 'erode');
  interior = morphBinary(interior, w, h, 'dilate');
  return interior;
}

/**
 * 4-Side Perceptual Color-Distance (ΔE) Foreground Mask:
 * Models lighting gradients across all 4 edges of the desk and isolates any document
 * regardless of whether the paper/card is white, cream, blue, or dark.
 */
export function buildColorSurfaceMask(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const total = w * h;
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];

  const sides = {
    top: { r: [] as number[], g: [] as number[], b: [] as number[] },
    bot: { r: [] as number[], g: [] as number[], b: [] as number[] },
    left: { r: [] as number[], g: [] as number[], b: [] as number[] },
    right: { r: [] as number[], g: [] as number[], b: [] as number[] },
  };

  const mX = Math.max(3, Math.round(w * 0.04));
  const mY = Math.max(3, Math.round(h * 0.04));

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const onTop = y < mY;
      const onBot = y >= h - mY;
      const onLeft = x < mX;
      const onRight = x >= w - mX;
      if (!onTop && !onBot && !onLeft && !onRight) continue;
      const i = (row + x) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      borderR.push(r);
      borderG.push(g);
      borderB.push(b);
      if (onTop) { sides.top.r.push(r); sides.top.g.push(g); sides.top.b.push(b); }
      if (onBot) { sides.bot.r.push(r); sides.bot.g.push(g); sides.bot.b.push(b); }
      if (onLeft) { sides.left.r.push(r); sides.left.g.push(g); sides.left.b.push(b); }
      if (onRight) { sides.right.r.push(r); sides.right.g.push(g); sides.right.b.push(b); }
    }
  }

  const bgTop = [medianOf(sides.top.r), medianOf(sides.top.g), medianOf(sides.top.b)];
  const bgBot = [medianOf(sides.bot.r), medianOf(sides.bot.g), medianOf(sides.bot.b)];
  const bgLeft = [medianOf(sides.left.r), medianOf(sides.left.g), medianOf(sides.left.b)];
  const bgRight = [medianOf(sides.right.r), medianOf(sides.right.g), medianOf(sides.right.b)];
  const bgGlobal = [medianOf(borderR), medianOf(borderG), medianOf(borderB)];

  const colorDist = new Uint8Array(total);
  const hist = new Uint32Array(256);
  const borderDists: number[] = [];

  for (let y = 0; y < h; y++) {
    const ty = y / Math.max(1, h - 1);
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const tx = x / Math.max(1, w - 1);
      const p = row + x;
      const i = p * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];

      const er = (bgTop[0] * (1 - ty) + bgBot[0] * ty + bgLeft[0] * (1 - tx) + bgRight[0] * tx) * 0.5;
      const eg = (bgTop[1] * (1 - ty) + bgBot[1] * ty + bgLeft[1] * (1 - tx) + bgRight[1] * tx) * 0.5;
      const eb = (bgTop[2] * (1 - ty) + bgBot[2] * ty + bgLeft[2] * (1 - tx) + bgRight[2] * tx) * 0.5;

      const dLocal = Math.sqrt(
        2 * (r - er) * (r - er) + 4 * (g - eg) * (g - eg) + 3 * (b - eb) * (b - eb),
      );
      const dGlob = Math.sqrt(
        2 * (r - bgGlobal[0]) * (r - bgGlobal[0]) +
          4 * (g - bgGlobal[1]) * (g - bgGlobal[1]) +
          3 * (b - bgGlobal[2]) * (b - bgGlobal[2]),
      );

      const distByte = Math.min(255, Math.round(Math.min(dLocal, dGlob) / 3.0));
      colorDist[p] = distByte;
      hist[distByte]++;

      if (y < mY || y >= h - mY || x < mX || x >= w - mX) {
        borderDists.push(distByte);
      }
    }
  }

  const borderNoise = medianOf(borderDists);
  const otsuDist = computeOtsuThreshold(hist, total);
  const cutoff = Math.max(13, Math.min(95, Math.max(otsuDist, borderNoise * 2.0 + 9)));

  let mask: Uint8Array = new Uint8Array(total);
  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      if (colorDist[row + x] >= cutoff) mask[row + x] = 1;
    }
  }

  // Close text/stamp holes inside the sheet, then open to remove desk speckles
  mask = morphBinary(mask, w, h, 'dilate');
  mask = morphBinary(mask, w, h, 'dilate');
  mask = morphBinary(mask, w, h, 'erode');
  mask = morphBinary(mask, w, h, 'erode');
  mask = morphBinary(mask, w, h, 'erode');
  mask = morphBinary(mask, w, h, 'dilate');
  return mask;
}

/**
 * Integral-Image Adaptive Luminance Mask:
 * Catches bright paper sheets resting on shadowed or uneven textured desks where global thresholds fail.
 */
export function buildAdaptivePaperMask(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const total = w * h;
  const stride = w + 1;
  const integral = new Float64Array((w + 1) * (h + 1));
  const gray = new Uint8Array(total);

  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const srcRow = y * w;
    const dstRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < w; x++) {
      const i = (srcRow + x) * 4;
      const lum = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
      gray[srcRow + x] = lum;
      rowSum += lum;
      integral[dstRow + x + 1] = integral[prevRow + x + 1] + rowSum;
    }
  }

  const radius = Math.max(14, Math.round(Math.min(w, h) * 0.16));
  let mask: Uint8Array = new Uint8Array(total);

  for (let y = 2; y < h - 2; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    const r0 = y0 * stride;
    const r1 = (y1 + 1) * stride;
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum = integral[r1 + x1 + 1] - integral[r0 + x1 + 1] - integral[r1 + x0] + integral[r0 + x0];
      const localMean = sum / area;
      if (gray[row + x] > localMean + 12) {
        mask[row + x] = 1;
      }
    }
  }

  mask = morphBinary(mask, w, h, 'dilate');
  mask = morphBinary(mask, w, h, 'dilate');
  mask = morphBinary(mask, w, h, 'erode');
  mask = morphBinary(mask, w, h, 'erode');
  return mask;
}

/** Extracts valid connected foreground components and their exact normalized outer boundaries */
export function extractCandidateRegions(mask: Uint8Array, w: number, h: number): ConnectedRegion[] {
  const total = w * h;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const regions: ConnectedRegion[] = [];

  for (let p = 0; p < total; p++) {
    if (!mask[p] || visited[p]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = p;
    visited[p] = 1;
    const comp: number[] = [];
    let sumX = 0;
    let sumY = 0;

    while (head < tail) {
      const cur = queue[head++];
      comp.push(cur);
      const cx = cur % w;
      const cy = (cur - cx) / w;
      sumX += cx;
      sumY += cy;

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

    const areaRatio = comp.length / total;
    if (areaRatio < 0.055 || areaRatio > 0.945) continue;

    const centroidX = sumX / comp.length / w;
    const centroidY = sumY / comp.length / h;
    if (Math.hypot(centroidX - 0.5, centroidY - 0.5) > 0.42) continue;

    const boundary: { x: number; y: number }[] = [];
    for (const idx of comp) {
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
        boundary.push({ x: x / Math.max(1, w - 1), y: y / Math.max(1, h - 1) });
      }
    }

    if (boundary.length >= 16) {
      regions.push({ area: comp.length, areaRatio, centroidX, centroidY, boundary });
    }
  }

  return regions;
}
