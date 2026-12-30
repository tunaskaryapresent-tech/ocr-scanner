import bookBold from '../assets/fonts/book-bold.woff2?url';
import bookRegular from '../assets/fonts/book-regular.woff2?url';
import humanBold from '../assets/fonts/human-bold.woff2?url';
import humanRegular from '../assets/fonts/human-regular.woff2?url';
import monoBold from '../assets/fonts/mono-bold.woff2?url';
import monoRegular from '../assets/fonts/mono-regular.woff2?url';
import sansBold from '../assets/fonts/sans-bold.woff2?url';
import sansRegular from '../assets/fonts/sans-regular.woff2?url';
import serifBold from '../assets/fonts/serif-bold.woff2?url';
import serifRegular from '../assets/fonts/serif-regular.woff2?url';
import type { PrintedFont } from '../types/ocr';

interface PageFont {
  /** Name under which the app's own copy is loaded */
  family: string;
  regular: string;
  bold: string;
  /** What to use when that copy cannot be loaded */
  fallback: string;
}

const FONTS: Record<PrintedFont, PageFont> = {
  Arial: {
    family: 'KlikDo Sans',
    regular: sansRegular,
    bold: sansBold,
    fallback: 'Arial, Helvetica, "Liberation Sans", sans-serif',
  },
  'Times New Roman': {
    family: 'KlikDo Serif',
    regular: serifRegular,
    bold: serifBold,
    fallback: '"Times New Roman", Times, "Liberation Serif", serif',
  },
  Calibri: {
    family: 'KlikDo Human',
    regular: humanRegular,
    bold: humanBold,
    fallback: 'Calibri, Carlito, sans-serif',
  },
  Cambria: {
    family: 'KlikDo Book',
    regular: bookRegular,
    bold: bookBold,
    fallback: 'Cambria, Caladea, serif',
  },
  'Courier New': {
    family: 'KlikDo Mono',
    regular: monoRegular,
    bold: monoBold,
    fallback: '"Courier New", Courier, "Liberation Mono", monospace',
  },
};

export const PAGE_FONTS = Object.keys(FONTS) as PrintedFont[];

let loading: Promise<boolean> | null = null;

/**
 * Loads the fonts in which scanned letters are measured. Phones have neither Arial nor Calibri, and their
 * own fonts have other widths. Returns whether they are there; without them only the common fonts are used.
 */
export function loadPageFonts(): Promise<boolean> {
  loading ??= Promise.all(
    PAGE_FONTS.flatMap((name) => {
      const { family, regular, bold } = FONTS[name];
      return [
        new FontFace(family, `url("${regular}")`, { weight: '400' }),
        new FontFace(family, `url("${bold}")`, { weight: '700' }),
      ].map(async (face) => document.fonts.add(await face.load()));
    }),
  ).then(
    () => true,
    (err) => {
      console.warn('[klikdo-ocr] Font halaman gagal dimuat:', err);
      loading = null;
      return false;
    },
  );
  return loading;
}

/** Font family for styles and canvases that show a page */
export function fontFamily(font: PrintedFont): string {
  return `"${FONTS[font].family}", ${FONTS[font].fallback}`;
}

export function canvasFont(font: PrintedFont, isBold: boolean, sizePx: number): string {
  return `${isBold ? 'bold ' : ''}${sizePx}px ${fontFamily(font)}`;
}

let measureCtx: CanvasRenderingContext2D | null = null;

/** Width of a text in points at a font size of 1 pt. */
export function textWidth(text: string, font: PrintedFont, isBold: boolean): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 0.5;
  // Word and Excel do not kern unless told to
  measureCtx.fontKerning = 'none';
  measureCtx.font = canvasFont(font, isBold, 100);
  return measureCtx.measureText(text).width / 100;
}

export interface InkBox {
  /** Edges of the ink at a font size of 1, measured from the starting point on the baseline */
  left: number;
  right: number;
  ascent: number;
  descent: number;
}

export function textInk(text: string, font: PrintedFont, isBold: boolean): InkBox {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return { left: 0, right: text.length * 0.5, ascent: 0.7, descent: 0 };
  measureCtx.font = canvasFont(font, isBold, 100);
  const m = measureCtx.measureText(text);
  return {
    left: -m.actualBoundingBoxLeft / 100,
    right: m.actualBoundingBoxRight / 100,
    ascent: m.actualBoundingBoxAscent / 100,
    descent: m.actualBoundingBoxDescent / 100,
  };
}
