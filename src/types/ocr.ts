export type FilterMode = 'original' | 'document' | 'grayscale' | 'invert';

export type OcrLanguage = 'ind+eng' | 'ind' | 'eng' | 'jpn' | 'ara';

export interface CropRect {
  /** Normalized 0..1 coordinates relative to the rotated image */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PreprocessOptions {
  filter: FilterMode;
  /** Range -50 to 80 */
  contrast: number;
  rotation: 0 | 90 | 180 | 270;
  crop: CropRect | null;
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

export const LANGUAGE_OPTIONS: { value: OcrLanguage; label: string; hint: string }[] = [
  { value: 'ind+eng', label: 'Indonesia + Inggris', hint: 'Direkomendasikan' },
  { value: 'ind', label: 'Bahasa Indonesia', hint: 'Dokumen ID' },
  { value: 'eng', label: 'English', hint: 'Dokumen EN' },
  { value: 'jpn', label: '日本語 (Jepang)', hint: 'Kanji / Kana' },
  { value: 'ara', label: 'العربية (Arab)', hint: 'Teks Arab' },
];

export const FILTER_OPTIONS: { value: FilterMode; label: string; desc: string }[] = [
  { value: 'document', label: 'Dokumen B&W', desc: 'Hitam-putih tajam (struk & kertas)' },
  { value: 'grayscale', label: 'Abu-abu', desc: 'Kontras tinggi tanpa threshold' },
  { value: 'original', label: 'Asli', desc: 'Tanpa filter warna' },
  { value: 'invert', label: 'Invert', desc: 'Teks terang di latar gelap' },
];
