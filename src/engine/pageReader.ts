import type { PrintedBox, PrintedFont, PrintedRule } from '../types/ocr';
import type { LayoutWord } from './layoutAnalysis';
import { canvasFont } from './pageFonts';

export type Rgb = [number, number, number];

/** Font size at which glyphs are drawn for comparing them with the page */
const PROBE = 64;
/** How far italic letters lean, as the shift per unit of height */
const ITALIC_SLANT = 0.21;
const MAP_HEIGHT = 24;
/** Long words need more room, or the shapes that tell fonts apart (serifs) are squeezed away */
const mapWidth = (text: string) => Math.max(48, Math.min(240, text.length * 16));
/** Slopes tried for a word on a photo that is not quite level there */
const SLOPES = Array.from({ length: 13 }, (_, i) => (i - 6) * 0.01);

export const luminance = ([r, g, b]: Rgb) => 0.299 * r + 0.587 * g + 0.114 * b;
export const chroma = (c: Rgb) => Math.max(...c) - Math.min(...c);
export const toHex = (c: Rgb) =>
  `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? 0;
}

/** How a word on the page compares with the same word drawn in a font */
export interface WordMatch {
  /** 0..1, higher is more alike */
  likeness: number;
  /** 0 for the regular weight of the font, 1 for bold */
  weight: number;
}

/** Reads colours and ink from the scanned page. */
export class PageReader {
  private readonly data: Uint8ClampedArray;
  private readonly width: number;
  private readonly height: number;
  /** Contrast of solid black on this page */
  fullContrast = 0;
  private readonly probe = document.createElement('canvas');
  private readonly inkMaps = new Map<LayoutWord, Float32Array | null>();

  constructor(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
    this.width = canvas.width;
    this.height = canvas.height;
    this.data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  }

  pixels(x0: number, y0: number, x1: number, y1: number, maxCount = 4000): Rgb[] {
    const left = Math.max(0, Math.round(x0));
    const top = Math.max(0, Math.round(y0));
    const right = Math.min(this.width, Math.round(x1));
    const bottom = Math.min(this.height, Math.round(y1));
    const step = Math.max(1, Math.floor(Math.sqrt(((right - left) * (bottom - top)) / maxCount)));
    const result: Rgb[] = [];
    for (let y = top; y < bottom; y += step) {
      for (let x = left; x < right; x += step) {
        const i = (y * this.width + x) * 4;
        result.push([this.data[i], this.data[i + 1], this.data[i + 2]]);
      }
    }
    return result;
  }

  /** The colour that covers most of an area; text covers less than half of it. */
  background(x0: number, y0: number, x1: number, y1: number): Rgb {
    const all = this.pixels(x0, y0, x1, y1, 900);
    return [0, 1, 2].map((c) => median(all.map((p) => p[c]))) as Rgb;
  }

  /** The colour of the ink: the pixels that differ most from the background. */
  ink(box: PrintedBox, background: Rgb): Rgb {
    const all = this.pixels(box.x, box.y, box.x + box.width, box.y + box.height);
    const distance = (p: Rgb) => Math.abs(luminance(p) - luminance(background)) + chroma(p) * 0.3;
    const strongest = all.sort((a, b) => distance(b) - distance(a));
    const used = strongest.slice(0, Math.max(1, Math.round(all.length * 0.06)));
    return [0, 1, 2].map((c) => used.reduce((n, p) => n + p[c], 0) / used.length) as Rgb;
  }

  /** Looks for a line drawn just below a text. */
  hasUnderline(
    box: PrintedBox,
    paper: Rgb,
    [from, to] = [box.y + box.height * 0.55, box.y + box.height * 1.4],
  ): boolean {
    // Letters reach into a thin strip here and there; an underline does so along the whole text
    const count = Math.max(8, Math.floor(box.width / 4));
    const strip = Math.max(3, Math.min(box.height * 0.14, (to - from) / 2));
    for (let y = from; y < to; y += strip / 2) {
      let inked = 0;
      for (let i = 0; i < count; i++) {
        const x = box.x + (box.width * i) / count;
        const column = this.pixels(x, y, x + 1, y + strip);
        if (column.some((p) => luminance(paper) - luminance(p) > 60)) inked++;
      }
      if (inked >= count * 0.92) return true;
    }
    return false;
  }

  /** Compares a word on the page with the same word drawn in a font. */
  compare(word: LayoutWord, font: PrintedFont): WordMatch | null {
    const page = this.inkMap(word);
    const regular = this.drawnMap(word.text, font, false);
    const bold = this.drawnMap(word.text, font, true);
    if (!page || !regular || !bold) return null;
    const sum = (m: Float32Array) => m.reduce((a, b) => a + b, 0);
    const spread = sum(bold) - sum(regular);
    if (spread <= 0) return null;
    return {
      likeness: Math.max(correlation(page, regular), correlation(page, bold)),
      weight: (sum(page) - sum(regular)) / spread,
    };
  }

  /**
   * Whether the strokes of a word lean like italic letters: above 0 when they line up better along a
   * leaning line than along an upright one. Null for words without enough strokes to tell.
   */
  lean(word: LayoutWord): number | null {
    const left = Math.max(0, Math.round(word.x0) - 2);
    const top = Math.max(0, Math.round(word.y0));
    const width = Math.min(this.width, Math.round(word.x1) + 2) - left;
    const height = Math.min(this.height, Math.round(word.y1)) - top;
    if (width < height * 1.5 || height < 8) return null;
    const edges = (slant: number) => {
      const columns = new Float32Array(width + Math.ceil(height * slant) + 2);
      for (let y = 0; y < height; y++) {
        const shift = y * slant;
        const whole = Math.floor(shift);
        for (let x = 0; x < width; x++) {
          const i = ((top + y) * this.width + left + x) * 4;
          const light = this.data[i] + this.data[i + 1] + this.data[i + 2];
          columns[x + whole] += light * (1 - shift + whole);
          columns[x + whole + 1] += light * (shift - whole);
        }
      }
      // The sheared sides are not part of the word
      let sum = 0;
      for (let x = Math.ceil(height * slant) + 1; x < width - 1; x++) sum += (columns[x] - columns[x - 1]) ** 2;
      return sum;
    };
    return Math.log(Math.max(1, edges(ITALIC_SLANT)) / Math.max(1, edges(0.03)));
  }

  /**
   * Thickness of the upright borders of a table in pixels. Adding up how dark the pixels across a
   * border are gives the same answer on a sharp scan and on a blurry photo.
   */
  borderWidth(xs: number[], ys: number[]): number {
    const reach = 7;
    const widths: number[] = [];
    for (const x of xs) {
      for (let r = Math.min(1, ys.length - 2); r < ys.length - 1; r++) {
        const y = (ys[r] + ys[r + 1]) / 2;
        const across: number[] = [];
        for (let dx = -reach; dx <= reach; dx++) {
          const column = this.pixels(x + dx, y - 2, x + dx + 1, y + 3).map(luminance);
          if (column.length) across.push(median(column));
        }
        const around = Math.max(...across);
        const ink = across.reduce((sum, value) => sum + Math.max(0, around - value - 6), 0);
        widths.push(ink / Math.max(60, around - 25));
      }
    }
    return median(widths);
  }

  /** Thickness, colour and exact height of a drawn line, all in pixels. */
  ruleLook(rule: PrintedBox): PrintedRule | null {
    const reach = Math.round(this.width / 110);
    const count = 24;
    const offsets = Array.from({ length: reach * 2 + 1 }, (_, i) => i - reach);
    // Lines on photos are never quite level, so each piece is measured on its own
    const pieces = Array.from({ length: count }, (_, i) => {
      const x = rule.x + (rule.width * (i + 0.5)) / count;
      const column = offsets.map((dy) => this.pixels(x, rule.y + dy, x + 1, rule.y + dy + 1)[0]);
      if (column.some((p) => !p)) return null;
      const paper = median([...column].map(luminance).sort((a, b) => b - a).slice(0, reach));
      const dark = column.map((p) => Math.max(0, paper - luminance(p) - 12));
      const peak = Math.max(...dark);
      if (peak < 35) return null;
      const total = dark.reduce((a, b) => a + b, 0);
      const strong = dark.map((d) => d > peak * 0.5);
      const runs = strong.filter((s, k) => s && !strong[k - 1]).length;
      return {
        y: rule.y + 0.5 + dark.reduce((sum, d, k) => sum + d * offsets[k], 0) / total,
        thickness: total / peak,
        extent: strong.lastIndexOf(true) - strong.indexOf(true) + 1,
        runs,
        color: column[dark.indexOf(peak)],
      };
    }).filter((p) => p !== null);
    if (pieces.length < count / 3) return null;
    const isDouble = median(pieces.map((p) => p.runs)) === 2;
    const color = [0, 1, 2].map((c) => median(pieces.map((p) => p.color[c]))) as Rgb;
    return {
      ...rule,
      y: median(pieces.map((p) => p.y)),
      height: median(pieces.map((p) => (isDouble ? p.extent : p.thickness))),
      isDouble: isDouble || undefined,
      color: chroma(color) > 50 || luminance(color) > 110 ? toHex(color) : undefined,
    };
  }

  /** How far the ink of a word stands out from the paper around it. */
  contrast(word: LayoutWord): number {
    const paper = luminance(this.background(word.x0 - 4, word.y0 - 4, word.x1 + 4, word.y1 + 4));
    const steps = this.pixels(word.x0, word.y0, word.x1, word.y1).map((p) =>
      Math.abs(paper - luminance(p)),
    );
    return steps.sort((a, b) => b - a)[Math.floor(steps.length * 0.02)] || 0;
  }

  /** How much a word climbs or falls: at the right slope its rows of ink are the sharpest. */
  private slope(word: LayoutWord): number {
    const left = Math.max(0, Math.round(word.x0));
    const top = Math.max(0, Math.round(word.y0) - 2);
    const width = Math.min(this.width, Math.round(word.x1)) - left;
    const height = Math.min(this.height, Math.round(word.y1) + 2) - top;
    if (width < height * 1.5 || height < 8) return 0;
    const sharpness = SLOPES.map((slope) => {
      const reach = Math.ceil((Math.abs(slope) * width) / 2);
      let sum = 0;
      let last: number | null = null;
      for (let y = reach; y < height - reach; y++) {
        let row = 0;
        for (let x = 0; x < width; x++) {
          const at = y + slope * (x - width / 2);
          const whole = Math.floor(at);
          const line = Math.min(this.height - 2, top + whole) * this.width + left + x;
          const part = at - whole;
          row += this.data[line * 4 + 1] * (1 - part) + this.data[(line + this.width) * 4 + 1] * part;
        }
        if (last !== null) sum += (row - last) ** 2;
        last = row;
      }
      return sum / Math.max(1, height - reach * 2 - 1);
    });
    const best = sharpness.indexOf(Math.max(...sharpness));
    // Level words stay as they are
    return sharpness[best] > sharpness[6] * 1.04 ? SLOPES[best] : 0;
  }

  /** Ink of a word from 0 to 1, cut to the ink itself and brought to a fixed size. */
  private inkMap(word: LayoutWord): Float32Array | null {
    const known = this.inkMaps.get(word);
    if (known !== undefined) return known;
    const map = this.readInkMap(word);
    this.inkMaps.set(word, map);
    return map;
  }

  private readInkMap(word: LayoutWord): Float32Array | null {
    const w = mapWidth(word.text);
    const h = MAP_HEIGHT;
    const own = this.contrast(word);
    if (own < 40) return null;
    // Thin strokes look grey when blurred. Measured against full black they do not pass for thick ones.
    const isColored = chroma(this.ink(boxAround(word), this.background(word.x0 - 4, word.y0 - 4, word.x1 + 4, word.y1 + 4))) > 60;
    const full = !isColored && own > this.fullContrast * 0.55 ? Math.max(own, this.fullContrast) : own;
    const paper = luminance(this.background(word.x0 - 4, word.y0 - 4, word.x1 + 4, word.y1 + 4));
    const left = Math.max(0, Math.round(word.x0) - 2);
    const top = Math.max(0, Math.round(word.y0) - 2);
    const width = Math.min(this.width, Math.round(word.x1) + 2) - left;
    const height = Math.min(this.height, Math.round(word.y1) + 2) - top;
    if (width < 4 || height < 4) return null;
    const slope = this.slope(word);
    const inkAt = (x: number, y: number) => {
      const row = Math.max(0, Math.min(this.height - 1, Math.round(top + y + slope * (x - width / 2))));
      const i = (row * this.width + left + x) * 4;
      return Math.abs(paper - luminance([this.data[i], this.data[i + 1], this.data[i + 2]])) / full;
    };
    // The edge of the ink depends on how dark this word came out, not on the darkest one of the page
    const edge = (0.42 * own) / full;
    let x0 = width;
    let x1 = 0;
    let y0 = height;
    let y1 = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (inkAt(x, y) < edge) continue;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x + 1);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y + 1);
      }
    }
    if (x1 - x0 < 4 || y1 - y0 < 4) return null;
    const map = new Float32Array(w * h);
    const samples = Math.max(1, Math.ceil(Math.max((x1 - x0) / w, (y1 - y0) / h)));
    for (let i = 0; i < map.length; i++) {
      for (let s = 0; s < samples * samples; s++) {
        const u = ((i % w) + ((s % samples) + 0.5) / samples) / w;
        const v = (Math.floor(i / w) + (Math.floor(s / samples) + 0.5) / samples) / h;
        const ink = inkAt(Math.floor(x0 + u * (x1 - x0)), Math.floor(y0 + v * (y1 - y0)));
        map[i] += (ink < 0.12 ? 0 : Math.min(1, ink)) / (samples * samples);
      }
    }
    return map;
  }

  private drawnMap(text: string, font: PrintedFont, isBold: boolean): Float32Array | null {
    const w = mapWidth(text);
    const h = MAP_HEIGHT;
    if (this.probe.width !== w) this.probe.width = w;
    if (this.probe.height !== h) this.probe.height = h;
    const ctx = this.probe.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = canvasFont(font, isBold, PROBE);
    const m = ctx.measureText(text);
    const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    const left = m.actualBoundingBoxLeft;
    const width = left + m.actualBoundingBoxRight;
    if (width <= 0 || height <= 0) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#000000';
    ctx.scale(w / width, h / height);
    ctx.translate(left, m.actualBoundingBoxAscent);
    ctx.fillText(text, 0, 0);
    const data = ctx.getImageData(0, 0, w, h).data;
    return Float32Array.from({ length: w * h }, (_, i) => 1 - data[i * 4] / 255);
  }
}

const boxAround = (w: LayoutWord): PrintedBox => ({ x: w.x0, y: w.y0, width: w.x1 - w.x0, height: w.y1 - w.y0 });

function correlation(a: Float32Array, b: Float32Array): number {
  const mean = (m: Float32Array) => m.reduce((x, y) => x + y, 0) / m.length;
  const ma = mean(a);
  const mb = mean(b);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return ab / Math.sqrt(Math.max(1e-9, aa * bb));
}

