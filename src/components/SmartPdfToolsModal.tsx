import { useEffect, useRef, useState } from 'react';
import {
  X,
  Upload,
  Download,
  ArrowUp,
  ArrowDown,
  Trash2,
  FilePlus2,
  Minimize2,
  Scissors,
  RotateCw,
  Shield,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { formatBytes } from '../utils/documentScanner';
import {
  addWatermarkToPdf,
  compressPdfFile,
  getPdfPageCount,
  mergePdfFiles,
  organizePdfPages,
  splitPdfPages,
  type WatermarkColor,
  type WatermarkPosition,
} from '../utils/pdfTools';

export type SmartPdfToolType = 'merge' | 'split' | 'compress' | 'organize' | 'watermark';

interface SmartPdfToolsModalProps {
  tool: SmartPdfToolType | null;
  onClose: () => void;
  onNotify: (msg: string, systemTitle?: string) => void;
}

export function SmartPdfToolsModal({ tool, onClose, onNotify }: SmartPdfToolsModalProps) {
  const mergeInputRef = useRef<HTMLInputElement | null>(null);
  const singlePdfRef = useRef<HTMLInputElement | null>(null);

  const [mergeFiles, setMergeFiles] = useState<{ file: File; pages: number | null }[]>([]);
  const [mergeName, setMergeName] = useState('KlikDo_Gabungan');

  const [targetPdf, setTargetPdf] = useState<File | null>(null);
  const [targetPages, setTargetPages] = useState<number | null>(null);

  const [splitRange, setSplitRange] = useState('1');
  const [splitName, setSplitName] = useState('');

  const [rotateDeg, setRotateDeg] = useState<0 | 90 | 180 | 270>(90);
  const [removeExpr, setRemoveExpr] = useState('');

  const [compressLevel, setCompressLevel] = useState<'light' | 'medium' | 'high'>('medium');
  const [compressStats, setCompressStats] = useState<{ before: number; after: number } | null>(null);

  const [watermarkText, setWatermarkText] = useState(
    `VERIFIKASI - ${new Date().toLocaleDateString('id-ID')}`,
  );
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.24);
  const [watermarkColor, setWatermarkColor] = useState<WatermarkColor>('blue');
  const [watermarkPosition, setWatermarkPosition] = useState<WatermarkPosition>('diagonal');

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setCompressStats(null);
    setProgress(0);
  }, [tool]);

  if (!tool) return null;

  const titles: Record<SmartPdfToolType, { title: string; desc: string }> = {
    merge: {
      title: 'Gabung PDF',
      desc: 'Satukan beberapa PDF menjadi 1 file rapi sesuai urutan',
    },
    split: {
      title: 'Pisah Halaman PDF',
      desc: 'Ambil halaman tertentu (contoh: 1-3, 5) menjadi PDF baru',
    },
    compress: {
      title: 'Kompres PDF',
      desc: 'Perkecil ukuran file agar cepat diunggah & dikirim',
    },
    organize: {
      title: 'Putar & Hapus Halaman',
      desc: 'Putar orientasi halaman atau buang halaman yang tidak perlu',
    },
    watermark: {
      title: 'Watermark PDF',
      desc: 'Pasang teks pelindung dengan warna & posisi fleksibel',
    },
  };

  const handleSelectSinglePdf = async (f: File) => {
    setTargetPdf(f);
    setCompressStats(null);
    setError(null);
    setSplitName(`${f.name.replace(/\.pdf$/i, '')}_pilihan`);
    try {
      const count = await getPdfPageCount(f);
      setTargetPages(count);
      setSplitRange(count > 1 ? `1-${Math.min(3, count)}` : '1');
    } catch {
      setTargetPages(null);
    }
  };

  const handleAddMergeFiles = async (incoming: File[]) => {
    const entries = await Promise.all(
      incoming.map(async (file) => {
        try {
          const pages = await getPdfPageCount(file);
          return { file, pages };
        } catch {
          return { file, pages: null };
        }
      }),
    );
    setMergeFiles((prev) => [...prev, ...entries]);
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
      const res = await mergePdfFiles(
        mergeFiles.map((m) => m.file),
        mergeName,
      );
      onNotify(
        `Gabung PDF selesai (${res.pageCount} hal • ${formatBytes(res.byteLength)})`,
        'Gabung PDF Selesai',
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menggabungkan PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunSplit = async () => {
    if (!targetPdf) return;
    setBusy(true);
    setError(null);
    try {
      const res = await splitPdfPages(targetPdf, splitRange, splitName);
      onNotify(
        `${res.pageCount} halaman berhasil dipisah (${formatBytes(res.byteLength)})`,
        'Pisah PDF Selesai',
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memisahkan halaman PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunOrganize = async () => {
    if (!targetPdf) return;
    setBusy(true);
    setError(null);
    try {
      const res = await organizePdfPages(targetPdf, {
        rotateDeg,
        removeExpr,
        outputName: `${targetPdf.name.replace(/\.pdf$/i, '')}_atur`,
      });
      onNotify(
        `PDF berhasil diatur (${res.pageCount} halaman tersimpan)`,
        'Atur Halaman PDF Selesai',
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengatur halaman PDF.');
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
      onNotify(
        `PDF dikompres menjadi ${formatBytes(res.compressedBytes)} (hemat ${savedPct}%)`,
        'Kompres PDF Selesai',
      );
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
      await addWatermarkToPdf(targetPdf, watermarkText, {
        opacity: watermarkOpacity,
        color: watermarkColor,
        position: watermarkPosition,
      });
      onNotify('PDF dengan watermark berhasil disimpan', 'Watermark PDF Selesai');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan watermark.');
    } finally {
      setBusy(false);
    }
  };

  const renderSinglePdfPicker = (IconComp: typeof Minimize2, label: string, sub: string) => (
    <>
      <input
        ref={singlePdfRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleSelectSinglePdf(f);
          e.target.value = '';
        }}
      />
      {!targetPdf ? (
        <div className="kd-tool-drop" onClick={() => singlePdfRef.current?.click()}>
          <IconComp size={28} />
          <strong>{label}</strong>
          <span>{sub}</span>
        </div>
      ) : (
        <div className="cs-file-pill-bar">
          <div className="cs-file-pill-info">
            <CheckCircle2 size={16} className="cs-teal-icon" />
            <strong>{targetPdf.name}</strong>
            <span>
              ({formatBytes(targetPdf.size)}
              {targetPages ? ` • ${targetPages} hal` : ''})
            </span>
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
    </>
  );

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
                  void handleAddMergeFiles(Array.from(e.target.files));
                }
                e.target.value = '';
              }}
            />

            <label className="cs-field">
              <span>Nama File Hasil</span>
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
                  <span>Ketuk di sini untuk menambahkan file</span>
                </div>
              ) : (
                mergeFiles.map((item, idx) => (
                  <div key={`${item.file.name}-${idx}`} className="kd-merge-row">
                    <span className="kd-merge-num">{idx + 1}</span>
                    <div className="kd-merge-info">
                      <strong>{item.file.name}</strong>
                      <span>
                        {formatBytes(item.file.size)}
                        {item.pages ? ` • ${item.pages} hal` : ''}
                      </span>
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

        {/* === SPLIT PDF === */}
        {tool === 'split' && (
          <div className="kd-tool-body">
            {renderSinglePdfPicker(
              Scissors,
              'Pilih File PDF untuk Dipisah',
              'Ambil halaman tertentu menjadi file PDF terpisah',
            )}

            <label className="cs-field">
              <span>Halaman yang Diambil {targetPages ? `(Total ${targetPages} hal)` : ''}</span>
              <input
                type="text"
                value={splitRange}
                onChange={(e) => setSplitRange(e.target.value)}
                placeholder="Contoh: 1-3, 5"
              />
            </label>

            {targetPages && targetPages > 1 && (
              <div className="kd-preset-row">
                <button
                  type="button"
                  className="kd-preset-chip"
                  onClick={() => setSplitRange('1')}
                >
                  Halaman 1 saja
                </button>
                <button
                  type="button"
                  className="kd-preset-chip"
                  onClick={() => setSplitRange(`1-${Math.ceil(targetPages / 2)}`)}
                >
                  Separuh Awal (1-{Math.ceil(targetPages / 2)})
                </button>
                <button
                  type="button"
                  className="kd-preset-chip"
                  onClick={() => setSplitRange(`${Math.ceil(targetPages / 2) + 1}-${targetPages}`)}
                >
                  Separuh Akhir
                </button>
              </div>
            )}

            <button
              type="button"
              className="kd-save-primary-btn"
              disabled={!targetPdf || !splitRange.trim() || busy}
              onClick={() => void handleRunSplit()}
            >
              <Download size={16} />
              <span>{busy ? 'Memisahkan...' : 'Pisah & Unduh PDF'}</span>
            </button>
          </div>
        )}

        {/* === COMPRESS PDF === */}
        {tool === 'compress' && (
          <div className="kd-tool-body">
            {renderSinglePdfPicker(
              Minimize2,
              'Pilih File PDF untuk Dikompres',
              'Kompresi cepat & privat langsung di perangkat Anda',
            )}

            <div className="kd-level-grid">
              {(
                [
                  ['light', 'Ringan', 'Paling kecil'],
                  ['medium', 'Seimbang', 'Jelas & hemat'],
                  ['high', 'Tajam', 'Kualitas HD'],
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

        {/* === ORGANIZE / ROTATE / DELETE PAGES === */}
        {tool === 'organize' && (
          <div className="kd-tool-body">
            {renderSinglePdfPicker(
              RotateCw,
              'Pilih File PDF',
              'Putar halaman miring atau hapus halaman yang tidak perlu',
            )}

            <div className="kd-level-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
              {(
                [
                  [0, 'Tetap'],
                  [90, 'Putar 90°'],
                  [180, 'Putar 180°'],
                  [270, 'Putar 270°'],
                ] as const
              ).map(([deg, label]) => (
                <button
                  key={deg}
                  type="button"
                  className={`kd-level-card ${rotateDeg === deg ? 'active' : ''}`}
                  onClick={() => setRotateDeg(deg)}
                >
                  <strong>{label}</strong>
                </button>
              ))}
            </div>

            <label className="cs-field">
              <span>Hapus Halaman (Opsional{targetPages ? `, total ${targetPages} hal` : ''})</span>
              <input
                type="text"
                value={removeExpr}
                onChange={(e) => setRemoveExpr(e.target.value)}
                placeholder="Kosongkan jika tidak hapus, mis: 2, 4"
              />
            </label>

            <button
              type="button"
              className="kd-save-primary-btn"
              disabled={!targetPdf || busy}
              onClick={() => void handleRunOrganize()}
            >
              <Download size={16} />
              <span>{busy ? 'Memproses...' : 'Terapkan & Unduh PDF'}</span>
            </button>
          </div>
        )}

        {/* === WATERMARK PDF === */}
        {tool === 'watermark' && (
          <div className="kd-tool-body">
            {renderSinglePdfPicker(
              Shield,
              'Pilih File PDF',
              'Pasang teks pelindung di setiap halaman dokumen',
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
              {['HANYA UNTUK VERIFIKASI', 'CONFIDENTIAL', 'SALINAN'].map((preset) => (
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

            <div className="kd-wm-options">
              <div className="kd-preset-row">
                {(
                  [
                    ['diagonal', 'Diagonal'],
                    ['center', 'Tengah'],
                    ['footer', 'Bawah'],
                  ] as [WatermarkPosition, string][]
                ).map(([pos, label]) => (
                  <button
                    key={pos}
                    type="button"
                    className={`kd-preset-chip ${watermarkPosition === pos ? 'active' : ''}`}
                    onClick={() => setWatermarkPosition(pos)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="kd-preset-row">
                {(
                  [
                    ['blue', 'Biru'],
                    ['red', 'Merah'],
                    ['gray', 'Abu-abu'],
                  ] as [WatermarkColor, string][]
                ).map(([col, label]) => (
                  <button
                    key={col}
                    type="button"
                    className={`kd-preset-chip ${watermarkColor === col ? 'active' : ''}`}
                    onClick={() => setWatermarkColor(col)}
                  >
                    {label}
                  </button>
                ))}
              </div>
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
              <span>{busy ? 'Memproses...' : 'Pasang Watermark & Unduh'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
