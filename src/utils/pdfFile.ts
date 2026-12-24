/** Opens PDF files chosen by the user, with clear messages for locked or broken files. */

const lockedMessage = (name: string) =>
  `"${name}" terkunci password. Buka kuncinya dulu, lalu coba lagi.`;
const brokenMessage = (name: string) => `"${name}" rusak atau bukan file PDF.`;

/** For tools that copy or change pages. pdf-lib cannot decrypt, so locked files are refused. */
export async function loadEditablePdf(file: File) {
  const { PDFDocument } = await import('pdf-lib');
  try {
    return await PDFDocument.load(await file.arrayBuffer());
  } catch (err) {
    console.error('[klikdo-pdf] Load failed:', err);
    const isLocked = err instanceof Error && err.message.includes('is encrypted');
    throw new Error(isLocked ? lockedMessage(file.name) : brokenMessage(file.name));
  }
}

/** For tools that read or draw pages. */
export async function openPdfForReading(file: File) {
  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
  try {
    return await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  } catch (err) {
    console.error('[klikdo-pdf] Open failed:', err);
    const name = err instanceof Error ? err.name : '';
    if (name === 'PasswordException') throw new Error(lockedMessage(file.name));
    if (name === 'InvalidPDFException') throw new Error(brokenMessage(file.name));
    throw err;
  }
}
