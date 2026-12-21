import { useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  Crop,
  FilePenLine,
  ImagePlus,
  Layers,
  Plus,
  ScanText,
  Share2,
  Trash2,
} from 'lucide-react';
import {
  FILTER_OPTIONS,
  type FilterMode,
  type PdfAnnotation,
  type ScannedPage,
} from '../types/ocr';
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
  onAnnotationsChange: (annotations: PdfAnnotation[]) => void;
  onOpenCrop: () => void;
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
  onAnnotationsChange,
  onOpenCrop,
  onOpenCamera,
  onAddFiles,
  onOpenOcr,
  onOpenShare,
}: DocumentStudioProps) {
  const addFileRef = useRef<HTMLInputElement | null>(null);
  const [isEditingPdf, setIsEditingPdf] = useState(false);
  const [editorTool, setEditorTool] = useState<EditorTool>('select');
  const [showAddMenu, setShowAddMenu] = useState(false);

  const activeIdx = Math.max(
    0,
    pages.findIndex((p) => p.id === activePage.id),
  );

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

      {/* CamScanner-style Top Document Bar */}
      <div className="cs-studio-header">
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
            Halaman {activeIdx + 1} dari {pages.length}
            {activePage.autoDetected ? ' • Auto-Crop' : ''}
          </span>
        </div>

        <button type="button" className="cs-pdf-pill-btn" onClick={onOpenShare}>
          <span>PDF / JPG</span>
        </button>
      </div>

      {/* Main Clean Paper Stage */}
      <div className="cs-studio-stage">
        <PdfAnnotationCanvas
          page={activePage}
          isScanning={isScanning}
          showToolbar={isEditingPdf}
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
                  onClick={() => onSelectPage(p.id)}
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

      {/* CamScanner Horizontal Filter Bar */}
      <div className="cs-filter-strip" role="radiogroup" aria-label="Filter penjernih dokumen">
        {FILTER_OPTIONS.map((f) => {
          const active = activePage.options.filter === f.value;
          return (
            <button
              key={f.value}
              type="button"
              role="radio"
              aria-checked={active}
              className={`cs-filter-chip ${active ? 'active' : ''}`}
              onClick={() => onFilterChange(f.value)}
              title={f.desc}
            >
              <span className={`cs-filter-dot filter-${f.value}`} aria-hidden="true" />
              <span>{f.label}</span>
            </button>
          );
        })}
      </div>

      {/* Add Page Quick Popover */}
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

      {/* CamScanner Core 5-Action Bottom Dock */}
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
            onOpenCrop();
          }}
        >
          <Crop size={20} />
          <span>Crop</span>
        </button>

        <button
          type="button"
          className={`cs-dock-item ${isEditingPdf ? 'active' : ''}`}
          onClick={() => {
            setShowAddMenu(false);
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
