import { useEffect, useRef, useState } from 'react';
import {
  RefreshCw,
  X,
  AlertCircle,
  Image as ImageIcon,
  Check,
  Trash2,
  Sparkles,
} from 'lucide-react';
import type { DocumentQuad } from '../types/ocr';
import { detectDocumentQuadFromVideo } from '../utils/documentScanner';

export type CameraCaptureMode = 'document' | 'idcard' | 'batch';

interface CapturedShot {
  id: string;
  file: File;
  thumbUrl: string;
}

interface CameraModalProps {
  isOpen: boolean;
  initialBatchMode?: boolean;
  onClose: () => void;
  onCaptureBatch: (files: File[], mode: CameraCaptureMode) => void;
  onPickGallery: () => void;
}

function mapVideoQuadToViewport(
  quad: DocumentQuad,
  video: HTMLVideoElement,
  container: HTMLElement,
): DocumentQuad {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const cw = container.clientWidth;
  const ch = container.clientHeight;
  if (!vw || !vh || !cw || !ch) return quad;

  const scale = Math.max(cw / vw, ch / vh);
  const renderedW = vw * scale;
  const renderedH = vh * scale;
  const offsetX = (cw - renderedW) * 0.5;
  const offsetY = (ch - renderedH) * 0.5;

  return quad.map((pt) => ({
    x: (pt.x * renderedW + offsetX) / cw,
    y: (pt.y * renderedH + offsetY) / ch,
  })) as DocumentQuad;
}

export function CameraModal({
  isOpen,
  initialBatchMode = false,
  onClose,
  onCaptureBatch,
  onPickGallery,
}: CameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const smoothedQuadRef = useRef<DocumentQuad | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [captureMode, setCaptureMode] = useState<CameraCaptureMode>(
    initialBatchMode ? 'batch' : 'document',
  );
  const [shots, setShots] = useState<CapturedShot[]>([]);
  const [showQueue, setShowQueue] = useState(false);
  const [flashActive, setFlashActive] = useState(false);
  const [liveQuad, setLiveQuad] = useState<DocumentQuad | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);

  const isBatch = captureMode === 'batch';

  useEffect(() => {
    if (isOpen) {
      setCaptureMode(initialBatchMode ? 'batch' : 'document');
      setShowQueue(false);
      setLiveQuad(null);
      smoothedQuadRef.current = null;
    } else {
      setShots((prev) => {
        prev.forEach((s) => URL.revokeObjectURL(s.thumbUrl));
        return [];
      });
    }
  }, [isOpen, initialBatchMode]);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    setError(null);
    setIsReady(false);
    setLiveQuad(null);
    smoothedQuadRef.current = null;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Browser ini tidak mendukung akses kamera atau halaman belum menggunakan HTTPS.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setIsReady(true);
        }
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Izin kamera ditolak. Aktifkan izin kamera pada pengaturan browser Anda.'
            : 'Tidak dapat membuka kamera. Pastikan kamera tidak sedang digunakan aplikasi lain.';
        setError(msg);
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, [isOpen, facingMode]);

  // Real-time live object detection for Paper, e-KTP, SIM, Cards
  useEffect(() => {
    if (!isOpen || !isReady || error) return;

    if (!scratchCanvasRef.current) {
      scratchCanvasRef.current = document.createElement('canvas');
    }

    let missStreak = 0;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const stage = stageRef.current;
      const scratch = scratchCanvasRef.current;
      if (!video || !stage || !scratch || video.readyState < 2) return;

      const res = detectDocumentQuadFromVideo(video, scratch);
      if (res.detected) {
        missStreak = 0;
        const mapped = mapVideoQuadToViewport(res.quad, video, stage);
        const prev = smoothedQuadRef.current;
        if (prev) {
          const alpha = 0.42;
          const next = mapped.map((p, i) => ({
            x: prev[i].x + (p.x - prev[i].x) * alpha,
            y: prev[i].y + (p.y - prev[i].y) * alpha,
          })) as DocumentQuad;
          smoothedQuadRef.current = next;
          setLiveQuad(next);
        } else {
          smoothedQuadRef.current = mapped;
          setLiveQuad(mapped);
        }
      } else {
        missStreak++;
        if (missStreak >= 3) {
          smoothedQuadRef.current = null;
          setLiveQuad(null);
        }
      }
    }, 200);

    return () => window.clearInterval(timer);
  }, [isOpen, isReady, error]);

  if (!isOpen) return null;

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || !isReady || video.videoWidth === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    setFlashActive(true);
    window.setTimeout(() => setFlashActive(false), 140);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const idx = shots.length + 1;
        const prefix = captureMode === 'idcard' ? 'Scan_KTP' : 'KlikDo';
        const file = new File([blob], `${prefix}_${idx}_${stamp}.jpg`, { type: 'image/jpeg' });

        if (!isBatch) {
          onCaptureBatch([file], captureMode);
          onClose();
        } else {
          const thumbUrl = URL.createObjectURL(blob);
          setShots((prev) => [
            ...prev,
            {
              id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              file,
              thumbUrl,
            },
          ]);
        }
      },
      'image/jpeg',
      0.93,
    );
  };

  const handleRemoveShot = (id: string) => {
    setShots((prev) => {
      const target = prev.find((s) => s.id === id);
      if (target) URL.revokeObjectURL(target.thumbUrl);
      const next = prev.filter((s) => s.id !== id);
      if (next.length === 0) setShowQueue(false);
      return next;
    });
  };

  const handleFinishBatch = () => {
    if (shots.length === 0) return;
    const files = shots.map((s) => s.file);
    shots.forEach((s) => URL.revokeObjectURL(s.thumbUrl));
    setShots([]);
    onCaptureBatch(files, 'batch');
    onClose();
  };

  const latestShot = shots[shots.length - 1] || null;
  const livePolyPoints = liveQuad
    ? liveQuad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')
    : '';

  return (
    <div className="kd-camera-screen" role="dialog" aria-modal="true" aria-label="Kamera KlikDo">
      {/* Top Overlay Bar matching KlikDo camera mockup */}
      <div className="kd-cam-top">
        <button type="button" className="kd-cam-circle-btn" onClick={onClose} aria-label="Tutup">
          <X size={20} />
        </button>

        <span className={`kd-cam-status ${liveQuad ? 'locked' : ''}`}>
          <Sparkles size={12} />
          <span>
            {liveQuad
              ? 'Objek Terkunci'
              : captureMode === 'idcard'
                ? 'Arahkan ke KTP / Kartu'
                : isBatch
                  ? `Banyak Hal (${shots.length})`
                  : 'Auto-Crop Aktif'}
          </span>
        </span>

        <button
          type="button"
          className="kd-cam-circle-btn"
          onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
          disabled={Boolean(error)}
          aria-label="Ganti kamera"
        >
          <RefreshCw size={18} />
        </button>
      </div>

      {/* Live Camera Viewport */}
      <div ref={stageRef} className="kd-cam-stage">
        {error ? (
          <div className="kd-cam-error">
            <AlertCircle size={36} />
            <p>{error}</p>
            <button
              type="button"
              className="kd-btn kd-btn-primary"
              onClick={() => {
                onClose();
                onPickGallery();
              }}
            >
              <ImageIcon size={16} />
              <span>Pilih dari Galeri</span>
            </button>
          </div>
        ) : (
          <>
            <video ref={videoRef} playsInline muted className="kd-cam-video" />

            {liveQuad ? (
              <svg
                className="kd-live-quad-svg"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <polygon
                  points={livePolyPoints}
                  fill="rgba(25, 103, 255, 0.16)"
                  stroke="#ffffff"
                  strokeWidth="0.9"
                  vectorEffect="non-scaling-stroke"
                />
                {liveQuad.map((p, idx) => (
                  <circle
                    key={idx}
                    cx={p.x * 100}
                    cy={p.y * 100}
                    r="1.4"
                    fill="#3894ff"
                    stroke="#ffffff"
                    strokeWidth="0.45"
                  />
                ))}
              </svg>
            ) : (
              <div
                className={`kd-cam-frame ${captureMode === 'idcard' ? 'idcard' : ''}`}
                aria-hidden="true"
              >
                <span className="kd-corner tl" />
                <span className="kd-corner tr" />
                <span className="kd-corner bl" />
                <span className="kd-corner br" />
              </div>
            )}

            {flashActive && <div className="kd-shutter-flash" aria-hidden="true" />}
            {!isReady && <div className="kd-cam-loading">Membuka kamera...</div>}

            {showQueue && shots.length > 0 && (
              <div className="kd-batch-tray">
                <div className="kd-batch-tray-head">
                  <span>Halaman Terfoto ({shots.length})</span>
                  <button
                    type="button"
                    className="kd-cam-text-btn"
                    onClick={() => setShowQueue(false)}
                  >
                    Tutup
                  </button>
                </div>
                <div className="kd-batch-tray-list">
                  {shots.map((shot, idx) => (
                    <div key={shot.id} className="kd-batch-card">
                      <img src={shot.thumbUrl} alt={`Halaman ${idx + 1}`} />
                      <span className="kd-batch-num">{idx + 1}</span>
                      <button
                        type="button"
                        className="kd-batch-del"
                        onClick={() => handleRemoveShot(shot.id)}
                        aria-label={`Hapus halaman ${idx + 1}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Dark Camera Deck (Exact match to KlikDo Camera Mockup!) */}
      <div className="kd-cam-deck">
        <div className="kd-cam-shutter-row">
          {isBatch && latestShot ? (
            <button
              type="button"
              className="kd-batch-stack-btn"
              onClick={() => setShowQueue((v) => !v)}
              title="Lihat daftar halaman"
            >
              <img src={latestShot.thumbUrl} alt="Foto terakhir" />
              <span className="kd-batch-badge">{shots.length}</span>
            </button>
          ) : (
            <button
              type="button"
              className="kd-cam-gallery-btn"
              onClick={() => {
                onClose();
                onPickGallery();
              }}
              aria-label="Pilih dari galeri"
            >
              <ImageIcon size={21} />
            </button>
          )}

          <button
            type="button"
            className="kd-shutter-btn"
            onClick={handleCapture}
            disabled={!isReady || Boolean(error)}
            aria-label="Jepret foto"
          >
            <span className="kd-shutter-inner" />
          </button>

          {isBatch && shots.length > 0 ? (
            <button type="button" className="kd-batch-done-btn" onClick={handleFinishBatch}>
              <Check size={16} />
              <span>Selesai ({shots.length})</span>
            </button>
          ) : (
            <span className="kd-auto-pill">Auto ✓</span>
          )}
        </div>

        {/* Mode Switcher: Dokumen | Kartu ID | Banyak Hal */}
        <div className="kd-cam-modes" role="tablist" aria-label="Mode pindai">
          {(
            [
              ['document', 'Dokumen'],
              ['idcard', 'Kartu ID'],
              ['batch', 'Banyak Hal'],
            ] as [CameraCaptureMode, string][]
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={captureMode === mode}
              className={`kd-cam-mode-btn ${captureMode === mode ? 'active' : ''}`}
              disabled={shots.length > 0 && mode !== 'batch'}
              onClick={() => setCaptureMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
