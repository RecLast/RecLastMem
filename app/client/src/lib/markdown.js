const escapeHtml = (value) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function inline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[\[([^\]]+)\]\]/g, '<code>[[$1]]</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

/** Splits YAML frontmatter from the markdown body. */
export function splitFrontmatter(source) {
  const text = String(source ?? '');
  if (!text.startsWith('---')) {
    return { meta: null, body: text };
  }
  const end = text.indexOf('\n---', 3);
  if (end === -1) {
    return { meta: null, body: text };
  }

  const block = text.slice(3, end).trim();
  const body = text.slice(end + 4).replace(/^\r?\n/, '');
  const meta = {};
  for (const line of block.split(/\r?\n/)) {
    const separator = line.indexOf(':');
    if (separator === -1) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim().replace(/^["']|["']$/g, '');
    if (key && value) {
      meta[key] = value;
    }
  }
  return { meta, body };
}

const cellsOf = (row) =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());

const isSeparator = (row) => {
  const cells = cellsOf(row);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
};

/**
 * Minimal, dependency-free markdown renderer.
 * Supports headings, lists, tables, quotes, code fences and inline styles.
 * The source is escaped first, so the returned HTML is safe to inject.
 */
export function renderMarkdown(source) {
  const lines = String(source).replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let listOpen = false;
  let codeOpen = false;
  let paragraph = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      html.push(`<p>${paragraph.map(inline).join('<br/>')}</p>`);
      paragraph = [];
    }
  };
  const closeList = () => {
    if (listOpen) {
      html.push('</ul>');
      listOpen = false;
    }
  };

  let index = 0;
  while (index < lines.length) {
    const raw = lines[index];
    const line = raw.trimEnd();

    if (line.startsWith('```')) {
      flushParagraph();
      closeList();
      if (codeOpen) {
        html.push('</code></pre>');
      } else {
        html.push('<pre><code>');
      }
      codeOpen = !codeOpen;
      index += 1;
      continue;
    }
    if (codeOpen) {
      html.push(`${escapeHtml(raw)}\n`);
      index += 1;
      continue;
    }

    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    if (line.trim().startsWith('|')) {
      const rows = [];
      while (index < lines.length && lines[index].trim().startsWith('|')) {
        rows.push(lines[index]);
        index += 1;
      }
      flushParagraph();
      closeList();

      const hasHeader = rows.length > 1 && isSeparator(rows[1]);
      const head = hasHeader ? cellsOf(rows[0]) : null;
      const bodyRows = (hasHeader ? rows.slice(2) : rows).map(cellsOf);

      html.push('<div class="md-table-wrap"><table class="md-table">');
      if (head) {
        html.push(`<thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr></thead>`);
      }
      html.push('<tbody>');
      for (const row of bodyRows) {
        html.push(`<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`);
      }
      html.push('</tbody></table></div>');
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      flushParagraph();
      if (!listOpen) {
        html.push('<ul>');
        listOpen = true;
      }
      html.push(`<li>${inline(line.replace(/^\s*[-*]\s+/, ''))}</li>`);
      index += 1;
      continue;
    }

    if (line.startsWith('>')) {
      flushParagraph();
      closeList();
      html.push(`<blockquote>${inline(line.slice(1).trim())}</blockquote>`);
      index += 1;
      continue;
    }

    if (line.trim() === '') {
      flushParagraph();
      closeList();
      index += 1;
      continue;
    }

    if (line.trim() === '---') {
      flushParagraph();
      closeList();
      html.push('<hr/>');
      index += 1;
      continue;
    }

    closeList();
    paragraph.push(line);
    index += 1;
  }

  flushParagraph();
  closeList();
  if (codeOpen) {
    html.push('</code></pre>');
  }

  return html.join('\n');
}
