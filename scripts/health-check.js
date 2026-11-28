#!/usr/bin/env node
import fs from 'node:fs';
import { resolveMemoryRoot } from '../app/server/config.js';
import { runHealthCheck } from '../app/server/health.js';

const argv = process.argv.slice(2);
const root = resolveMemoryRoot(argv);

if (!fs.existsSync(root)) {
  console.error(`Memory root not found: ${root}`);
  process.exit(2);
}

const report = runHealthCheck(root);

if (argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else if (!argv.includes('--quiet')) {
  for (const issue of report.issues) {
    console.log(
      `${issue.severity.toUpperCase().padEnd(7)} ${issue.file} - ${issue.message} (${issue.code})`,
    );
  }
  console.log(
    `\n${report.summary.files} files, ${report.summary.errors} errors, ${report.summary.warnings} warnings`,
  );
}

process.exit(report.summary.errors > 0 ? 1 : 0);
