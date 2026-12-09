function flatten(value) {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
}

/** Converts an array of objects into a column list plus string cells. */
export function rowsFromObjects(objects) {
  const columns = [];
  const seen = new Set();
  for (const object of objects) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) {
      continue;
    }
    for (const key of Object.keys(object)) {
      if (!seen.has(key)) {
        seen.add(key);
        columns.push(key);
      }
    }
  }
  const rows = objects.map((object) =>
    columns.map((column) => flatten(object && typeof object === 'object' ? object[column] : '')),
  );
  return { columns, rows };
}

export function parseJsonRows(text, { format = 'json', arrayPath = '' } = {}) {
  if (format === 'jsonl') {
    const objects = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        continue;
      }
      try {
        objects.push(JSON.parse(trimmed));
      } catch {
        throw new Error(`invalid JSONL line: ${trimmed.slice(0, 80)}`);
      }
    }
    return rowsFromObjects(objects);
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`invalid JSON: ${error.message}`);
  }

  let items = parsed;
  if (arrayPath) {
    for (const part of arrayPath.split('.').filter(Boolean)) {
      items = items?.[part];
    }
  }
  if (items && !Array.isArray(items) && Array.isArray(items.items)) {
    items = items.items;
  }
  // Single objects and arrays of primitives are valid datasets too. They become
  // one row (or a value column) instead of being rejected during import.
  if (!Array.isArray(items)) {
    items = [items];
  }
  items = items.map((item) =>
    item && typeof item === 'object' && !Array.isArray(item) ? item : { value: item },
  );
  return rowsFromObjects(items);
}

export function stringifyJsonRows(columns, rows, format = 'json') {
  const objects = rows.map((row) => {
    const object = {};
    columns.forEach((column, index) => {
      object[column] = row[index] ?? '';
    });
    return object;
  });
  if (format === 'jsonl') {
    return `${objects.map((object) => JSON.stringify(object)).join('\n')}\n`;
  }
  return `${JSON.stringify(objects, null, 2)}\n`;
}
