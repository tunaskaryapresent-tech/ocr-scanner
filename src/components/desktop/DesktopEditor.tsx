import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent, PointerEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Contrast,
  Crop,
  Download,
  Eye,
  FilePenLine,
  FilePlus2,
  House,
  RotateCw,
  ScanText,
  Trash2,
  WandSparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  FILTER_OPTIONS,
  type BrushStroke,
  type DocumentQuad,
  type FilterMode,
  type HandwritingEraserMode,
  type PdfAnnotation,
  type ScannedPage,
} from '../../types/ocr';
import { useBackButton } from '../../utils/backButton';
import { countWords } from '../../utils/ocrEngine';
import { useFilterPreviews } from '../../utils/useFilterPreviews';
import { BrushEraserOverlay } from '../BrushEraserOverlay';
import { CropEditorOverlay } from '../CropEditorOverlay';
import { BrushChip, ERASER_PRO_REASON } from '../DocumentStudio';
import { OcrPanel, type OcrPanelProps } from '../OcrSheet';
import { PdfAnnotationCanvas, type EditorTool } from '../PdfAnnotationCanvas';
import { DesktopFrame, useFilePicker } from './DesktopFrame';
import { DropdownButton, type Menu } from './DesktopMenu';

export type EditorPane = 'text' | 'image';

interface DesktopEditorProps {
  docTitle: string;
  pages: ScannedPage[];
  activePage: ScannedPage;
  isPro: boolean;
  /** Reading the text of the page, shown beside it */
  ocr: OcrPanelProps;
  pane: EditorPane;
  onPaneChange: (pane: EditorPane) => void;
  /** Menu shared with the start screen */
  helpMenu: Menu;
  onBackHome: () => void;
  onNewScan: () => void;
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
  /** All three add pages to this document */
  onOpenCamera: () => void;
  onOpenMachineScan: () => void;
  onAddFiles: (files: File[]) => void;
  /** Opens files as a new document */
  onOpenFiles: (files: File[]) => void;
  onOpenShare: () => void;
}

const ZOOM_STEP = 0.25;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const clampZoom = (zoom: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
const MIN_PANE = 320;
const DEFAULT_PANE = 390;

const ERASER_MODES: [HandwritingEraserMode, string][] = [
  ['off', 'Mati'],
  ['color_pen', 'Pulpen warna'],
  ['all_marks', 'Semua coretan'],
];

/** Editor of KlikDo for Windows: pages on the left, the page in the middle, its text on the right */
export function DesktopEditor(props: DesktopEditorProps) {
  const { docTitle, pages, activePage, isPro, ocr, pane, onPaneChange } = props;
  const [zoom, setZoom] = useState(1);
  const [showOriginal, setShowOriginal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editorTool, setEditorTool] = useState<EditorTool>('select');
  const [isCropping, setIsCropping] = useState(false);
  const [paneWidth, setPaneWidth] = useState(DEFAULT_PANE);
  const [addField, openAddPicker] = useFilePicker(props.onAddFiles);
  const [openField, openFilePicker] = useFilePicker(props.onOpenFiles);
  useBackButton(isCropping, () => setIsCropping(false));
  const [isBrushing, setIsBrushing] = useState(false);
  useBackButton(isBrushing, () => setIsBrushing(false));

  // Comparing belongs to one page: the next one opens with its filter
  useLayoutEffect(() => setShowOriginal(false), [activePage.id]);

  const stageRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const stage = stageRef.current;
    // Not as a React handler: only this one may stop the window itself from zooming
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom((z) => clampZoom(z + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)));
    };
    stage?.addEventListener('wheel', onWheel, { passive: false });
    return () => stage?.removeEventListener('wheel', onWheel);
  }, []);

  const activeIdx = Math.max(
    0,
    pages.findIndex((p) => p.id === activePage.id),
  );
  const step = (dir: -1 | 1) => {
    const next = pages[activeIdx + dir];
    if (next) props.onSelectPage(next.id);
  };
  const changeZoom = (delta: number) => setZoom((z) => clampZoom(z + delta));
  /** Every change is made on the scan, not on the photo shown for comparison */
  const edit = (action: () => void) => () => {
    setShowOriginal(false);
    action();
  };
  const crop = edit(() => setIsCropping(true));
  const rotate = edit(props.onRotatePage);
  const toggleEditing = edit(() => setIsEditing((v) => !v));
  const readText = () => {
    onPaneChange('text');
    if (!ocr.isScanning) ocr.onStartScan();
  };

  const addEntries = [
    { label: 'Tambah dari kamera', onSelect: props.onOpenCamera },
    { label: 'Tambah dari mesin scanner...', onSelect: props.onOpenMachineScan },
    { label: 'Tambah dari PDF atau gambar...', onSelect: openAddPicker },
  ];

  const menus: Menu[] = [
    {
      label: 'File',
      entries: [
        { label: 'Scan baru', shortcut: 'Ctrl+N', onSelect: props.onNewScan },
        { label: 'Buka PDF atau gambar...', shortcut: 'Ctrl+O', onSelect: openFilePicker },
        null,
        { label: 'Simpan, cetak, atau kirim...', shortcut: 'Ctrl+S', onSelect: props.onOpenShare },
        null,
        { label: 'Kembali ke layar Mulai', onSelect: props.onBackHome },
      ],
    },
    {
      label: 'Halaman',
      entries: [
        ...addEntries,
        null,
        {
          label: 'Halaman sebelumnya',
          shortcut: 'PageUp',
          disabled: activeIdx === 0,
          onSelect: () => step(-1),
        },
        {
          label: 'Halaman berikutnya',
          shortcut: 'PageDown',
          disabled: activeIdx === pages.length - 1,
          onSelect: () => step(1),
        },
        null,
        { label: 'Potong tepi...', onSelect: crop },
        { label: 'Putar 90°', onSelect: rotate },
        { label: 'Hapus halaman', onSelect: () => props.onDeletePage(activePage.id) },
      ],
    },
    {
      label: 'Tampilan',
      entries: [
        { label: 'Panel teks', checked: pane === 'text', onSelect: () => onPaneChange('text') },
        { label: 'Panel gambar', checked: pane === 'image', onSelect: () => onPaneChange('image') },
        null,
        {
          label: 'Foto asli',
          checked: showOriginal,
          onSelect: () => setShowOriginal((v) => !v),
        },
        { label: 'Perbesar', onSelect: () => changeZoom(ZOOM_STEP) },
        { label: 'Perkecil', onSelect: () => changeZoom(-ZOOM_STEP) },
        { label: 'Pas di jendela', shortcut: 'Ctrl+0', onSelect: () => setZoom(1) },
      ],
    },
    {
      label: 'Kenali teks',
      entries: [
        {
          label: 'Halaman ini',
          shortcut: 'Ctrl+E',
          disabled: ocr.isScanning,
          onSelect: readText,
        },
        {
          label: `Semua halaman (${pages.length})`,
          shortcut: 'Ctrl+Shift+E',
          disabled: ocr.isScanning,
          onSelect: () => {
            onPaneChange('text');
            ocr.onStartBatchScan();
          },
        },
      ],
    },
    props.helpMenu,
  ];

  const words = countWords(activePage.ocrText);

  return (
    <DesktopFrame
      menus={menus}
      title={
        <input
          type="text"
          className="kw-title-input"
          value={docTitle}
          onChange={(e) => props.onDocTitleChange(e.target.value)}
          aria-label="Nama dokumen"
        />
      }
      dropLabel="Lepas untuk menambah halaman"
      onDropFiles={props.onAddFiles}
      status={
        <>
          <span>
            Halaman {activeIdx + 1} dari {pages.length}
          </span>
          <span>
            {words > 0
              ? `${words} kata${activePage.confidence !== null ? `, akurasi ${activePage.confidence}%` : ''}`
              : 'Teks belum dikenali'}
          </span>
          <span className="kw-status-end">Disimpan otomatis di komputer ini</span>
        </>
      }
    >
      {addField}
      {openField}
      <div className="kw-toolbar" role="toolbar" aria-label="Alat dokumen">
        <button type="button" className="kw-tool" onClick={props.onBackHome}>
          <House size={19} />
          <span>Mulai</span>
        </button>
        <hr />
        <DropdownButton className="kw-tool" entries={addEntries}>
          <FilePlus2 size={19} />
          <span>
            Tambah <ChevronDown size={12} />
          </span>
        </DropdownButton>
        <hr />
        <button type="button" className="kw-tool" onClick={crop}>
          <Crop size={19} />
          <span>Potong</span>
        </button>
        <button type="button" className="kw-tool" onClick={rotate}>
          <RotateCw size={19} />
          <span>Putar</span>
        </button>
        <button
          type="button"
          className={`kw-tool ${isEditing ? 'active' : ''}`}
          aria-pressed={isEditing}
          onClick={toggleEditing}
        >
          <FilePenLine size={19} />
          <span>Edit & TTD</span>
        </button>
        <hr />
        <button type="button" className="kw-tool" disabled={ocr.isScanning} onClick={readText}>
          <ScanText size={19} />
          <span>Kenali teks</span>
        </button>
        <button type="button" className="cs-btn cs-btn-primary kw-save" onClick={props.onOpenShare}>
          <Download size={17} />
          <span>Simpan</span>
        </button>
      </div>

      <div className="kw-editor">
        <PagesPane
          pages={pages}
          activeIdx={activeIdx}
          onSelectPage={props.onSelectPage}
          onMovePage={props.onMovePage}
          onDeletePage={props.onDeletePage}
        />

        <section className="kw-image-pane" aria-label="Gambar halaman">
          <div className="kw-image-bar">
            <button
              type="button"
              className={`kw-chip ${showOriginal ? 'active' : ''}`}
              aria-pressed={showOriginal}
              onClick={() => setShowOriginal((v) => !v)}
            >
              <Eye size={14} />
              <span>Foto asli</span>
            </button>
            {(activePage.options.mesh || activePage.options.cover) && (
              <button
                type="button"
                className={`kw-chip ${activePage.options.untidied ? '' : 'active'}`}
                aria-pressed={!activePage.options.untidied}
                onClick={edit(props.onToggleTidy)}
                title="Ratakan lipatan dan hapus tangan atau benda di atas kertas"
              >
                <WandSparkles size={14} />
                <span>Rapi otomatis</span>
              </button>
            )}
            <div className="kw-zoom">
              <button
                type="button"
                className="kw-icon-btn"
                onClick={() => changeZoom(-ZOOM_STEP)}
                disabled={zoom <= MIN_ZOOM}
                aria-label="Perkecil"
              >
                <ZoomOut size={16} />
              </button>
              <button type="button" className="kw-chip" onClick={() => setZoom(1)} title="Pas di jendela">
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="kw-icon-btn"
                onClick={() => changeZoom(ZOOM_STEP)}
                disabled={zoom >= MAX_ZOOM}
                aria-label="Perbesar"
              >
                <ZoomIn size={16} />
              </button>
            </div>
          </div>
          <div ref={stageRef} className="kw-stage">
            <PdfAnnotationCanvas
              page={activePage}
              isScanning={ocr.isScanning}
              showToolbar={isEditing && !showOriginal}
              showOriginal={showOriginal}
              zoom={zoom}
              activeTool={editorTool}
              onToolChange={setEditorTool}
              onAnnotationsChange={props.onAnnotationsChange}
            />
          </div>
        </section>

        <Splitter width={paneWidth} onWidthChange={setPaneWidth} />

        <section className="kw-side-pane" style={{ width: paneWidth }} aria-label="Teks dan gambar">
          <div className="kw-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={pane === 'text'}
              onClick={() => onPaneChange('text')}
            >
              <ScanText size={15} />
              <span>Teks</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={pane === 'image'}
              onClick={() => onPaneChange('image')}
            >
              <Contrast size={15} />
              <span>Gambar</span>
            </button>
          </div>
          {pane === 'text' ? (
            <div className="kw-text-pane">
              <OcrPanel key={activePage.id} {...ocr} />
            </div>
          ) : (
            <ImagePane
              page={activePage}
              isPro={isPro}
              onFilterChange={(filter) => edit(() => props.onFilterChange(filter))()}
              onEraserModeChange={(mode) => {
                if (mode !== 'off' && !isPro) props.onRequirePro(ERASER_PRO_REASON);
                else edit(() => props.onEraserModeChange(mode))();
              }}
              onOpenBrush={() => {
                if (!isPro) props.onRequirePro(ERASER_PRO_REASON);
                else edit(() => setIsBrushing(true))();
              }}
            />
          )}
        </section>
      </div>

      {isBrushing && (
        <BrushEraserOverlay
          page={activePage}
          onCancel={() => setIsBrushing(false)}
          onApply={(strokes) => {
            props.onBrushChange(strokes);
            setIsBrushing(false);
          }}
        />
      )}

      {isCropping && (
        <CropEditorOverlay
          page={activePage}
          onCancel={() => setIsCropping(false)}
          onApply={(quad) => {
            props.onApplyCropQuad(quad);
            setIsCropping(false);
          }}
        />
      )}
    </DesktopFrame>
  );
}

interface PagesPaneProps
  extends Pick<DesktopEditorProps, 'pages' | 'onSelectPage' | 'onMovePage' | 'onDeletePage'> {
  activeIdx: number;
}

function PagesPane({ pages, activeIdx, onSelectPage, onMovePage, onDeletePage }: PagesPaneProps) {
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  const active = pages[activeIdx];

  const handleDrop = (e: DragEvent, target: number) => {
    if (dragIdx === null) return;
    e.preventDefault();
    const dir = target > dragIdx ? 1 : -1;
    for (let i = dragIdx; i !== target; i += dir) onMovePage(pages[dragIdx].id, dir);
  };

  return (
    <aside className="kw-pages" aria-label="Halaman">
      <ol>
        {pages.map((page, i) => (
          <li
            key={page.id}
            draggable
            className={dropIdx === i && dragIdx !== i ? 'drop-target' : undefined}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              setDragIdx(i);
            }}
            onDragOver={(e) => {
              if (dragIdx === null) return;
              e.preventDefault();
              setDropIdx(i);
            }}
            onDrop={(e) => handleDrop(e, i)}
            onDragEnd={() => {
              setDragIdx(null);
              setDropIdx(null);
            }}
          >
            <button
              type="button"
              className={`kw-page-thumb ${i === activeIdx ? 'active' : ''}`}
              aria-current={i === activeIdx ? 'page' : undefined}
              aria-label={`Halaman ${i + 1}`}
              onClick={() => onSelectPage(page.id)}
            >
              {page.thumbnailUrl && <img src={page.thumbnailUrl} alt="" draggable={false} />}
              <span>
                {i + 1}
                {page.ocrText.trim() && <ScanText size={12} aria-label="Teks sudah dikenali" />}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <div className="kw-pages-actions">
        <button
          type="button"
          className="kw-icon-btn"
          disabled={activeIdx === 0}
          onClick={() => onMovePage(active.id, -1)}
          aria-label="Pindahkan halaman ke atas"
          title="Pindahkan ke atas"
        >
          <ArrowUp size={16} />
        </button>
        <button
          type="button"
          className="kw-icon-btn"
          disabled={activeIdx === pages.length - 1}
          onClick={() => onMovePage(active.id, 1)}
          aria-label="Pindahkan halaman ke bawah"
          title="Pindahkan ke bawah"
        >
          <ArrowDown size={16} />
        </button>
        <button
          type="button"
          className="kw-icon-btn danger"
          onClick={() => onDeletePage(active.id)}
          aria-label="Hapus halaman"
          title="Hapus halaman"
        >
          <Trash2 size={16} />
        </button>
      </div>
    </aside>
  );
}

interface ImagePaneProps {
  page: ScannedPage;
  isPro: boolean;
  onFilterChange: (filter: FilterMode) => void;
  onEraserModeChange: (mode: HandwritingEraserMode) => void;
  onOpenBrush: () => void;
}

function ImagePane({ page, isPro, onFilterChange, onEraserModeChange, onOpenBrush }: ImagePaneProps) {
  const thumbs = useFilterPreviews(page);
  const eraser = page.options.eraserMode ?? 'off';
  return (
    <div className="kw-image-options">
      <h2>Filter kertas</h2>
      <div className="kd-filter-grid" role="radiogroup" aria-label="Filter kertas">
        {FILTER_OPTIONS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="radio"
            aria-checked={page.options.filter === f.value}
            className={`kd-filter-thumb ${page.options.filter === f.value ? 'active' : ''}`}
            onClick={() => onFilterChange(f.value)}
            title={f.desc}
          >
            <div className="kd-filter-thumb-img">
              {thumbs[f.value] && <img src={thumbs[f.value]} alt="" />}
            </div>
            <span>{f.label}</span>
          </button>
        ))}
      </div>
      <h2>
        Hapus coretan
        {!isPro && <em className="kd-pro-pill">PRO</em>}
      </h2>
      <div className="kd-eraser-bar desktop" role="radiogroup" aria-label="Hapus coretan">
        {ERASER_MODES.map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={eraser === mode}
            className={`kd-eraser-chip ${eraser === mode ? 'active' : ''}`}
            onClick={() => onEraserModeChange(mode)}
          >
            {label}
          </button>
        ))}
        <BrushChip isActive={Boolean(page.options.brush?.length)} onClick={onOpenBrush} />
      </div>
    </div>
  );
}

interface SplitterProps {
  width: number;
  onWidthChange: (width: number) => void;
}

/** Drag, or use the arrow keys, to share the room between the page and its text */
function Splitter({ width, onWidthChange }: SplitterProps) {
  const dragRef = useRef<{ x: number; width: number } | null>(null);
  const maxWidth = Math.max(MIN_PANE, window.innerWidth * 0.55);
  const change = (next: number) => onWidthChange(Math.max(MIN_PANE, Math.min(maxWidth, next)));

  return (
    <div
      className="kw-splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="Lebar panel teks"
      aria-valuenow={Math.round(width)}
      aria-valuemin={MIN_PANE}
      aria-valuemax={Math.round(maxWidth)}
      tabIndex={0}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = { x: e.clientX, width };
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current;
        if (drag) change(drag.width + drag.x - e.clientX);
      }}
      onPointerUp={() => (dragRef.current = null)}
      onPointerCancel={() => (dragRef.current = null)}
      onDoubleClick={() => onWidthChange(DEFAULT_PANE)}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === 'ArrowLeft') change(width + 20);
        if (e.key === 'ArrowRight') change(width - 20);
      }}
    />
  );
}
