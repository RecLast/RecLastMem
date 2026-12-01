import { TextDecoder } from 'node:util';

/**
 * Encoding and delimiter detection for spreadsheet exports.
 * Turkish Excel writes windows-1254 with a semicolon delimiter, so both are
 * detected instead of assuming UTF-8 and commas.
 */

export function decodeBuffer(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { encoding: 'utf8', bom: true, text: buffer.subarray(3).toString('utf8') };
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return {
      encoding: 'utf16le',
      bom: true,
      text: new TextDecoder('utf-16le').decode(buffer.subarray(2)),
    };
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return {
      encoding: 'utf16be',
      bom: true,
      text: new TextDecoder('utf-16be').decode(buffer.subarray(2)),
    };
  }

  const utf8 = buffer.toString('utf8');
  if (!utf8.includes('\uFFFD')) {
    return { encoding: 'utf8', bom: false, text: utf8 };
  }

  try {
    return {
      encoding: 'windows-1254',
      bom: false,
      text: new TextDecoder('windows-1254').decode(buffer),
    };
  } catch {
    return { encoding: 'utf8', bom: false, text: utf8 };
  }
}

const DELIMITERS = [',', ';', '\t', '|'];

/** Scores delimiters by how consistently they split the first lines. */
export function detectDelimiter(text) {
  const lines = text
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .slice(0, 20);
  if (lines.length === 0) {
    return { delimiter: ',', confidence: 0 };
  }

  let best = { delimiter: ',', confidence: 0 };
  for (const delimiter of DELIMITERS) {
    const counts = lines.map((line) => line.split(delimiter).length - 1);
    const nonZero = counts.filter((count) => count > 0);
    if (nonZero.length === 0) {
      continue;
    }
    const average = nonZero.reduce((sum, count) => sum + count, 0) / nonZero.length;
    const consistent = nonZero.filter((count) => count === nonZero[0]).length / lines.length;
    const score = consistent * Math.min(average, 20);
    if (score > best.confidence) {
      best = { delimiter, confidence: score };
    }
  }
  return best;
}

/** A header row is the first row when it contains at least one non-numeric cell. */
export function looksLikeHeader(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return false;
  }
  return rows[0].some((cell) => {
    const value = String(cell ?? '').trim();
    return value.length > 0 && Number.isNaN(Number(value.replace(',', '.')));
  });
}
