import {
  importDocument,
  listDocuments,
  readStoredDocument,
  type DocumentSummary,
  type StoredPage,
} from './documentLibrary';
import { DriveError, updateDriveConnection, type DriveConnection } from './driveConnection';
import { DriveFiles, type DriveFile } from './driveFiles';

/**
 * Backup of "Dokumen Saya" in the user's own Google Drive, laid out like the local library:
 * - one photo file per page, uploaded once
 * - one JSON file per document, replaced when the document changes. It goes up after its photos,
 *   so a backup that stops halfway never leaves a document without them.
 */
const FORMAT_VERSION = 1;

interface DocumentFile {
  version: number;
  summary: DocumentSummary;
  pages: StoredPage[];
}

export type DriveProgress = (done: number, total: number) => void;

interface RemoteLibrary {
  folderId: string | null;
  documents: Map<string, DriveFile>;
  photos: Map<string, DriveFile[]>;
  /** Older copies of a document file, left when two devices backed it up at the same time */
  duplicates: DriveFile[];
}

const remoteUpdatedAt = (file: DriveFile) => Number(file.appProperties?.updatedAt) || 0;

async function readRemoteLibrary(drive: DriveFiles): Promise<RemoteLibrary> {
  const remote: RemoteLibrary = {
    folderId: null,
    documents: new Map(),
    photos: new Map(),
    duplicates: [],
  };
  for (const file of await drive.list()) {
    const { kind, docId } = file.appProperties ?? {};
    if (kind === 'folder') {
      remote.folderId ??= file.id;
    } else if (kind === 'document' && docId) {
      const other = remote.documents.get(docId);
      const isNewer = !other || remoteUpdatedAt(file) > remoteUpdatedAt(other);
      if (isNewer) remote.documents.set(docId, file);
      if (other) remote.duplicates.push(isNewer ? other : file);
    } else if (kind === 'photo' && docId) {
      remote.photos.set(docId, [...(remote.photos.get(docId) ?? []), file]);
    }
  }
  return remote;
}

/** One backup or restore at a time, also across tabs */
function exclusive<T>(job: () => Promise<T>): Promise<T> {
  // The cast keeps older WebViews without Web Locks working
  const locks = navigator.locks as LockManager | undefined;
  return locks ? (locks.request('klikdo-drive', job) as Promise<T>) : job();
}

function photoName(title: string, pageNumber: number, type: string): string {
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
  return `${title} - halaman ${pageNumber}.${ext}`;
}

async function uploadDocument(
  drive: DriveFiles,
  remote: RemoteLibrary,
  folderId: string,
  id: string,
): Promise<void> {
  const stored = await readStoredDocument(id);
  // Deleted while the backup was running
  if (!stored) return;
  const { summary, pages, photos } = stored;
  const oldPhotos = remote.photos.get(id) ?? [];
  const uploaded = new Set(oldPhotos.map((file) => file.appProperties?.pageId));

  for (const [index, page] of pages.entries()) {
    if (uploaded.has(page.id)) continue;
    const photo = photos.get(page.id);
    if (!photo) throw new DriveError(`Foto dokumen "${summary.title}" tidak lengkap di perangkat ini.`);
    await drive.upload(photo, {
      name: photoName(summary.title, index + 1, photo.type),
      parents: [folderId],
      appProperties: { app: 'klikdo', kind: 'photo', docId: id, pageId: page.id },
    });
  }

  const file: DocumentFile = { version: FORMAT_VERSION, summary, pages };
  const existing = remote.documents.get(id);
  await drive.upload(
    new Blob([JSON.stringify(file)], { type: 'application/json' }),
    {
      name: `${summary.title}.klikdo.json`,
      // Drive refuses "parents" when a file is replaced
      ...(existing ? {} : { parents: [folderId] }),
      appProperties: {
        app: 'klikdo',
        kind: 'document',
        docId: id,
        updatedAt: String(summary.updatedAt),
      },
    },
    existing?.id,
  );

  const pageIds = new Set(pages.map((page) => page.id));
  for (const photo of oldPhotos) {
    if (!pageIds.has(photo.appProperties?.pageId ?? '')) await drive.trash(photo.id);
  }
}

export interface BackupResult {
  uploaded: number;
  /** Documents in Drive that this device does not have */
  onlyInDrive: number;
}

export function backupToDrive(
  connection: DriveConnection,
  options: { canUpload: boolean; onProgress?: DriveProgress },
): Promise<BackupResult> {
  return exclusive(async () => {
    const startedAt = Date.now();
    const drive = new DriveFiles(connection.refreshToken);
    const [local, remote] = [await listDocuments(), await readRemoteLibrary(drive)];

    for (const id of connection.pendingDeletes) {
      const files = [
        remote.documents.get(id),
        ...(remote.photos.get(id) ?? []),
        ...remote.duplicates.filter((file) => file.appProperties?.docId === id),
      ];
      for (const file of files) if (file) await drive.trash(file.id);
      remote.documents.delete(id);
      updateDriveConnection(connection.userId, (current) => ({
        pendingDeletes: current.pendingDeletes.filter((other) => other !== id),
      }));
    }

    const localIds = new Set(local.map((doc) => doc.id));
    const onlyInDrive = [...remote.documents.keys()].filter((id) => !localIds.has(id)).length;
    if (!options.canUpload) return { uploaded: 0, onlyInDrive };

    const changed = local.filter((doc) => {
      const file = remote.documents.get(doc.id);
      if (!file) return true;
      // Also repairs a backup whose photos were removed in Drive
      const isIncomplete = (remote.photos.get(doc.id)?.length ?? 0) < doc.pageCount;
      return isIncomplete
        ? doc.updatedAt >= remoteUpdatedAt(file)
        : doc.updatedAt > remoteUpdatedAt(file);
    });
    if (changed.length > 0) {
      const folderId = remote.folderId ?? (await drive.createFolder());
      for (const [index, doc] of changed.entries()) {
        options.onProgress?.(index, changed.length);
        await uploadDocument(drive, remote, folderId, doc.id);
      }
    }
    // The start time, so that a change made during the backup counts as not backed up yet
    updateDriveConnection(connection.userId, () => ({ lastBackupAt: startedAt }));
    return { uploaded: changed.length, onlyInDrive };
  });
}

export interface RestoreResult {
  restored: number;
  failed: number;
}

function parseDocumentFile(text: string, docId: string): DocumentFile {
  const file = JSON.parse(text) as DocumentFile;
  if (file.version > FORMAT_VERSION) throw new Error('Backup dibuat oleh versi KlikDo yang lebih baru.');
  if (file.summary?.id !== docId || !Array.isArray(file.pages) || file.pages.length === 0) {
    throw new Error('Isi backup tidak dikenali.');
  }
  return file;
}

/** Brings back documents that are missing here, or that have a newer copy in Drive */
export function restoreFromDrive(
  connection: DriveConnection,
  options: { openDocumentId: string | null; onProgress?: DriveProgress },
): Promise<RestoreResult> {
  return exclusive(async () => {
    const drive = new DriveFiles(connection.refreshToken);
    const local = new Map((await listDocuments()).map((doc) => [doc.id, doc]));
    const remote = await readRemoteLibrary(drive);
    const wanted = [...remote.documents].filter(
      ([id, file]) =>
        id !== options.openDocumentId &&
        !connection.pendingDeletes.includes(id) &&
        remoteUpdatedAt(file) > (local.get(id)?.updatedAt ?? 0),
    );

    let restored = 0;
    let failed = 0;
    for (const [index, [id, file]] of wanted.entries()) {
      options.onProgress?.(index, wanted.length);
      try {
        const { summary, pages } = parseDocumentFile(await (await drive.download(file.id)).text(), id);
        const files = new Map(
          (remote.photos.get(id) ?? []).map((photo) => [photo.appProperties?.pageId, photo]),
        );
        const photos = new Map<string, Blob>();
        for (const page of pages) {
          const photo = files.get(page.id);
          if (!photo) throw new Error('Foto halaman tidak ada di Google Drive.');
          const blob = await drive.download(photo.id);
          photos.set(page.id, blob.slice(0, blob.size, photo.mimeType));
        }
        if (await importDocument({ summary, pages, photos })) restored++;
      } catch (err) {
        // Connection and permission problems stop the restore; one damaged document does not
        if (err instanceof DriveError) throw err;
        console.error('[klikdo-drive] Restore failed for one document:', err);
        failed++;
      }
    }
    return { restored, failed };
  });
}
