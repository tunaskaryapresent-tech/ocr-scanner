import { useState } from 'react';
import {
  Copy,
  Check,
  Download,
  Wand2,
  Trash2,
  Type,
  FileText,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import type { OcrResult } from '../types/ocr';
import { countWords } from '../utils/ocrEngine';

interface ResultPanelProps {
  text: string;
  resultMeta: Omit<OcrResult, 'text'> | null;
  isScanning: boolean;
  onChangeText: (value: string) => void;
  onCleanText: () => void;
  onClearText: () => void;
  onNotify: (message: string) => void;
}

export function ResultPanel({
  text,
  resultMeta,
  isScanning,
  onChangeText,
  onCleanText,
  onClearText,
  onNotify,
}: ResultPanelProps) {
  const [copied, setCopied] = useState(false);
  const [monoFont, setMonoFont] = useState(false);

  const words = countWords(text);
  const chars = text.length;

  const handleCopy = async () => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onNotify('Teks berhasil disalin ke clipboard');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Gagal menyalin otomatis. Gunakan Ctrl+C pada kotak teks.');
    }
  };

  const handleDownload = (format: 'txt' | 'md' | 'json') => {
    if (!text.trim()) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    let content = text;
    let mime = 'text/plain;charset=utf-8';

    if (format === 'md') {
      content = `# Hasil Scan OCR\n\n- Waktu: ${new Date().toLocaleString('id-ID')}\n- Akurasi: ${resultMeta ? `${resultMeta.confidence}%` : '-'}\n\n---\n\n${text}\n`;
      mime = 'text/markdown;charset=utf-8';
    } else if (format === 'json') {
      content = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          language: resultMeta?.language ?? null,
          confidence: resultMeta?.confidence ?? null,
          words,
          chars,
          text,
        },
        null,
        2,
      );
      mime = 'application/json;charset=utf-8';
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `scan-ocr-${stamp}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`Berhasil mengunduh file .${format}`);
  };

  const confidenceLevel =
    !resultMeta
      ? ''
      : resultMeta.confidence >= 80
        ? 'conf-high'
        : resultMeta.confidence >= 55
          ? 'conf-mid'
          : 'conf-low';

  return (
    <section className="panel result-panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Hasil Teks OCR</h2>
          <p className="panel-subtitle">
            {text.trim()
              ? 'Anda dapat langsung mengedit, merapikan, menyalin, atau mengekspor teks'
              : 'Hasil pembacaan teks akan muncul di sini'}
          </p>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className={`btn btn-ghost btn-sm ${monoFont ? 'active-chip' : ''}`}
            onClick={() => setMonoFont((v) => !v)}
            title="Ubah font monospace / normal"
          >
            <Type size={15} />
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleCopy}
            disabled={!text.trim()}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
            <span>{copied ? 'Tersalin' : 'Salin'}</span>
          </button>
        </div>
      </div>

      <div className="stats-strip">
        <span className="stat-chip">
          <FileText size={13} />
          {words} kata • {chars} karakter
        </span>
        {resultMeta && (
          <>
            <span className={`stat-chip ${confidenceLevel}`}>
              <ShieldCheck size={13} />
              Akurasi {resultMeta.confidence}%
            </span>
            <span className="stat-chip">
              <Clock size={13} />
              {(resultMeta.durationMs / 1000).toFixed(1)} dtk
            </span>
          </>
        )}
      </div>

      <div className="editor-wrap">
        <textarea
          className={`result-textarea ${monoFont ? 'font-mono' : ''}`}
          value={text}
          onChange={(e) => onChangeText(e.target.value)}
          placeholder={
            isScanning
              ? 'Sedang mengenali karakter pada gambar...'
              : 'Belum ada hasil scan.\n\nTips akurasi tinggi:\n• Gunakan filter "Dokumen B&W" untuk struk, buku, atau kertas cetak.\n• Gunakan fitur Crop untuk menyorot bagian teks tertentu.\n• Pastikan orientasi teks tegak lurus (gunakan tombol Putar bila miring).'
          }
          spellCheck={false}
        />
      </div>

      <div className="result-footer">
        <div className="footer-left">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onCleanText}
            disabled={!text.trim()}
            title="Rapikan spasi ganda dan baris terpotong"
          >
            <Wand2 size={14} />
            <span>Rapikan Teks</span>
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm danger-hover"
            onClick={onClearText}
            disabled={!text.trim()}
          >
            <Trash2 size={14} />
            <span>Bersihkan</span>
          </button>
        </div>

        <div className="footer-right">
          <span className="export-label">
            <Download size={13} />
            Unduh:
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => handleDownload('txt')}
            disabled={!text.trim()}
          >
            .TXT
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => handleDownload('md')}
            disabled={!text.trim()}
          >
            .MD
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => handleDownload('json')}
            disabled={!text.trim()}
          >
            .JSON
          </button>
        </div>
      </div>
    </section>
  );
}
