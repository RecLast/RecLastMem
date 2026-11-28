import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { atomicWrite, readIfExists } from './atomic.js';
import { parseJson } from './json.js';

const execFileAsync = promisify(execFile);

const ENTROPY = 'RecLastMem.v1';
const NAME_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export class CredentialError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CredentialError';
    this.code = 'credential-error';
  }
}

/**
 * Secrets are encrypted with Windows DPAPI (per user, per machine) and stored
 * in %APPDATA%\RecLastMem\secrets.json as base64 blobs.
 *
 * Why not Windows Credential Manager: reading stored credentials from Node
 * requires a native addon or COM interop. DPAPI gives the same protection
 * (only this Windows user can decrypt) with no native dependency.
 */
export function createCredentialStore({ file }) {
  if (process.platform !== 'win32') {
    throw new CredentialError('the credential store requires Windows (DPAPI)');
  }

  async function readMap() {
    const raw = await readIfExists(file);
    if (!raw) {
      return { version: 1, entries: {} };
    }
    try {
      const parsed = parseJson(raw, file);
      return { version: 1, entries: parsed.entries ?? {} };
    } catch (error) {
      throw new CredentialError(`cannot parse ${file}: ${error.message}`);
    }
  }

  async function writeMap(map) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await atomicWrite(file, `${JSON.stringify(map, null, 2)}\n`);
  }

  function assertName(name) {
    if (!NAME_PATTERN.test(name)) {
      throw new CredentialError('secret name must match [A-Za-z0-9._-]{1,64}');
    }
  }

  async function runPowerShell(script, env) {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { encoding: 'utf8', env: { ...process.env, ...env }, windowsHide: true },
      );
      return stdout.trim();
    } catch (error) {
      throw new CredentialError(`DPAPI operation failed: ${error.message}`);
    }
  }

  const protectScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$plain = [Text.Encoding]::UTF8.GetBytes($env:RECLASTMEM_SECRET_PLAIN)
$entropy = [Text.Encoding]::UTF8.GetBytes('${ENTROPY}')
$encrypted = [Security.Cryptography.ProtectedData]::Protect($plain, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Convert]::ToBase64String($encrypted)
`;

  const unprotectScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$encrypted = [Convert]::FromBase64String($env:RECLASTMEM_SECRET_BLOB)
$entropy = [Text.Encoding]::UTF8.GetBytes('${ENTROPY}')
$plain = [Security.Cryptography.ProtectedData]::Unprotect($encrypted, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Text.Encoding]::UTF8.GetString($plain)
`;

  return {
    file,

    async set(name, value) {
      assertName(name);
      if (typeof value !== 'string' || value.length === 0) {
        throw new CredentialError('secret value must be a non-empty string');
      }
      const blob = await runPowerShell(protectScript, { RECLASTMEM_SECRET_PLAIN: value });
      if (!blob) {
        throw new CredentialError('encryption returned an empty blob');
      }
      const map = await readMap();
      map.entries[name] = blob;
      await writeMap(map);
    },

    async get(name) {
      assertName(name);
      const map = await readMap();
      const blob = map.entries[name];
      if (!blob) {
        return null;
      }
      return runPowerShell(unprotectScript, { RECLASTMEM_SECRET_BLOB: blob });
    },

    async remove(name) {
      assertName(name);
      const map = await readMap();
      if (!(name in map.entries)) {
        return false;
      }
      delete map.entries[name];
      await writeMap(map);
      return true;
    },

    async list() {
      const map = await readMap();
      return Object.keys(map.entries).sort();
    },
  };
}
