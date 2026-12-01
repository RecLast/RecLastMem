import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyDiff } from '../git.js';

test('adding lines is not destructive', () => {
  const summary = classifyDiff('12\t0\tprojects/demo/decisions.md\n3\t1\tsystem/rules.md\n');
  assert.equal(summary.additions, 15);
  assert.equal(summary.deletions, 1);
  assert.equal(summary.destructive, false);
});

test('an emptied file is destructive', () => {
  const summary = classifyDiff('0\t40\tprojects/demo/bugs.md\n');
  assert.equal(summary.removedFiles, 1);
  assert.equal(summary.destructive, true);
});

test('a large shrink is destructive even when files still have content', () => {
  const summary = classifyDiff('2\t90\tsystem/rules.md\n');
  assert.equal(summary.destructive, true);
});

test('binary entries and empty input are tolerated', () => {
  assert.equal(classifyDiff('').destructive, false);
  const summary = classifyDiff('-\t-\tassets/logo.png\n');
  assert.equal(summary.files, 1);
  assert.equal(summary.destructive, false);
});
