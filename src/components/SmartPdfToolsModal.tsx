import { useRef, useState } from 'react';
import {
  X,
  Upload,
  Download,
  ArrowUp,
  ArrowDown,
  Trash2,
  FilePlus2,
  Minimize2,
  CreditCard,
  Shield,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { formatBytes } from '../utils/documentScanner';
import {
  addWatermarkToPdf,
  compressPdfFile,
  exportIdCardA4Sheet,
  mergePdfFiles,
} from '../utils/pdfTools';

export type SmartPdfToolType = 'merge' | 'compress' | 'ktp' | 'watermark';

interface SmartPdfToolsModalProps {
  tool: SmartPdfToolType | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function SmartPdfToolsModal({ tool, onClose, onNotify }: SmartPdfToolsModalProps) {
  const mergeInputRef = useRef<HTMLInputElement | null>(null);
  const singlePdfRef = useRef<HTMLInputElement | null>(null);
  const frontKtpRef = useRef<HTMLInputElement | null>(null);
  const backKtpRef = useRef<HTMLInputElement | null>(null);

  const [mergeFiles, setMergeFiles] = useState<File[]>([]);
  const [mergeName, setMergeName] = useState('KlikDo_Gabungan');

  const [targetPdf, setTargetPdf] = useState<File | null>(null);
  const [compressLevel, setCompressLevel] = useState<'light' | 'medium' | 'high'>('medium');
  const [compressStats, setCompressStats] = useState<{ before: number; after: number } | null>(null);

  const [watermarkText, setWatermarkText] = useState(
    `HANYA UNTUK VERIFIKASI - ${new Date().toLocaleDateString('id-ID')}`,
  );
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.24);

  const [ktpFront, setKtpFront] = useState<File | null>(null);
  const [ktpBack, setKtpBack] = useState<File | null>(null);
  const [ktpWatermark, setKtpWatermark] = useState('');

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  if (!tool) return null;

  const titles: Record<SmartPdfToolType, { title: string; desc: string }> = {
    merge: {
      title: 'Gabung PDF (Merge)',
      desc: 'Satukan beberapa file PDF menjadi 1 dokumen rapi sesuai urutan',
    },
    compress: {
      title: 'Kompres Ukuran PDF',
      desc: 'Perkecil ukuran file PDF agar mudah diunggah ke portal & email',
    },
    ktp: {
      title: 'Scan KTP / Kartu 2 Sisi → A4',
      desc: 'Otomatis crop depan & belakang lalu susun sejajar di 1 lembar A4',
    },
    watermark: {
      title: 'Watermark Pelindung PDF',
      desc: 'Tambahkan teks miring transparan agar dokumen aman saat dibagikan',
    },
  };

  const moveMergeItem = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= mergeFiles.length) return;
    setMergeFiles((prev) => {
      const copy = [...prev];
      [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
      return copy;
    });
  };

  const handleRunMerge = async () => {
    if (mergeFiles.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const size = await mergePdfFiles(mergeFiles, mergeName);
      onNotify(`PDF berhasil digabung (${formatBytes(size)})`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menggabungkan PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunCompress = async () => {
    if (!targetPdf) return;
    setBusy(true);
    setError(null);
    setCompressStats(null);
    setProgress(5);
    try {
      const res = await compressPdfFile(targetPdf, compressLevel, setProgress);
      setCompressStats({ before: res.originalBytes, after: res.compressedBytes });
      const savedPct = Math.max(
        0,
        Math.round((1 - res.compressedBytes / Math.max(1, res.originalBytes)) * 100),
      );
      onNotify(`PDF dikompres: ${formatBytes(res.compressedBytes)} (hemat ${savedPct}%)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengompres PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunWatermark = async () => {
    if (!targetPdf) return;
    setBusy(true);
    setError(null);
    try {
      await addWatermarkToPdf(targetPdf, watermarkText, watermarkOpacity);
      onNotify('PDF dengan watermark berhasil diunduh');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan watermark.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunKtp = async (format: 'pdf' | 'jpg') => {
    if (!ktpFront) return;
    setBusy(true);
    setError(null);
    try {
      await exportIdCardA4Sheet(ktpFront, ktpBack, {
        format,
        watermarkText: ktpWatermark,
        fileName: 'Scan_KTP_A4',
      });
      onNotify(`Scan KTP A4 (.${format.toUpperCase()}) berhasil diunduh`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat lembar KTP.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label={titles[tool].title}>
      <div className="cs-sheet cs-converter-sheet">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="cs-sheet-head">
          <div>
            <h3>{titles[tool].title}</h3>
            <p>{titles[tool].desc}</p>
          </div>
          <button type="button" className="cs-icon-btn" onClick={onClose} disabled={busy}>
            <X size={18} />
          </button>
        </div>

        {error && (
          <div className="kd-error-banner" role="alert">
            <AlertTriangle size={15} />
            <span>{error}</span>
          </div>
        )}

        {/* === MERGE PDF === */}
        {tool === 'merge' && (
          <div className="kd-tool-body">
            <input
              ref={mergeInputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              className="sr-only"
              onChange={(e) => {
                if (e.target.files?.length) {
                  setMergeFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
                }
                e.target.value = '';
              }}
            />

            <label className="cs-field">
              <span>Nama File Gabungan</span>
              <input
                type="text"
                value={mergeName}
                onChange={(e) => setMergeName(e.target.value)}
                placeholder="KlikDo_Gabungan"
              />
            </label>

            <div className="kd-merge-list">
              {mergeFiles.length === 0 ? (
                <div className="kd-tool-drop" onClick={() => mergeInputRef.current?.click()}>
                  <FilePlus2 size={28} />
                  <strong>Pilih 2 atau lebih file PDF</strong>
                  <span>Ketuk di sini untuk menambahkan file PDF</span>
                </div>
              ) : (
                mergeFiles.map((f, idx) => (
                  <div key={`${f.name}-${idx}`} className="kd-merge-row">
                    <span className="kd-merge-num">{idx + 1}</span>
                    <div className="kd-merge-info">
                      <strong>{f.name}</strong>
                      <span>{formatBytes(f.size)}</span>
                    </div>
                    <button
                      type="button"
                      className="cs-icon-btn cs-icon-sm"
                      disabled={idx === 0}
                      onClick={() => moveMergeItem(idx, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className="cs-icon-btn cs-icon-sm"
                      disabled={idx === mergeFiles.length - 1}
                      onClick={() => moveMergeItem(idx, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      className="cs-icon-btn cs-icon-sm"
                      onClick={() => setMergeFiles((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="cs-conv-actions">
              <button
                type="button"
                className="cs-btn cs-btn-secondary"
                onClick={() => mergeInputRef.current?.click()}
                disabled={busy}
              >
                <Upload size={15} />
                <span>Tambah PDF</span>
              </button>
              <button
                type="button"
                className="cs-btn cs-btn-primary"
                disabled={mergeFiles.length < 2 || busy}
                onClick={() => void handleRunMerge()}
              >
                <Download size={15} />
                <span>{busy ? 'Menggabungkan...' : `Gabung (${mergeFiles.length} File)`}</span>
              </button>
            </div>
          </div>
        )}

        {/* === COMPRESS PDF === */}
        {tool === 'compress' && (
          <div className="kd-tool-body">
            <input
              ref={singlePdfRef}
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setTargetPdf(f);
                  setCompressStats(null);
                }
                e.target.value = '';
              }}
            />

            {!targetPdf ? (
              <div className="kd-tool-drop" onClick={() => singlePdfRef.current?.click()}>
                <Minimize2 size={28} />
                <strong>Pilih File PDF untuk Dikompres</strong>
                <span>Ukuran diperkecil langsung di browser Anda</span>
              </div>
            ) : (
              <div className="cs-file-pill-bar">
                <div className="cs-file-pill-info">
                  <CheckCircle2 size={16} className="cs-teal-icon" />
                  <strong>{targetPdf.name}</strong>
                  <span>({formatBytes(targetPdf.size)})</span>
                </div>
                <button
                  type="button"
                  className="cs-btn cs-btn-ghost cs-btn-sm"
                  onClick={() => singlePdfRef.current?.click()}
                >
                  Ganti
                </button>
              </div>
            )}

            <div className="kd-level-grid">
              {(
                [
                  ['light', 'Ringan', 'Ukuran paling kecil (<500KB)'],
                  ['medium', 'Seimbang', 'Jelas & tetap kecil'],
                  ['high', 'HD', 'Tajam & kompresi halus'],
                ] as const
              ).map(([lvl, label, sub]) => (
                <button
                  key={lvl}
                  type="button"
                  className={`kd-level-card ${compressLevel === lvl ? 'active' : ''}`}
                  onClick={() => setCompressLevel(lvl)}
                >
                  <strong>{label}</strong>
                  <span>{sub}</span>
                </button>
              ))}
            </div>

            {busy && (
              <div className="cs-progress">
                <div className="cs-progress-meta">
                  <span>Mengompres halaman PDF...</span>
                  <strong>{progress}%</strong>
                </div>
                <div className="cs-progress-track">
                  <div className="cs-progress-fill" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            {compressStats && (
              <div className="kd-compress-result">
                <span>
                  Asli: <strong>{formatBytes(compressStats.before)}</strong> → Hasil:{' '}
                  <strong>{formatBytes(compressStats.after)}</strong>
                </span>
              </div>
            )}

            <button
              type="button"
              className="kd-save-primary-btn"
              disabled={!targetPdf || busy}
              onClick={() => void handleRunCompress()}
            >
              <Download size={16} />
              <span>{busy ? 'Mengompres...' : 'Kompres & Unduh PDF'}</span>
            </button>
          </div>
        )}

        {/* === WATERMARK PDF === */}
        {tool === 'watermark' && (
          <div className="kd-tool-body">
            <input
              ref={singlePdfRef}
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setTargetPdf(f);
                e.target.value = '';
              }}
            />

            {!targetPdf ? (
              <div className="kd-tool-drop" onClick={() => singlePdfRef.current?.click()}>
                <Shield size={28} />
                <strong>Pilih File PDF</strong>
                <span>Tambahkan teks pengaman miring di semua halaman</span>
              </div>
            ) : (
              <div className="cs-file-pill-bar">
                <div className="cs-file-pill-info">
                  <CheckCircle2 size={16} className="cs-teal-icon" />
                  <strong>{targetPdf.name}</strong>
                </div>
                <button
                  type="button"
                  className="cs-btn cs-btn-ghost cs-btn-sm"
                  onClick={() => singlePdfRef.current?.click()}
                >
                  Ganti
                </button>
              </div>
            )}

            <label className="cs-field">
              <span>Teks Watermark</span>
              <input
                type="text"
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
                placeholder="HANYA UNTUK VERIFIKASI"
              />
            </label>

            <div className="kd-preset-row">
              {['HANYA UNTUK VERIFIKASI', 'CONFIDENTIAL', 'SALINAN / COPY'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="kd-preset-chip"
                  onClick={() => setWatermarkText(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>

            <label className="cs-field">
              <span>Transparansi ({Math.round(watermarkOpacity * 100)}%)</span>
              <input
                type="range"
                min={0.1}
                max={0.5}
                step={0.05}
                value={watermarkOpacity}
                onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
              />
            </label>

            <button
              type="button"
              className="kd-save-primary-btn"
              disabled={!targetPdf || busy}
              onClick={() => void handleRunWatermark()}
            >
              <Download size={16} />
              <span>{busy ? 'Memproses...' : 'Pasang Watermark & Unduh PDF'}</span>
            </button>
          </div>
        )}

        {/* === SCAN KTP 2 SISI -> 1 HALAMAN A4 === */}
        {tool === 'ktp' && (
          <div className="kd-tool-body">
            <input
              ref={frontKtpRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setKtpFront(f);
                e.target.value = '';
              }}
            />
            <input
              ref={backKtpRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setKtpBack(f);
                e.target.value = '';
              }}
            />

            <div className="kd-ktp-grid">
              <button
                type="button"
                className={`kd-ktp-slot ${ktpFront ? 'filled' : ''}`}
                onClick={() => frontKtpRef.current?.click()}
              >
                <CreditCard size={24} />
                <strong>{ktpFront ? '✓ Sisi Depan Siap' : 'Foto / Pilih Depan'}</strong>
                <span>{ktpFront ? ktpFront.name : 'Wajib diisi'}</span>
              </button>

              <button
                type="button"
                className={`kd-ktp-slot ${ktpBack ? 'filled' : ''}`}
                onClick={() => backKtpRef.current?.click()}
              >
                <CreditCard size={24} />
                <strong>{ktpBack ? '✓ Sisi Belakang Siap' : 'Foto / Pilih Belakang'}</strong>
                <span>{ktpBack ? ktpBack.name : 'Opsional'}</span>
              </button>
            </div>

            <label className="cs-field">
              <span>Watermark Pelindung (Opsional)</span>
              <input
                type="text"
                value={ktpWatermark}
                onChange={(e) => setKtpWatermark(e.target.value)}
                placeholder="Contoh: HANYA UNTUK VERIFIKASI BANK"
              />
            </label>

            <div className="cs-conv-actions">
              <button
                type="button"
                className="cs-btn cs-btn-secondary"
                disabled={!ktpFront || busy}
                onClick={() => void handleRunKtp('jpg')}
              >
                <Download size={15} />
                <span>{busy ? '...' : 'Unduh A4 JPG'}</span>
              </button>
              <button
                type="button"
                className="cs-btn cs-btn-primary"
                disabled={!ktpFront || busy}
                onClick={() => void handleRunKtp('pdf')}
              >
                <Download size={15} />
                <span>{busy ? 'Menyusun...' : 'Unduh A4 PDF'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
