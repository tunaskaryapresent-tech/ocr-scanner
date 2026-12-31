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
  Lock,
  Eye,
  EyeOff,
  FileImage,
  Images,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useBackButton } from '../utils/backButton';
import { formatBytes } from '../utils/documentScanner';
import {
  addWatermarkToPdf,
  compressPdfFile,
  convertImagesToPdf,
  convertPdfToJpgImages,
  getPdfPageCount,
  mergePdfFiles,
  organizePdfPages,
  protectPdfWithPassword,
  splitPdfPages,
  type CompressPreset,
  type WatermarkColor,
  type WatermarkPosition,
} from '../utils/pdfTools';
import { WatermarkPreview } from './WatermarkPreview';

export type SmartPdfToolType =
  | 'merge'
  | 'split'
  | 'compress'
  | 'organize'
  | 'watermark'
  | 'protect'
  | 'pdf2jpg'
  | 'img2pdf';

interface SmartPdfToolsModalProps {
  tool: SmartPdfToolType | null;
  onClose: () => void;
  onNotify: (msg: string, systemTitle?: string) => void;
}

export function SmartPdfToolsModal({ tool, onClose, onNotify }: SmartPdfToolsModalProps) {
  const mergeInputRef = useRef<HTMLInputElement | null>(null);
  const singlePdfRef = useRef<HTMLInputElement | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);

  const [mergeFiles, setMergeFiles] = useState<{ file: File; pages: number | null }[]>([]);
  const [mergeName, setMergeName] = useState('KlikDo_Gabungan');

  const [imgFiles, setImgFiles] = useState<File[]>([]);
  const [imgPdfName, setImgPdfName] = useState('KlikDo_Foto_PDF');
  const [imgPageSize, setImgPageSize] = useState<'a4' | 'f4' | 'fit'>('a4');
  const [imgAiClean, setImgAiClean] = useState(false);
  const [imgPageNumbers, setImgPageNumbers] = useState(true);

  const [targetPdf, setTargetPdf] = useState<File | null>(null);
  const [targetPages, setTargetPages] = useState<number | null>(null);
  const [outputName, setOutputName] = useState('');

  const [splitRange, setSplitRange] = useState('1');

  const [rotateDeg, setRotateDeg] = useState<0 | 90 | 180 | 270>(90);
  const [removeExpr, setRemoveExpr] = useState('');

  const [compressLevel, setCompressLevel] = useState<CompressPreset>('medium');
  const [compressStats, setCompressStats] = useState<{ before: number; after: number } | null>(null);

  const [pdfPassword, setPdfPassword] = useState('');
  const [pdfPasswordConfirm, setPdfPasswordConfirm] = useState('');
  const [showPwd, setShowPwd] = useState(false);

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
    setTargetPdf(null);
    setTargetPages(null);
    setOutputName('');
    setSplitRange('1');
    setRemoveExpr('');
    setPdfPassword('');
    setPdfPasswordConfirm('');
    setError(null);
    setCompressStats(null);
    setProgress(0);
  }, [tool]);

  useBackButton(tool !== null, () => {
    if (!busy) onClose();
  });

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
      title: 'Kompres PDF & Target Ukuran',
      desc: 'Perkecil file atau pas di bawah 200KB / 500KB / 1MB (CPNS & Portal)',
    },
    protect: {
      title: 'Kunci Password PDF',
      desc: 'Enkripsi PDF dengan kata sandi agar aman saat dikirim lewat WA/Email',
    },
    organize: {
      title: 'Putar & Hapus Halaman',
      desc: 'Putar orientasi halaman atau buang halaman yang tidak perlu',
    },
    watermark: {
      title: 'Watermark PDF',
      desc: 'Pasang teks pelindung dengan warna & posisi fleksibel',
    },
    pdf2jpg: {
      title: 'PDF → Gambar JPG',
      desc: 'Ubah setiap halaman PDF menjadi gambar JPG jernih siap kirim WA',
    },
    img2pdf: {
      title: 'Foto Galeri → 1 PDF Instan',
      desc: 'Susun banyak foto dari galeri menjadi 1 dokumen PDF A4 atau F4',
    },
  };

  const handleSelectSinglePdf = async (f: File) => {
    setTargetPdf(f);
    setCompressStats(null);
    setError(null);
    const stem = f.name.replace(/\.pdf$/i, '');
    const suffixMap: Record<SmartPdfToolType, string> = {
      merge: '_gabungan',
      img2pdf: '_foto',
      split: '_pilihan',
      compress: '_kompres',
      organize: '_atur',
      watermark: '_watermark',
      protect: '_terkunci',
      pdf2jpg: '',
    };
    setOutputName(`${stem}${tool ? suffixMap[tool] : ''}`);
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

  const moveImgItem = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= imgFiles.length) return;
    setImgFiles((prev) => {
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
      const fileSysTitle = (t: string) =>
        window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : t;
      onNotify(
        `Gabung PDF selesai (${res.pageCount} hal • ${formatBytes(res.byteLength)})`,
        fileSysTitle('Gabung PDF Selesai'),
      );
      setMergeFiles([]);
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
      const res = await splitPdfPages(targetPdf, splitRange, outputName);
      onNotify(
        `${res.pageCount} halaman berhasil dipisah (${formatBytes(res.byteLength)})`,
        window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'Pisah PDF Selesai',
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
    if (rotateDeg === 0 && !removeExpr.trim()) {
      setError('Pilih sudut putar halaman atau masukkan nomor halaman yang ingin dihapus.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await organizePdfPages(targetPdf, {
        rotateDeg,
        removeExpr,
        outputName: outputName.trim() || `${targetPdf.name.replace(/\.pdf$/i, '')}_atur`,
      });
      onNotify(
        `PDF berhasil diatur (${res.pageCount} halaman tersimpan)`,
        window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'Atur Halaman PDF Selesai',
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
      const res = await compressPdfFile(targetPdf, compressLevel, setProgress, outputName);
      setCompressStats({ before: res.originalBytes, after: res.compressedBytes });
      const savedPct = Math.round(
        (1 - res.compressedBytes / Math.max(1, res.originalBytes)) * 100,
      );
      if (!res.reachedTarget) {
        setError(
          `Ukuran terkecil yang bisa dicapai ${formatBytes(res.compressedBytes)}, belum di bawah target. Coba pisah halamannya dulu.`,
        );
      }
      onNotify(
        savedPct < 1
          ? `PDF ini sudah kecil (${formatBytes(res.compressedBytes)}), isinya tidak diubah`
          : `PDF dikompres menjadi ${formatBytes(res.compressedBytes)} (hemat ${savedPct}%)`,
        window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'Kompres PDF Selesai',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengompres PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunProtect = async () => {
    if (!targetPdf) return;
    if (pdfPassword.trim().length < 3) {
      setError('Password minimal 3 karakter.');
      return;
    }
    if (pdfPassword !== pdfPasswordConfirm) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const size = await protectPdfWithPassword(targetPdf, pdfPassword, outputName);
      setPdfPassword('');
      setPdfPasswordConfirm('');
      onNotify(
        `PDF terkunci password tersimpan (${formatBytes(size)})`,
        window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'PDF Terkunci Password',
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunci PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunPdf2Jpg = async () => {
    if (!targetPdf) return;
    setBusy(true);
    setError(null);
    setProgress(5);
    try {
      const count = await convertPdfToJpgImages(targetPdf, setProgress, outputName);
      onNotify(
        `${count} gambar JPG jernih berhasil disimpan`,
        window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'PDF ke JPG Selesai',
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengonversi PDF ke JPG.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunImg2Pdf = async () => {
    if (imgFiles.length === 0) return;
    setBusy(true);
    setError(null);
    setProgress(5);
    try {
      const res = await convertImagesToPdf(
        imgFiles,
        {
          fileName: imgPdfName,
          pageSize: imgPageSize,
          applyAiClean: imgAiClean,
          addPageNumbers: imgPageNumbers,
        },
        setProgress,
      );
      onNotify(
        `${res.pageCount} foto berhasil disatukan (${formatBytes(res.byteLength)})`,
        window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'Foto ke PDF Selesai',
      );
      setImgFiles([]);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat PDF dari foto.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunWatermark = async () => {
    if (!targetPdf) return;
    if (!watermarkText.trim()) {
      setError('Masukkan teks watermark terlebih dahulu.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await addWatermarkToPdf(targetPdf, watermarkText, {
        opacity: watermarkOpacity,
        color: watermarkColor,
        position: watermarkPosition,
        outputName,
      });
      onNotify(
        'PDF dengan watermark berhasil disimpan',
        window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'Watermark PDF Selesai',
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan watermark.');
    } finally {
      setBusy(false);
    }
  };

  const renderOutputNameInput = (ext = '.pdf') =>
    targetPdf ? (
      <label className="cs-field">
        <span>Nama Dokumen Hasil ({ext})</span>
        <input
          type="text"
          value={outputName}
          onChange={(e) => setOutputName(e.target.value)}
          placeholder="Nama file sebelum disimpan"
        />
      </label>
    ) : null;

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
              {formatBytes(targetPdf.size)}
              {targetPages ? ` • ${targetPages} hal` : ''}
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

        {/* === PROTECT PDF WITH PASSWORD === */}
        {tool === 'protect' && (
          <div className="kd-tool-body">
            {renderSinglePdfPicker(
              Lock,
              'Pilih File PDF untuk Dikunci',
              'Enkripsi RC4-128 standar — aman dibuka di HP & laptop',
            )}

            {renderOutputNameInput('.pdf')}

            <label className="cs-field">
              <span>Kata Sandi PDF</span>
              <div className="kd-pwd-input-wrap">
                <input
                  type={showPwd ? 'text' : 'password'}
                  value={pdfPassword}
                  onChange={(e) => setPdfPassword(e.target.value)}
                  placeholder="Minimal 3 karakter"
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="kd-pwd-eye"
                  onClick={() => setShowPwd((v) => !v)}
                  aria-label="Lihat kata sandi"
                >
                  {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>

            <label className="cs-field">
              <span>Ulangi Kata Sandi</span>
              <input
                type={showPwd ? 'text' : 'password'}
                value={pdfPasswordConfirm}
                onChange={(e) => setPdfPasswordConfirm(e.target.value)}
                placeholder="Ketik ulang kata sandi"
                autoComplete="new-password"
              />
            </label>

            <button
              type="button"
              className="kd-save-primary-btn"
              disabled={!targetPdf || !pdfPassword.trim() || busy}
              onClick={() => void handleRunProtect()}
            >
              <Lock size={16} />
              <span>{busy ? 'Mengenkripsi PDF...' : 'Kunci & Unduh PDF'}</span>
            </button>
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

            {renderOutputNameInput('.pdf')}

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

        {/* === COMPRESS PDF + TARGET SIZE (<200KB / <500KB / <1MB) === */}
        {tool === 'compress' && (
          <div className="kd-tool-body">
            {renderSinglePdfPicker(
              Minimize2,
              'Pilih File PDF untuk Dikompres',
              'Kompresi cepat atau target ukuran khusus portal CPNS/kerja',
            )}

            {renderOutputNameInput('.pdf')}

            <div className="kd-level-grid">
              {(
                [
                  ['light', 'Ringan', 'Paling kecil'],
                  ['medium', 'Seimbang', 'Jelas & hemat'],
                  ['high', 'Tajam', 'Kualitas HD'],
                  ['target200', '< 200 KB', 'Syarat CPNS'],
                  ['target500', '< 500 KB', 'Portal Kerja'],
                  ['target1000', '< 1 MB', 'Unggah Email'],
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

        {/* === PDF -> JPG IMAGES === */}
        {tool === 'pdf2jpg' && (
          <div className="kd-tool-body">
            {renderSinglePdfPicker(
              FileImage,
              'Pilih File PDF → JPG',
              'Setiap halaman PDF diubah jadi gambar JPG HD',
            )}

            {renderOutputNameInput('.jpg')}

            {busy && (
              <div className="cs-progress">
                <div className="cs-progress-meta">
                  <span>Mengonversi halaman ke JPG...</span>
                  <strong>{progress}%</strong>
                </div>
                <div className="cs-progress-track">
                  <div className="cs-progress-fill" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            <button
              type="button"
              className="kd-save-primary-btn"
              disabled={!targetPdf || busy}
              onClick={() => void handleRunPdf2Jpg()}
            >
              <Download size={16} />
              <span>
                {busy
                  ? 'Mengonversi...'
                  : targetPages
                    ? `Unduh ${targetPages} Gambar JPG`
                    : 'Konversi & Unduh JPG'}
              </span>
            </button>
          </div>
        )}

        {/* === GALLERY PHOTOS -> 1 INSTANT PDF === */}
        {tool === 'img2pdf' && (
          <div className="kd-tool-body">
            <input
              ref={imgInputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={(e) => {
                if (e.target.files?.length) {
                  // Read the list now: it is emptied below, before React may run the update
                  const picked = Array.from(e.target.files);
                  setImgFiles((prev) => [...prev, ...picked]);
                }
                e.target.value = '';
              }}
            />

            <div className="cs-sheet-form">
              <label className="cs-field">
                <span>Nama File PDF</span>
                <input
                  type="text"
                  value={imgPdfName}
                  onChange={(e) => setImgPdfName(e.target.value)}
                  placeholder="KlikDo_Foto_PDF"
                />
              </label>
              <div className="cs-size-pills" role="group" aria-label="Ukuran kertas">
                {(['a4', 'f4', 'fit'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={`cs-size-pill ${imgPageSize === sz ? 'active' : ''}`}
                    onClick={() => setImgPageSize(sz)}
                  >
                    {sz === 'a4' ? 'A4' : sz === 'f4' ? 'F4' : 'Fit'}
                  </button>
                ))}
              </div>
            </div>

            <div className="kd-merge-list">
              {imgFiles.length === 0 ? (
                <div className="kd-tool-drop" onClick={() => imgInputRef.current?.click()}>
                  <Images size={28} />
                  <strong>Pilih Banyak Foto dari Galeri</strong>
                  <span>Langsung disusun menjadi 1 PDF A4 / F4</span>
                </div>
              ) : (
                imgFiles.map((f, idx) => (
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
                      onClick={() => moveImgItem(idx, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className="cs-icon-btn cs-icon-sm"
                      disabled={idx === imgFiles.length - 1}
                      onClick={() => moveImgItem(idx, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      className="cs-icon-btn cs-icon-sm"
                      onClick={() => setImgFiles((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="kd-check-stack">
              <label className="cs-check-opt">
                <input
                  type="checkbox"
                  checked={imgAiClean}
                  onChange={(e) => setImgAiClean(e.target.checked)}
                />
                <span>Terapkan filter AI Bersih (putih jernih)</span>
              </label>
              <label className="cs-check-opt">
                <input
                  type="checkbox"
                  checked={imgPageNumbers}
                  onChange={(e) => setImgPageNumbers(e.target.checked)}
                />
                <span>Tambah nomor halaman (Halaman 1/N)</span>
              </label>
            </div>

            {busy && (
              <div className="cs-progress">
                <div className="cs-progress-meta">
                  <span>Menyusun PDF dari foto...</span>
                  <strong>{progress}%</strong>
                </div>
                <div className="cs-progress-track">
                  <div className="cs-progress-fill" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            <div className="cs-conv-actions">
              <button
                type="button"
                className="cs-btn cs-btn-secondary"
                onClick={() => imgInputRef.current?.click()}
                disabled={busy}
              >
                <Upload size={15} />
                <span>Tambah Foto</span>
              </button>
              <button
                type="button"
                className="cs-btn cs-btn-primary"
                disabled={imgFiles.length === 0 || busy}
                onClick={() => void handleRunImg2Pdf()}
              >
                <Download size={15} />
                <span>{busy ? 'Menyusun...' : `Buat PDF (${imgFiles.length} Foto)`}</span>
              </button>
            </div>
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

            {renderOutputNameInput('.pdf')}

            <div className="kd-level-grid cols-4">
              {(
                [
                  [0, 'Tetap'],
                  [90, '90°'],
                  [180, '180°'],
                  [270, '270°'],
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

            {targetPdf && (
              <WatermarkPreview
                file={targetPdf}
                text={watermarkText}
                opacity={watermarkOpacity}
                color={watermarkColor}
                position={watermarkPosition}
              />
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

            {renderOutputNameInput('.pdf')}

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
