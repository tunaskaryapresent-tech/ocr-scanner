import type { LayoutWord } from '../layoutAnalysis';
import { rotateCanvasByQuarterTurns } from '../ocrPreprocessing';
import {
  cutStrip,
  findBend,
  findTextLines,
  placeWords,
  turnStrip,
  type Bend,
  type Strip,
  type StripText,
  type TextLine,
} from './lineGeometry';
import type { ReaderRequest, ReaderResponse } from './textReader.worker';

export { flattenCanvas, flattenWords } from './lineGeometry';

export type QuarterTurn = 0 | 90 | 180 | 270;

export interface PageReading {
  words: LayoutWord[];
  /** 0..100 */
  confidence: number;
  /** How far the page was turned to stand upright */
  angle: QuarterTurn;
  /** Set when the paper is curled */
  bend: Bend | null;
}

/** Long side of the picture in which lines are searched, in pixels */
const SEARCH_SIZE = 1280;
/** Readings below this are drawings, stamps and stains */
const MIN_LINE_SCORE = 0.5;
/** An upright page is read at least this well; below it the other directions are tried */
const UPRIGHT_SCORE = 0.86;
const IDLE_MS = 90000;

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
type Job = WithoutId<ReaderRequest>;

class ReaderWorker {
  private readonly worker = new Worker(new URL('./textReader.worker.ts', import.meta.url), {
    type: 'module',
  });
  private readonly open = new Map<
    number,
    { resolve: (value: never) => void; reject: (reason: Error) => void }
  >();
  private nextId = 1;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<ReaderResponse>) => {
      const job = this.open.get(data.id);
      this.open.delete(data.id);
      if ('error' in data) job?.reject(new Error(data.error));
      else job?.resolve(data.result as never);
    };
    // Raised when the browser cannot start the worker at all
    this.worker.onerror = (event) => this.stop(new Error(event.message || 'Pembaca teks gagal dimuat.'));
  }

  ask<T>(job: Job, transfer: Transferable[] = []): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = this.nextId++;
      this.open.set(id, { resolve: resolve as (value: never) => void, reject });
      this.worker.postMessage({ ...job, id }, transfer);
    });
  }

  stop(reason: Error): void {
    this.worker.terminate();
    for (const job of this.open.values()) job.reject(reason);
    this.open.clear();
  }
}

/** Phones with little memory get fewer workers, because each one holds its own copy of the network. */
function workerCount(): number {
  const cores = navigator.hardwareConcurrency || 2;
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  return Math.max(1, Math.min(memory <= 2 ? 1 : memory <= 4 ? 2 : 4, Math.ceil(cores / 2)));
}

let pool: ReaderWorker[] = [];
let idleTimer = 0;

function getPool(): ReaderWorker[] {
  window.clearTimeout(idleTimer);
  if (pool.length === 0) pool = Array.from({ length: workerCount() }, () => new ReaderWorker());
  return pool;
}

/** Stops the reader and frees its memory. A page being read ends with an AbortError. */
export function stopTextReader(): void {
  window.clearTimeout(idleTimer);
  for (const worker of pool) worker.stop(new DOMException('Scan dibatalkan', 'AbortError'));
  pool = [];
}

function drawScaled(source: HTMLCanvasElement, width: number, height: number): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

interface FoundLine {
  line: TextLine;
  strip: Strip;
}

interface FoundPage {
  lines: FoundLine[];
  scaleX: number;
  scaleY: number;
}

async function findLines(canvas: HTMLCanvasElement): Promise<FoundPage> {
  const scale = Math.min(1.5, SEARCH_SIZE / Math.max(canvas.width, canvas.height));
  // The network needs sides that are a multiple of 32
  const width = Math.max(32, Math.round((canvas.width * scale) / 32) * 32);
  const height = Math.max(32, Math.round((canvas.height * scale) / 32) * 32);
  const { data } = drawScaled(canvas, width, height);
  const map = await getPool()[0].ask<Float32Array>({ type: 'findText', rgba: data, width, height }, [
    data.buffer,
  ]);
  const page = drawScaled(canvas, canvas.width, canvas.height);
  const scaleX = canvas.width / width;
  const scaleY = canvas.height / height;
  return {
    lines: findTextLines(map, width, height).map((line) => ({
      line,
      strip: cutStrip(page, line, scaleX, scaleY),
    })),
    scaleX,
    scaleY,
  };
}

/** Reads strips on all workers, longest first so that they finish together. */
async function readStrips(
  strips: Strip[],
  onRead?: (share: number) => void,
  isStopped?: () => boolean,
): Promise<StripText[]> {
  const results: StripText[] = new Array(strips.length);
  const queue = strips.map((_, i) => i).sort((a, b) => strips[b].width - strips[a].width);
  let done = 0;
  await Promise.all(
    getPool().map(async (worker) => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
        if (isStopped?.()) throw new DOMException('Scan dibatalkan', 'AbortError');
        results[i] = await worker.ask<StripText>({ type: 'read', strip: strips[i] });
        onRead?.(++done / strips.length);
      }
    }),
  );
  return results;
}

/** Finds out how far the page has to be turned to stand upright, from its longest lines. */
async function findTurn(lines: FoundLine[], timeLimit: number): Promise<QuarterTurn> {
  const lengthOf = (isVertical: boolean) =>
    lines
      .filter((l) => l.line.isVertical === isVertical)
      .reduce((sum, l) => sum + l.line.length, 0);
  const isOnItsSide = lengthOf(true) > lengthOf(false);
  const sample = lines
    .filter((l) => l.line.isVertical === isOnItsSide)
    .sort((a, b) => b.strip.width - a.strip.width)
    .slice(0, 6)
    .map((l) => l.strip);
  if (sample.length === 0) return 0;
  const average = (texts: StripText[]) =>
    texts.reduce((sum, t) => sum + (t.chars.length > 1 ? t.score : 0), 0) / texts.length;
  const startedAt = performance.now();
  const asIs = average(await readStrips(sample));
  const widthOf = (strips: Strip[]) => strips.reduce((sum, s) => sum + s.width, 0);
  const speed = widthOf(sample) / (performance.now() - startedAt);
  if (widthOf(lines.map((l) => l.strip)) / speed > timeLimit) {
    throw new Error('Perangkat terlalu lambat untuk pembaca ini.');
  }
  if (!isOnItsSide && asIs >= UPRIGHT_SCORE) return 0;
  const turned = average(await readStrips(sample.map(turnStrip)));
  // Strips of vertical lines are cut reading from bottom to top, which a turn to the right puts upright
  if (isOnItsSide) return Math.max(asIs, turned) < 0.7 ? 0 : asIs >= turned ? 90 : 270;
  return turned > asIs + 0.08 ? 180 : 0;
}

/**
 * In many fonts a small "l" and a capital "I" look the same, and "Jl." (street) is in most addresses.
 * Receipts print "2 x 500" with the letter x.
 */
const repairWord = (text: string) => text.replace(/^JI(?=\.|$)/, 'Jl').replace(/^×$/, 'x');

/** Finds the lines of a page and turns it upright. */
async function findUprightLines(source: HTMLCanvasElement, timeLimit: number, onFound?: () => void) {
  const page = await findLines(source);
  onFound?.();
  // The network is loaded first, so that loading does not count as reading
  await Promise.all(getPool().map((worker) => worker.ask({ type: 'load', model: 'reader' })));
  const angle = await findTurn(page.lines, timeLimit);
  if (angle === 0) return { canvas: source, page, angle };
  const canvas = rotateCanvasByQuarterTurns(source, angle);
  return { canvas, page: await findLines(canvas), angle };
}

function stopWhenIdle(): void {
  window.clearTimeout(idleTimer);
  idleTimer = window.setTimeout(stopTextReader, IDLE_MS);
}

/** Lines read to tell what a page is: titles and fields stand at the top, totals at the bottom */
const PREVIEW_TOP = 28;
const PREVIEW_BOTTOM = 8;

/**
 * Reads only the top and the bottom of a page, which is much quicker than all of it. Every piece of text
 * is one item, as when a row has a label on the left and its value further to the right.
 */
export async function readPreview(
  source: HTMLCanvasElement,
  timeLimit: number,
  isStopped: () => boolean,
): Promise<LayoutWord[]> {
  try {
    const { page } = await findUprightLines(source, timeLimit);
    const byHeight = page.lines
      .filter(({ line }) => !line.isVertical)
      .sort((a, b) => a.line.curve[0] - b.line.curve[0]);
    const wanted = byHeight.filter(
      (_, i) => i < PREVIEW_TOP || i >= byHeight.length - PREVIEW_BOTTOM,
    );
    const texts = await readStrips(wanted.map((l) => l.strip), undefined, isStopped);
    return wanted.flatMap(({ line, strip }, i) => {
      if (texts[i].score < MIN_LINE_SCORE) return [];
      const words = placeWords(line, strip, texts[i], page.scaleX, page.scaleY);
      if (words.length === 0) return [];
      return {
        text: words.map((w) => repairWord(w.text)).join(' '),
        x0: Math.min(...words.map((w) => w.x0)),
        y0: Math.min(...words.map((w) => w.y0)),
        x1: Math.max(...words.map((w) => w.x1)),
        y1: Math.max(...words.map((w) => w.y1)),
        confidence: Math.round(texts[i].score * 100),
      };
    });
  } finally {
    stopWhenIdle();
  }
}

/**
 * Reads all text on a page with PP-OCRv6 on the device. One small network finds the lines, each line is
 * pulled straight along its own curve, and a second network reads the lines, several at a time.
 * Gives up early when the page would take longer than `timeLimit` milliseconds.
 */
export async function readPage(
  source: HTMLCanvasElement,
  onProgress: (share: number) => void,
  timeLimit = Infinity,
): Promise<PageReading> {
  try {
    const { canvas, page, angle } = await findUprightLines(source, timeLimit, () => onProgress(0.2));
    const texts = await readStrips(
      page.lines.map((l) => l.strip),
      (share) => onProgress(0.25 + share * 0.75),
    );
    const words: LayoutWord[] = [];
    let letters = 0;
    let sum = 0;
    page.lines.forEach(({ line, strip }, i) => {
      const text = texts[i];
      if (text.score < MIN_LINE_SCORE) return;
      words.push(...placeWords(line, strip, text, page.scaleX, page.scaleY));
      letters += text.chars.length;
      sum += text.score * text.chars.length;
    });
    return {
      words: words.map((w) => ({ ...w, text: repairWord(w.text) })),
      confidence: Math.round((sum / Math.max(1, letters)) * 100),
      angle,
      bend: findBend(
        page.lines.filter((_, i) => texts[i].score >= MIN_LINE_SCORE).map((l) => l.line),
        page.scaleX,
        page.scaleY,
        canvas.width,
        canvas.height,
      ),
    };
  } finally {
    stopWhenIdle();
  }
}
