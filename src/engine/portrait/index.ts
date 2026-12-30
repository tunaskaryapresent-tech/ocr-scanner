import type { Point2D } from '../../types/ocr';
import { createCanvas, photoSize, type PhotoSource } from '../canvas';
import type { PortraitModel, PortraitRequest, PortraitResponse } from './portrait.worker';

/** Longest side of the photo that is worked on: a printed 4x6 needs about 950 px, and half of the photo may be cut away */
const MAX_SIDE = 2200;

const CUTOUT_W = 512;
const CUTOUT_H = 672;
const FACE_SIZE = 128;
const MIN_FACE_SCORE = 0.5;
/** Eyes that slope more than this are left alone: the person probably holds the head that way */
const MAX_TILT = (20 * Math.PI) / 180;

/** Share of the ID photo's height that the head takes, hair included, and the room above it */
const HEAD_SHARE = 0.6;
const ROOM_ABOVE = 0.09;
const MAX_HEAD_SHARE = 0.74;
/** Width of a 3x4 photo as a share of its height; the other sizes are narrower */
const WIDEST = 0.75;

/** Which part of the photo is shown, in photo pixels. The width follows from the size of the ID photo. */
export interface PortraitFrame {
  cx: number;
  cy: number;
  height: number;
  /** Radians, clockwise slope of the head that is taken out */
  angle: number;
}

export interface Portrait {
  /** The photo itself */
  photo: HTMLCanvasElement;
  /** The person alone, on transparent */
  person: HTMLCanvasElement;
  frame: PortraitFrame;
  /** Why another photo would give a better result: no face, the head is cut off, or no room for shoulders */
  problem: 'no-face' | 'head-cut' | 'too-close' | null;
}

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (r: Float32Array | null) => void; reject: (e: Error) => void }>();

function stopWorker(reason: string): void {
  worker?.terminate();
  worker = null;
  for (const { reject } of waiting.values()) reject(new Error(reason));
  waiting.clear();
}

function ask(model: PortraitModel, canvas?: HTMLCanvasElement): Promise<Float32Array | null> {
  if (!worker) {
    worker = new Worker(new URL('./portrait.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<PortraitResponse>) => {
      const request = waiting.get(data.id);
      waiting.delete(data.id);
      if ('error' in data) request?.reject(new Error(data.error));
      else request?.resolve(data.result);
    };
    worker.onerror = (event) => stopWorker(event.message || 'Portrait worker failed');
  }
  const request: PortraitRequest = { id: nextId++, model };
  if (canvas) {
    const { width, height } = canvas;
    request.picture = { rgba: context(canvas).getImageData(0, 0, width, height).data, width, height };
  }
  return new Promise((resolve, reject) => {
    waiting.set(request.id, { resolve, reject });
    worker!.postMessage(request, request.picture ? [request.picture.rgba.buffer] : []);
  });
}

/** Downloads and starts the networks, about 11 MB the first time. */
export async function loadPortraitModels(): Promise<void> {
  await Promise.all([ask('face'), ask('cutout')]);
}

/** Frees the memory of the networks. They are started again when needed. */
export const releasePortraitModels = () => stopWorker('Dibatalkan');

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The region as large as it fits in the middle of w x h, and where a point of that picture lies in the photo */
function fitInto(photo: HTMLCanvasElement, region: Region, w: number, h: number, around: string) {
  const scale = Math.min(w / region.width, h / region.height);
  const left = (w - region.width * scale) / 2;
  const top = (h - region.height * scale) / 2;
  const canvas = createCanvas(w, h);
  const ctx = context(canvas);
  ctx.fillStyle = around;
  ctx.fillRect(0, 0, w, h);
  const { x, y, width, height } = region;
  ctx.drawImage(photo, x, y, width, height, left, top, width * scale, height * scale);
  const toPhoto = (p: Point2D): Point2D => ({ x: (p.x - left) / scale + x, y: (p.y - top) / scale + y });
  return { canvas, scale, left, top, toPhoto };
}

interface FacePoints {
  /** Middle between the eyes */
  eyes: Point2D;
  mouth: Point2D;
  angle: number;
}

async function findFace(photo: HTMLCanvasElement): Promise<FacePoints | null> {
  const whole = { x: 0, y: 0, width: photo.width, height: photo.height };
  const { canvas, toPhoto } = fitInto(photo, whole, FACE_SIZE, FACE_SIZE, '#000000');
  const answers = (await ask('face', canvas))!;
  const VALUES = 17;
  let best = 0;
  for (let i = 1; i < answers.length / VALUES; i++) {
    if (answers[i * VALUES + 16] > answers[best * VALUES + 16]) best = i;
  }
  const at = best * VALUES;
  if (1 / (1 + Math.exp(-answers[at + 16])) < MIN_FACE_SCORE) return null;

  // Answers are relative to a grid: 16 x 16 cells with 2 answers each, then 8 x 8 cells with 6
  const [cells, cell] = best < 512 ? [16, best >> 1] : [8, Math.floor((best - 512) / 6)];
  const gridX = ((cell % cells) + 0.5) / cells;
  const gridY = (Math.floor(cell / cells) + 0.5) / cells;
  const point = (index: number) =>
    toPhoto({
      x: answers[at + index] + gridX * FACE_SIZE,
      y: answers[at + index + 1] + gridY * FACE_SIZE,
    });
  const right = point(4);
  const left = point(6);
  return {
    eyes: { x: (right.x + left.x) / 2, y: (right.y + left.y) / 2 },
    mouth: point(10),
    angle: Math.atan2(left.y - right.y, left.x - right.x),
  };
}

/** Box blur, twice, over planes that lie one after the other */
function blur(values: Float32Array, w: number, h: number, radius: number): Float32Array {
  let current = values;
  const planes = values.length / (w * h);
  for (let pass = 0; pass < 4; pass++) {
    const across = pass % 2 === 0;
    const out = new Float32Array(current.length);
    const [lines, length, step] = across ? [h, w, 1] : [w, h, w];
    for (let plane = 0; plane < planes; plane++) {
      for (let line = 0; line < lines; line++) {
        const start = plane * w * h + line * (across ? w : 1);
        let sum = 0;
        for (let k = -radius; k < length; k++) {
          if (k + radius < length) sum += current[start + (k + radius) * step];
          if (k - radius - 1 >= 0) sum -= current[start + (k - radius - 1) * step];
          if (k >= 0) out[start + k * step] = sum;
        }
      }
    }
    current = out;
  }
  return current;
}

/** Clears everything that does not hang together with the given point, such as other people and things behind */
function keepPartAt(alpha: Float32Array, w: number, h: number, x: number, y: number): void {
  const start = y * w + x;
  if (!(alpha[start] > 0.5)) return;
  const kept = new Uint8Array(alpha.length);
  kept[start] = 1;
  const open = [start];
  while (open.length > 0) {
    const p = open.pop()!;
    const column = p % w;
    for (const n of [column > 0 ? p - 1 : -1, column < w - 1 ? p + 1 : -1, p - w, p + w]) {
      if (n < 0 || n >= w * h || kept[n] || alpha[n] < 0.1) continue;
      kept[n] = 1;
      open.push(n);
    }
  }
  for (let p = 0; p < alpha.length; p++) if (!kept[p]) alpha[p] = 0;
}

/** True when the closer look lost or added a part of the person, which happens with a veil or hood */
function disagrees(person: HTMLCanvasElement, detail: HTMLCanvasElement, region: Region): boolean {
  const SIDE = 96;
  const look = (source: HTMLCanvasElement, x: number, y: number) => {
    const ctx = context(createCanvas(SIDE, SIDE));
    ctx.drawImage(source, x, y, region.width, region.height, 0, 0, SIDE, SIDE);
    return ctx.getImageData(0, 0, SIDE, SIDE).data;
  };
  const first = look(person, region.x, region.y);
  const second = look(detail, 0, 0);
  let size = 0;
  let different = 0;
  for (let i = 3; i < first.length; i += 4) {
    if (first[i] > 127) size++;
    if (Math.abs(first[i] - second[i]) > 160) different++;
  }
  return different > size * 0.03;
}

/**
 * Cuts the person out of one region of the photo. Pixels that are half person, half background (hair, edges) get the
 * person's own color, or the old background would show as a rim around them.
 */
async function cutOut(photo: HTMLCanvasElement, region: Region, face: Point2D | null): Promise<HTMLCanvasElement> {
  const { canvas, scale, left, top } = fitInto(photo, region, CUTOUT_W, CUTOUT_H, '#808080');
  const look = context(canvas).getImageData(0, 0, CUTOUT_W, CUTOUT_H);
  const alpha = (await ask('cutout', canvas))!;
  if (face) {
    const x = Math.round((face.x - region.x) * scale + left);
    const y = Math.round((face.y - region.y) * scale + top);
    keepPartAt(alpha, CUTOUT_W, CUTOUT_H, x, y);
  }

  // Colors of the person and of the background near every point
  const size = CUTOUT_W * CUTOUT_H;
  const near = { person: new Float32Array(size * 4), behind: new Float32Array(size * 4) };
  const x0 = Math.ceil(left);
  const y0 = Math.ceil(top);
  for (let y = y0; y < CUTOUT_H - y0; y++) {
    for (let x = x0; x < CUTOUT_W - x0; x++) {
      const p = y * CUTOUT_W + x;
      // Only clear cases count, mixed pixels would carry the other color
      const inside = Math.max(0, alpha[p] * 5 - 4);
      const outside = Math.max(0, 1 - alpha[p] * 5);
      for (let c = 0; c < 3; c++) {
        near.person[size * c + p] = look.data[p * 4 + c] * inside;
        near.behind[size * c + p] = look.data[p * 4 + c] * outside;
      }
      near.person[size * 3 + p] = inside;
      near.behind[size * 3 + p] = outside;
    }
  }

  const { width, height } = region;
  /** Enlarges a small picture to the region at full size */
  const enlarge = (pixels: Uint8ClampedArray<ArrayBuffer>) => {
    const small = createCanvas(CUTOUT_W, CUTOUT_H);
    context(small).putImageData(new ImageData(pixels, CUTOUT_W, CUTOUT_H), 0, 0);
    const large = createCanvas(width, height);
    const ctx = context(large);
    ctx.drawImage(small, left, top, width * scale, height * scale, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  };
  const nearColors = (values: Float32Array) => {
    const blurred = blur(values, CUTOUT_W, CUTOUT_H, 9);
    const pixels = new Uint8ClampedArray(size * 4);
    for (let p = 0; p < size; p++) {
      const weight = blurred[size * 3 + p];
      const known = weight > 0.5;
      for (let c = 0; c < 3; c++) pixels[p * 4 + c] = known ? blurred[size * c + p] / weight : look.data[p * 4 + c];
      pixels[p * 4 + 3] = 255;
    }
    return enlarge(pixels);
  };
  const person = nearColors(near.person);
  const behind = nearColors(near.behind);
  const alphaPixels = new Uint8ClampedArray(size * 4);
  for (let p = 0; p < size; p++) {
    alphaPixels[p * 4] = alpha[p] * 255;
    alphaPixels[p * 4 + 3] = 255;
  }
  const mask = enlarge(alphaPixels);

  const result = createCanvas(width, height);
  const ctx = context(result);
  ctx.drawImage(photo, region.x, region.y, width, height, 0, 0, width, height);
  const image = ctx.getImageData(0, 0, width, height);
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    // A trace of a person is noise in the background
    const a = Math.min(1, Math.max(0, (mask[i] / 255 - 0.04) / 0.92));
    if (a > 0 && a < 1) {
      for (let c = 0; c < 3; c++) {
        const rest = d[i + c] - a * person[i + c] - (1 - a) * behind[i + c];
        d[i + c] = person[i + c] + a * rest;
      }
    }
    d[i + 3] = a * 255;
  }
  ctx.putImageData(image, 0, 0);
  return result;
}

const roundRegion = (photo: HTMLCanvasElement, cx: number, top: number, w: number, h: number): Region => {
  const x = Math.max(0, Math.round(cx - w / 2));
  const y = Math.max(0, Math.round(top));
  return {
    x,
    y,
    width: Math.max(1, Math.min(photo.width, Math.round(cx + w / 2)) - x),
    height: Math.max(1, Math.min(photo.height, Math.round(top + h)) - y),
  };
};

/** Highest point of the hair or hat above the eyes, looking straight up through the middle of the head */
function findCrown(person: HTMLCanvasElement, eyes: Point2D, headUnit: number): number {
  const half = Math.round(headUnit * 0.35);
  const x = Math.max(0, Math.round(eyes.x) - half);
  const width = Math.min(person.width - x, half * 2);
  const bottom = Math.min(person.height, Math.round(eyes.y));
  if (width <= 0 || bottom <= 0) return 0;
  const { data } = context(person).getImageData(x, 0, width, bottom);
  for (let y = bottom - 1; y >= 0; y--) {
    let covered = 0;
    for (let i = 0; i < width; i++) covered += data[(y * width + i) * 4 + 3];
    if (covered < width * 255 * 0.12) return y + 1;
  }
  return 0;
}

/** Distance from the middle of the face to the side of the photo where it cuts the person off, if it does */
function shouldersCutAt(person: HTMLCanvasElement, x: number, from: number, to: number): number {
  const top = Math.max(0, Math.round(from));
  const height = Math.min(person.height, Math.round(to)) - top;
  if (height <= 0) return Infinity;
  const isCut = (column: number) => {
    const { data } = context(person).getImageData(column, top, 1, height);
    let covered = 0;
    for (let i = 3; i < data.length; i += 4) covered += data[i];
    return covered > height * 255 * 0.02;
  };
  return Math.min(isCut(1) ? x : Infinity, isCut(person.width - 2) ? person.width - x : Infinity);
}

/** Cuts out the person and frames head and shoulders the way ID photos have them. */
export async function readPortrait(source: PhotoSource): Promise<Portrait> {
  const { width, height } = photoSize(source);
  const shrink = Math.min(1, MAX_SIDE / Math.max(width, height));
  const photo = createCanvas(Math.round(width * shrink), Math.round(height * shrink));
  context(photo).drawImage(source, 0, 0, photo.width, photo.height);
  const whole: Region = { x: 0, y: 0, width: photo.width, height: photo.height };

  const face = await findFace(photo);
  const person = await cutOut(photo, whole, face && face.eyes);
  if (!face) {
    return {
      photo,
      person,
      problem: 'no-face',
      frame: { cx: photo.width / 2, cy: photo.height / 2, height: photo.height, angle: 0 },
    };
  }

  const { eyes, mouth } = face;
  /** Eyes to chin, which is also about eyes to the top of the head */
  const headUnit = 1.75 * Math.hypot(mouth.x - eyes.x, mouth.y - eyes.y);
  const chin = eyes.y + headUnit;
  // High hair or a hat counts, up to a point
  const highest = findCrown(person, eyes, headUnit);
  const crown = Math.max(eyes.y - headUnit * 1.9, Math.min(eyes.y - headUnit * 0.95, highest));
  const head = chin - crown;
  const angle = Math.abs(face.angle) <= MAX_TILT ? face.angle : 0;
  // The body must reach the bottom edge, so the head gets larger when the photo ends early
  const lowest = photo.height - Math.sin(Math.abs(angle)) * head * 0.6;
  let frameHeight = Math.min(head / HEAD_SHARE, (lowest - crown) / (1 - ROOM_ABOVE));
  const isTooClose = head / frameHeight > MAX_HEAD_SHARE;
  // Neither may shoulders that the photo cuts off end in the middle of the background
  const sides = shouldersCutAt(person, eyes.x, crown, crown + frameHeight * (1 - ROOM_ABOVE));
  frameHeight = Math.min(frameHeight, Math.max((sides * 2) / WIDEST, head / MAX_HEAD_SHARE));
  const frame: PortraitFrame = {
    cx: eyes.x,
    cy: crown + frameHeight * (0.5 - ROOM_ABOVE),
    height: frameHeight,
    angle,
  };

  // A second, closer look gives finer hair when the person is small in the photo
  const closer = roundRegion(photo, frame.cx, frame.cy - frameHeight * 0.65, frameHeight * 1.05, frameHeight * 1.3);
  if (closer.width * closer.height < photo.width * photo.height * 0.6) {
    const detail = await cutOut(photo, closer, eyes);
    if (!disagrees(person, detail, closer)) {
      const ctx = context(person);
      ctx.clearRect(closer.x, closer.y, closer.width, closer.height);
      ctx.drawImage(detail, closer.x, closer.y);
    }
  }
  return { photo, person, frame, problem: highest <= 1 ? 'head-cut' : isTooClose ? 'too-close' : null };
}
