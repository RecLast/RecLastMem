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
export function appendNewSection(text, heading, content) {
  const target = String(heading ?? '').trim();
  if (!target.startsWith('## ')) {
    throw new MarkdownError(`section must be a level-2 heading, got "${target}"`, 'invalid-anchor');
  }
  const lines = splitLines(text);
  if (findSectionRange(lines, target)) {
    return appendToSection(text, target, content);
  }
  const addition = contentLines(content, target);
  const base = String(text ?? '').replace(/\s+$/, '');
  return `${base}\n\n${target}\n${addition.join('\n')}\n`;
}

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

/**
 * Replaces one conflicting line inside a section with new content. Used by
 * "accept new" so the old sentence disappears instead of being duplicated.
 * Returns null when the anchor or the old text is no longer present.
 */
export function replaceTextInSection(text, anchor, existing, content) {
  const oldText = String(existing ?? '').trim();
  if (!oldText) {
    return null;
  }
  const lines = splitLines(text);
  const range = findSectionRange(lines, anchor);
  if (!range) {
    return null;
  }
  const normalise = (value) =>
    String(value ?? '')
      .toLowerCase()
      .replace(/^[-*]\s+/, '')
      .replace(/\s+/g, ' ')
      .trim();
  const target = normalise(oldText);
  const body = lines.slice(range.start + 1, range.end);
  const index = body.findIndex((line) => {
    const value = normalise(line);
    return value === target || value.includes(target);
  });
  if (index === -1) {
    return null;
  }
  const addition = contentLines(content, anchor);
  const nextBody = [...body.slice(0, index), ...addition, ...body.slice(index + 1)];
  return join([
    ...lines.slice(0, range.start + 1),
    ...nextBody,
    ...lines.slice(range.end),
  ]);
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

const YAML_PLAIN = /^[A-Za-z0-9][A-Za-z0-9 ._@/+-]*$/;
const YAML_RESERVED = /^(true|false|null|yes|no|on|off)$/i;

export function yamlValue(value) {
  if (Array.isArray(value)) {
    return `[${value.map((item) => yamlValue(item)).join(', ')}]`;
  }
  if (typeof value === 'boolean' || typeof value === 'number') {
    return String(value);
  }
  const text = String(value ?? '');
  // Plain scalars stay readable; anything with YAML-significant characters is quoted.
  if (text.length > 0 && YAML_PLAIN.test(text) && !YAML_RESERVED.test(text)) {
    return text;
  }
  return JSON.stringify(text);
}

/** Sets or replaces frontmatter fields, creating the block when missing. */
export function setFrontmatterFields(text, updates) {
  const lines = splitLines(text);

  if (lines[0]?.trim() !== '---') {
    const block = Object.entries(updates).map(([key, value]) => `${key}: ${yamlValue(value)}`);
    return join(['---', ...block, '---', '', ...lines]);
  }

  const close = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (close === -1) {
    return text;
  }

  const block = lines.slice(1, close);
  for (const [key, value] of Object.entries(updates)) {
    const index = block.findIndex((line) => new RegExp(`^${key}\\s*:`).test(line));
    const line = `${key}: ${yamlValue(value)}`;
    if (index >= 0) {
      block[index] = line;
    } else {
      block.push(line);
    }
  }

  return join(['---', ...block, '---', ...lines.slice(close + 1)]);
}

/** Adds a frontmatter block when a new file has none. */
export function ensureFrontmatter(text, { type, scope, owner, date }) {
  if (text.startsWith('---')) {
    return setUpdatedDate(text, date);
  }
  return `---\ntype: ${type}\nscope: ${scope}\nowner: ${owner}\nstatus: active\nupdated: ${date}\ndepends_on: []\ntags: []\n---\n\n${text.replace(/^\n+/, '')}`;
}
