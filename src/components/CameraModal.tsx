import { useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, X, AlertCircle, Sparkles } from 'lucide-react';

interface CameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
}

export function CameraModal({ isOpen, onClose, onCapture }: CameraModalProps) {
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
        const file = new File([blob], `scan-kamera-${stamp}.jpg`, { type: 'image/jpeg' });
        onCapture(file);
        onClose();
      },
      'image/jpeg',
      0.94,
    );
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Kamera Scanner">
      <div className="modal-card camera-modal">
        <div className="modal-header">
          <div className="modal-title">
            <Camera size={18} />
            <span>Kamera Dokumen</span>
            <span className="mini-ai-badge">
              <Sparkles size={12} />
              Auto-Crop + Jernih
            </span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Tutup kamera">
            <X size={18} />
          </button>
        </div>

        <div className="camera-viewport">
          {error ? (
            <div className="camera-error">
              <AlertCircle size={32} />
              <p>{error}</p>
            </div>
          ) : (
            <>
              <video ref={videoRef} playsInline muted className="camera-video" />
              <div className="camera-guide" aria-hidden="true">
                <span className="guide-corner tl" />
                <span className="guide-corner tr" />
                <span className="guide-corner bl" />
                <span className="guide-corner br" />
              </div>
              <div className="camera-caption">
                Arahkan seluruh tepi kertas ke dalam bingkai (latar gelap memberi deteksi terbaik)
              </div>
              {!isReady && <div className="camera-loading">Membuka kamera...</div>}
            </>
          )}
        </div>

        <div className="camera-controls">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
            disabled={Boolean(error)}
          >
            <RefreshCw size={16} />
            <span>Ganti Kamera</span>
          </button>

          <button
            type="button"
            className="btn btn-primary shutter-btn"
            onClick={handleCapture}
            disabled={!isReady || Boolean(error)}
          >
            <Camera size={17} />
            <span>Jepret & Auto-Crop</span>
          </button>
        </div>
      </div>
    </div>
  );
}
