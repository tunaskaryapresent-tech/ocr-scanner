import { useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Brush,
  ChevronLeft,
  ChevronRight,
  Crop,
  Download,
  Eraser,
  Eye,
  FilePenLine,
  ImagePlus,
  Layers,
  Plus,
  RotateCw,
  ScanText,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  ZoomIn,
  ZoomOut,
  WandSparkles,
} from 'lucide-react';
import {
  FILTER_OPTIONS,
  type BrushStroke,
  type DocumentQuad,
  type FilterMode,
  type HandwritingEraserMode,
  type PdfAnnotation,
  type ScannedPage,
} from '../types/ocr';
import { useBackButton } from '../utils/backButton';
import { useFilterPreviews } from '../utils/useFilterPreviews';
import { BrushEraserOverlay } from './BrushEraserOverlay';
import { CropEditorOverlay } from './CropEditorOverlay';
import { PdfAnnotationCanvas, type EditorTool } from './PdfAnnotationCanvas';

interface DocumentStudioProps {
  docTitle: string;
  pages: ScannedPage[];
  activePage: ScannedPage;
  isScanning: boolean;
  isPro: boolean;
  onBackHome: () => void;
  onDocTitleChange: (title: string) => void;
  onSelectPage: (id: string) => void;
  onMovePage: (id: string, dir: -1 | 1) => void;
  onDeletePage: (id: string) => void;
  onFilterChange: (filter: FilterMode) => void;
  onEraserModeChange: (mode: HandwritingEraserMode) => void;
  /** What was brushed away by hand on this page */
  onBrushChange: (strokes: BrushStroke[]) => void;
  onRequirePro: (reason: string) => void;
  onRotatePage: () => void;
  onApplyCropQuad: (quad: DocumentQuad) => void;
  /** Switches the automatic flattening and cleaning of this page off or on */
  onToggleTidy: () => void;
  onAnnotationsChange: (annotations: PdfAnnotation[]) => void;
  onOpenCamera: (batchMode: boolean) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onOpenOcr: () => void;
  onOpenShare: () => void;
}

export const ERASER_PRO_REASON =
  'Hapus Tulisan Tangan & Coretan (Exam Eraser) adalah fitur KlikDo Pro. Bayar via QRIS otomatis mulai Rp 9.900/bln!';

interface BrushChipProps {
  isActive: boolean;
  onClick: () => void;
}

/** Opens the brush for what the automatic eraser left behind */
export function BrushChip({ isActive, onClick }: BrushChipProps) {
  return (
    <button
      type="button"
      className={`kd-eraser-chip kd-brush-chip ${isActive ? 'active' : ''}`}
      onClick={onClick}
      title="Usap sisa coretan dengan kuas"
    >
      <Brush size={13} />
      <span>Kuas</span>
    </button>
  );
}

export function DocumentStudio({
  docTitle,
  pages,
  activePage,
  isScanning,
  isPro,
  onBackHome,
  onDocTitleChange,
  onSelectPage,
  onMovePage,
  onDeletePage,
  onFilterChange,
  onEraserModeChange,
  onBrushChange,
  onRequirePro,
  onRotatePage,
  onApplyCropQuad,
  onToggleTidy,
  onAnnotationsChange,
  onOpenCamera,
  onAddFiles,
  onOpenOcr,
  onOpenShare,
}: DocumentStudioProps) {
  const addFileRef = useRef<HTMLInputElement | null>(null);
  /** Choices shown above the tools on a phone */
  const [openChoices, setOpenChoices] = useState<'filter' | 'eraser' | null>('filter');
  const [isEditingPdf, setIsEditingPdf] = useState(false);
  const [isCropping, setIsCropping] = useState(false);
  useBackButton(isCropping, () => setIsCropping(false));
  const [isBrushing, setIsBrushing] = useState(false);
  useBackButton(isBrushing, () => setIsBrushing(false));
  const isBrushed = Boolean(activePage.options.brush?.length);
  const activeEraser: HandwritingEraserMode = activePage.options.eraserMode ?? 'off';

  const handleSelectEraserMode = (mode: HandwritingEraserMode) => {
    if (mode !== 'off' && !isPro) {
      onRequirePro(ERASER_PRO_REASON);
      return;
    }
    setShowOriginal(false);
    onEraserModeChange(mode);
  };

  const handleOpenBrush = () => {
    if (!isPro) {
      onRequirePro(ERASER_PRO_REASON);
      return;
    }
    setShowOriginal(false);
    setIsBrushing(true);
  };

  // "Bandingkan" belongs to one page: a page that was just added must open with its filter
  useLayoutEffect(() => setShowOriginal(false), [activePage.id]);
  const [editorTool, setEditorTool] = useState<EditorTool>('select');
  const [showOriginal, setShowOriginal] = useState(false);
  const [zoom, setZoom] = useState(1);

  const activeIdx = Math.max(
    0,
    pages.findIndex((p) => p.id === activePage.id),
  );

  const isCropped = Boolean(
    activePage.options.quad &&
      !(
        activePage.options.quad[0].x <= 0.004 &&
        activePage.options.quad[0].y <= 0.004 &&
        activePage.options.quad[2].x >= 0.996 &&
        activePage.options.quad[2].y >= 0.996
      ),
  );

  const filterThumbs = useFilterPreviews(activePage);

  const adjustZoom = (delta: number) => {
    setZoom((z) => Math.max(0.75, Math.min(1.5, Math.round((z + delta) * 100) / 100)));
  };

  return (
    <div className="kd-edit-screen">
      <input
        ref={addFileRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Clean White Header matching KlikDo "Edit" Mockup */}
      <header className="kd-edit-header">
        <button
          type="button"
          className="kd-plain-icon-btn"
          onClick={onBackHome}
          aria-label="Kembali"
        >
          <ArrowLeft size={21} />
        </button>

        <div className="kd-edit-title-col">
          <input
            type="text"
            className="kd-edit-title-input"
            value={docTitle}
            onChange={(e) => onDocTitleChange(e.target.value)}
            aria-label="Nama dokumen"
          />
          <span className="kd-edit-subtitle">
            Hal {activeIdx + 1}/{pages.length} • {isCropped ? 'Auto-Crop' : 'Foto Penuh'}
          </span>
        </div>

        <button
          type="button"
          className="kd-ocr-top-pill"
          onClick={onOpenOcr}
          title="Ekstrak teks (OCR)"
        >
          <ScanText size={15} />
          <span>OCR</span>
        </button>
      </header>

      <div className="kd-edit-body">
        <div className="kd-canvas-col">
          {/* Compact Floating Bar (Compare + Add Page + Zoom) */}
          <div className="kd-stage-bar">
            <button
              type="button"
              className={`kd-mini-pill ${showOriginal ? 'active' : ''}`}
              onClick={() => setShowOriginal((v) => !v)}
            >
              <Eye size={13} />
              <span>{showOriginal ? 'Foto Asli' : 'Bandingkan'}</span>
            </button>

            <button
              type="button"
              className="kd-mini-pill"
              onClick={() => onOpenCamera(true)}
              title="Tambah halaman dari kamera"
            >
              <Plus size={13} />
              <span>Halaman</span>
            </button>

            <button
              type="button"
              className="kd-mini-pill"
              onClick={() => addFileRef.current?.click()}
              title="Impor foto tambahan dari galeri"
              aria-label="Tambah halaman dari galeri"
            >
              <ImagePlus size={13} />
              <span className="kd-wide-only">Galeri</span>
            </button>

            {(activePage.options.mesh || activePage.options.cover) && (
              <button
                type="button"
                className={`kd-mini-pill ${activePage.options.untidied ? '' : 'active'}`}
                aria-label="Rapi otomatis"
                aria-pressed={!activePage.options.untidied}
                onClick={() => {
                  setShowOriginal(false);
                  onToggleTidy();
                }}
                title="Ratakan lipatan dan hapus tangan atau benda di atas kertas"
              >
                <WandSparkles size={13} />
                <span>Rapi</span>
              </button>
            )}

            <div className="kd-zoom-pill">
              <button
                type="button"
                onClick={() => adjustZoom(-0.25)}
                disabled={zoom <= 0.75}
                aria-label="Perkecil"
              >
                <ZoomOut size={13} />
              </button>
              <button type="button" className="kd-zoom-num kd-wide-only" onClick={() => setZoom(1)}>
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => adjustZoom(0.25)}
                disabled={zoom >= 1.5}
                aria-label="Perbesar"
              >
                <ZoomIn size={13} />
              </button>
            </div>
          </div>

          <div className="kd-canvas-stage">
            <PdfAnnotationCanvas
              page={activePage}
              isScanning={isScanning}
              showToolbar={isEditingPdf && !showOriginal}
              showOriginal={showOriginal}
              zoom={zoom}
              activeTool={editorTool}
              onToolChange={setEditorTool}
              onAnnotationsChange={onAnnotationsChange}
            />
          </div>

          {/* Multi-Page Filmstrip */}
          {pages.length > 1 && (
            <div className="kd-filmstrip-wrap">
              <button
                type="button"
                className="kd-plain-icon-btn kd-sm-btn"
                onClick={() => onMovePage(activePage.id, -1)}
                disabled={activeIdx === 0}
                aria-label="Geser kiri"
              >
                <ChevronLeft size={16} />
              </button>

              <div className="kd-filmstrip">
                {pages.map((p, idx) => (
                  <div
                    key={p.id}
                    className={`kd-film-item ${p.id === activePage.id ? 'active' : ''}`}
                  >
                    <button
                      type="button"
                      className="kd-film-btn"
                      onClick={() => {
                        setShowOriginal(false);
                        onSelectPage(p.id);
                      }}
                    >
                      {p.thumbnailUrl ? <img src={p.thumbnailUrl} alt="" /> : <span>{idx + 1}</span>}
                      <span className="kd-film-num">{idx + 1}</span>
                    </button>
                    <button
                      type="button"
                      className="kd-film-del"
                      onClick={() => onDeletePage(p.id)}
                      aria-label={`Hapus halaman ${idx + 1}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                className="kd-plain-icon-btn kd-sm-btn"
                onClick={() => onMovePage(activePage.id, 1)}
                disabled={activeIdx === pages.length - 1}
                aria-label="Geser kanan"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>

        {/* Desktop Right Inspector */}
        <aside className="kd-edit-inspector">
          <div className="kd-insp-block">
            <div className="kd-insp-label">
              <Sparkles size={14} />
              <span>Filter Kertas</span>
            </div>
            <div className="kd-filter-grid">
              {FILTER_OPTIONS.map((f) => {
                const active = activePage.options.filter === f.value;
                return (
                  <button
                    key={f.value}
                    type="button"
                    className={`kd-filter-thumb ${active ? 'active' : ''}`}
                    onClick={() => {
                      setShowOriginal(false);
                      onFilterChange(f.value);
                    }}
                    title={f.desc}
                  >
                    <div className="kd-filter-thumb-img">
                      {filterThumbs[f.value] && <img src={filterThumbs[f.value]} alt={f.label} />}
                    </div>
                    <span>{f.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="kd-insp-block">
            <div className="kd-insp-label">
              <SlidersHorizontal size={14} />
              <span>Alat Edit</span>
            </div>
            <div className="kd-insp-tools">
              <button
                type="button"
                className={`kd-insp-tool ${isCropped ? 'active' : ''}`}
                onClick={() => {
                  setShowOriginal(false);
                  setIsCropping(true);
                }}
              >
                <Crop size={17} />
                <span>Edit Crop</span>
              </button>
              <button
                type="button"
                className="kd-insp-tool"
                onClick={() => {
                  setShowOriginal(false);
                  onRotatePage();
                }}
              >
                <RotateCw size={17} />
                <span>Rotate 90°</span>
              </button>
              <button
                type="button"
                className={`kd-insp-tool ${isEditingPdf ? 'active' : ''}`}
                onClick={() => {
                  setShowOriginal(false);
                  setIsEditingPdf((v) => !v);
                }}
              >
                <FilePenLine size={17} />
                <span>{isEditingPdf ? 'Tutup Edit' : 'Edit PDF / TTD'}</span>
              </button>
              <button type="button" className="kd-insp-tool" onClick={onOpenOcr}>
                <ScanText size={17} />
                <span>OCR Teks</span>
              </button>
              <button type="button" className="kd-insp-tool" onClick={() => onOpenCamera(true)}>
                <Layers size={17} />
                <span>+ Banyak Hal</span>
              </button>
              <button
                type="button"
                className="kd-insp-tool"
                onClick={() => addFileRef.current?.click()}
              >
                <ImagePlus size={17} />
                <span>+ Galeri</span>
              </button>
            </div>
          </div>

          <div className="kd-insp-block">
            <div className="kd-insp-label">
              <Eraser size={14} />
              <span>Hapus Coretan (Exam Eraser)</span>
              {!isPro && <em className="kd-mini-pro-tag">PRO</em>}
            </div>
            <div className="kd-eraser-bar desktop">
              {(
                [
                  ['off', 'Normal'],
                  ['color_pen', 'Pulpen warna'],
                  ['all_marks', 'Semua coretan'],
                ] as [HandwritingEraserMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={`kd-eraser-chip ${activeEraser === mode ? 'active' : ''}`}
                  onClick={() => handleSelectEraserMode(mode)}
                >
                  {label}
                </button>
              ))}
              <BrushChip isActive={isBrushed} onClick={handleOpenBrush} />
            </div>
          </div>

          <div className="kd-insp-footer">
            <button type="button" className="kd-save-primary-btn" onClick={onOpenShare}>
              <Download size={17} />
              <span>Simpan</span>
            </button>
          </div>
        </aside>
      </div>

      {/* Mobile Bottom White Control Panel (Exact match to KlikDo "Edit" mockup!) */}
      <div className="kd-edit-bottom-panel">
        {openChoices === 'eraser' && isPro && (
          <div className="kd-eraser-bar" role="radiogroup" aria-label="Mode Hapus Coretan">
            {(
              [
                ['off', 'Normal'],
                ['color_pen', 'Pulpen Warna'],
                ['all_marks', 'Semua Coretan'],
              ] as [HandwritingEraserMode, string][]
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={activeEraser === mode}
                className={`kd-eraser-chip ${activeEraser === mode ? 'active' : ''}`}
                onClick={() => handleSelectEraserMode(mode)}
              >
                {label}
              </button>
            ))}
            <BrushChip isActive={isBrushed} onClick={handleOpenBrush} />
          </div>
        )}

        {openChoices === 'filter' && (
          <div className="kd-mobile-filters" role="radiogroup" aria-label="Pilih filter">
            {FILTER_OPTIONS.map((f) => {
              const active = activePage.options.filter === f.value;
              return (
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`kd-filter-thumb compact ${active ? 'active' : ''}`}
                  onClick={() => {
                    setShowOriginal(false);
                    onFilterChange(f.value);
                  }}
                >
                  <div className="kd-filter-thumb-img">
                    {filterThumbs[f.value] && <img src={filterThumbs[f.value]} alt={f.label} />}
                  </div>
                  <span>{f.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Crop | Filter | Coretan | Rotate | Edit PDF | Hapus */}
        <div className="kd-edit-tool-row">
          <button
            type="button"
            className={`kd-edit-tool-btn ${isCropped ? 'active' : ''}`}
            onClick={() => {
              setShowOriginal(false);
              setIsCropping(true);
            }}
          >
            <Crop size={20} />
            <span>Crop</span>
          </button>

          <button
            type="button"
            className={`kd-edit-tool-btn ${openChoices === 'filter' ? 'active' : ''}`}
            onClick={() => setOpenChoices((v) => (v === 'filter' ? null : 'filter'))}
          >
            <Sparkles size={20} />
            <span>Filter</span>
          </button>

          <button
            type="button"
            className={`kd-edit-tool-btn ${openChoices === 'eraser' ? 'active' : ''}`}
            aria-label="Hapus Coretan"
            onClick={() => {
              if (!isPro) {
                onRequirePro(ERASER_PRO_REASON);
                return;
              }
              setOpenChoices((v) => (v === 'eraser' ? null : 'eraser'));
            }}
          >
            <Eraser size={20} />
            <span>Coretan</span>
            {!isPro && <em className="kd-mini-pro-tag">PRO</em>}
          </button>

          <button
            type="button"
            className="kd-edit-tool-btn"
            onClick={() => {
              setShowOriginal(false);
              onRotatePage();
            }}
          >
            <RotateCw size={20} />
            <span>Rotate</span>
          </button>

          <button
            type="button"
            className={`kd-edit-tool-btn ${isEditingPdf ? 'active' : ''}`}
            onClick={() => {
              setShowOriginal(false);
              setIsEditingPdf((v) => !v);
            }}
          >
            <FilePenLine size={20} />
            <span>Edit PDF</span>
          </button>

          <button
            type="button"
            className="kd-edit-tool-btn danger"
            onClick={() => onDeletePage(activePage.id)}
          >
            <Trash2 size={20} />
            <span>Hapus</span>
          </button>
        </div>

        {/* Full-Width Electric-Blue Simpan Button (Exact match to KlikDo mockup!) */}
        <button type="button" className="kd-save-primary-btn" onClick={onOpenShare}>
          <Download size={18} />
          <span>Simpan</span>
        </button>
      </div>

      {isBrushing && (
        <BrushEraserOverlay
          page={activePage}
          onCancel={() => setIsBrushing(false)}
          onApply={(strokes) => {
            onBrushChange(strokes);
            setIsBrushing(false);
          }}
        />
      )}

      {isCropping && (
        <CropEditorOverlay
          page={activePage}
          onCancel={() => setIsCropping(false)}
          onApply={(nextQuad) => {
            onApplyCropQuad(nextQuad);
            setIsCropping(false);
          }}
        />
      )}
    </div>
  );
}
