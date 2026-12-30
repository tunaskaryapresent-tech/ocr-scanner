import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RefreshCw,
  X,
  AlertCircle,
  Image as ImageIcon,
  Check,
  Trash2,
  Flashlight,
  FlashlightOff,
  Focus,
  Zap,
} from 'lucide-react';
import { analyzeVideoFrameFocusAndMotion } from '../engine/cameraFocusAnalyzer';
import { acquireCamera, releaseCamera, rememberStill } from '../engine/cameraStream';
import type { Facing } from '../engine/cameraStream';
import { CameraStarting } from './CameraStarting';

const IS_ANDROID = /android/i.test(navigator.userAgent);
/** Android gives photos as small as the preview unless asked. Pages are processed at up to 2600 px. */
const PHOTO_SIZE = { width: 3264, height: 2448 };
/** Some phones never answer a photo request; the preview frame is used then */
const PHOTO_TIMEOUT_MS = 6000;
/** After a photo the camera stays on this long, because the next page often follows at once */
const KEEP_AFTER_PHOTO_MS = 10_000;

interface PhotoRange {
  min: number;
  max: number;
}

interface PhotoCapabilities {
  imageWidth?: PhotoRange;
  imageHeight?: PhotoRange;
}

interface PhotoTaker {
  takePhoto: (settings?: { imageWidth: number; imageHeight: number }) => Promise<Blob>;
  getPhotoCapabilities: () => Promise<PhotoCapabilities>;
}

function photoTakerFor(track: MediaStreamTrack): PhotoTaker | null {
  const Ctor = (window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => PhotoTaker })
    .ImageCapture;
  try {
    return Ctor ? new Ctor(track) : null;
  } catch {
    return null;
  }
}

function photoSettingsFrom({ imageWidth, imageHeight }: PhotoCapabilities) {
  if (!IS_ANDROID || !imageWidth?.max || !imageHeight?.max) return undefined;
  const within = (size: number, range: PhotoRange) =>
    Math.max(range.min, Math.min(range.max, size));
  return {
    imageWidth: within(PHOTO_SIZE.width, imageWidth),
    imageHeight: within(PHOTO_SIZE.height, imageHeight),
  };
}

export const NO_CAMERA_ACCESS_TEXT =
  'Browser ini tidak mendukung akses kamera atau halaman belum menggunakan HTTPS.';

export function cameraErrorText(err: unknown): string {
  if (!(err instanceof Error && err.name === 'NotAllowedError')) {
    return 'Tidak dapat membuka kamera. Pastikan kamera tidak sedang digunakan aplikasi lain.';
  }
  return window.KlikDoAndroid
    ? 'Izin kamera ditolak. Buka Pengaturan HP > Aplikasi > KlikDo > Izin, lalu izinkan Kamera.'
    : 'Izin kamera ditolak. Aktifkan izin kamera pada pengaturan browser Anda.';
}

type CameraCaptureMode = 'document' | 'batch';

interface CapturedShot {
  id: string;
  file: File;
  thumbUrl: string;
}

interface CameraModalProps {
  isOpen: boolean;
  initialBatchMode?: boolean;
  onClose: () => void;
  onCaptureBatch: (files: File[]) => void;
  /** Called for every page of a batch as it is added, so it can be cropped while the user keeps shooting */
  onShotAdded?: (file: File) => void;
  onShotRemoved?: (file: File) => void;
  onCapturingChange?: (capturing: boolean) => void;
  onCameraReady?: () => void;
  onPickGallery?: () => void;
  /** Card mode: the sides still to photograph. The camera asks for them in turn and closes after the last one */
  cardSides?: string[];
  /** ID photo mode: one photo of a person, starting with the front camera */
  isPortrait?: boolean;
}

export function CameraModal({
  isOpen,
  initialBatchMode = false,
  onClose,
  onCaptureBatch,
  onShotAdded,
  onShotRemoved,
  onCapturingChange,
  onCameraReady,
  cardSides,
  isPortrait = false,
}: CameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const focusCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevLumaRef = useRef<Uint8Array | null>(null);
  const steadyTicksRef = useRef(0);
  const waitPageTurnRef = useRef(false);
  const cooldownUntilRef = useRef(0);
  const capturingRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  const keepCameraRef = useRef(false);
  const photoTakerRef = useRef<PhotoTaker | null>(null);
  const photoSettingsRef = useRef<ReturnType<typeof photoSettingsFrom>>(undefined);

  const [facingMode, setFacingMode] = useState<Facing>(isPortrait ? 'user' : 'environment');
  const [captureMode, setCaptureMode] = useState<CameraCaptureMode>(
    initialBatchMode ? 'batch' : 'document',
  );
  const [shots, setShots] = useState<CapturedShot[]>([]);
  const [showQueue, setShowQueue] = useState(false);
  const [flashActive, setFlashActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  /** Null when this camera has no light */
  const [isTorchOn, setIsTorchOn] = useState<boolean | null>(null);
  /** Counts restarts of the camera */
  const [startCount, setStartCount] = useState(0);
  const [autoShutter, setAutoShutter] = useState(false);
  const [autoHint, setAutoHint] = useState<{
    state: 'idle' | 'blurry' | 'moving' | 'locking' | 'waiting_turn';
    text: string;
    progress: number;
  }>({ state: 'idle', text: '', progress: 0 });

  const isBatch = captureMode === 'batch';

  useEffect(() => onCapturingChange?.(isCapturing), [isCapturing, onCapturingChange]);

  useEffect(() => {
    isOpenRef.current = isOpen;
    if (isOpen) {
      setCaptureMode(initialBatchMode ? 'batch' : 'document');
      setShowQueue(false);
      steadyTicksRef.current = 0;
      waitPageTurnRef.current = false;
      prevLumaRef.current = null;
      setAutoHint({ state: 'idle', text: '', progress: 0 });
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
    const video = videoRef.current;
    keepCameraRef.current = false;
    setError(null);
    setIsReady(false);
    setIsTorchOn(null);
    photoTakerRef.current = null;
    photoSettingsRef.current = undefined;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(NO_CAMERA_ACCESS_TEXT);
        return;
      }

      try {
        const stream = await acquireCamera(facingMode);
        if (!stream || cancelled) return;

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const photoTaker = photoTakerFor(track);
        photoTakerRef.current = photoTaker;
        photoTaker
          ?.getPhotoCapabilities()
          .then((caps) => {
            if (cancelled) return;
            photoSettingsRef.current = photoSettingsFrom(caps);
            const { torch } = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
            setIsTorchOn(torch ? false : null);
          })
          .catch(() => undefined);

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        if (cancelled) return;
        setError(cameraErrorText(err));
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      if (streamRef.current) rememberStill(video);
      streamRef.current = null;
      releaseCamera(keepCameraRef.current ? KEEP_AFTER_PHOTO_MS : 0);
    };
  }, [isOpen, facingMode, startCount]);

  // Android ends the camera while the app is in the background, for example during the gallery picker
  useEffect(() => {
    if (!isOpen) return;
    const onVisible = () => {
      const track = streamRef.current?.getVideoTracks()[0];
      if (document.visibilityState === 'visible' && track?.readyState === 'ended') {
        setStartCount((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [isOpen]);

  const handleFirstFrame = () => {
    if (isReady) return;
    setIsReady(true);
    onCameraReady?.();
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({
        advanced: [{ torch: !isTorchOn } as MediaTrackConstraintSet],
      });
      setIsTorchOn(!isTorchOn);
    } catch {
      setIsTorchOn(null);
    }
  };

  const closeAfterPhoto = useCallback(() => {
    // The light must not stay on
    keepCameraRef.current = !isTorchOn;
    onClose();
  }, [isTorchOn, onClose]);

  const handleCapture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !isReady || video.videoWidth === 0 || capturingRef.current) return;
    capturingRef.current = true;
    setIsCapturing(true);

    setFlashActive(true);
    window.setTimeout(() => setFlashActive(false), 140);

    const finalizeBlob = (blob: Blob | null) => {
      capturingRef.current = false;
      setIsCapturing(false);
      // The camera was closed while the phone was still saving the photo
      if (!blob || !isOpenRef.current) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = new File([blob], `KlikDo_${Date.now()}_${stamp}.jpg`, { type: 'image/jpeg' });

      if (!isBatch) {
        onCaptureBatch([file]);
        closeAfterPhoto();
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
        onShotAdded?.(file);
      }
    };

    // A photo from the camera sensor is much sharper than a frame of the preview
    if (photoTakerRef.current) {
      try {
        const photoBlob = await Promise.race([
          photoTakerRef.current.takePhoto(photoSettingsRef.current),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), PHOTO_TIMEOUT_MS)),
        ]);
        if (photoBlob && photoBlob.size > 1024) {
          finalizeBlob(photoBlob);
          return;
        }
      } catch {
        // Fall through cleanly to instant video-frame canvas capture
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      capturingRef.current = false;
      setIsCapturing(false);
      return;
    }

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(finalizeBlob, 'image/jpeg', 0.94);
  }, [isBatch, isReady, onCaptureBatch, closeAfterPhoto, onShotAdded]);

  // Smart Auto-Shutter + Anti-Blur (Laplacian Focus & Motion Stability Engine)
  useEffect(() => {
    if (!isOpen || !isReady || !autoShutter || Boolean(error) || showQueue) {
      steadyTicksRef.current = 0;
      setAutoHint({ state: 'idle', text: '', progress: 0 });
      return;
    }

    if (!focusCanvasRef.current) {
      focusCanvasRef.current = document.createElement('canvas');
    }
    prevLumaRef.current = null;
    steadyTicksRef.current = 0;

    const REQUIRED_TICKS = 4; // ~0.70s of continuous sharp & steady focus
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const scratch = focusCanvasRef.current;
      if (!video || !scratch || capturingRef.current) return;

      const res = analyzeVideoFrameFocusAndMotion(video, scratch, prevLumaRef.current);
      if (!res) return;
      prevLumaRef.current = res.nextLuma;
      const { isSharp, isSteady, isPageTurned } = res.metrics;

      // In Batch mode after auto-snap, wait for a genuine page turn before arming again!
      if (waitPageTurnRef.current) {
        if (Date.now() > cooldownUntilRef.current && isPageTurned) {
          waitPageTurnRef.current = false;
          steadyTicksRef.current = 0;
        } else {
          setAutoHint({
            state: 'waiting_turn',
            text: cardSides ? 'Balik kartu ke sisi berikutnya...' : 'Ganti ke halaman berikutnya...',
            progress: 0,
          });
          return;
        }
      }

      if (!isSteady) {
        steadyTicksRef.current = 0;
        setAutoHint({
          state: 'moving',
          text: 'Tahan HP agar stabil...',
          progress: 0,
        });
        return;
      }

      if (!isSharp) {
        steadyTicksRef.current = 0;
        setAutoHint({
          state: 'blurry',
          text: 'Fokuskan dokumen (anti-blur)...',
          progress: 0,
        });
        return;
      }

      steadyTicksRef.current += 1;
      const pct = Math.min(100, Math.round((steadyTicksRef.current / REQUIRED_TICKS) * 100));
      setAutoHint({
        state: 'locking',
        text: pct >= 100 ? 'Tajam! Menjepret...' : 'Tajam & stabil — tahan sebentar...',
        progress: pct,
      });

      if (steadyTicksRef.current >= REQUIRED_TICKS) {
        steadyTicksRef.current = 0;
        if (isBatch) {
          waitPageTurnRef.current = true;
          cooldownUntilRef.current = Date.now() + 1300;
        }
        void handleCapture();
      }
    }, 175);

    return () => window.clearInterval(timer);
  }, [isOpen, isReady, autoShutter, error, showQueue, isBatch, cardSides, handleCapture]);

  const handleFinishBatch = () => {
    if (shots.length === 0) return;
    const files = shots.map((s) => s.file);
    shots.forEach((s) => URL.revokeObjectURL(s.thumbUrl));
    setShots([]);
    onCaptureBatch(files);
    closeAfterPhoto();
  };

  const hasAllCardSides = isOpen && cardSides !== undefined && shots.length >= cardSides.length;
  useEffect(() => {
    if (hasAllCardSides) handleFinishBatch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasAllCardSides]);

  if (!isOpen) return null;

  const handleRemoveShot = (id: string) => {
    const removed = shots.find((s) => s.id === id);
    if (removed) onShotRemoved?.(removed.file);
    setShots((prev) => {
      const target = prev.find((s) => s.id === id);
      if (target) URL.revokeObjectURL(target.thumbUrl);
      const next = prev.filter((s) => s.id !== id);
      if (next.length === 0) setShowQueue(false);
      return next;
    });
  };

  const handlePickGalleryFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const picked = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (picked.length === 0) return;

    if (isBatch) {
      const added: CapturedShot[] = picked.map((file, idx) => ({
        id: `gal-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        file,
        thumbUrl: URL.createObjectURL(file),
      }));
      setShots((prev) => [...prev, ...added]);
      picked.forEach((file) => onShotAdded?.(file));
    } else {
      onCaptureBatch(picked);
      onClose();
    }
  };

  const cardSide = cardSides?.[shots.length];
  const latestShot = shots[shots.length - 1] || null;

  return (
    <div className="kd-camera-screen" role="dialog" aria-modal="true" aria-label="Kamera KlikDo">
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          handlePickGalleryFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {/* Clean Top Bar with Smart Auto-Shutter Toggle */}
      <div className="kd-cam-top">
        <button type="button" className="kd-cam-circle-btn" onClick={onClose} aria-label="Tutup">
          <X size={20} />
        </button>

        {!isPortrait && (
          <button
            type="button"
            className={`kd-cam-status kd-autoshutter-toggle ${autoShutter ? 'active' : ''}`}
            onClick={() => {
              waitPageTurnRef.current = false;
              steadyTicksRef.current = 0;
              setAutoShutter((v) => !v);
            }}
            title="Jepret otomatis saat dokumen tajam & tangan stabil (Anti-Blur)"
          >
            {autoShutter ? <Zap size={13} /> : <Focus size={13} />}
            <span>
              {autoShutter
                ? isBatch
                  ? `Auto-Jepret ON (${shots.length})`
                  : 'Auto-Jepret ON'
                : isBatch && !cardSides
                  ? `Banyak Hal (${shots.length}) • Auto`
                  : 'Auto-Jepret'}
            </span>
          </button>
        )}

        <div className="kd-cam-top-right">
          {isTorchOn !== null && (
            <button
              type="button"
              className={`kd-cam-circle-btn ${isTorchOn ? 'active' : ''}`}
              onClick={() => void handleToggleTorch()}
              disabled={isCapturing}
              aria-label="Lampu"
              aria-pressed={isTorchOn}
            >
              {isTorchOn ? <Flashlight size={18} /> : <FlashlightOff size={18} />}
            </button>
          )}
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
      </div>

      {/* Calm, Distraction-Free Camera Viewport (Auto-Crop runs automatically AFTER capture) */}
      <div className="kd-cam-stage">
        {error ? (
          <div className="kd-cam-error">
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
            <button
              type="button"
              className="cs-btn cs-btn-secondary"
              onClick={() => galleryInputRef.current?.click()}
            >
              <ImageIcon size={16} />
              <span>Pilih dari Galeri</span>
            </button>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              // Not sooner: without a picture the shutter would do nothing
              onLoadedData={handleFirstFrame}
              onPlaying={handleFirstFrame}
              className={`kd-cam-video ${isReady ? '' : 'starting'}`}
            />
            {!isReady && <CameraStarting />}

            {cardSide && isReady && !showQueue && (
              <div className="kd-cam-card-hint" role="status">
                {shots.length > 0 ? 'Balik kartu, foto sisi ' : 'Foto sisi '}
                <strong>{cardSide}</strong>
              </div>
            )}

            {isPortrait && isReady && (
              <div className="kd-cam-card-hint" role="status">
                Kepala dan bahu masuk bingkai, wajah lurus ke kamera
              </div>
            )}

            <div
              className={`kd-cam-frame ${cardSides ? 'idcard' : ''} ${isPortrait ? 'portrait' : ''}`}
              aria-hidden="true"
            >
              <span className="kd-corner tl" />
              <span className="kd-corner tr" />
              <span className="kd-corner bl" />
              <span className="kd-corner br" />
            </div>

            {flashActive && <div className="kd-shutter-flash" aria-hidden="true" />}
            

            {autoShutter && isReady && autoHint.text && !showQueue && (
              <div className={`kd-focus-hud ${autoHint.state}`} role="status">
                <span className="kd-focus-dot" />
                <span>{autoHint.text}</span>
              </div>
            )}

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

      {/* Bottom Camera Deck */}
      <div className="kd-cam-deck">
        <div className="kd-cam-shutter-row">
          <div className="kd-cam-left-tools">
            <button
              type="button"
              className="kd-cam-gallery-btn"
              onClick={() => galleryInputRef.current?.click()}
              aria-label="Impor dari galeri"
              title="Impor foto dari galeri"
            >
              <ImageIcon size={20} />
              <span className="kd-cam-gallery-lbl">Galeri</span>
            </button>

            {isBatch && latestShot && (
              <button
                type="button"
                className="kd-batch-stack-btn"
                onClick={() => setShowQueue((v) => !v)}
                title="Lihat daftar halaman"
              >
                <img src={latestShot.thumbUrl} alt="Foto terakhir" />
                <span className="kd-batch-badge">{shots.length}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            className={`kd-shutter-btn ${autoShutter && autoHint.state === 'locking' ? 'locking' : ''}`}
            onClick={() => void handleCapture()}
            disabled={!isReady || Boolean(error)}
            aria-label="Jepret foto"
          >
            {autoShutter && autoHint.progress > 0 && (
              <svg className="kd-shutter-ring" viewBox="0 0 80 80" aria-hidden="true">
                <circle
                  cx="40"
                  cy="40"
                  r="36"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeDasharray={226.2}
                  strokeDashoffset={226.2 * (1 - autoHint.progress / 100)}
                />
              </svg>
            )}
            <span className="kd-shutter-inner" />
          </button>

          <div className="kd-cam-right-tools">
            {isBatch && shots.length > 0 ? (
              <button
                type="button"
                className="kd-batch-done-btn"
                onClick={handleFinishBatch}
                disabled={isCapturing}
              >
                <Check size={16} />
                <span>Selesai ({shots.length})</span>
              </button>
            ) : (
              !isPortrait && <span className="kd-auto-pill">Auto Rapi</span>
            )}
          </div>
        </div>

        {/* Simplified 2-Mode Switcher: Satu Halaman | Banyak Halaman */}
        {!cardSides && !isPortrait && (
          <div className="kd-cam-modes" role="tablist" aria-label="Mode pindai">
            {(
              [
                ['document', 'Satu Halaman'],
                ['batch', 'Banyak Halaman'],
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
        )}
      </div>
    </div>
  );
}
