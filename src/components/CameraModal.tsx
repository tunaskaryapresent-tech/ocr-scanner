import { useEffect, useRef, useState } from 'react';
import { RefreshCw, X, AlertCircle, ImagePlus, Sparkles } from 'lucide-react';

interface CameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
  onPickGallery: () => void;
}

export function CameraModal({ isOpen, onClose, onCapture, onPickGallery }: CameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [error, setError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    setError(null);
    setIsReady(false);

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
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const file = new File([blob], `CamScan-${stamp}.jpg`, { type: 'image/jpeg' });
        onCapture(file);
        onClose();
      },
      'image/jpeg',
      0.94,
    );
  };

  return (
    <div className="cs-camera-fullscreen" role="dialog" aria-modal="true" aria-label="Kamera Dokumen">
      <div className="cs-dark-topbar">
        <button type="button" className="cs-dark-btn" onClick={onClose} aria-label="Tutup kamera">
          <X size={20} />
          <span>Tutup</span>
        </button>

        <span className="cs-auto-chip">
          <Sparkles size={12} />
          <span>Auto-Crop Kertas</span>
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

      <div className="cs-camera-stage">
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
            <div className="cs-camera-frame" aria-hidden="true">
              <span className="cs-corner tl" />
              <span className="cs-corner tr" />
              <span className="cs-corner bl" />
              <span className="cs-corner br" />
            </div>
            <div className="cs-camera-hint">
              Letakkan kertas di dalam bingkai — otomatis di-crop & dijernihkan
            </div>
            {!isReady && <div className="cs-camera-loading">Membuka kamera...</div>}
          </>
        )}
      </div>

      <div className="cs-camera-dock">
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

        <button
          type="button"
          className="cs-shutter-ring"
          onClick={handleCapture}
          disabled={!isReady || Boolean(error)}
          aria-label="Ambil foto dokumen"
        >
          <span className="cs-shutter-core" />
        </button>

        <button
          type="button"
          className="cs-dock-action"
          onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
          disabled={Boolean(error)}
        >
          <RefreshCw size={20} />
          <span>Putar</span>
        </button>
      </div>
    </div>
  );
}
