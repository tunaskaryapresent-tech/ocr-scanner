import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FilePenLine,
  ImagePlus,
  Layers,
  Maximize2,
  Plus,
  RotateCw,
  ScanText,
  Share2,
  Sparkles,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  FILTER_OPTIONS,
  type FilterMode,
  type PdfAnnotation,
  type ScannedPage,
} from '../types/ocr';
import { generateFilterPreviews } from '../utils/documentScanner';
import { PdfAnnotationCanvas, type EditorTool } from './PdfAnnotationCanvas';

interface DocumentStudioProps {
  docTitle: string;
  pages: ScannedPage[];
  activePage: ScannedPage;
  isScanning: boolean;
  onBackHome: () => void;
  onDocTitleChange: (title: string) => void;
  onSelectPage: (id: string) => void;
  onMovePage: (id: string, dir: -1 | 1) => void;
  onDeletePage: (id: string) => void;
  onFilterChange: (filter: FilterMode) => void;
  onRotatePage: () => void;
  onToggleAutoCrop: () => void;
  onAnnotationsChange: (annotations: PdfAnnotation[]) => void;
  onOpenCamera: (batchMode: boolean) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onOpenOcr: () => void;
  onOpenShare: () => void;
}

export function DocumentStudio({
  docTitle,
  pages,
  activePage,
  isScanning,
  onBackHome,
  onDocTitleChange,
  onSelectPage,
  onMovePage,
  onDeletePage,
  onFilterChange,
  onRotatePage,
  onToggleAutoCrop,
  onAnnotationsChange,
  onOpenCamera,
  onAddFiles,
  onOpenOcr,
  onOpenShare,
}: DocumentStudioProps) {
  const addFileRef = useRef<HTMLInputElement | null>(null);
  const [isEditingPdf, setIsEditingPdf] = useState(false);
  const [editorTool, setEditorTool] = useState<EditorTool>('select');
  const [showAddMenu, setShowAddMenu] = useState(false);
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

  // Real miniature visual filter thumbnails for the active page
  const filterThumbs = useMemo(
    () => generateFilterPreviews(activePage.image, activePage.options),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activePage.id, activePage.options.quad, activePage.options.rotation],
  );

  const adjustZoom = (delta: number) => {
    setZoom((z) => Math.max(0.75, Math.min(1.5, Math.round((z + delta) * 100) / 100)));
  };

  return (
    <div className="cs-studio">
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

      {/* Top Studio Header */}
      <header className="cs-studio-header">
        <div className="cs-studio-header-left">
          <button
            type="button"
            className="cs-icon-btn"
            onClick={onBackHome}
            aria-label="Kembali ke beranda"
            title="Dokumen Saya"
          >
            <ArrowLeft size={19} />
          </button>

          <div className="cs-title-edit-wrap">
            <input
              type="text"
              className="cs-title-input"
              value={docTitle}
              onChange={(e) => onDocTitleChange(e.target.value)}
              aria-label="Nama dokumen"
            />
            <span className="cs-page-counter">
              Hal {activeIdx + 1}/{pages.length}
              {isCropped ? ' • Auto-Crop' : ' • Penuh'}
            </span>
          </div>
        </div>

        <div className="cs-studio-header-right">
          <button
            type="button"
            className="cs-btn cs-btn-secondary cs-btn-sm cs-desktop-only"
            onClick={onOpenOcr}
          >
            <ScanText size={15} />
            <span>Ekstrak OCR</span>
          </button>
          <button type="button" className="cs-pdf-pill-btn" onClick={onOpenShare}>
            <Download size={14} />
            <span>Simpan</span>
          </button>
        </div>
      </header>

      {/* Adaptive Studio Body: Canvas Left + Inspector Rail Right (Desktop) */}
      <div className="cs-studio-body">
        <div className="cs-canvas-column">
          {/* Compact Floating Pill Bar (Auto-Crop Toggle + Compare + Zoom) */}
          <div className="cs-stage-floating-bar">
            <button
              type="button"
              className={`cs-float-pill ${isCropped ? 'active' : ''}`}
              onClick={() => {
                setShowOriginal(false);
                onToggleAutoCrop();
              }}
              title="Beralih antara Auto-Crop kertas otomatis dan foto penuh"
            >
              {isCropped ? <Sparkles size={13} /> : <Maximize2 size={13} />}
              <span>{isCropped ? 'Auto-Crop' : 'Foto Penuh'}</span>
            </button>

            <button
              type="button"
              className={`cs-float-pill ${showOriginal ? 'active' : ''}`}
              onClick={() => setShowOriginal((v) => !v)}
              title="Bandingkan foto mentah asli dengan hasil scan"
            >
              <Eye size={13} />
              <span>{showOriginal ? 'Foto Asli' : 'Bandingkan'}</span>
            </button>

            <div className="cs-zoom-group" aria-label="Zoom pratinjau">
              <button
                type="button"
                className="cs-float-icon"
                onClick={() => adjustZoom(-0.25)}
                disabled={zoom <= 0.75}
                aria-label="Perkecil"
              >
                <ZoomOut size={13} />
              </button>
              <button
                type="button"
                className="cs-zoom-val"
                onClick={() => setZoom(1)}
                title="Reset zoom 100%"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="cs-float-icon"
                onClick={() => adjustZoom(0.25)}
                disabled={zoom >= 1.5}
                aria-label="Perbesar"
              >
                <ZoomIn size={13} />
              </button>
            </div>
          </div>

          <div className="cs-studio-stage">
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

          {/* Multi-Page Filmstrip with Quick Reorder */}
          {pages.length > 1 && (
            <div className="cs-filmstrip-wrap">
              <button
                type="button"
                className="cs-icon-btn cs-icon-sm"
                onClick={() => onMovePage(activePage.id, -1)}
                disabled={activeIdx === 0}
                title="Geser halaman ke kiri"
                aria-label="Geser halaman ke kiri"
              >
                <ChevronLeft size={16} />
              </button>

              <div className="cs-filmstrip" aria-label="Halaman dokumen">
                {pages.map((p, idx) => (
                  <div
                    key={p.id}
                    className={`cs-film-item ${p.id === activePage.id ? 'active' : ''}`}
                  >
                    <button
                      type="button"
                      className="cs-film-btn"
                      onClick={() => {
                        setShowOriginal(false);
                        onSelectPage(p.id);
                      }}
                    >
                      {p.thumbnailUrl ? (
                        <img src={p.thumbnailUrl} alt={`Halaman ${idx + 1}`} />
                      ) : (
                        <span>{idx + 1}</span>
                      )}
                      <span className="cs-film-num">{idx + 1}</span>
                    </button>
                    <button
                      type="button"
                      className="cs-film-del"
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
                className="cs-icon-btn cs-icon-sm"
                onClick={() => onMovePage(activePage.id, 1)}
                disabled={activeIdx === pages.length - 1}
                title="Geser halaman ke kanan"
                aria-label="Geser halaman ke kanan"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>

        {/* Desktop Right Inspector Rail */}
        <aside className="cs-studio-inspector" aria-label="Kontrol dokumen">
          <div className="cs-inspector-section">
            <div className="cs-inspector-head">
              <Sparkles size={14} />
              <span>Filter Kertas</span>
            </div>

            <div className="cs-filter-thumb-grid" role="radiogroup" aria-label="Filter penjernih">
              {FILTER_OPTIONS.map((f) => {
                const active = activePage.options.filter === f.value;
                return (
                  <button
                    key={f.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`cs-thumb-filter-card ${active ? 'active' : ''}`}
                    onClick={() => {
                      setShowOriginal(false);
                      onFilterChange(f.value);
                    }}
                    title={f.desc}
                  >
                    <div className="cs-thumb-filter-img">
                      {filterThumbs[f.value] ? (
                        <img src={filterThumbs[f.value]} alt={f.label} />
                      ) : null}
                    </div>
                    <span>{f.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="cs-inspector-section">
            <div className="cs-inspector-head">
              <FilePenLine size={14} />
              <span>Alat Dokumen</span>
            </div>

            <div className="cs-inspector-tool-grid">
              <button
                type="button"
                className="cs-tool-tile"
                onClick={() => {
                  setShowOriginal(false);
                  onRotatePage();
                }}
              >
                <RotateCw size={17} />
                <span>Putar 90°</span>
              </button>
              <button
                type="button"
                className={`cs-tool-tile ${isEditingPdf ? 'active' : ''}`}
                onClick={() => {
                  setShowOriginal(false);
                  setIsEditingPdf((v) => !v);
                }}
              >
                <FilePenLine size={17} />
                <span>{isEditingPdf ? 'Tutup Edit' : 'Edit PDF / TTD'}</span>
              </button>
              <button type="button" className="cs-tool-tile" onClick={onOpenOcr}>
                <ScanText size={17} />
                <span>Ekstrak OCR</span>
              </button>
              <button
                type="button"
                className="cs-tool-tile"
                onClick={() => onOpenCamera(true)}
              >
                <Layers size={17} />
                <span>+ Banyak Hal</span>
              </button>
              <button
                type="button"
                className="cs-tool-tile"
                onClick={() => addFileRef.current?.click()}
              >
                <ImagePlus size={17} />
                <span>+ Galeri</span>
              </button>
              <button
                type="button"
                className="cs-tool-tile danger"
                onClick={() => onDeletePage(activePage.id)}
              >
                <Trash2 size={17} />
                <span>Hapus Hal</span>
              </button>
            </div>
          </div>

          <div className="cs-inspector-cta">
            <button
              type="button"
              className="cs-btn cs-btn-primary cs-full-btn"
              onClick={onOpenShare}
            >
              <Download size={16} />
              <span>Simpan PDF, JPG, Word & Excel</span>
            </button>
          </div>
        </aside>
      </div>

      {/* Mobile Visual Filter Thumbnail Strip */}
      <div className="cs-mobile-filter-strip" role="radiogroup" aria-label="Filter penjernih dokumen">
        {FILTER_OPTIONS.map((f) => {
          const active = activePage.options.filter === f.value;
          return (
            <button
              key={f.value}
              type="button"
              role="radio"
              aria-checked={active}
              className={`cs-thumb-filter-card compact ${active ? 'active' : ''}`}
              onClick={() => {
                setShowOriginal(false);
                onFilterChange(f.value);
              }}
            >
              <div className="cs-thumb-filter-img">
                {filterThumbs[f.value] ? (
                  <img src={filterThumbs[f.value]} alt={f.label} />
                ) : null}
              </div>
              <span>{f.label}</span>
            </button>
          );
        })}
      </div>

      {/* Mobile Add Page Quick Popover */}
      {showAddMenu && (
        <div className="cs-add-popover">
          <button
            type="button"
            className="cs-popover-btn"
            onClick={() => {
              setShowAddMenu(false);
              onOpenCamera(true);
            }}
          >
            <Layers size={16} />
            <span>Foto Banyak Halaman</span>
          </button>
          <button
            type="button"
            className="cs-popover-btn"
            onClick={() => {
              setShowAddMenu(false);
              onOpenCamera(false);
            }}
          >
            <Camera size={16} />
            <span>Foto 1 Halaman</span>
          </button>
          <button
            type="button"
            className="cs-popover-btn"
            onClick={() => {
              setShowAddMenu(false);
              addFileRef.current?.click();
            }}
          >
            <ImagePlus size={16} />
            <span>Pilih dari Galeri</span>
          </button>
          {pages.length > 0 && (
            <button
              type="button"
              className="cs-popover-btn danger"
              onClick={() => {
                setShowAddMenu(false);
                onDeletePage(activePage.id);
              }}
            >
              <Trash2 size={16} />
              <span>Hapus Halaman Ini</span>
            </button>
          )}
        </div>
      )}

      {/* Mobile Core 5-Action Bottom Dock */}
      <nav className="cs-bottom-dock" aria-label="Aksi dokumen">
        <button
          type="button"
          className={`cs-dock-item ${showAddMenu ? 'active' : ''}`}
          onClick={() => setShowAddMenu((v) => !v)}
        >
          <Plus size={20} />
          <span>Tambah</span>
        </button>

        <button
          type="button"
          className="cs-dock-item"
          onClick={() => {
            setShowAddMenu(false);
            setShowOriginal(false);
            onRotatePage();
          }}
        >
          <RotateCw size={20} />
          <span>Putar</span>
        </button>

        <button
          type="button"
          className={`cs-dock-item ${isEditingPdf ? 'active' : ''}`}
          onClick={() => {
            setShowAddMenu(false);
            setShowOriginal(false);
            setIsEditingPdf((v) => !v);
          }}
        >
          <FilePenLine size={20} />
          <span>Edit PDF</span>
        </button>

        <button
          type="button"
          className="cs-dock-item"
          onClick={() => {
            setShowAddMenu(false);
            onOpenOcr();
          }}
        >
          <ScanText size={20} />
          <span>OCR</span>
        </button>

        <button
          type="button"
          className="cs-dock-item accent"
          onClick={() => {
            setShowAddMenu(false);
            onOpenShare();
          }}
        >
          <Share2 size={20} />
          <span>Simpan</span>
        </button>
      </nav>
    </div>
  );
}
