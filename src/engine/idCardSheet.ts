import type { PreprocessOptions } from '../types/ocr';
import { renderWarpedDocumentCanvas } from '../utils/documentScanner';
import { estimateProjectedDimensions, renderRotatedCanvas } from './perspectiveCorrection';

/** KTP, SIM and bank cards share the ISO/IEC 7810 ID-1 size. All sizes below are in millimetres. */
export const CARD_WIDTH = 85.6;
export const CARD_HEIGHT = 53.98;
const CARD_RADIUS = 3.18;
const CARD_RATIO = CARD_WIDTH / CARD_HEIGHT;

export const A4_WIDTH = 210;
export const A4_HEIGHT = 297;

/** Front above back, centered, in the upper half where photocopies usually have them */
const CARD_LEFT = (A4_WIDTH - CARD_WIDTH) / 2;
const FIRST_CARD_TOP = 35;
const CARD_GAP = 12;

export const cardPosition = (index: number) => ({
  left: CARD_LEFT,
  top: FIRST_CARD_TOP + index * (CARD_HEIGHT + CARD_GAP),
});

const PRINT_DPI = 400;
const PIXELS_PER_MM = PRINT_DPI / 25.4;

export type CardColorMode = 'color' | 'mono';

/** Shape of the cropped area, with the tilt of the camera taken out. Above 1 is wider than tall. */
export function croppedRatio(
  img: HTMLImageElement,
  { rotation, quad }: Pick<PreprocessOptions, 'rotation' | 'quad'>,
): number {
  const { width, height } = renderRotatedCanvas(img, rotation, 1000);
  if (!quad) return width / height;
  const corners = quad.map((p) => ({ x: p.x * width, y: p.y * height })) as [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ];
  const { outW, outH } = estimateProjectedDimensions(corners, width, height);
  return outW / outH;
}

/** True when the shape, lying or standing, is close enough to a card to be printed at card size. */
export function isCardRatio(ratio: number, tolerance: number): boolean {
  return Math.abs(Math.max(ratio, 1 / ratio) / CARD_RATIO - 1) <= tolerance;
}

/**
 * Lifts a dim photo to normal brightness. The document filters are not used here: they turn the background to
 * white and strengthen colors, while a copy of a card has to look like the card, face included.
 */
function evenOut(ctx: CanvasRenderingContext2D, w: number, h: number, mode: CardColorMode): void {
  const image = ctx.getImageData(0, 0, w, h);
  const d = image.data;
  const luminance = (i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  const counts = new Uint32Array(256);
  let total = 0;
  for (let i = 0; i < d.length; i += 16) {
    counts[Math.round(luminance(i))]++;
    total++;
  }
  const level = (share: number) => {
    let seen = 0;
    let v = 0;
    while (v < 255 && (seen += counts[v]) < share * total) v++;
    return v;
  };
  const dark = Math.min(40, level(0.005));
  const gain = Math.max(1, Math.min(1.6, 225 / Math.max(1, level(0.97) - dark)));
  for (let i = 0; i < d.length; i += 4) {
    if (mode === 'mono') d[i] = d[i + 1] = d[i + 2] = luminance(i);
    d[i] = (d[i] - dark) * gain;
    d[i + 1] = (d[i + 1] - dark) * gain;
    d[i + 2] = (d[i + 2] - dark) * gain;
  }
  ctx.putImageData(image, 0, 0);
}

/** Draws one side of the card in its exact shape, on white where the rounded corners are. */
export function renderCard(
  img: HTMLImageElement,
  options: PreprocessOptions,
  mode: CardColorMode,
): HTMLCanvasElement {
  const card = document.createElement('canvas');
  card.width = Math.round(CARD_WIDTH * PIXELS_PER_MM);
  card.height = Math.round(CARD_HEIGHT * PIXELS_PER_MM);
  const ctx = card.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(renderWarpedDocumentCanvas(img, options, 2600), 0, 0, card.width, card.height);
  evenOut(ctx, card.width, card.height, mode);

  // The table behind the card shows in its rounded corners
  const outside = new Path2D();
  outside.rect(0, 0, card.width, card.height);
  outside.roundRect(0, 0, card.width, card.height, CARD_RADIUS * PIXELS_PER_MM);
  ctx.fillStyle = '#ffffff';
  ctx.fill(outside, 'evenodd');
  return card;
}

/** Puts the cards (JPG data URLs, front first) on one A4 page at their real size. */
export async function buildCardSheetPdf(cards: string[], title: string): Promise<Blob> {
  const { PDFDocument, PageSizes, PrintScaling } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator('KlikDo');
  // Asks the print dialog for 100% instead of "fit to page"
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);

  const page = pdf.addPage(PageSizes.A4);
  const pt = (mm: number) => (mm * 72) / 25.4;
  for (const [index, card] of cards.entries()) {
    const { left, top } = cardPosition(index);
    page.drawImage(await pdf.embedJpg(card), {
      x: pt(left),
      y: page.getHeight() - pt(top + CARD_HEIGHT),
      width: pt(CARD_WIDTH),
      height: pt(CARD_HEIGHT),
    });
  }
  const bytes = await pdf.save();
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}
