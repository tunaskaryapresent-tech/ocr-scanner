import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Download,
  FileImage,
  Image as ImageIcon,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Share2,
  X,
} from 'lucide-react';
import { warmUpCamera } from '../engine/cameraStream';
import {
  BACKGROUNDS,
  MIXED_COUNTS,
  PAPERS,
  PHOTO_SIZES,
  PHOTO_SIZE_IDS,
  arrangePhotos,
  buildPhotoSheetPdf,
  drawPassPhoto,
  fullSheet,
  renderPassPhoto,
  type BackgroundId,
  type PaperId,
  type PhotoCounts,
  type PhotoPictures,
  type PhotoSizeId,
} from '../engine/passPhoto';
import {
  loadPortraitModels,
  readPortrait,
  releasePortraitModels,
  type Portrait,
  type PortraitFrame,
} from '../engine/portrait';
import { useBackButton } from '../utils/backButton';
import { flattenTransparentImage, loadImageFromSource } from '../utils/documentScanner';
import { printPdfInApp, printPhotoSheet, saveDownloadedBlob, shareFileBlob } from '../utils/fileDownload';
import { CameraModal } from './CameraModal';
import { WhatsAppSendButton } from './WhatsAppSendButton';

interface PassPhotoSheetProps {
  onClose: () => void;
  onNotify: (msg: string, systemTitle?: string) => void;
}

const BACKGROUND_IDS = Object.keys(BACKGROUNDS) as BackgroundId[];
const PAPER_IDS = Object.keys(PAPERS) as PaperId[];
const PROBLEM_TEXT = {
  'no-face': 'Wajah tidak ditemukan. Geser dan perbesar foto sendiri, atau pakai foto lain.',
  'head-cut': 'Bagian atas kepala terpotong di foto ini. Pakai foto yang kepalanya terlihat utuh.',
  'too-close': 'Foto terlalu dekat, bahu kurang terlihat. Hasil lebih baik kalau difoto lebih jauh.',
};
const PREVIEW_HEIGHT = 640;
const ZOOM_STEP = 1.06;

const sameCounts = (a: PhotoCounts, b: PhotoCounts) => PHOTO_SIZE_IDS.every((id) => a[id] === b[id]);

/**
 * Makes ID photos from one photo of a person: new background, 2x3, 3x4 and 4x6, laid out on one sheet. All of it
 * happens on the device, and the photo stays in memory only.
 */
export function PassPhotoSheet({ onClose, onNotify }: PassPhotoSheetProps) {
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const [portrait, setPortrait] = useState<Portrait | null>(null);
  const [frame, setFrame] = useState<PortraitFrame | null>(null);
  const [background, setBackground] = useState<BackgroundId>('red');
  const [size, setSize] = useState<PhotoSizeId>('3x4');
  const [paper, setPaper] = useState<PaperId>('a4');
  const [counts, setCounts] = useState<PhotoCounts>(MIXED_COUNTS.a4);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useBackButton(true, () => {
    if (!busy) onClose();
  });
  useBackButton(isCameraOpen, () => setIsCameraOpen(false));

  useEffect(() => {
    // Loaded while the user picks a photo. A failure shows up when the photo is read.
    loadPortraitModels().catch(() => undefined);
    return releasePortraitModels;
  }, []);

  useEffect(() => {
    if (previewRef.current && portrait && frame) drawPassPhoto(previewRef.current, portrait, frame, background);
  }, [portrait, frame, background, size, isCameraOpen]);

  const placed = useMemo(() => arrangePhotos(counts, paper) ?? [], [counts, paper]);

  /** Small versions for the sheet; drawn from the finished frame, not while dragging fast */
  const [thumbs, setThumbs] = useState<PhotoPictures>({});
  useEffect(() => {
    if (!portrait || !frame) return;
    const timer = window.setTimeout(() => {
      const next: PhotoPictures = {};
      for (const id of PHOTO_SIZE_IDS) {
        const canvas = document.createElement('canvas');
        canvas.width = PHOTO_SIZES[id].width * 4;
        canvas.height = PHOTO_SIZES[id].height * 4;
        drawPassPhoto(canvas, portrait, frame, background);
        next[id] = canvas.toDataURL('image/jpeg', 0.85);
      }
      setThumbs(next);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [portrait, frame, background]);

  const pictures = useCallback((): PhotoPictures => {
    if (!portrait || !frame) return {};
    return Object.fromEntries(
      PHOTO_SIZE_IDS.filter((id) => counts[id] > 0).map((id) => [
        id,
        renderPassPhoto(id, portrait, frame, background),
      ]),
    );
  }, [portrait, frame, background, counts]);

  /** Shows the working state during a slow step */
  const run = async (label: string, work: () => Promise<void> | void, failed: string) => {
    setBusy(label);
    setError(null);
    await new Promise((r) => window.setTimeout(r, 30));
    try {
      await work();
    } catch (err) {
      console.error('[klikdo-passphoto]', err);
      setError(failed);
    } finally {
      setBusy(null);
    }
  };

  const addPhoto = (file: File) =>
    run(
      'Menyiapkan alat pas foto...',
      async () => {
        await loadPortraitModels();
        setBusy('Mengganti latar foto...');
        const url = URL.createObjectURL(await flattenTransparentImage(file));
        try {
          const next = await readPortrait(await loadImageFromSource(url));
          setPortrait(next);
          setFrame(next.frame);
        } finally {
          URL.revokeObjectURL(url);
        }
      },
      'Foto gagal diproses. Periksa koneksi internet, lalu coba lagi.',
    );

  const takePhoto = () => {
    setError(null);
    warmUpCamera('user');
    setIsCameraOpen(true);
  };

  const zoom = (factor: number) =>
    setFrame((f) => f && portrait && { ...f, height: Math.min(portrait.photo.height * 2, Math.max(120, f.height * factor)) });

  const dragTo = (x: number, y: number) => {
    const from = dragRef.current;
    const preview = previewRef.current;
    if (!from || !preview) return;
    dragRef.current = { x, y };
    setFrame((f) => {
      if (!f || !portrait) return f;
      const scale = f.height / preview.clientHeight;
      const dx = (from.x - x) * scale;
      const dy = (from.y - y) * scale;
      const cos = Math.cos(f.angle);
      const sin = Math.sin(f.angle);
      const within = (v: number, max: number) => Math.min(max, Math.max(0, v));
      return {
        ...f,
        cx: within(f.cx + dx * cos - dy * sin, portrait.photo.width),
        cy: within(f.cy + dx * sin + dy * cos, portrait.photo.height),
      };
    });
  };

  const changePaper = (next: PaperId) => {
    setPaper(next);
    // Counts chosen for the other paper stay when they fit
    const wasMixed = sameCounts(counts, MIXED_COUNTS[paper]);
    if (wasMixed || !arrangePhotos(counts, next)) setCounts(MIXED_COUNTS[next]);
  };

  const presets: { label: string; counts: PhotoCounts }[] = useMemo(
    () => [
      { label: 'Campur', counts: MIXED_COUNTS[paper] },
      ...PHOTO_SIZE_IDS.map((id) => ({ label: `Penuh ${id}`, counts: fullSheet(id, paper) })),
    ],
    [paper],
  );

  const now = new Date();
  const date = `${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}`;
  const title = `KlikDo_Pas-Foto-${paper.toUpperCase()}_${date}`;
  const buildPdf = () => buildPhotoSheetPdf(pictures(), placed, paper, title);

  const handleSave = () =>
    run(
      'Membuat PDF...',
      async () => {
        saveDownloadedBlob(await buildPdf(), `${title}.pdf`);
        onNotify(
          'PDF pas foto tersimpan',
          window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'Pas Foto Tersimpan',
        );
      },
      'Gagal membuat PDF.',
    );

  const handleSaveJpg = () =>
    run(
      'Membuat JPG...',
      async () => {
        if (!portrait || !frame) return;
        const blob = await (await fetch(renderPassPhoto(size, portrait, frame, background))).blob();
        saveDownloadedBlob(blob, `KlikDo_Pas-Foto-${size}_${date}.jpg`);
        onNotify(
          `JPG pas foto ${size} tersimpan`,
          window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'Pas Foto Tersimpan',
        );
      },
      'Gagal membuat JPG.',
    );

  const handleShare = () =>
    run(
      'Membuat PDF...',
      async () => {
        const status = await shareFileBlob(await buildPdf(), `${title}.pdf`, 'Pas Foto');
        if (status === 'downloaded') onNotify('Perangkat ini tidak bisa berbagi langsung, jadi PDF diunduh.');
      },
      'Gagal membagikan PDF.',
    );

  const handlePrint = () =>
    run(
      'Menyiapkan cetak...',
      async () => {
        if (window.KlikDoAndroid?.printBase64Pdf) await printPdfInApp(await buildPdf(), title);
        else printPhotoSheet(pictures(), placed, paper, title);
      },
      'Gagal mencetak.',
    );

  const isEmpty = placed.length === 0;
  const isMoved = portrait !== null && frame !== portrait.frame;

  return (
    <>
      {!isCameraOpen && (
        <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Pas Foto">
          <div className="cs-sheet cs-converter-sheet">
            <div className="cs-sheet-handle" aria-hidden="true" />

            <div className="cs-sheet-head">
              <div>
                <h3>Pas Foto Siap Cetak</h3>
                <p>Latar otomatis, ukuran 2x3, 3x4, dan 4x6 cm</p>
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
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void addPhoto(file);
              }}
            />

            {!portrait && (
              <p className="kd-pass-tip">
                Pakai foto yang terang, wajah lurus ke kamera, kepala dan bahu terlihat. Latar foto boleh apa saja.
              </p>
            )}

            {portrait && frame && (
              <>
                {portrait.problem && (
                  <div className="kd-pass-warning" role="status">
                    <AlertTriangle size={15} />
                    <span>{PROBLEM_TEXT[portrait.problem]}</span>
                  </div>
                )}

                <div className="kd-pass-editor">
                  <div className="kd-pass-preview">
                    <canvas
                      ref={previewRef}
                      width={(PREVIEW_HEIGHT * PHOTO_SIZES[size].width) / PHOTO_SIZES[size].height}
                      height={PREVIEW_HEIGHT}
                      aria-label={`Pas foto ${size}, geser untuk mengatur posisi`}
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        dragRef.current = { x: e.clientX, y: e.clientY };
                      }}
                      onPointerMove={(e) => dragTo(e.clientX, e.clientY)}
                      onPointerUp={() => (dragRef.current = null)}
                      onPointerCancel={() => (dragRef.current = null)}
                    />
                    <div className="kd-pass-zoom">
                      <button
                        type="button"
                        className="cs-icon-btn cs-icon-sm"
                        onClick={() => zoom(ZOOM_STEP)}
                        aria-label="Perkecil foto"
                      >
                        <Minus size={15} />
                      </button>
                      <button
                        type="button"
                        className="cs-icon-btn cs-icon-sm"
                        onClick={() => zoom(1 / ZOOM_STEP)}
                        aria-label="Perbesar foto"
                      >
                        <Plus size={15} />
                      </button>
                      <button
                        type="button"
                        className="cs-icon-btn cs-icon-sm"
                        disabled={!isMoved}
                        onClick={() => setFrame(portrait.frame)}
                        aria-label="Kembalikan posisi otomatis"
                        title="Posisi otomatis"
                      >
                        <RotateCcw size={15} />
                      </button>
                    </div>
                  </div>

                  <div className="kd-card-options">
                    <strong>Latar</strong>
                    <div className="kd-preset-row">
                      {BACKGROUND_IDS.map((id) => (
                        <button
                          key={id}
                          type="button"
                          className={`kd-preset-chip ${background === id ? 'active' : ''}`}
                          aria-pressed={background === id}
                          onClick={() => setBackground(id)}
                        >
                          {BACKGROUNDS[id].color && (
                            <span className="kd-pass-dot" style={{ background: BACKGROUNDS[id].color }} />
                          )}
                          {BACKGROUNDS[id].label}
                        </button>
                      ))}
                    </div>
                    <strong>Lihat ukuran</strong>
                    <div className="kd-preset-row">
                      {PHOTO_SIZE_IDS.map((id) => (
                        <button
                          key={id}
                          type="button"
                          className={`kd-preset-chip ${size === id ? 'active' : ''}`}
                          aria-pressed={size === id}
                          onClick={() => setSize(id)}
                        >
                          {id}
                        </button>
                      ))}
                    </div>
                    <p>Geser foto untuk mengatur posisi kepala.</p>
                    <button
                      type="button"
                      className="cs-btn cs-btn-secondary"
                      disabled={busy !== null}
                      onClick={() => void handleSaveJpg()}
                    >
                      <FileImage size={15} />
                      <span>Simpan JPG {size}</span>
                    </button>
                  </div>
                </div>

                <div className="kd-card-result">
                  <div
                    className="kd-card-paper"
                    style={{ aspectRatio: `${PAPERS[paper].width} / ${PAPERS[paper].height}` }}
                    role="img"
                    aria-label={`Contoh hasil di kertas ${PAPERS[paper].label}, ${placed.length} foto`}
                  >
                    {placed.map((photo, i) => (
                      <img
                        key={i}
                        src={thumbs[photo.size]}
                        alt=""
                        style={{
                          left: `${(photo.left / PAPERS[paper].width) * 100}%`,
                          top: `${(photo.top / PAPERS[paper].height) * 100}%`,
                          width: `${(PHOTO_SIZES[photo.size].width / PAPERS[paper].width) * 100}%`,
                          height: `${(PHOTO_SIZES[photo.size].height / PAPERS[paper].height) * 100}%`,
                        }}
                      />
                    ))}
                  </div>

                  <div className="kd-card-options">
                    <strong>Kertas</strong>
                    <div className="kd-preset-row">
                      {PAPER_IDS.map((id) => (
                        <button
                          key={id}
                          type="button"
                          className={`kd-preset-chip ${paper === id ? 'active' : ''}`}
                          aria-pressed={paper === id}
                          onClick={() => changePaper(id)}
                        >
                          {PAPERS[id].label}
                        </button>
                      ))}
                    </div>
                    <strong>Isi lembar</strong>
                    <div className="kd-preset-row">
                      {presets.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className={`kd-preset-chip ${sameCounts(counts, preset.counts) ? 'active' : ''}`}
                          aria-pressed={sameCounts(counts, preset.counts)}
                          onClick={() => setCounts(preset.counts)}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    {PHOTO_SIZE_IDS.map((id) => {
                      const more = { ...counts, [id]: counts[id] + 1 };
                      return (
                        <div key={id} className="kd-pass-count">
                          <span>{id}</span>
                          <button
                            type="button"
                            className="cs-icon-btn cs-icon-sm"
                            disabled={counts[id] === 0}
                            onClick={() => setCounts({ ...counts, [id]: counts[id] - 1 })}
                            aria-label={`Kurangi foto ${id}`}
                          >
                            <Minus size={14} />
                          </button>
                          <output>{counts[id]}</output>
                          <button
                            type="button"
                            className="cs-icon-btn cs-icon-sm"
                            disabled={!arrangePhotos(more, paper)}
                            onClick={() => setCounts(more)}
                            aria-label={`Tambah foto ${id}`}
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  className="kd-save-primary-btn"
                  disabled={isEmpty || busy !== null}
                  onClick={() => void handleSave()}
                >
                  <Download size={16} />
                  <span>Simpan PDF {PAPERS[paper].label}</span>
                </button>
                <WhatsAppSendButton
                  key={`${background}-${paper}-${JSON.stringify(counts)}-${JSON.stringify(frame)}`}
                  buildFile={async () => ({ blob: await buildPdf(), filename: `${title}.pdf` })}
                  disabled={isEmpty || busy !== null}
                  onBusyChange={(isBusy) => setBusy(isBusy ? 'Membuat PDF...' : null)}
                  onDelivered={() => undefined}
                  onNotify={onNotify}
                />
                <div className="cs-conv-actions">
                  <button
                    type="button"
                    className="cs-btn cs-btn-secondary"
                    disabled={isEmpty || busy !== null}
                    onClick={() => void handlePrint()}
                  >
                    <Printer size={15} />
                    <span>Cetak</span>
                  </button>
                  <button
                    type="button"
                    className="cs-btn cs-btn-secondary"
                    disabled={isEmpty || busy !== null}
                    onClick={() => void handleShare()}
                  >
                    <Share2 size={15} />
                    <span>Bagikan</span>
                  </button>
                </div>
                <p className="kd-pass-tip">
                  Saat mencetak, pilih kertas <strong>{PAPERS[paper].label}</strong> dan skala <strong>100%</strong>{' '}
                  atau &quot;Ukuran sebenarnya&quot;. Foto tidak dikirim ke server dan tidak masuk Dokumen Saya.
                </p>
              </>
            )}

            <div className="cs-conv-actions">
              <button
                type="button"
                className="cs-btn cs-btn-secondary"
                disabled={busy !== null}
                onClick={() => galleryRef.current?.click()}
              >
                <ImageIcon size={15} />
                <span>{portrait ? 'Ganti dari Galeri' : 'Dari Galeri'}</span>
              </button>
              <button
                type="button"
                className={`cs-btn ${portrait ? 'cs-btn-secondary' : 'cs-btn-primary'}`}
                disabled={busy !== null}
                onClick={takePhoto}
              >
                <Camera size={15} />
                <span>{portrait ? 'Foto Ulang' : 'Ambil Foto'}</span>
              </button>
            </div>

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
        isPortrait
        onClose={() => setIsCameraOpen(false)}
        onCaptureBatch={(files) => {
          if (files[0]) void addPhoto(files[0]);
        }}
      />
    </>
  );
}
