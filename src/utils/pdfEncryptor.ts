/**
 * Pure TypeScript Standard PDF 1.4 RC4-128 Encryption (Algorithm 3.1–3.5, V=2, R=3).
 * Zero external dependencies, 100% browser & offline APK compatible,
 * and opens natively in Chrome, Safari, Edge, Adobe Reader, Android, iOS, and pdf.js.
 */

const PDF_PADDING = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

// --- Compact RFC 1321 MD5 (returns 16-byte Uint8Array) ---
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

function md5(input: Uint8Array): Uint8Array {
  const origLen = input.length;
  const bitLen = origLen * 8;
  const padLen = ((56 - ((origLen + 1) % 64)) + 64) % 64;
  const msg = new Uint8Array(origLen + 1 + padLen + 8);
  msg.set(input);
  msg[origLen] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(msg.length - 8, bitLen >>> 0, true);
  view.setUint32(msg.length - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let offset = 0; offset < msg.length; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const sum = (F + A + MD5_K[i] + M[g]) >>> 0;
      const rot = (sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i]));
      A = D;
      D = C;
      C = B;
      B = (B + rot) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 0xff;
    const t = S[i];
    S[i] = S[j];
    S[j] = t;
  }
  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + S[i]) & 0xff;
    const t = S[i];
    S[i] = S[j];
    S[j] = t;
    out[k] = data[k] ^ S[(S[i] + S[j]) & 0xff];
  }
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const len = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function toHex(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i].toString(16).padStart(2, '0').toUpperCase();
  }
  return s;
}

function padPassword(password: string): Uint8Array {
  const raw = new Uint8Array(password.length);
  for (let i = 0; i < password.length; i++) {
    raw[i] = password.charCodeAt(i) & 0xff;
  }
  const out = new Uint8Array(32);
  const take = Math.min(32, raw.length);
  out.set(raw.subarray(0, take), 0);
  if (take < 32) {
    out.set(PDF_PADDING.subarray(0, 32 - take), take);
  }
  return out;
}

function computeOwnerValue(userPwd: string, ownerPwd: string): Uint8Array {
  const paddedOwner = padPassword(ownerPwd || userPwd);
  let hash = md5(paddedOwner);
  for (let i = 0; i < 50; i++) {
    hash = md5(hash);
  }
  const key = hash.subarray(0, 16);
  let data = padPassword(userPwd);
  for (let i = 0; i < 20; i++) {
    const iterKey = new Uint8Array(16);
    for (let k = 0; k < 16; k++) iterKey[k] = key[k] ^ i;
    data = rc4(iterKey, data);
  }
  return data;
}

function computeFileEncryptionKey(
  userPwd: string,
  ownerValue: Uint8Array,
  permissions: number,
  fileId: Uint8Array,
): Uint8Array {
  const paddedUser = padPassword(userPwd);
  const pBytes = new Uint8Array(4);
  new DataView(pBytes.buffer).setInt32(0, permissions, true);
  let hash = md5(concatBytes(paddedUser, ownerValue, pBytes, fileId));
  for (let i = 0; i < 50; i++) {
    hash = md5(hash.subarray(0, 16));
  }
  return hash.subarray(0, 16);
}

function computeUserValue(fileKey: Uint8Array, fileId: Uint8Array): Uint8Array {
  const hash = md5(concatBytes(PDF_PADDING, fileId));
  let data = rc4(fileKey, hash);
  for (let i = 1; i <= 19; i++) {
    const iterKey = new Uint8Array(16);
    for (let k = 0; k < 16; k++) iterKey[k] = fileKey[k] ^ i;
    data = rc4(iterKey, data);
  }
  const out = new Uint8Array(32);
  out.set(data, 0);
  return out;
}

function computeObjectKey(fileKey: Uint8Array, objNum: number, genNum: number): Uint8Array {
  const suffix = new Uint8Array([
    objNum & 0xff,
    (objNum >> 8) & 0xff,
    (objNum >> 16) & 0xff,
    genNum & 0xff,
    (genNum >> 8) & 0xff,
  ]);
  const hash = md5(concatBytes(fileKey, suffix));
  return hash.subarray(0, Math.min(16, fileKey.length + 5));
}

/**
 * Encrypts an existing PDF byte buffer with a standard PDF user password (RC4-128).
 */
export async function encryptPdfBytes(
  inputBytes: Uint8Array,
  userPassword: string,
  ownerPassword?: string,
): Promise<Uint8Array> {
  const pwd = userPassword.trim();
  if (!pwd) throw new Error('Password PDF tidak boleh kosong.');

  const {
    PDFArray,
    PDFDict,
    PDFDocument,
    PDFHexString,
    PDFName,
    PDFNumber,
    PDFRawStream,
    PDFString,
  } = await import('pdf-lib');

  const pdfDoc = await PDFDocument.load(inputBytes, { ignoreEncryption: true });
  const context = pdfDoc.context;

  // Generate 16-byte random file ID
  const fileId = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(fileId);
  } else {
    for (let i = 0; i < 16; i++) fileId[i] = Math.floor(Math.random() * 256);
  }

  // Allow printing & copying once unlocked with user password (bits 3 & 5 set => -4)
  const permissions = -4;
  const ownerValue = computeOwnerValue(pwd, ownerPassword || `${pwd}_klikdo_owner`);
  const fileKey = computeFileEncryptionKey(pwd, ownerValue, permissions, fileId);
  const userValue = computeUserValue(fileKey, fileId);

  const encryptObjectStrings = (obj: unknown, objKey: Uint8Array): unknown => {
    if (obj instanceof PDFString) {
      const raw = obj.asBytes();
      return PDFHexString.of(toHex(rc4(objKey, raw)));
    }
    if (obj instanceof PDFHexString) {
      const raw = obj.asBytes();
      return PDFHexString.of(toHex(rc4(objKey, raw)));
    }
    if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) {
        const item = obj.get(i);
        const updated = encryptObjectStrings(item, objKey);
        if (updated !== item) {
          obj.set(i, updated as never);
        }
      }
      return obj;
    }
    if (obj instanceof PDFDict) {
      const entries = obj.entries();
      for (const [k, v] of entries) {
        const updated = encryptObjectStrings(v, objKey);
        if (updated !== v) {
          obj.set(k, updated as never);
        }
      }
      return obj;
    }
    return obj;
  };

  // Encrypt every existing indirect object (streams + strings)
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    const objKey = computeObjectKey(fileKey, ref.objectNumber, ref.generationNumber);
    if (obj instanceof PDFRawStream) {
      const encryptedStream = rc4(objKey, obj.contents);
      obj.dict.set(PDFName.of('Length'), PDFNumber.of(encryptedStream.length));
      encryptObjectStrings(obj.dict, objKey);
      context.assign(ref, PDFRawStream.of(obj.dict, encryptedStream));
    } else {
      const updated = encryptObjectStrings(obj, objKey);
      if (updated !== obj) {
        context.assign(ref, updated as never);
      }
    }
  }

  // Add unencrypted /Encrypt dictionary and /ID array to trailer
  const encryptDict = context.obj({
    Filter: PDFName.of('Standard'),
    V: PDFNumber.of(2),
    R: PDFNumber.of(3),
    Length: PDFNumber.of(128),
    P: PDFNumber.of(permissions),
    O: PDFHexString.of(toHex(ownerValue)),
    U: PDFHexString.of(toHex(userValue)),
  });
  const encryptRef = context.register(encryptDict);
  context.trailerInfo.Encrypt = encryptRef;

  const idHex = PDFHexString.of(toHex(fileId));
  context.trailerInfo.ID = context.obj([idHex, idHex]);

  // Must disable object streams (PDF 1.4 classic xref) so every indirect object is cleanly decrypted
  return pdfDoc.save({ useObjectStreams: false });
}
