import { recogniseDocument } from './documentKind';

/** The name a new scan gets, such as "KlikDo_25-12-2026_08.30" */
const AUTOMATIC_NAME = /^KlikDo_(\d{2}-\d{2}-\d{4})_\d{2}\.\d{2}$/;

/** Long names are cut off in chat lists, and some phones refuse them */
const MAX_NAME_LENGTH = 80;

export const hasAutomaticName = (name: string) => AUTOMATIC_NAME.test(name.trim());

/**
 * Replaces the automatic name with what the document is, such as "Surat Kuasa 25-12-2026" or
 * "KTP Budi Santoso 25-12-2026". A name the user typed is never changed.
 */
export function suggestDocumentName(
  current: string,
  text: string,
  otherNames: Iterable<string> = [],
): string {
  const automatic = current.trim().match(AUTOMATIC_NAME);
  const kind = automatic && recogniseDocument(text);
  if (!kind) return current;
  const name = tidyFileName(`${kind.title} ${automatic[1]}`);
  const taken = new Set([...otherNames].map((other) => other.toLowerCase()));
  let unique = name;
  for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${name} (${n})`;
  return unique;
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
