/**
 * Small markdown editing helpers used by the distillation engine.
 * Everything works on plain strings so it stays easy to test.
 */

export class MarkdownError extends Error {
  constructor(message, code = 'markdown-error') {
    super(message);
    this.name = 'MarkdownError';
    this.code = code;
  }
}

export function splitLines(text) {
  return text.split(/\r?\n/);
}

/** Finds a `## heading` and the line range of its body. */
export function findSectionRange(lines, anchor) {
  const target = String(anchor ?? '').trim();
  if (!target.startsWith('## ')) {
    throw new MarkdownError(`anchor must be a level-2 heading, got "${target}"`, 'invalid-anchor');
  }

  const start = lines.findIndex((line) => line.trim() === target);
  if (start === -1) {
    return null;
  }

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s/.test(lines[index])) {
      end = index;
      break;
    }
  }
  return { start, end };
}

function trimTrailingEmpty(lines) {
  const copy = [...lines];
  while (copy.length > 0 && copy[copy.length - 1].trim() === '') {
    copy.pop();
  }
  return copy;
}

function contentLines(content, anchor) {
  const lines = splitLines(String(content ?? '').replace(/\r\n/g, '\n'));
  // Drop a duplicated heading: agents sometimes include the anchor in content.
  if (anchor && lines.length > 0 && lines[0].trim() === anchor.trim()) {
    lines.shift();
  }
  return trimTrailingEmpty(lines);
}

function join(lines) {
  const text = lines.join('\n');
  return text.endsWith('\n') ? text : `${text}\n`;
}

/** Appends content to the end of a section, before the next heading. */
export function appendToSection(text, anchor, content) {
  const lines = splitLines(text);
  const range = findSectionRange(lines, anchor);
  if (!range) {
    throw new MarkdownError(`anchor not found: ${anchor}`, 'anchor-not-found');
  }

  const head = lines.slice(0, range.start + 1);
  const body = trimTrailingEmpty(lines.slice(range.start + 1, range.end));
  const tail = lines.slice(range.end);
  const addition = contentLines(content, anchor);

  const merged = [...head, ...body];
  if (addition.length > 0) {
    if (body.length > 0) {
      merged.push('');
    }
    merged.push(...addition);
  }
  if (tail.length > 0) {
    merged.push('');
    merged.push(...tail);
  }

  return join(merged);
}

/** Replaces the body of a section, keeping the heading. */
export function replaceSection(text, anchor, content) {
  const lines = splitLines(text);
  const range = findSectionRange(lines, anchor);
  if (!range) {
    throw new MarkdownError(`anchor not found: ${anchor}`, 'anchor-not-found');
  }

  const head = lines.slice(0, range.start + 1);
  const tail = lines.slice(range.end);
  const addition = contentLines(content, anchor);

  const merged = [...head, ...addition];
  if (tail.length > 0) {
    merged.push('');
    merged.push(...tail);
  }

  return join(merged);
}

/** Appends content to the end of the file, keeping one blank line. */
export function appendToEnd(text, content) {
  const lines = trimTrailingEmpty(splitLines(text));
  const addition = contentLines(content);
  if (addition.length === 0) {
    return join(lines);
  }
  return join([...lines, '', ...addition]);
}

/** Sets the frontmatter `updated` field, adding it when the block has none. */
export function setUpdatedDate(text, date) {
  if (!text.startsWith('---')) {
    return text;
  }

  const lines = splitLines(text);
  const close = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (close === -1) {
    return text;
  }

  const block = lines.slice(0, close + 1);
  const updatedIndex = block.findIndex((line) => /^updated\s*:/.test(line));

  if (updatedIndex !== -1) {
    block[updatedIndex] = `updated: ${date}`;
  } else {
    block.splice(close, 0, `updated: ${date}`);
  }

  return join([...block, ...lines.slice(close + 1)]);
}

/** Adds a frontmatter block when a new file has none. */
export function ensureFrontmatter(text, { type, scope, owner, date }) {
  if (text.startsWith('---')) {
    return setUpdatedDate(text, date);
  }
  return `---\ntype: ${type}\nscope: ${scope}\nowner: ${owner}\nstatus: active\nupdated: ${date}\ndepends_on: []\ntags: []\n---\n\n${text.replace(/^\n+/, '')}`;
}
