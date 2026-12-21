import { useCallback, useEffect, useRef, useState } from 'react';
import { ScanLine, History, Sun, Moon, Shield, AlertTriangle } from 'lucide-react';
import { CameraModal } from './components/CameraModal';
import { HistoryDrawer } from './components/HistoryDrawer';
import { ImageWorkspace } from './components/ImageWorkspace';
import { ResultPanel } from './components/ResultPanel';
import type {
  OcrLanguage,
  OcrProgress,
  PdfAnnotation,
  PreprocessOptions,
  ScanHistoryItem,
  ScannedPage,
} from './types/ocr';
import {
  createThumbnailDataUrl,
  detectDocumentQuad,
  loadImageFromSource,
  renderDocumentCanvas,
} from './utils/documentScanner';
import { cancelActiveOcr, cleanOcrText, runOcrOnCanvas } from './utils/ocrEngine';
import { createSampleDocumentDataUrl } from './utils/sampleGenerator';
import { loadHistory, loadTheme, saveHistory, saveTheme } from './utils/storage';

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadTheme());
  const [pages, setPages] = useState<ScannedPage[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [language, setLanguage] = useState<OcrLanguage>('ind+eng');

  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [standaloneText, setStandaloneText] = useState('');
  const [standaloneConfidence, setStandaloneConfidence] = useState<number | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [history, setHistory] = useState<ScanHistoryItem[]>(() => loadHistory());
  const [toast, setToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const activePage = pages.find((p) => p.id === activePageId) || pages[0] || null;

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    return () => {
      objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      void cancelActiveOcr();
    };
  }, []);

  const buildScannedPage = useCallback(
    async (src: string, name: string, fileSize: number, isBlobUrl: boolean): Promise<ScannedPage> => {
      if (isBlobUrl) objectUrlsRef.current.add(src);
      const img = await loadImageFromSource(src);
      const detected = detectDocumentQuad(img, 0);

      const options: PreprocessOptions = {
        filter: 'magic',
        contrast: 10,
        sharpness: 40,
        rotation: 0,
        quad: detected.quad,
      };

      const previewCanvas = renderDocumentCanvas(img, options, 480);
      const thumbnailUrl = createThumbnailDataUrl(previewCanvas, 150);

      return {
        id: `page-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        fileSize,
        sourceUrl: src,
        image: img,
        options,
        autoDetected: detected.detected,
        ocrText: '',
        confidence: null,
        durationMs: null,
        language,
        annotations: [],
        thumbnailUrl,
      };
    },
    [language],
  );

  const handleAddFiles = useCallback(
    async (incoming: FileList | File[]) => {
      setErrorBanner(null);
      const files = Array.from(incoming).filter((f) => f.type.startsWith('image/'));
      if (files.length === 0) return;

      try {
        const created: ScannedPage[] = [];
        for (const file of files) {
          const url = URL.createObjectURL(file);
          const page = await buildScannedPage(url, file.name || 'dokumen.jpg', file.size, true);
          created.push(page);
        }
        setPages((prev) => [...prev, ...created]);
        setActivePageId(created[created.length - 1].id);

        const autoCount = created.filter((p) => p.autoDetected).length;
        if (autoCount > 0) {
          notify(
            created.length === 1
              ? 'Kertas otomatis ter-crop & dijernihkan! Siap unduh JPG/PDF atau OCR.'
              : `${created.length} halaman ditambahkan (${autoCount} kertas auto-crop).`,
          );
        } else {
          notify(
            created.length === 1
              ? 'Dokumen dijernihkan! Anda bisa atur 4 sudut atau langsung ekspor JPG/PDF.'
              : `${created.length} halaman ditambahkan.`,
          );
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Gagal memuat gambar.');
      }
    },
    [buildScannedPage, notify],
  );

  // Global Ctrl+V clipboard image paste support
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            event.preventDefault();
            const ext = item.type.split('/')[1] || 'png';
            const pastedFile = new File([blob], `clipboard-${Date.now()}.${ext}`, {
              type: item.type,
            });
            void handleAddFiles([pastedFile]);
            break;
          }
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handleAddFiles]);

  const handleLoadSample = async () => {
    setErrorBanner(null);
    const dataUrl = createSampleDocumentDataUrl();
    if (!dataUrl) return;
    try {
      const page = await buildScannedPage(dataUrl, 'contoh-nota-kertas.jpg', 0, false);
      setPages((prev) => [...prev, page]);
      setActivePageId(page.id);
      notify('Kertas miring otomatis di-crop lurus & dijernihkan!');
    } catch {
      setErrorBanner('Gagal membuat dokumen contoh.');
    }
  };

  const handleDeletePage = (id: string) => {
    setPages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target && objectUrlsRef.current.has(target.sourceUrl)) {
        URL.revokeObjectURL(target.sourceUrl);
        objectUrlsRef.current.delete(target.sourceUrl);
      }
      const next = prev.filter((p) => p.id !== id);
      if (activePageId === id) {
        setActivePageId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleOptionsChange = (nextOptions: PreprocessOptions) => {
    if (!activePage) return;
    const thumbCanvas = renderDocumentCanvas(activePage.image, nextOptions, 400);
    const thumbnailUrl = createThumbnailDataUrl(thumbCanvas, 150);
    setPages((prev) =>
      prev.map((p) =>
        p.id === activePage.id ? { ...p, options: nextOptions, thumbnailUrl } : p,
      ),
    );
  };

  const handleAnnotationsChange = (annotations: PdfAnnotation[]) => {
    if (!activePage) return;
    setPages((prev) =>
      prev.map((p) => (p.id === activePage.id ? { ...p, annotations } : p)),
    );
  };

  const handleChangeText = (value: string) => {
    if (activePage) {
      setPages((prev) =>
        prev.map((p) => (p.id === activePage.id ? { ...p, ocrText: value } : p)),
      );
    } else {
      setStandaloneText(value);
    }
  };

  const handleStartScan = async () => {
    if (!activePage || isScanning) return;

    const targetId = activePage.id;
    setErrorBanner(null);
    setIsScanning(true);
    setProgress({ status: 'Menyiapkan dokumen jernih...', progress: 3 });

    try {
      const processedCanvas = renderDocumentCanvas(activePage.image, activePage.options, 2100);
      const result = await runOcrOnCanvas(processedCanvas, language, (p) => setProgress(p));

      setPages((prev) =>
        prev.map((p) =>
          p.id === targetId
            ? {
                ...p,
                ocrText: result.text,
                confidence: result.confidence,
                durationMs: result.durationMs,
                language: result.language,
              }
            : p,
        ),
      );

      if (result.text.trim()) {
        const entry: ScanHistoryItem = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: Date.now(),
          fileName: activePage.name || 'dokumen',
          language: result.language,
          text: result.text,
          confidence: result.confidence,
          thumbnail: createThumbnailDataUrl(processedCanvas, 120),
        };
        setHistory((prev) => {
          const next = [entry, ...prev].slice(0, 20);
          saveHistory(next);
          return next;
        });
        notify(`OCR selesai! ${result.words} kata diekstrak (${result.confidence}%)`);
      } else {
        notify('Tidak ada teks terdeteksi. Coba filter Hitam Putih atau atur kontras.');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        notify('Proses OCR dibatalkan');
      } else {
        setErrorBanner(
          err instanceof Error
            ? `Gagal membaca teks: ${err.message}`
            : 'Gagal memproses OCR. Pastikan internet aktif saat pertama kali mengunduh data bahasa.',
        );
      }
    } finally {
      setIsScanning(false);
      setProgress(null);
    }
  };

  const handleCancelScan = async () => {
    await cancelActiveOcr();
    setIsScanning(false);
    setProgress(null);
  };

  const handleSelectHistory = (item: ScanHistoryItem) => {
    if (activePage) {
      handleChangeText(item.text);
    } else {
      setStandaloneText(item.text);
      setStandaloneConfidence(item.confidence);
    }
    notify(`Memuat riwayat "${item.fileName}"`);
  };

  const handleDeleteHistory = (id: string) => {
    setHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveHistory(next);
      return next;
    });
  };

  const handleClearHistory = () => {
    setHistory([]);
    saveHistory([]);
    notify('Semua riwayat dihapus');
  };

  const currentText = activePage ? activePage.ocrText : standaloneText;
  const currentConfidence = activePage ? activePage.confidence : standaloneConfidence;
  const currentDuration = activePage ? activePage.durationMs : null;

  return (
    <div className="app-shell">
      <div className="ambient-glow" aria-hidden="true" />

      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <ScanLine size={20} />
            </div>
            <div>
              <h1 className="brand-name">ScanRingan Studio</h1>
              <span className="brand-tag">Auto-Crop Kertas • Jernih • PDF & JPG Editable</span>
            </div>
          </div>

          <div className="topbar-actions">
            <span className="privacy-pill" title="100% proses lokal di browser tanpa server">
              <Shield size={13} />
              <span>100% Privat</span>
            </span>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setIsHistoryOpen(true)}
            >
              <History size={15} />
              <span>Riwayat</span>
              {history.length > 0 && <span className="count-badge">{history.length}</span>}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={theme === 'light' ? 'Aktifkan mode gelap' : 'Aktifkan mode terang'}
              title={theme === 'light' ? 'Mode Gelap' : 'Mode Terang'}
            >
              {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
            </button>
          </div>
        </div>
      </header>

      <main className="main-content">
        {errorBanner && (
          <div className="error-banner" role="alert">
            <AlertTriangle size={16} />
            <span>{errorBanner}</span>
            <button type="button" onClick={() => setErrorBanner(null)} aria-label="Tutup pesan">
              ×
            </button>
          </div>
        )}

        <div className="workspace-grid">
          <ImageWorkspace
            pages={pages}
            activePage={activePage}
            language={language}
            isScanning={isScanning}
            progress={progress}
            onSelectPage={setActivePageId}
            onDeletePage={handleDeletePage}
            onOptionsChange={handleOptionsChange}
            onAnnotationsChange={handleAnnotationsChange}
            onLanguageChange={setLanguage}
            onAddFiles={(files) => void handleAddFiles(files)}
            onOpenCamera={() => setIsCameraOpen(true)}
            onLoadSample={() => void handleLoadSample()}
            onStartScan={() => void handleStartScan()}
            onCancelScan={() => void handleCancelScan()}
          />

          <ResultPanel
            pages={pages}
            activePage={activePage}
            text={currentText}
            confidence={currentConfidence}
            durationMs={currentDuration}
            isScanning={isScanning}
            onChangeText={handleChangeText}
            onCleanText={() => {
              handleChangeText(cleanOcrText(currentText));
              notify('Spasi dan baris teks dirapikan');
            }}
            onClearText={() => {
              handleChangeText('');
              setStandaloneConfidence(null);
            }}
            onNotify={notify}
          />
        </div>
      </main>

      <footer className="app-footer">
        <p>
          <strong>ScanRingan Studio</strong> • Auto-Crop Perspektif + Penjernih Kertas + OCR + PDF
          Editable • 100% di Browser
        </p>
      </footer>

      <CameraModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onCapture={(file) => void handleAddFiles([file])}
      />

      <HistoryDrawer
        isOpen={isHistoryOpen}
        items={history}
        onClose={() => setIsHistoryOpen(false)}
        onSelect={handleSelectHistory}
        onDelete={handleDeleteHistory}
        onClearAll={handleClearHistory}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
