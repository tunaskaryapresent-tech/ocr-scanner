import { createCanvas } from './canvas';
import type { Portrait, PortraitFrame } from './portrait';

/** All sizes are in millimetres */
export const PHOTO_SIZES = {
  '2x3': { label: '2x3', width: 20, height: 30 },
  '3x4': { label: '3x4', width: 30, height: 40 },
  '4x6': { label: '4x6', width: 40, height: 60 },
} as const;
export type PhotoSizeId = keyof typeof PHOTO_SIZES;
export const PHOTO_SIZE_IDS = Object.keys(PHOTO_SIZES) as PhotoSizeId[];

export const PAPERS = {
  a4: { label: 'A4', width: 210, height: 297 },
  '4r': { label: '4R (10x15)', width: 102, height: 152 },
} as const;
export type PaperId = keyof typeof PAPERS;

/** Red and blue as photo studios commonly use them */
export const BACKGROUNDS = {
  red: { label: 'Merah', color: '#db1514' },
  blue: { label: 'Biru', color: '#0090ff' },
  white: { label: 'Putih', color: '#ffffff' },
  original: { label: 'Asli', color: null },
} as const;
export type BackgroundId = keyof typeof BACKGROUNDS;

export type PhotoCounts = Record<PhotoSizeId, number>;

/** What many people ask a photo studio for: some of every size */
export const MIXED_COUNTS: Record<PaperId, PhotoCounts> = {
  a4: { '4x6': 4, '3x4': 6, '2x3': 9 },
  '4r': { '4x6': 2, '3x4': 3, '2x3': 4 },
};

/** Printers leave about this much of the edge white */
const EDGE = 4;
/** Room for the scissors */
const GAP = 2;
const PRINT_DPI = 400;

export interface PlacedPhoto {
  size: PhotoSizeId;
  left: number;
  top: number;
}

/** Puts the photos in rows, largest first. Null when they do not fit on the paper. */
export function arrangePhotos(counts: PhotoCounts, paper: PaperId): PlacedPhoto[] | null {
  const width = PAPERS[paper].width - 2 * EDGE;
  const height = PAPERS[paper].height - 2 * EDGE;
  const rows: { top: number; height: number; right: number }[] = [];
  const placed: PlacedPhoto[] = [];
  let bottom = 0;
  for (const size of [...PHOTO_SIZE_IDS].reverse()) {
    const photo = PHOTO_SIZES[size];
    for (let i = 0; i < counts[size]; i++) {
      let row = rows.find((r) => r.height >= photo.height && r.right + photo.width <= width);
      if (!row) {
        if (bottom + photo.height > height) return null;
        row = { top: bottom, height: photo.height, right: 0 };
        rows.push(row);
        bottom += photo.height + GAP;
      }
      placed.push({ size, left: row.right, top: row.top });
      row.right += photo.width + GAP;
    }
  }
  const used = Math.max(0, ...rows.map((r) => r.right - GAP));
  return placed.map((p) => ({ ...p, left: EDGE + (width - used) / 2 + p.left, top: EDGE + p.top }));
}

/** As many photos of one size as the paper holds */
export function fullSheet(size: PhotoSizeId, paper: PaperId): PhotoCounts {
  const counts: PhotoCounts = { '2x3': 0, '3x4': 0, '4x6': 0 };
  while (arrangePhotos({ ...counts, [size]: counts[size] + 1 }, paper)) counts[size]++;
  return counts;
}

/** Draws the framed person on the chosen background, filling the canvas. */
export function drawPassPhoto(
  canvas: HTMLCanvasElement,
  portrait: Portrait,
  frame: PortraitFrame,
  background: BackgroundId,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');
  const { color } = BACKGROUNDS[background];
  const scale = canvas.height / frame.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = color ?? '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(-frame.angle);
  ctx.scale(scale, scale);
  ctx.drawImage(color ? portrait.person : portrait.photo, -frame.cx, -frame.cy);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** One ID photo as a JPG data URL, sharp enough for print */
export function renderPassPhoto(
  size: PhotoSizeId,
  portrait: Portrait,
  frame: PortraitFrame,
  background: BackgroundId,
): string {
  const { width, height } = PHOTO_SIZES[size];
  const pixels = (mm: number) => Math.round((mm * PRINT_DPI) / 25.4);
  const canvas = createCanvas(pixels(width), pixels(height));
  drawPassPhoto(canvas, portrait, frame, background);
  return canvas.toDataURL('image/jpeg', 0.95);
}

export type PhotoPictures = Partial<Record<PhotoSizeId, string>>;

/** Puts the photos (JPG data URLs) on one page at their real size, each with a thin line to cut along. */
export async function buildPhotoSheetPdf(
  pictures: PhotoPictures,
  placed: PlacedPhoto[],
  paper: PaperId,
  title: string,
): Promise<Blob> {
  const { PDFDocument, PrintScaling, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator('KlikDo');
  // Asks the print dialog for 100% instead of "fit to page"
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);

  const pt = (mm: number) => (mm * 72) / 25.4;
  const page = pdf.addPage([pt(PAPERS[paper].width), pt(PAPERS[paper].height)]);
  for (const size of PHOTO_SIZE_IDS) {
    const picture = pictures[size];
    if (!picture) continue;
    const image = await pdf.embedJpg(picture);
    const width = pt(PHOTO_SIZES[size].width);
    const height = pt(PHOTO_SIZES[size].height);
    for (const photo of placed.filter((p) => p.size === size)) {
      const box = { x: pt(photo.left), y: page.getHeight() - pt(photo.top) - height, width, height };
      page.drawImage(image, box);
      page.drawRectangle({ ...box, borderWidth: 0.3, borderColor: rgb(0.7, 0.7, 0.7) });
    }
  }
  const bytes = await pdf.save();
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}
