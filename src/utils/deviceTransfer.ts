import {
  importDocument,
  listDocuments,
  readStoredDocument,
  type DocumentSummary,
  type StoredPage,
} from './documentLibrary';
import { saveDownloadedBlob } from './fileDownload';

/**
 * What travels between two devices: whole documents, which stay editable on the other side, and
 * plain files, which go to its Downloads folder. A document is one body: the length of its JSON
 * part, that JSON part, then its photos.
 */
export type TransferItem =
  | { kind: 'document'; documentId: string; title: string; auto?: boolean }
  | { kind: 'file'; file: File; title: string };

export interface ItemHeader {
  kind: 'document' | 'file';
  title: string;
  size: number;
  mime: string;
  documentId?: string;
  updatedAt?: number;
}

export interface OutgoingItem {
  header: ItemHeader;
  body: Blob;
}

/** An answer the user can act on, as opposed to a broken connection */
export class TransferError extends Error {}

const MB = 1024 * 1024;
const MAX_ITEM_BYTES = 200 * MB;
/** The APK passes saved files on as one text string, which runs out of memory on large files */
const MAX_APK_FILE_BYTES = 40 * MB;

interface DocumentMeta {
  summary: DocumentSummary;
  pages: StoredPage[];
  photos: { pageId: string; type: string; size: number }[];
}

export async function packItem(item: TransferItem): Promise<OutgoingItem> {
  if (item.kind === 'file') {
    const { file, title } = item;
    return checkSize({
      header: { kind: 'file', title, size: file.size, mime: file.type },
      body: file,
    });
  }

  const stored = await readStoredDocument(item.documentId);
  if (!stored) throw new TransferError('Dokumen sudah dihapus dari perangkat ini.');
  const { summary, pages, photos } = stored;
  const blobs = pages.map((page) => {
    const blob = photos.get(page.id);
    if (!blob) throw new TransferError('Foto dokumen tidak lengkap di perangkat ini.');
    return blob;
  });
  const meta: DocumentMeta = {
    summary,
    pages,
    photos: blobs.map((blob, i) => ({ pageId: pages[i].id, type: blob.type, size: blob.size })),
  };
  const json = new TextEncoder().encode(JSON.stringify(meta));
  const body = new Blob([new Uint32Array([json.byteLength]), json, ...blobs]);
  return checkSize({
    header: {
      kind: 'document',
      title: summary.title,
      size: body.size,
      mime: '',
      documentId: summary.id,
      updatedAt: summary.updatedAt,
    },
    body,
  });
}

function checkSize(item: OutgoingItem): OutgoingItem {
  if (item.header.size > MAX_ITEM_BYTES) {
    throw new TransferError(`Terlalu besar. Maksimal ${MAX_ITEM_BYTES / MB} MB sekali kirim.`);
  }
  return item;
}

export type ItemVerdict = { verdict: 'send' | 'have' } | { verdict: 'refuse'; reason: string };

/** Asked on the receiving device before the content is sent */
export async function judgeIncoming(header: ItemHeader): Promise<ItemVerdict> {
  if (header.size > MAX_ITEM_BYTES) return { verdict: 'refuse', reason: 'File terlalu besar.' };
  if (header.kind === 'file') {
    return window.KlikDoAndroid && header.size > MAX_APK_FILE_BYTES
      ? {
          verdict: 'refuse',
          reason: `Terlalu besar untuk aplikasi HP. Maksimal ${MAX_APK_FILE_BYTES / MB} MB per file.`,
        }
      : { verdict: 'send' };
  }
  const local = (await listDocuments()).find((doc) => doc.id === header.documentId);
  return { verdict: local && local.updatedAt >= (header.updatedAt ?? 0) ? 'have' : 'send' };
}

/** Stores what arrived. A document that is older than the one here is left alone. */
export async function storeIncoming(header: ItemHeader, body: Blob): Promise<void> {
  if (header.kind === 'file') {
    saveDownloadedBlob(body, header.title);
    return;
  }
  const [jsonSize] = new Uint32Array(await body.slice(0, 4).arrayBuffer());
  const meta = JSON.parse(await body.slice(4, 4 + jsonSize).text()) as DocumentMeta;
  if (meta.summary?.id !== header.documentId || !meta.pages?.length) {
    throw new TransferError('Isi dokumen tidak dikenali. Perbarui KlikDo di kedua perangkat.');
  }
  const photos = new Map<string, Blob>();
  let offset = 4 + jsonSize;
  for (const { pageId, type, size } of meta.photos) {
    photos.set(pageId, body.slice(offset, offset + size, type));
    offset += size;
  }
  if (offset !== body.size || meta.pages.some((page) => !photos.has(page.id))) {
    throw new TransferError('Isi dokumen tidak lengkap.');
  }
  await importDocument({ summary: meta.summary, pages: meta.pages, photos });
}
