/** RFC 4180 parser: quotes, escaped quotes and multi-line cells. */
export function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let index = 0;

  while (index < text.length) {
    const character = text[index];

    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        quoted = false;
        index += 1;
        continue;
      }
      field += character;
      index += 1;
      continue;
    }

    if (character === '"' && field.length === 0) {
      quoted = true;
      index += 1;
      continue;
    }
    if (character === delimiter) {
      row.push(field);
      field = '';
      index += 1;
      continue;
    }
    if (character === '\r' || character === '\n') {
      if (character === '\r' && text[index + 1] === '\n') {
        index += 1;
      }
      row.push(field);
      field = '';
      if (row.length > 1 || row[0].length > 0) {
        rows.push(row);
      }
      row = [];
      index += 1;
      continue;
    }

    field += character;
    index += 1;
  }

  row.push(field);
  if (row.length > 1 || row[0].length > 0) {
    rows.push(row);
  }
  return rows;
}

function escapeField(value, delimiter) {
  const text = value === null || value === undefined ? '' : String(value);
  if (text.includes('"') || text.includes('\n') || text.includes('\r') || text.includes(delimiter)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function stringifyCsv(rows, delimiter = ',') {
  return `${rows.map((row) => row.map((cell) => escapeField(cell, delimiter)).join(delimiter)).join('\r\n')}\r\n`;
}
