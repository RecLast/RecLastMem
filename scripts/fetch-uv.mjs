#!/usr/bin/env node
/**
 * Pins one uv.exe into vendor/ so build:exe can ship it.
 * Prefers an explicit UV_BIN, then uv on PATH, then the official release zip.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VERSION = '0.12.10';
const URL = `https://github.com/astral-sh/uv/releases/download/${VERSION}/uv-x86_64-pc-windows-msvc.zip`;
const repoRoot = path.resolve(import.meta.dirname, '..');
const vendorDir = path.join(repoRoot, 'vendor');
const target = path.join(vendorDir, 'uv.exe');

fs.mkdirSync(vendorDir, { recursive: true });

if (fs.existsSync(target)) {
  console.log(`uv already present: ${target}`);
  process.exit(0);
}

function copyFrom(candidate) {
  if (!candidate || !fs.existsSync(candidate)) {
    return false;
  }
  fs.copyFileSync(candidate, target);
  console.log(`uv copied from ${candidate}`);
  return true;
}

if (copyFrom(process.env.UV_BIN)) {
  process.exit(0);
}

try {
  const found = execFileSync('where.exe', ['uv'], { encoding: 'utf8' })
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.toLowerCase().endsWith('uv.exe'));
  if (copyFrom(found)) {
    process.exit(0);
  }
} catch {
  // No uv on PATH; download the pinned build.
}

console.log(`downloading uv ${VERSION}…`);
const zipPath = path.join(os.tmpdir(), `uv-${VERSION}.zip`);
const extractDir = path.join(os.tmpdir(), `uv-${VERSION}-extract`);
const response = await fetch(URL, {
  redirect: 'follow',
  headers: { 'User-Agent': 'RecLastMem-build' },
});
if (!response.ok) {
  throw new Error(`uv download failed with HTTP ${response.status}`);
}
fs.writeFileSync(zipPath, Buffer.from(await response.arrayBuffer()));
fs.rmSync(extractDir, { recursive: true, force: true });
fs.mkdirSync(extractDir, { recursive: true });
// Windows bsdtar extracts zip files and is present on the GitHub runner; fall
// back to PowerShell on older Windows images.
try {
  execFileSync('tar.exe', ['-xf', zipPath, '-C', extractDir], { stdio: 'inherit' });
} catch {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
    ],
    { stdio: 'inherit' },
  );
}
const extracted = fs
  .readdirSync(extractDir, { recursive: true })
  .map(String)
  .find((entry) => entry.toLowerCase().endsWith('uv.exe'));
if (!extracted) {
  throw new Error('uv.exe was not found in the release zip');
}
fs.copyFileSync(path.join(extractDir, extracted), target);
fs.rmSync(zipPath, { force: true });
fs.rmSync(extractDir, { recursive: true, force: true });
console.log(`uv ${VERSION} ready at ${target}`);
