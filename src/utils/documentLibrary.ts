import type { ScannedPage } from '../types/ocr';
import { loadImageFromSource } from './documentScanner';

/**
 * Local document library ("Dokumen Saya"), kept in IndexedDB on this device.
 * A copy goes to the user's own Google Drive only if they connect it (driveBackup.ts).
 * - summaries: small rows for the list
 * - contents:  page settings, OCR results and annotations
 * - images:    original page photos, written once per page
 */
const DB_NAME = 'klikdo_documents_v1';
const DB_VERSION = 1;

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  pageCount: number;
  thumbnail: string;
  /** Joined OCR text, used by search and the OCR filter */
  text: string;
  /** Folder it was put in; empty if the user took it out of every folder */
  folder?: string;
}

export interface DocumentSnapshot {
  id: string;
  title: string;
  pages: ScannedPage[];
}

export type StoredPage = Omit<ScannedPage, 'image' | 'sourceUrl' | 'sourceBlob'>;

interface StoredContent {
  id: string;
  pages: StoredPage[];
}

interface StoredImage {
  pageId: string;
  docId: string;
  blob: Blob;
}

const ALL_STORES = ['summaries', 'contents', 'images'];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('summaries', { keyPath: 'id' });
      db.createObjectStore('contents', { keyPath: 'id' });
      db.createObjectStore('images', { keyPath: 'pageId' }).createIndex('docId', 'docId');
    };
    req.onsuccess = () => {
      const db = req.result;
      const forget = () => {
        dbPromise = null;
      };
      db.onclose = forget;
      db.onversionchange = () => {
        db.close();
        forget();
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

// Writes run one after another, so a delete always wins over a save that started earlier
let writeQueue: Promise<unknown> = Promise.resolve();

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(job, job);
  writeQueue = next.catch(() => undefined);
  return next;
}

export async function listDocuments(): Promise<DocumentSummary[]> {
  await writeQueue;
  const db = await openDb();
  const rows = await result<DocumentSummary[]>(
    db.transaction('summaries').objectStore('summaries').getAll(),
  );
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function saveDocument({ id, title, pages }: DocumentSnapshot): Promise<DocumentSummary> {
  return enqueue(async () => {
    const db = await openDb();
    const tx = db.transaction(ALL_STORES, 'readwrite');
    const done = finished(tx);
    const images = tx.objectStore('images');

    try {
      const [existing, storedKeys] = await Promise.all([
        result<DocumentSummary | undefined>(tx.objectStore('summaries').get(id)),
        result(images.index('docId').getAllKeys(id)),
      ]);
      const stored = new Set(storedKeys as string[]);

      for (const page of pages) {
        if (stored.delete(page.id)) continue;
        if (!page.sourceBlob) throw new Error('Foto halaman tidak ditemukan.');
        const row: StoredImage = { pageId: page.id, docId: id, blob: page.sourceBlob };
        images.put(row);
      }
      stored.forEach((pageId) => images.delete(pageId));

      const content: StoredContent = {
        id,
        pages: pages.map(({ image: _image, sourceUrl: _url, sourceBlob: _blob, ...rest }) => rest),
      };
      tx.objectStore('contents').put(content);

      const now = Date.now();
      const summary: DocumentSummary = {
        id,
        title,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        pageCount: pages.length,
        thumbnail: pages[0]?.thumbnailUrl ?? '',
        text: pages
          .map((p) => p.ocrText.trim())
          .filter(Boolean)
          .join('\n'),
        ...(existing?.folder !== undefined && { folder: existing.folder }),
      };
      tx.objectStore('summaries').put(summary);
      await done;
      return summary;
    } catch (err) {
      done.catch(() => undefined);
      try {
        tx.abort();
      } catch {
        // already aborted
      }
      throw err;
    }
  });
}

/**
 * Changes the name or folder of a stored document. Returns null if it no longer exists.
 * @param change gets the document as stored and returns what is different
 */
export function updateDocument(
  id: string,
  change: (doc: DocumentSummary) => Partial<Pick<DocumentSummary, 'title' | 'folder'>>,
): Promise<DocumentSummary | null> {
  return enqueue(async () => {
    const db = await openDb();
    const tx = db.transaction('summaries', 'readwrite');
    const done = finished(tx);
    const summaries = tx.objectStore('summaries');
    const existing = await result<DocumentSummary | undefined>(summaries.get(id));
    let summary = existing ?? null;
    if (existing) {
      const changes = change(existing);
      if (Object.keys(changes).length > 0) {
        // The new time makes backup and other devices take the change over
        summary = { ...existing, ...changes, updatedAt: Date.now() };
        summaries.put(summary);
      }
    }
    await done;
    return summary;
  });
}

/** Loads a document. The caller owns the returned object URLs and must revoke them. */
export async function openDocument(id: string): Promise<ScannedPage[]> {
  await writeQueue;
  const db = await openDb();
  const tx = db.transaction(['contents', 'images']);
  const [content, images] = await Promise.all([
    result<StoredContent | undefined>(tx.objectStore('contents').get(id)),
    result<StoredImage[]>(tx.objectStore('images').index('docId').getAll(id)),
  ]);
  if (!content) throw new Error('Dokumen tidak ditemukan.');
  const blobs = new Map(images.map((img) => [img.pageId, img.blob]));

  const pages: ScannedPage[] = [];
  try {
    for (const stored of content.pages) {
      const blob = blobs.get(stored.id);
      if (!blob) throw new Error('Foto halaman tidak ditemukan.');
      const sourceUrl = URL.createObjectURL(blob);
      try {
        const image = await loadImageFromSource(sourceUrl);
        pages.push({ ...stored, sourceUrl, sourceBlob: blob, image });
      } catch (err) {
        URL.revokeObjectURL(sourceUrl);
        throw err;
      }
    }
  } catch (err) {
    pages.forEach((p) => URL.revokeObjectURL(p.sourceUrl));
    throw err;
  }
  return pages;
}

/** A document as stored, without decoding its photos */
export interface StoredDocument {
  summary: DocumentSummary;
  pages: StoredPage[];
  photos: Map<string, Blob>;
}

export async function readStoredDocument(id: string): Promise<StoredDocument | null> {
  await writeQueue;
  const db = await openDb();
  const tx = db.transaction(ALL_STORES);
  const [summary, content, images] = await Promise.all([
    result<DocumentSummary | undefined>(tx.objectStore('summaries').get(id)),
    result<StoredContent | undefined>(tx.objectStore('contents').get(id)),
    result<StoredImage[]>(tx.objectStore('images').index('docId').getAll(id)),
  ]);
  if (!summary || !content) return null;
  return {
    summary,
    pages: content.pages,
    photos: new Map(images.map((img) => [img.pageId, img.blob])),
  };
}

/** Stores a document from a backup, dates included. Returns false if this device has a newer one. */
export function importDocument({ summary, pages, photos }: StoredDocument): Promise<boolean> {
  return enqueue(async () => {
    const db = await openDb();
    const tx = db.transaction(ALL_STORES, 'readwrite');
    const done = finished(tx);
    const images = tx.objectStore('images');
    const [existing, storedKeys] = await Promise.all([
      result<DocumentSummary | undefined>(tx.objectStore('summaries').get(summary.id)),
      result(images.index('docId').getAllKeys(summary.id)),
    ]);
    const isNewer = !existing || existing.updatedAt < summary.updatedAt;
    if (isNewer) {
      storedKeys.forEach((key) => images.delete(key));
      photos.forEach((blob, pageId) => {
        const row: StoredImage = { pageId, docId: summary.id, blob };
        images.put(row);
      });
      const content: StoredContent = { id: summary.id, pages };
      tx.objectStore('contents').put(content);
      tx.objectStore('summaries').put(summary);
    }
    await done;
    return isNewer;
  });
}

export function deleteDocument(id: string): Promise<void> {
  return enqueue(async () => {
    const db = await openDb();
    const tx = db.transaction(ALL_STORES, 'readwrite');
    const done = finished(tx);
    tx.objectStore('summaries').delete(id);
    tx.objectStore('contents').delete(id);
    const images = tx.objectStore('images');
    const keysReq = images.index('docId').getAllKeys(id);
    keysReq.onsuccess = () => keysReq.result.forEach((key) => images.delete(key));
    await done;
  });
}

export function clearDocuments(): Promise<void> {
  return enqueue(async () => {
    const db = await openDb();
    const tx = db.transaction(ALL_STORES, 'readwrite');
    const done = finished(tx);
    ALL_STORES.forEach((name) => tx.objectStore(name).clear());
    await done;
  });
}
