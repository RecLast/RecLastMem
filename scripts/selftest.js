#!/usr/bin/env node
'use strict';

/**
 * Self-test for build-manifest and health-check.
 * Creates a throwaway memory root from base/, adds fixtures, runs both scripts,
 * checks the results, then deletes the temp directory.
 *
 * Usage: node scripts/selftest.js
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const baseDir = path.join(repoRoot, 'base');
const manifestScript = path.join(repoRoot, 'scripts', 'build-manifest.js');
const healthScript = path.join(repoRoot, 'scripts', 'health-check.js');

let failures = 0;

function check(name, condition, detail = '') {
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

function frontmatter(owner) {
  return `---
type: decisions
scope: project
owner: ${owner}
status: active
updated: 2026-01-01
depends_on: []
tags: []
---
`;
}

function run(script, root, extra = []) {
  try {
    const stdout = execFileSync(process.execPath, [script, '--root', root, ...extra], {
      encoding: 'utf8',
    });
    return { code: 0, stdout };
  } catch (error) {
    return { code: error.status ?? 1, stdout: error.stdout || '' };
  }
}

function main() {
  if (!fs.existsSync(baseDir)) {
    console.error(`base/ not found at ${baseDir}`);
    process.exit(2);
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-selftest-'));
  try {
    fs.cpSync(baseDir, root, { recursive: true });

    write(
      path.join(root, 'projects', 'demo', 'index.md'),
      `---
type: index
scope: project
owner: demo
status: active
updated: 2026-01-01
depends_on: ["[[departments/software/_base]]"]
tags: []
---

# Demo Project

## Goal
Fixture for the self-test.
`,
    );

    write(
      path.join(root, 'projects', 'demo', 'decisions.md'),
      `${frontmatter('demo')}
# Decisions

## Use sessions
- Decision: sessions.
- Broken link: [[MissingComponent]]
`,
    );

    write(
      path.join(root, 'projects', 'demo', 'notes.md'),
      '# Notes without frontmatter\n\nThis file should be reported.\n',
    );

    const bigBody = Array.from({ length: 250 }, (_, i) => `- line ${i + 1}`).join('\n');
    write(
      path.join(root, 'projects', 'demo', 'big.md'),
      `${frontmatter('demo')}
# Big file

## Content
${bigBody}
`,
    );

    write(
      path.join(root, 'system', 'leak.md'),
      `---
type: rules
scope: global
owner: global
status: active
updated: 2026-01-01
depends_on: []
tags: []
---

# Leak fixture

token: ghp_fake_token_placeholder
`,
    );

    const inboxBody = Array.from({ length: 600 }, (_, i) => `- note ${i + 1}`).join('\n');
    write(path.join(root, 'inbox', '2026-01-01.md'), `### 10:00 | opencode | demo\n${inboxBody}\n`);

    const manifestRun = run(manifestScript, root);
    check('build-manifest exits 0', manifestRun.code === 0, manifestRun.stdout);
    check('manifest.json created', fs.existsSync(path.join(root, 'manifest.json')));

    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    check('manifest counts one project', manifest.counts.projects === 1, String(manifest.counts.projects));
    check('manifest project slug is demo', manifest.projects[0]?.slug === 'demo');
    check(
      'manifest ignores templates',
      manifest.files.every((file) => !file.path.includes('_template')),
    );
    check('manifest includes department files', manifest.counts.departments === 5, String(manifest.counts.departments));

    const healthRun = run(healthScript, root, ['--json']);
    check('health-check exits 1 on errors', healthRun.code === 1, String(healthRun.code));

    const report = JSON.parse(healthRun.stdout);
    const codes = new Set(report.issues.map((issue) => issue.code));
    for (const expected of [
      'missing-frontmatter',
      'file-too-long',
      'broken-wikilink',
      'secret-suspected',
      'inbox-too-large',
    ]) {
      check(`health-check reports ${expected}`, codes.has(expected));
    }

    check(
      'health-check flags the token file',
      report.issues.some((issue) => issue.file === 'system/leak.md' && issue.code === 'secret-suspected'),
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nAll self-tests passed.' : `\n${failures} self-test(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
