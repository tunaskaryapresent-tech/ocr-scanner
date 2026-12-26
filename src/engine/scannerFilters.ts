import type { FilterMode } from '../types/ocr';
import { estimatePaperSurface, type PaperSurface } from './paperSurface';

/**
 * How each filter turns "photo divided by paper surface" into the final page.
 * All of them first remove shadows, folds and lamp tint; they differ in what they keep.
 */
interface FilterStyle {
  /** How strongly plain paper is pulled to pure white (0 keeps the natural paper grain) */
  whiten: number;
  /** Ink darker than this share of the local ink range becomes black */
  inkDepth: number;
  /** Curve of the ink tones; above 1 makes faint strokes heavier */
  inkCurve: number;
  /** Color strength of stamps, signatures and markers */
  colorBoost: number;
  /** Color strength inside photos */
  pictureColor: number;
  sharpen: number;
  /** How much of a strongly colored paper is kept, such as a yellow ticket or an ID card */
  keepPaperTint: number;
  mono: boolean;
}

const STYLES: Record<Exclude<FilterMode, 'none' | 'bw'>, FilterStyle> = {
  // Letters and forms: the whitest paper and the heaviest text
  ai_clean: {
    whiten: 1,
    inkDepth: 0.92,
    inkCurve: 1.45,
    colorBoost: 1.2,
    pictureColor: 1.05,
    sharpen: 0.7,
    keepPaperTint: 0,
    mono: false,
  },
  // White paper with vivid stamps, markers and photos
  magic: {
    whiten: 1,
    inkDepth: 0.88,
    inkCurve: 1.3,
    colorBoost: 1.5,
    pictureColor: 1.22,
    sharpen: 0.6,
    keepPaperTint: 1,
    mono: false,
  },
  // Looks like a well lit photo: even light, natural paper and ink
  color: {
    whiten: 0.55,
    inkDepth: 0.45,
    inkCurve: 1,
    colorBoost: 1.12,
    pictureColor: 1.1,
    sharpen: 0.5,
    keepPaperTint: 1,
    mono: false,
  },
  grayscale: {
    whiten: 1,
    inkDepth: 0.85,
    inkCurve: 1.25,
    colorBoost: 1,
    pictureColor: 0,
    sharpen: 0.6,
    keepPaperTint: 0,
    mono: true,
  },
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Lookup table over 0..1.5 with 1024 steps, so that no curve is computed per pixel. */
const LUT_SIZE = 1024;
const LUT_SCALE = (LUT_SIZE - 1) / 1.5;
function curveLut(curve: (x: number) => number): Float32Array {
  const lut = new Float32Array(LUT_SIZE);
  for (let k = 0; k < LUT_SIZE; k++) lut[k] = curve(k / LUT_SCALE);
  return lut;
}

/** Column positions of the paper grid, shared by all rows. */
function gridColumns(w: number, gw: number): { left: Int32Array; mix: Float32Array } {
  const left = new Int32Array(w);
  const mix = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const gx = Math.max(0, Math.min(gw - 1, ((x + 0.5) * gw) / w - 0.5));
    left[x] = Math.min(Math.max(0, gw - 2), gx | 0);
    mix[x] = gx - left[x];
  }
  return { left, mix };
}

/** Writes one grid row, blended for image row y, into out. */
function gridRow(src: Float32Array, surface: PaperSurface, y: number, h: number, out: Float32Array): void {
  const { gw, gh } = surface;
  const gy = Math.max(0, Math.min(gh - 1, ((y + 0.5) * gh) / h - 0.5));
  const y0 = gy | 0;
  const y1 = Math.min(gh - 1, y0 + 1);
  const f = gy - y0;
  for (let x = 0; x < gw; x++) out[x] = src[y0 * gw + x] * (1 - f) + src[y1 * gw + x] * f;
  out[gw] = out[gw - 1];
}

/** ID cards have the 1.586 shape of a bank card. */
export function isCardShaped(w: number, h: number): boolean {
  const ratio = Math.max(w, h) / Math.max(1, Math.min(w, h));
  return ratio > 1.545 && ratio < 1.64;
}

/** How sure it is that the paper is colored itself, and not white paper under a lamp (0..1). */
function paperColor(surface: PaperSurface, w: number, h: number): { strong: number; cool: number } {
  const [r, g, b] = surface.tint;
  const top = Math.max(r, g, b, 1);
  const saturation = 1 - Math.min(r, g, b) / top;
  return {
    // Warm lamps tint white paper up to about 0.35
    strong: smoothstep(0.36, 0.48, saturation),
    // Lamps rarely tint paper blue or green, so on a card such a tint is the card's own color
    cool: isCardShaped(w, h) ? smoothstep(0.02, 0.07, (Math.max(g, b) - r) / top) : 0,
  };
}

/** Color to give back to the paper: white for ordinary paper, its own color for colored paper. */
function keptPaperTint(surface: PaperSurface, w: number, h: number, keep: number): [number, number, number] {
  const [r, g, b] = surface.tint;
  const top = Math.max(r, g, b, 1);
  const { strong, cool } = paperColor(surface, w, h);
  const k = Math.max(strong, cool) * keep;
  return [1 - k * (1 - r / top), 1 - k * (1 - g / top), 1 - k * (1 - b / top)];
}

/** Share of the page covered by photos and colored areas from which their colors matter most */
const PICTURE_PAGE = 0.15;

/**
 * Picks the filter that suits a page best: the whitest paper and heaviest text for ordinary documents,
 * vivid colors for ID cards and pages with photos.
 */
export function bestFilterFor(surface: PaperSurface, w: number, h: number): FilterMode {
  const { strong, cool } = paperColor(surface, w, h);
  if (cool > 0.5) return 'magic';
  // Magic keeps a strong paper tint, which leaves a page photographed in dim yellow light yellow
  if (strong > 0 && !isCardShaped(w, h)) return 'ai_clean';
  const pictureShare = surface.picture.reduce((sum, v) => sum + v, 0) / Math.max(1, surface.picture.length);
  return pictureShare > PICTURE_PAGE ? 'magic' : 'ai_clean';
}

/**
 * Applies a scanner filter in place on RGBA pixels.
 *
 * 1. Divide by the paper surface: light becomes even and paper becomes neutral white.
 * 2. Average the grain over 3x3 pixels, except across the edge of a stroke.
 * 3. Decide per pixel between paper, black ink and colored ink, using the averaged value and the
 *    measured grain. Paper goes to white, ink gets its own curve based on how dark the ink nearby is.
 * 4. Photos and filled areas skip the ink curve and keep their tones.
 *
 * Pass knownSurface when several filters run on the same photo, so that it is measured only once.
 */
export function applyScannerFilterToRgba(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  filter: FilterMode,
  knownSurface?: PaperSurface,
): void {
  if (filter === 'none' || w < 3 || h < 3) return;
  const surface = knownSurface ?? estimatePaperSurface(data, w, h);
  const bw = filter === 'bw';
  const style = bw ? STYLES.grayscale : STYLES[filter];
  const noise = Math.max(0.006, Math.min(0.06, surface.noise));
  const [tintR, tintG, tintB] = keptPaperTint(surface, w, h, style.keepPaperTint);
  const tinted = tintR + tintG + tintB < 2.97;

  const { left, mix } = gridColumns(w, surface.gw);
  const gridLines = [surface.r, surface.g, surface.b, surface.picture, surface.ink, surface.slack];
  const lines = gridLines.map(() => new Float32Array(surface.gw + 1));

  // Rolling window of three evened-out rows, so that memory use stays low on phones
  const makeRow = () => new Float32Array(w * 4);
  let above = makeRow();
  let here = makeRow();
  let below = makeRow();
  const loadRow = (y: number, out: Float32Array) => {
    for (let c = 0; c < 3; c++) gridRow(gridLines[c], surface, y, h, lines[c]);
    const [lr, lg, lb] = lines;
    for (let x = 0, i = y * w * 4, o = 0; x < w; x++, i += 4, o += 4) {
      const k = left[x];
      const f = mix[x];
      const r = data[i] / (lr[k] + (lr[k + 1] - lr[k]) * f);
      const g = data[i + 1] / (lg[k] + (lg[k + 1] - lg[k]) * f);
      const b = data[i + 2] / (lb[k] + (lb[k + 1] - lb[k]) * f);
      out[o] = r > 1.4 ? 1.4 : r;
      out[o + 1] = g > 1.4 ? 1.4 : g;
      out[o + 2] = b > 1.4 ? 1.4 : b;
      out[o + 3] = out[o] * 0.299 + out[o + 1] * 0.587 + out[o + 2] * 0.114;
    }
  };

  // The averaged value of plain paper varies about 0.4 times as much as single pixels
  const paperEdge = Math.max(0.035, noise * 1.4);
  const paperGate = curveLut((d) => smoothstep(paperEdge, paperEdge + 0.06, d));
  const inkCurve = curveLut((v) => Math.pow(clamp01(v), style.inkCurve));
  const colorGate = curveLut((s) => smoothstep(0.07 + noise, 0.17 + noise, s));
  const pictureTone = curveLut((v) => {
    const t = clamp01(v);
    return t + 0.35 * t * (1 - t) * (t - 0.45);
  });
  const edgeLow = noise * 1.2;
  const edgeSpan = 1 / (noise * 2.5);

  loadRow(0, here);
  above.set(here);
  if (h > 1) loadRow(1, below);

  for (let y = 0; y < h; y++) {
    gridRow(surface.picture, surface, y, h, lines[3]);
    gridRow(surface.ink, surface, y, h, lines[4]);
    const pic = lines[3];
    const ink = lines[4];
    gridRow(surface.slack, surface, y, h, lines[5]);
    const slackLine = lines[5];

    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      const o = x * 4;
      const l = x > 0 ? o - 4 : o;
      const n = x < w - 1 ? o + 4 : o;
      const soft = (at: number) =>
        (above[l + at] +
          above[n + at] +
          below[l + at] +
          below[n + at] +
          2 * (above[o + at] + below[o + at] + here[l + at] + here[n + at]) +
          4 * here[o + at]) *
        0.0625;
      const k = left[x];
      const f = mix[x];
      const light = here[o + 3];
      // Next to a shadow edge or fold, small differences are more likely light than ink
      const slack = slackLine[k] + (slackLine[k + 1] - slackLine[k]) * f;
      const rawSoft = soft(3);
      const softLight = rawSoft < 1 ? Math.min(1, rawSoft + slack) : rawSoft;
      const softR = soft(0);
      const softG = soft(1);
      const softB = soft(2);

      // Grain is averaged away, strokes are sharpened
      const detail = light - rawSoft;
      const edge = clamp01(((detail < 0 ? -detail : detail) - edgeLow) * edgeSpan);
      const clean = softLight + detail * edge * (1 + style.sharpen);

      const picture = pic[k] + (pic[k + 1] - pic[k]) * f;
      const inkLevel = ink[k] + (ink[k + 1] - ink[k]) * f;

      const softMax = softR > softG ? (softR > softB ? softR : softB) : softG > softB ? softG : softB;
      const softMin = softR < softG ? (softR < softB ? softR : softB) : softG < softB ? softG : softB;
      const chroma = softMax - softMin;

      if (bw) {
        // Light colors such as an orange stamp count as ink too
        const isColor = colorGate[(Math.min(1.4, chroma / (0.35 + 0.65 * softMax)) * LUT_SCALE) | 0];
        const lightDrop = Math.max(0, 1 - softLight);
        // A yellow marker is almost as bright as paper and must not cover the text on it
        const v = clean - chroma * 0.45 * isColor * clamp01((lightDrop - 0.08) * 10);
        const contrast = Math.max(0.24, 5 * noise, 1 - inkLevel);
        const middle = 1 - contrast * 0.35;
        let out = clamp01((v - (middle - contrast * 0.16)) / (contrast * 0.32));
        out = 1 - (1 - out) * paperGate[(Math.max(lightDrop, 1 - v) * LUT_SCALE) | 0];
        if (picture > 0.01) {
          const tone = pictureTone[(clamp01(clean) * LUT_SCALE) | 0];
          out += (tone - out) * picture;
        }
        data[i] = data[i + 1] = data[i + 2] = out * 255 + 0.5;
        continue;
      }

      const lightDrop = 1 - softLight;
      const mark = lightDrop > chroma * 0.8 ? lightDrop : chroma * 0.8;
      const isInk = paperGate[((mark < 0 ? 0 : mark) * LUT_SCALE) | 0];
      const isColor = colorGate[(Math.min(1.4, chroma / (0.35 + 0.65 * softMax)) * LUT_SCALE) | 0];

      // Faint print is darkened more than dark print, but never as far as paper grain
      const reach = Math.max(0.3, 6 * noise, 1 - inkLevel);
      const blackPoint = Math.min(0.62, (1 - reach) * style.inkDepth);
      let tone = clamp01((clean - blackPoint) / (1 - blackPoint));
      tone = inkCurve[(tone * LUT_SCALE) | 0];
      // Colored ink keeps its brightness, otherwise a red stamp turns brown
      const colorTone = clamp01(style.mono ? clean - chroma * 0.3 : clean);
      tone += (colorTone - tone) * isColor * (style.mono ? 0.35 : 0.75);
      // Paper
      const paper = style.whiten + (1 - style.whiten) * Math.min(1, 0.985 * softLight);
      tone = paper + (tone - paper) * isInk;

      const pictureMix = picture > 0.01 ? picture : 0;
      if (pictureMix > 0) {
        tone += (pictureTone[(clamp01(clean) * LUT_SCALE) | 0] - tone) * pictureMix;
      }

      if (style.mono) {
        data[i] = data[i + 1] = data[i + 2] = tone * 255 + 0.5;
        continue;
      }

      // Black text loses the color fringe of the camera, real colors are strengthened
      let strength = isColor * style.colorBoost * isInk;
      if (pictureMix > 0) strength += (style.pictureColor - strength) * pictureMix;
      let r = tone + (softR - rawSoft) * strength;
      let g = tone + (softG - rawSoft) * strength;
      let b = tone + (softB - rawSoft) * strength;
      if (tinted) {
        r *= tintR;
        g *= tintG;
        b *= tintB;
      }
      data[i] = r * 255 + 0.5;
      data[i + 1] = g * 255 + 0.5;
      data[i + 2] = b * 255 + 0.5;
    }

    const free = above;
    above = here;
    here = below;
    below = free;
    // Row y is already overwritten, but rows further down are still the original photo
    if (y + 2 < h) loadRow(y + 2, below);
    else below.set(here);
  }
}

/** Applies a scanner filter to a canvas and returns the same canvas. */
export function applyScannerFilterToCanvas(
  canvas: HTMLCanvasElement,
  filter: FilterMode,
  knownSurface?: PaperSurface,
): HTMLCanvasElement {
  if (filter === 'none') return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  applyScannerFilterToRgba(imgData.data, canvas.width, canvas.height, filter, knownSurface);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}
