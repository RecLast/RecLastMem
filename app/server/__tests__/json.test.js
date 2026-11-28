import assert from 'node:assert/strict';
import test from 'node:test';
import { parseJson, stripBom } from '../json.js';

test('stripBom removes a leading UTF-8 BOM', () => {
  assert.equal(stripBom('\uFEFF{"a":1}'), '{"a":1}');
  assert.equal(stripBom('{"a":1}'), '{"a":1}');
});

test('parseJson accepts BOM-prefixed content', () => {
  assert.deepEqual(parseJson('\uFEFF{"a":1}'), { a: 1 });
});

test('parseJson reports the label on invalid input', () => {
  assert.throws(() => parseJson('{oops', 'config.json'), /config\.json/);
});
