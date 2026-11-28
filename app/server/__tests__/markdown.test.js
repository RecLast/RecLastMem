import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MarkdownError,
  appendToEnd,
  appendToSection,
  ensureFrontmatter,
  findSectionRange,
  replaceSection,
  setUpdatedDate,
  splitLines,
} from '../markdown.js';

const doc = `# Decisions

## Auth
- Use sessions.

## Database
- MySQL.

## Later
- Nothing.
`;

test('finds a section range', () => {
  const range = findSectionRange(splitLines(doc), '## Auth');
  assert.equal(range.start, 2);
  assert.equal(range.end, 5);
});

test('rejects a non level-2 anchor', () => {
  assert.throws(() => findSectionRange(splitLines(doc), '# Auth'), MarkdownError);
});

test('returns null for a missing anchor', () => {
  assert.equal(findSectionRange(splitLines(doc), '## Nope'), null);
});

test('appends inside a section before the next heading', () => {
  const result = appendToSection(doc, '## Auth', '- Sessions expire after 7 days.');
  assert.match(result, /## Auth\n- Use sessions\.\n\n- Sessions expire after 7 days\.\n\n## Database/);
  assert.match(result, /## Database\n- MySQL\./);
});

test('does not duplicate the heading when content includes it', () => {
  const result = appendToSection(doc, '## Auth', '## Auth\n- Extra.');
  assert.equal((result.match(/## Auth/g) ?? []).length, 1);
});

test('replaces a section body and keeps the heading', () => {
  const result = replaceSection(doc, '## Auth', '- Use JWT.');
  assert.match(result, /## Auth\n- Use JWT\.\n\n## Database/);
  assert.equal(result.includes('Use sessions'), false);
});

test('appends at the end with one blank line', () => {
  const result = appendToEnd(doc, '- New tail.');
  assert.match(result, /- Nothing\.\n\n- New tail\.\n$/);
});

test('updates an existing updated field', () => {
  const text = '---\ntype: rules\nupdated: 2020-01-01\n---\n\n# X\n';
  assert.match(setUpdatedDate(text, '2026-11-28'), /updated: 2026-11-28/);
});

test('adds a missing updated field before the closing marker', () => {
  const text = '---\ntype: rules\n---\n\n# X\n';
  const result = setUpdatedDate(text, '2026-11-28');
  assert.match(result, /type: rules\nupdated: 2026-11-28\n---/);
});

test('leaves text without frontmatter untouched', () => {
  assert.equal(setUpdatedDate('# No frontmatter\n', '2026-11-28'), '# No frontmatter\n');
});

test('ensureFrontmatter adds a block to new files', () => {
  const result = ensureFrontmatter('# New\n- x\n', {
    type: 'decisions',
    scope: 'project',
    owner: 'demo',
    date: '2026-11-28',
  });
  assert.match(result, /^---\ntype: decisions\nscope: project\nowner: demo\nstatus: active\nupdated: 2026-11-28/);
  assert.match(result, /# New/);
});
