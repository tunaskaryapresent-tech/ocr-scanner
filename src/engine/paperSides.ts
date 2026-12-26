import type { DocumentQuad, Point2D } from '../types/ocr';
import { createCanvas } from './canvas';
import { canvasToPlanes, downloadModel, downloadModelRuntime, runModel } from './onDeviceModel';
import { overlap } from './paperEdgeFit';
import { type Region, regionAround, stretchRegion } from './photoRegion';

/**
 * Finds the four sides of the sheet of paper with a small network made for this app. It was trained on sheets held
 * in a hand, running out of the photo and lying on other sheets, and draws each side also where a finger covers it.
 * Corners can lie outside the photo, when the paper does.
 */
const PAPER_SIDES_MODEL = 'paper-sides-1.bin';

const INPUT = 256;
const WHOLE_PHOTO: Region = { x0: 0, y0: 0, x1: 1, y1: 1 };

export interface PaperOutline {
  /** Corners in 0..1 coordinates of the photo */
  quad: DocumentQuad;
  /** How sure the network is that there is a sheet of paper, 0..1 */
  confidence: number;
}

/** nx * x + ny * y = d, with the normal pointing out of the sheet */
interface Side {
  nx: number;
  ny: number;
  d: number;
}

const OUTWARD = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
/** Cells with less than this say nothing about where a side is */
const FAINT = 0.12;
const SIDE_SEEN = 0.3;
const PAPER_SEEN = 0.6;
/** What a part of the photo has to show when nothing was found in the whole */
const CLEARLY_PAPER = 0.8;
/** How well the closer look has to match the first one. Otherwise it found something else, such as half of the page. */
const SAME_SHEET = 0.85;
const FAINT_SIDE = 0.15;
const MAX_OPTIONS = 3;
/** Raises the values between 0 and 1 of the page map; 1 leaves them as they are */
const MAYBE_PAPER = 0.5;
/** What the page map has to gain from putting one side where its own map is dark */
const DOUBT_COST = 0.05;

/** A side can lean this far from level or upright, in degrees */
const MAX_LEAN = 52;
const LEAN_STEP = 2;

/** The line with the most brightness on it, among all that face more or less outwards */
function brightestLine(cells: { x: number; y: number; p: number }[], n: number, outward: number[]): Side {
  const middle = n / 2;
  const reach = Math.ceil(n * 0.75);
  const bins = new Float32Array(2 * reach + 1);
  let best: Side = { nx: outward[0], ny: outward[1], d: 0 };
  let most = -1;
  for (let lean = -MAX_LEAN; lean <= MAX_LEAN; lean += LEAN_STEP) {
    const [c, s] = [Math.cos((lean * Math.PI) / 180), Math.sin((lean * Math.PI) / 180)];
    const nx = outward[0] * c - outward[1] * s;
    const ny = outward[0] * s + outward[1] * c;
    bins.fill(0);
    for (const cell of cells) {
      bins[Math.round((cell.x - middle) * nx + (cell.y - middle) * ny) + reach] += cell.p;
    }
    for (let i = 1; i < 2 * reach; i++) {
      const sum = bins[i] + 0.7 * (bins[i - 1] + bins[i + 1]);
      if (sum > most) {
        most = sum;
        best = { nx, ny, d: i - reach + middle * (nx + ny) };
      }
    }
  }
  return best;
}

/** One of the places where a side can be. Strength 1 is the most likely one. */
interface SideOption extends Side {
  strength: number;
}

interface Cell extends Point2D {
  p: number;
}

/** Turns and moves a line until it runs through the middle of the bright cells close to it */
function settle(start: Side, cells: Cell[]): Side {
  let line = start;
  for (let round = 0; round < 3; round++) {
    let [sum, mx, my] = [0, 0, 0];
    // Cells far from the line belong to something else
    const weights = cells.map(({ x, y, p }) => {
      const off = line.nx * x + line.ny * y - line.d;
      const w = p * p * Math.exp((-off * off) / 8);
      sum += w;
      mx += w * x;
      my += w * y;
      return w;
    });
    if (sum < 1e-6) return line;
    mx /= sum;
    my /= sum;
    let [xx, yy, xy] = [0, 0, 0];
    cells.forEach(({ x, y }, i) => {
      xx += weights[i] * (x - mx) ** 2;
      yy += weights[i] * (y - my) ** 2;
      xy += weights[i] * (x - mx) * (y - my);
    });
    const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
    let [nx, ny] = [-Math.sin(angle), Math.cos(angle)];
    if (nx * line.nx + ny * line.ny < 0) [nx, ny] = [-nx, -ny];
    // Too few cells to tell a direction from
    if (nx * line.nx + ny * line.ny < 0.97) return line;
    line = { nx, ny, d: nx * mx + ny * my };
  }
  return line;
}

/**
 * The places where a side can be, the brightest line in its map first. Empty when that side is not in the photo.
 * A fold, a pen or a coloured band across the sheet often shows up next to the real side.
 */
function linesThrough(map: Float32Array, n: number, outward: number[]): SideOption[] {
  let cells: Cell[] = [];
  for (let i = 0; i < map.length; i++) {
    if (map[i] > FAINT) cells.push({ x: (i % n) + 0.5, y: Math.floor(i / n) + 0.5, p: map[i] });
  }
  const options: SideOption[] = [];
  let first = 0;
  while (options.length < MAX_OPTIONS && cells.length >= 6) {
    const strongest = cells.map((c) => c.p).sort((a, b) => b - a).slice(0, 12);
    if (strongest.reduce((sum, p) => sum + p, 0) / 12 < (options.length ? FAINT_SIDE : SIDE_SEEN)) break;
    const line = settle(brightestLine(cells, n, outward), cells);
    const off = (c: Cell) => Math.abs(line.nx * c.x + line.ny * c.y - line.d);
    const light = cells.reduce((sum, c) => sum + (off(c) < 1.5 ? c.p : 0), 0);
    first ||= light;
    options.push({ ...line, strength: Math.min(1, light / Math.max(first, 1e-6)) });
    cells = cells.filter((c) => off(c) > 2.5);
  }
  return options;
}

/** A sheet has four corners that are neither very sharp nor flat */
export function isSheetShape(corners: Point2D[]): boolean {
  return corners.every((c, i) => {
    const [p, n] = [corners[(i + 3) % 4], corners[(i + 1) % 4]];
    const [ax, ay, bx, by] = [p.x - c.x, p.y - c.y, n.x - c.x, n.y - c.y];
    const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
    return bx * ay - by * ax > 0 && Math.abs(ax * bx + ay * by) < 0.82 * lengths;
  });
}

/** The corners where four sides meet, in map cells */
function meetingPoints(sides: Side[]): Point2D[] | null {
  const corners: Point2D[] = [];
  for (let i = 0; i < 4; i++) {
    const [a, b] = [sides[(i + 3) % 4], sides[i]];
    const det = a.nx * b.ny - b.nx * a.ny;
    if (Math.abs(det) < 0.15) return null;
    corners.push({ x: (a.d * b.ny - b.d * a.ny) / det, y: (a.nx * b.d - b.nx * a.d) / det });
  }
  return corners;
}

/** How well the area within four sides covers the paper in the page map, 0..1 */
function agreement(sides: Side[], page: Float32Array, n: number): number {
  let [both, either] = [0, 0];
  for (let y = 0; y < n; y += 2) {
    for (let x = 0; x < n; x += 2) {
      const inside = sides.every((s) => s.nx * (x + 0.5) + s.ny * (y + 0.5) < s.d);
      const p = page[y * n + x];
      if (inside) both += p;
      either += inside ? 1 : p;
    }
  }
  return both / Math.max(either, 1);
}

/** Turns the page map and the four side maps into corners */
function readMaps(maps: Float32Array, n: number): PaperOutline | null {
  const cells = n * n;
  const prob = maps.map((v) => 1 / (1 + Math.exp(-v)));
  const page = prob.subarray(0, cells);
  const paper: Point2D[] = [];
  let score = 0;
  for (let i = 0; i < cells; i++) {
    if (page[i] > score) score = page[i];
    if (page[i] > 0.5) paper.push({ x: (i % n) + 0.5, y: Math.floor(i / n) + 0.5 });
  }
  if (score < PAPER_SEEN || paper.length < 4) return null;

  /** The line in this direction just past the last bit of paper, leaving out a few stray cells */
  const pastPaper = ([nx, ny]: number[]): Side => {
    const reach = Float32Array.from(paper, (p) => p.x * nx + p.y * ny).sort();
    return { nx, ny, d: reach[Math.floor((reach.length - 1) * 0.997)] + 0.5 };
  };

  const lines = OUTWARD.map((out, i) => linesThrough(prob.subarray(cells * (i + 1), cells * (i + 2)), n, out));
  const found = lines.map((options): SideOption | undefined => options[0]);
  // A side that is not in the photo, or was drawn in the wrong place, runs level with the side across from it
  const choices = lines.map((options, i): SideOption[] => {
    const [before, across, after] = [found[(i + 3) % 4], found[(i + 2) % 4], found[(i + 1) % 4]];
    const guess = { strength: options.length ? 0 : 1 };
    if (across) return [...options, { ...pastPaper([-across.nx, -across.ny]), ...guess }];
    // Square to the sides next to it
    const ux = (after?.nx ?? 0) - (before?.nx ?? 0);
    const uy = (after?.ny ?? 0) - (before?.ny ?? 0);
    const length = Math.hypot(ux, uy);
    if (length > 1e-3) return [...options, { ...pastPaper([uy / length, -ux / length]), ...guess }];
    return options.length ? options : [{ ...pastPaper(OUTWARD[i]), ...guess }];
  });

  // Losing a part of the page is worse than keeping a bit too much, so cells that may be paper count as well
  const maybePaper = page.map((p) => p ** MAYBE_PAPER);
  let best: { corners: Point2D[]; fit: number } | null = null;
  for (const top of choices[0]) {
    for (const right of choices[1]) {
      for (const bottom of choices[2]) {
        for (const left of choices[3]) {
          const sides = [top, right, bottom, left];
          const corners = meetingPoints(sides);
          if (!corners || !isSheetShape(corners)) continue;
          const doubt = sides.reduce((sum, side) => sum + 1 - side.strength, 0);
          const fit = agreement(sides, maybePaper, n) - DOUBT_COST * doubt;
          if (!best || fit > best.fit) best = { corners, fit };
        }
      }
    }
  }
  if (!best) return null;
  const quad = best.corners.map((p) => ({ x: p.x / n, y: p.y / n })) as DocumentQuad;
  return { quad, confidence: score };
}

const inPixels = (quad: DocumentQuad, photo: HTMLCanvasElement) =>
  quad.map((p) => ({ x: p.x * photo.width, y: p.y * photo.height }));

async function look(photo: HTMLCanvasElement, region: Region): Promise<PaperOutline | null> {
  const input = canvasToPlanes(stretchRegion(photo, region, INPUT), 1 / 127.5, -1);
  const { data, dims } = await runModel(PAPER_SIDES_MODEL, input, [1, 3, INPUT, INPUT]);
  const outline = readMaps(data, dims[3]);
  if (!outline) return null;
  const quad = outline.quad.map((p) => ({
    x: region.x0 + p.x * (region.x1 - region.x0),
    y: region.y0 + p.y * (region.y1 - region.y0),
  })) as DocumentQuad;
  return isSheetShape(inPixels(quad, photo)) ? { ...outline, quad } : null;
}

/**
 * Parts of the photo to look at when nothing was found in the whole. A sheet held up to a webcam is small in a
 * wide, busy picture, and a wide picture is also squeezed when it is made square for the network.
 */
function closerLooks(aspect: number): Region[] {
  const middle = { x0: 0.15, y0: 0.15, x1: 0.85, y1: 0.85 };
  const span = Math.min(aspect, 1 / aspect);
  if (span > 0.87) return [middle];
  const parts = [0, (1 - span) / 2, 1 - span].map(
    (from): Region =>
      aspect > 1 ? { x0: from, y0: 0, x1: from + span, y1: 1 } : { x0: 0, y0: from, x1: 1, y1: from + span },
  );
  return [...parts, middle];
}

/** Fetches the network and what runs it (2.6 MB), without starting it */
export async function downloadPaperFinder(): Promise<void> {
  await Promise.all([downloadModel(PAPER_SIDES_MODEL), downloadModelRuntime()]);
}

let isStarted = false;

/** Starts the network in the background, so that the first photo does not have to wait for it */
export function prewarmPaperFinder(): void {
  if (isStarted) return;
  isStarted = true;
  look(createCanvas(64, 64), WHOLE_PHOTO).catch(() => {
    isStarted = false;
  });
}

/** How long a photo waits for the network to be downloaded. After that its edges are searched without it. */
const NETWORK_WAIT_MS = 10000;

async function networkArrives(): Promise<void> {
  let timer = 0;
  const tooLong = new Promise<never>((_, reject) => {
    timer = self.setTimeout(() => reject(new Error('The network takes too long to download')), NETWORK_WAIT_MS);
  });
  try {
    await Promise.race([downloadPaperFinder(), tooLong]);
  } finally {
    self.clearTimeout(timer);
  }
}

/** Looks at the whole photo and then closer at the sheet. Null when there is no sheet of paper in the photo. */
export async function findPaperSides(photo: HTMLCanvasElement): Promise<PaperOutline | null> {
  await networkArrives();
  let first = await look(photo, WHOLE_PHOTO);
  if (!first) {
    for (const part of closerLooks(photo.width / photo.height)) {
      const seen = await look(photo, part);
      if (seen && seen.confidence > Math.max(first?.confidence ?? 0, CLEARLY_PAPER)) first = seen;
    }
  }
  if (!first) return null;
  const inPhoto = (v: number) => Math.max(0, Math.min(1, v));
  const region = regionAround(first.quad.map((p) => ({ x: inPhoto(p.x), y: inPhoto(p.y) })), 0.12);
  const [spanX, spanY] = [region.x1 - region.x0, region.y1 - region.y0];
  if ((spanX > 0.93 && spanY > 0.93) || spanX * photo.width < 20 || spanY * photo.height < 20) return first;
  const closer = await look(photo, region);
  return closer && overlap(inPixels(closer.quad, photo), inPixels(first.quad, photo)) > SAME_SHEET
    ? { ...closer, confidence: first.confidence }
    : first;
}
