/**
 * Recognises what kind of document a text comes from: which folder it belongs in and what to call it.
 * Only printed titles and labelled fields are used, because reading errors must not end up in a name.
 */
export interface DocumentKind {
  folder: string;
  title: string;
}

const IDENTITY = 'Identitas';
const FINANCE = 'Keuangan';
const LETTERS = 'Surat';
const DIPLOMAS = 'Ijazah & Sertifikat';
const VEHICLES = 'Kendaraan';
const APPLICATIONS = 'Lamaran Kerja';
const REPORTS = 'Laporan';

/** Folders that are filled automatically; the user can add others */
export const AUTOMATIC_FOLDERS = [
  IDENTITY,
  FINANCE,
  LETTERS,
  DIPLOMAS,
  VEHICLES,
  APPLICATIONS,
  REPORTS,
];

/** How far down the page a document title can be, below a letterhead */
const TITLE_ROWS = 14;
const MAX_TITLE_LENGTH = 48;
const MAX_SUBJECT_LENGTH = 40;

type Detail = 'person' | 'number';

interface TitleRule {
  pattern: RegExp;
  folder: string;
  /** Used instead of the printed title */
  title?: string;
  detail?: Detail;
}

const TITLE_RULES: TitleRule[] = [
  { pattern: /^surat izin mengemudi\b/i, folder: IDENTITY, title: 'SIM', detail: 'person' },
  { pattern: /^surat tanda nomor kendaraan\b/i, folder: VEHICLES, title: 'STNK' },
  { pattern: /^buku pemilik kendaraan\b/i, folder: VEHICLES, title: 'BPKB' },
  { pattern: /^surat tanda tamat belajar$/i, folder: DIPLOMAS, title: 'Ijazah', detail: 'person' },
  { pattern: /^surat lamaran(?:\s+[a-z]{2,})*$/i, folder: APPLICATIONS },
  { pattern: /^(?:daftar riwayat hidup|curriculum vitae)$/i, folder: APPLICATIONS },
  {
    pattern:
      /^surat (?:keterangan|kuasa|perjanjian|pernyataan|permohonan|undangan|tugas|izin|ijin|edaran|keputusan|pengantar|perintah|rekomendasi|jalan|pesanan|penawaran|pemberitahuan|peringatan|panggilan|jual beli|sewa)(?:\s+[a-z]{2,})*$/i,
    folder: LETTERS,
  },
  { pattern: /^(?:berita acara|notulen rapat)(?:\s+[a-z]{2,}){0,4}$/i, folder: LETTERS },
  { pattern: /^akta (?:jual beli|pendirian)$/i, folder: LETTERS },
  {
    pattern: /^((?:sales |proforma |commercial )?invoice)(?:\s*(?:#|no\b|nomor\b|number\b).*)?$/i,
    folder: FINANCE,
    detail: 'number',
  },
  {
    pattern: /^(faktur(?: pajak| penjualan| pembelian)?)(?:\s*(?:#|no\b|nomor\b).*)?$/i,
    folder: FINANCE,
    detail: 'number',
  },
  {
    pattern: /^(k[wu]itansi(?: pembayaran)?)(?:\s*(?:#|no\b|nomor\b).*)?$/i,
    folder: FINANCE,
    detail: 'number',
  },
  { pattern: /^nota(?: penjualan| pembelian| pesanan| kontan)?$/i, folder: FINANCE, detail: 'number' },
  { pattern: /^nota dinas$/i, folder: LETTERS },
  { pattern: /^bukti (?:pembayaran|transfer|pengiriman|penerimaan|setoran)$/i, folder: FINANCE },
  { pattern: /^(?:purchase|delivery) order$/i, folder: FINANCE, detail: 'number' },
  { pattern: /^slip gaji$/i, folder: FINANCE, detail: 'person' },
  { pattern: /^(?:rincian biaya|rencana anggaran biaya)$/i, folder: FINANCE },
  { pattern: /^kartu keluarga$/i, folder: IDENTITY },
  { pattern: /^kartu tanda penduduk$/i, folder: IDENTITY, title: 'KTP', detail: 'person' },
  { pattern: /^kartu pelajar$/i, folder: IDENTITY, detail: 'person' },
  { pattern: /^kartu indonesia sehat$/i, folder: IDENTITY, title: 'Kartu BPJS', detail: 'person' },
  { pattern: /^(?:kutipan )?akta (?:kelahiran|kematian|nikah)$/i, folder: IDENTITY },
  { pattern: /^ijazah$/i, folder: DIPLOMAS, detail: 'person' },
  { pattern: /^(?:transkrip nilai|daftar nilai)$/i, folder: DIPLOMAS, detail: 'person' },
  { pattern: /^(?:sertifikat|piagam penghargaan)$/i, folder: DIPLOMAS },
  { pattern: /^certificate(?: of [a-z]{4,})?$/i, folder: DIPLOMAS },
  { pattern: /^(?:proposal|laporan)(?:\s+[a-z]{2,}){0,4}$/i, folder: REPORTS },
  { pattern: /^daftar hadir$/i, folder: REPORTS },
];

/** "I N V O I C E" is how wide letter spacing is read */
function joinSpacedLetters(text: string): string {
  return /^(?:\S ){3,}\S$/.test(text) ? text.replace(/ /g, '') : text;
}

function titleCase(text: string): string {
  return text.toLowerCase().replace(/(^|[\s.'-])[a-z]/g, (first) => first.toUpperCase());
}

/** A title is printed in capitals or title case; "surat keterangan sehat" inside a sentence is not one */
const looksLikeTitle = (text: string) =>
  text.split(' ').every((word) => word.length < 4 || !/^[a-z]/.test(word));

function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength + 1).replace(/\s+\S*$/, '');
}

/** What stands behind a label, such as "Nama : BUDI" */
function readField(rows: string[], label: string): string | null {
  const field = new RegExp(`^(?:\\d{1,2}\\.\\s*)?(?:${label})[\\s.]*[:;]\\s*(.+)$`, 'i');
  for (const row of rows) {
    const value = row.match(field)?.[1].trim();
    if (value) return value;
  }
  return null;
}

function findPerson(rows: string[]): string | null {
  const value = readField(rows, 'nama(?: lengkap| siswa| karyawan| peserta| pegawai| mahasiswa)?(?: ?\\/ ?name)?');
  if (!value || !/^[a-z][a-z.,' -]{2,39}$/i.test(value)) return null;
  return titleCase(value.replace(/[\s.,-]+$/, ''));
}

const NUMBER = '([a-z0-9][a-z0-9/.-]{1,23})';
const NUMBER_PATTERNS = [
  new RegExp(
    `\\b(?:invoice|inv|faktur|nota|k[wu]itansi|po|order)\\s*(?:no|nomor|number|#)\\.?\\s*[:.#]?\\s*${NUMBER}(?=\\s|$)`,
    'i',
  ),
  new RegExp(
    `\\b(?:no|nomor)\\.?\\s*(?:invoice|faktur|nota|k[wu]itansi|po|order)\\s*[:.#]?\\s*${NUMBER}(?=\\s|$)`,
    'i',
  ),
  new RegExp(`^(?:no|nomor)\\.?\\s*[:#]\\s*${NUMBER}(?=\\s|$)`, 'i'),
];

function findNumber(texts: string[]): string | null {
  for (const pattern of NUMBER_PATTERNS) {
    for (const text of texts) {
      const number = text.match(pattern)?.[1].replace(/[/.-]+$/, '');
      if (number && /\d/.test(number)) return number.toUpperCase();
    }
  }
  return null;
}

/** An identity card has no title of its own, only the fields that every card has */
function isIdentityCard(rows: string[]): boolean {
  const has = (pattern: RegExp) => rows.some((row) => pattern.test(row));
  if (rows.length > 40 || !has(/^nik\b/i)) return false;
  const signs = [
    /^provinsi\b/i,
    /\bgol\.? ?darah\b/i,
    /^berlaku hingga\b/i,
    /^status perkawinan\b/i,
    /^kewarganegaraan\b/i,
    /^kel ?\/ ?desa\b/i,
  ];
  return signs.filter(has).length >= 3;
}

function isReceipt(rows: string[]): boolean {
  const has = (pattern: RegExp) => rows.some((row) => pattern.test(row));
  const signs = [
    /^(?:tunai|cash|bayar)\b/i,
    /^(?:kembali|kembalian|change)\b/i,
    /\b(?:kasir|cashier)\b/i,
    /^(?:qris|debit|kartu debit)\b/i,
  ];
  return has(/^(?:grand |sub ?)?total\b/i) && signs.filter(has).length >= 2;
}

/**
 * @param text one row of the page per line, from top to bottom; parts of a row that stand apart are
 * divided by a tab or several spaces
 */
export function recogniseDocument(text: string): DocumentKind | null {
  const lines = text.split('\n').filter((line) => line.trim());
  const rows = lines.map((line) => line.replace(/[\s|]+/g, ' ').trim());
  const parts = lines.map((line) =>
    line
      .split(/\t|\s{3,}|\s*\|\s*/)
      .map((part) => joinSpacedLetters(part.replace(/\s+/g, ' ').trim()))
      .filter(Boolean),
  );

  const named = (folder: string, title: string, detail?: Detail): DocumentKind => {
    const extra =
      detail === 'person' ? findPerson(rows) : detail === 'number' ? findNumber([...parts.flat(), ...rows]) : null;
    return { folder, title: extra ? `${title} ${extra}` : title };
  };

  for (const part of parts.slice(0, TITLE_ROWS).flat()) {
    const line = part.replace(/[\s:.]+$/, '');
    if (line.length > MAX_TITLE_LENGTH || !looksLikeTitle(line)) continue;
    for (const rule of TITLE_RULES) {
      const match = line.match(rule.pattern);
      if (match) return named(rule.folder, rule.title ?? titleCase(match[1] ?? line), rule.detail);
    }
  }

  if (isIdentityCard(rows)) return named(IDENTITY, 'KTP', 'person');

  const top = rows.slice(0, TITLE_ROWS);
  if (parts.flat().some((part) => /^(?:invoice (?:no|number|#)|no\.? invoice)\b/i.test(part))) {
    return named(FINANCE, 'Invoice', 'number');
  }
  if (isReceipt(rows)) return { folder: FINANCE, title: 'Struk' };

  // Letters often have only a subject
  const isLetter = rows.some((row) => /^(?:kepada )?yth\b|^dengan hormat\b/i.test(row));
  if (isLetter) {
    const subject = readField(top, 'perihal|hal')?.replace(/[\s.,]+$/, '');
    if (!subject || !/^[a-z][a-z /-]{3,}$/i.test(subject)) return { folder: LETTERS, title: 'Surat' };
    const title = titleCase(shorten(subject, MAX_SUBJECT_LENGTH));
    return {
      folder: /^(?:surat )?lamaran\b/i.test(subject) ? APPLICATIONS : LETTERS,
      title: /^surat\b/i.test(title) ? title : `Surat ${title}`,
    };
  }
  return null;
}
