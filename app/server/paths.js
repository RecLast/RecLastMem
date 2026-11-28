import path from 'node:path';

export class PathViolationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PathViolationError';
    this.code = 'path-violation';
  }
}

/**
 * Resolves a user supplied relative path inside a root directory.
 * Rejects absolute paths, drive letters, null bytes and any path that escapes the root.
 */
export function resolveInside(root, relativePath) {
  if (typeof relativePath !== 'string' || relativePath.trim().length === 0) {
    throw new PathViolationError('path is required');
  }
  if (relativePath.includes('\0')) {
    throw new PathViolationError('path contains a null byte');
  }

  const absoluteRoot = path.resolve(root);
  const normalized = relativePath.replace(/\\/g, '/');

  if (path.posix.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized) || normalized.startsWith('//')) {
    throw new PathViolationError('absolute paths are not allowed');
  }

  const target = path.resolve(absoluteRoot, normalized);
  const relative = path.relative(absoluteRoot, target);

  if (relative === '') {
    return target;
  }
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new PathViolationError('path escapes the memory root');
  }

  return target;
}

/** True when absolutePath is inside root (root itself included). */
export function isInside(root, absolutePath) {
  const relative = path.relative(path.resolve(root), path.resolve(absolutePath));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Converts a platform path to forward slashes for storage and display. */
export function toPosix(value) {
  return value.split(path.sep).join('/');
}
