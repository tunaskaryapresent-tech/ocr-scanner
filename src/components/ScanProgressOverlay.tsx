import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { FULL_QUAD, type DocumentQuad } from '../types/ocr';

export interface ScanJob {
  id: number;
  /** Photo being worked on; null while Google's scanner is open or still handing over its pages */
  file: File | null;
  done: number;
  total: number;
  /** False for pages that arrive already cropped */
  cropping: boolean;
  /** Corners found, shown for a moment before the photo opens */
  foundQuad: DocumentQuad | null;
}

const OUTLINE_MS = 420;
/** How long the found corners stay on screen, including the outline animation */
export const FOUND_QUAD_MS = 620;

/** Moves the outline from the photo's edges to the corners that were found */
function useOutline(target: DocumentQuad | null): DocumentQuad | null {
  const [outline, setOutline] = useState<DocumentQuad | null>(null);
  useEffect(() => {
    if (!target) {
      setOutline(null);
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOutline(target);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - start) / OUTLINE_MS));
      const eased = 1 - (1 - t) ** 3;
      setOutline(
        target.map((p, i) => ({
          x: FULL_QUAD[i].x + (p.x - FULL_QUAD[i].x) * eased,
          y: FULL_QUAD[i].y + (p.y - FULL_QUAD[i].y) * eased,
        })) as DocumentQuad,
      );
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return outline;
}

/**
 * Covers the app from the moment a photo is taken until it opens in the editor, so the dashboard never
 * shows in between. Closing it only hides it: the pages still open when they are ready.
 */
export function ScanProgressOverlay({ job, onHide }: { job: ScanJob; onHide: () => void }) {
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const outline = useOutline(job.foundQuad);

  useEffect(() => {
    if (!job.file) {
      setPhotoUrl(null);
      return;
    }
    const url = URL.createObjectURL(job.file);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [job.file]);

  const points = outline?.map((p) => `${p.x * 100},${p.y * 100}`).join(' ');
  const corners = outline?.map((p) => `${p.x * 100} ${p.y * 100}`).join(' L ');
  const title = !job.file
    ? 'Menyiapkan dokumen...'
    : job.foundQuad
      ? 'Tepi dokumen ditemukan'
      : job.cropping
        ? 'Merapikan dokumen...'
        : 'Membuka halaman...';

  return (
    <div className="kd-scan-progress" role="dialog" aria-modal="true" aria-label="Memproses foto">
      <button
        type="button"
        className="kd-cam-circle-btn kd-scan-progress-close"
        onClick={onHide}
        aria-label="Sembunyikan"
      >
        <X size={20} />
      </button>

      <div className="kd-scan-progress-stage">
        {photoUrl ? (
          <div className="kd-scan-progress-photo">
            <img
              src={photoUrl}
              alt=""
              onError={(e) => {
                e.currentTarget.style.visibility = 'hidden';
              }}
            />
            {outline ? (
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <path
                  d={`M 0 0 H 100 V 100 H 0 Z M ${corners} Z`}
                  fill="rgba(7, 12, 24, 0.56)"
                  fillRule="evenodd"
                />
                <polygon
                  points={points}
                  fill="none"
                  stroke="#3b82f6"
                  strokeWidth="3"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            ) : (
              job.cropping && <span className="kd-scan-progress-beam" aria-hidden="true" />
            )}
          </div>
        ) : (
          <span className="kd-splash-spinner" />
        )}
      </div>

      <div className="kd-scan-progress-foot" role="status">
        <strong>{title}</strong>
        {job.total > 1 && (
          <>
            <span>
              Halaman {Math.min(job.done + 1, job.total)} dari {job.total}
            </span>
            <div className="kd-scan-progress-bar">
              <i style={{ transform: `scaleX(${job.done / job.total})` }} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
