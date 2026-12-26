import type { DocumentQuad, Point2D } from '../types/ocr';

const SAMPLES = 48;
/** How far a side may move into the page, as a share of the page */
const MAX_TRIM = 0.016;
const OUTSIDE = 6;
/** The edge itself is this soft in a photo, in pixels */
const BLUR = 1;

type Colour = [number, number, number];

const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];

function distance(a: Colour, b: Colour): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function crossing(a: Point2D, b: Point2D, c: Point2D, d: Point2D): Point2D | null {
  const [x1, y1, x2, y2] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const denominator = x1 * y2 - y1 * x2;
  if (Math.abs(denominator) < 1e-6) return null;
  const t = ((c.x - a.x) * y2 - (c.y - a.y) * x2) / denominator;
  return { x: a.x + t * x1, y: a.y + t * y1 };
}

/**
 * The outline is searched in a small copy of the photo, so it can be a few pixels off and leave a thin strip
 * of the table on the page. This looks at each side in the larger photo and moves it inwards to where the
 * colour of the table ends. Sides that cannot be told from the table stay where they are.
 */
export function trimToPaper(photo: HTMLCanvasElement, quad: DocumentQuad): DocumentQuad {
  const { width: w, height: h } = photo;
  const ctx = photo.getContext('2d', { willReadFrequently: true });
  if (!ctx) return quad;
  const { data } = ctx.getImageData(0, 0, w, h);
  const corners = quad.map((p) => ({ x: p.x * w, y: p.y * h }));
  const lengths = corners.map((p, i) => {
    const q = corners[(i + 1) % 4];
    return Math.hypot(q.x - p.x, q.y - p.y);
  });
  const colourAt = (x: number, y: number): Colour | null => {
    const [ix, iy] = [Math.round(x), Math.round(y)];
    if (ix < 0 || iy < 0 || ix >= w || iy >= h) return null;
    const i = (iy * w + ix) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };

  const sides = corners.map((a, i): [Point2D, Point2D] => {
    const b = corners[(i + 1) % 4];
    const length = lengths[i];
    if (length < 80) return [a, b];
    // Corners run clockwise, so the page lies to the right of the direction of travel
    const nx = -(b.y - a.y) / length;
    const ny = (b.x - a.x) / length;
    const depth = Math.max(8, Math.round(((lengths[(i + 1) % 4] + lengths[(i + 3) % 4]) / 2) * MAX_TRIM));
    const edges: { t: number; at: number }[] = [];
    for (let k = 0; k < SAMPLES; k++) {
      const t = 0.03 + (0.94 * k) / (SAMPLES - 1);
      const profile: (Colour | null)[] = [];
      for (let s = -OUTSIDE; s <= depth * 2; s++) {
        profile.push(colourAt(a.x + (b.x - a.x) * t + nx * s, a.y + (b.y - a.y) * t + ny * s));
      }
      if (profile.includes(null)) continue;
      const colours = profile as Colour[];
      const medianOf = (part: Colour[]) =>
        [0, 1, 2].map((c) => middle(part.map((p) => p[c]))) as Colour;
      const table = medianOf(colours.slice(0, 3));
      // The lighter half of what lies further in is paper, the rest can be print
      const inside = colours
        .slice(OUTSIDE + depth)
        .sort((p, q) => q[0] + q[1] + q[2] - p[0] - p[1] - p[2]);
      const paper = medianOf(inside.slice(0, Math.ceil(inside.length / 2)));
      const step = distance(table, paper);
      if (step < 30) continue;
      const isPaper = (p: Colour) => distance(p, paper) < step * 0.5;
      const at = colours.findIndex(
        (_, s) => s + 2 < colours.length && isPaper(colours[s]) && isPaper(colours[s + 1]) && isPaper(colours[s + 2]),
      );
      if (at >= 0 && at <= OUTSIDE + depth) edges.push({ t, at: at - OUTSIDE - BLUR });
    }
    if (edges.length < SAMPLES * 0.5) return [a, b];

    // One line through both halves of the side, moved in until most of the side is clean
    const half = edges.length >> 1;
    const [first, second] = [edges.slice(0, half), edges.slice(half)];
    const [t0, t1] = [middle(first.map((e) => e.t)), middle(second.map((e) => e.t))];
    const [s0, s1] = [middle(first.map((e) => e.at)), middle(second.map((e) => e.at))];
    const slope = (s1 - s0) / Math.max(0.1, t1 - t0);
    const rest = edges.map((e) => e.at - (s0 + (e.t - t0) * slope)).sort((p, q) => p - q);
    const extra = Math.min(1, rest[Math.floor(rest.length * 0.85)]);
    const shiftAt = (t: number) => {
      const shift = s0 + (t - t0) * slope + extra;
      return Math.max(0, Math.min(depth, shift));
    };
    const [from, to] = [shiftAt(0), shiftAt(1)];
    if (Math.max(from, to) < 1) return [a, b];
    return [
      { x: a.x + nx * (from + BLUR), y: a.y + ny * (from + BLUR) },
      { x: b.x + nx * (to + BLUR), y: b.y + ny * (to + BLUR) },
    ];
  });

  return corners.map((old, i) => {
    const before = sides[(i + 3) % 4];
    const p = crossing(before[0], before[1], sides[i][0], sides[i][1]) ?? old;
    return { x: p.x / w, y: p.y / h };
  }) as DocumentQuad;
}
