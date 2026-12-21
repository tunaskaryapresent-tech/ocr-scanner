import type { Worker } from 'tesseract.js';
import type { OcrLanguage, OcrProgress, OcrResult } from '../types/ocr';

let cachedWorker: Worker | null = null;
let cachedLanguage: OcrLanguage | null = null;
let activeProgressHandler: ((progress: OcrProgress) => void) | null = null;
let currentRunId = 0;

function translateStatus(rawStatus: string): string {
  const s = rawStatus.toLowerCase();
  if (s.includes('loading tesseract core')) return 'Memuat mesin OCR...';
  if (s.includes('initializing tesseract')) return 'Menyiapkan engine...';
  if (s.includes('loading language')) return 'Mengunduh data bahasa (hanya sekali)...';
  if (s.includes('initializing api')) return 'Menginisialisasi pengenal teks...';
  if (s.includes('recognizing text')) return 'Membaca & mengekstrak teks...';
  return 'Memproses gambar...';
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function cleanOcrText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/-\n(?=[a-zA-Z\u00C0-\u024F])/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export async function cancelActiveOcr(): Promise<void> {
  currentRunId++;
  activeProgressHandler = null;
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

export async function runOcrOnCanvas(
  canvas: HTMLCanvasElement,
  language: OcrLanguage,
  onProgress: (progress: OcrProgress) => void,
): Promise<OcrResult> {
  const runId = ++currentRunId;
  activeProgressHandler = onProgress;
  const startedAt = performance.now();

  onProgress({ status: 'Menyiapkan scanner OCR...', progress: 5 });

  // Lazy-load tesseract.js so initial page bundle stays tiny
  const { createWorker } = await import('tesseract.js');

  if (runId !== currentRunId) {
    throw new DOMException('Scan dibatalkan', 'AbortError');
  }

  if (!cachedWorker || cachedLanguage !== language) {
    if (cachedWorker) {
      try {
        await cachedWorker.terminate();
      } catch {
        // Ignore previous worker cleanup errors
      }
      cachedWorker = null;
      cachedLanguage = null;
    }

    const worker = await createWorker(language, 1, {
      logger: (message) => {
        if (!activeProgressHandler || runId !== currentRunId) return;
        const pct = typeof message.progress === 'number' ? Math.round(message.progress * 100) : 0;
        activeProgressHandler({
          status: translateStatus(message.status || ''),
          progress: Math.max(5, Math.min(99, pct)),
        });
      },
    });

    if (runId !== currentRunId) {
      await worker.terminate().catch(() => {});
      throw new DOMException('Scan dibatalkan', 'AbortError');
    }

    cachedWorker = worker;
    cachedLanguage = language;
  }

  const { data } = await cachedWorker.recognize(canvas);

  if (runId !== currentRunId) {
    throw new DOMException('Scan dibatalkan', 'AbortError');
  }

  const text = (data.text || '').trim();
  const durationMs = Math.round(performance.now() - startedAt);
  onProgress({ status: 'Selesai', progress: 100 });
  activeProgressHandler = null;

  return {
    text,
    confidence: Math.round(data.confidence || 0),
    durationMs,
    language,
    words: countWords(text),
    chars: text.length,
  };
}
