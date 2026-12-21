import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { Check, Maximize2, Sparkles, X } from 'lucide-react';
import { FULL_QUAD, type DocumentQuad } from '../types/ocr';
import { renderRotatedCanvas } from '../utils/documentScanner';

interface QuadCropOverlayProps {
  image: HTMLImageElement;
  rotation: 0 | 90 | 180 | 270;
  initialQuad: DocumentQuad;
  onAutoDetect: () => DocumentQuad;
  onApply: (quad: DocumentQuad) => void;
  onCancel: () => void;
}

export function QuadCropOverlay({
  image,
  rotation,
  initialQuad,
  onAutoDetect,
  onApply,
  onCancel,
}: QuadCropOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [quad, setQuad] = useState<DocumentQuad>(initialQuad);
  const [activeHandle, setActiveHandle] = useState<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rotated = renderRotatedCanvas(image, rotation, 1200);
    canvas.width = rotated.width;
    canvas.height = rotated.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(rotated, 0, 0);
    }
  }, [image, rotation]);

  const updatePointFromEvent = (idx: number, e: PointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setQuad((prev) => {
      const next: DocumentQuad = [{ ...prev[0] }, { ...prev[1] }, { ...prev[2] }, { ...prev[3] }];
      next[idx] = { x, y };
      return next;
    });
  };

  const handlePointerDown = (idx: number, e: PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setActiveHandle(idx);
  };

  const handleStageMove = (e: PointerEvent<HTMLDivElement>) => {
    if (activeHandle === null) return;
    updatePointFromEvent(activeHandle, e);
  };

  const handleStageUp = () => {
    setActiveHandle(null);
  };

  const polyPoints = quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ');
  const maskPath = `M 0 0 H 100 V 100 H 0 Z M ${quad[0].x * 100} ${quad[0].y * 100} L ${quad[1].x * 100} ${quad[1].y * 100} L ${quad[2].x * 100} ${quad[2].y * 100} L ${quad[3].x * 100} ${quad[3].y * 100} Z`;

  return (
    <div className="quad-editor-wrap">
      <div
        ref={stageRef}
        className="quad-stage"
        onPointerMove={handleStageMove}
        onPointerUp={handleStageUp}
        onPointerCancel={handleStageUp}
      >
        <canvas ref={canvasRef} className="preview-canvas" />

        <svg className="quad-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d={maskPath} fill="rgba(7, 11, 20, 0.56)" fillRule="evenodd" />
          <polygon
            points={polyPoints}
            fill="rgba(14, 165, 233, 0.08)"
            stroke="#38bdf8"
            strokeWidth="0.65"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {quad.map((pt, idx) => (
          <button
            key={idx}
            type="button"
            className={`quad-handle ${activeHandle === idx ? 'dragging' : ''}`}
            style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
            onPointerDown={(e) => handlePointerDown(idx, e)}
            aria-label={`Sudut kertas ${idx + 1}`}
          >
            <span className="quad-handle-dot" />
          </button>
        ))}
      </div>

      <div className="quad-toolbar">
        <div className="quad-toolbar-left">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setQuad(onAutoDetect())}
          >
            <Sparkles size={14} />
            <span>Deteksi Ulang</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setQuad(FULL_QUAD)}
          >
            <Maximize2 size={14} />
            <span>Penuh</span>
          </button>
        </div>

        <div className="quad-toolbar-right">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
            <X size={14} />
            <span>Batal</span>
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onApply(quad)}>
            <Check size={14} />
            <span>Terapkan & Ratakan</span>
          </button>
        </div>
      </div>
    </div>
  );
}
