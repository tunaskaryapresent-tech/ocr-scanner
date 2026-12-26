/**
 * Finds how the paper itself looks in a photo: its brightness and tint at every spot, as if nothing
 * had been printed on it. Dividing the photo by this surface removes shadows, folds and lamp tint
 * without touching the ink.
 *
 * Shadows and printed areas (photos, colored boxes) are both large and dark, so they are told apart
 * by their outline: a shadow fades in and usually comes in from the page edge, print starts abruptly.
 */

export interface PaperSurface {
  gw: number;
  gh: number;
  /** Paper color per grid cell, 0..255 */
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  /** 0 = plain paper with ink on it, 1 = photo or filled area whose tones must be kept */
  picture: Float32Array;
  /** Brightness of the darkest ink around each cell, relative to the paper (0..1) */
  ink: Float32Array;
  /** How far the paper color may be off at a shadow edge or fold, relative to the paper */
  slack: Float32Array;
  /** Typical paper color of the whole page, 0..255 */
  tint: [number, number, number];
  /** Grain of the paper relative to its brightness */
  noise: number;
}

const GRID_LONG_SIDE = 320;
/** Dark marks up to twice this many cells wide count as ink, not as a darker paper */
const STROKE_RADIUS = 3;

/** Sliding maximum (or minimum) along one axis; the radius is small, so the direct loop is fastest. */
function slideExtreme(
  src: Float32Array,
  w: number,
  h: number,
  radius: number,
  vertical: boolean,
  pickMax: boolean,
): Float32Array {
  const out = new Float32Array(src.length);
  const step = vertical ? w : 1;
  const len = vertical ? h : w;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const pos = vertical ? y : x;
      const at = y * w + x;
      const from = Math.max(-radius, -pos);
      const to = Math.min(radius, len - 1 - pos);
      let best = src[at];
      for (let k = from; k <= to; k++) {
        const v = src[at + k * step];
        if (pickMax ? v > best : v < best) best = v;
      }
      out[at] = best;
    }
  }
  return out;
}

function dilate(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  return slideExtreme(slideExtreme(src, w, h, radius, false, true), w, h, radius, true, true);
}

function erode(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  return slideExtreme(slideExtreme(src, w, h, radius, false, false), w, h, radius, true, false);
}

function boxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  let cur = src;
  for (const vertical of [false, true]) {
    const out = new Float32Array(cur.length);
    const step = vertical ? w : 1;
    const len = vertical ? h : w;
    const lines = vertical ? w : h;
    for (let line = 0; line < lines; line++) {
      const start = vertical ? line : line * w;
      let sum = 0;
      let count = 0;
      for (let k = 0; k < Math.min(len, radius); k++) {
        sum += cur[start + k * step];
        count++;
      }
      for (let k = 0; k < len; k++) {
        if (k + radius < len) {
          sum += cur[start + (k + radius) * step];
          count++;
        }
        if (k - radius - 1 >= 0) {
          sum -= cur[start + (k - radius - 1) * step];
          count--;
        }
        out[start + k * step] = sum / count;
      }
    }
    cur = out;
  }
  return cur;
}

/** Fills cells without a known value from the surrounding known ones, coarse to fine. */
function fillUnknown(channels: Float32Array[], known: Float32Array, w: number, h: number): void {
  if (w < 2 && h < 2) return;
  const cw = Math.max(1, (w + 1) >> 1);
  const ch = Math.max(1, (h + 1) >> 1);
  const coarseKnown = new Float32Array(cw * ch);
  const coarse = channels.map(() => new Float32Array(cw * ch));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (known[p] <= 0) continue;
      const q = (y >> 1) * cw + (x >> 1);
      coarseKnown[q] += known[p];
      for (let c = 0; c < channels.length; c++) coarse[c][q] += channels[c][p] * known[p];
    }
  }
  for (let q = 0; q < coarseKnown.length; q++) {
    if (coarseKnown[q] <= 0) continue;
    for (let c = 0; c < coarse.length; c++) coarse[c][q] /= coarseKnown[q];
    coarseKnown[q] = Math.min(1, coarseKnown[q]);
  }
  if (coarseKnown.some((v) => v < 1) && coarseKnown.some((v) => v > 0)) {
    fillUnknown(coarse, coarseKnown, cw, ch);
  }
  for (let y = 0; y < h; y++) {
    const gy = Math.max(0, Math.min(ch - 1, (y - 0.5) / 2));
    const y0 = gy | 0;
    const y1 = Math.min(ch - 1, y0 + 1);
    const fy = gy - y0;
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (known[p] >= 1) continue;
      const gx = Math.max(0, Math.min(cw - 1, (x - 0.5) / 2));
      const x0 = gx | 0;
      const x1 = Math.min(cw - 1, x0 + 1);
      const fx = gx - x0;
      for (let c = 0; c < channels.length; c++) {
        const s = coarse[c];
        const top = s[y0 * cw + x0] * (1 - fx) + s[y0 * cw + x1] * fx;
        const low = s[y1 * cw + x0] * (1 - fx) + s[y1 * cw + x1] * fx;
        channels[c][p] = channels[c][p] * known[p] + (top * (1 - fy) + low * fy) * (1 - known[p]);
      }
    }
  }
}

/** True where the value jumps within a couple of cells instead of fading over many. */
function isAbrupt(v: Float32Array, at: number, step: number, pos: number, len: number, least: number): boolean {
  const near = Math.abs(v[at + Math.min(2, len - 1 - pos) * step] - v[at - Math.min(1, pos) * step]);
  if (near < least) return false;
  const far = Math.abs(v[at + Math.min(6, len - 1 - pos) * step] - v[at - Math.min(5, pos) * step]);
  return near > far * 0.53;
}

/** Labels areas whose brightness and tint only change gradually. */
function labelSmoothAreas(
  light: Float32Array,
  warm: Float32Array,
  green: Float32Array,
  w: number,
  h: number,
): { label: Int32Array; count: number } {
  const total = w * h;
  const label = new Int32Array(total).fill(-1);
  // Outline cells belong to no area at first, so that areas cannot leak through a gap in an outline
  const outline = new Uint8Array(total);
  const jumps = (p: number, step: number, pos: number, len: number) =>
    isAbrupt(light, p, step, pos, len, 0.04) ||
    isAbrupt(warm, p, step, pos, len, 0.05) ||
    isAbrupt(green, p, step, pos, len, 0.04);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (jumps(p, 1, x, w) || jumps(p, w, y, h)) outline[p] = 1;
    }
  }
  const queue = new Int32Array(total);
  const pending = new Int32Array(total);
  let count = 0;
  for (let seed = 0; seed < total; seed++) {
    if (label[seed] >= 0 || outline[seed]) continue;
    let top = 0;
    queue[top++] = seed;
    label[seed] = count;
    while (top > 0) {
      const p = queue[--top];
      const x = p % w;
      const visit = (q: number) => {
        if (label[q] < 0 && !outline[q]) {
          label[q] = count;
          queue[top++] = q;
        }
      };
      if (x + 1 < w) visit(p + 1);
      if (x > 0) visit(p - 1);
      if (p + w < total) visit(p + w);
      if (p >= w) visit(p - w);
    }
    count++;
  }

  // Each outline cell then joins the neighboring area it looks most like
  for (let left = 1, round = 0; left > 0 && round < w + h; round++) {
    left = 0;
    let n = 0;
    for (let p = 0; p < total; p++) {
      if (label[p] >= 0) continue;
      const x = p % w;
      let best = -1;
      let bestDiff = Infinity;
      const compare = (q: number) => {
        if (label[q] < 0) return;
        const diff =
          Math.abs(light[q] - light[p]) + Math.abs(warm[q] - warm[p]) + Math.abs(green[q] - green[p]);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = label[q];
        }
      };
      if (x + 1 < w) compare(p + 1);
      if (x > 0) compare(p - 1);
      if (p + w < total) compare(p + w);
      if (p >= w) compare(p - w);
      if (best >= 0) {
        queue[n++] = p;
        pending[p] = best;
      } else left++;
    }
    for (let k = 0; k < n; k++) label[queue[k]] = pending[queue[k]];
    if (n === 0) break;
  }
  for (let p = 0; p < total; p++) if (label[p] < 0) label[p] = count;
  return { label, count: count + 1 };
}

/** Sets enclosed zero areas smaller than the limit to one. */
function fillSmallHoles(mask: Float32Array, w: number, h: number, limit: number): void {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  for (let seed = 0; seed < mask.length; seed++) {
    if (mask[seed] > 0 || seen[seed]) continue;
    let end = 0;
    let open = false;
    queue[end++] = seed;
    seen[seed] = 1;
    for (let k = 0; k < end; k++) {
      const p = queue[k];
      const x = p % w;
      if (x === 0 || x === w - 1 || p < w || p >= w * (h - 1)) open = true;
      for (const q of [x + 1 < w ? p + 1 : -1, x > 0 ? p - 1 : -1, p + w, p - w]) {
        if (q < 0 || q >= mask.length || seen[q] || mask[q] > 0) continue;
        seen[q] = 1;
        queue[end++] = q;
      }
    }
    if (!open && end < limit) for (let k = 0; k < end; k++) mask[queue[k]] = 1;
  }
}

/** Most common paper tint, weighted towards bright cells. */
function commonTint(light: Float32Array, warm: Float32Array, green: Float32Array): [number, number] {
  const bins = 48;
  const hist = new Float32Array(bins * bins);
  const toBin = (v: number) => Math.max(0, Math.min(bins - 1, Math.round((v + 1.2) * (bins / 2.4))));
  let brightest = 0;
  for (const v of light) if (v > brightest) brightest = v;
  for (let p = 0; p < light.length; p++) {
    hist[toBin(warm[p]) * bins + toBin(green[p])] += Math.exp(light[p] - brightest) ** 1.5;
  }
  let best = 0;
  for (let k = 0; k < hist.length; k++) if (hist[k] > hist[best]) best = k;
  const w0 = Math.floor(best / bins) * (2.4 / bins) - 1.2;
  const g0 = (best % bins) * (2.4 / bins) - 1.2;
  let sw = 0;
  let sg = 0;
  let n = 0;
  for (let p = 0; p < light.length; p++) {
    if (Math.abs(warm[p] - w0) > 0.08 || Math.abs(green[p] - g0) > 0.08) continue;
    sw += warm[p];
    sg += green[p];
    n++;
  }
  return n ? [sw / n, sg / n] : [w0, g0];
}

/** 1 where a cell holds no stroke and differs only slightly from its neighbors, else 0 (softened). */
function findGradualShade(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  darkest: Float32Array,
  w: number,
  h: number,
  coarseness: number,
): Float32Array {
  // On a small picture each cell covers more of the page, so a shadow changes more per cell
  const mostStep = 1.34 ** coarseness;
  const leastDark = 0.82 ** coarseness;
  const flat = new Float32Array(w * h);
  const lum = (p: number) => r[p] * 0.299 + g[p] * 0.587 + b[p] * 0.114 + 4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const v = lum(p);
      const across = lum(x + 1 < w ? p + 1 : p) / lum(x > 0 ? p - 1 : p);
      const along = lum(y + 1 < h ? p + w : p) / lum(y > 0 ? p - w : p);
      const step = Math.max(across, 1 / across, along, 1 / along);
      if (step < mostStep && darkest[p] + 4 > v * leastDark) flat[p] = 1;
    }
  }
  return boxBlur(erode(flat, w, h, 1), w, h, 1);
}

export function estimatePaperSurface(rgba: Uint8ClampedArray, w: number, h: number): PaperSurface {
  const cell = Math.max(2, Math.max(w, h) / GRID_LONG_SIDE);
  const gw = Math.max(1, Math.round(w / cell));
  const gh = Math.max(1, Math.round(h / cell));
  const total = gw * gh;
  const r = new Float32Array(total);
  const g = new Float32Array(total);
  const b = new Float32Array(total);
  const darkest = new Float32Array(total);

  // Each cell takes the color of its brighter half, which skips most thin strokes
  for (let gy = 0; gy < gh; gy++) {
    const y0 = Math.floor((gy * h) / gh);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * h) / gh));
    for (let gx = 0; gx < gw; gx++) {
      const x0 = Math.floor((gx * w) / gw);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * w) / gw));
      let sum = 0;
      let n = 0;
      let low = 1e9;
      for (let y = y0; y < y1; y++) {
        for (let i = (y * w + x0) * 4, end = (y * w + x1) * 4; i < end; i += 4) {
          const v = rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114;
          sum += v;
          n++;
          if (v < low) low = v;
        }
      }
      const mean = sum / n;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let m = 0;
      for (let y = y0; y < y1; y++) {
        for (let i = (y * w + x0) * 4, end = (y * w + x1) * 4; i < end; i += 4) {
          if (rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114 < mean - 0.01) continue;
          sr += rgba[i];
          sg += rgba[i + 1];
          sb += rgba[i + 2];
          m++;
        }
      }
      const p = gy * gw + gx;
      const inv = 1 / Math.max(1, m);
      r[p] = sr * inv;
      g[p] = sg * inv;
      b[p] = sb * inv;
      darkest[p] = low;
    }
  }

  // Closing removes ink strokes while shadow outlines stay where they are. The narrow tips of a finger
  // shadow would be taken for strokes, but they fade so gradually that they can be recognized.
  const gradual = findGradualShade(r, g, b, darkest, gw, gh, Math.max(1, GRID_LONG_SIDE / Math.max(gw, gh)));
  const close = (c: Float32Array) => {
    const soft = boxBlur(c, gw, gh, 1);
    const closed = erode(dilate(soft, gw, gh, STROKE_RADIUS), gw, gh, STROKE_RADIUS);
    for (let p = 0; p < total; p++) closed[p] += (soft[p] - closed[p]) * gradual[p];
    return closed;
  };
  const paper = [close(r), close(g), close(b)];

  const light = new Float32Array(total);
  const warm = new Float32Array(total);
  const green = new Float32Array(total);
  for (let p = 0; p < total; p++) {
    const cr = paper[0][p] + 4;
    const cg = paper[1][p] + 4;
    const cb = paper[2][p] + 4;
    light[p] = Math.log(cr * 0.299 + cg * 0.587 + cb * 0.114);
    warm[p] = Math.log(cr / cb);
    green[p] = Math.log(cg / Math.sqrt(cr * cb));
  }
  const [tintWarm, tintGreen] = commonTint(light, warm, green);

  const { label, count } = labelSmoothAreas(light, warm, green, gw, gh);
  const area = new Int32Array(count);
  const rim = new Int32Array(count);
  const sumLight = new Float32Array(count);
  const oddTint = new Int32Array(count);
  const isOddTint = (p: number) =>
    Math.abs(warm[p] - tintWarm) > 0.2 || Math.abs(green[p] - tintGreen) > 0.1;
  for (let p = 0; p < total; p++) {
    const k = label[p];
    const x = p % gw;
    area[k]++;
    sumLight[k] += light[p];
    if (x < 2 || x >= gw - 2 || p < gw * 2 || p >= total - gw * 2) rim[k]++;
    if (isOddTint(p)) oddTint[k]++;
  }
  // The largest area in the common tint is the paper; the others are compared with it
  let main = 0;
  for (let k = 0; k < count; k++) {
    if (area[k] > 0 && oddTint[k] < area[k] * 0.5 && area[k] * Math.exp(sumLight[k] / area[k]) >
      area[main] * Math.exp(sumLight[main] / area[main])) main = k;
  }
  const mainLight = sumLight[main] / Math.max(1, area[main]);
  const isPaper = new Uint8Array(count);
  for (let k = 0; k < count; k++) {
    if (area[k] === 0 || oddTint[k] > area[k] * 0.5) continue;
    const rel = sumLight[k] / area[k] - mainLight;
    // Reaching the page edge over some length marks a shadow or a fold; a box inside the page is print
    const reachesEdge = rim[k] > 12 && area[k] > total * 0.004;
    if (k === main || rel > -0.02 || (reachesEdge && rel > -1.5)) isPaper[k] = 1;
  }

  const known = new Float32Array(total);
  for (let p = 0; p < total; p++) known[p] = isPaper[label[p]] && !isOddTint(p) ? 1 : 0;
  // Cells next to print still carry some of its color
  const safe = erode(known, gw, gh, 1);
  const printed = new Float32Array(total);
  for (let p = 0; p < total; p++) printed[p] = 1 - known[p];
  const filled = paper.map((c) => new Float32Array(c));
  fillUnknown(filled, safe, gw, gh);

  // Only areas that really differ from the paper around them count as pictures
  for (let p = 0; p < total; p++) {
    if (!printed[p]) continue;
    const diff = Math.max(
      Math.abs(1 - paper[0][p] / Math.max(8, filled[0][p])),
      Math.abs(1 - paper[1][p] / Math.max(8, filled[1][p])),
      Math.abs(1 - paper[2][p] / Math.max(8, filled[2][p])),
    );
    if (diff < 0.045) printed[p] = 0;
  }
  // Bright spots inside a photo belong to the photo
  const solid = erode(dilate(printed, gw, gh, 4), gw, gh, 4);
  fillSmallHoles(solid, gw, gh, total * 0.03);
  printed.set(solid);
  const picture = boxBlur(printed, gw, gh, 1);
  const smooth = filled.map((c) => boxBlur(c, gw, gh, 1));

  // Local ink strength, so that pencil and faded print are strengthened and dark print is not
  const inkRel = new Float32Array(total);
  for (let p = 0; p < total; p++) {
    const base = smooth[0][p] * 0.299 + smooth[1][p] * 0.587 + smooth[2][p] * 0.114;
    inkRel[p] = printed[p] ? 1 : Math.min(1, darkest[p] / Math.max(8, base));
  }
  const inkRadius = 5;
  const ink = boxBlur(erode(inkRel, gw, gh, inkRadius), gw, gh, inkRadius);

  // Calibrates the surface to the middle of the paper grain instead of its bright side
  const hist = new Uint32Array(400);
  const stepPx = Math.max(1, Math.floor(Math.sqrt((w * h) / 120000)));
  let samples = 0;
  for (let y = 0; y < h; y += stepPx) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / h));
    for (let x = 0; x < w; x += stepPx) {
      const p = gy * gw + Math.min(gw - 1, Math.floor((x * gw) / w));
      if (!known[p]) continue;
      const i = (y * w + x) * 4;
      const v = rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114;
      const base = smooth[0][p] * 0.299 + smooth[1][p] * 0.587 + smooth[2][p] * 0.114;
      hist[Math.min(399, Math.round((v / Math.max(8, base)) * 200))]++;
      samples++;
    }
  }
  let mode = 200;
  let bestCount = 0;
  for (let k = 150; k < 230; k++) {
    const c = hist[k - 2] + hist[k - 1] + hist[k] + hist[k + 1] + hist[k + 2];
    if (c > bestCount) {
      bestCount = c;
      mode = k;
    }
  }
  let spread = 0;
  let above = 0;
  for (let k = mode; k < Math.min(400, mode + 60); k++) {
    spread += hist[k] * (k - mode) ** 2;
    above += hist[k];
  }
  const level = samples > 50 ? mode / 200 : 1;
  const noise = above > 20 ? Math.sqrt(spread / above) / mode : 0.01;
  for (const c of smooth) for (let p = 0; p < total; p++) c[p] = Math.max(8, c[p] * level);

  const slack = new Float32Array(total);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const p = y * gw + x;
      const across = smooth[1][x + 1 < gw ? p + 1 : p] - smooth[1][x > 0 ? p - 1 : p];
      const along = smooth[1][y + 1 < gh ? p + gw : p] - smooth[1][y > 0 ? p - gw : p];
      slack[p] = Math.min(0.1, (0.4 * Math.hypot(across, along)) / smooth[1][p]);
    }
  }

  const tint: [number, number, number] = [0, 0, 0];
  let n = 0;
  for (let p = 0; p < total; p++) {
    if (label[p] !== main) continue;
    for (let c = 0; c < 3; c++) tint[c] += paper[c][p];
    n++;
  }
  for (let c = 0; c < 3; c++) tint[c] /= Math.max(1, n);

  return { gw, gh, r: smooth[0], g: smooth[1], b: smooth[2], picture, ink, slack: boxBlur(dilate(slack, gw, gh, 1), gw, gh, 1), tint, noise };
}
