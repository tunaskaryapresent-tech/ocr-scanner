import type { ScannedPage } from '../types/ocr';

/** The name a new scan gets, such as "KlikDo_25-12-2026_08.30" */
const AUTOMATIC_NAME = /^KlikDo_(\d{2}-\d{2}-\d{4})_\d{2}\.\d{2}$/;

/** Long names are cut off in chat lists, and some phones refuse them */
const MAX_NAME_LENGTH = 80;

/** How far down the first page a document title can be, below a letterhead */
const TITLE_LINES = 14;
const MAX_TITLE_LENGTH = 48;

// Only known titles are used: reading errors must not end up in a file name
const TITLE_PATTERNS: RegExp[] = [
  /^surat\s+(?:keterangan|kuasa|lamaran|perjanjian|pernyataan|permohonan|undangan|tugas|izin|ijin|edaran|keputusan|pengantar|perintah|rekomendasi|jalan|pesanan|penawaran|pemberitahuan|peringatan|panggilan|jual beli|sewa)(?:\s+[a-z]{2,})*$/i,
  /^(?:sales |proforma |commercial )?invoice$/i,
  /^faktur(?: pajak| penjualan| pembelian)?$/i,
  /^kwitansi(?: pembayaran)?$/i,
  /^kuitansi(?: pembayaran)?$/i,
  /^nota(?: penjualan| pembelian| dinas| pesanan| kontan)?$/i,
  /^bukti (?:pembayaran|transfer|pengiriman|penerimaan|setoran)$/i,
  /^(?:purchase|delivery) order$/i,
  /^slip gaji$/i,
  /^kartu (?:keluarga|tanda penduduk|pelajar)$/i,
  /^akta (?:kelahiran|kematian|nikah|jual beli|pendirian)$/i,
  /^(?:kutipan )?akta (?:kelahiran|kematian|nikah)$/i,
  /^(?:ijazah|sertifikat|piagam penghargaan|daftar riwayat hidup|curriculum vitae)$/i,
  /^(?:berita acara|notulen rapat|proposal|laporan)(?:\s+[a-z]{2,}){0,4}$/i,
  /^(?:daftar hadir|rincian biaya|rencana anggaran biaya)$/i,
];

function findDocumentTitle(text: string): string | null {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, TITLE_LINES);
  for (const line of lines) {
    const title = line.replace(/\s+/g, ' ').replace(/[\s:.]+$/, '');
    if (title.length > MAX_TITLE_LENGTH) continue;
    if (TITLE_PATTERNS.some((pattern) => pattern.test(title))) {
      return title.toLowerCase().replace(/(^|\s)[a-z]/g, (first) => first.toUpperCase());
    }
  }
  return null;
}

/**
 * Replaces the automatic name with the title printed on the document, such as
 * "Surat Kuasa 25-12-2026". A name the user typed is never changed.
 */
export function suggestDocumentName(current: string, pages: ScannedPage[]): string {
  const automatic = current.trim().match(AUTOMATIC_NAME);
  if (!automatic) return current;
  const title = findDocumentTitle(pages[0]?.ocrText ?? '');
  return title ? `${title} ${automatic[1]}` : current;
}

/** File name without its extension: no characters a phone refuses, no stray spaces, not too long */
export function tidyFileName(name: string): string {
  const tidy = name
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?:\.pdf)+$/i, '');
  // By character, so that an emoji is never cut in half
  return [...tidy]
    .slice(0, MAX_NAME_LENGTH)
    .join('')
    .replace(/^[.\s_-]+|[.\s_-]+$/g, '');
}
