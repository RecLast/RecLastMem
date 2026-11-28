#!/usr/bin/env node
/**
 * Waits for the current service to release the port and lock, then starts a
 * fresh instance detached from any console.
 *
 * Usage: node restart-child.js <path-to-index.js> <working-directory>
 */
import { spawn } from 'node:child_process';
import path from 'node:path';

const target = process.argv[2];
const cwd = process.argv[3] ? path.resolve(process.argv[3]) : process.cwd();

if (!target) {
  process.exit(2);
}

setTimeout(() => {
  const child = spawn(process.execPath, [target], {
    cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  process.exit(0);
}, 2000);
