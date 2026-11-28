#!/usr/bin/env node
import fs from 'node:fs';
import { resolveMemoryRoot } from '../app/server/config.js';
import { writeManifest } from '../app/server/manifest.js';

const argv = process.argv.slice(2);
const root = resolveMemoryRoot(argv);

if (!fs.existsSync(root)) {
  console.error(`Memory root not found: ${root}`);
  process.exit(2);
}

const manifest = await writeManifest(root);

if (!argv.includes('--quiet')) {
  console.log(
    `manifest.json written: ${manifest.counts.files} files, ` +
      `${manifest.counts.departments} departments, ${manifest.counts.projects} projects`,
  );
}
