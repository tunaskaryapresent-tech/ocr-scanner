import { FULL_QUAD, type FilterMode, type PreprocessOptions } from '../types/ocr';
import { detectDocumentCornersAsync, type AutoDetectResult } from './autoCrop';
import { canvasToDataUrl, createCanvas, type PhotoSource } from './canvas';
import { refineCardQuad } from './cardEdges';
import { cropDarkBorder, cropLosesContent } from './flatScanCrop';
import { computeHandwritingMap, type HandwritingMap } from './handwritingMap';
import { renderCard, type CardColorMode } from './idCardSheet';
import {
  MIN_FILTER_SIZE,
  chooseBestFilter,
  cropPage,
  renderPage,
  shrinkCanvas,
  type FoundHandwriting,
  type PageShape,
} from './pageRender';
import { estimatePaperSurface, type PaperSurface } from './paperSurface';
import { applyScannerFilterToCanvas } from './scannerFilters';
import { findTidy, type TidyResult } from './tidyPage';
import type { DocumentQuad } from '../types/ocr';

/** Pages this small are kept for the next job: the editor draws one page over and over */
const KEEP_UP_TO = 1100;
const KEPT_PAGES = 3;

interface KeptPage {
  key: string;
  canvas: HTMLCanvasElement;
  surface?: PaperSurface;
}
const keptPages: KeptPage[] = [];

/** `pageKey` names the photo with its crop and rotation, see PageJobRunner */
function keptPage(photo: PhotoSource, options: PageShape, maxDimension: number, pageKey: string): KeptPage {
  const key = `${maxDimension}:${pageKey}`;
  const at = keptPages.findIndex((page) => page.key === key);
  const page = at < 0 ? { key, canvas: cropPage(photo, options, maxDimension) } : keptPages.splice(at, 1)[0];
  keptPages.unshift(page);
  keptPages.length = Math.min(keptPages.length, KEPT_PAGES);
  return page;
}

function copyCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = createCanvas(source.width, source.height);
  copy.getContext('2d', { willReadFrequently: true })?.drawImage(source, 0, 0);
  return copy;
}

const cropFor = (pageKey: string) => (photo: PhotoSource, options: PageShape, maxDimension: number) =>
  maxDimension > KEEP_UP_TO
    ? cropPage(photo, options, maxDimension)
    : copyCanvas(keptPage(photo, options, maxDimension, pageKey).canvas);

/**
 * The slow work on photos. Every job only uses what also exists in a background worker, and gets and returns
 * plain data or a canvas. pageJobRunner.ts decides where a job runs.
 */
export const pageJobs = {
  detect: (photo: PhotoSource, rotation: PreprocessOptions['rotation']): Promise<AutoDetectResult> =>
    detectDocumentCornersAsync(photo, rotation),

  /** For pages from a scanner or a PDF, where the paper usually fills the picture */
  async detectFlatScan(photo: PhotoSource): Promise<AutoDetectResult> {
    const found = await detectDocumentCornersAsync(photo, 0);
    if (found.detected && !cropLosesContent(photo, found.quad)) return found;
    const paper = cropDarkBorder(photo);
    return { quad: paper ?? FULL_QUAD, detected: paper !== null, confidence: 0 };
  },

  tidy: (photo: PhotoSource, shape: Pick<PreprocessOptions, 'rotation' | 'quad'>): Promise<TidyResult> =>
    findTidy(photo, shape),

  bestFilter: (photo: PhotoSource, shape: PageShape): FilterMode => chooseBestFilter(photo, shape),

  handwriting: (photo: PhotoSource, shape: PageShape): Promise<HandwritingMap> =>
    computeHandwritingMap(cropPage(photo, shape, 1800)),

  render: (
    photo: PhotoSource,
    options: PreprocessOptions,
    maxDimension: number,
    handwriting: FoundHandwriting | null,
    pageKey: string,
  ): HTMLCanvasElement => renderPage(photo, options, maxDimension, handwriting, cropFor(pageKey)),

  /** Small JPG of the finished page, as a data URL */
  thumbnail(
    photo: PhotoSource,
    options: PreprocessOptions,
    handwriting: FoundHandwriting | null,
    pageKey: string,
  ): Promise<string> {
    const preview = renderPage(photo, options, 260, handwriting, cropFor(pageKey));
    return canvasToDataUrl(shrinkCanvas(preview, 130), 0.78);
  },

  /** Small JPG of the cropped page in one of the filters, as a data URL */
  filterPreview(photo: PhotoSource, shape: PageShape, filter: FilterMode, pageKey: string): Promise<string> {
    const page = keptPage(photo, shape, MIN_FILTER_SIZE, pageKey);
    const { width, height } = page.canvas;
    const pixels = page.canvas.getContext('2d', { willReadFrequently: true });
    page.surface ??= pixels
      ? estimatePaperSurface(pixels.getImageData(0, 0, width, height).data, width, height)
      : undefined;
    const filtered = applyScannerFilterToCanvas(copyCanvas(page.canvas), filter, page.surface);
    return canvasToDataUrl(shrinkCanvas(filtered, 220), 0.82);
  },

  refineCard: (photo: PhotoSource, quad: DocumentQuad): DocumentQuad => refineCardQuad(photo, quad),

  /** One side of an ID card as a JPG data URL */
  card: (photo: PhotoSource, options: PreprocessOptions, mode: CardColorMode): Promise<string> =>
    canvasToDataUrl(renderCard(photo, options, mode), 0.92),
};

export type PageJobs = typeof pageJobs;
export type PageJobName = keyof PageJobs;
type Rest<T> = T extends (photo: PhotoSource, ...rest: infer R) => unknown ? R : never;
export type PageJobArgs<N extends PageJobName> = Rest<PageJobs[N]>;
export type PageJobResult<N extends PageJobName> = Awaited<ReturnType<PageJobs[N]>>;
