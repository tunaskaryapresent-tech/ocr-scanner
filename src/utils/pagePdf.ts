import type { PDFDocument, PDFFont } from 'pdf-lib';
import type { PrintedFont } from '../types/ocr';
import type { PageDrawing } from './pageDrawing';

const PT_PER_MM = 72 / 25.4;

/** Every PDF reader has these fonts built in, so the file stays small */
const FAMILIES: Record<PrintedFont, 'Helvetica' | 'TimesRoman' | 'Courier'> = {
  Arial: 'Helvetica',
  Calibri: 'Helvetica',
  'Times New Roman': 'TimesRoman',
  Cambria: 'TimesRoman',
  'Courier New': 'Courier',
};

/** Adds a page with each word, line and picture where it stands on the paper. */
export async function addDrawnPage(
  pdf: PDFDocument,
  drawing: PageDrawing,
  sanitize: (text: string) => string,
): Promise<void> {
  const { popGraphicsState, pushGraphicsState, rgb, setCharacterSqueeze, StandardFonts } = await import('pdf-lib');
  const page = pdf.addPage([drawing.widthMm * PT_PER_MM, drawing.heightMm * PT_PER_MM]);
  const at = (x: number, y: number) => ({ x: x * PT_PER_MM, y: (drawing.heightMm - y) * PT_PER_MM });
  const colorOf = (hex: string) => {
    const [r, g, b] = (hex.match(/[0-9a-f]{2}/gi) || ['0', '0', '0']).map((v) => parseInt(v, 16) / 255);
    return rgb(r, g, b);
  };
  const fonts = new Map<string, PDFFont>();
  const fontFor = async (font: PrintedFont, bold: boolean, italic: boolean) => {
    const family = FAMILIES[font];
    const slanted = family === 'TimesRoman' ? 'Italic' : 'Oblique';
    const name = `${family}${bold ? 'Bold' : ''}${italic ? slanted : ''}` as keyof typeof StandardFonts;
    let known = fonts.get(name);
    if (!known) {
      // pdf-lib gives the same font back when it is embedded for a later page
      known = await pdf.embedFont(StandardFonts[name]);
      fonts.set(name, known);
    }
    return known;
  };

  for (const fill of drawing.fills) {
    page.drawRectangle({
      ...at(fill.x, fill.y + fill.height),
      width: fill.width * PT_PER_MM,
      height: fill.height * PT_PER_MM,
      color: colorOf(fill.color),
    });
  }
  for (const picture of drawing.pictures) {
    try {
      page.drawImage(await pdf.embedPng(picture.png), {
        ...at(picture.x, picture.y + picture.height),
        width: picture.width * PT_PER_MM,
        height: picture.height * PT_PER_MM,
      });
    } catch (err) {
      console.warn('[klikdo-ocr] Gambar tidak masuk ke PDF:', err);
    }
  }
  for (const line of drawing.lines) {
    page.drawLine({
      start: at(line.x0, line.y0),
      end: at(line.x1, line.y1),
      thickness: line.thickness * PT_PER_MM,
      color: colorOf(line.color),
    });
  }
  for (const text of drawing.texts) {
    const clean = sanitize(text.text);
    if (!clean) continue;
    const font = await fontFor(text.font, text.bold, text.italic);
    const natural = font.widthOfTextAtSize(clean, text.sizePt);
    // Calibri and Cambria are narrower than the fonts that stand in for them
    const squeeze = natural > 0 ? Math.max(70, Math.min(130, (text.width * PT_PER_MM * 100) / natural)) : 100;
    page.pushOperators(pushGraphicsState(), setCharacterSqueeze(clean.length > 1 ? squeeze : 100));
    page.drawText(clean, { ...at(text.x, text.baseline), size: text.sizePt, font, color: colorOf(text.color) });
    page.pushOperators(popGraphicsState());
  }
}
