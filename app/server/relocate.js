import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { isInside } from './paths.js';

export class RelocateError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RelocateError';
    this.code = code;
  }
}

function protectedRoots() {
  const candidates = [
    process.env.SystemRoot,
    process.env.windir,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramData,
  ];
  return candidates.filter((value) => typeof value === 'string' && value.length > 0).map((value) => path.resolve(value));
}

/**
 * Checks a requested memory location before anything is copied or moved.
 * Rules: absolute path, not a drive or filesystem root, not a system folder,
 * not inside or around the current memory, not inside the config folder.
 */
export function validateTarget({ raw, currentRoot, configDir }) {
  const input = String(raw ?? '').trim();
  if (input.length === 0) {
    throw new RelocateError('invalid-target', 'a folder path is required');
  }
  if (input.includes('\0')) {
    throw new RelocateError('invalid-target', 'the path contains invalid characters');
  }
  if (!path.isAbsolute(input)) {
    throw new RelocateError('invalid-target', 'use an absolute path, for example D:\\Memory\\reclastmem');
  }

  const target = path.resolve(input);
  const current = path.resolve(currentRoot);

  if (path.parse(target).root === target) {
    throw new RelocateError('invalid-target', 'a drive root cannot be used as the memory folder');
  }

  for (const system of protectedRoots()) {
    if (isInside(system, target)) {
      throw new RelocateError('invalid-target', 'system folders cannot be used as the memory folder');
    }
  }

  if (target.toLowerCase() === current.toLowerCase()) {
    throw new RelocateError('same-path', 'the memory is already in this folder');
  }
  if (isInside(current, target)) {
    throw new RelocateError('invalid-target', 'the target cannot be inside the current memory folder');
  }
  if (isInside(target, current)) {
    throw new RelocateError('invalid-target', 'the target cannot contain the current memory folder');
  }
  if (configDir && isInside(path.resolve(configDir), target)) {
    throw new RelocateError('invalid-target', 'the target cannot be inside the app configuration folder');
  }

  return target;
}

/** Adopt requires an existing memory: AGENTS.md and the system folder. */
export async function assertAdoptable(target) {
  const hasGuide = fs.existsSync(path.join(target, 'AGENTS.md'));
  const hasSystem = fs.existsSync(path.join(target, 'system'));
  if (!fs.existsSync(target) || !hasGuide || !hasSystem) {
    throw new RelocateError(
      'not-a-memory-folder',
      'that folder is not a RecLastMem memory (AGENTS.md and system/ are required)',
    );
  }
}

/** Move requires a missing or empty target folder. */
export async function assertEmptyTarget(target) {
  if (fs.existsSync(target) && (await fsp.readdir(target)).length > 0) {
    throw new RelocateError('target-not-empty', 'choose an empty or new folder');
  }
}

/**
 * Copies the memory to target. The original is never deleted: it is renamed
 * into the backups folder when possible. If the rename fails (for example
 * across drives) the original stays where it is and a warning is returned.
 */
export async function copyMemory({ from, to, backupsDir, stamp }) {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  await fsp.cp(from, to, { recursive: true });

  if (!fs.existsSync(path.join(to, 'AGENTS.md'))) {
    throw new RelocateError('copy-failed', 'the memory could not be copied');
  }

  const parked = path.join(backupsDir, `moved-${stamp}`);
  await fsp.mkdir(backupsDir, { recursive: true });
  try {
    await fsp.rename(from, parked);
    return { parked, warning: null };
  } catch (error) {
    return {
      parked: null,
      warning: `copied, but the original was kept in place (${error.code ?? error.message}). Remove it manually when you are sure.`,
    };
  }
}
