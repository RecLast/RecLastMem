import fs from 'node:fs';
import fsp from 'node:fs/promises';

/**
 * Removes a UTF-8 BOM. Editors such as Windows PowerShell 5.1 and Notepad
 * write one by default, and JSON.parse rejects it.
 */
export function stripBom(text) {
  if (typeof text !== 'string') {
    return text;
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function parseJson(text, label = 'json') {
  try {
    return JSON.parse(stripBom(text));
  } catch (error) {
    throw new Error(`${label}: ${error.message}`);
  }
}

export function readJsonFile(file) {
  return parseJson(fs.readFileSync(file, 'utf8'), file);
}

export async function readJsonFileAsync(file) {
  return parseJson(await fsp.readFile(file, 'utf8'), file);
}

/** Writes JSON without a BOM and with a trailing newline. */
export function writeJsonFile(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
