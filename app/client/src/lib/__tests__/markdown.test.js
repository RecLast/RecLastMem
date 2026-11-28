import assert from 'node:assert/strict';
import test from 'node:test';
import { renderMarkdown, splitFrontmatter } from '../markdown.js';

test('splitFrontmatter separates metadata and body', () => {
  const { meta, body } = splitFrontmatter(
    '---\ntype: index\nowner: system\nupdated: 2026-01-01\n---\n\n# Title\n',
  );
  assert.equal(meta.type, 'index');
  assert.equal(meta.owner, 'system');
  assert.equal(body.trim(), '# Title');
});

test('splitFrontmatter leaves plain text alone', () => {
  const { meta, body } = splitFrontmatter('# No frontmatter\n');
  assert.equal(meta, null);
  assert.equal(body, '# No frontmatter\n');
});

test('renderMarkdown escapes html', () => {
  const html = renderMarkdown('<script>alert(1)</script>');
  assert.equal(html.includes('<script>'), false);
  assert.match(html, /&lt;script&gt;/);
});

test('renderMarkdown renders headings, lists and inline code', () => {
  const html = renderMarkdown('# Title\n\n- one\n- two\n\n`code`\n');
  assert.match(html, /<h1>Title<\/h1>/);
  assert.match(html, /<ul>[\s\S]*<li>one<\/li>[\s\S]*<li>two<\/li>[\s\S]*<\/ul>/);
  assert.match(html, /<code>code<\/code>/);
});

test('renderMarkdown renders a table with a header row', () => {
  const html = renderMarkdown('| Area | File |\n|------|------|\n| Software | `a.md` |\n');
  assert.match(html, /<table class="md-table">/);
  assert.match(html, /<th>Area<\/th>/);
  assert.match(html, /<td>Software<\/td>/);
});

test('renderMarkdown keeps code fences verbatim', () => {
  const html = renderMarkdown('```\nconst a = 1 < 2;\n```\n');
  assert.match(html, /<pre><code>/);
  assert.match(html, /1 &lt; 2/);
});

test('renderMarkdown links only http urls', () => {
  const html = renderMarkdown('[a](https://example.com) [b](javascript:alert(1))');
  assert.match(html, /href="https:\/\/example.com"/);
  assert.equal(html.includes('href="javascript:'), false);
});
