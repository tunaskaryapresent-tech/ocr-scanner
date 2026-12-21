import { useEffect, useRef, useState } from 'react';
import { Check, Maximize2, Sparkles, X } from 'lucide-react';
import { FULL_QUAD, type DocumentQuad, type ScannedPage } from '../types/ocr';
import { detectDocumentQuad, renderRotatedCanvas } from '../utils/documentScanner';

interface CropEditorOverlayProps {
  page: ScannedPage;
  onApply: (quad: DocumentQuad) => void;
  onCancel: () => void;
}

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

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rotated = renderRotatedCanvas(page.image, page.options.rotation, 1100);
    canvas.width = rotated.width;
    canvas.height = rotated.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(rotated, 0, 0);
    }
  }, [page.image, page.options.rotation]);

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

  const handleAutoDetect = () => {
    const detected = detectDocumentQuad(page.image, page.options.rotation);
    setQuad(detected.quad.map((p) => ({ x: p.x, y: p.y })) as DocumentQuad);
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
              style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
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
      </div>

      <div className="kd-crop-footer">
        <button type="button" className="kd-crop-foot-btn" onClick={handleAutoDetect}>
          <Sparkles size={16} />
          <span>Auto Deteksi</span>
        </button>
        <button type="button" className="kd-crop-foot-btn" onClick={handleFull}>
          <Maximize2 size={16} />
          <span>Penuh</span>
        </button>
        <button type="button" className="kd-crop-foot-btn primary" onClick={() => onApply(quad)}>
          <Check size={16} />
          <span>Terapkan Crop</span>
        </button>
      </div>
    </div>
  );
}
