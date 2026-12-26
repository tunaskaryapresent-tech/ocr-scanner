import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { Check, RotateCcw, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { BrushStroke, Point2D, ScannedPage } from '../types/ocr';
import { eraseBrushStroke, traceBrushStroke } from '../engine/brushEraser';
import { prepareEraser, renderDocumentCanvas } from '../utils/documentScanner';

interface BrushEraserOverlayProps {
  page: Pick<ScannedPage, 'image' | 'options'>;
  onApply: (strokes: BrushStroke[]) => void;
  onCancel: () => void;
}

/** Enough detail to zoom in on, without making a phone wait after each stroke */
const WORK_SIZE = 1600;
const MAX_ZOOM = 6;
const ZOOM_STEP = 1.6;

/** Brush radius on the screen, so zooming in makes the brush finer on the paper */
const BRUSHES = [
  { label: 'Kuas kecil', radius: 6 },
  { label: 'Kuas sedang', radius: 12 },
  { label: 'Kuas besar', radius: 22 },
];

interface View {
  scale: number;
  x: number;
  y: number;
}

const FIT: View = { scale: 1, x: 0, y: 0 };

const round = (v: number) => Math.round(v * 1e4) / 1e4;

function copyTo(target: HTMLCanvasElement, source: HTMLCanvasElement): void {
  target.width = source.width;
  target.height = source.height;
  target.getContext('2d', { willReadFrequently: true })?.drawImage(source, 0, 0);
}

/**
 * Lets the user wipe over what the automatic eraser left behind. One finger brushes, two fingers zoom and move
 * the page.
 */
export function BrushEraserOverlay({ page, onApply, onCancel }: BrushEraserOverlayProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const traceRef = useRef<HTMLCanvasElement | null>(null);
  /** The page before any brushing */
  const cleanRef = useRef<HTMLCanvasElement | null>(null);
  const draftRef = useRef<BrushStroke | null>(null);
  const fingersRef = useRef(new Map<number, Point2D>());

  const [isReady, setIsReady] = useState(false);
  const [strokes, setStrokes] = useState<BrushStroke[]>(page.options.brush ?? []);
  const [brushRadius, setBrushRadius] = useState(BRUSHES[1].radius);
  const [view, setView] = useState(FIT);
  /** Where the mouse is, to show the size of the brush there */
  const [hover, setHover] = useState<Point2D | null>(null);

  const drawPage = (list: BrushStroke[]) => {
    const canvas = canvasRef.current;
    if (!canvas || !cleanRef.current) return;
    copyTo(canvas, cleanRef.current);
    for (const stroke of list) eraseBrushStroke(canvas, stroke);
  };

  useEffect(() => {
    let cancelled = false;
    // The pause lets the screen open before the page is worked out
    const timer = window.setTimeout(async () => {
      await prepareEraser(page.image, page.options);
      const clean = await renderDocumentCanvas(page.image, { ...page.options, brush: undefined }, WORK_SIZE);
      if (cancelled || !traceRef.current) return;
      cleanRef.current = clean;
      traceRef.current.width = clean.width;
      traceRef.current.height = clean.height;
      drawPage(page.options.brush ?? []);
      setIsReady(true);
    }, 30);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Keeps the page in sight: centered while it fits, otherwise without empty room beside it */
  const keepInSight = (next: View): View => {
    const wrap = wrapRef.current;
    const stage = stageRef.current;
    if (!wrap || !stage || next.scale <= 1) return FIT;
    const keep = (offset: number, size: number, room: number) => {
      const start = (room - size) / 2;
      const large = size * next.scale;
      if (large <= room) return (size - large) / 2;
      return Math.max(room - large, Math.min(0, start + offset)) - start;
    };
    return {
      scale: next.scale,
      x: keep(next.x, stage.offsetWidth, wrap.clientWidth),
      y: keep(next.y, stage.offsetHeight, wrap.clientHeight),
    };
  };

  /** Zooms while the spot of the page at `from` moves along to `to` on the screen */
  const zoomTo = (factor: number, from: Point2D, to = from) => {
    const wrap = wrapRef.current;
    const stage = stageRef.current;
    if (!wrap || !stage) return;
    const box = wrap.getBoundingClientRect();
    const left = box.left + (box.width - stage.offsetWidth) / 2;
    const top = box.top + (box.height - stage.offsetHeight) / 2;
    setView((v) => {
      const scale = Math.max(1, Math.min(MAX_ZOOM, v.scale * factor));
      const grown = scale / v.scale;
      return keepInSight({
        scale,
        x: to.x - left - (from.x - left - v.x) * grown,
        y: to.y - top - (from.y - top - v.y) * grown,
      });
    });
  };

  const zoomMiddle = (factor: number) => {
    const box = wrapRef.current?.getBoundingClientRect();
    if (box) zoomTo(factor, { x: box.left + box.width / 2, y: box.top + box.height / 2 });
  };

  useEffect(() => {
    const wrap = wrapRef.current;
    // Not as a React handler: only this one may stop the window itself from zooming
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey) zoomTo(Math.exp(-e.deltaY * 0.004), { x: e.clientX, y: e.clientY });
      else setView((v) => keepInSight({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    wrap?.addEventListener('wheel', onWheel, { passive: false });
    return () => wrap?.removeEventListener('wheel', onWheel);
  }, []);

  const pointOnPage = (e: PointerEvent): Point2D => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: round((e.clientX - rect.left) / rect.width), y: round((e.clientY - rect.top) / rect.height) };
  };

  const drawTrace = () => {
    const trace = traceRef.current;
    const ctx = trace?.getContext('2d');
    if (!trace || !ctx) return;
    ctx.clearRect(0, 0, trace.width, trace.height);
    ctx.fillStyle = '#1967ff';
    ctx.strokeStyle = '#1967ff';
    if (draftRef.current) traceBrushStroke(ctx, draftRef.current, trace.width, trace.height);
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!isReady || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const fingers = fingersRef.current;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 1) {
      const rect = canvasRef.current!.getBoundingClientRect();
      draftRef.current = {
        radius: round(brushRadius / Math.max(rect.width, rect.height)),
        points: [pointOnPage(e)],
      };
    } else {
      // A second finger means zooming, so what the first one has drawn was not meant
      draftRef.current = null;
    }
    drawTrace();
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') setHover({ x: e.clientX, y: e.clientY });
    const fingers = fingersRef.current;
    const before = fingers.get(e.pointerId);
    if (!before) return;
    const now = { x: e.clientX, y: e.clientY };
    fingers.set(e.pointerId, now);
    const draft = draftRef.current;
    if (draft) {
      const next = pointOnPage(e);
      const last = draft.points[draft.points.length - 1];
      if (Math.hypot(next.x - last.x, next.y - last.y) < draft.radius * 0.2) return;
      draft.points.push(next);
      drawTrace();
      return;
    }
    if (fingers.size !== 2) return;
    const other = [...fingers].find(([id]) => id !== e.pointerId)![1];
    const middle = (p: Point2D) => ({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 });
    const spread = (p: Point2D) => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y));
    zoomTo(spread(now) / spread(before), middle(before), middle(now));
  };

  const handlePointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (!fingersRef.current.delete(e.pointerId)) return;
    const draft = draftRef.current;
    draftRef.current = null;
    // The phone took over the gesture, for example for an incoming call
    if (draft && e.type === 'pointerup' && canvasRef.current) {
      eraseBrushStroke(canvasRef.current, draft);
      setStrokes((prev) => [...prev, draft]);
    }
    drawTrace();
  };

  const showStrokes = (list: BrushStroke[]) => {
    setStrokes(list);
    drawPage(list);
  };

  return (
    <div className="kd-crop-overlay" role="dialog" aria-modal="true" aria-label="Kuas Hapus">
      <div className="kd-crop-header">
        <button type="button" className="kd-cam-circle-btn" onClick={onCancel} aria-label="Batal">
          <X size={20} />
        </button>
        <div className="kd-crop-head-title">
          <strong>Kuas Hapus</strong>
          <span>Usap sisa coretan. Cubit dengan 2 jari untuk memperbesar.</span>
        </div>
        <button
          type="button"
          className="kd-crop-apply-top"
          onClick={() => onApply(strokes)}
          disabled={!isReady}
          aria-label="Selesai"
        >
          <Check size={18} />
        </button>
      </div>

      <div
        ref={wrapRef}
        className="kd-brush-stage-wrap"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onPointerLeave={() => setHover(null)}
      >
        <div
          ref={stageRef}
          className="kd-brush-stage"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        >
          <canvas ref={canvasRef} className="kd-brush-page" hidden={!isReady} />
          <canvas ref={traceRef} className="kd-brush-trace" aria-hidden="true" />
        </div>
        {!isReady && (
          <p className="kd-brush-wait" role="status">
            Menyiapkan halaman...
          </p>
        )}
        {hover && isReady && (
          <span
            className="kd-brush-ring"
            style={{ left: hover.x, top: hover.y, width: brushRadius * 2, height: brushRadius * 2 }}
          />
        )}
      </div>

      <div className="kd-brush-footer">
        <div className="kd-brush-row">
          <div className="kd-brush-sizes" role="radiogroup" aria-label="Ukuran kuas">
            {BRUSHES.map(({ label, radius }) => (
              <button
                key={radius}
                type="button"
                role="radio"
                aria-checked={brushRadius === radius}
                aria-label={label}
                title={label}
                className={`kd-brush-size ${brushRadius === radius ? 'active' : ''}`}
                onClick={() => setBrushRadius(radius)}
              >
                <span style={{ width: radius * 1.3, height: radius * 1.3 }} />
              </button>
            ))}
          </div>
          <div className="kd-brush-sizes">
            <button
              type="button"
              className="kd-brush-size"
              onClick={() => zoomMiddle(1 / ZOOM_STEP)}
              disabled={view.scale <= 1}
              aria-label="Perkecil"
            >
              <ZoomOut size={18} />
            </button>
            <button
              type="button"
              className="kd-brush-size"
              onClick={() => zoomMiddle(ZOOM_STEP)}
              disabled={view.scale >= MAX_ZOOM}
              aria-label="Perbesar"
            >
              <ZoomIn size={18} />
            </button>
          </div>
        </div>
        <div className="kd-brush-actions">
          <button
            type="button"
            className="kd-crop-foot-btn"
            disabled={!isReady || strokes.length === 0}
            onClick={() => showStrokes(strokes.slice(0, -1))}
          >
            <Undo2 size={15} />
            <span>Urungkan</span>
          </button>
          <button
            type="button"
            className="kd-crop-foot-btn"
            disabled={!isReady || strokes.length === 0}
            onClick={() => showStrokes([])}
          >
            <RotateCcw size={15} />
            <span>Ulang dari awal</span>
          </button>
          <button
            type="button"
            className="kd-crop-foot-btn primary"
            disabled={!isReady}
            onClick={() => onApply(strokes)}
          >
            <Check size={15} />
            <span>Selesai</span>
          </button>
        </div>
      </div>
    </div>
  );
}
