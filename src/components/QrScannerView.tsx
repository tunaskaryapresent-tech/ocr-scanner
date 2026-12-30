import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Copy,
  ExternalLink,
  Flashlight,
  FlashlightOff,
  Image as ImageIcon,
  RefreshCw,
  ScanQrCode,
  X,
} from 'lucide-react';
import { useBackButton } from '../utils/backButton';
import { describeQr, readQrFromFile, readQrFromVideo } from '../utils/qrCode';
import { acquireCamera, releaseCamera, rememberStill } from '../engine/cameraStream';
import { CameraStarting } from './CameraStarting';
import { NO_CAMERA_ACCESS_TEXT, cameraErrorText } from './CameraModal';

interface QrScannerViewProps {
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const READ_INTERVAL_MS = 120;
/** Tried in turn: the large size finds small codes, the small one copes better with blur */
const FRAME_SIZES = [1080, 640];

export function QrScannerView({ onClose, onNotify }: QrScannerViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isReadingFile, setIsReadingFile] = useState(false);
  /** Null when this camera has no light */
  const [isTorchOn, setIsTorchOn] = useState<boolean | null>(null);
  /** Counts restarts of the camera */
  const [startCount, setStartCount] = useState(0);

  const isScanning = result === null;
  const closeResult = () => setResult(null);

  useBackButton(true, onClose);
  useBackButton(!isScanning, closeResult);

  // The camera is off while a result is on screen
  useEffect(() => {
    if (!isScanning) return;
    let cancelled = false;
    const videoAtStart = videoRef.current;
    let timer: number | undefined;
    setError(null);
    setIsReady(false);
    setIsTorchOn(null);

    const canvas = document.createElement('canvas');
    let frame = 0;
    const readFrame = () => {
      const video = videoRef.current;
      const size = FRAME_SIZES[frame++ % FRAME_SIZES.length];
      const text = video && document.visibilityState === 'visible' ? readQrFromVideo(video, canvas, size) : null;
      if (text) setResult(text);
      else timer = window.setTimeout(readFrame, READ_INTERVAL_MS);
    };

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(NO_CAMERA_ACCESS_TEXT);
        return;
      }
      try {
        const stream = await acquireCamera('environment');
        const video = videoRef.current;
        if (!stream || cancelled || !video) return;
        const track = stream.getVideoTracks()[0];
        trackRef.current = track;
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        if (cancelled) return;
        const { torch } = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
        setIsTorchOn(torch ? false : null);
        setIsReady(true);
        readFrame();
      } catch (err) {
        if (!cancelled) setError(cameraErrorText(err));
      }
    };
    void start();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (trackRef.current) rememberStill(videoAtStart);
      releaseCamera();
      trackRef.current = null;
    };
  }, [isScanning, startCount]);

  // Android ends the camera while the app is in the background, for example during the gallery picker
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && trackRef.current?.readyState === 'ended') {
        setStartCount((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const handleToggleTorch = async () => {
    try {
      await trackRef.current?.applyConstraints({
        advanced: [{ torch: !isTorchOn } as MediaTrackConstraintSet],
      });
      setIsTorchOn(!isTorchOn);
    } catch {
      setIsTorchOn(null);
    }
  };

  const handlePickedFile = async (file: File) => {
    setIsReadingFile(true);
    // Lets the working state show before the reading blocks the screen for a moment
    await new Promise((r) => window.setTimeout(r, 30));
    try {
      const text = await readQrFromFile(file);
      if (text) setResult(text);
      else onNotify('Kode QR tidak ditemukan. Pakai gambar yang lebih jelas atau lebih dekat.');
    } catch (err) {
      console.error('[klikdo-qr]', err);
      onNotify('Gagal membuka gambar. Pakai foto JPG atau PNG.');
    } finally {
      setIsReadingFile(false);
    }
  };

  const content = result === null ? null : describeQr(result);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify('Disalin ke clipboard');
    } catch {
      onNotify('Gagal menyalin. Tekan lama teksnya untuk menyalin.');
    }
  };

  return (
    <>
      <div className="kd-camera-screen" role="dialog" aria-modal="true" aria-label="Pindai QR">
        <input
          ref={galleryRef}
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void handlePickedFile(file);
          }}
        />

        <div className="kd-cam-top">
          <button type="button" className="kd-cam-circle-btn" onClick={onClose} aria-label="Tutup">
            <X size={20} />
          </button>
          <span className="kd-cam-status">
            <ScanQrCode size={13} />
            <span>Pindai QR</span>
          </span>
          {isTorchOn === null ? (
            <span className="kd-qr-top-space" />
          ) : (
            <button
              type="button"
              className={`kd-cam-circle-btn ${isTorchOn ? 'active' : ''}`}
              onClick={() => void handleToggleTorch()}
              aria-label="Lampu"
              aria-pressed={isTorchOn}
            >
              {isTorchOn ? <Flashlight size={18} /> : <FlashlightOff size={18} />}
            </button>
          )}
        </div>

        <div className="kd-cam-stage">
          {error ? (
            <div className="kd-cam-error" role="alert">
              <AlertCircle size={36} />
              <p>{error}</p>
              <button
                type="button"
                className="kd-btn kd-btn-primary"
                onClick={() => setStartCount((n) => n + 1)}
              >
                <RefreshCw size={16} />
                <span>Coba Lagi</span>
              </button>
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`kd-cam-video ${isReady || !isScanning ? '' : 'starting'}`}
              />
              {!isReady && isScanning && <CameraStarting />}
              <div className="kd-cam-frame qr" aria-hidden="true">
                <span className="kd-corner tl" />
                <span className="kd-corner tr" />
                <span className="kd-corner bl" />
                <span className="kd-corner br" />
              </div>
            </>
          )}
        </div>

        <div className="kd-cam-deck">
          <p className="kd-qr-hint" role="status">
            {isReadingFile ? 'Membaca gambar...' : 'Arahkan kamera ke kode QR, hasilnya muncul otomatis'}
          </p>
          <button
            type="button"
            className="kd-qr-gallery-btn"
            disabled={isReadingFile}
            onClick={() => galleryRef.current?.click()}
          >
            <ImageIcon size={17} />
            <span>Pilih dari Galeri</span>
          </button>
        </div>
      </div>

      {content && (
        <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Hasil pindai QR">
          <div className="cs-sheet">
            <div className="cs-sheet-handle" aria-hidden="true" />
            <div className="cs-sheet-head">
              <div>
                <h3>Hasil Pindai QR</h3>
                <p>{content.label}</p>
              </div>
              <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
                <X size={18} />
              </button>
            </div>

            <div className="kd-qr-result">
              <strong>{content.title}</strong>
              {content.details.map(({ name, value }) => (
                <p key={name}>
                  <span>{name}</span>
                  {value}
                </p>
              ))}
            </div>
            {content.note && <p className="kd-qr-note">{content.note}</p>}

            {content.action && (
              <a
                className="kd-save-primary-btn kd-qr-open"
                href={content.action.url}
                target={content.action.url.startsWith('http') ? '_blank' : undefined}
                rel="noopener noreferrer"
              >
                <ExternalLink size={16} />
                <span>{content.action.label}</span>
              </a>
            )}
            <div className="cs-conv-actions">
              <button
                type="button"
                className="cs-btn cs-btn-secondary"
                onClick={() => void handleCopy(content.copyText)}
              >
                <Copy size={15} />
                <span>{content.copyLabel}</span>
              </button>
              <button type="button" className="cs-btn cs-btn-secondary" onClick={closeResult}>
                <ScanQrCode size={15} />
                <span>Pindai Lagi</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
