import type { DocumentQuad, Point2D } from '../types/ocr';
import type { ConnectedRegion } from './documentDetection';

export interface ScoredCornerCandidate {
  quad: DocumentQuad;
  score: number;
  rectangularity: number;
  edgeSupport: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function quadArea(quad: DocumentQuad): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

export function orderCornersClockwise(pts: Point2D[]): DocumentQuad {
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

export function isValidDocumentQuad(quad: DocumentQuad): boolean {
  // Verify convexity (all cross products same sign)
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }

  const sides: number[] = [];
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
    sides.push(len2);
    const cos = (v1x * v2x + v1y * v2y) / (len1 * len2);
    const deg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    if (deg < 44 || deg > 138) return false;
  }

  // Opposite edges should have plausible perspective foreshortening ratio (reject extreme triangles)
  const wRatio = Math.min(sides[0], sides[2]) / Math.max(sides[0], sides[2]);
  const hRatio = Math.min(sides[1], sides[3]) / Math.max(sides[1], sides[3]);
  if (wRatio < 0.35 || hRatio < 0.35) return false;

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

function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** OpenCV-equivalent Douglas-Peucker (approxPolyDP) on a closed polygon */
function approxPolyDPClosed(poly: Point2D[], epsilon: number): Point2D[] {
  if (poly.length <= 4) return poly;

  const dp = (pts: Point2D[], eps: number): Point2D[] => {
    if (pts.length <= 2) return pts;
    const first = pts[0];
    const last = pts[pts.length - 1];
    let maxDist = -1;
    let maxIdx = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = pointToSegmentDist(pts[i], first, last);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxDist > eps) {
      const left = dp(pts.slice(0, maxIdx + 1), eps);
      const right = dp(pts.slice(maxIdx), eps);
      return left.slice(0, -1).concat(right);
    }
    return [first, last];
  };

  // Start from the vertex farthest from centroid for deterministic closed split
  const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
  const cy = poly.reduce((s, p) => s + p.y, 0) / poly.length;
  let startIdx = 0;
  let bestD = -1;
  for (let i = 0; i < poly.length; i++) {
    const d = Math.hypot(poly[i].x - cx, poly[i].y - cy);
    if (d > bestD) {
      bestD = d;
      startIdx = i;
    }
  }
  const rotated = [...poly.slice(startIdx), ...poly.slice(0, startIdx), poly[startIdx]];
  const simplified = dp(rotated, epsilon);
  if (simplified.length > 1) simplified.pop();
  return simplified;
}

/** Reduces a hull to 4 corners using Douglas-Peucker first, then min-area triangle elimination */
function approximateQuadFromHull(hull: Point2D[]): DocumentQuad | null {
  if (hull.length < 4) return null;
  if (hull.length === 4) return orderCornersClockwise(hull);

  // Compute closed perimeter
  let perim = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    perim += Math.hypot(b.x - a.x, b.y - a.y);
  }

  // Try Douglas-Peucker across adaptive epsilons (classic OpenCV approxPolyDP sweep)
  for (const frac of [0.02, 0.03, 0.04, 0.055, 0.075]) {
    const approx = approxPolyDPClosed(hull, perim * frac);
    if (approx.length === 4) {
      const ordered = orderCornersClockwise(approx);
      if (isValidDocumentQuad(ordered)) return ordered;
    }
  }

  // Fallback: iteratively drop least-significant vertex by triangle area loss
  let poly = hull;
  if (hull.length > 36) {
    poly = [];
    for (let i = 0; i < 36; i++) {
      poly.push(hull[Math.floor((i * hull.length) / 36)]);
    }
  } else {
    poly = [...hull];
  }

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

/**
 * Total Least-Squares (PCA) line fit through a set of 2D boundary points: returns nx*x + ny*y + d = 0.
 * Recovers true straight paper edges even if a corner is slightly folded, curled, or occluded!
 */
function fitLineTLS(pts: Point2D[]): { nx: number; ny: number; d: number } | null {
  if (pts.length < 4) return null;
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= pts.length;
  my /= pts.length;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  // Normal to principal axis
  const nx = -Math.sin(theta);
  const ny = Math.cos(theta);
  const d = -(nx * mx + ny * my);
  return { nx, ny, d };
}

function intersectLines(
  l1: { nx: number; ny: number; d: number },
  l2: { nx: number; ny: number; d: number },
): Point2D | null {
  const det = l1.nx * l2.ny - l2.nx * l1.ny;
  if (Math.abs(det) < 1e-6) return null;
  const x = (l1.ny * l2.d - l2.ny * l1.d) / det;
  const y = (l2.nx * l1.d - l1.nx * l2.d) / det;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: clamp01(x), y: clamp01(y) };
}

/**
 * Fits 4 exact straight lines to the middle 75% of each document side from the real boundary points
 * and intersects them to obtain razor-accurate 4 corners (handles bent/folded corners cleanly!).
 */
function refineCornersByLineIntersection(
  initialQuad: DocumentQuad,
  boundary: Point2D[],
): DocumentQuad {
  const sideBuckets: Point2D[][] = [[], [], [], []];

  for (const pt of boundary) {
    let bestSide = -1;
    let bestDist = 0.025;
    for (let s = 0; s < 4; s++) {
      const a = initialQuad[s];
      const b = initialQuad[(s + 1) % 4];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-6) continue;
      const t = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq;
      // Ignore extreme 12% near corners where paper folds/rounded corners happen
      if (t < 0.12 || t > 0.88) continue;
      const d = Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
      if (d < bestDist) {
        bestDist = d;
        bestSide = s;
      }
    }
    if (bestSide >= 0) {
      sideBuckets[bestSide].push(pt);
    }
  }

  const lines = sideBuckets.map((pts, s) => {
    const fitted = fitLineTLS(pts);
    if (fitted) return fitted;
    // Fallback to original edge line
    const a = initialQuad[s];
    const b = initialQuad[(s + 1) % 4];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    return { nx, ny, d: -(nx * a.x + ny * a.y) };
  });

  const c0 = intersectLines(lines[3], lines[0]);
  const c1 = intersectLines(lines[0], lines[1]);
  const c2 = intersectLines(lines[1], lines[2]);
  const c3 = intersectLines(lines[2], lines[3]);
  if (!c0 || !c1 || !c2 || !c3) return initialQuad;

  const candidate = orderCornersClockwise([c0, c1, c2, c3]);
  if (!isValidDocumentQuad(candidate)) return initialQuad;

  // Ensure line-fitted corners didn't jump wildly off the original region
  const areaDiff = Math.abs(quadArea(candidate) - quadArea(initialQuad));
  if (areaDiff > 0.12) return initialQuad;
  return candidate;
}

/** Snaps quad edges onto local gradient maxima for razor-clean desk-free borders */
export function snapQuadToGradientEdges(
  quad: DocumentQuad,
  gradMag: Uint16Array,
  w: number,
  h: number,
): DocumentQuad {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;

  const sample = (nx: number, ny: number): number => {
    const px = Math.max(1, Math.min(w - 2, Math.round(nx * (w - 1))));
    const py = Math.max(1, Math.min(h - 2, Math.round(ny * (h - 1))));
    return gradMag[py * w + px];
  };

  const shifts = [0, 0, 0, 0];
  const normals: Point2D[] = [];

  for (let s = 0; s < 4; s++) {
    const a = quad[s];
    const b = quad[(s + 1) % 4];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len;
    let ny = dx / len;
    if (nx * ((a.x + b.x) * 0.5 - cx) + ny * ((a.y + b.y) * 0.5 - cy) < 0) {
      nx = -nx;
      ny = -ny;
    }
    normals.push({ x: nx, y: ny });

    let bestShift = 0;
    let bestScore = -1;
    for (let step = -5; step <= 4; step++) {
      const shift = step * 0.0024;
      let score = 0;
      for (let k = 2; k <= 14; k++) {
        const t = k / 16;
        score += sample(a.x + dx * t + nx * shift, a.y + dy * t + ny * shift);
      }
      const weighted = score * (1 - Math.abs(step) * 0.018);
      if (weighted > bestScore) {
        bestScore = weighted;
        bestShift = shift;
      }
    }
    shifts[s] = bestScore > 240 ? bestShift : 0;
  }

  const snapped = quad.map((pt, i) => {
    const prevS = (i + 3) % 4;
    const nextS = i;
    return {
      x: clamp01(pt.x + (normals[prevS].x * shifts[prevS] + normals[nextS].x * shifts[nextS]) * 0.6),
      y: clamp01(pt.y + (normals[prevS].y * shifts[prevS] + normals[nextS].y * shifts[nextS]) * 0.6),
    };
  }) as DocumentQuad;

  return isValidDocumentQuad(snapped) ? insetQuadCleanly(snapped, 0.004) : quad;
}

export function insetQuadCleanly(quad: DocumentQuad, amount = 0.004): DocumentQuad {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
  return quad.map((p) => ({
    x: clamp01(p.x + (cx - p.x) * amount * 2),
    y: clamp01(p.y + (cy - p.y) * amount * 2),
  })) as DocumentQuad;
}

/** Measures what fraction of the 4 perimeter segments rests on genuine gradient edges */
function measureEdgeSupport(
  quad: DocumentQuad,
  gradMag: Uint16Array,
  maxGrad: number,
  w: number,
  h: number,
): number {
  if (maxGrad < 20) return 0;
  const edgeThreshold = Math.max(24, maxGrad * 0.085);
  let hits = 0;
  let total = 0;

  for (let s = 0; s < 4; s++) {
    const a = quad[s];
    const b = quad[(s + 1) % 4];
    for (let k = 2; k <= 18; k++) {
      const t = k / 20;
      const cx = Math.max(2, Math.min(w - 3, Math.round((a.x + (b.x - a.x) * t) * (w - 1))));
      const cy = Math.max(2, Math.min(h - 3, Math.round((a.y + (b.y - a.y) * t) * (h - 1))));
      // Check 3x3 neighborhood around perimeter sample
      let localMax = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const row = (cy + dy) * w;
        for (let dx = -2; dx <= 2; dx++) {
          const v = gradMag[row + cx + dx];
          if (v > localMax) localMax = v;
        }
      }
      if (localMax >= edgeThreshold) hits++;
      total++;
    }
  }
  return total > 0 ? hits / total : 0;
}

/**
 * Evaluates all connected foreground regions and extracts the highest-confidence 4-corner document quad.
 * Rejects non-document clutter via convexity, rectangularity, and perimeter gradient support checks.
 */
export function findBestDocumentCorners(
  regions: ConnectedRegion[],
  gradMag: Uint16Array,
  maxGrad: number,
  w: number,
  h: number,
): ScoredCornerCandidate | null {
  let best: ScoredCornerCandidate | null = null;

  for (const reg of regions) {
    const hull = convexHull(reg.boundary);
    const roughQuad = approximateQuadFromHull(hull);
    if (!roughQuad) continue;

    const quad = refineCornersByLineIntersection(roughQuad, reg.boundary);
    const qArea = quadArea(quad);
    if (qArea < 0.055 || qArea > 0.945) continue;
    if (!isValidDocumentQuad(quad)) continue;

    // Skip full-frame boundary (no desk margin visible)
    const isFull =
      quad[0].x < 0.018 && quad[0].y < 0.018 && quad[2].x > 0.982 && quad[2].y > 0.982;
    if (isFull) continue;

    const rectangularity = Math.min(1, reg.areaRatio / Math.max(1e-5, qArea));
    if (rectangularity < 0.67) continue;

    const edgeSupport = measureEdgeSupport(quad, gradMag, maxGrad, w, h);
    if (edgeSupport < 0.36) continue;

    const distToCenter = Math.hypot(reg.centroidX - 0.5, reg.centroidY - 0.5);
    const score =
      rectangularity *
      rectangularity *
      (0.55 + edgeSupport * 0.75) *
      (1.3 - distToCenter) *
      Math.sqrt(qArea);

    if (!best || score > best.score) {
      best = {
        quad: snapQuadToGradientEdges(quad, gradMag, w, h),
        score,
        rectangularity,
        edgeSupport,
      };
    }
  }

  return best;
}
