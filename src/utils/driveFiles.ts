import { DriveError, getDriveToken } from './driveConnection';

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_NAME = 'KlikDo Backup';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
/** Google's limit for sending a file and its details in one request */
const MULTIPART_LIMIT = 5 * 1024 * 1024;
const MAX_ATTEMPTS = 4;

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  /** Private to KlikDo: kind (folder, document or photo), docId, pageId, updatedAt */
  appProperties?: Record<string, string>;
}

interface FileDetails {
  name?: string;
  mimeType?: string;
  parents?: string[];
  appProperties?: Record<string, string>;
}

/** Small client for the files KlikDo created in the user's own Google Drive */
export class DriveFiles {
  constructor(private readonly refreshToken: string) {}

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    let renewed = false;
    for (let attempt = 1; ; attempt++) {
      const token = await getDriveToken(this.refreshToken);
      let res: Response;
      try {
        res = await fetch(url, {
          ...init,
          headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new DriveError('Koneksi terputus. Backup dilanjutkan saat Anda online.');
      }
      if (res.ok) return res;

      if (res.status === 401 && !renewed) {
        renewed = true;
        await getDriveToken(this.refreshToken, true);
        continue;
      }
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; errors?: { reason?: string }[] };
      };
      const reason = body.error?.errors?.[0]?.reason ?? '';
      const busy = res.status === 429 || res.status >= 500 || /rateLimitExceeded/i.test(reason);
      if (busy && attempt < MAX_ATTEMPTS) {
        await new Promise((resolve) => window.setTimeout(resolve, 1000 * 2 ** (attempt - 1)));
        continue;
      }
      console.error('[klikdo-drive] Request failed:', res.status, reason, body.error?.message);
      if (reason === 'storageQuotaExceeded') {
        throw new DriveError('Google Drive Anda penuh. Kosongkan sebagian, lalu coba lagi.');
      }
      if (res.status === 401 || reason === 'insufficientPermissions') {
        throw new DriveError('Izin Google Drive sudah berakhir. Hubungkan lagi.', true);
      }
      throw new DriveError('Google Drive sedang bermasalah. Coba lagi nanti.');
    }
  }

  async list(): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    let pageToken = '';
    do {
      const query = new URLSearchParams({
        q: "trashed = false and appProperties has { key='app' and value='klikdo' }",
        fields: 'nextPageToken,files(id,name,mimeType,appProperties)',
        pageSize: '1000',
      });
      if (pageToken) query.set('pageToken', pageToken);
      const res = await this.request(`${API}?${query}`);
      const data = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string };
      files.push(...(data.files ?? []));
      pageToken = data.nextPageToken ?? '';
    } while (pageToken);
    return files;
  }

  async createFolder(): Promise<string> {
    const res = await this.request(`${API}?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: FOLDER_NAME,
        mimeType: FOLDER_TYPE,
        appProperties: { app: 'klikdo', kind: 'folder' },
      }),
    });
    return ((await res.json()) as { id: string }).id;
  }

  /** Creates a file, or replaces the content of an existing one */
  async upload(content: Blob, details: FileDetails, existingId?: string): Promise<void> {
    const method = existingId ? 'PATCH' : 'POST';
    const target = existingId ? `${UPLOAD_API}/${existingId}` : UPLOAD_API;
    const type = content.type || 'application/octet-stream';
    const json = JSON.stringify(details);

    if (content.size <= MULTIPART_LIMIT) {
      const boundary = `klikdo-${crypto.randomUUID()}`;
      const body = new Blob([
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json}\r\n`,
        `--${boundary}\r\nContent-Type: ${type}\r\n\r\n`,
        content,
        `\r\n--${boundary}--`,
      ]);
      await this.request(`${target}?uploadType=multipart&fields=id`, {
        method,
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      });
      return;
    }

    const session = await this.request(`${target}?uploadType=resumable&fields=id`, {
      method,
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type },
      body: json,
    });
    const location = session.headers.get('Location');
    if (!location) throw new DriveError('Google Drive menolak file besar. Coba lagi nanti.');
    await this.request(location, { method: 'PUT', headers: { 'Content-Type': type }, body: content });
  }

  async download(id: string): Promise<Blob> {
    const res = await this.request(`${API}/${id}?alt=media`);
    try {
      return await res.blob();
    } catch {
      throw new DriveError('Koneksi terputus saat mengunduh. Coba lagi.');
    }
  }

  /** Google keeps trashed files for 30 days, so a mistake can still be undone */
  async trash(id: string): Promise<void> {
    await this.request(`${API}/${id}?fields=id`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    });
  }
}
