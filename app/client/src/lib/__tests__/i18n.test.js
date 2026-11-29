import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const i18nDir = path.resolve(import.meta.dirname, '..', '..', 'i18n');

function load(language) {
  return JSON.parse(fs.readFileSync(path.join(i18nDir, `${language}.json`), 'utf8'));
}

function flatten(value, prefix = '', output = {}) {
  for (const [key, entry] of Object.entries(value)) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      flatten(entry, next, output);
    } else {
      output[next] = entry;
    }
  }
  return output;
}

const en = flatten(load('en'));
const tr = flatten(load('tr'));

test('English and Turkish have exactly the same keys', () => {
  const missingInTr = Object.keys(en).filter((key) => !(key in tr));
  const missingInEn = Object.keys(tr).filter((key) => !(key in en));

  assert.deepEqual(missingInTr, [], `missing in tr: ${missingInTr.join(', ')}`);
  assert.deepEqual(missingInEn, [], `missing in en: ${missingInEn.join(', ')}`);
});

test('no translation is empty', () => {
  for (const [key, value] of Object.entries({ ...en, ...tr })) {
    assert.equal(typeof value, 'string', `${key} is not a string`);
    assert.ok(value.trim().length > 0, `${key} is empty`);
  }
});

test('both dictionaries keep the same placeholders', () => {
  for (const key of Object.keys(en)) {
    const placeholders = (value) => (String(value).match(/\{\w+\}/g) ?? []).sort().join(',');
    assert.equal(placeholders(tr[key]), placeholders(en[key]), `placeholder mismatch: ${key}`);
  }
});

test('keys are namespaced', () => {
  for (const key of Object.keys(en)) {
    assert.match(key, /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/, `not namespaced: ${key}`);
  }
});
