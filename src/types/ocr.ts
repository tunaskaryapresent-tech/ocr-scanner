export type FilterMode = 'ai_clean' | 'magic' | 'color' | 'grayscale' | 'bw' | 'none';
/** Filter for new scans; 'auto' picks the best one for each photo */
export type DefaultFilter = FilterMode | 'auto';

export type HandwritingEraserMode = 'off' | 'color_pen' | 'all_marks';

export type OcrLanguage = 'ind+eng' | 'ind' | 'eng' | 'jpn' | 'ara';

export interface Point2D {
  /** Normalized 0..1 coordinates relative to the rotated source image */
  x: number;
  y: number;
}

/** 4 paper corners in order: [topLeft, topRight, bottomRight, bottomLeft] */
export type DocumentQuad = [Point2D, Point2D, Point2D, Point2D];

/** How a folded or curled sheet lies in the photo */
export interface PageMesh {
  cols: number;
  rows: number;
  /** x and y in the rotated photo (0..1) for evenly spread points of the flat page, row by row */
  points: number[];
  /** Size of the flat page relative to the rotated photo */
  width: number;
  height: number;
}

/** Parts of the flat page hidden by hands, objects or the table */
export interface PageCover {
  cols: number;
  rows: number;
  /** Lengths of alternating uncovered and covered runs of cells, row by row */
  runs: number[];
  /** Print probably continues underneath */
  hidesText: boolean;
}

/** One stroke of the brush that takes leftovers off a page by hand */
export interface BrushStroke {
  /** Relative to the longer side of the cropped page */
  radius: number;
  /** Normalized 0..1 coordinates on the cropped page */
  points: Point2D[];
}

export interface PreprocessOptions {
  filter: FilterMode;
  /** Optional CamScanner-grade Exam / Handwriting Eraser mode */
  eraserMode?: HandwritingEraserMode;
  /** Brushed away by hand, after the eraser above */
  brush?: BrushStroke[];
  /** Range -40 to 70 */
  contrast: number;
  /** Range 0 to 100 */
  sharpness: number;
  rotation: 0 | 90 | 180 | 270;
  quad: DocumentQuad | null;
  /** Set when the sheet is not flat; replaces the straight crop of `quad` */
  mesh?: PageMesh | null;
  /** Set when something lies on the page */
  cover?: PageCover | null;
  /** The user wants the page as photographed, without flattening and cleaning */
  untidied?: boolean;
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

/** Position on the paper in millimetres, measured from the top left corner of the page */
export interface PrintedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A drawn line; its height is the thickness, for a double line that of both together */
export interface PrintedRule extends PrintedBox {
  isDouble?: boolean;
  /** Only set when the line is not black */
  color?: string;
}

export type PrintedFont = 'Arial' | 'Times New Roman' | 'Calibri' | 'Cambria' | 'Courier New';

/** One word as it stands on the paper, in millimetres */
export interface PrintedWord {
  text: string;
  x: number;
  width: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** The reader was not sure of this word */
  isUnsure?: boolean;
}

export interface PrintedLine {
  x: number;
  width: number;
  /** Where the letters stand */
  baseline: number;
  words: PrintedWord[];
}

/** Where a text stands on the paper and what it looks like there */
export interface PrintedText extends PrintedBox {
  /** Number of printed lines */
  lines: number;
  sizePt: number;
  /** Only set when it differs from the font of the page */
  font?: PrintedFont;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** Only set when the ink is not black */
  color?: string;
  /** The lines as printed, before they were joined into one text */
  rows?: PrintedLine[];
}

export interface PrintedCell {
  text?: PrintedText;
  align?: LayoutAlign;
  alignVertical?: 'top' | 'center' | 'bottom';
  /** Only set when the cell is not plain paper */
  fill?: string;
}

export interface PrintedTable {
  /** Positions of the column and row borders, in millimetres */
  xs: number[];
  ys: number[];
  cells: PrintedCell[][];
  /** Set for tables with borders around their cells */
  borderWidth?: number;
  borderColor?: string;
  /** Lines between the rows of a table without cell borders */
  rules?: (PrintedRule & { style: 'single' | 'double' })[];
}

/** A logo, stamp or signature, cut out of the page */
export interface PrintedPicture extends PrintedBox {
  png: Uint8Array;
}

export interface PrintedPage {
  widthMm: number;
  heightMm: number;
  /** Paper to print on; 'custom' is a size of its own, such as a receipt */
  paper: 'A4' | 'F4' | 'Letter' | 'custom';
  font: PrintedFont;
  pictures: PrintedPicture[];
}

export type StructuredBlock =
  | {
      kind: 'kop';
      lines: {
        text: string;
        bold: boolean;
        sizePt: number;
        printed?: PrintedText;
        /** Set when the letterhead has a name on the left and an address on the right */
        side?: 'left' | 'right';
      }[];
      ruleStyle: 'double' | 'single';
      logoPng?: Uint8Array;
      logoSide?: 'left' | 'right';
      printedRule?: PrintedRule;
    }
  | { kind: 'rule'; style: 'single' | 'double'; printed?: PrintedRule }
  | {
      kind: 'heading';
      text: string;
      align: LayoutAlign;
      sizePt: number;
      underline?: boolean;
      printed?: PrintedText;
    }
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
      printed?: PrintedText;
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
      printed?: PrintedTable;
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
  /** Size and look of the paper, for exports that copy the page */
  page?: PrintedPage;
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
  ocrEngineUsed?: 'ppocr' | 'mlkit' | 'tesseract';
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
  engineUsed: 'ppocr' | 'mlkit' | 'tesseract';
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

/** 6 professional scanner filter modes */
export const FILTER_OPTIONS: { value: FilterMode; label: string; desc: string }[] = [
  { value: 'ai_clean', label: 'Document Clear', desc: 'Untuk surat, formulir & fotokopi: kertas paling putih, teks paling tegas, bayangan hilang' },
  { value: 'magic', label: 'Magic Color', desc: 'Kertas putih bersih dengan warna stempel, tanda tangan & foto yang hidup' },
  { value: 'color', label: 'Auto Enhance', desc: 'Cahaya merata tanpa bayangan, kertas dan warna tetap alami' },
  { value: 'grayscale', label: 'Grayscale', desc: 'Abu-abu bersih, pensil dan foto tetap terbaca' },
  { value: 'bw', label: 'Black & White', desc: 'Teks hitam pekat di kertas putih, hemat tinta saat dicetak' },
  { value: 'none', label: 'Original', desc: 'Foto asli hasil crop tanpa enhancement' },
];
