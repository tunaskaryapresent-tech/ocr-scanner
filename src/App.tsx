import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ScanLine,
  Sun,
  Moon,
  AlertTriangle,
  Camera,
  FolderOpen,
  Layers,
  ImagePlus,
  FileSpreadsheet,
  Sparkles,
} from 'lucide-react';
import { CameraModal } from './components/CameraModal';
import { DocumentStudio } from './components/DocumentStudio';
import { HomeView } from './components/HomeView';
import { OcrSheet } from './components/OcrSheet';
import { PdfConverterSheet } from './components/PdfConverterSheet';
import { ShareSheet } from './components/ShareSheet';
import {
  FULL_QUAD,
  type FilterMode,
  type OcrLanguage,
  type OcrProgress,
  type PdfAnnotation,
  type PreprocessOptions,
  type ScanHistoryItem,
  type ScannedPage,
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

type ScreenMode = 'home' | 'studio';

function makeDefaultTitle(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `CamScan ${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()} ${pad(now.getHours())}.${pad(now.getMinutes())}`;
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadTheme());
  const [screen, setScreen] = useState<ScreenMode>('home');
  const [docTitle, setDocTitle] = useState<string>(() => makeDefaultTitle());
  const [pages, setPages] = useState<ScannedPage[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [language, setLanguage] = useState<OcrLanguage>('ind+eng');

  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraBatchMode, setCameraBatchMode] = useState(false);
  const [isPdfConverterOpen, setIsPdfConverterOpen] = useState(false);
  const [isOcrOpen, setIsOcrOpen] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);

  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [historyOcrText, setHistoryOcrText] = useState('');
  const [historyOcrConfidence, setHistoryOcrConfidence] = useState<number | null>(null);
  const [historyOcrTitle, setHistoryOcrTitle] = useState('');

  const [history, setHistory] = useState<ScanHistoryItem[]>(() => loadHistory());
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const activePage = pages.find((p) => p.id === activePageId) || pages[0] || null;

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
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

  const openCamera = useCallback((batch: boolean) => {
    setCameraBatchMode(batch);
    setIsCameraOpen(true);
  }, []);

  const buildPage = useCallback(
    async (src: string, name: string, fileSize: number, isBlob: boolean): Promise<ScannedPage> => {
      if (isBlob) objectUrlsRef.current.add(src);
      const img = await loadImageFromSource(src);
      const detected = detectDocumentQuad(img, 0);

      const options: PreprocessOptions = {
        filter: 'magic',
        contrast: 0,
        sharpness: 35,
        rotation: 0,
        quad: detected.quad,
      };

      const previewCanvas = renderDocumentCanvas(img, options, 460);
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

  // Fully automatic: auto-crops paper + whitens cleanly and goes STRAIGHT to Studio (no manual crop step!)
  const handleAddFiles = useCallback(
    async (incoming: FileList | File[]) => {
      setErrorBanner(null);
      const files = Array.from(incoming).filter((f) => f.type.startsWith('image/'));
      if (files.length === 0) return;

      try {
        const created: ScannedPage[] = [];
        for (const file of files) {
          const url = URL.createObjectURL(file);
          created.push(await buildPage(url, file.name || 'dokumen.jpg', file.size, true));
        }

        const wasEmpty = pages.length === 0;
        setPages((prev) => [...prev, ...created]);
        const target = created.length > 1 ? created[0] : created[created.length - 1];
        setActivePageId(target.id);
        if (wasEmpty) setDocTitle(makeDefaultTitle());
        setScreen('studio');

        const autoCount = created.filter((p) => p.autoDetected).length;
        if (created.length > 1) {
          notify(`${created.length} halaman selesai di-auto-crop & putih bersih!`);
        } else if (autoCount > 0) {
          notify('Tepi kertas ter-crop otomatis & putih bersih!');
        } else {
          notify('Dokumen siap! Pilih Putih Bersih atau Tanpa Filter.');
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Gagal memuat gambar.');
      }
    },
    [buildPage, notify, pages.length],
  );

  // Global Ctrl+V clipboard paste support
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            const ext = item.type.split('/')[1] || 'png';
            const file = new File([blob], `clipboard-${Date.now()}.${ext}`, { type: item.type });
            void handleAddFiles([file]);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleAddFiles]);

  const handleLoadSample = async () => {
    setErrorBanner(null);
    const dataUrl = createSampleDocumentDataUrl();
    if (!dataUrl) return;
    try {
      const page = await buildPage(dataUrl, 'Nota Kopi Nusantara.jpg', 0, false);
      setPages([page]);
      setActivePageId(page.id);
      setDocTitle('Nota Kopi Nusantara');
      setScreen('studio');
      notify('Kertas miring langsung ter-crop otomatis & putih bersih!');
    } catch {
      setErrorBanner('Gagal membuat contoh dokumen.');
    }
  };

  const handleFilterChange = (filter: FilterMode) => {
    if (!activePage) return;
    const nextOptions: PreprocessOptions = { ...activePage.options, filter };
    const preview = renderDocumentCanvas(activePage.image, nextOptions, 460);
    const thumbnailUrl = createThumbnailDataUrl(preview, 150);
    setPages((prev) =>
      prev.map((p) =>
        p.id === activePage.id ? { ...p, options: nextOptions, thumbnailUrl } : p,
      ),
    );
  };

  const handleRotatePage = () => {
    if (!activePage) return;
    const nextRot = ((activePage.options.rotation + 90) % 360) as 0 | 90 | 180 | 270;
    const detected = detectDocumentQuad(activePage.image, nextRot);
    const nextOptions: PreprocessOptions = {
      ...activePage.options,
      rotation: nextRot,
      quad: detected.quad,
    };
    const preview = renderDocumentCanvas(activePage.image, nextOptions, 460);
    const thumbnailUrl = createThumbnailDataUrl(preview, 150);
    setPages((prev) =>
      prev.map((p) =>
        p.id === activePage.id
          ? { ...p, options: nextOptions, autoDetected: detected.detected, thumbnailUrl }
          : p,
      ),
    );
  };

  const handleToggleAutoCrop = () => {
    if (!activePage) return;
    const currentlyFull =
      !activePage.options.quad ||
      (activePage.options.quad[0].x <= 0.004 &&
        activePage.options.quad[0].y <= 0.004 &&
        activePage.options.quad[2].x >= 0.996 &&
        activePage.options.quad[2].y >= 0.996);

    const nextQuad = currentlyFull
      ? detectDocumentQuad(activePage.image, activePage.options.rotation).quad
      : FULL_QUAD;

    const nextOptions: PreprocessOptions = { ...activePage.options, quad: nextQuad };
    const preview = renderDocumentCanvas(activePage.image, nextOptions, 460);
    const thumbnailUrl = createThumbnailDataUrl(preview, 150);
    setPages((prev) =>
      prev.map((p) =>
        p.id === activePage.id ? { ...p, options: nextOptions, thumbnailUrl } : p,
      ),
    );
    notify(currentlyFull ? 'Auto-Crop kertas aktif' : 'Menampilkan foto penuh');
  };

  const handleAnnotationsChange = (annotations: PdfAnnotation[]) => {
    if (!activePage) return;
    setPages((prev) =>
      prev.map((p) => (p.id === activePage.id ? { ...p, annotations } : p)),
    );
  };

  const handleMovePage = (id: string, dir: -1 | 1) => {
    setPages((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      const targetIdx = idx + dir;
      if (idx < 0 || targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
      return next;
    });
  };

  const handleDeletePage = (id: string) => {
    setPages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target && objectUrlsRef.current.has(target.sourceUrl)) {
        URL.revokeObjectURL(target.sourceUrl);
        objectUrlsRef.current.delete(target.sourceUrl);
      }
      const next = prev.filter((p) => p.id !== id);
      if (next.length === 0) {
        setActivePageId(null);
        setScreen('home');
      } else if (activePageId === id) {
        setActivePageId(next[0].id);
      }
      return next;
    });
  };

  const handleClearDocument = () => {
    pages.forEach((p) => {
      if (objectUrlsRef.current.has(p.sourceUrl)) {
        URL.revokeObjectURL(p.sourceUrl);
        objectUrlsRef.current.delete(p.sourceUrl);
      }
    });
    setPages([]);
    setActivePageId(null);
    setDocTitle(makeDefaultTitle());
    setScreen('home');
  };

  const handleStartOcr = async () => {
    if (!activePage || isScanning) return;
    const targetId = activePage.id;
    setIsScanning(true);
    setProgress({ status: 'Menyiapkan dokumen...', progress: 4 });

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
          fileName: docTitle.trim() || activePage.name,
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
        notify(`OCR selesai (${result.confidence}%)`);
      } else {
        notify('Tidak ada teks terdeteksi. Coba filter Putih Bersih atau Hitam Putih.');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        notify('OCR dibatalkan');
      } else {
        setErrorBanner(
          err instanceof Error
            ? `Gagal membaca teks: ${err.message}`
            : 'Gagal memproses OCR. Pastikan internet aktif saat pertama kali mengunduh bahasa.',
        );
      }
    } finally {
      setIsScanning(false);
      setProgress(null);
    }
  };

  const handleCancelOcr = async () => {
    await cancelActiveOcr();
    setIsScanning(false);
    setProgress(null);
  };

  const handleSelectHistory = (item: ScanHistoryItem) => {
    setHistoryOcrText(item.text);
    setHistoryOcrConfidence(item.confidence);
    setHistoryOcrTitle(item.fileName);
    setIsOcrOpen(true);
  };

  const handleDeleteHistory = (id: string) => {
    setHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveHistory(next);
      return next;
    });
  };

  const isViewingHistoryOcr = screen === 'home' && !activePage;
  const ocrText = isViewingHistoryOcr ? historyOcrText : activePage?.ocrText ?? historyOcrText;
  const ocrConfidence = isViewingHistoryOcr
    ? historyOcrConfidence
    : activePage?.confidence ?? historyOcrConfidence;
  const ocrTitle = isViewingHistoryOcr ? historyOcrTitle || docTitle : docTitle;

  const handleOcrTextChange = (val: string) => {
    if (activePage && screen !== 'home') {
      setPages((prev) =>
        prev.map((p) => (p.id === activePage.id ? { ...p, ocrText: val } : p)),
      );
    } else {
      setHistoryOcrText(val);
    }
  };

  return (
    <div className="cs-app">
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleAddFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {screen === 'home' && (
        <div className="cs-shell-layout">
          {/* Desktop Navigation Rail */}
          <aside className="cs-sidebar" aria-label="Menu utama">
            <div className="cs-sidebar-brand">
              <div className="cs-brand-logo" aria-hidden="true">
                <ScanLine size={20} />
              </div>
              <div>
                <h1 className="cs-brand-name">CamScan Lite</h1>
                <span className="cs-brand-sub">Document Studio</span>
              </div>
            </div>

            <button
              type="button"
              className="cs-btn cs-btn-primary cs-sidebar-cta"
              onClick={() => openCamera(false)}
            >
              <Camera size={17} />
              <span>Scan Baru</span>
            </button>

            <nav className="cs-sidebar-nav">
              <button type="button" className="cs-nav-item active">
                <FolderOpen size={17} />
                <span>Dokumen Saya</span>
                {history.length > 0 && <span className="cs-nav-count">{history.length}</span>}
              </button>
              <button
                type="button"
                className="cs-nav-item"
                onClick={() => openCamera(true)}
              >
                <Layers size={17} />
                <span>Foto Banyak Hal</span>
              </button>
              <button
                type="button"
                className="cs-nav-item"
                onClick={() => galleryInputRef.current?.click()}
              >
                <ImagePlus size={17} />
                <span>Import Foto</span>
              </button>
              <button
                type="button"
                className="cs-nav-item"
                onClick={() => setIsPdfConverterOpen(true)}
              >
                <FileSpreadsheet size={17} />
                <span>PDF → Word / Excel</span>
              </button>
              <button
                type="button"
                className="cs-nav-item"
                onClick={() => void handleLoadSample()}
              >
                <Sparkles size={17} />
                <span>Coba Demo Kertas</span>
              </button>
            </nav>

            <div className="cs-sidebar-foot">
              <button
                type="button"
                className="cs-theme-pill"
                onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              >
                {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
                <span>{theme === 'light' ? 'Mode Gelap' : 'Mode Terang'}</span>
              </button>
            </div>
          </aside>

          <div className="cs-main-column">
            {/* Mobile Compact Topbar */}
            <header className="cs-topbar">
              <div className="cs-topbar-inner">
                <div className="cs-brand">
                  <div className="cs-brand-logo" aria-hidden="true">
                    <ScanLine size={18} />
                  </div>
                  <div>
                    <h1 className="cs-brand-name">CamScan Lite</h1>
                    <span className="cs-brand-sub">Auto-Crop • Putih Bersih • PDF</span>
                  </div>
                </div>

                <button
                  type="button"
                  className="cs-icon-btn"
                  onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                  aria-label={theme === 'light' ? 'Mode gelap' : 'Mode terang'}
                  title={theme === 'light' ? 'Mode Gelap' : 'Mode Terang'}
                >
                  {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
                </button>
              </div>
            </header>

            <main className="cs-container">
              {errorBanner && (
                <div className="cs-error-banner" role="alert">
                  <AlertTriangle size={16} />
                  <span>{errorBanner}</span>
                  <button type="button" onClick={() => setErrorBanner(null)}>
                    ×
                  </button>
                </div>
              )}

              <HomeView
                docTitle={docTitle}
                pages={pages}
                history={history}
                onOpenCamera={openCamera}
                onAddFiles={(files) => void handleAddFiles(files)}
                onOpenPdfConverter={() => setIsPdfConverterOpen(true)}
                onLoadSample={() => void handleLoadSample()}
                onResumeDocument={() => setScreen('studio')}
                onClearDocument={handleClearDocument}
                onSelectHistory={handleSelectHistory}
                onDeleteHistory={handleDeleteHistory}
              />
            </main>
          </div>
        </div>
      )}

      {screen === 'studio' && activePage && (
        <DocumentStudio
          docTitle={docTitle}
          pages={pages}
          activePage={activePage}
          isScanning={isScanning}
          onBackHome={() => setScreen('home')}
          onDocTitleChange={setDocTitle}
          onSelectPage={setActivePageId}
          onMovePage={handleMovePage}
          onDeletePage={handleDeletePage}
          onFilterChange={handleFilterChange}
          onRotatePage={handleRotatePage}
          onToggleAutoCrop={handleToggleAutoCrop}
          onAnnotationsChange={handleAnnotationsChange}
          onOpenCamera={openCamera}
          onAddFiles={(files) => void handleAddFiles(files)}
          onOpenOcr={() => setIsOcrOpen(true)}
          onOpenShare={() => setIsShareOpen(true)}
        />
      )}

      <CameraModal
        isOpen={isCameraOpen}
        initialBatchMode={cameraBatchMode}
        onClose={() => setIsCameraOpen(false)}
        onCaptureBatch={(files) => void handleAddFiles(files)}
        onPickGallery={() => galleryInputRef.current?.click()}
      />

      <PdfConverterSheet
        isOpen={isPdfConverterOpen}
        defaultLanguage={language}
        onClose={() => setIsPdfConverterOpen(false)}
        onNotify={notify}
      />

      <OcrSheet
        isOpen={isOcrOpen}
        docTitle={ocrTitle}
        text={ocrText}
        confidence={ocrConfidence}
        language={language}
        isScanning={isScanning}
        progress={progress}
        canScan={Boolean(activePage && screen !== 'home')}
        onLanguageChange={setLanguage}
        onStartScan={() => void handleStartOcr()}
        onCancelScan={() => void handleCancelOcr()}
        onChangeText={handleOcrTextChange}
        onCleanText={() => {
          handleOcrTextChange(cleanOcrText(ocrText));
          notify('Teks dirapikan');
        }}
        onClose={() => setIsOcrOpen(false)}
        onNotify={notify}
      />

      <ShareSheet
        isOpen={isShareOpen}
        docTitle={docTitle}
        pages={pages}
        activePage={activePage}
        onDocTitleChange={setDocTitle}
        onClose={() => setIsShareOpen(false)}
        onOpenOcr={() => setIsOcrOpen(true)}
        onNotify={notify}
      />

      {toast && (
        <div className="cs-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
