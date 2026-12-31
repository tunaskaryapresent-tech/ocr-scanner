import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';
import {
  openWatermarkPreview,
  type WatermarkColor,
  type WatermarkPosition,
  type WatermarkPreviewSource,
} from '../utils/pdfTools';

interface WatermarkPreviewProps {
  file: File;
  text: string;
  opacity: number;
  color: WatermarkColor;
  position: WatermarkPosition;
}

const SMALL_LONG_SIDE = 1200;
const LARGE_LONG_SIDE = 2000;

/** Shows a page of the chosen PDF with the watermark exactly as it will be saved. */
export function WatermarkPreview({ file, text, opacity, color, position }: WatermarkPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [source, setSource] = useState<WatermarkPreviewSource | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [isLarge, setIsLarge] = useState(false);
  const [isDrawn, setIsDrawn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    setSource(null);
    setPageIndex(0);
    setIsDrawn(false);
    setError(null);
    openWatermarkPreview(file)
      .then((opened) => {
        if (isCurrent) setSource(opened);
      })
      .catch((err) => {
        if (isCurrent) setError(err instanceof Error ? err.message : 'PDF tidak bisa dibuka.');
      });
    return () => {
      isCurrent = false;
    };
  }, [file]);

  useEffect(() => {
    if (!source) return;
    let isCurrent = true;
    // Waits a moment, so typing and dragging do not draw every step
    const timer = window.setTimeout(() => {
      source
        .render(
          pageIndex,
          text,
          { opacity, color, position },
          isLarge ? LARGE_LONG_SIDE : SMALL_LONG_SIDE,
        )
        .then((page) => {
          const canvas = canvasRef.current;
          if (!isCurrent || !canvas) return;
          canvas.width = page.width;
          canvas.height = page.height;
          canvas.getContext('2d')?.drawImage(page, 0, 0);
          setIsDrawn(true);
          setError(null);
        })
        .catch((err) => {
          console.error('[klikdo-pdf] Watermark preview failed:', err);
          if (isCurrent) setError('Preview halaman ini tidak bisa ditampilkan.');
        });
    }, 120);
    return () => {
      isCurrent = false;
      window.clearTimeout(timer);
    };
  }, [source, pageIndex, text, opacity, color, position, isLarge]);

  const pageCount = source?.pageCount ?? 0;

  return (
    <div className={`kd-wm-preview ${isLarge ? 'is-large' : ''}`}>
      <div className="kd-wm-stage">
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          !isDrawn && <p>Menyiapkan preview...</p>
        )}
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Preview watermark halaman ${pageIndex + 1}`}
          style={!isDrawn || error !== null ? { display: 'none' } : undefined}
        />
      </div>
      {pageCount > 0 && (
        <div className="kd-wm-bar">
          <div className="kd-wm-pages">
            {pageCount > 1 && (
              <button
                type="button"
                className="cs-icon-btn cs-icon-sm"
                aria-label="Halaman sebelumnya"
                disabled={pageIndex === 0}
                onClick={() => setPageIndex((i) => i - 1)}
              >
                <ChevronLeft size={16} />
              </button>
            )}
            <span>
              Halaman {pageIndex + 1} dari {pageCount}
            </span>
            {pageCount > 1 && (
              <button
                type="button"
                className="cs-icon-btn cs-icon-sm"
                aria-label="Halaman berikutnya"
                disabled={pageIndex >= pageCount - 1}
                onClick={() => setPageIndex((i) => i + 1)}
              >
                <ChevronRight size={16} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="cs-btn cs-btn-ghost cs-btn-sm"
            onClick={() => setIsLarge((v) => !v)}
          >
            {isLarge ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
            <span>{isLarge ? 'Perkecil' : 'Perbesar'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
