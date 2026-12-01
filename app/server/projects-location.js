import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export class LocationError extends Error {
  constructor(message, code = 'location-error') {
    super(message);
    this.name = 'LocationError';
    this.code = code;
  }
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MARKER_FILE = '.reclastmem';
const MAX_ROOTS = 10;
const MAX_ENTRIES = 400;

/** A folder is a candidate when its name, marker file or origin names the slug. */
async function matches(folder, slug) {
  if (path.basename(folder).toLowerCase() === slug) {
    return true;
  }
  try {
    const marker = await fsp.readFile(path.join(folder, MARKER_FILE), 'utf8');
    if (marker.split(/\r?\n/)[0].trim() === slug) {
      return true;
    }
  } catch {
    // No marker file; fall through to the folder name check.
  }
  return false;
}

/**
 * Finds a project folder on this machine (plan 11.2).
 * One match is applied automatically; several are returned for the user.
 */
export async function discoverLocation({ slug, roots = [] }) {
  if (!SLUG_PATTERN.test(String(slug ?? ''))) {
    throw new LocationError('project must be a lowercase slug', 'invalid-slug');
  }
  const matchesFound = [];
  let scanned = 0;

  for (const root of roots.slice(0, MAX_ROOTS)) {
    const absolute = path.resolve(String(root));
    let entries;
    try {
      entries = await fsp.readdir(absolute, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) {
        continue;
      }
      scanned += 1;
      if (scanned > MAX_ENTRIES) {
        break;
      }
      const folder = path.join(absolute, entry.name);
      if (await matches(folder, slug)) {
        matchesFound.push(folder);
      }
    }
  }

  return { slug, matches: matchesFound, auto: matchesFound.length === 1 ? matchesFound[0] : null };
}

/** A path is accepted only when it exists, is a folder and looks like the slug. */
export async function assertLocation({ slug, target, allowAnyName = true }) {
  if (!SLUG_PATTERN.test(String(slug ?? ''))) {
    throw new LocationError('project must be a lowercase slug', 'invalid-slug');
  }
  const absolute = path.resolve(String(target ?? ''));
  let stat;
  try {
    stat = await fsp.stat(absolute);
  } catch {
    throw new LocationError('the folder does not exist', 'missing-folder');
  }
  if (!stat.isDirectory()) {
    throw new LocationError('the path is not a folder', 'not-a-folder');
  }
  if (absolute === path.parse(absolute).root) {
    throw new LocationError('a drive root cannot be a project folder', 'invalid-folder');
  }
  if (!allowAnyName && !(await matches(absolute, slug))) {
    throw new LocationError('the folder does not look like this project', 'no-marker');
  }
  return absolute;
}

/** Directory names under the configured roots, used by the folder picker. */
export function listCandidates({ roots = [] }) {
  const folders = [];
  for (const root of roots.slice(0, MAX_ROOTS)) {
    const absolute = path.resolve(String(root));
    if (!fs.existsSync(absolute)) {
      continue;
    }
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        folders.push(path.join(absolute, entry.name));
      }
      if (folders.length >= MAX_ENTRIES) {
        return folders;
      }
    }
  }
  return folders;
}
