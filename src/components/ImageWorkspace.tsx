import { useEffect, useRef, useState } from 'react';
import type { DragEvent, PointerEvent } from 'react';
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
  Check,
  X,
} from 'lucide-react';
import {
  FILTER_OPTIONS,
  LANGUAGE_OPTIONS,
  type CropRect,
  type OcrLanguage,
  type OcrProgress,
  type PreprocessOptions,
} from '../types/ocr';
import { formatBytes, renderPreprocessedCanvas } from '../utils/imagePreprocess';

interface ImageWorkspaceProps {
  imageElement: HTMLImageElement | null;
  fileName: string;
  fileSize: number;
  options: PreprocessOptions;
  language: OcrLanguage;
  isScanning: boolean;
  progress: OcrProgress | null;
  onOptionsChange: (next: PreprocessOptions) => void;
  onLanguageChange: (lang: OcrLanguage) => void;
  onFileSelect: (file: File) => void;
  onOpenCamera: () => void;
  onLoadSample: () => void;
  onClearImage: () => void;
  onStartScan: () => void;
  onCancelScan: () => void;
}

export function ImageWorkspace({
  imageElement,
  fileName,
  fileSize,
  options,
  language,
  isScanning,
  progress,
  onOptionsChange,
  onLanguageChange,
  onFileSelect,
  onOpenCamera,
  onLoadSample,
  onClearImage,
  onStartScan,
  onCancelScan,
}: ImageWorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);

  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isCropMode, setIsCropMode] = useState(false);
  const [draftCrop, setDraftCrop] = useState<CropRect | null>(null);
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null);

  // Redraw live preprocessed preview whenever image or preprocessing options change
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!imageElement || !canvas) return;

    const previewOptions: PreprocessOptions = isCropMode
      ? { ...options, crop: null }
      : options;

    try {
      const rendered = renderPreprocessedCanvas(imageElement, previewOptions, 1400);
      canvas.width = rendered.width;
      canvas.height = rendered.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(rendered, 0, 0);
      }
    } catch {
      // Canvas rendering errors are surfaced during scan
    }
  }, [imageElement, options, isCropMode]);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      setIsCropMode(false);
      onFileSelect(file);
    }
  };

  const handleRotate = (delta: 90 | -90) => {
    const next = ((options.rotation + delta + 360) % 360) as 0 | 90 | 180 | 270;
    onOptionsChange({ ...options, rotation: next, crop: null });
    setDraftCrop(null);
  };

  const getRelativePoint = (e: PointerEvent<HTMLDivElement>) => {
    const stage = cropStageRef.current;
    if (!stage) return { x: 0, y: 0 };
    const rect = stage.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handleCropPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!isCropMode) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelativePoint(e);
    setDragOrigin(pt);
    setDraftCrop({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handleCropPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!isCropMode || !dragOrigin) return;
    const pt = getRelativePoint(e);
    setDraftCrop({
      x: Math.min(dragOrigin.x, pt.x),
      y: Math.min(dragOrigin.y, pt.y),
      width: Math.abs(pt.x - dragOrigin.x),
      height: Math.abs(pt.y - dragOrigin.y),
    });
  };

  const handleCropPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!isCropMode || !dragOrigin) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    setDragOrigin(null);
  };

  const applyCrop = () => {
    if (draftCrop && draftCrop.width > 0.03 && draftCrop.height > 0.03) {
      onOptionsChange({ ...options, crop: draftCrop });
    }
    setIsCropMode(false);
  };

  const enterCropMode = () => {
    setDraftCrop(options.crop);
    setIsCropMode(true);
  };

  return (
    <section className="panel workspace-panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Sumber Gambar</h2>
          <p className="panel-subtitle">
            {imageElement
              ? `${fileName}${fileSize > 0 ? ` • ${formatBytes(fileSize)}` : ''} • ${imageElement.naturalWidth}×${imageElement.naturalHeight}px`
              : 'Unggah foto dokumen, struk, screenshot, atau gunakan kamera'}
          </p>
        </div>

        {imageElement && (
          <div className="header-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={isScanning}
              title="Ganti gambar"
            >
              <Upload size={15} />
              <span>Ganti</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm danger-hover"
              onClick={() => {
                setIsCropMode(false);
                setDraftCrop(null);
                onClearImage();
              }}
              disabled={isScanning}
              title="Hapus gambar"
            >
              <Trash2 size={15} />
            </button>
          </div>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            setIsCropMode(false);
            onFileSelect(file);
          }
          e.target.value = '';
        }}
      />

      {!imageElement ? (
        <div
          className={`dropzone ${isDraggingFile ? 'dropzone-active' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={handleDrop}
        >
          <div className="dropzone-icon">
            <Upload size={28} />
          </div>
          <h3>Tarik & lepas gambar di sini</h3>
          <p className="dropzone-hint">
            Format JPG, PNG, WebP, BMP • atau tekan <kbd>Ctrl</kbd> + <kbd>V</kbd> untuk tempel
            screenshot
          </p>

          <div className="dropzone-buttons">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={16} />
              <span>Pilih File</span>
            </button>

            <button type="button" className="btn btn-secondary" onClick={onOpenCamera}>
              <Camera size={16} />
              <span>Buka Kamera</span>
            </button>

            <button type="button" className="btn btn-ghost" onClick={onLoadSample}>
              <Sparkles size={16} />
              <span>Coba Contoh</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="preview-stage-wrapper">
            <div
              ref={cropStageRef}
              className={`preview-stage ${isCropMode ? 'crop-active' : ''}`}
              onPointerDown={handleCropPointerDown}
              onPointerMove={handleCropPointerMove}
              onPointerUp={handleCropPointerUp}
            >
              <canvas ref={previewCanvasRef} className="preview-canvas" />

              {isCropMode && draftCrop && draftCrop.width > 0.005 && draftCrop.height > 0.005 && (
                <div
                  className="crop-box"
                  style={{
                    left: `${draftCrop.x * 100}%`,
                    top: `${draftCrop.y * 100}%`,
                    width: `${draftCrop.width * 100}%`,
                    height: `${draftCrop.height * 100}%`,
                  }}
                />
              )}

              {isScanning && <div className="scan-beam" aria-hidden="true" />}
            </div>

            {isCropMode && (
              <div className="crop-banner">
                <span>Seret pada gambar untuk memilih area teks yang ingin di-scan</span>
                <div className="crop-banner-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={applyCrop}
                    disabled={!draftCrop || draftCrop.width < 0.03 || draftCrop.height < 0.03}
                  >
                    <Check size={14} />
                    <span>Terapkan</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setIsCropMode(false)}
                  >
                    <X size={14} />
                    <span>Batal</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="preprocess-bar">
            <div className="preprocess-group">
              <span className="control-label">Filter Scan</span>
              <div className="pill-row">
                {FILTER_OPTIONS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    className={`pill-btn ${options.filter === f.value ? 'active' : ''}`}
                    onClick={() => onOptionsChange({ ...options, filter: f.value })}
                    disabled={isScanning}
                    title={f.desc}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="preprocess-row">
              <label className="contrast-control">
                <span className="control-label inline-label">
                  <Sliders size={13} />
                  Kontras ({options.contrast > 0 ? `+${options.contrast}` : options.contrast})
                </span>
                <input
                  type="range"
                  min={-40}
                  max={70}
                  step={5}
                  value={options.contrast}
                  disabled={isScanning}
                  onChange={(e) =>
                    onOptionsChange({ ...options, contrast: Number(e.target.value) })
                  }
                />
              </label>

              <div className="tool-btn-group">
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
                  className={`btn btn-sm ${isCropMode || options.crop ? 'btn-accent' : 'btn-secondary'}`}
                  onClick={enterCropMode}
                  disabled={isScanning}
                  title="Pilih sebagian area gambar"
                >
                  <Crop size={14} />
                  <span>{options.crop ? 'Area Aktif' : 'Crop'}</span>
                </button>
                {options.crop && !isCropMode && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onOptionsChange({ ...options, crop: null })}
                    disabled={isScanning}
                    title="Reset area crop"
                  >
                    Reset
                  </button>
                )}
              </div>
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
                <span>Batalkan</span>
              </button>
            ) : (
              <button type="button" className="btn btn-primary scan-cta" onClick={onStartScan}>
                <ScanText size={18} />
                <span>Scan Teks Sekarang</span>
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
