import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Maximize2,
  RotateCcw,
  RotateCw,
  Sparkles,
} from 'lucide-react';
import { FULL_QUAD, type DocumentQuad } from '../types/ocr';
import { detectDocumentQuad, renderRotatedCanvas } from '../utils/documentScanner';

interface CropScreenProps {
  image: HTMLImageElement;
  initialRotation: 0 | 90 | 180 | 270;
  initialQuad: DocumentQuad;
  autoDetected: boolean;
  onCancel: () => void;
  onConfirm: (quad: DocumentQuad, rotation: 0 | 90 | 180 | 270) => void;
}

export function CropScreen({
  image,
  initialRotation,
  initialQuad,
  autoDetected,
  onCancel,
  onConfirm,
}: CropScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(initialRotation);
  const [quad, setQuad] = useState<DocumentQuad>(initialQuad);
  const [activeHandle, setActiveHandle] = useState<number | null>(null);
  const [isFull, setIsFull] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rotated = renderRotatedCanvas(image, rotation, 1400);
    canvas.width = rotated.width;
    canvas.height = rotated.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(rotated, 0, 0);
    }
  }, [image, rotation]);

  const handleRotate = (delta: 90 | -90) => {
    const nextRot = ((rotation + delta + 360) % 360) as 0 | 90 | 180 | 270;
    setRotation(nextRot);
    const detected = detectDocumentQuad(image, nextRot);
    setQuad(detected.quad);
    setIsFull(false);
  };

  const handleToggleAutoFull = () => {
    if (isFull) {
      const detected = detectDocumentQuad(image, rotation);
      setQuad(detected.quad);
      setIsFull(false);
    } else {
      setQuad(FULL_QUAD);
      setIsFull(true);
    }
  };

  const updatePointFromEvent = (idx: number, e: PointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setIsFull(false);
    setQuad((prev) => {
      const next: DocumentQuad = [{ ...prev[0] }, { ...prev[1] }, { ...prev[2] }, { ...prev[3] }];
      next[idx] = { x, y };
      return next;
    });
  };

  const polyPoints = quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ');
  const maskPath = `M 0 0 H 100 V 100 H 0 Z M ${quad[0].x * 100} ${quad[0].y * 100} L ${quad[1].x * 100} ${quad[1].y * 100} L ${quad[2].x * 100} ${quad[2].y * 100} L ${quad[3].x * 100} ${quad[3].y * 100} Z`;

  return (
    <div className="cs-crop-screen">
      <div className="cs-dark-topbar">
        <button type="button" className="cs-dark-btn" onClick={onCancel}>
          <ArrowLeft size={19} />
          <span>Kembali</span>
        </button>

        <div className="cs-crop-title">
          <strong>Sesuaikan Tepi Kertas</strong>
          {autoDetected && <span className="cs-auto-chip">Auto-Crop Aktif</span>}
        </div>

        <span className="cs-dark-spacer" />
      </div>

      <div className="cs-crop-canvas-area">
        <div
          ref={stageRef}
          className="cs-quad-stage"
          onPointerMove={(e) => {
            if (activeHandle !== null) updatePointFromEvent(activeHandle, e);
          }}
          onPointerUp={() => setActiveHandle(null)}
          onPointerCancel={() => setActiveHandle(null)}
        >
          <canvas ref={canvasRef} className="cs-crop-canvas" />

          <svg className="cs-quad-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={maskPath} fill="rgba(7, 11, 18, 0.58)" fillRule="evenodd" />
            <polygon
              points={polyPoints}
              fill="rgba(25, 181, 150, 0.09)"
              stroke="#19b596"
              strokeWidth="0.7"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {quad.map((pt, idx) => (
            <button
              key={idx}
              type="button"
              className={`cs-quad-handle ${activeHandle === idx ? 'dragging' : ''}`}
              style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                setActiveHandle(idx);
              }}
              aria-label={`Sudut kertas ${idx + 1}`}
            >
              <span className="cs-quad-dot" />
            </button>
          ))}
        </div>
      </div>

      <div className="cs-crop-dock">
        <button type="button" className="cs-dock-action" onClick={() => handleRotate(-90)}>
          <RotateCcw size={19} />
          <span>Kiri</span>
        </button>

        <button type="button" className="cs-dock-action" onClick={handleToggleAutoFull}>
          {isFull ? <Sparkles size={19} /> : <Maximize2 size={19} />}
          <span>{isFull ? 'Auto' : 'Penuh'}</span>
        </button>

        <button type="button" className="cs-dock-action" onClick={() => handleRotate(90)}>
          <RotateCw size={19} />
          <span>Kanan</span>
        </button>

        <button
          type="button"
          className="cs-crop-confirm-btn"
          onClick={() => onConfirm(quad, rotation)}
        >
          <Check size={20} />
          <span>Lanjut</span>
        </button>
      </div>
    </div>
  );
}
