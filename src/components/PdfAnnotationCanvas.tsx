import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import {
  Type,
  Eraser,
  EyeOff,
  Highlighter,
  PenTool,
  MousePointer2,
  BookmarkPlus,
  Undo2,
  Trash2,
} from 'lucide-react';
import { FULL_QUAD, type PdfAnnotation, type Point2D, type ScannedPage } from '../types/ocr';
import { applyScannerFilterToCanvas } from '../engine/scannerFilters';
import { tidyKey } from '../engine/tidyPage';
import { erasePageHandwriting, eraserStateOf, renderWarpedDocumentCanvas } from '../utils/documentScanner';
import { drawAnnotationsOnCanvas, measureTextAnnotation } from '../utils/pdfBuilder';

export type EditorTool = 'select' | 'text' | 'whiteout' | 'redact' | 'highlight' | 'draw';

interface SavedSignature {
  id: string;
  label: string;
  color: string;
  /** Normalized 0..1 within signature bounding box */
  points: Point2D[];
  aspect: number;
}

const SAVED_SIG_KEY = 'klikdo_saved_signatures_v1';

function loadSavedSignatures(): SavedSignature[] {
  try {
    const raw = localStorage.getItem(SAVED_SIG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 3) : [];
  } catch {
    return [];
  }
}

function persistSavedSignatures(list: SavedSignature[]): void {
  try {
    localStorage.setItem(SAVED_SIG_KEY, JSON.stringify(list.slice(0, 3)));
  } catch {
    // ignore
  }
}

interface PdfAnnotationCanvasProps {
  page: ScannedPage;
  isScanning: boolean;
  showToolbar: boolean;
  showOriginal?: boolean;
  zoom?: number;
  activeTool: EditorTool;
  onToolChange: (tool: EditorTool) => void;
  onAnnotationsChange: (annotations: PdfAnnotation[]) => void;
}

const COLOR_SWATCHES = ['#0f172a', '#1967ff', '#dc2626', '#16a34a'];

export function PdfAnnotationCanvas({
  page,
  isScanning,
  showToolbar,
  showOriginal = false,
  zoom = 1,
  activeTool,
  onToolChange,
  onAnnotationsChange,
}: PdfAnnotationCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const warpedCacheRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);

  const eraserState = eraserStateOf(page.image, page.options);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inkColor, setInkColor] = useState('#0f172a');
  const [fontSize, setFontSize] = useState(15);
  const [savedSignatures, setSavedSignatures] = useState<SavedSignature[]>(() =>
    loadSavedSignatures(),
  );
  const [draftRect, setDraftRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [draftPoints, setDraftPoints] = useState<Point2D[] | null>(null);
  const [dragStart, setDragStart] = useState<Point2D | null>(null);
  const [movingOffset, setMovingOffset] = useState<{ dx: number; dy: number } | null>(null);

  // Re-render flattened + enhanced base scan with cached perspective warp so filter switching is near-instant!
  useEffect(() => {
    try {
      const quadForWarp = showOriginal ? FULL_QUAD : page.options.quad;
      const quadKey = quadForWarp
        ? quadForWarp.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join('|')
        : 'full';
      const warpKey = `${page.id}:${page.options.rotation}:${quadKey}:${showOriginal ? 'raw' : tidyKey(page.options)}`;

      let warpedBase: HTMLCanvasElement;
      if (warpedCacheRef.current?.key === warpKey) {
        warpedBase = warpedCacheRef.current.canvas;
      } else {
        warpedBase = renderWarpedDocumentCanvas(
          page.image,
          showOriginal ? { rotation: page.options.rotation, quad: FULL_QUAD } : page.options,
          1080,
        );
        warpedCacheRef.current = { key: warpKey, canvas: warpedBase };
      }

      if (showOriginal || (page.options.filter === 'none' && eraserState === 'off' && !page.options.brush?.length)) {
        baseCanvasRef.current = warpedBase;
      } else {
        const filtered = document.createElement('canvas');
        filtered.width = warpedBase.width;
        filtered.height = warpedBase.height;
        const fCtx = filtered.getContext('2d', { willReadFrequently: true });
        if (fCtx) {
          fCtx.drawImage(warpedBase, 0, 0);
          erasePageHandwriting(filtered, page.image, page.options);
          if (page.options.filter !== 'none') {
            applyScannerFilterToCanvas(filtered, page.options.filter);
          }
          baseCanvasRef.current = filtered;
        } else {
          baseCanvasRef.current = warpedBase;
        }
      }
    } catch {
      baseCanvasRef.current = null;
    }
  }, [
    page.id,
    page.image,
    page.options.rotation,
    page.options.quad,
    page.options.filter,
    page.options.eraserMode,
    page.options.brush,
    eraserState,
    page.options.mesh,
    page.options.cover,
    page.options.untidied,
    showOriginal,
  ]);

  // Composite base scan + annotations + active draft onto visible canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const base = baseCanvasRef.current;
    if (!canvas || !base) return;

    canvas.width = base.width;
    canvas.height = base.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);

    // Draw saved annotations (hidden while comparing original raw photo)
    if (!showOriginal) {
      drawAnnotationsOnCanvas(ctx, page.annotations, canvas.width, canvas.height);
    }

    // Draw live draft shape if user is currently dragging
    if (draftRect) {
      ctx.save();
      if (activeTool === 'whiteout') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(
          draftRect.x * canvas.width,
          draftRect.y * canvas.height,
          draftRect.width * canvas.width,
          draftRect.height * canvas.height,
        );
        ctx.strokeStyle = '#0284c7';
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.strokeRect(
          draftRect.x * canvas.width,
          draftRect.y * canvas.height,
          draftRect.width * canvas.width,
          draftRect.height * canvas.height,
        );
      } else if (activeTool === 'redact') {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(
          draftRect.x * canvas.width,
          draftRect.y * canvas.height,
          draftRect.width * canvas.width,
          draftRect.height * canvas.height,
        );
      } else if (activeTool === 'highlight') {
        ctx.fillStyle = '#fde047';
        ctx.globalAlpha = 0.38;
        ctx.fillRect(
          draftRect.x * canvas.width,
          draftRect.y * canvas.height,
          draftRect.width * canvas.width,
          draftRect.height * canvas.height,
        );
      }
      ctx.restore();
    }

    if (draftPoints && draftPoints.length > 1) {
      ctx.save();
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = Math.max(2, canvas.width * 0.0032);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(draftPoints[0].x * canvas.width, draftPoints[0].y * canvas.height);
      for (let i = 1; i < draftPoints.length; i++) {
        ctx.lineTo(draftPoints[i].x * canvas.width, draftPoints[i].y * canvas.height);
      }
      ctx.stroke();
      ctx.restore();
    }
  }, [
    page.image,
    page.options,
    page.annotations,
    draftRect,
    draftPoints,
    activeTool,
    inkColor,
    eraserState,
    showOriginal,
  ]);

  const selectedAnnotation = page.annotations.find((a) => a.id === selectedId) || null;

  /** Text grows with what is typed, so its real size decides where it can be tapped */
  const getAnnotationSize = (ann: PdfAnnotation): { width: number; height: number } => {
    const base = baseCanvasRef.current;
    const ctx = canvasRef.current?.getContext('2d');
    if (ann.type !== 'text' || !base || !ctx) return { width: ann.width, height: ann.height };
    const size = measureTextAnnotation(ctx, ann, base.width, base.height);
    return { width: Math.max(0.06, size.width), height: Math.max(0.03, size.height) };
  };

  const getRelPoint = (e: PointerEvent<HTMLDivElement>): Point2D => {
    const stage = stageRef.current;
    if (!stage) return { x: 0, y: 0 };
    const rect = stage.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (isScanning || !showToolbar) return;
    const pt = getRelPoint(e);

    if (activeTool === 'text') {
      const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newAnn: PdfAnnotation = {
        id,
        type: 'text',
        x: Math.min(0.75, pt.x),
        y: Math.min(0.9, pt.y),
        width: 0.28,
        height: 0.06,
        text: 'Teks baru',
        fontSize,
        color: inkColor,
      };
      onAnnotationsChange([...page.annotations, newAnn]);
      setSelectedId(id);
      onToolChange('select');
      return;
    }

    if (activeTool === 'whiteout' || activeTool === 'redact' || activeTool === 'highlight') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragStart(pt);
      setDraftRect({ x: pt.x, y: pt.y, width: 0, height: 0 });
      setSelectedId(null);
      return;
    }

    if (activeTool === 'draw') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftPoints([pt]);
      setSelectedId(null);
      return;
    }

    if (activeTool === 'select') {
      // Hit-test topmost annotation
      for (let i = page.annotations.length - 1; i >= 0; i--) {
        const ann = page.annotations[i];
        if (ann.type === 'draw') continue;
        const { width: hitW, height: hitH } = getAnnotationSize(ann);
        if (pt.x >= ann.x && pt.x <= ann.x + hitW && pt.y >= ann.y && pt.y <= ann.y + hitH) {
          e.currentTarget.setPointerCapture(e.pointerId);
          setSelectedId(ann.id);
          setMovingOffset({ dx: pt.x - ann.x, dy: pt.y - ann.y });
          return;
        }
      }
      setSelectedId(null);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const pt = getRelPoint(e);

    if (dragStart && (activeTool === 'whiteout' || activeTool === 'redact' || activeTool === 'highlight')) {
      setDraftRect({
        x: Math.min(dragStart.x, pt.x),
        y: Math.min(dragStart.y, pt.y),
        width: Math.abs(pt.x - dragStart.x),
        height: Math.abs(pt.y - dragStart.y),
      });
      return;
    }

    if (draftPoints && activeTool === 'draw') {
      const last = draftPoints[draftPoints.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) > 0.004) {
        setDraftPoints([...draftPoints, pt]);
      }
      return;
    }

    if (movingOffset && selectedId && activeTool === 'select') {
      onAnnotationsChange(
        page.annotations.map((ann) =>
          ann.id === selectedId
            ? {
                ...ann,
                x: Math.max(0, Math.min(0.95, pt.x - movingOffset.dx)),
                y: Math.max(0, Math.min(0.95, pt.y - movingOffset.dy)),
              }
            : ann,
        ),
      );
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (draftRect && (activeTool === 'whiteout' || activeTool === 'redact' || activeTool === 'highlight')) {
      if (draftRect.width > 0.015 && draftRect.height > 0.01) {
        const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        onAnnotationsChange([
          ...page.annotations,
          {
            id,
            type: activeTool,
            ...draftRect,
            color:
              activeTool === 'whiteout'
                ? '#ffffff'
                : activeTool === 'redact'
                  ? '#0f172a'
                  : '#fde047',
          },
        ]);
        setSelectedId(id);
      }
      setDragStart(null);
      setDraftRect(null);
      return;
    }

    if (draftPoints && activeTool === 'draw') {
      if (draftPoints.length > 2) {
        const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        onAnnotationsChange([
          ...page.annotations,
          {
            id,
            type: 'draw',
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            color: inkColor,
            points: draftPoints,
          },
        ]);
      }
      setDraftPoints(null);
      return;
    }

    setMovingOffset(null);
  };

  // The browser took over the gesture (scroll, incoming call): drop the unfinished shape
  const handlePointerCancel = () => {
    setDragStart(null);
    setDraftRect(null);
    setDraftPoints(null);
    setMovingOffset(null);
  };

  const updateSelected = (patch: Partial<PdfAnnotation>) => {
    if (!selectedId) return;
    onAnnotationsChange(
      page.annotations.map((ann) => (ann.id === selectedId ? { ...ann, ...patch } : ann)),
    );
  };

  const removeSelected = () => {
    if (!selectedId) return;
    onAnnotationsChange(page.annotations.filter((a) => a.id !== selectedId));
    setSelectedId(null);
  };

  const handleUndo = () => {
    if (page.annotations.length === 0) return;
    onAnnotationsChange(page.annotations.slice(0, -1));
    setSelectedId(null);
  };

  const latestDrawAnnotation = [...page.annotations]
    .reverse()
    .find((a) => a.type === 'draw' && a.points && a.points.length > 3);

  const handleSaveLatestSignature = () => {
    if (!latestDrawAnnotation?.points || latestDrawAnnotation.points.length < 4) return;
    const pts = latestDrawAnnotation.points;
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const w = Math.max(0.02, maxX - minX);
    const h = Math.max(0.02, maxY - minY);
    const normalized = pts.map((p) => ({
      x: (p.x - minX) / w,
      y: (p.y - minY) / h,
    }));
    const nextSig: SavedSignature = {
      id: `sig-${Date.now()}`,
      label: `TTD ${savedSignatures.length + 1}`,
      color: latestDrawAnnotation.color || '#0f172a',
      points: normalized,
      aspect: Math.max(0.25, Math.min(2.2, h / w)),
    };
    const nextList = [nextSig, ...savedSignatures].slice(0, 3);
    setSavedSignatures(nextList);
    persistSavedSignatures(nextList);
  };

  const handleStampSignature = (sig: SavedSignature) => {
    const boxW = 0.24;
    const boxH = Math.min(0.18, boxW * sig.aspect);
    const startX = 0.66;
    const startY = 0.76;
    const stampedPoints = sig.points.map((p) => ({
      x: Math.min(0.96, startX + p.x * boxW),
      y: Math.min(0.96, startY + p.y * boxH),
    }));
    const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    onAnnotationsChange([
      ...page.annotations,
      {
        id,
        type: 'draw',
        x: startX,
        y: startY,
        width: boxW,
        height: boxH,
        color: sig.color,
        points: stampedPoints,
      },
    ]);
  };

  const handleDeleteSavedSignature = (sigId: string) => {
    const nextList = savedSignatures.filter((s) => s.id !== sigId);
    setSavedSignatures(nextList);
    persistSavedSignatures(nextList);
  };

  return (
    <div className="annotator-wrap">
      {showToolbar && (
        <div className="annotator-toolbar">
          <div className="tool-pills" role="toolbar" aria-label="Alat edit PDF">
            <button
              type="button"
              className={`tool-chip ${activeTool === 'select' ? 'active' : ''}`}
              onClick={() => onToolChange('select')}
              title="Pilih & geser elemen"
            >
              <MousePointer2 size={14} />
              <span>Pilih</span>
            </button>
            <button
              type="button"
              className={`tool-chip ${activeTool === 'text' ? 'active' : ''}`}
              onClick={() => onToolChange('text')}
              title="Klik di halaman untuk tambah teks PDF"
            >
              <Type size={14} />
              <span>Teks</span>
            </button>
            <button
              type="button"
              className={`tool-chip ${activeTool === 'whiteout' ? 'active' : ''}`}
              onClick={() => onToolChange('whiteout')}
              title="Tutup teks lama dengan kotak putih"
            >
              <Eraser size={14} />
              <span>Whiteout</span>
            </button>
            <button
              type="button"
              className={`tool-chip ${activeTool === 'redact' ? 'active' : ''}`}
              onClick={() => onToolChange('redact')}
              title="Blok hitam untuk sensor data pribadi (NIK/rekening)"
            >
              <EyeOff size={14} />
              <span>Sensor</span>
            </button>
            <button
              type="button"
              className={`tool-chip ${activeTool === 'highlight' ? 'active' : ''}`}
              onClick={() => onToolChange('highlight')}
              title="Stabilo bagian penting"
            >
              <Highlighter size={14} />
              <span>Stabilo</span>
            </button>
            <button
              type="button"
              className={`tool-chip ${activeTool === 'draw' ? 'active' : ''}`}
              onClick={() => onToolChange('draw')}
              title="Tanda tangan / coretan bebas"
            >
              <PenTool size={14} />
              <span>TTD</span>
            </button>
          </div>

          <div className="annotator-right">
            <div className="color-dots" aria-label="Warna tinta">
              {COLOR_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`color-dot ${inkColor === c ? 'active' : ''}`}
                  style={{ backgroundColor: c }}
                  onClick={() => {
                    setInkColor(c);
                    if (selectedAnnotation?.type === 'text') {
                      updateSelected({ color: c });
                    }
                  }}
                  aria-label={`Pilih warna ${c}`}
                />
              ))}
            </div>

            <button
              type="button"
              className="cs-icon-btn cs-icon-sm"
              onClick={handleUndo}
              disabled={page.annotations.length === 0}
              title="Batalkan edit terakhir"
            >
              <Undo2 size={14} />
            </button>
          </div>
        </div>
      )}

      <div
        ref={stageRef}
        className={`cs-paper-stage ${showToolbar && !showOriginal ? `is-editing tool-${activeTool}` : ''} ${
          page.annotations.length > 0 ? 'has-annotations' : ''
        }`}
        style={{ '--kd-zoom': zoom } as CSSProperties}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
      >
        <canvas ref={canvasRef} className="cs-paper-canvas" />

        {showToolbar && selectedAnnotation && selectedAnnotation.type !== 'draw' && (
          <div
            className="annotation-selection-outline"
            style={{
              left: `${selectedAnnotation.x * 100}%`,
              top: `${selectedAnnotation.y * 100}%`,
              width: `${Math.max(3, getAnnotationSize(selectedAnnotation).width * 100)}%`,
              height: `${Math.max(3, getAnnotationSize(selectedAnnotation).height * 100)}%`,
            }}
          />
        )}

        {(isScanning || (eraserState === 'pending' && !showOriginal)) && (
          <div className="scan-beam" aria-hidden="true" />
        )}
      </div>

      {showToolbar && activeTool === 'draw' && (
        <div className="kd-sig-bar">
          {latestDrawAnnotation && (
            <button
              type="button"
              className="kd-sig-chip save"
              onClick={handleSaveLatestSignature}
            >
              <BookmarkPlus size={13} />
              <span>Simpan TTD Terakhir</span>
            </button>
          )}
          {savedSignatures.map((sig) => (
            <span key={sig.id} className="kd-sig-chip">
              <button type="button" onClick={() => handleStampSignature(sig)}>
                Tempel {sig.label}
              </button>
              <button
                type="button"
                className="kd-sig-del"
                onClick={() => handleDeleteSavedSignature(sig.id)}
                aria-label={`Hapus ${sig.label}`}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {showToolbar && activeTool !== 'select' && (
        <div className="tool-hint-bar">
          {activeTool === 'text' && 'Ketuk pada kertas untuk menempel teks PDF baru.'}
          {activeTool === 'whiteout' && 'Seret kotak putih untuk menutup teks lama, lalu timpa dengan Teks.'}
          {activeTool === 'redact' && 'Seret kotak hitam untuk menyensor NIK, rekening, atau data rahasia.'}
          {activeTool === 'highlight' && 'Seret di atas teks penting untuk memberi stabilo kuning.'}
          {activeTool === 'draw' && 'Gambar tanda tangan di kertas — bisa disimpan agar tinggal 1 klik tempel.'}
        </div>
      )}

      {showToolbar && selectedAnnotation && (
        <div className="annotation-inspector">
          {selectedAnnotation.type === 'text' ? (
            <>
              <input
                type="text"
                className="inspector-input"
                value={selectedAnnotation.text || ''}
                onChange={(e) => updateSelected({ text: e.target.value })}
                placeholder="Ketik teks di sini..."
              />
              <label className="inspector-size">
                <span>Uk</span>
                <input
                  type="number"
                  min={9}
                  max={36}
                  value={selectedAnnotation.fontSize || 15}
                  onChange={(e) => {
                    const size = Number(e.target.value) || 15;
                    setFontSize(size);
                    updateSelected({ fontSize: size });
                  }}
                />
              </label>
            </>
          ) : (
            <span className="inspector-label">
              {selectedAnnotation.type === 'whiteout'
                ? 'Whiteout'
                : selectedAnnotation.type === 'redact'
                  ? 'Sensor Privasi'
                  : 'Stabilo'}{' '}
              dipilih (seret untuk geser)
            </span>
          )}
          <button
            type="button"
            className="cs-btn cs-btn-ghost cs-btn-sm danger-hover"
            onClick={removeSelected}
            title="Hapus elemen ini"
          >
            <Trash2 size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
