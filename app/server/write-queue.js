import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite, readIfExists } from './atomic.js';
import { resolveInside } from './paths.js';

/**
 * Serialises async tasks. Every write in the service goes through one queue so
 * that concurrent agents cannot interleave read-modify-write cycles.
 */
export class WriteQueue {
  #tail = Promise.resolve();

  #pending = 0;

  get pending() {
    return this.#pending;
  }

  enqueue(task) {
    this.#pending += 1;
    const result = this.#tail.then(task);
    this.#tail = result
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        this.#pending -= 1;
      });
    return result;
  }
}

/**
 * Root-bound file access. All paths are validated by resolveInside, so callers
 * can accept paths from HTTP or MCP input safely.
 */
export class FileStore {
  constructor(root) {
    this.root = path.resolve(root);
    this.queue = new WriteQueue();
  }

  resolve(relativePath) {
    return resolveInside(this.root, relativePath);
  }

  async read(relativePath) {
    return fs.readFile(this.resolve(relativePath), 'utf8');
  }

  async readOptional(relativePath) {
    return readIfExists(this.resolve(relativePath));
  }

  async exists(relativePath) {
    try {
      await fs.access(this.resolve(relativePath));
      return true;
    } catch {
      return false;
    }
  }

  async stat(relativePath) {
    return fs.stat(this.resolve(relativePath));
  }

  async write(relativePath, content) {
    const target = this.resolve(relativePath);
    return this.queue.enqueue(() => atomicWrite(target, content));
  }

  /** Appends text, adding a newline only when the file does not end with one. */
  async append(relativePath, content) {
    const target = this.resolve(relativePath);
    return this.queue.enqueue(async () => {
      const existing = (await readIfExists(target)) ?? '';
      const separator = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
      await atomicWrite(target, `${existing}${separator}${content}`);
    });
  }

  /** Appends a block and guarantees exactly one blank line between blocks. */
  async appendBlock(relativePath, block) {
    const target = this.resolve(relativePath);
    const normalized = block.trimEnd();
    return this.queue.enqueue(async () => {
      const existing = (await readIfExists(target)) ?? '';
      const separator = existing.length === 0 ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
      await atomicWrite(target, `${existing}${separator}${normalized}\n`);
    });
  }

  async remove(relativePath) {
    const target = this.resolve(relativePath);
    return this.queue.enqueue(() => fs.rm(target, { force: true }));
  }

  async mkdir(relativePath) {
    const target = this.resolve(relativePath);
    return this.queue.enqueue(() => fs.mkdir(target, { recursive: true }));
  }
}
