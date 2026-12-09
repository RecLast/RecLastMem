import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyLine,
  dedupeImportedText,
  filterImportedText,
  hasKnowledge,
  normalizeLine,
} from '../import-classify.js';

test('bot instructions, chat and logs are removed while facts and schedules stay', () => {
  const text = [
    '# Ceo',
    '## Role',
    'CEO should tell GünlükBot to run the backup.',
    'The system uses MySQL and Laravel.',
    '## Schedule',
    'Every day at 04:30 the backup runs.',
    '12:30 PUSHED abc123',
    'User: hello',
    'Assistant: hi',
  ].join('\n');
  const filtered = filterImportedText(text);
  assert.match(filtered.content, /MySQL and Laravel/);
  assert.match(filtered.content, /Every day at 04:30/);
  assert.doesNotMatch(filtered.content, /should tell/);
  assert.doesNotMatch(filtered.content, /PUSHED/);
  assert.doesNotMatch(filtered.content, /User:/);
  assert.match(filtered.content, /## Overview/);
  assert.ok(filtered.dropped.instruction >= 1);
  assert.ok(filtered.dropped.log >= 1);
  assert.ok(filtered.dropped.chat >= 1);
});

test('a file with only bot instructions has no knowledge', () => {
  const filtered = filterImportedText(
    '## Tasks\nCEO should check the backup.\nMailBot must send the report.\n',
  );
  assert.equal(hasKnowledge(filtered.content), false);
});

test('personal dates and account-like values are removed', () => {
  const filtered = filterImportedText(
    'Born on 01.02.1990.\nLives in Zonguldak.\nPrefers Turkish.\nIBAN TR12 3456 7890 1234 5678 9012 34.',
    { personal: true },
  );
  assert.match(filtered.content, /Prefers Turkish/);
  assert.doesNotMatch(filtered.content, /01\.02\.1990/);
  assert.doesNotMatch(filtered.content, /TR12/);
  assert.ok(filtered.dropped.sensitive >= 2);
});

test('exact normalized duplicates are removed against memory and the batch', () => {
  const existing = new Set([normalizeLine('The system uses MySQL and Laravel.')]);
  const batch = new Set();
  const first = dedupeImportedText(
    'The system uses MySQL and Laravel.\nA different fact that is long enough to keep.\n',
    { existing, batch },
  );
  assert.equal(first.duplicates, 1);
  assert.doesNotMatch(first.content, /MySQL/);
  assert.match(first.content, /different fact/);

  const second = dedupeImportedText(
    'A different fact that is long enough to keep.\nA third fact that is also long enough.\n',
    { existing, batch },
  );
  assert.equal(second.duplicates, 1);
  assert.match(second.content, /third fact/);
});

test('classifyLine labels the common shapes', () => {
  assert.equal(classifyLine('User: hello'), 'chat');
  assert.equal(classifyLine('00:12:01 PUSHED abc'), 'log');
  assert.equal(classifyLine('Every Monday at 09:00 the report runs.'), 'schedule');
  assert.equal(classifyLine('The API uses JWT.'), 'knowledge');
});
