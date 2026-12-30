import type { Block, Word, Worker } from 'tesseract.js';
import type { OcrLanguage, OcrProgress, OcrResult, OcrWordBox } from '../types/ocr';
import { buildStructuredDocument } from '../utils/layoutReconstructor';
import { documentToText } from '../utils/structuredText';
import { isUnclear, type LayoutWord } from './layoutAnalysis';
import { flattenPaperForTesseract, preprocessCanvasForOcr, rotateCanvasByQuarterTurns } from './ocrPreprocessing';
import { readHeadings } from './headingReader';
import { rereadEmptyRows } from './emptyRowReread';
import { rereadNumbers } from './numberReread';
import { detectPageLines, type PageLines } from './tableGrid';
import {
  flattenCanvas,
  flattenWords,
  readPage,
  readPreview,
  stopTextReader,
  type QuarterTurn,
} from './textReader';

interface NativeMlKitWord {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  confidence?: number;
}

interface NativeMlKitLine {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  words: NativeMlKitWord[];
}

interface NativeMlKitResponse {
  text?: string;
  lines?: NativeMlKitLine[];
  error?: string;
}

interface KlikDoNativeOcrBridge {
  recognizeTextBase64?: (base64Jpeg: string) => string;
}

let cachedWorker: Worker | null = null;
let cachedLanguage: OcrLanguage | null = null;
let activeProgressHandler: ((progress: OcrProgress) => void) | null = null;
let currentRunId = 0;

function translateStatus(rawStatus: string): string {
  const s = rawStatus.toLowerCase();
  if (s.includes('loading tesseract core')) return 'Memuat mesin OCR...';
  if (s.includes('initializing tesseract')) return 'Menyiapkan engine...';
  if (s.includes('loading language')) return 'Menyiapkan data bahasa...';
  if (s.includes('initializing api')) return 'Menginisialisasi pengenal teks...';
  if (s.includes('recognizing text')) return 'Membaca teks, tabel & struktur tata letak...';
  return 'Memproses dokumen...';
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Cleans mechanical OCR whitespace artifacts while strictly preserving document wording,
 * line breaks, paragraph separation, and table column gaps (NEVER fabricates or rewrites text!).
 */
export function cleanOcrText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/-\n(?=[a-zA-Z\u00C0-\u024F])/g, '')
    .replace(/^[|\u00A6]\s+/gm, '')
    .replace(/\s+[|\u00A6]$/gm, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function cancelActiveOcr(): Promise<void> {
  currentRunId++;
  activeProgressHandler = null;
  stopTextReader();
  if (cachedWorker) {
    const workerToStop = cachedWorker;
    cachedWorker = null;
    cachedLanguage = null;
    try {
      await workerToStop.terminate();
    } catch {
      // Ignore cleanup errors on aborted worker
    }
  }
}

/** SPA hosts answer missing files with index.html (200), so `ok` alone does not prove the file exists. */
function isRealAsset(res: Response | null): boolean {
  return Boolean(res?.ok) && !(res?.headers.get('content-type') || '').includes('text/html');
}

async function resolveOfflineOcrPaths(language: OcrLanguage): Promise<{
  langPath?: string;
  workerPath?: string;
  corePath?: string;
}> {
  const result: { langPath?: string; workerPath?: string; corePath?: string } = {};
  try {
    const primary = language.split('+')[0];
    const [langRes, workerRes] = await Promise.all([
      fetch(`/ocr-data/${primary}.traineddata.gz`, { method: 'HEAD' }).catch(() => null),
      fetch('/ocr-data/worker.min.js', { method: 'HEAD' }).catch(() => null),
    ]);
    if (isRealAsset(langRes)) result.langPath = '/ocr-data';
    if (isRealAsset(workerRes)) {
      result.workerPath = '/ocr-data/worker.min.js';
      result.corePath = '/ocr-data';
    }
  } catch {
    // Fall back to default Tesseract CDN with IndexedDB caching
  }
  return result;
}

function countLowConfidence(words: LayoutWord[]): number {
  return words.filter(isUnclear).length;
}

/** Converts page pixels to 0..1 coordinates of the scanned page, as the searchable PDF needs. */
function normalizeWords(
  words: LayoutWord[],
  pad: number,
  contentW: number,
  contentH: number,
): OcrWordBox[] {
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return words.map((w) => ({
    ...w,
    x0: clamp((w.x0 - pad) / Math.max(1, contentW)),
    y0: clamp((w.y0 - pad) / Math.max(1, contentH)),
    x1: clamp((w.x1 - pad) / Math.max(1, contentW)),
    y1: clamp((w.y1 - pad) / Math.max(1, contentH)),
  }));
}

/** Words read on a turned copy of the page go back to where they are on the page itself. */
function turnWordsBack(words: OcrWordBox[], angle: QuarterTurn): OcrWordBox[] {
  if (angle === 0) return words;
  return words.map((w) => {
    if (angle === 180) return { ...w, x0: 1 - w.x1, y0: 1 - w.y1, x1: 1 - w.x0, y1: 1 - w.y0 };
    return angle === 90
      ? { ...w, x0: w.y0, y0: 1 - w.x1, x1: w.y1, y1: 1 - w.x0 }
      : { ...w, x0: 1 - w.y1, y0: w.x0, x1: 1 - w.y0, y1: w.x1 };
  });
}

function wordsFromBlocks(blocks: Block[] | null): LayoutWord[] {
  return (blocks || []).flatMap((block) =>
    (block.paragraphs || []).flatMap((para) =>
      (para.lines || []).flatMap((line) =>
        (line.words || [])
          .filter((w: Word) => (w.text || '').trim())
          .map((w: Word) => ({
            text: w.text.trim(),
            ...w.bbox,
            confidence: Math.round(w.confidence || 0),
          })),
      ),
    ),
  );
}

function nativeBridge(): KlikDoNativeOcrBridge | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as unknown as { KlikDoAndroid?: KlikDoNativeOcrBridge }).KlikDoAndroid;
}

const hasMlKit = () => Boolean(nativeBridge()?.recognizeTextBase64);

/** ML Kit reads a little less well but fast, so it takes over when a page would take longer than this */
const SLOW_PHONE_MS = 40000;

/**
 * Attempts Native Android Google ML Kit Text Recognition (offline C++/NNAPI) for Latin languages
 * when running inside the KlikDo Android APK. Returns null on Web/PWA.
 */
function tryNativeAndroidMlKitOcr(
  ocrCanvas: HTMLCanvasElement,
): { words: LayoutWord[]; confidence: number } | null {
  const bridge = nativeBridge();
  if (!bridge?.recognizeTextBase64) return null;

  try {
    const dataUrl = ocrCanvas.toDataURL('image/jpeg', 0.92);
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
    if (!base64) return null;

    const rawJson = bridge.recognizeTextBase64(base64);
    if (!rawJson) return null;
    const parsed = JSON.parse(rawJson) as NativeMlKitResponse;
    if (parsed.error || !parsed.lines) return null;

    const words = parsed.lines.flatMap((line) =>
      (line.words || [])
        .filter((w) => w.text?.trim())
        .map((w) => ({
          text: w.text.trim(),
          x0: w.x0,
          y0: w.y0,
          x1: w.x1,
          y1: w.y1,
          confidence: typeof w.confidence === 'number' ? Math.round(w.confidence * 100) : 90,
        })),
    );
    if (words.length === 0) return null;
    const confidence = Math.round(words.reduce((sum, w) => sum + w.confidence, 0) / words.length);
    return { words, confidence };
  } catch {
    return null;
  }
}

/** Puts texts that stand side by side in one line, with a tab between those that are apart */
function joinRows(texts: LayoutWord[]): string {
  const middle = (t: LayoutWord) => (t.y0 + t.y1) / 2;
  const rows: LayoutWord[][] = [];
  for (const text of [...texts].sort((a, b) => middle(a) - middle(b))) {
    const row = rows[rows.length - 1];
    const isSameRow = row && middle(text) - middle(row[0]) < (row[0].y1 - row[0].y0) * 0.5;
    if (isSameRow) row.push(text);
    else rows.push([text]);
  }
  return rows
    .map((row) => {
      row.sort((a, b) => a.x0 - b.x0);
      return row.reduce((line, text, i) => {
        if (i === 0) return text.text;
        const isApart = text.x0 - row[i - 1].x1 > (text.y1 - text.y0) * 1.2;
        return `${line}${isApart ? '\t' : ' '}${text.text}`;
      }, '');
    })
    .join('\n');
}

/**
 * Reads the top and bottom of a page in the background, to tell what kind of document it is.
 * Stops as soon as the user starts a real scan of the text.
 */
export async function readPagePreview(canvas: HTMLCanvasElement): Promise<string> {
  const runId = currentRunId;
  const isStopped = () => runId !== currentRunId;
  try {
    return joinRows(await readPreview(canvas, SLOW_PHONE_MS, isStopped));
  } catch (err) {
    if (isStopped()) throw err;
    return joinRows(tryNativeAndroidMlKitOcr(canvas)?.words ?? []);
  }
}

/**
 * Reads a page and rebuilds its layout. Indonesian and English are read by PP-OCRv6 on the device, on the
 * web, Android and Windows alike. Where that cannot run, ML Kit (Android app) or Tesseract.js takes over;
 * Tesseract.js also reads Japanese and Arabic.
 */
export async function runOcrOnCanvas(
  canvas: HTMLCanvasElement,
  language: OcrLanguage,
  onProgress: (progress: OcrProgress) => void,
): Promise<OcrResult> {
  const runId = ++currentRunId;
  activeProgressHandler = onProgress;
  const startedAt = performance.now();
  const stopIfCancelled = () => {
    if (runId !== currentRunId) throw new DOMException('Scan dibatalkan', 'AbortError');
  };

  onProgress({ status: 'Mengoptimalkan orientasi, cahaya & ketajaman teks...', progress: 6 });
  const pre = preprocessCanvasForOcr(canvas);
  stopIfCancelled();

  /** Turns recognized words into the document that the app shows and exports. */
  const finish = async (
    engineUsed: OcrResult['engineUsed'],
    page: HTMLCanvasElement,
    angle: QuarterTurn,
    pageLines: PageLines,
    words: LayoutWord[],
    confidence: number,
    layoutWords = words,
    plainText = '',
  ): Promise<OcrResult> => {
    onProgress({ status: 'Menyusun paragraf, tabel & kop surat...', progress: 96 });
    const structured = await buildStructuredDocument(page, layoutWords, pageLines, pre.pad);
    const text = documentToText(structured) || plainText;
    onProgress({ status: 'Selesai', progress: 100 });
    activeProgressHandler = null;
    return {
      text,
      wordsList: turnWordsBack(
        normalizeWords(words, pre.pad, page.width - pre.pad * 2, page.height - pre.pad * 2),
        angle,
      ),
      lowConfidenceCount: countLowConfidence(words),
      engineUsed,
      structured,
      confidence,
      durationMs: Math.round(performance.now() - startedAt),
      language,
      words: countWords(text),
      chars: text.length,
    };
  };

  if (language === 'ind+eng' || language === 'ind' || language === 'eng') {
    try {
      const status = 'Membaca teks dengan AI di perangkat Anda...';
      onProgress({ status, progress: 10 });
      const reading = await readPage(
        pre.photo,
        (share) => {
          if (runId === currentRunId) onProgress({ status, progress: Math.round(10 + share * 84) });
        },
        hasMlKit() ? SLOW_PHONE_MS : undefined,
      );
      stopIfCancelled();
      const upright =
        reading.angle === 0 ? pre.canvas : rotateCanvasByQuarterTurns(pre.canvas, reading.angle);
      // The layout is worked out on flat paper; the word boxes stay where they are on the photo
      const { bend, words } = reading;
      const page = bend ? flattenCanvas(upright, bend) : upright;
      return await finish(
        'ppocr',
        page,
        reading.angle,
        detectPageLines(page, pre.pad),
        words,
        reading.confidence,
        bend ? flattenWords(words, bend) : words,
      );
    } catch (err) {
      stopIfCancelled();
      // Old browser, or the first scan without internet: the older recognizers take over
      console.warn('[klikdo-ocr] PP-OCR tidak tersedia, memakai pembaca cadangan:', err);
    }

    const mlKitRes = tryNativeAndroidMlKitOcr(pre.canvas);
    if (mlKitRes) {
      const pageLines = detectPageLines(pre.canvas, pre.pad);
      return finish('mlkit', pre.canvas, 0, pageLines, mlKitRes.words, mlKitRes.confidence);
    }
  }

  // Universal Path (Web / PWA / Offline APK fallback / non-Latin): Upgraded Tesseract.js v6
  const [{ createWorker }, offlinePaths] = await Promise.all([
    import('tesseract.js'),
    resolveOfflineOcrPaths(language),
  ]);

  stopIfCancelled();

  if (!cachedWorker || cachedLanguage !== language) {
    if (cachedWorker) {
      try {
        await cachedWorker.terminate();
      } catch {
        // ignore
      }
      cachedWorker = null;
      cachedLanguage = null;
    }

    // Tesseract.js never settles createWorker() when language data fails to load, so surface it ourselves
    let rejectInit: (reason: Error) => void = () => {};
    const initFailure = new Promise<never>((_, reject) => {
      rejectInit = reject;
    });

    const workerInit = createWorker(language, 1, {
      ...offlinePaths,
      cacheMethod: 'write',
      errorHandler: (error: unknown) => {
        console.error('[klikdo-ocr] Tesseract error:', error);
        rejectInit(
          new Error('Data OCR gagal dimuat. Periksa koneksi internet lalu coba lagi.'),
        );
      },
      logger: (message) => {
        if (!activeProgressHandler || runId !== currentRunId) return;
        const pct = typeof message.progress === 'number' ? Math.round(message.progress * 100) : 0;
        activeProgressHandler({
          status: translateStatus(message.status || ''),
          progress: Math.max(10, Math.min(92, pct)),
        });
      },
    });
    const worker = await Promise.race([workerInit, initFailure]);

    await worker.setParameters({
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    });

    if (runId !== currentRunId) {
      await worker.terminate().catch(() => {});
      throw new DOMException('Scan dibatalkan', 'AbortError');
    }

    cachedWorker = worker;
    cachedLanguage = language;
  }

  // Table borders make Tesseract misread whole rows, so it gets a copy of the page without them
  let bestCanvas = pre.canvas;
  let bestAngle: QuarterTurn = 0;
  let bestLines = detectPageLines(pre.canvas, pre.pad);
  let bestHeadings = await readHeadings(cachedWorker, flattenPaperForTesseract(bestLines.cleanCanvas));
  let bestRes = await cachedWorker.recognize(bestHeadings.page, {}, { text: true, blocks: true });
  let bestConf = Math.round(bestRes.data.confidence || 0);
  let bestWordCount = countWords(bestRes.data.text || '') + bestHeadings.words.length;

  // Automatic Orientation Recovery: if text looks rotated/upside-down (very low confidence or <3 words),
  // check 180°, 90°, and 270° cleanly so rotated documents still extract accurately!
  if (runId === currentRunId && (bestConf < 44 || bestWordCount < 3)) {
    for (const angle of [180, 90, 270] as const) {
      if (runId !== currentRunId) break;
      onProgress({ status: `Memeriksa orientasi dokumen (${angle}°)...`, progress: 84 });
      const rotCanvas = rotateCanvasByQuarterTurns(pre.canvas, angle);
      const rotLines = detectPageLines(rotCanvas, pre.pad);
      const headings = await readHeadings(cachedWorker, flattenPaperForTesseract(rotLines.cleanCanvas));
      const retry = await cachedWorker.recognize(headings.page, {}, { text: true, blocks: true });
      const retryConf = Math.round(retry.data.confidence || 0);
      const retryWords = countWords(retry.data.text || '') + headings.words.length;
      if (
        retryWords >= Math.max(3, bestWordCount) &&
        retryConf > bestConf + 14
      ) {
        bestCanvas = rotCanvas;
        bestAngle = angle;
        bestLines = rotLines;
        bestHeadings = headings;
        bestRes = retry;
        bestConf = retryConf;
        bestWordCount = retryWords;
        if (bestConf >= 72) break;
      }
    }
  }

  stopIfCancelled();

  const words = await rereadEmptyRows(
    cachedWorker,
    bestHeadings.page,
    [
      ...bestHeadings.words,
      ...(await rereadNumbers(cachedWorker, bestHeadings.page, wordsFromBlocks(bestRes.data.blocks))),
    ],
    bestLines.grids,
  );
  return finish(
    'tesseract',
    bestCanvas,
    bestAngle,
    bestLines,
    words,
    bestConf,
    words,
    cleanOcrText(bestRes.data.text || ''),
  );
}
