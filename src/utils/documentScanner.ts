import {
  FULL_QUAD,
  type DocumentQuad,
  type FilterMode,
  type Point2D,
  type PreprocessOptions,
} from '../types/ocr';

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

function quadArea(quad: DocumentQuad): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function hasValidPaperAngles(quad: DocumentQuad): boolean {
  // Every corner of a photographed rectangular sheet should have interior angle in [45deg, 138deg]
  for (let i = 0; i < 4; i++) {
    const prev = quad[(i + 3) % 4];
    const curr = quad[i];
    const next = quad[(i + 1) % 4];
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 0.1 || len2 < 0.1) return false;
    const cos = (v1x * v2x + v1y * v2y) / (len1 * len2);
    const deg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    if (deg < 44 || deg > 138) return false;
  }
  return true;
}

/** 2D Andrew's Monotone Chain Convex Hull */
function convexHull(points: Point2D[]): Point2D[] {
  if (points.length <= 3) return points;
  const pts = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point2D[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function orderCornersClockwise(pts: Point2D[]): DocumentQuad {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );

  // Rotate array so index 0 is top-left (minimum x+y)
  let tlIdx = 0;
  let bestSum = Infinity;
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < bestSum) {
      bestSum = s;
      tlIdx = i;
    }
  }

  return [
    sorted[tlIdx % 4],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];
}

/** Finds the maximum-area inscribed quadrilateral from convex hull vertices */
function fitBestQuadFromHull(hull: Point2D[]): DocumentQuad | null {
  if (hull.length < 4) return null;
  if (hull.length === 4) return orderCornersClockwise(hull);

  // Sample down to at most 28 evenly distributed hull vertices for instant O(1) search
  let verts = hull;
  if (hull.length > 28) {
    verts = [];
    for (let i = 0; i < 28; i++) {
      verts.push(hull[Math.floor((i * hull.length) / 28)]);
    }
  }

  // Greedy iterative vertex reduction (remove vertex causing smallest area loss until 4 remain)
  const poly = [...verts];
  while (poly.length > 4) {
    let minLoss = Infinity;
    let removeIdx = 0;
    for (let i = 0; i < poly.length; i++) {
      const prev = poly[(i - 1 + poly.length) % poly.length];
      const curr = poly[i];
      const next = poly[(i + 1) % poly.length];
      const triArea =
        Math.abs((prev.x - curr.x) * (next.y - curr.y) - (prev.y - curr.y) * (next.x - curr.x)) *
        0.5;
      if (triArea < minLoss) {
        minLoss = triArea;
        removeIdx = i;
      }
    }
    poly.splice(removeIdx, 1);
  }

  return orderCornersClockwise(poly);
}

/** Trims a tiny 0.5% sliver inward along each edge to eliminate dark desk hairlines */
function insetQuadSlightly(quad: DocumentQuad, amount = 0.005): DocumentQuad {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
  return quad.map((p) => ({
    x: clamp01(p.x + (cx - p.x) * amount * 2),
    y: clamp01(p.y + (cy - p.y) * amount * 2),
  })) as DocumentQuad;
}

function morphBinary(mask: Uint8Array, w: number, h: number, mode: 'erode' | 'dilate'): Uint8Array {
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

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Automatic Paper Edge & 4-Corner Detection:
 * 1. Samples outer border surface color/brightness (median) vs center paper color
 * 2. Segments paper region using luminance lift + color distance + low-saturation score
 * 3. Cleans noise with morphological closing/opening & selects the central paper component
 * 4. Computes Convex Hull -> minimum-loss 4-corner quadrilateral with angle validation
 * 5. Falls back to Sobel edge hull if paper & background have similar brightness
 */
export function detectDocumentQuad(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
): { quad: DocumentQuad; detected: boolean } {
  const workCanvas = renderRotatedCanvas(img, rotation, 320);
  const w = workCanvas.width;
  const h = workCanvas.height;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || w < 40 || h < 40) {
    return { quad: FULL_QUAD, detected: false };
  }

  const rgba = ctx.getImageData(0, 0, w, h).data;
  const total = w * h;
  const luma = new Uint8Array(total);
  const sat = new Uint8Array(total);

  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const borderL: number[] = [];
  const centerL: number[] = [];

  for (let y = 0; y < h; y++) {
    const row = y * w;
    const isBorderY = y < h * 0.05 || y > h * 0.95;
    const isCenterY = y > h * 0.3 && y < h * 0.7;
    for (let x = 0; x < w; x++) {
      const p = row + x;
      const i = p * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      luma[p] = lum;
      sat[p] = mx > 0 ? Math.round(((mx - mn) * 255) / mx) : 0;

      if (isBorderY || x < w * 0.05 || x > w * 0.95) {
        borderR.push(r);
        borderG.push(g);
        borderB.push(b);
        borderL.push(lum);
      } else if (isCenterY && x > w * 0.3 && x < w * 0.7) {
        centerL.push(lum);
      }
    }
  }

  const bgR = medianOf(borderR);
  const bgG = medianOf(borderG);
  const bgB = medianOf(borderB);
  const bgLum = medianOf(borderL);
  const ctrLum = medianOf(centerL);

  // Pass 1: Background-subtracted paper region segmentation (handles dark, wood, colored, or textured desks)
  const lumLift = ctrLum - bgLum;
  if (lumLift > 14 || (ctrLum > 145 && bgLum < 175)) {
    let mask: Uint8Array = new Uint8Array(total);
    const lumaCutoff = Math.max(bgLum + Math.max(12, lumLift * 0.36), Math.min(175, ctrLum * 0.72));

    for (let p = 0, i = 0; p < total; p++, i += 4) {
      const dr = rgba[i] - bgR;
      const dg = rgba[i + 1] - bgG;
      const db = rgba[i + 2] - bgB;
      const colorDist = Math.hypot(dr, dg, db);
      const isPaperLike =
        (luma[p] >= lumaCutoff && sat[p] < 110) ||
        (colorDist > 52 && luma[p] > bgLum + 10 && sat[p] < 105);
      if (isPaperLike) mask[p] = 1;
    }

    // Morphological Close (fill text holes inside paper) then Open (remove desk dust/glare)
    mask = morphBinary(mask, w, h, 'dilate');
    mask = morphBinary(mask, w, h, 'dilate');
    mask = morphBinary(mask, w, h, 'erode');
    mask = morphBinary(mask, w, h, 'erode');
    mask = morphBinary(mask, w, h, 'erode');
    mask = morphBinary(mask, w, h, 'dilate');

    // Find best connected component near center
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let bestScore = 0;
    let bestComp: number[] = [];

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
      if (areaRatio < 0.14 || areaRatio > 0.95) continue;

      const avgX = sumX / comp.length / w;
      const avgY = sumY / comp.length / h;
      const distToCenter = Math.hypot(avgX - 0.5, avgY - 0.5);
      const score = areaRatio * (1.25 - distToCenter);

      if (score > bestScore) {
        bestScore = score;
        bestComp = comp;
      }
    }

    if (bestComp.length > 0) {
      const boundary: Point2D[] = [];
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
          boundary.push({ x: x / (w - 1), y: y / (h - 1) });
        }
      }

      const hull = convexHull(boundary);
      const candidate = fitBestQuadFromHull(hull);
      if (candidate) {
        const qArea = quadArea(candidate);
        const isNearlyFull =
          candidate[0].x < 0.02 &&
          candidate[0].y < 0.02 &&
          candidate[2].x > 0.98 &&
          candidate[2].y > 0.98;
        if (!isNearlyFull && qArea >= 0.16 && qArea <= 0.95 && hasValidPaperAngles(candidate)) {
          return { quad: insetQuadSlightly(candidate, 0.006), detected: true };
        }
      }
    }
  }

  // Pass 2: Smooth Sobel edge hull fallback (handles light paper on light desks)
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

  const edges = new Uint16Array(total);
  let maxGrad = 0;
  for (let y = 3; y < h - 3; y++) {
    const row = y * w;
    for (let x = 3; x < w - 3; x++) {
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

  if (maxGrad > 95) {
    const thresh = maxGrad * 0.3;
    const edgePts: Point2D[] = [];
    for (let y = 3; y < h - 3; y++) {
      const row = y * w;
      for (let x = 3; x < w - 3; x++) {
        if (edges[row + x] >= thresh) {
          edgePts.push({ x: x / (w - 1), y: y / (h - 1) });
        }
      }
    }

    if (edgePts.length >= 40) {
      const hull = convexHull(edgePts);
      const candidate = fitBestQuadFromHull(hull);
      if (candidate) {
        const qArea = quadArea(candidate);
        const isNearlyFull =
          candidate[0].x < 0.025 &&
          candidate[0].y < 0.025 &&
          candidate[2].x > 0.975 &&
          candidate[2].y > 0.975;
        if (!isNearlyFull && qArea >= 0.22 && qArea <= 0.92 && hasValidPaperAngles(candidate)) {
          return { quad: insetQuadSlightly(candidate, 0.005), detected: true };
        }
      }
    }
  }

  return { quad: FULL_QUAD, detected: false };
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
  const outW = Math.max(40, Math.round(Math.max(dist(pxQuad[0], pxQuad[1]), dist(pxQuad[3], pxQuad[2]))));
  const outH = Math.max(40, Math.round(Math.max(dist(pxQuad[0], pxQuad[3]), dist(pxQuad[1], pxQuad[2]))));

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

  if (filter === 'magic') {
    // CamScanner-grade "Putih Bersih": pure #FFFFFF paper, zero shadows, crisp ink & vivid color stamps
    for (let y = 0; y < h; y++) {
      const v = y * invH;
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        const u = x * invW;
        const i = row + x * 4;

        const lr = Math.max(60, sampleBilinear(bgR, sw, sh, u, v));
        const lg = Math.max(60, sampleBilinear(bgG, sw, sh, u, v));
        const lb = Math.max(60, sampleBilinear(bgB, sw, sh, u, v));

        // Normalize each RGB channel by local paper surface color (erases shadows + yellow tint)
        let r = Math.min(255, (data[i] / lr) * 255);
        let g = Math.min(255, (data[i + 1] / lg) * 255);
        let b = Math.min(255, (data[i + 2] / lb) * 255);

        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const chroma = mx - mn;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        if (lum > 212 && chroma < 38) {
          // Smoothly clean light paper pixels to spotless pure snow-white #FFFFFF
          const whiteMix = smoothstep(212, 238, lum);
          r = r + (255 - r) * whiteMix;
          g = g + (255 - g) * whiteMix;
          b = b + (255 - b) * whiteMix;
        } else if (lum < 210) {
          // Deepen ink strokes smoothly while boosting stamp/pen saturation slightly
          const norm = lum / 255;
          const targetLum = Math.pow(norm, 1.38) * 255;
          const scale = lum > 1 ? targetLum / lum : 0;
          r = r * scale;
          g = g * scale;
          b = b * scale;

          if (chroma > 22) {
            const avg = (r + g + b) / 3;
            r = avg + (r - avg) * 1.18;
            g = avg + (g - avg) * 1.18;
            b = avg + (b - avg) * 1.18;
          }
        }

        data[i] = clampByte(r);
        data[i + 1] = clampByte(g);
        data[i + 2] = clampByte(b);
      }
    }

    applyCleanEdgeSharpen(data, w, h, 0.35);
  } else if (filter === 'color') {
    // Gentle clean document lighting lift preserving natural photo appearance
    for (let y = 0; y < h; y++) {
      const v = y * invH;
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        const u = x * invW;
        const i = row + x * 4;

        const lr = Math.max(70, sampleBilinear(bgR, sw, sh, u, v));
        const lg = Math.max(70, sampleBilinear(bgG, sw, sh, u, v));
        const lb = Math.max(70, sampleBilinear(bgB, sw, sh, u, v));

        const r = data[i] * (1 + (250 / lr - 1) * 0.58);
        const g = data[i + 1] * (1 + (250 / lg - 1) * 0.58);
        const b = data[i + 2] * (1 + (250 / lb - 1) * 0.58);

        data[i] = clampByte(r);
        data[i + 1] = clampByte(g);
        data[i + 2] = clampByte(b);
      }
    }
    applyCleanEdgeSharpen(data, w, h, 0.22);
  } else if (filter === 'grayscale') {
    // Spotless pure white paper + smooth high-clarity grayscale ink
    for (let y = 0; y < h; y++) {
      const v = y * invH;
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        const u = x * invW;
        const i = row + x * 4;

        const lr = Math.max(60, sampleBilinear(bgR, sw, sh, u, v));
        const lg = Math.max(60, sampleBilinear(bgG, sw, sh, u, v));
        const lb = Math.max(60, sampleBilinear(bgB, sw, sh, u, v));

        const r = Math.min(255, (data[i] / lr) * 255);
        const g = Math.min(255, (data[i + 1] / lg) * 255);
        const b = Math.min(255, (data[i + 2] / lb) * 255);
        let lum = 0.299 * r + 0.587 * g + 0.114 * b;

        if (lum > 214) {
          lum = lum + (255 - lum) * smoothstep(214, 238, lum);
        } else {
          lum = Math.pow(lum / 255, 1.32) * 255;
        }

        const byte = clampByte(lum);
        data[i] = byte;
        data[i + 1] = byte;
        data[i + 2] = byte;
      }
    }
    applyCleanEdgeSharpen(data, w, h, 0.28);
  } else if (filter === 'bw') {
    // Anti-aliased laser-print Black & White (crisp pure white paper + smooth sharp black text, zero fax speckles!)
    for (let y = 0; y < h; y++) {
      const v = y * invH;
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        const u = x * invW;
        const i = row + x * 4;

        const lr = Math.max(60, sampleBilinear(bgR, sw, sh, u, v));
        const lg = Math.max(60, sampleBilinear(bgG, sw, sh, u, v));
        const lb = Math.max(60, sampleBilinear(bgB, sw, sh, u, v));

        const r = Math.min(255, (data[i] / lr) * 255);
        const g = Math.min(255, (data[i + 1] / lg) * 255);
        const b = Math.min(255, (data[i + 2] / lb) * 255);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        // Smooth anti-aliased ramp from dark ink (<=145 -> 12) to spotless paper (>=208 -> 255)
        const t = smoothstep(142, 208, lum);
        const val = clampByte(12 + t * 243);
        data[i] = val;
        data[i + 1] = val;
        data[i + 2] = val;
      }
    }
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
  const modes: FilterMode[] = ['none', 'magic', 'color', 'grayscale', 'bw'];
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
