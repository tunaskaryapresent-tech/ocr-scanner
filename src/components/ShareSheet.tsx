import { useState } from 'react';
import {
  X,
  FileCheck2,
  FilePenLine,
  FileImage,
  FileText,
  FileSpreadsheet,
  Download,
  Printer,
  MonitorSmartphone,
  Share2,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import type { ScannedPage } from '../types/ocr';
import { printImageDataUrls, printPdfInApp } from '../utils/fileDownload';
import { tidyFileName } from '../utils/documentName';
import type { MonthlyUsage } from '../utils/licenseManager';
import {
  exportStructuredLayoutToPdf,
  exportStructuredLayoutToWord,
} from '../utils/layoutReconstructor';
import { exportStructuredDocumentToExcel } from '../utils/officeConverter';
import { applyTextEdits, documentFromText } from '../utils/structuredText';
import {
  buildHybridEditablePdfBlob,
  exportHybridEditablePdf,
  exportPageAsJpg,
  renderAnnotatedPageCanvas,
  shareHybridEditablePdf,
  type PdfPageSize,
} from '../utils/pdfBuilder';
import { prepareEraser } from '../utils/documentScanner';
import { WhatsAppSendButton } from './WhatsAppSendButton';

interface ShareSheetProps {
  isOpen: boolean;
  docTitle: string;
  pages: ScannedPage[];
  activePage: ScannedPage | null;
  isPro: boolean;
  usage: MonthlyUsage;
  onDocTitleChange: (title: string) => void;
  onClose: () => void;
  onOpenOcr: () => void;
  onDocumentExported: () => void;
  onRequirePro: (reason: string) => void;
  /** Sends the document to another device of the same account */
  onOpenDeviceLink: () => void;
  onNotify: (msg: string, systemTitle?: string) => void;
}

export function ShareSheet({
  isOpen,
  docTitle,
  pages,
  activePage,
  isPro,
  usage,
  onDocTitleChange,
  onClose,
  onOpenOcr,
  onDocumentExported,
  onRequirePro,
  onOpenDeviceLink,
  onNotify,
}: ShareSheetProps) {
  const [pageSize, setPageSize] = useState<PdfPageSize>('a4');
  const [embedOcr, setEmbedOcr] = useState(true);
  const [addPageNumbers, setAddPageNumbers] = useState(false);
  const [twoUpLayout, setTwoUpLayout] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  if (!isOpen) return null;

  const freeLimitDegraded = !isPro && usage.isExceeded;

  // Built only when exporting: the page layout with the user's text corrections, one entry per read page
  const hasOcrText = pages.some((p) => p.ocrText.trim());
  const getExportDocuments = () =>
    pages
      .filter((p) => p.ocrText.trim())
      .map((p) =>
        p.structuredDoc && p.structuredDoc.blocks.length > 0
          ? applyTextEdits(p.structuredDoc, p.ocrText)
          : documentFromText(p.ocrText),
      );

  const safeTitle = tidyFileName(docTitle) || 'KlikDo-Dokumen';

  const handleExportPdfScan = async () => {
    if (pages.length === 0) return;
    setBusy('pdf-scan');
    try {
      await exportHybridEditablePdf(pages, {
        fileName: safeTitle,
        pageSize,
        jpgQuality: freeLimitDegraded ? 0.42 : 0.91,
        embedSearchableOcr: embedOcr,
        addPageNumbers,
        twoUpLayout: twoUpLayout && pages.length >= 2,
        freeLimitDegraded,
      });
      onDocumentExported();
      onNotify(
        freeLimitDegraded
          ? `Tersimpan ${safeTitle}.pdf (kuota gratis habis — ber-watermark)`
          : `Berhasil simpan ${safeTitle}.pdf (${pages.length} hal)`,
        window.KlikDoAndroid?.saveBase64FileWithNotif ? undefined : 'Dokumen PDF Tersimpan',
      );
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat PDF.');
    } finally {
      setBusy(null);
    }
  };

  const handleShareDirect = async () => {
    if (pages.length === 0) return;
    setBusy('share');
    try {
      const status = await shareHybridEditablePdf(pages, {
        fileName: safeTitle,
        pageSize,
        jpgQuality: freeLimitDegraded ? 0.42 : 0.91,
        embedSearchableOcr: embedOcr,
        addPageNumbers,
        twoUpLayout: twoUpLayout && pages.length >= 2,
        freeLimitDegraded,
      });
      if (status !== 'cancelled') {
        onDocumentExported();
        onNotify(
          status === 'shared'
            ? `Berhasil dibagikan: ${safeTitle}.pdf`
            : `Perangkat ini tidak mendukung Share langsung — file diunduh sebagai ${safeTitle}.pdf`,
        );
        onClose();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membagikan PDF.');
    } finally {
      setBusy(null);
    }
  };

  const handlePrintDirect = async () => {
    if (pages.length === 0) return;
    setBusy('print');
    try {
      if (window.KlikDoAndroid?.printBase64Pdf) {
        const { blob } = await buildHybridEditablePdfBlob(pages, {
          fileName: safeTitle,
          pageSize,
          jpgQuality: 0.91,
          embedSearchableOcr: false,
          addPageNumbers,
          twoUpLayout: twoUpLayout && pages.length >= 2,
        });
        await printPdfInApp(blob, safeTitle);
        return;
      }
      const urls: string[] = [];
      for (const p of pages) {
        await prepareEraser(p.image, p.options);
        urls.push((await renderAnnotatedPageCanvas(p, 1800)).toDataURL('image/jpeg', 0.92));
      }
      printImageDataUrls(urls, safeTitle);
      onNotify('Membuka dialog cetak dokumen...');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mencetak dokumen.');
    } finally {
      setBusy(null);
    }
  };

  const handleExportPdfEditable = async () => {
    if (!isPro) {
      onClose();
      onRequirePro(
        'Ekspor PDF Tata Letak Rapi (Kop Surat, Garis & Tabel) adalah fitur KlikDo Pro.',
      );
      return;
    }
    if (!hasOcrText) {
      onClose();
      onOpenOcr();
      onNotify('Ekstrak teks OCR dulu agar Kop Surat, Garis & Tabel ikut terbawa ke PDF Rapi');
      return;
    }
    setBusy('pdf-text');
    try {
      await exportStructuredLayoutToPdf(getExportDocuments(), `${safeTitle}-rapi`);
      onNotify('PDF Rapi (Kop Surat, Garis & Tabel) berhasil diunduh');
      onDocumentExported();
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat PDF teks.');
    } finally {
      setBusy(null);
    }
  };

  const handleExportJpg = async () => {
    if (!activePage) return;
    setBusy('jpg');
    try {
      if (pages.length === 1) {
        await exportPageAsJpg(activePage, safeTitle, 0.94, freeLimitDegraded);
        onNotify(
          freeLimitDegraded
            ? `Tersimpan ${safeTitle}.jpg (kuota gratis habis — ber-watermark)`
            : `Berhasil simpan ${safeTitle}.jpg`,
        );
      } else {
        for (let i = 0; i < pages.length; i++) {
          await exportPageAsJpg(pages[i], `${safeTitle}-hal-${i + 1}`, 0.94, freeLimitDegraded);
        }
        onNotify(`${pages.length} gambar JPG berhasil diunduh`);
      }
      onDocumentExported();
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan JPG.');
    } finally {
      setBusy(null);
    }
  };

  const handleExportOffice = async (kind: 'word' | 'excel') => {
    if (!isPro) {
      onClose();
      onRequirePro(
        `Ekspor hasil scan ke ${kind === 'word' ? 'Word (.docx) Tata Letak Rapi' : 'Excel (.xlsx)'} adalah fitur KlikDo Pro.`,
      );
      return;
    }
    if (!hasOcrText) {
      onClose();
      onOpenOcr();
      onNotify(`Ekstrak teks OCR dulu untuk ekspor ke ${kind === 'word' ? 'Word' : 'Excel'}`);
      return;
    }
    setBusy(kind);
    try {
      if (kind === 'word') {
        await exportStructuredLayoutToWord(getExportDocuments(), safeTitle);
        onNotify(`Berhasil simpan ${safeTitle}.docx (tata letak rapi)`);
      } else {
        await exportStructuredDocumentToExcel(getExportDocuments(), safeTitle);
        onNotify(`Berhasil simpan ${safeTitle}.xlsx`);
      }
      onDocumentExported();
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengekspor dokumen.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Simpan Dokumen">
      <div className="cs-sheet">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="cs-sheet-head">
          <div>
            <h3>Simpan & Bagikan</h3>
            <p>{pages.length} halaman siap diekspor ke PDF atau JPG</p>
          </div>
          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        {isPro ? (
          <div className="kd-quota-strip pro">
            <ShieldCheck size={14} />
            <span>KlikDo Pro Aktif — Ekspor HD tanpa batas & tanpa watermark</span>
          </div>
        ) : freeLimitDegraded ? (
          <div className="kd-quota-strip warn">
            <AlertTriangle size={15} />
            <span>
              Kuota gratis {usage.limit}/{usage.limit} bulan ini habis — hasil PDF/JPG diberi
              watermark & kualitas diturunkan.
            </span>
            <button
              type="button"
              className="kd-quota-upgrade-btn"
              onClick={() => {
                onClose();
                onRequirePro(`Kuota gratis ${usage.limit} dokumen bulan ini sudah habis. Upgrade ke KlikDo Pro agar tanpa batas, HD & tanpa watermark!`);
              }}
            >
              Upgrade
            </button>
          </div>
        ) : (
          <div className="kd-quota-strip info">
            <span>
              Kuota gratis bulan ini: <strong>{usage.count}/{usage.limit}</strong> dokumen (HD &
              tanpa watermark)
            </span>
            <button
              type="button"
              className="kd-quota-upgrade-btn"
              onClick={() => {
                onClose();
                onRequirePro('Upgrade KlikDo Pro mulai Rp 9.900/bulan via QRIS untuk kuota tanpa batas & semua alat PDF.');
              }}
            >
              Pro
            </button>
          </div>
        )}

        <div className="kd-name-card">
          <div className="kd-name-card-head">
            <label htmlFor="kd-save-doc-name">Nama Dokumen</label>
            {/* The name the file gets when it differs from what is in the field */}
            {safeTitle !== docTitle.trim() && (
              <span className="kd-name-preview-badge">{safeTitle}.pdf</span>
            )}
          </div>

          <div className="kd-name-input-wrap">
            <input
              id="kd-save-doc-name"
              type="text"
              value={docTitle}
              onChange={(e) => onDocTitleChange(e.target.value)}
              placeholder="Contoh: Surat_Lamaran_2026"
            />
            {docTitle && (
              <button
                type="button"
                className="kd-name-clear-btn"
                onClick={() => onDocTitleChange('')}
                aria-label="Hapus nama"
                title="Kosongkan nama"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="kd-preset-row">
            {(['Surat', 'Nota', 'Berkas', 'Tugas'] as const).map((prefix) => {
              const now = new Date();
              const dateTag = `${String(now.getDate()).padStart(2, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${now.getFullYear()}`;
              return (
                <button
                  key={prefix}
                  type="button"
                  className="kd-preset-chip"
                  onClick={() => onDocTitleChange(`${prefix}_${dateTag}`)}
                >
                  {prefix}
                </button>
              );
            })}
          </div>

          <div className="kd-size-row">
            <span className="kd-size-lbl">Ukuran Kertas</span>
            <div className="cs-size-pills" role="group" aria-label="Ukuran halaman PDF">
              {(['a4', 'f4', 'letter', 'fit'] as PdfPageSize[]).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  className={`cs-size-pill ${pageSize === sz ? 'active' : ''}`}
                  onClick={() => setPageSize(sz)}
                >
                  {sz === 'a4' ? 'A4' : sz === 'f4' ? 'F4' : sz === 'letter' ? 'Letter' : 'Fit'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <WhatsAppSendButton
          key={[safeTitle, pageSize, embedOcr, addPageNumbers, twoUpLayout].join('|')}
          buildFile={() =>
            buildHybridEditablePdfBlob(pages, {
              fileName: safeTitle,
              pageSize,
              jpgQuality: freeLimitDegraded ? 0.42 : 0.91,
              embedSearchableOcr: embedOcr,
              addPageNumbers,
              twoUpLayout: twoUpLayout && pages.length >= 2,
              freeLimitDegraded,
            })
          }
          disabled={busy !== null || pages.length === 0}
          onBusyChange={(isBusy) => setBusy(isBusy ? 'whatsapp' : null)}
          onDelivered={onDocumentExported}
          onFinished={onClose}
          onNotify={onNotify}
        />

        {/* Other apps & Print Bar */}
        <div className="cs-office-mini-row">
          <button
            type="button"
            className="cs-btn cs-btn-secondary"
            disabled={busy !== null || pages.length === 0}
            onClick={() => void handleShareDirect()}
          >
            <Share2 size={15} />
            <span>{busy === 'share' ? 'Menyiapkan...' : 'Aplikasi Lain'}</span>
          </button>
          <button
            type="button"
            className="cs-btn cs-btn-secondary"
            disabled={busy !== null || pages.length === 0}
            onClick={() => void handlePrintDirect()}
          >
            <Printer size={15} />
            <span>Cetak (Print)</span>
          </button>
          <button
            type="button"
            className="cs-btn cs-btn-secondary"
            disabled={busy !== null || pages.length === 0}
            onClick={onOpenDeviceLink}
          >
            <MonitorSmartphone size={15} />
            <span>Perangkat Saya</span>
          </button>
        </div>

        <div className="cs-export-list">
          <button
            type="button"
            className="cs-export-row featured"
            disabled={busy !== null}
            onClick={() => void handleExportPdfScan()}
          >
            <span className="cs-export-badge badge-pdf">
              <FileCheck2 size={20} />
            </span>
            <span className="cs-export-text">
              <strong>
                {busy === 'pdf-scan' ? 'Menyusun PDF...' : `Simpan PDF (${pages.length} Halaman)`}
              </strong>
              <small>Hasil scan jernih + teks/whiteout/TTD asli & bisa dicari (OCR)</small>
            </span>
            <Download size={18} className="cs-export-dl" />
          </button>

          <button
            type="button"
            className="cs-export-row"
            disabled={busy !== null}
            onClick={() => void handleExportPdfEditable()}
          >
            <span className="cs-export-badge badge-edit">
              <FilePenLine size={20} />
            </span>
            <span className="cs-export-text">
              <strong>
                {busy === 'pdf-text' ? 'Membuat PDF Teks...' : 'Simpan PDF Tata Letak Rapi'}{' '}
                {!isPro && <em className="kd-pro-pill">PRO</em>}
              </strong>
              <small>
                {hasOcrText
                  ? 'Jaga Kop Surat, garis & tabel rapi — bisa diedit di Word & Docs'
                  : 'Ekstrak teks OCR dulu agar seluruh isi PDF rapi & bisa diedit'}
              </small>
            </span>
            <Download size={18} className="cs-export-dl" />
          </button>

          <button
            type="button"
            className="cs-export-row"
            disabled={busy !== null || !activePage}
            onClick={() => void handleExportJpg()}
          >
            <span className="cs-export-badge badge-jpg">
              <FileImage size={20} />
            </span>
            <span className="cs-export-text">
              <strong>
                {busy === 'jpg'
                  ? 'Menyimpan JPG...'
                  : pages.length > 1
                    ? `Simpan Semua JPG (${pages.length} Gambar)`
                    : 'Simpan JPG Jernih'}
              </strong>
              <small>Foto dokumen lurus, bebas bayangan, kualitas tinggi</small>
            </span>
            <Download size={18} className="cs-export-dl" />
          </button>

          <div className="cs-office-mini-row">
            <button
              type="button"
              className="cs-btn cs-btn-word"
              disabled={busy !== null}
              onClick={() => void handleExportOffice('word')}
            >
              <FileText size={15} />
              <span>{busy === 'word' ? 'Menyimpan...' : 'Word (.docx)'}</span>
              {!isPro && <em className="kd-pro-pill light">PRO</em>}
            </button>
            <button
              type="button"
              className="cs-btn cs-btn-excel"
              disabled={busy !== null}
              onClick={() => void handleExportOffice('excel')}
            >
              <FileSpreadsheet size={15} />
              <span>{busy === 'excel' ? 'Menyimpan...' : 'Excel (.xlsx)'}</span>
              {!isPro && <em className="kd-pro-pill light">PRO</em>}
            </button>
          </div>
        </div>

        <div className="kd-check-stack">
          <label className="cs-check-opt">
            <input
              type="checkbox"
              checked={addPageNumbers}
              onChange={(e) => setAddPageNumbers(e.target.checked)}
            />
            <span>Tambah nomor halaman (Halaman 1/{pages.length})</span>
          </label>
          {pages.length >= 2 && (
            <label className="cs-check-opt">
              <input
                type="checkbox"
                checked={twoUpLayout}
                onChange={(e) => setTwoUpLayout(e.target.checked)}
              />
              <span>Mode 2-in-1 (2 halaman jadi 1 lembar A4 hemat cetak)</span>
            </label>
          )}
          <label className="cs-check-opt">
            <input
              type="checkbox"
              checked={embedOcr}
              onChange={(e) => setEmbedOcr(e.target.checked)}
            />
            <span>Sematkan teks OCR agar PDF bisa diblok & dicari</span>
          </label>
        </div>
      </div>
    </div>
  );
}
