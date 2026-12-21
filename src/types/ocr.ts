export type FilterMode = 'magic' | 'bw' | 'color' | 'original' | 'invert';

export type OcrLanguage = 'ind+eng' | 'ind' | 'eng' | 'jpn' | 'ara';

export interface Point2D {
  /** Normalized 0..1 coordinates relative to the rotated source image */
  x: number;
  y: number;
}

/** 4 paper corners in order: [topLeft, topRight, bottomRight, bottomLeft] */
export type DocumentQuad = [Point2D, Point2D, Point2D, Point2D];

export interface PreprocessOptions {
  filter: FilterMode;
  /** Range -40 to 70 */
  contrast: number;
  /** Range 0 to 100 */
  sharpness: number;
  rotation: 0 | 90 | 180 | 270;
  quad: DocumentQuad | null;
}

export type PdfAnnotationType = 'text' | 'whiteout' | 'highlight' | 'draw';

export interface PdfAnnotation {
  id: string;
  type: PdfAnnotationType;
  /** Normalized 0..1 coordinates on the processed page */
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  fontSize?: number;
  color: string;
  /** Normalized stroke points for freehand signature/drawing */
  points?: Point2D[];
}

export interface ScannedPage {
  id: string;
  name: string;
  fileSize: number;
  sourceUrl: string;
  image: HTMLImageElement;
  options: PreprocessOptions;
  autoDetected: boolean;
  ocrText: string;
  confidence: number | null;
  durationMs: number | null;
  language: OcrLanguage;
  annotations: PdfAnnotation[];
  thumbnailUrl: string;
}

export interface OcrProgress {
  status: string;
  progress: number;
}

export interface OcrResult {
  text: string;
  confidence: number;
  durationMs: number;
  language: OcrLanguage;
  words: number;
  chars: number;
}

export interface ScanHistoryItem {
  id: string;
  timestamp: number;
  fileName: string;
  language: OcrLanguage;
  text: string;
  confidence: number;
  thumbnail: string;
}

export const FULL_QUAD: DocumentQuad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export const LANGUAGE_OPTIONS: { value: OcrLanguage; label: string; hint: string }[] = [
  { value: 'ind+eng', label: 'Indonesia + Inggris', hint: 'Direkomendasikan' },
  { value: 'ind', label: 'Bahasa Indonesia', hint: 'Dokumen ID' },
  { value: 'eng', label: 'English', hint: 'Dokumen EN' },
  { value: 'jpn', label: '日本語 (Jepang)', hint: 'Kanji / Kana' },
  { value: 'ara', label: 'العربية (Arab)', hint: 'Teks Arab' },
];

export const FILTER_OPTIONS: { value: FilterMode; label: string; desc: string }[] = [
  { value: 'magic', label: 'Jernih Otomatis', desc: 'Hapus bayangan & putihkan kertas seperti scanner asli' },
  { value: 'bw', label: 'Hitam Putih', desc: 'Teks tajam kontras tinggi (struk & dokumen cetak)' },
  { value: 'color', label: 'Warna Cerah', desc: 'Jaga warna foto/stempel dengan pencahayaan bersih' },
  { value: 'original', label: 'Asli', desc: 'Hasil crop rapi tanpa filter warna' },
  { value: 'invert', label: 'Invert', desc: 'Untuk teks terang di latar gelap' },
];
