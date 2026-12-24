import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Crop,
  Download,
  Image as ImageIcon,
  Printer,
  RotateCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { refineCardQuad } from '../engine/cardEdges';
import {
  A4_HEIGHT,
  A4_WIDTH,
  CARD_HEIGHT,
  CARD_WIDTH,
  buildCardSheetPdf,
  cardPosition,
  croppedRatio,
  isCardRatio,
  renderCard,
  type CardColorMode,
} from '../engine/idCardSheet';
import { rotateQuadClockwise } from '../engine/pageGeometry';
import { FULL_QUAD, type DocumentQuad, type PreprocessOptions } from '../types/ocr';
import { useBackButton } from '../utils/backButton';
import {
  detectDocumentQuadAsync,
  flattenTransparentImage,
  loadImageFromSource,
  prewarmDocumentDetector,
} from '../utils/documentScanner';
import { printCardSheet, printPdfInApp, saveDownloadedBlob, shareFileBlob } from '../utils/fileDownload';
import { CameraModal } from './CameraModal';
import { CropEditorOverlay } from './CropEditorOverlay';

type PhotoSource = 'camera' | 'gallery' | 'scanner';

interface CardSide {
  image: HTMLImageElement;
  url: string;
  options: PreprocessOptions;
  /** False until the card's edges are known: only then can it be printed at its real size */
  cropped: boolean;
  /** The finished side as a JPG data URL */
  picture: string;
}

type Sides = [CardSide | null, CardSide | null];

/** Receives the pages of Google's scanner in the Android app */
export interface NativeScanTarget {
  onFiles: (files: File[]) => void;
  onFail: () => void;
}

interface IdCardSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Opens Google's scanner; false when this device does not have it */
  onNativeScan: (pageLimit: number, target: NativeScanTarget) => boolean;
  onNotify: (msg: string, systemTitle?: string) => void;
}

const SIDE_NAMES = ['Depan', 'Belakang'] as const;

const drawSide = (image: HTMLImageElement, options: PreprocessOptions, mode: CardColorMode) =>
  renderCard(image, options, mode).toDataURL('image/jpeg', 0.92);

/** Turns the photo and its corners by quarter turns. */
function turn(options: PreprocessOptions, quarters: number): PreprocessOptions {
  let quad = options.quad ?? FULL_QUAD;
  for (let i = 0; i < quarters; i++) quad = rotateQuadClockwise(quad);
  const rotation = ((options.rotation + quarters * 90) % 360) as PreprocessOptions['rotation'];
  return { ...options, rotation, quad };
}

/** Cards are printed lying down. Which way is up cannot be seen from the shape, so there is a turn button. */
const layDown = (image: HTMLImageElement, options: PreprocessOptions) =>
  croppedRatio(image, options) < 1 ? turn(options, 1) : options;

async function readSide(file: File, source: PhotoSource, mode: CardColorMode): Promise<CardSide> {
  const url = URL.createObjectURL(await flattenTransparentImage(file));
  try {
    const image = await loadImageFromSource(url);
    const whole: PreprocessOptions = {
      filter: 'none',
      contrast: 0,
      sharpness: 0,
      rotation: 0,
      quad: FULL_QUAD,
    };

    // Google's scanner has cropped already, and a picture from the gallery can be just the card
    let options = whole;
    let cropped =
      source !== 'camera' && isCardRatio(croppedRatio(image, whole), source === 'scanner' ? 0.12 : 0.03);
    if (!cropped) {
      const found = await detectDocumentQuadAsync(image);
      const candidate = { ...whole, quad: found.quad };
      if (found.detected && isCardRatio(croppedRatio(image, candidate), 0.16)) {
        options = { ...whole, quad: refineCardQuad(image, found.quad) };
        cropped = true;
      }
    }
    options = cropped ? layDown(image, options) : options;
    return { image, url, options, cropped, picture: cropped ? drawSide(image, options, mode) : url };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/**
 * Puts the front and back of a KTP, SIM or bank card on one A4 page at their real size. The photos stay in
 * memory only: they are not added to Dokumen Saya and are gone once the app is closed.
 */
export function IdCardSheet({ isOpen, onClose, onNativeScan, onNotify }: IdCardSheetProps) {
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const [sides, setSides] = useState<Sides>([null, null]);
  const [mode, setMode] = useState<CardColorMode>('color');
  /** Sides that the open camera or gallery is for, in the order they are taken */
  const [wanted, setWanted] = useState<number[]>([0, 1]);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cropIndex, setCropIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useBackButton(isOpen, () => {
    if (!busy) onClose();
  });
  useBackButton(isOpen && isCameraOpen, () => setIsCameraOpen(false));
  useBackButton(isOpen && cropIndex !== null, () => setCropIndex(null));

  useEffect(() => {
    if (isOpen) prewarmDocumentDetector();
  }, [isOpen]);

  if (!isOpen) return null;

  const missing = [0, 1].filter((i) => !sides[i]);
  const taken = sides.filter((side) => side !== null);
  const isReady = taken.length > 0 && taken.every((side) => side.cropped);
  const cropSide = cropIndex === null ? null : sides[cropIndex];

  const putSide = (index: number, side: CardSide | null) => {
    setSides((prev) => {
      const old = prev[index];
      if (old && old.url !== side?.url) URL.revokeObjectURL(old.url);
      return prev.map((s, i) => (i === index ? side : s)) as Sides;
    });
  };

  /** Shows the working state before a step that blocks the screen for a moment */
  const run = async (label: string, work: () => Promise<void> | void, failed: string) => {
    setBusy(label);
    setError(null);
    await new Promise((r) => window.setTimeout(r, 30));
    try {
      await work();
    } catch (err) {
      console.error('[klikdo-card]', err);
      setError(err instanceof Error ? err.message : failed);
    } finally {
      setBusy(null);
    }
  };

  const addPhotos = (files: File[], targets: number[], source: PhotoSource) =>
    run(
      'Merapikan kartu...',
      async () => {
        let firstUncropped: number | null = null;
        for (const [i, file] of files.slice(0, targets.length).entries()) {
          const side = await readSide(file, source, mode);
          putSide(targets[i], side);
          if (!side.cropped) firstUncropped ??= targets[i];
        }
        if (firstUncropped !== null) {
          setCropIndex(firstUncropped);
          onNotify('Tepi kartu belum terbaca. Geser 4 titik ke sudut kartu.');
        }
      },
      'Gagal membuka foto kartu.',
    );

  const takePhotos = (targets: number[]) => {
    setError(null);
    setWanted(targets);
    const started = onNativeScan(targets.length, {
      onFiles: (files) => void addPhotos(files, targets, 'scanner'),
      onFail: () => setIsCameraOpen(true),
    });
    if (!started) setIsCameraOpen(true);
  };

  const pickPhotos = (targets: number[]) => {
    setError(null);
    setWanted(targets);
    galleryRef.current?.click();
  };

  const changeSide = (index: number, options: PreprocessOptions) => {
    const side = sides[index];
    if (!side) return;
    void run(
      'Merapikan kartu...',
      () => putSide(index, { ...side, options, cropped: true, picture: drawSide(side.image, options, mode) }),
      'Gagal merapikan kartu.',
    );
  };

  const applyCrop = (quad: DocumentQuad) => {
    if (cropIndex === null || !cropSide) return;
    changeSide(cropIndex, layDown(cropSide.image, { ...cropSide.options, quad }));
    const next = sides.findIndex((side, i) => i !== cropIndex && side && !side.cropped);
    setCropIndex(next < 0 ? null : next);
  };

  const changeMode = (next: CardColorMode) => {
    if (next === mode) return;
    setMode(next);
    void run(
      'Mengubah warna...',
      () =>
        setSides(
          (prev) =>
            prev.map((side) =>
              side?.cropped ? { ...side, picture: drawSide(side.image, side.options, next) } : side,
            ) as Sides,
        ),
      'Gagal mengubah warna.',
    );
  };

  const now = new Date();
  const title = `KlikDo_Kartu-A4_${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}`;
  const pictures = taken.map((side) => side.picture);

  const handleSave = () =>
    run(
      'Membuat PDF...',
      async () => {
        saveDownloadedBlob(await buildCardSheetPdf(pictures, title), `${title}.pdf`);
        onNotify(
          'PDF kartu ukuran asli tersimpan',
          window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'PDF Kartu Tersimpan',
        );
      },
      'Gagal membuat PDF.',
    );

  const handleShare = () =>
    run(
      'Membuat PDF...',
      async () => {
        const status = await shareFileBlob(await buildCardSheetPdf(pictures, title), `${title}.pdf`, 'Kartu A4');
        if (status === 'downloaded') onNotify('Perangkat ini tidak bisa berbagi langsung, jadi PDF diunduh.');
      },
      'Gagal membagikan PDF.',
    );

  const handlePrint = () =>
    run(
      'Menyiapkan cetak...',
      async () => {
        if (window.KlikDoAndroid?.printBase64Pdf) {
          await printPdfInApp(await buildCardSheetPdf(pictures, title), title);
        } else {
          printCardSheet(pictures, title);
        }
      },
      'Gagal mencetak.',
    );

  return (
    <>
      {!isCameraOpen && (
        <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="KTP & Kartu ke A4">
          <div className="cs-sheet cs-converter-sheet">
            <div className="cs-sheet-handle" aria-hidden="true" />

            <div className="cs-sheet-head">
              <div>
                <h3>KTP & Kartu → A4</h3>
                <p>Depan dan belakang di satu lembar, ukuran asli</p>
              </div>
              <button
                type="button"
                className="cs-icon-btn"
                onClick={onClose}
                disabled={busy !== null}
                aria-label="Tutup"
              >
                <X size={18} />
              </button>
            </div>

            {error && (
              <div className="kd-error-banner" role="alert">
                <AlertTriangle size={15} />
                <span>{error}</span>
              </div>
            )}

            <input
              ref={galleryRef}
              type="file"
              accept="image/*"
              multiple={wanted.length > 1}
              className="sr-only"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length > 0) void addPhotos(files, wanted, 'gallery');
              }}
            />

            <div className="kd-card-grid">
              {sides.map((side, i) => (
                <div key={SIDE_NAMES[i]} className="kd-card-side">
                  <strong>{SIDE_NAMES[i]}</strong>
                  {side ? (
                    <>
                      <button
                        type="button"
                        className={`kd-card-slot filled ${side.cropped ? '' : 'warn'}`}
                        disabled={busy !== null}
                        onClick={() => setCropIndex(i)}
                        aria-label={`Atur sudut kartu ${SIDE_NAMES[i].toLowerCase()}`}
                      >
                        <img src={side.picture} alt={`Kartu ${SIDE_NAMES[i].toLowerCase()}`} />
                        {!side.cropped && <span className="kd-card-warn">Atur sudut</span>}
                      </button>
                      <div className="kd-card-actions">
                        <button
                          type="button"
                          className="cs-icon-btn cs-icon-sm"
                          disabled={busy !== null}
                          onClick={() => setCropIndex(i)}
                          aria-label={`Atur sudut ${SIDE_NAMES[i].toLowerCase()}`}
                          title="Atur sudut"
                        >
                          <Crop size={15} />
                        </button>
                        <button
                          type="button"
                          className="cs-icon-btn cs-icon-sm"
                          disabled={busy !== null || !side.cropped}
                          onClick={() => changeSide(i, turn(side.options, 2))}
                          aria-label={`Balik ${SIDE_NAMES[i].toLowerCase()} yang terbalik`}
                          title="Balik 180°"
                        >
                          <RotateCw size={15} />
                        </button>
                        <button
                          type="button"
                          className="cs-icon-btn cs-icon-sm"
                          disabled={busy !== null}
                          onClick={() => putSide(i, null)}
                          aria-label={`Hapus foto ${SIDE_NAMES[i].toLowerCase()}`}
                          title="Hapus foto"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="kd-card-slot"
                      disabled={busy !== null}
                      onClick={() => takePhotos([i])}
                      aria-label={`Foto sisi ${SIDE_NAMES[i].toLowerCase()}`}
                    >
                      <Camera size={22} />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {missing.length > 0 && (
              <div className="cs-conv-actions">
                <button
                  type="button"
                  className="cs-btn cs-btn-secondary"
                  disabled={busy !== null}
                  onClick={() => pickPhotos(missing)}
                >
                  <ImageIcon size={15} />
                  <span>Dari Galeri</span>
                </button>
                <button
                  type="button"
                  className="cs-btn cs-btn-primary"
                  disabled={busy !== null}
                  onClick={() => takePhotos(missing)}
                >
                  <Camera size={15} />
                  <span>{missing.length === 2 ? 'Foto Kartu' : `Foto ${SIDE_NAMES[missing[0]]}`}</span>
                </button>
              </div>
            )}

            {taken.length > 0 && (
              <>
                <div className="kd-card-result">
                  <div className="kd-card-paper" role="img" aria-label="Contoh hasil di kertas A4">
                    {taken.map((side, i) => {
                      const { left, top } = cardPosition(i);
                      return (
                        <img
                          key={side.url}
                          src={side.picture}
                          alt=""
                          style={{
                            left: `${(left / A4_WIDTH) * 100}%`,
                            top: `${(top / A4_HEIGHT) * 100}%`,
                            width: `${(CARD_WIDTH / A4_WIDTH) * 100}%`,
                            height: `${(CARD_HEIGHT / A4_HEIGHT) * 100}%`,
                          }}
                        />
                      );
                    })}
                  </div>

                  <div className="kd-card-options">
                    <div className="kd-preset-row">
                      {(
                        [
                          ['color', 'Warna'],
                          ['mono', 'Hitam Putih'],
                        ] as [CardColorMode, string][]
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          className={`kd-preset-chip ${mode === value ? 'active' : ''}`}
                          aria-pressed={mode === value}
                          disabled={busy !== null}
                          onClick={() => changeMode(value)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <p>
                      Saat mencetak, pilih kertas <strong>A4</strong> dan skala <strong>100%</strong> atau
                      &quot;Ukuran sebenarnya&quot;, bukan &quot;Sesuaikan halaman&quot;.
                    </p>
                    <p>Foto kartu tidak dikirim ke server dan tidak masuk Dokumen Saya.</p>
                  </div>
                </div>

                <button
                  type="button"
                  className="kd-save-primary-btn"
                  disabled={!isReady || busy !== null}
                  onClick={() => void handleSave()}
                >
                  <Download size={16} />
                  <span>Simpan PDF</span>
                </button>
                <div className="cs-conv-actions">
                  <button
                    type="button"
                    className="cs-btn cs-btn-secondary"
                    disabled={!isReady || busy !== null}
                    onClick={() => void handlePrint()}
                  >
                    <Printer size={15} />
                    <span>Cetak</span>
                  </button>
                  <button
                    type="button"
                    className="cs-btn cs-btn-secondary"
                    disabled={!isReady || busy !== null}
                    onClick={() => void handleShare()}
                  >
                    <Share2 size={15} />
                    <span>Bagikan</span>
                  </button>
                </div>
              </>
            )}

            {busy && (
              <div className="kd-card-busy" role="status">
                {busy}
              </div>
            )}
          </div>
        </div>
      )}

      <CameraModal
        isOpen={isCameraOpen}
        initialBatchMode
        cardSides={wanted.map((i) => SIDE_NAMES[i])}
        onClose={() => setIsCameraOpen(false)}
        onCaptureBatch={(files) => void addPhotos(files, wanted, 'camera')}
        onCameraReady={prewarmDocumentDetector}
      />

      {cropSide && (
        <CropEditorOverlay
          key={cropSide.url}
          page={cropSide}
          onApply={applyCrop}
          onCancel={() => setCropIndex(null)}
        />
      )}
    </>
  );
}
