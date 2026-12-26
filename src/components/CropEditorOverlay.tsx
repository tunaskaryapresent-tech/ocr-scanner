import { useEffect, useRef, useState } from 'react';
import { Check, Eye, Maximize2, Sparkles, X } from 'lucide-react';
import { FULL_QUAD, type DocumentQuad, type FilterMode, type ScannedPage } from '../types/ocr';
import { detectDocumentQuadAsync, renderDocumentCanvas } from '../utils/documentScanner';
import { rotatedSize } from '../engine/perspectiveCorrection';

interface CropEditorOverlayProps {
  page: Pick<ScannedPage, 'image' | 'options'>;
  onApply: (quad: DocumentQuad) => void;
  onCancel: () => void;
}

/** Size at which the photo and the preview are shown */
const VIEW_SIZE = 1200;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Interactive 4-Corner Perspective Crop Editor (Touch & Mouse friendly).
 * Lets the user fine-tune the 4 corners of any document after capture,
 * re-run Auto-Detect, or reset to Full Photo.
 */
export function CropEditorOverlay({ page, onApply, onCancel }: CropEditorOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [quad, setQuad] = useState<DocumentQuad>(() =>
    page.options.quad
      ? (page.options.quad.map((p) => ({ x: p.x, y: p.y })) as DocumentQuad)
      : ([
          { x: 0.08, y: 0.08 },
          { x: 0.92, y: 0.08 },
          { x: 0.92, y: 0.92 },
          { x: 0.08, y: 0.92 },
        ] as DocumentQuad),
  );
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [livePreviewUrl, setLivePreviewUrl] = useState<string | null>(null);
  const [isAutoDetecting, setIsAutoDetecting] = useState(false);

  const draw = (corners: DocumentQuad, filter: FilterMode) =>
    renderDocumentCanvas(
      page.image,
      { filter, contrast: 0, sharpness: 0, rotation: page.options.rotation, quad: corners },
      VIEW_SIZE,
    );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || isPreviewing) return;
    let cancelled = false;
    // The corners are in place at once, the photo follows as soon as it is drawn
    const { width, height } = rotatedSize(page.image, page.options.rotation, VIEW_SIZE);
    canvas.width = width;
    canvas.height = height;
    void draw(FULL_QUAD, 'none').then((photo) => {
      if (!cancelled) canvas.getContext('2d')?.drawImage(photo, 0, 0);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.image, page.options.rotation, isPreviewing]);

  // Draw magnified precision loupe whenever user drags a corner handle
  useEffect(() => {
    if (draggingIdx === null) return;
    const src = canvasRef.current;
    const loupe = loupeRef.current;
    if (!src || !loupe) return;
    const lCtx = loupe.getContext('2d');
    if (!lCtx) return;

    const pt = quad[draggingIdx];
    const cx = pt.x * src.width;
    const cy = pt.y * src.height;
    const zoomRadius = Math.max(36, Math.round(Math.min(src.width, src.height) * 0.075));

    loupe.width = 112;
    loupe.height = 112;
    lCtx.fillStyle = '#0f172a';
    lCtx.fillRect(0, 0, 112, 112);
    lCtx.drawImage(
      src,
      cx - zoomRadius,
      cy - zoomRadius,
      zoomRadius * 2,
      zoomRadius * 2,
      0,
      0,
      112,
      112,
    );
    // Crisp crosshair center
    lCtx.strokeStyle = '#3b82f6';
    lCtx.lineWidth = 1.5;
    lCtx.beginPath();
    lCtx.moveTo(56, 34);
    lCtx.lineTo(56, 78);
    lCtx.moveTo(34, 56);
    lCtx.lineTo(78, 56);
    lCtx.stroke();
  }, [draggingIdx, quad]);

  // Draws the perspective preview when it is turned on, and again when the corners change meanwhile
  useEffect(() => {
    if (!isPreviewing) {
      setLivePreviewUrl(null);
      return;
    }
    let cancelled = false;
    draw(quad, page.options.filter)
      .then((preview) => {
        if (!cancelled) setLivePreviewUrl(preview.toDataURL('image/jpeg', 0.84));
      })
      .catch(() => {
        if (!cancelled) setIsPreviewing(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quad, isPreviewing]);

  const updatePointFromEvent = (idx: number, clientX: number, clientY: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = clamp01((clientX - rect.left) / rect.width);
    const ny = clamp01((clientY - rect.top) / rect.height);

    setQuad((prev) => {
      const next = prev.map((p, i) => (i === idx ? { x: nx, y: ny } : p)) as DocumentQuad;
      return next;
    });
  };

  const handleAutoDetect = async () => {
    if (isAutoDetecting) return;
    setIsAutoDetecting(true);
    try {
      const detected = await detectDocumentQuadAsync(page.image, page.options.rotation);
      setQuad(detected.quad.map((p) => ({ x: p.x, y: p.y })) as DocumentQuad);
    } finally {
      setIsAutoDetecting(false);
    }
  };

  const handleFull = () => {
    setQuad(FULL_QUAD.map((p) => ({ x: p.x, y: p.y })) as DocumentQuad);
  };

  const polyPoints = quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ');
  const outerMaskPath = `M 0 0 H 100 V 100 H 0 Z M ${quad[0].x * 100} ${quad[0].y * 100} L ${quad[1].x * 100} ${quad[1].y * 100} L ${quad[2].x * 100} ${quad[2].y * 100} L ${quad[3].x * 100} ${quad[3].y * 100} Z`;

  return (
    <div className="kd-crop-overlay" role="dialog" aria-modal="true" aria-label="Edit Crop 4 Sudut">
      <div className="kd-crop-header">
        <button type="button" className="kd-cam-circle-btn" onClick={onCancel} aria-label="Batal">
          <X size={20} />
        </button>
        <div className="kd-crop-head-title">
          <strong>Atur Sudut Crop</strong>
          <span>Geser 4 titik biru agar tepi dokumen sejajar</span>
        </div>
        <button
          type="button"
          className="kd-crop-apply-top"
          onClick={() => onApply(quad)}
          aria-label="Terapkan crop"
        >
          <Check size={18} />
        </button>
      </div>

      <div className="kd-crop-stage-wrap">
        {draggingIdx !== null && (
          <div
            className={`kd-crop-loupe ${quad[draggingIdx].x < 0.5 ? 'right' : 'left'}`}
            aria-hidden="true"
          >
            <canvas ref={loupeRef} />
          </div>
        )}

        {isPreviewing && livePreviewUrl ? (
          <div className="kd-crop-live-preview">
            <img src={livePreviewUrl} alt="Preview hasil crop" />
          </div>
        ) : (
          <div ref={stageRef} className="kd-crop-stage">
            <canvas ref={canvasRef} className="kd-crop-canvas" />

            <svg
              className="kd-crop-svg"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path d={outerMaskPath} fill="rgba(7, 12, 24, 0.56)" fillRule="evenodd" />
              <polygon
                points={polyPoints}
                fill="none"
                stroke="#3b82f6"
                strokeWidth="0.7"
                vectorEffect="non-scaling-stroke"
              />
            </svg>

            {quad.map((pt, idx) => (
              <button
                key={idx}
                type="button"
                className={`kd-crop-handle ${draggingIdx === idx ? 'dragging' : ''}`}
                // A straightened page can have corners outside the photo: keep their handles within reach
                style={{ left: `${clamp01(pt.x) * 100}%`, top: `${clamp01(pt.y) * 100}%` }}
                aria-label={`Sudut ${idx + 1}`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDraggingIdx(idx);
                  updatePointFromEvent(idx, e.clientX, e.clientY);
                }}
                onPointerMove={(e) => {
                  if (draggingIdx !== idx) return;
                  e.preventDefault();
                  updatePointFromEvent(idx, e.clientX, e.clientY);
                }}
                onPointerUp={(e) => {
                  if (draggingIdx === idx) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                    setDraggingIdx(null);
                  }
                }}
              >
                <span className="kd-crop-handle-dot" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="kd-crop-footer">
        <button
          type="button"
          className="kd-crop-foot-btn"
          disabled={isAutoDetecting}
          onClick={() => void handleAutoDetect()}
        >
          <Sparkles size={15} />
          <span>{isAutoDetecting ? 'AI...' : 'Auto'}</span>
        </button>
        <button type="button" className="kd-crop-foot-btn" onClick={() => setIsPreviewing((v) => !v)}>
          <Eye size={15} />
          <span>{isPreviewing ? 'Edit' : 'Preview'}</span>
        </button>
        <button type="button" className="kd-crop-foot-btn" onClick={handleFull}>
          <Maximize2 size={15} />
          <span>Penuh</span>
        </button>
        <button type="button" className="kd-crop-foot-btn primary" onClick={() => onApply(quad)}>
          <Check size={15} />
          <span>Selesai</span>
        </button>
      </div>
    </div>
  );
}
