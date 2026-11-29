#!/usr/bin/env node
/**
 * Builds the Windows release assets:
 *   release/RecLastMem-v<version>-win-x64.zip
 *   release/SHA256SUMS.txt
 *
 * Usage: npm run build:release
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');
const releaseDir = path.join(repoRoot, 'release');
const appDir = path.join(releaseDir, 'RecLastMem');
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const version = pkg.version;

function step(message) {
  console.log(`\n> ${message}`);
}

step('Building the executable');
execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'build-exe.mjs')], {
  cwd: repoRoot,
  stdio: 'inherit',
});

step('Packaging the zip');
const zipName = `RecLastMem-v${version}-win-x64.zip`;
const zipPath = path.join(releaseDir, zipName);
fs.rmSync(zipPath, { force: true });
execFileSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Compress-Archive -Path '${appDir}' -DestinationPath '${zipPath}' -CompressionLevel Optimal -Force`,
  ],
  { cwd: repoRoot, stdio: 'inherit' },
);

step('Hashing');
const hash = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
const sums = path.join(releaseDir, 'SHA256SUMS.txt');
fs.writeFileSync(sums, `${hash}  ${zipName}\n`, 'utf8');

const sizeMb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(1);
step(`Ready: release/${zipName} (${sizeMb} MB)`);
console.log(`sha256: ${hash}`);
console.log('Upload the zip to a GitHub Release tagged v' + version + '.');
