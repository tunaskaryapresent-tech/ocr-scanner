import { useEffect, useRef, useState } from 'react';
import {
  RefreshCw,
  X,
  AlertCircle,
  ImagePlus,
  Sparkles,
  Check,
  Layers,
  Trash2,
} from 'lucide-react';
import type { DocumentQuad } from '../types/ocr';
import { detectDocumentQuadFromVideo } from '../utils/documentScanner';

interface CapturedShot {
  id: string;
  file: File;
  thumbUrl: string;
}

interface CameraModalProps {
  isOpen: boolean;
  initialBatchMode?: boolean;
  onClose: () => void;
  onCaptureBatch: (files: File[], isBatch: boolean) => void;
  onPickGallery: () => void;
}

/**
 * Maps normalized video-frame coordinates [0..1] to visible container coordinates [0..1]
 * accounting for `object-fit: cover` cropping so the live teal polygon aligns accurately on HP & desktop.
 */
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
  const [batchMode, setBatchMode] = useState(initialBatchMode);
  const [shots, setShots] = useState<CapturedShot[]>([]);
  const [showQueue, setShowQueue] = useState(false);
  const [flashActive, setFlashActive] = useState(false);
  const [liveQuad, setLiveQuad] = useState<DocumentQuad | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setBatchMode(initialBatchMode);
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

  // Real-time live object detection (KTP, kertas, kartu, struk) at ~5 fps while camera is open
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
        const file = new File([blob], `CamScan-Hal-${idx}-${stamp}.jpg`, { type: 'image/jpeg' });

        if (!batchMode) {
          onCaptureBatch([file], false);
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
    onCaptureBatch(files, true);
    onClose();
  };

  const latestShot = shots[shots.length - 1] || null;
  const livePolyPoints = liveQuad
    ? liveQuad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')
    : '';

  return (
    <div className="cs-camera-fullscreen" role="dialog" aria-modal="true" aria-label="Kamera Dokumen">
      <div className="cs-dark-topbar">
        <button type="button" className="cs-dark-btn" onClick={onClose} aria-label="Tutup kamera">
          <X size={20} />
          <span>Tutup</span>
        </button>

        <span className={`cs-auto-chip ${liveQuad ? 'locked' : ''}`}>
          <Sparkles size={12} />
          <span>
            {liveQuad
              ? 'Objek Terdeteksi'
              : batchMode
                ? `Banyak Hal (${shots.length})`
                : 'Mencari Kertas / KTP...'}
          </span>
        </span>

        <button
          type="button"
          className="cs-dark-btn"
          onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
          disabled={Boolean(error)}
          aria-label="Ganti kamera"
        >
          <RefreshCw size={18} />
        </button>
      </div>

      <div ref={stageRef} className="cs-camera-stage">
        {error ? (
          <div className="cs-camera-error">
            <AlertCircle size={36} />
            <p>{error}</p>
            <button
              type="button"
              className="cs-btn cs-btn-primary"
              onClick={() => {
                onClose();
                onPickGallery();
              }}
            >
              <ImagePlus size={16} />
              <span>Pilih dari Galeri</span>
            </button>
          </div>
        ) : (
          <>
            <video ref={videoRef} playsInline muted className="cs-camera-video" />

            {/* Live Detected Object Polygon (snaps onto paper, e-KTP, SIM, cards in real time!) */}
            {liveQuad ? (
              <svg
                className="cs-live-quad-svg"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <polygon
                  points={livePolyPoints}
                  fill="rgba(16, 185, 129, 0.16)"
                  stroke="#34d399"
                  strokeWidth="0.9"
                  vectorEffect="non-scaling-stroke"
                />
                {liveQuad.map((p, idx) => (
                  <circle
                    key={idx}
                    cx={p.x * 100}
                    cy={p.y * 100}
                    r="1.4"
                    fill="#34d399"
                    stroke="#ffffff"
                    strokeWidth="0.4"
                  />
                ))}
              </svg>
            ) : (
              <div className="cs-camera-frame" aria-hidden="true">
                <span className="cs-corner tl" />
                <span className="cs-corner tr" />
                <span className="cs-corner bl" />
                <span className="cs-corner br" />
              </div>
            )}

            {flashActive && <div className="cs-shutter-flash" aria-hidden="true" />}

            <div className="cs-camera-hint">
              {liveQuad
                ? 'Kertas / KTP terkunci — ketuk tombol untuk jepret & auto-crop!'
                : batchMode
                  ? shots.length === 0
                    ? 'Arahkan ke kertas / KTP — jepret semua halaman lalu ketuk Selesai'
                    : `${shots.length} halaman tersimpan — lanjut jepret atau ketuk Selesai`
                  : 'Arahkan kamera ke kertas, e-KTP, SIM, atau struk'}
            </div>

            {!isReady && <div className="cs-camera-loading">Membuka kamera...</div>}

            {showQueue && shots.length > 0 && (
              <div className="cs-batch-tray">
                <div className="cs-batch-tray-head">
                  <span>Halaman Terfoto ({shots.length})</span>
                  <button
                    type="button"
                    className="cs-dark-btn"
                    onClick={() => setShowQueue(false)}
                  >
                    Tutup
                  </button>
                </div>
                <div className="cs-batch-tray-list">
                  {shots.map((shot, idx) => (
                    <div key={shot.id} className="cs-batch-card">
                      <img src={shot.thumbUrl} alt={`Halaman ${idx + 1}`} />
                      <span className="cs-batch-num">{idx + 1}</span>
                      <button
                        type="button"
                        className="cs-batch-del"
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

      {/* Single vs Batch Mode Switcher */}
      <div className="cs-cam-mode-bar" role="tablist" aria-label="Mode jepret kamera">
        <button
          type="button"
          role="tab"
          aria-selected={!batchMode}
          className={`cs-cam-mode-pill ${!batchMode ? 'active' : ''}`}
          onClick={() => {
            if (shots.length === 0) setBatchMode(false);
          }}
          disabled={shots.length > 0}
        >
          <span>Tunggal</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={batchMode}
          className={`cs-cam-mode-pill ${batchMode ? 'active' : ''}`}
          onClick={() => setBatchMode(true)}
        >
          <Layers size={13} />
          <span>Banyak Halaman</span>
        </button>
      </div>

      <div className="cs-camera-dock">
        {batchMode && latestShot ? (
          <button
            type="button"
            className="cs-batch-stack-btn"
            onClick={() => setShowQueue((v) => !v)}
            title="Lihat halaman yang sudah difoto"
          >
            <img src={latestShot.thumbUrl} alt="Foto terakhir" />
            <span className="cs-batch-badge">{shots.length}</span>
          </button>
        ) : (
          <button
            type="button"
            className="cs-dock-action"
            onClick={() => {
              onClose();
              onPickGallery();
            }}
          >
            <ImagePlus size={20} />
            <span>Galeri</span>
          </button>
        )}

        <button
          type="button"
          className="cs-shutter-ring"
          onClick={handleCapture}
          disabled={!isReady || Boolean(error)}
          aria-label="Ambil foto dokumen"
        >
          <span className="cs-shutter-core" />
        </button>

        {batchMode && shots.length > 0 ? (
          <button type="button" className="cs-batch-done-btn" onClick={handleFinishBatch}>
            <Check size={18} />
            <span>Selesai ({shots.length})</span>
          </button>
        ) : (
          <button
            type="button"
            className="cs-dock-action"
            onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
            disabled={Boolean(error)}
          >
            <RefreshCw size={20} />
            <span>Putar</span>
          </button>
        )}
      </div>
    </div>
  );
}
