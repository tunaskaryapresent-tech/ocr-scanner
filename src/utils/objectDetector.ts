import type { DocumentQuad, Point2D } from '../types/ocr';

const FULL_QUAD: DocumentQuad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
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

function hasValidQuadGeometry(quad: DocumentQuad): boolean {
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
    if (len1 < 0.08 || len2 < 0.08) return false;
    const cos = (v1x * v2x + v1y * v2y) / (len1 * len2);
    const deg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    if (deg < 42 || deg > 142) return false;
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

/** Reduces a convex hull polygon to the cleanest 4-corner quadrilateral */
function fitBestQuadFromHull(hull: Point2D[]): DocumentQuad | null {
  if (hull.length < 4) return null;
  if (hull.length === 4) return orderCornersClockwise(hull);

  let verts = hull;
  if (hull.length > 32) {
    verts = [];
    for (let i = 0; i < 32; i++) {
      verts.push(hull[Math.floor((i * hull.length) / 32)]);
    }
  }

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

function insetQuadSlightly(quad: DocumentQuad, amount = 0.007): DocumentQuad {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
  return quad.map((p) => ({
    x: clamp01(p.x + (cx - p.x) * amount * 2),
    y: clamp01(p.y + (cy - p.y) * amount * 2),
  })) as DocumentQuad;
}

/**
 * Refines each of the 4 quad edges by searching along its outward/inward normal
 * in the Sobel edge map so corners align tightly with the real paper perimeter.
 */
function refineQuadWithEdges(
  quad: DocumentQuad,
  edgeMag: Uint16Array,
  w: number,
  h: number,
): DocumentQuad {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;

  const sampleEdge = (nx: number, ny: number): number => {
    const px = Math.max(1, Math.min(w - 2, Math.round(nx * (w - 1))));
    const py = Math.max(1, Math.min(h - 2, Math.round(ny * (h - 1))));
    return edgeMag[py * w + px];
  };

  // Evaluate subtle shifts along each side's normal (-0.014 .. +0.014)
  const sideShifts = [0, 0, 0, 0];
  const normals: { x: number; y: number }[] = [];

  for (let s = 0; s < 4; s++) {
    const a = quad[s];
    const b = quad[(s + 1) % 4];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len;
    let ny = dx / len;
    // Point normal outward from center
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;
    if (nx * (midX - cx) + ny * (midY - cy) < 0) {
      nx = -nx;
      ny = -ny;
    }
    normals.push({ x: nx, y: ny });

    let bestShift = 0;
    let bestScore = -1;
    for (let step = -5; step <= 4; step++) {
      const shift = step * 0.0028;
      let score = 0;
      const samples = 14;
      for (let k = 2; k <= samples - 2; k++) {
        const t = k / samples;
        const px = a.x + dx * t + nx * shift;
        const py = a.y + dy * t + ny * shift;
        score += sampleEdge(px, py);
      }
      // Slight preference toward tiny inward cleanliness if tied
      const bias = 1 - Math.abs(step) * 0.02;
      if (score * bias > bestScore) {
        bestScore = score * bias;
        bestShift = shift;
      }
    }
    sideShifts[s] = bestScore > 220 ? bestShift : 0;
  }

  // Shift each vertex by the average of its two adjacent sides' normal offsets
  const refined = quad.map((pt, i) => {
    const prevSide = (i + 3) % 4;
    const nextSide = i;
    const ox =
      normals[prevSide].x * sideShifts[prevSide] + normals[nextSide].x * sideShifts[nextSide];
    const oy =
      normals[prevSide].y * sideShifts[prevSide] + normals[nextSide].y * sideShifts[nextSide];
    return {
      x: clamp01(pt.x + ox * 0.65),
      y: clamp01(pt.y + oy * 0.65),
    };
  }) as DocumentQuad;

  return hasValidQuadGeometry(refined) ? insetQuadSlightly(refined, 0.006) : quad;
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

function medianOf(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function computeOtsu(hist: Uint32Array, total: number): number {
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
    const d = mB - mF;
    const v = wB * wF * d * d;
    if (v > maxVar) {
      maxVar = v;
      threshold = t;
    }
  }
  return threshold;
}

interface CandidateResult {
  quad: DocumentQuad;
  score: number;
}

/** Extracts the best rectangular object quad from a binary foreground mask */
function extractBestQuadFromMask(
  mask: Uint8Array,
  w: number,
  h: number,
): CandidateResult | null {
  const total = w * h;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let best: CandidateResult | null = null;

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
    // Supports small ID cards / e-KTP (~6% of frame) up to large A4 sheets (~94%)
    if (areaRatio < 0.055 || areaRatio > 0.945) continue;

    const avgX = sumX / comp.length / w;
    const avgY = sumY / comp.length / h;
    const distToCenter = Math.hypot(avgX - 0.5, avgY - 0.5);
    if (distToCenter > 0.42) continue;

    const boundary: Point2D[] = [];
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
        boundary.push({ x: x / (w - 1), y: y / (h - 1) });
      }
    }

    if (boundary.length < 16) continue;
    const hull = convexHull(boundary);
    const quad = fitBestQuadFromHull(hull);
    if (!quad) continue;

    const qArea = quadArea(quad);
    if (qArea < 0.055 || qArea > 0.95) continue;
    if (!hasValidQuadGeometry(quad)) continue;

    const isFull =
      quad[0].x < 0.02 && quad[0].y < 0.02 && quad[2].x > 0.98 && quad[2].y > 0.98;
    if (isFull) continue;

    const rectangularity = Math.min(1, areaRatio / Math.max(1e-5, qArea));
    if (rectangularity < 0.66) continue;

    // Reward high rectangularity + central placement + solid size
    const score = rectangularity * rectangularity * (1.3 - distToCenter) * Math.sqrt(qArea);
    if (!best || score > best.score) {
      best = { quad: insetQuadSlightly(quad, 0.004), score };
    }
  }

  return best;
}

/**
 * Universal Pure-TypeScript Object Detector for Paper, e-KTP, SIM, Receipts, Books, and Cards.
 * Works regardless of object color (blue KTP, white paper, dark card) or surface color (dark wood, white desk, fabric).
 *
 * Strategy:
 * - Pass 1: 4-Side Local Background Perceptual Color-Distance (ΔE) + Otsu + Morphological Clean-up
 * - Pass 2: Color-Gradient Sobel Edge Closure + Outer-Corner Flood-Fill (handles white paper on white desk!)
 */
export function detectDocumentQuadFromRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): { quad: DocumentQuad; detected: boolean } {
  if (w < 40 || h < 40) return { quad: FULL_QUAD, detected: false };
  const total = w * h;

  // --- PASS 1: 4-Side Perceptual Color-Distance Foreground Segmentation ---
  // Sample the 4 outer strips separately to handle lighting gradients across desks
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];

  const sideSamples = {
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

      if (onTop) {
        sideSamples.top.r.push(r);
        sideSamples.top.g.push(g);
        sideSamples.top.b.push(b);
      }
      if (onBot) {
        sideSamples.bot.r.push(r);
        sideSamples.bot.g.push(g);
        sideSamples.bot.b.push(b);
      }
      if (onLeft) {
        sideSamples.left.r.push(r);
        sideSamples.left.g.push(g);
        sideSamples.left.b.push(b);
      }
      if (onRight) {
        sideSamples.right.r.push(r);
        sideSamples.right.g.push(g);
        sideSamples.right.b.push(b);
      }
    }
  }

  const bgTop = [medianOf(sideSamples.top.r), medianOf(sideSamples.top.g), medianOf(sideSamples.top.b)];
  const bgBot = [medianOf(sideSamples.bot.r), medianOf(sideSamples.bot.g), medianOf(sideSamples.bot.b)];
  const bgLeft = [medianOf(sideSamples.left.r), medianOf(sideSamples.left.g), medianOf(sideSamples.left.b)];
  const bgRight = [medianOf(sideSamples.right.r), medianOf(sideSamples.right.g), medianOf(sideSamples.right.b)];
  const bgGlobal = [medianOf(borderR), medianOf(borderG), medianOf(borderB)];

  // Weighted perceptual RGB distance (scaled 0..255)
  const colorDist = new Uint8Array(total);
  const hist = new Uint32Array(256);
  const borderDists: number[] = [];

  for (let y = 0; y < h; y++) {
    const ty = y / (h - 1);
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const tx = x / (w - 1);
      const p = row + x;
      const i = p * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];

      // Interpolated local surface background color from all 4 border strips
      const er = ((bgTop[0] * (1 - ty) + bgBot[0] * ty) + (bgLeft[0] * (1 - tx) + bgRight[0] * tx)) * 0.5;
      const eg = ((bgTop[1] * (1 - ty) + bgBot[1] * ty) + (bgLeft[1] * (1 - tx) + bgRight[1] * tx)) * 0.5;
      const eb = ((bgTop[2] * (1 - ty) + bgBot[2] * ty) + (bgLeft[2] * (1 - tx) + bgRight[2] * tx)) * 0.5;

      const dLocal = Math.sqrt(
        2 * (r - er) * (r - er) + 4 * (g - eg) * (g - eg) + 3 * (b - eb) * (b - eb),
      );
      const dGlob = Math.sqrt(
        2 * (r - bgGlobal[0]) * (r - bgGlobal[0]) +
          4 * (g - bgGlobal[1]) * (g - bgGlobal[1]) +
          3 * (b - bgGlobal[2]) * (b - bgGlobal[2]),
      );

      // Use minimum distance against local or global surface so shadows on desk stay background
      const distByte = Math.min(255, Math.round(Math.min(dLocal, dGlob) / 3.0));
      colorDist[p] = distByte;
      hist[distByte]++;

      if (y < mY || y >= h - mY || x < mX || x >= w - mX) {
        borderDists.push(distByte);
      }
    }
  }

  const borderNoise = medianOf(borderDists);
  const otsuDist = computeOtsu(hist, total);
  const cutoff = Math.max(14, Math.min(95, Math.max(otsuDist, borderNoise * 2.1 + 10)));

  let colorMask: Uint8Array = new Uint8Array(total);
  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      if (colorDist[row + x] >= cutoff) {
        colorMask[row + x] = 1;
      }
    }
  }

  // Close interior text/photo holes inside the KTP or paper, then open to drop speckles
  colorMask = morphBinary(colorMask, w, h, 'dilate');
  colorMask = morphBinary(colorMask, w, h, 'dilate');
  colorMask = morphBinary(colorMask, w, h, 'erode');
  colorMask = morphBinary(colorMask, w, h, 'erode');
  colorMask = morphBinary(colorMask, w, h, 'erode');
  colorMask = morphBinary(colorMask, w, h, 'dilate');

  const colorCandidate = extractBestQuadFromMask(colorMask, w, h);

  // --- PASS 2: Multi-Channel Color-Sobel Edge Closure + Outer Flood-Fill ---
  // Catches white paper on white/light desks and textured cards with clear borders!
  const edgeMag = new Uint16Array(total);
  let maxEdge = 0;

  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      let bestC = 0;
      for (let c = 0; c < 3; c++) {
        const tl = rgba[((y - 1) * w + (x - 1)) * 4 + c];
        const tc = rgba[((y - 1) * w + x) * 4 + c];
        const tr = rgba[((y - 1) * w + (x + 1)) * 4 + c];
        const ml = rgba[(row + (x - 1)) * 4 + c];
        const mr = rgba[(row + (x + 1)) * 4 + c];
        const bl = rgba[((y + 1) * w + (x - 1)) * 4 + c];
        const bc = rgba[((y + 1) * w + x) * 4 + c];
        const br = rgba[((y + 1) * w + (x + 1)) * 4 + c];
        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const m = Math.abs(gx) + Math.abs(gy);
        if (m > bestC) bestC = m;
      }
      edgeMag[row + x] = bestC;
      if (bestC > maxEdge) maxEdge = bestC;
    }
  }

  let edgeCandidate: CandidateResult | null = null;
  if (maxEdge > 45) {
    // Build histogram of scaled edge magnitudes (0..255) to choose adaptive percentile thresholds
    // instead of maxEdge*0.22 (which gets drowned out by crisp black text inside white paper!)
    const edgeHist = new Uint32Array(256);
    for (let p = 0; p < total; p++) {
      const bin = Math.min(255, edgeMag[p] >> 2);
      edgeHist[bin]++;
    }
    const edgeOtsu = Math.max(24, computeOtsu(edgeHist, total) << 2);
    const thresholds = [Math.min(58, edgeOtsu), Math.max(72, Math.round(maxEdge * 0.16))];

    for (const edgeThresh of thresholds) {
      let edgeBin: Uint8Array = new Uint8Array(total);
      for (let y = 2; y < h - 2; y++) {
        const row = y * w;
        for (let x = 2; x < w - 2; x++) {
          if (edgeMag[row + x] >= edgeThresh) edgeBin[row + x] = 1;
        }
      }

      // Dilate edges to seal tiny breaks along the paper/card perimeter
      edgeBin = morphBinary(edgeBin, w, h, 'dilate');
      edgeBin = morphBinary(edgeBin, w, h, 'dilate');

      // Flood-fill outside background starting from all outer border pixels
      const outside = new Uint8Array(total);
      const q = new Int32Array(total);
      let head = 0;
      let tail = 0;

      const pushSeed = (idx: number) => {
        if (!outside[idx] && !edgeBin[idx]) {
          outside[idx] = 1;
          q[tail++] = idx;
        }
      };

      for (let x = 0; x < w; x++) {
        pushSeed(x);
        pushSeed((h - 1) * w + x);
      }
      for (let y = 0; y < h; y++) {
        pushSeed(y * w);
        pushSeed(y * w + (w - 1));
      }

      while (head < tail) {
        const cur = q[head++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        if (cx > 0) pushSeed(cur - 1);
        if (cx < w - 1) pushSeed(cur + 1);
        if (cy > 0) pushSeed(cur - w);
        if (cy < h - 1) pushSeed(cur + w);
      }

      // Interior = everything NOT reached by outer flood-fill
      let interior: Uint8Array = new Uint8Array(total);
      for (let p = 0; p < total; p++) {
        if (!outside[p]) interior[p] = 1;
      }
      interior = morphBinary(interior, w, h, 'erode');
      interior = morphBinary(interior, w, h, 'erode');
      interior = morphBinary(interior, w, h, 'dilate');

      const cand = extractBestQuadFromMask(interior, w, h);
      if (cand && (!edgeCandidate || cand.score > edgeCandidate.score)) {
        edgeCandidate = cand;
      }
    }
  }

  // Pick the higher-confidence valid candidate between Pass 1 (Color ΔE) and Pass 2 (Edge Contour),
  // then snap corners tightly onto the true paper border for straight, clean alignment!
  let chosen: DocumentQuad | null = null;
  if (colorCandidate && edgeCandidate) {
    chosen =
      colorCandidate.score >= edgeCandidate.score * 0.92
        ? colorCandidate.quad
        : edgeCandidate.quad;
  } else if (colorCandidate) {
    chosen = colorCandidate.quad;
  } else if (edgeCandidate) {
    chosen = edgeCandidate.quad;
  }

  if (chosen) {
    return {
      quad: refineQuadWithEdges(chosen, edgeMag, w, h),
      detected: true,
    };
  }

  return { quad: FULL_QUAD, detected: false };
}
