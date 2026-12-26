import encodeQR from 'qr';
import decodeQR from 'qr/decode.js';

/** Everything here runs on the device: scanned codes and typed texts are never sent anywhere. */

export interface QrContent {
  label: string;
  title: string;
  details: { name: string; value: string }[];
  /** What "Salin" copies */
  copyText: string;
  copyLabel: string;
  action?: { label: string; url: string };
  note?: string;
}

const MATRIX_BORDER = 4;
const PICTURE_SIZE = 1024;

function decodePixels(pixels: ImageData, thorough: boolean): string | null {
  try {
    const limits = thorough ? { effort: Infinity, timeLimit: Infinity } : undefined;
    return decodeQR(pixels, limits).trim() || null;
  } catch {
    // The library throws when there is no readable code in the picture
    return null;
  }
}

/** Reads the middle square of the camera picture, which is the part inside the frame on screen. */
export function readQrFromVideo(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  maxSize: number,
): string | null {
  const side = Math.min(video.videoWidth, video.videoHeight);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!side || !ctx) return null;
  const size = Math.min(side, maxSize);
  canvas.width = size;
  canvas.height = size;
  const left = (video.videoWidth - side) / 2;
  const top = (video.videoHeight - side) / 2;
  ctx.drawImage(video, left, top, side, side, 0, 0, size, size);
  return decodePixels(ctx.getImageData(0, 0, size, size), false);
}

/** Small codes in a big photo need many pixels, blurry ones are read better when made smaller. */
const PHOTO_SIDES = [1200, 800, 2000, 3200];

export async function readQrFromFile(file: File): Promise<string | null> {
  const picture = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    for (const side of PHOTO_SIDES) {
      const scale = side / Math.max(picture.width, picture.height);
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      // Black codes on a transparent background would otherwise turn completely black
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const text = decodePixels(ctx.getImageData(0, 0, canvas.width, canvas.height), true);
      if (text) return text;
    }
    return null;
  } finally {
    picture.close();
  }
}

/** Draws the code as a black and white PNG that is large enough to print. Null when the text is too long. */
export function drawQr(text: string): HTMLCanvasElement | null {
  let matrix: boolean[][];
  try {
    matrix = encodeQR(text, 'raw', { ecc: 'medium', border: MATRIX_BORDER });
  } catch {
    return null;
  }
  // Whole pixels per square keep the edges sharp
  const scale = Math.ceil(PICTURE_SIZE / matrix.length);
  const canvas = document.createElement('canvas');
  canvas.width = matrix.length * scale;
  canvas.height = canvas.width;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  matrix.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) ctx.fillRect(x * scale, y * scale, scale, scale);
    }),
  );
  return canvas;
}

export function buildLink(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  const address = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(address);
    return /^https?:$/.test(url.protocol) && url.hostname.includes('.') ? address : null;
  } catch {
    return null;
  }
}

/** Accepts 0812..., 62812... and +62 812-... */
export function buildWhatsAppLink(phone: string, message: string): string | null {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  else if (digits.startsWith('8') && !phone.trim().startsWith('+')) digits = `62${digits}`;
  if (digits.length < 10 || digits.length > 15) return null;
  const text = message.trim();
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export function buildWifi(name: string, password: string): string | null {
  if (!name.trim()) return null;
  const escape = (value: string) => value.replace(/[\\;,:"]/g, '\\$&');
  // Spaces inside a network name or password count, so nothing is trimmed here
  return password
    ? `WIFI:T:WPA;S:${escape(name)};P:${escape(password)};;`
    : `WIFI:T:nopass;S:${escape(name)};;`;
}

function parseWifi(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [, key, value] of text.slice(5).matchAll(/([A-Z]+):((?:\\.|[^\\;])*);?/gi)) {
    fields[key.toUpperCase()] = value.replace(/\\(.)/g, '$1');
  }
  return fields;
}

/** QRIS is a row of fields: two digits for the name, two for the length, then the value. */
function parseQris(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (let at = 0; at + 4 <= text.length; ) {
    const length = Number(text.slice(at + 2, at + 4));
    if (!Number.isInteger(length)) break;
    fields[text.slice(at, at + 2)] = text.slice(at + 4, at + 4 + length);
    at += 4 + length;
  }
  return fields;
}

function parseLink(text: string): URL | null {
  const address = /^www\.\S+$/i.test(text) ? `https://${text}` : text;
  if (!/^https?:\/\/\S+$/i.test(address)) return null;
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

/** Works out what a scanned code holds. Only web, phone and mail addresses ever get a button to open them. */
export function describeQr(text: string): QrContent {
  const plain = { details: [], copyText: text, copyLabel: 'Salin' };

  const link = parseLink(text);
  if (link) {
    return {
      ...plain,
      label: 'Tautan',
      // The real host, also for addresses such as https://bank.co.id@other.site
      title: link.host,
      details: [{ name: 'Alamat lengkap', value: text }],
      action: { label: 'Buka Tautan', url: link.href },
      note: 'Pastikan Anda mengenal alamat ini sebelum membukanya.',
    };
  }

  if (/^WIFI:/i.test(text)) {
    const wifi = parseWifi(text);
    if (wifi.S) {
      const content = { ...plain, label: 'WiFi', title: wifi.S };
      if (!wifi.P) return { ...content, copyText: wifi.S, copyLabel: 'Salin Nama', note: 'Jaringan ini tanpa sandi.' };
      return {
        ...content,
        details: [{ name: 'Sandi', value: wifi.P }],
        copyText: wifi.P,
        copyLabel: 'Salin Sandi',
        note: 'Buka pengaturan WiFi di HP, pilih jaringan ini, lalu tempel sandinya.',
      };
    }
  }

  if (text.startsWith('000201') && /ID\.CO\.QRIS/i.test(text)) {
    const qris = parseQris(text);
    const amount = Number(qris['54']);
    return {
      ...plain,
      label: 'QRIS',
      title: qris['59'] || 'Kode pembayaran QRIS',
      details: [
        ...(qris['60'] ? [{ name: 'Kota', value: qris['60'] }] : []),
        ...(amount > 0 ? [{ name: 'Nominal', value: `Rp ${amount.toLocaleString('id-ID')}` }] : []),
      ],
      note: 'KlikDo hanya membaca isinya. Untuk membayar, pindai kode ini di aplikasi bank atau e-wallet.',
    };
  }

  const phone = /^tel:([+\d*#().\s-]+)$/i.exec(text)?.[1].trim();
  if (phone) {
    return {
      ...plain,
      label: 'Nomor telepon',
      title: phone,
      copyText: phone,
      action: { label: 'Telepon', url: `tel:${phone.replace(/[^\d+*#]/g, '').replace(/#/g, '%23')}` },
    };
  }

  const mail = /^mailto:([^?\s]+@[^?\s]+)/i.exec(text)?.[1];
  if (mail) {
    return {
      ...plain,
      label: 'Email',
      title: mail,
      copyText: mail,
      action: { label: 'Tulis Email', url: text },
    };
  }

  return { ...plain, label: 'Teks', title: text };
}
