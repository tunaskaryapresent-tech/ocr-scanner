import type { DocumentQuad, FilterMode, PreprocessOptions } from '../types/ocr';
import type { AutoDetectResult } from '../engine/autoCrop';
import type { HandwritingMap } from '../engine/handwritingMap';
import type { CardColorMode } from '../engine/idCardSheet';
import { downloadPageJobFiles, prewarmPageJobs, runPageJob } from '../engine/pageJobRunner';
import type { FoundHandwriting, PageShape } from '../engine/pageRender';
import { tidyKey, type TidyResult } from '../engine/tidyPage';

/** Starts the document detector in the background */
export const prewarmDocumentDetector = prewarmPageJobs;

/** Fetches the files auto crop and the cleaning of pages need, without starting them */
export const downloadDocumentDetector = downloadPageJobFiles;

export function detectDocumentQuadAsync(
  img: HTMLImageElement,
  rotation: PreprocessOptions['rotation'] = 0,
): Promise<AutoDetectResult> {
  return runPageJob('detect', img, rotation);
}

/** For pages of a PDF, where the paper usually fills the picture */
export function detectFlatScanQuad(img: HTMLImageElement): Promise<AutoDetectResult> {
  return runPageJob('detectFlatScan', img);
}

/** Finds how a cropped page is bent and what covers it */
export function findPageTidy(
  img: HTMLImageElement,
  { rotation, quad }: Pick<PreprocessOptions, 'rotation' | 'quad'>,
): Promise<TidyResult> {
  return runPageJob('tidy', img, { rotation, quad });
}

export function refineCardOutline(img: HTMLImageElement, quad: DocumentQuad): Promise<DocumentQuad> {
  return runPageJob('refineCard', img, quad);
}

/** One side of an ID card as a JPG data URL */
export function drawCard(
  img: HTMLImageElement,
  options: PreprocessOptions,
  mode: CardColorMode,
): Promise<string> {
  return runPageJob('card', img, options, mode);
}

export function loadImageFromSource(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar. Pastikan format file valid.'));
    img.src = src;
  });
}

type EraserState = 'pending' | 'ready' | 'failed';

interface EraserEntry {
  key: string;
  state: EraserState;
  map: HandwritingMap | null;
  done: Promise<void>;
}

/** Where the handwriting is on each photo, for the crop and rotation it has now */
const eraserEntries = new WeakMap<HTMLImageElement, EraserEntry>();

/** Differs whenever the outline of a page on its photo does, or its flattening and cleaning */
export function pageShapeKey(options: PageShape): string {
  const { rotation, quad } = options;
  const corners = quad ? quad.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join('|') : 'full';
  return `${rotation}:${corners}:${tidyKey(options)}`;
}

const pageKey = (img: HTMLImageElement, options: PageShape) => `${img.src}:${pageShapeKey(options)}`;

function eraserEntry(img: HTMLImageElement, options: PageShape): EraserEntry | null {
  const entry = eraserEntries.get(img);
  return entry?.key === pageShapeKey(options) ? entry : null;
}

/** The page is drawn with its handwriting until this is no longer 'pending' */
export function eraserStateOf(img: HTMLImageElement, options: PreprocessOptions): EraserState | 'off' {
  if ((options.eraserMode ?? 'off') === 'off') return 'off';
  return eraserEntry(img, options)?.state ?? 'pending';
}

/**
 * Looks for the handwriting on a page if its eraser is on. Await this before drawing a page that is saved,
 * shared or read. Without the network (first use while offline) the page falls back to the simpler eraser.
 */
export function prepareEraser(img: HTMLImageElement, options: PreprocessOptions): Promise<void> {
  if ((options.eraserMode ?? 'off') === 'off') return Promise.resolve();
  const known = eraserEntry(img, options);
  if (known && known.state !== 'failed') return known.done;
  const entry: EraserEntry = {
    key: pageShapeKey(options),
    state: known?.state ?? 'pending',
    map: null,
    done: Promise.resolve(),
  };
  entry.done = runPageJob('handwriting', img, options).then(
    (map) => {
      entry.map = map;
      entry.state = 'ready';
    },
    () => {
      entry.state = 'failed';
    },
  );
  eraserEntries.set(img, entry);
  return entry.done;
}

/** What prepareEraser has found, or null while the eraser is off or still looking */
function foundHandwriting(img: HTMLImageElement, options: PreprocessOptions): FoundHandwriting | null {
  const state = eraserStateOf(img, options);
  return state === 'off' || state === 'pending' ? null : { map: eraserEntry(img, options)?.map ?? null };
}

/** Draws the finished page: cropped, flattened, cleaned, erased and filtered */
export async function renderDocumentCanvas(
  img: HTMLImageElement,
  options: PreprocessOptions,
  maxDimension = 2400,
): Promise<HTMLCanvasElement> {
  const page = await runPageJob(
    'render',
    img,
    options,
    maxDimension,
    foundHandwriting(img, options),
    pageKey(img, options),
  );
  if (page instanceof HTMLCanvasElement) return page;
  const canvas = document.createElement('canvas');
  canvas.width = page.width;
  canvas.height = page.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');
  ctx.drawImage(page, 0, 0);
  page.close();
  return canvas;
}

/** Size of the first drawing of a page in the editor: soon there, but too coarse for the screen of a phone */
const EDITOR_SIZE = 1080;
const SHARP_SIZE = 2400;
let editorPage: { options: PreprocessOptions; eraser: string; canvas: Promise<HTMLCanvasElement> } | null = null;

/**
 * The page as the editor shows it. The last one is remembered, so a page can be drawn before the editor opens.
 * The canvas is shared: copy it before drawing on it.
 */
export function renderEditorPage(
  img: HTMLImageElement,
  options: PreprocessOptions,
): Promise<HTMLCanvasElement> {
  const eraser = eraserStateOf(img, options);
  if (editorPage?.options !== options || editorPage.eraser !== eraser) {
    const page = { options, eraser, canvas: renderDocumentCanvas(img, options, EDITOR_SIZE) };
    editorPage = page;
    page.canvas.catch(() => {
      if (editorPage === page) editorPage = null;
    });
  }
  return editorPage.canvas;
}

/** The page in the size in which it is saved, so that the editor shows what the file will look like */
export function renderSharpEditorPage(
  img: HTMLImageElement,
  options: PreprocessOptions,
): Promise<HTMLCanvasElement> {
  return renderDocumentCanvas(img, options, SHARP_SIZE);
}

/** How much larger the sharp page is than the first drawing; 1 for photos that are small themselves */
export function sharpEditorScale(img: HTMLImageElement): number {
  const side = Math.max(1, img.naturalWidth, img.naturalHeight);
  return Math.min(SHARP_SIZE, side) / Math.min(EDITOR_SIZE, side);
}

/** Small picture of the finished page for the page strip and the document list */
export function renderPageThumbnail(img: HTMLImageElement, options: PreprocessOptions): Promise<string> {
  return runPageJob('thumbnail', img, options, foundHandwriting(img, options), pageKey(img, options));
}

/** Picks the filter that suits the cropped page best */
export function chooseBestFilter(img: HTMLImageElement, shape: PageShape): Promise<FilterMode> {
  return runPageJob('bestFilter', img, shape);
}

export function createThumbnailDataUrl(sourceCanvas: HTMLCanvasElement, maxSize = 140): string {
  const scale = Math.min(1, maxSize / Math.max(sourceCanvas.width, sourceCanvas.height));
  const w = Math.max(1, Math.round(sourceCanvas.width * scale));
  const h = Math.max(1, Math.round(sourceCanvas.height * scale));
  const thumb = document.createElement('canvas');
  thumb.width = w;
  thumb.height = h;
  const ctx = thumb.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  return thumb.toDataURL('image/jpeg', 0.78);
}

/** Draws a small preview of every filter. Each one is reported as soon as it is ready. */
export async function generateFilterPreviews(
  img: HTMLImageElement,
  options: PreprocessOptions,
  onReady: (mode: FilterMode, dataUrl: string) => void,
  isCancelled: () => boolean,
): Promise<void> {
  const modes: FilterMode[] = ['ai_clean', 'magic', 'color', 'grayscale', 'bw', 'none'];
  for (const mode of modes) {
    // One at a time, so that a page the user opens meanwhile does not wait for all of them
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    if (isCancelled()) return;
    try {
      onReady(mode, await runPageJob('filterPreview', img, options, mode, pageKey(img, options)));
    } catch {
      // A missing preview does not stop the filter itself from working
    }
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Transparent PNG/WebP areas would turn black in JPG and PDF files, so they get a white background. */
export async function flattenTransparentImage(file: File): Promise<Blob> {
  if (!/^image\/(png|webp|gif|avif)$/.test(file.type)) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImageFromSource(url);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const flat = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return flat ?? file;
  } finally {
    URL.revokeObjectURL(url);
  }
}
