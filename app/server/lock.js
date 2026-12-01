import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export class InstanceLockedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InstanceLockedError';
    this.code = 'instance-locked';
  }
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** On Windows, a recycled PID may belong to an unrelated program. */
function isRecLastMemProcess(pid) {
  if (!isProcessAlive(pid)) {
    return false;
  }
  if (process.platform !== 'win32') {
    return true;
  }
  try {
    const output = execFileSync(
      'tasklist',
      ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
      { encoding: 'utf8', windowsHide: true },
    );
    return /RecLastMem/i.test(output);
  } catch {
    // If the process table cannot be read, keep the conservative answer.
    return true;
  }
}

/**
 * Creates an exclusive lock file containing the current pid.
 * A stale lock (dead pid) is replaced. Two live instances never run together.
 * verifyOwner also checks the process name so a recycled PID cannot block startup.
 */
export function acquireInstanceLock(lockFile, { verifyOwner = false } = {}) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const handle = fs.openSync(lockFile, 'wx');
      fs.writeSync(handle, String(process.pid));
      fs.closeSync(handle);
      return {
        file: lockFile,
        release() {
          try {
            fs.rmSync(lockFile, { force: true });
          } catch {
            // A missing lock file is already released.
          }
        },
      };
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }

      let ownerPid = Number.NaN;
      try {
        ownerPid = Number.parseInt(fs.readFileSync(lockFile, 'utf8').trim(), 10);
      } catch {
        // Unreadable lock is treated as stale.
      }

      if (isProcessAlive(ownerPid) && (!verifyOwner || isRecLastMemProcess(ownerPid))) {
        throw new InstanceLockedError(`another instance is running (pid ${ownerPid})`);
      }

      fs.rmSync(lockFile, { force: true });
    }
  }

  throw new InstanceLockedError('could not acquire the instance lock');
}

/** Probes whether a TCP port can be bound on host. */
export function isPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (error) => {
      resolve(error.code === 'EADDRINUSE' ? false : false);
    });
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

export async function assertPortAvailable(port, host = '127.0.0.1') {
  const free = await isPortFree(port, host);
  if (!free) {
    throw new Error(`port ${port} is already in use on ${host}; change it in the settings`);
  }
}
