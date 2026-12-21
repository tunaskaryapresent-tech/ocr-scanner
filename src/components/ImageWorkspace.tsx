import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import {
  Upload,
  Camera,
  RotateCcw,
  RotateCw,
  Crop,
  Sliders,
  Trash2,
  ScanText,
  Square,
  Sparkles,
  Plus,
  CheckCircle2,
} from 'lucide-react';
import {
  FILTER_OPTIONS,
  FULL_QUAD,
  LANGUAGE_OPTIONS,
  type DocumentQuad,
  type OcrLanguage,
  type OcrProgress,
  type PdfAnnotation,
  type PreprocessOptions,
  type ScannedPage,
} from '../types/ocr';
import { detectDocumentQuad, formatBytes } from '../utils/documentScanner';
import { PdfAnnotationCanvas, type EditorTool } from './PdfAnnotationCanvas';
import { QuadCropOverlay } from './QuadCropOverlay';

interface ImageWorkspaceProps {
  pages: ScannedPage[];
  activePage: ScannedPage | null;
  language: OcrLanguage;
  isScanning: boolean;
  progress: OcrProgress | null;
  onSelectPage: (id: string) => void;
  onDeletePage: (id: string) => void;
  onOptionsChange: (next: PreprocessOptions) => void;
  onAnnotationsChange: (annotations: PdfAnnotation[]) => void;
  onLanguageChange: (lang: OcrLanguage) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onOpenCamera: () => void;
  onLoadSample: () => void;
  onStartScan: () => void;
  onCancelScan: () => void;
}

export function ImageWorkspace({
  pages,
  activePage,
  language,
  isScanning,
  progress,
  onSelectPage,
  onDeletePage,
  onOptionsChange,
  onAnnotationsChange,
  onLanguageChange,
  onAddFiles,
  onOpenCamera,
  onLoadSample,
  onStartScan,
  onCancelScan,
}: ImageWorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isCropMode, setIsCropMode] = useState(false);
  const [editorTool, setEditorTool] = useState<EditorTool>('select');

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const files = Array.from(e.dataTransfer.files || []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length > 0) {
      setIsCropMode(false);
      onAddFiles(files);
    }
  };

  const handleRotate = (delta: 90 | -90) => {
    if (!activePage) return;
    const nextRot = ((activePage.options.rotation + delta + 360) % 360) as 0 | 90 | 180 | 270;
    const detected = detectDocumentQuad(activePage.image, nextRot);
    onOptionsChange({
      ...activePage.options,
      rotation: nextRot,
      quad: detected.quad,
    });
  };

  const handleApplyQuad = (quad: DocumentQuad) => {
    if (!activePage) return;
    onOptionsChange({ ...activePage.options, quad });
    setIsCropMode(false);
  };

  return (
    <section className="panel workspace-panel">
      <div className="panel-header">
        <div>
          <div className="title-with-badge">
            <h2 className="panel-title">Studio Scan & Auto-Crop</h2>
            {activePage?.autoDetected && (
              <span className="status-pill-auto" title="Tepi kertas terdeteksi & diratakan otomatis">
                <CheckCircle2 size={12} />
                <span>Auto-Crop Kertas</span>
              </span>
            )}
          </div>
          <p className="panel-subtitle">
            {activePage
              ? `${activePage.name}${activePage.fileSize > 0 ? ` • ${formatBytes(activePage.fileSize)}` : ''} • ${activePage.image.naturalWidth}×${activePage.image.naturalHeight}px`
              : 'Foto kertas otomatis di-crop lurus & dijernihkan seperti mesin scanner'}
          </p>
        </div>

        {activePage && (
          <div className="header-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenCamera}
              disabled={isScanning}
              title="Tambah halaman dari kamera"
            >
              <Camera size={14} />
              <span>Foto</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={isScanning}
              title="Tambah halaman gambar"
            >
              <Plus size={14} />
              <span>Tambah</span>
            </button>
          </div>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            setIsCropMode(false);
            onAddFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {!activePage ? (
        <div
          className={`dropzone ${isDraggingFile ? 'dropzone-active' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={handleDrop}
        >
          <div className="dropzone-glow" aria-hidden="true" />
          <div className="dropzone-icon">
            <Camera size={28} />
          </div>
          <h3>Foto atau Unggah Dokumen Kertas</h3>
          <p className="dropzone-hint">
            Kertas otomatis terdeteksi, diratakan perspektifnya, dan dijernihkan. Mendukung banyak
            halaman sekaligus atau tekan <kbd>Ctrl</kbd> + <kbd>V</kbd>.
          </p>

          <div className="dropzone-buttons">
            <button type="button" className="btn btn-primary btn-lg" onClick={onOpenCamera}>
              <Camera size={17} />
              <span>Foto Dokumen (Auto-Crop)</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-lg"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={17} />
              <span>Pilih Gambar</span>
            </button>
          </div>

          <button type="button" className="sample-link-btn" onClick={onLoadSample}>
            <Sparkles size={14} />
            <span>Coba contoh foto kertas miring di meja</span>
          </button>

          <div className="feature-chips">
            <span>Auto-Crop 4 Sudut</span>
            <span>Hapus Bayangan Kertas</span>
            <span>Ekspor JPG & PDF Editable</span>
          </div>
        </div>
      ) : (
        <>
          {pages.length > 1 && (
            <div className="page-strip" aria-label="Daftar halaman dokumen">
              {pages.map((p, idx) => (
                <div
                  key={p.id}
                  className={`page-thumb-card ${p.id === activePage.id ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    className="page-thumb-btn"
                    onClick={() => {
                      setIsCropMode(false);
                      onSelectPage(p.id);
                    }}
                  >
                    {p.thumbnailUrl ? (
                      <img src={p.thumbnailUrl} alt={`Halaman ${idx + 1}`} />
                    ) : (
                      <span className="page-thumb-placeholder">{idx + 1}</span>
                    )}
                    <span className="page-num-pill">Hal {idx + 1}</span>
                  </button>
                  <button
                    type="button"
                    className="page-remove-btn"
                    onClick={() => onDeletePage(p.id)}
                    disabled={isScanning}
                    aria-label={`Hapus halaman ${idx + 1}`}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {isCropMode ? (
            <QuadCropOverlay
              image={activePage.image}
              rotation={activePage.options.rotation}
              initialQuad={activePage.options.quad || FULL_QUAD}
              onAutoDetect={() => detectDocumentQuad(activePage.image, activePage.options.rotation).quad}
              onApply={handleApplyQuad}
              onCancel={() => setIsCropMode(false)}
            />
          ) : (
            <PdfAnnotationCanvas
              page={activePage}
              isScanning={isScanning}
              activeTool={editorTool}
              onToolChange={setEditorTool}
              onAnnotationsChange={onAnnotationsChange}
            />
          )}

          <div className="preprocess-bar">
            <div className="preprocess-group">
              <div className="preprocess-label-row">
                <span className="control-label">Penjernihan Kertas</span>
                <div className="tool-btn-group">
                  <button
                    type="button"
                    className={`btn btn-sm ${isCropMode ? 'btn-accent' : 'btn-secondary'}`}
                    onClick={() => setIsCropMode((v) => !v)}
                    disabled={isScanning}
                    title="Sesuaikan 4 titik sudut kertas"
                  >
                    <Crop size={14} />
                    <span>{isCropMode ? 'Tutup Crop' : 'Atur 4 Sudut'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleRotate(-90)}
                    disabled={isScanning}
                    title="Putar kiri 90°"
                  >
                    <RotateCcw size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleRotate(90)}
                    disabled={isScanning}
                    title="Putar kanan 90°"
                  >
                    <RotateCw size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm danger-hover"
                    onClick={() => {
                      setIsCropMode(false);
                      onDeletePage(activePage.id);
                    }}
                    disabled={isScanning}
                    title="Hapus halaman ini"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              <div className="pill-row">
                {FILTER_OPTIONS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    className={`pill-btn ${activePage.options.filter === f.value ? 'active' : ''}`}
                    onClick={() =>
                      onOptionsChange({ ...activePage.options, filter: f.value })
                    }
                    disabled={isScanning}
                    title={f.desc}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="sliders-grid">
              <label className="contrast-control">
                <span className="control-label inline-label">
                  <Sliders size={12} />
                  Kontras ({activePage.options.contrast > 0 ? `+${activePage.options.contrast}` : activePage.options.contrast})
                </span>
                <input
                  type="range"
                  min={-30}
                  max={60}
                  step={5}
                  value={activePage.options.contrast}
                  disabled={isScanning}
                  onChange={(e) =>
                    onOptionsChange({ ...activePage.options, contrast: Number(e.target.value) })
                  }
                />
              </label>

              <label className="contrast-control">
                <span className="control-label inline-label">
                  <Sparkles size={12} />
                  Ketajaman ({activePage.options.sharpness}%)
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={10}
                  value={activePage.options.sharpness}
                  disabled={isScanning}
                  onChange={(e) =>
                    onOptionsChange({ ...activePage.options, sharpness: Number(e.target.value) })
                  }
                />
              </label>
            </div>
          </div>

          <div className="scan-action-bar">
            <label className="lang-select-wrap">
              <span className="control-label">Bahasa OCR</span>
              <select
                className="select-input"
                value={language}
                disabled={isScanning}
                onChange={(e) => onLanguageChange(e.target.value as OcrLanguage)}
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {isScanning ? (
              <button type="button" className="btn btn-danger scan-cta" onClick={onCancelScan}>
                <Square size={15} />
                <span>Batalkan OCR</span>
              </button>
            ) : (
              <button type="button" className="btn btn-primary scan-cta" onClick={onStartScan}>
                <ScanText size={17} />
                <span>Ekstrak Teks (OCR)</span>
              </button>
            )}
          </div>

          {isScanning && progress && (
            <div className="progress-box" role="status" aria-live="polite">
              <div className="progress-meta">
                <span>{progress.status}</span>
                <strong>{progress.progress}%</strong>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${progress.progress}%` }} />
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
