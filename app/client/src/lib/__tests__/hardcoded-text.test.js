import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const clientDir = path.resolve(import.meta.dirname, '..', '..');

// Product names and protocol terms are intentionally not translated.
const ALLOWED = new Set([
  'RecLastMem',
  'OpenCode',
  'Cursor',
  'Antigravity',
  'Codex',
  'Claude Code',
  'RESET',
  'RESET ALL',
  'CLI',
]);

function jsxFiles(dir, output = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') {
        continue;
      }
      jsxFiles(full, output);
    } else if (entry.name.endsWith('.jsx')) {
      output.push(full);
    }
  }
  return output;
}

test('JSX text nodes do not contain hardcoded sentences', () => {
  const offenders = [];

  for (const file of jsxFiles(clientDir)) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/>([^<>{}\n]+)</g)) {
      const text = match[1].trim();
      if (text.length === 0 || ALLOWED.has(text)) {
        continue;
      }
      // Two or more words with letters is treated as a sentence that must be translated.
      if (/[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(text) && !/^[\d\s.,:;·—–\-/]+$/.test(text)) {
        offenders.push(`${path.relative(clientDir, file)}: ${text}`);
      }
    }
  }

  assert.deepEqual(offenders, [], `untranslated JSX text:\n${offenders.join('\n')}`);
});
