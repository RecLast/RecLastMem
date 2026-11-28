import fs from 'node:fs/promises';
import path from 'node:path';

const RENAME_RETRIES = 6;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Writes a file by writing a sibling temp file and renaming it over the target.
 * A reader never sees a half written file. On Windows, rename can fail while
 * another process holds the file open, so it is retried briefly.
 */
export async function atomicWrite(filePath, data) {
  const directory = path.dirname(filePath);
  await fs.mkdir(directory, { recursive: true });

  const tempPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`,
  );

  try {
    await fs.writeFile(tempPath, data, 'utf8');

    for (let attempt = 0; attempt < RENAME_RETRIES; attempt += 1) {
      try {
        await fs.rename(tempPath, filePath);
        return;
      } catch (error) {
        const retryable = error.code === 'EPERM' || error.code === 'EBUSY' || error.code === 'EACCES';
        if (!retryable || attempt === RENAME_RETRIES - 1) {
          throw error;
        }
        await delay(20 * (attempt + 1));
      }
    }
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

/** Reads a file as UTF-8, returning null when it does not exist. */
export async function readIfExists(filePath) {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}
