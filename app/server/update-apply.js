import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const MAX_BYTES = 250 * 1024 * 1024;
const INSTALLER_NAME = /^RecLastMem-Setup-[A-Za-z0-9._-]+\.exe$/;
const SHA256 = /^[a-f0-9]{64}$/;

export class UpdateError extends Error {
  constructor(message, code = 'update-failed') {
    super(message);
    this.name = 'UpdateError';
    this.code = code;
  }
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Downloads and launches the Windows installer from the latest GitHub release.
 * Nothing runs before the file is hashed against the digest GitHub returns for
 * that asset. Installation is only enabled for the packaged Windows build.
 */
export function createUpdateApplier({
  configDir,
  check,
  fetchImpl = fetch,
  spawnImpl = spawn,
  installEnabled = false,
  platform = process.platform,
  appDir = path.dirname(process.execPath),
  logger,
}) {
  const updatesDir = path.join(configDir, 'updates');

  function assetName(value) {
    const name = path.basename(String(value ?? ''));
    if (!INSTALLER_NAME.test(name)) {
      throw new UpdateError('the release installer has an unexpected name', 'invalid-asset');
    }
    return name;
  }

  async function checksumFromSums(release, name) {
    if (!release.checksums?.url) {
      return null;
    }
    const response = await fetchImpl(release.checksums.url, {
      headers: { accept: 'text/plain', 'user-agent': 'RecLastMem updater' },
    });
    if (!response.ok) {
      throw new UpdateError('could not read the release checksum', 'checksum-unavailable');
    }
    const text = await response.text();
    for (const line of String(text).split(/\r?\n/)) {
      const [hash, file] = line.trim().split(/\s+/);
      if (file === name && SHA256.test(String(hash).toLowerCase())) {
        return String(hash).toLowerCase();
      }
    }
    return null;
  }

  async function expectedDigest(release, name) {
    const fromAsset = String(release.installer?.digest ?? '')
      .replace(/^sha256:/i, '')
      .toLowerCase();
    if (SHA256.test(fromAsset)) {
      return fromAsset;
    }
    const fromSums = await checksumFromSums(release, name);
    if (fromSums) {
      return fromSums;
    }
    throw new UpdateError('the release has no installer checksum', 'no-checksum');
  }

  /** Downloads the installer once and leaves a verified copy in the update cache. */
  async function prepare() {
    if (platform !== 'win32') {
      throw new UpdateError('updates are only available on Windows', 'unsupported-platform');
    }
    const release = await check({ force: true });
    if (!release || release.error) {
      throw new UpdateError(release?.error ?? 'update check failed', 'check-failed');
    }
    if (!release.updateAvailable) {
      throw new UpdateError('you are already on the latest version', 'no-update');
    }
    if (!release.installer?.url) {
      throw new UpdateError('this release has no installer asset', 'no-installer');
    }
    if (Number(release.installer.size ?? 0) > MAX_BYTES) {
      throw new UpdateError('the installer is larger than the safety limit', 'too-large');
    }

    const name = assetName(release.installer.name);
    const digest = await expectedDigest(release, name);
    const file = path.join(updatesDir, name);
    const marker = `${file}.sha256`;

    try {
      const cachedDigest = (await fsp.readFile(marker, 'utf8')).trim().toLowerCase();
      if (cachedDigest === digest && (await hashFile(file)) === digest) {
        return { name, file, version: release.latest, digest, cached: true };
      }
    } catch {
      // Not cached yet, or the cache is incomplete.
    }

    const response = await fetchImpl(release.installer.url, {
      headers: { accept: 'application/octet-stream', 'user-agent': 'RecLastMem updater' },
      redirect: 'follow',
    });
    if (!response.ok) {
      throw new UpdateError(`installer download failed with HTTP ${response.status}`, 'download-failed');
    }
    const length = Number(
      typeof response.headers?.get === 'function' ? response.headers.get('content-length') : 0,
    );
    if (length > MAX_BYTES) {
      throw new UpdateError('the installer is larger than the safety limit', 'too-large');
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_BYTES) {
      throw new UpdateError('the installer is larger than the safety limit', 'too-large');
    }
    const declared = Number(release.installer.size ?? 0);
    if (declared > 0 && buffer.length !== declared) {
      throw new UpdateError('the installer size does not match the release', 'size-mismatch');
    }
    if (sha256(buffer) !== digest) {
      throw new UpdateError('the installer checksum does not match the release', 'checksum-mismatch');
    }

    await fsp.mkdir(updatesDir, { recursive: true });
    const partial = `${file}.part`;
    await fsp.writeFile(partial, buffer);
    await fsp.rename(partial, file);
    await fsp.writeFile(marker, `${digest}\n`, 'utf8');

    // Keep the cache to one installer.
    for (const entry of await fsp.readdir(updatesDir)) {
      if ((entry.endsWith('.exe') && entry !== name) || (entry.endsWith('.sha256') && entry !== `${name}.sha256`)) {
        await fsp.rm(path.join(updatesDir, entry), { force: true });
      }
    }

    logger?.info(`update installer downloaded: ${name}`);
    return { name, file, version: release.latest, digest, cached: false };
  }

  async function install() {
    if (!installEnabled) {
      throw new UpdateError('install is only available in the packaged Windows app', 'not-packaged');
    }
    const prepared = await prepare();
    // Keep portable copies and custom install folders in place instead of
    // silently installing a second copy under the default folder.
    const child = spawnImpl(prepared.file, [`/DIR=${appDir}`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child?.unref?.();
    logger?.warn(`update installer started: ${prepared.name}`);
    return {
      started: true,
      version: prepared.version,
      installer: prepared.name,
      cached: prepared.cached,
    };
  }

  return { install, prepare };
}
