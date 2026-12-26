import type { HandwritingEraserMode } from '../types/ocr';
import type { HandwritingMap } from './handwritingMap';
import { estimatePaperSurface, type PaperSurface } from './paperSurface';

/** From here on a pixel can belong to a stroke */
const HAND = 60;
/** A stroke is only believed if the network is this sure somewhere along it */
const SURE_HAND = 120;
/** Under a stroke, print is drawn again from here on... */
const PRINT = 75;
/** ...and with its full color from here on */
const SURE_PRINT = 140;
/** Print this uncertain may be the soft edge of a letter and is not overwritten next to a stroke */
const MAYBE_PRINT = 70;
/** How much lighter than print colored ink must be in its brightest channel to tell the two apart by color */
const CLEARLY_LIGHTER = 0.25;
/** Share of a stroke that may lie on print before the print under it is no longer believed */
const GHOST_SHARE = 0.8;
/** How much more such a stroke and the ink beside it must look like handwriting than like print */
const WRITTEN_LEAN = 0;
/** Share of the surroundings that must be empty paper for a stroke to stand alone */
const EMPTY_SHARE = 0.6;
/** Side of the squares in which the ink beside a stroke is compared, as a share of the page */
const LEAN_CELLS = 48;
/** Pixels this light compared to the paper hold no print, whatever the network says */
const PAPER_LIGHT = 0.93;
/** Side of the squares in which the ink color of strokes and of print is averaged, as a share of the page */
const INK_CELLS = 72;
/** Colorfulness (0..1, relative to the paper) above which a stroke is colored ink rather than pencil or black */
const COLORED = 0.13;

type Rgb = [Float32Array, Float32Array, Float32Array];

interface InkGrid {
  gw: number;
  gh: number;
  cell: number;
  /** Colorfulness of the handwriting around each cell */
  handChroma: Float32Array;
  /** Brightest color channel of the handwriting around each cell, relative to the paper */
  handLight: Float32Array;
  /** Color of the print around each cell, relative to the paper */
  print: Rgb;
}

/** Adds up neighbors within a growing distance until every cell has something to go by */
function spread(values: Float32Array[], weight: Float32Array, gw: number, gh: number): void {
  for (let pass = 0; pass < 3; pass++) {
    const oldWeight = weight.slice();
    const old = values.map((v) => v.slice());
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const p = y * gw + x;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
            const q = ny * gw + nx;
            weight[p] += oldWeight[q] * 0.35;
            for (let c = 0; c < values.length; c++) values[c][p] += old[c][q] * 0.35;
          }
        }
      }
    }
  }
}

/** Reads the paper color along one image row out of the coarse grid */
function paperRow(surface: PaperSurface, plane: Float32Array, y: number, w: number, h: number, out: Float32Array) {
  const { gw, gh } = surface;
  const fy = Math.max(0, Math.min(gh - 1, ((y + 0.5) * gh) / h - 0.5));
  const y0 = Math.floor(fy);
  const y1 = Math.min(gh - 1, y0 + 1);
  const ty = fy - y0;
  for (let x = 0; x < w; x++) {
    const fx = Math.max(0, Math.min(gw - 1, ((x + 0.5) * gw) / w - 0.5));
    const x0 = Math.floor(fx);
    const x1 = Math.min(gw - 1, x0 + 1);
    const tx = fx - x0;
    const top = plane[y0 * gw + x0] * (1 - tx) + plane[y0 * gw + x1] * tx;
    const bottom = plane[y1 * gw + x0] * (1 - tx) + plane[y1 * gw + x1] * tx;
    out[x] = top * (1 - ty) + bottom * ty;
  }
}

/** Brings one row of the map to the width of the page */
function mapRow(plane: Uint8Array, map: HandwritingMap, y: number, w: number, h: number, out: Uint8Array): void {
  const fy = Math.max(0, Math.min(map.h - 1, ((y + 0.5) * map.h) / h - 0.5));
  const a = Math.floor(fy) * map.w;
  const b = Math.min(map.h - 1, Math.floor(fy) + 1) * map.w;
  const ty = fy - Math.floor(fy);
  for (let x = 0; x < w; x++) {
    const fx = Math.max(0, Math.min(map.w - 1, ((x + 0.5) * map.w) / w - 0.5));
    const x0 = Math.floor(fx);
    const x1 = Math.min(map.w - 1, x0 + 1);
    const tx = fx - x0;
    const top = plane[a + x0] * (1 - tx) + plane[a + x1] * tx;
    const bottom = plane[b + x0] * (1 - tx) + plane[b + x1] * tx;
    out[x] = top * (1 - ty) + bottom * ty;
  }
}

function measureInk(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  hand: Uint8Array,
  print: Uint8Array,
  surface: PaperSurface,
): InkGrid {
  const cell = Math.max(8, Math.ceil(Math.max(w, h) / INK_CELLS));
  const gw = Math.ceil(w / cell);
  const gh = Math.ceil(h / cell);
  const handChroma = new Float32Array(gw * gh);
  const handLight = new Float32Array(gw * gh);
  const handWeight = new Float32Array(gw * gh);
  const color: Rgb = [new Float32Array(gw * gh), new Float32Array(gw * gh), new Float32Array(gw * gh)];
  const printWeight = new Float32Array(gw * gh);
  const paper = [new Float32Array(w), new Float32Array(w), new Float32Array(w)];
  for (let y = 0; y < h; y++) {
    paperRow(surface, surface.r, y, w, h, paper[0]);
    paperRow(surface, surface.g, y, w, h, paper[1]);
    paperRow(surface, surface.b, y, w, h, paper[2]);
    const gridRow = Math.floor(y / cell) * gw;
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const isHand = hand[p] >= HAND;
      if (!isHand && print[p] < 200) continue;
      const r = Math.min(1.2, data[p * 4] / Math.max(1, paper[0][x]));
      const g = Math.min(1.2, data[p * 4 + 1] / Math.max(1, paper[1][x]));
      const b = Math.min(1.2, data[p * 4 + 2] / Math.max(1, paper[2][x]));
      const q = gridRow + Math.floor(x / cell);
      // Darker pixels say more about an ink than the soft edges of a line
      const weight = Math.max(0, 1.02 - (r * 0.3 + g * 0.59 + b * 0.11)) ** 2;
      if (isHand) {
        if (print[p] >= MAYBE_PRINT) continue;
        const light = Math.max(0, 1.02 - Math.min(r, g, b)) ** 2;
        handChroma[q] += (Math.max(r, g, b) - Math.min(r, g, b)) * light;
        handLight[q] += Math.max(r, g, b) * light;
        handWeight[q] += light;
      } else if (hand[p] < 30) {
        color[0][q] += r * weight;
        color[1][q] += g * weight;
        color[2][q] += b * weight;
        printWeight[q] += weight;
      }
    }
  }
  spread([handChroma, handLight], handWeight, gw, gh);
  spread(color, printWeight, gw, gh);
  for (let q = 0; q < gw * gh; q++) {
    handChroma[q] = handWeight[q] > 0 ? handChroma[q] / handWeight[q] : 0;
    handLight[q] = handWeight[q] > 0 ? handLight[q] / handWeight[q] : 0;
    for (const plane of color) plane[q] = printWeight[q] > 0 ? plane[q] / printWeight[q] : 0.15;
  }
  return { gw, gh, cell, handChroma, handLight, print: color };
}

/** The network sometimes calls whole areas of empty paper print. Takes that back wherever there is no ink. */
function clearEmptyPaper(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  print: Uint8Array,
  surface: PaperSurface,
): void {
  const paper = [new Float32Array(w), new Float32Array(w), new Float32Array(w)];
  for (let y = 0; y < h; y++) {
    paperRow(surface, surface.r, y, w, h, paper[0]);
    paperRow(surface, surface.g, y, w, h, paper[1]);
    paperRow(surface, surface.b, y, w, h, paper[2]);
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (print[p] === 0) continue;
      const light =
        data[p * 4] >= paper[0][x] * PAPER_LIGHT &&
        data[p * 4 + 1] >= paper[1][x] * PAPER_LIGHT &&
        data[p * 4 + 2] >= paper[2][x] * PAPER_LIGHT;
      if (light) print[p] = 0;
    }
  }
}

/** Marks everything within a square of the given radius around marked pixels */
function grow(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const wide = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    let ahead = 0;
    const row = y * w;
    for (let x = 0; x < Math.min(radius, w); x++) ahead += mask[row + x];
    for (let x = 0; x < w; x++) {
      if (x + radius < w) ahead += mask[row + x + radius];
      if (mask[row + x]) last = x;
      if (ahead > 0 || x - last <= radius) wide[row + x] = 1;
      ahead -= mask[row + x];
    }
  }
  const out = new Uint8Array(w * h);
  const count = new Uint16Array(w);
  for (let y = 0; y < Math.min(radius, h); y++) for (let x = 0; x < w; x++) count[x] += wide[y * w + x];
  for (let y = 0; y < h; y++) {
    const incoming = (y + radius) * w;
    const outgoing = (y - radius - 1) * w;
    for (let x = 0; x < w; x++) {
      if (y + radius < h) count[x] += wide[incoming + x];
      if (y - radius - 1 >= 0) count[x] -= wide[outgoing + x];
      if (count[x]) out[y * w + x] = 1;
    }
  }
  return out;
}

/** Finds whole strokes: connected pixels that may be handwriting, at least one of which surely is */
function findStrokes(hand: Uint8Array, w: number, h: number): Uint8Array {
  const stroke = new Uint8Array(w * h);
  const queue: number[] = [];
  for (let p = 0; p < w * h; p++) {
    if (hand[p] < SURE_HAND || stroke[p]) continue;
    stroke[p] = 1;
    queue.push(p);
    while (queue.length > 0) {
      const at = queue.pop()!;
      const x = at % w;
      for (let dy = -w; dy <= w; dy += w) {
        for (let dx = -1; dx <= 1; dx++) {
          const q = at + dy + dx;
          if (q < 0 || q >= w * h || x + dx < 0 || x + dx >= w || stroke[q] || hand[q] < HAND) continue;
          stroke[q] = 1;
          queue.push(q);
        }
      }
    }
  }
  return stroke;
}

/**
 * How much more the ink around each spot looks like handwriting (above 0) or like print (below 0), -1..1.
 * Letters of one word belong together, so this settles the ones that could be either.
 */
function leanAround(hand: Uint8Array, print: Uint8Array, w: number, h: number): (p: number) => number {
  const cell = Math.max(8, Math.round(Math.max(w, h) / LEAN_CELLS));
  const gw = Math.ceil(w / cell);
  const gh = Math.ceil(h / cell);
  const lean = new Float32Array(gw * gh);
  const ink = new Float32Array(gw * gh);
  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / cell) * gw;
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (hand[p] < HAND && print[p] < PRINT) continue;
      const q = row + Math.floor(x / cell);
      lean[q] += (hand[p] - print[p]) / 255;
      ink[q]++;
    }
  }
  return (p) => {
    const cx = Math.floor((p % w) / cell);
    const cy = Math.floor(Math.floor(p / w) / cell);
    let sum = 0;
    let n = 1;
    // Lines run across the page, so neighbors to the side count and those above and below do not
    for (let x = Math.max(0, cx - 2); x <= Math.min(gw - 1, cx + 2); x++) {
      sum += lean[cy * gw + x];
      n += ink[cy * gw + x];
    }
    return sum / n;
  };
}

/**
 * Settles strokes that the network takes for print as well along most of their length. Print that is merely
 * crossed covers a small part of a stroke, so here the same ink is claimed twice. The stroke itself and the
 * ink beside it decide which one it is; print, such as a face in a photo, is no stroke. Handwriting with
 * empty paper around it is returned, because drawing "print" again there would leave a ghost of it on the page.
 */
function settleDoubtfulStrokes(
  stroke: Uint8Array,
  hand: Uint8Array,
  print: Uint8Array,
  w: number,
  h: number,
  away: number,
): Uint8Array {
  const doubtful = new Uint8Array(w * h);
  const seen = new Uint8Array(w * h);
  const around = leanAround(hand, print, w, h);
  for (let start = 0; start < w * h; start++) {
    if (!stroke[start] || seen[start]) continue;
    seen[start] = 1;
    const members = [start];
    let both = 0;
    let own = 0;
    let beside = 0;
    let empty = 0;
    let outside = 0;
    for (let i = 0; i < members.length; i++) {
      const at = members[i];
      if (print[at] >= PRINT) both++;
      own += (hand[at] - print[at]) / 255;
      if (i % 8 === 0) beside += around(at) * 8;
      const x = at % w;
      for (const q of [x >= away ? at - away : -1, x + away < w ? at + away : -1, at - away * w, at + away * w]) {
        if (q < 0 || q >= w * h || stroke[q]) continue;
        outside++;
        if (print[q] < MAYBE_PRINT) empty++;
      }
      for (let dy = -w; dy <= w; dy += w) {
        for (let dx = -1; dx <= 1; dx++) {
          const q = at + dy + dx;
          if (q < 0 || q >= w * h || x + dx < 0 || x + dx >= w || seen[q] || !stroke[q]) continue;
          seen[q] = 1;
          members.push(q);
        }
      }
    }
    if (both <= members.length * GHOST_SHARE) continue;
    const written = (own + beside) / members.length > WRITTEN_LEAN;
    const alone = empty > outside * EMPTY_SHARE;
    if (written && !alone) continue;
    for (const p of members) {
      if (written) doubtful[p] = 1;
      else stroke[p] = 0;
    }
  }
  return doubtful;
}

/** Fills the holes from their edges inwards with the paper around them, so tinted and shaded paper stays even */
function fillFromEdges(data: Uint8ClampedArray, w: number, h: number, hole: Uint8Array, usable: Uint8Array): number[] {
  let front: number[] = [];
  const known = usable.slice();
  for (let p = 0; p < w * h; p++) if (hole[p]) front.push(p);
  const reach = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1];
  // Strokes are thin. What is still open after this many rounds is a large area and gets the paper color.
  for (let round = 0; round < 40 && front.length > 0; round++) {
    const rest: number[] = [];
    const done: number[] = [];
    for (const p of front) {
      const x = p % w;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let k = 0; k < 8; k++) {
        const q = p + reach[k];
        if (q < 0 || q >= w * h || Math.abs((q % w) - x) > 1 || known[q] !== 1) continue;
        r += data[q * 4];
        g += data[q * 4 + 1];
        b += data[q * 4 + 2];
        n++;
      }
      if (n < 2) {
        rest.push(p);
        continue;
      }
      data[p * 4] = r / n;
      data[p * 4 + 1] = g / n;
      data[p * 4 + 2] = b / n;
      done.push(p);
    }
    for (const p of done) known[p] = 1;
    if (done.length === 0) break;
    front = rest;
  }
  return front;
}

/**
 * Takes handwriting off a page. Where a stroke crosses print, the print is drawn again in its own color
 * instead of being erased along with the stroke.
 *
 * 'color_pen' removes colored ink and markers only, 'all_marks' also pencil and black pen.
 */
export function removeHandwriting(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  map: HandwritingMap,
  mode: Exclude<HandwritingEraserMode, 'off'>,
): void {
  const total = w * h;
  const hand = new Uint8Array(total);
  const print = new Uint8Array(total);
  for (let y = 0; y < h; y++) {
    mapRow(map.hand, map, y, w, h, hand.subarray(y * w, (y + 1) * w));
    mapRow(map.print, map, y, w, h, print.subarray(y * w, (y + 1) * w));
  }
  const surface = estimatePaperSurface(data, w, h);
  clearEmptyPaper(data, w, h, print, surface);
  const ink = measureInk(data, w, h, hand, print, surface);
  const cellAt = (p: number) => Math.floor(Math.floor(p / w) / ink.cell) * ink.gw + Math.floor((p % w) / ink.cell);

  // The soft edge and the color bleeding of a stroke reach a little further than the stroke, so the new
  // background comes from beyond them
  const reach = Math.max(2, Math.round(Math.max(w, h) / 620));
  const stroke = findStrokes(hand, w, h);
  const ghosts = settleDoubtfulStrokes(stroke, hand, print, w, h, reach * 3);
  let any = false;
  for (let p = 0; p < total; p++) {
    if (!stroke[p]) continue;
    if (mode === 'color_pen' && ink.handChroma[cellAt(p)] < COLORED) stroke[p] = 0;
    else any = true;
  }
  if (!any) return;

  const near = grow(stroke, w, h, reach);
  const around = grow(stroke, w, h, reach * 3);
  const doubtful = grow(ghosts, w, h, reach);
  const refill = new Uint8Array(total);
  const usable = new Uint8Array(total);
  for (let p = 0; p < total; p++) {
    if (stroke[p] || (around[p] && print[p] < MAYBE_PRINT)) refill[p] = 1;
    else if (print[p] < 15 && hand[p] < 30) usable[p] = 1;
  }
  const before = data.slice();
  let open = fillFromEdges(data, w, h, refill, usable);
  if (open.length > 0) {
    // Nothing clean nearby, such as in a dark corner: whatever is next to the stroke still fits better than
    // the estimated paper color
    const rest = new Uint8Array(total);
    for (const p of open) rest[p] = 1;
    for (let p = 0; p < total; p++) usable[p] = !rest[p] && (refill[p] || hand[p] < 30) ? 1 : 0;
    open = fillFromEdges(data, w, h, rest, usable);
  }

  const paper = [new Float32Array(w), new Float32Array(w), new Float32Array(w)];
  const planes = [surface.r, surface.g, surface.b];
  let at = 0;
  for (let y = 0; y < h; y++) {
    const end = (y + 1) * w;
    let ready = false;
    const readPaper = () => {
      if (!ready) for (let c = 0; c < 3; c++) paperRow(surface, planes[c], y, w, h, paper[c]);
      ready = true;
    };
    for (; at < open.length && open[at] < end; at++) {
      readPaper();
      const p = open[at];
      for (let c = 0; c < 3; c++) data[p * 4 + c] = paper[c][p - y * w];
    }
    for (let p = y * w; p < end; p++) {
      if (!refill[p]) continue;
      if (!near[p]) {
        // Further away only smudges of the stroke are replaced, clean paper keeps its own grain
        const i = p * 4;
        const smudged =
          before[i] < data[i] * 0.94 || before[i + 1] < data[i + 1] * 0.94 || before[i + 2] < data[i + 2] * 0.94;
        if (!smudged) for (let c = 0; c < 3; c++) data[i + c] = before[i + c];
        continue;
      }
      readPaper();
      const x = p - y * w;
      const q = cellAt(p);
      const printLight = Math.min(1, Math.max(ink.print[0][q], ink.print[1][q], ink.print[2][q]));
      const gap = ink.handLight[q] - printLight;
      let cover = 0;
      if (ink.handChroma[q] >= COLORED && gap >= CLEARLY_LIGHTER) {
        // Red ink stays bright in red and blue ink in blue, print is dark in every channel, also under the ink
        const i = p * 4;
        const light = Math.max(before[i] / paper[0][x], before[i + 1] / paper[1][x], before[i + 2] / paper[2][x]);
        cover = Math.max(0, Math.min(1, ((ink.handLight[q] - light) / gap - 0.3) / 0.4));
      } else if (!doubtful[p]) {
        cover = Math.max(0, Math.min(1, (print[p] - PRINT) / (SURE_PRINT - PRINT)));
      }
      if (cover === 0) continue;
      const grid = Math.min(surface.gh - 1, Math.floor((y * surface.gh) / h)) * surface.gw;
      const picture = surface.picture[grid + Math.min(surface.gw - 1, Math.floor((x * surface.gw) / w))];
      for (let c = 0; c < 3; c++) {
        const inkColor = Math.min(1, ink.print[c][q]) * paper[c][x];
        const drawn = data[p * 4 + c] * (1 - cover) + inkColor * cover;
        // Inside a photo there is no single ink color, so its pixels stay as they were
        data[p * 4 + c] = drawn * (1 - picture) + before[p * 4 + c] * picture;
      }
    }
  }
}
