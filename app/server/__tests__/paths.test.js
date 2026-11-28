import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PathViolationError, isInside, resolveInside, toPosix } from '../paths.js';

const root = path.join(os.tmpdir(), 'reclastmem-paths');

test('resolves a relative path inside the root', () => {
  assert.equal(resolveInside(root, 'system/INDEX.md'), path.join(root, 'system', 'INDEX.md'));
});

test('normalises backslashes', () => {
  assert.equal(resolveInside(root, 'projects\\demo\\index.md'), path.join(root, 'projects', 'demo', 'index.md'));
});

test('allows dots inside a file name', () => {
  assert.equal(resolveInside(root, 'a..b.md'), path.join(root, 'a..b.md'));
});

for (const bad of [
  '../outside.md',
  'system/../../outside.md',
  '..\\outside.md',
  '/etc/passwd',
  'C:\\Windows\\win.ini',
  '\\\\server\\share\\file.md',
  'bad\0name.md',
  '',
]) {
  test(`rejects ${JSON.stringify(bad)}`, () => {
    assert.throws(() => resolveInside(root, bad), PathViolationError);
  });
}

test('isInside detects containment', () => {
  assert.equal(isInside(root, path.join(root, 'x', 'y.md')), true);
  assert.equal(isInside(root, root), true);
  assert.equal(isInside(root, path.join(root, '..', 'y.md')), false);
});

test('toPosix converts separators', () => {
  assert.equal(toPosix(path.join('a', 'b', 'c.md')), 'a/b/c.md');
});
