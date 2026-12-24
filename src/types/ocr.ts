export type FilterMode = 'ai_clean' | 'magic' | 'color' | 'grayscale' | 'bw' | 'none';

export type HandwritingEraserMode = 'off' | 'color_pen' | 'all_marks';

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
  /** Optional CamScanner-grade Exam / Handwriting Eraser mode */
  eraserMode?: HandwritingEraserMode;
  /** Range -40 to 70 */
  contrast: number;
  /** Range 0 to 100 */
  sharpness: number;
  rotation: 0 | 90 | 180 | 270;
  quad: DocumentQuad | null;
}

export type PdfAnnotationType = 'text' | 'whiteout' | 'redact' | 'highlight' | 'draw';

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

export type LayoutAlign = 'left' | 'center' | 'right';

export type StructuredBlock =
  | {
      kind: 'kop';
      lines: { text: string; bold: boolean; sizePt: number }[];
      ruleStyle: 'double' | 'single';
      logoPng?: Uint8Array;
      logoSide?: 'left' | 'right';
    }
  | { kind: 'rule'; style: 'single' | 'double' }
  | { kind: 'heading'; text: string; align: LayoutAlign; sizePt: number; underline?: boolean }
  | {
      kind: 'paragraph';
      text: string;
      align: LayoutAlign;
      bold?: boolean;
      /** Stretch lines to both margins, as in the source document */
      justified?: boolean;
      /** Left indent as a fraction of the text width */
      indent?: number;
      /** Empty lines above, such as the room for a signature */
      blankLinesBefore?: number;
    }
  | {
      kind: 'table';
      rows: string[][];
      borderless: boolean;
      colAligns?: LayoutAlign[];
      /** Column widths as fractions of the table width */
      colWidths?: number[];
      /** Merged cells; the text sits in the top-left cell */
      merges?: TableMerge[];
      /** The first row holds column titles */
      hasHeader?: boolean;
    };

export interface TableMerge {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
}

export interface StructuredOcrDocument {
  blocks: StructuredBlock[];
  hasKopSurat: boolean;
  ruleCount: number;
  tableCount: number;
  /** The scanned page is wider than it is tall */
  landscape?: boolean;
}

export interface OcrWordBox {
  text: string;
  /** Normalized 0..1 coordinates relative to the scanned page */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  confidence: number;
}

export interface ScannedPage {
  id: string;
  name: string;
  fileSize: number;
  sourceUrl: string;
  /** Original photo, kept so the page can be stored in the local document library */
  sourceBlob?: Blob;
  image: HTMLImageElement;
  options: PreprocessOptions;
  autoDetected: boolean;
  ocrText: string;
  ocrWords?: OcrWordBox[];
  lowConfidenceCount?: number;
  ocrEngineUsed?: 'mlkit' | 'tesseract';
  structuredDoc?: StructuredOcrDocument | null;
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
  wordsList: OcrWordBox[];
  lowConfidenceCount: number;
  engineUsed: 'mlkit' | 'tesseract';
  structured: StructuredOcrDocument;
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
  /** Library document this OCR result came from */
  documentId?: string;
}

export const FULL_QUAD: DocumentQuad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export const LANGUAGE_OPTIONS: { value: OcrLanguage; label: string }[] = [
  { value: 'ind+eng', label: 'Indonesia + Inggris' },
  { value: 'ind', label: 'Bahasa Indonesia' },
  { value: 'eng', label: 'English' },
  { value: 'jpn', label: 'Jepang (日本語)' },
  { value: 'ara', label: 'Arab (العربية)' },
];

/** 6 professional scanner filter modes with distinct ink-preserving CV pipelines */
export const FILTER_OPTIONS: { value: FilterMode; label: string; desc: string }[] = [
  { value: 'ai_clean', label: 'Document Clear', desc: 'Optimasi surat resmi, formulir & fotokopi — kertas bersih tanpa hapus tinta tipis' },
  { value: 'magic', label: 'Magic Color', desc: 'Kertas putih bersih sambil menjaga warna asli stempel, TTD & tulisan' },
  { value: 'color', label: 'Auto Enhance', desc: 'Perbaiki pencahayaan, kontras (CLAHE) & warna alami secara otomatis' },
  { value: 'grayscale', label: 'Grayscale', desc: 'Dokumen abu-abu jernih dengan detail pensil & fotokopi yang tajam' },
  { value: 'bw', label: 'Black & White', desc: 'Hitam putih adaptif (Sauvola) tajam dengan latar bersih' },
  { value: 'none', label: 'Original', desc: 'Foto asli hasil crop tanpa enhancement' },
];
