import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { atomicWrite } from '../atomic.js';
import { parseJson } from '../json.js';
import { DataError } from './error.js';
import { decodeBuffer, detectDelimiter, looksLikeHeader } from './detect.js';
import { parseCsv, stringifyCsv } from './csv.js';
import { parseJsonRows, stringifyJsonRows } from './json.js';

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_PAGE = 500;
const MAX_EDIT_BYTES = 100 * 1024 * 1024;
const FORMAT_BY_EXTENSION = { '.csv': 'csv', '.json': 'json', '.jsonl': 'jsonl' };
const EXTENSION_BY_FORMAT = { csv: 'csv', json: 'json', jsonl: 'jsonl' };

function localStamp(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function asColumns(columns, width) {
  if (Array.isArray(columns) && columns.length > 0) {
    return columns.map((column) => String(column));
  }
  return Array.from({ length: width }, (_, index) => `column${index + 1}`);
}

function rowFromValues(columns, values) {
  if (Array.isArray(values)) {
    return columns.map((_, index) => (values[index] === undefined ? '' : String(values[index])));
  }
  const object = values && typeof values === 'object' ? values : {};
  return columns.map((column) => (object[column] === undefined ? '' : String(object[column])));
}

export function createDataService({ memoryRoot, backupsDir, logger, now = () => new Date() }) {
  const root = path.join(memoryRoot, 'data');
  const proposalsRoot = path.join(memoryRoot, 'proposals', 'data');
  const backupRoot = path.join(backupsDir, 'data');
  const cache = new Map();

  function datasetDir(id) {
    if (!ID_PATTERN.test(String(id ?? ''))) {
      throw new DataError('dataset id must be lowercase letters, digits or dashes', 'invalid-id');
    }
    return path.join(root, id);
  }

  function dataFile(directory, format) {
    return path.join(directory, `data.${EXTENSION_BY_FORMAT[format]}`);
  }

  async function readMeta(id) {
    const directory = datasetDir(id);
    try {
      return parseJson(await fsp.readFile(path.join(directory, 'dataset.json'), 'utf8'), 'dataset.json');
    } catch (error) {
      if (error.code === 'ENOENT') {
        throw new DataError(`dataset not found: ${id}`, 'dataset-not-found');
      }
      throw error;
    }
  }

  async function writeMeta(id, meta) {
    const directory = datasetDir(id);
    await fsp.mkdir(directory, { recursive: true });
    await atomicWrite(path.join(directory, 'dataset.json'), `${JSON.stringify(meta, null, 2)}\n`);
  }

  function decodeRows(buffer, meta) {
    const decoded = decodeBuffer(buffer);
    if (meta.format === 'csv') {
      const rows = parseCsv(decoded.text, meta.delimiter || ',');
      const warnings = [];
      if (meta.hasHeader) {
        const columns = asColumns(rows[0] ?? [], rows[0]?.length ?? 0);
        const dataRows = rows.slice(1);
        dataRows.forEach((row, index) => {
          if (row.length !== columns.length && warnings.length < 50) {
            warnings.push({ row: index + 2, expected: columns.length, actual: row.length });
          }
        });
        return {
          columns,
          rows: dataRows,
          warnings,
          encoding: decoded.encoding,
          bom: decoded.bom,
        };
      }
      const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
      rows.forEach((row, index) => {
        if (row.length !== width && warnings.length < 50) {
          warnings.push({ row: index + 1, expected: width, actual: row.length });
        }
      });
      return {
        columns: asColumns(meta.columns, width),
        rows,
        warnings,
        encoding: decoded.encoding,
        bom: decoded.bom,
      };
    }

    const parsed = parseJsonRows(decoded.text, {
      format: meta.format,
      arrayPath: meta.arrayPath ?? '',
    });
    return { ...parsed, warnings: [], encoding: decoded.encoding, bom: decoded.bom };
  }

  async function load(id) {
    const meta = await readMeta(id);
    const file = dataFile(datasetDir(id), meta.format);
    const stat = await fsp.stat(file);
    const cached = cache.get(id);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached;
    }
    const buffer = await fsp.readFile(file);
    const parsed = decodeRows(buffer, meta);
    const value = {
      meta,
      file,
      columns: parsed.columns,
      rows: parsed.rows,
      warnings: parsed.warnings ?? [],
      mtimeMs: stat.mtimeMs,
      bytes: stat.size,
    };
    cache.set(id, value);
    return value;
  }

  async function backupFile(id, file) {
    await fsp.mkdir(backupRoot, { recursive: true });
    const stamp = localStamp(now());
    const target = path.join(backupRoot, `${id}-${stamp}.bak`);
    await fsp.copyFile(file, target);
    const entries = (await fsp.readdir(backupRoot))
      .filter((name) => name.startsWith(`${id}-`) && name.endsWith('.bak'))
      .sort()
      .reverse();
    for (const old of entries.slice(5)) {
      await fsp.rm(path.join(backupRoot, old), { force: true });
    }
  }

  async function save(id, loaded, columns, rows) {
    if (loaded.meta.readOnly) {
      throw new DataError('this dataset is too large to edit', 'data-readonly');
    }
    const meta = {
      ...loaded.meta,
      columns,
      rowCount: rows.length,
      updatedAt: now().toISOString(),
    };
    let content;
    if (meta.format === 'csv') {
      const table = meta.hasHeader ? [columns, ...rows] : rows;
      content = `\uFEFF${stringifyCsv(table, meta.delimiter || ',')}`;
      meta.bom = true;
      meta.encoding = 'utf8';
    } else {
      content = stringifyJsonRows(columns, rows, meta.format);
      meta.encoding = 'utf8';
      meta.bom = false;
    }

    try {
      await backupFile(id, loaded.file);
      await atomicWrite(loaded.file, content);
    } catch (error) {
      if (error.code === 'EBUSY' || error.code === 'EPERM' || error.code === 'EACCES') {
        throw new DataError(
          'the data file is open in another program (Excel); close it and try again',
          'data-locked',
        );
      }
      throw error;
    }

    await writeMeta(id, meta);
    cache.delete(id);
    logger?.info(`data: saved ${id} (${rows.length} rows)`);
  }

  async function list() {
    let entries;
    try {
      entries = await fsp.readdir(root, { withFileTypes: true });
    } catch {
      return { datasets: [] };
    }
    const datasets = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) {
        continue;
      }
      try {
        const meta = await readMeta(entry.name);
        datasets.push({
          id: entry.name,
          name: meta.name ?? entry.name,
          format: meta.format,
          rowCount: meta.rowCount ?? 0,
          columns: meta.columns ?? [],
          departments: meta.departments ?? [],
          projects: meta.projects ?? [],
          readOnly: meta.readOnly === true,
          updatedAt: meta.updatedAt ?? null,
        });
      } catch {
        // Ignore half-created datasets.
      }
    }
    datasets.sort((left, right) => left.name.localeCompare(right.name));
    return { datasets };
  }

  async function createFromBuffer({
    id,
    name,
    fileName,
    buffer,
    description = '',
    departments = [],
    projects = [],
  }) {
    datasetDir(id);
    const directory = path.join(root, id);
    if (fs.existsSync(directory)) {
      throw new DataError(`dataset already exists: ${id}`, 'dataset-exists');
    }

    const extension = path.extname(fileName ?? '').toLowerCase();
    const format = FORMAT_BY_EXTENSION[extension];
    if (!format) {
      throw new DataError('only .csv, .json and .jsonl files are supported', 'invalid-format');
    }

    const decoded = decodeBuffer(buffer);
    let columns;
    let rows;
    let delimiter = ',';
    let hasHeader = true;
    const arrayPath = '';

    if (format === 'csv') {
      const detected = detectDelimiter(decoded.text);
      delimiter = detected.delimiter;
      const parsed = parseCsv(decoded.text, delimiter);
      hasHeader = looksLikeHeader(parsed);
      if (hasHeader) {
        columns = asColumns(parsed[0] ?? [], parsed[0]?.length ?? 0);
        rows = parsed.slice(1);
      } else {
        const width = parsed.reduce((max, row) => Math.max(max, row.length), 0);
        columns = asColumns([], width);
        rows = parsed;
      }
    } else {
      try {
        const parsed = parseJsonRows(decoded.text, { format, arrayPath });
        columns = parsed.columns;
        rows = parsed.rows;
      } catch (error) {
        throw new DataError(error.message, 'invalid-format');
      }
    }

    const readOnly = buffer.length > MAX_EDIT_BYTES;
    const meta = {
      id,
      name: name?.trim() || id,
      format,
      encoding: decoded.encoding,
      bom: decoded.bom,
      delimiter,
      hasHeader,
      arrayPath,
      columns,
      rowCount: rows.length,
      readOnly,
      description,
      departments,
      projects,
      createdAt: now().toISOString(),
      updatedAt: now().toISOString(),
    };

    await fsp.mkdir(directory, { recursive: true });
    let content;
    if (format === 'csv') {
      content = `\uFEFF${stringifyCsv(hasHeader ? [columns, ...rows] : rows, delimiter)}`;
      meta.encoding = 'utf8';
      meta.bom = true;
    } else {
      content = stringifyJsonRows(columns, rows, format);
    }
    await atomicWrite(dataFile(directory, format), content);
    await writeMeta(id, meta);
    logger?.info(`data: created ${id} (${rows.length} rows, ${format})`);
    return meta;
  }

  async function createFromPath(options) {
    const buffer = await fsp.readFile(options.sourcePath);
    return createFromBuffer({ ...options, buffer });
  }

  async function schema(id) {
    const loaded = await load(id);
    return {
      meta: loaded.meta,
      columns: loaded.columns,
      rowCount: loaded.rows.length,
      bytes: loaded.bytes,
      warnings: loaded.warnings,
      largeJson: loaded.meta.format !== 'csv' && loaded.bytes > 50 * 1024 * 1024,
      sample: loaded.rows.slice(0, 3),
    };
  }

  async function rows(id, { offset = 0, limit = 100, q = '' } = {}) {
    const loaded = await load(id);
    const query = String(q ?? '').trim().toLowerCase();
    const filtered = query
      ? loaded.rows.filter((row) =>
          row.some((cell) => String(cell ?? '').toLowerCase().includes(query)),
        )
      : loaded.rows;
    const start = Math.max(0, Number(offset) || 0);
    const size = Math.min(MAX_PAGE, Math.max(1, Number(limit) || 100));
    return {
      id,
      columns: loaded.columns,
      total: filtered.length,
      offset: start,
      limit: size,
      rows: filtered.slice(start, start + size),
      readOnly: loaded.meta.readOnly === true,
    };
  }

  async function query(id, { filters = [], columns, limit = 100, offset = 0 } = {}) {
    const loaded = await load(id);
    let rows = loaded.rows;

    for (const filter of filters) {
      const columnIndex = loaded.columns.indexOf(filter?.column);
      if (columnIndex === -1) {
        throw new DataError(`unknown column: ${filter?.column}`, 'invalid-filter');
      }
      const expected = String(filter.value ?? '');
      rows = rows.filter((row) => {
        const cell = String(row[columnIndex] ?? '');
        if (filter.op === 'contains') {
          return cell.toLowerCase().includes(expected.toLowerCase());
        }
        if (filter.op === 'gt') {
          return Number(cell) > Number(expected);
        }
        if (filter.op === 'lt') {
          return Number(cell) < Number(expected);
        }
        return cell === expected;
      });
    }

    const indexes = Array.isArray(columns) && columns.length > 0
      ? columns.map((column) => {
          const index = loaded.columns.indexOf(column);
          if (index === -1) {
            throw new DataError(`unknown column: ${column}`, 'invalid-filter');
          }
          return index;
        })
      : loaded.columns.map((_, index) => index);

    const start = Math.max(0, Number(offset) || 0);
    const size = Math.min(200, Math.max(1, Number(limit) || 100));
    return {
      id,
      columns: indexes.map((index) => loaded.columns[index]),
      total: rows.length,
      offset: start,
      limit: size,
      rows: rows.slice(start, start + size).map((row) => indexes.map((index) => row[index])),
    };
  }

  async function addRow(id, values) {
    const loaded = await load(id);
    const row = rowFromValues(loaded.columns, values);
    await save(id, loaded, loaded.columns, [...loaded.rows, row]);
    return { row, index: loaded.rows.length };
  }

  async function updateRow(id, index, values) {
    const loaded = await load(id);
    const position = Number(index);
    if (!Number.isInteger(position) || position < 0 || position >= loaded.rows.length) {
      throw new DataError('row index is out of range', 'invalid-row');
    }
    const current = loaded.rows[position];
    const patch = Array.isArray(values)
      ? rowFromValues(loaded.columns, values)
      : rowFromValues(
          loaded.columns,
          Object.fromEntries(
            loaded.columns.map((column, columnIndex) => [
              column,
              values?.[column] === undefined ? current[columnIndex] : values[column],
            ]),
          ),
        );
    const next = [...loaded.rows];
    next[position] = patch;
    await save(id, loaded, loaded.columns, next);
    return { index: position, row: patch };
  }

  async function readDeleted(id) {
    const file = path.join(datasetDir(id), 'deleted.csv');
    try {
      const text = (await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
      const table = parseCsv(text, ',');
      return table.slice(1).map((row) => ({
        deletedAt: row[0] ?? '',
        row: JSON.parse(row[1] ?? '[]'),
      }));
    } catch {
      return [];
    }
  }

  async function writeDeleted(id, entries) {
    const file = path.join(datasetDir(id), 'deleted.csv');
    const table = [
      ['deletedAt', 'row'],
      ...entries.map((entry) => [entry.deletedAt, JSON.stringify(entry.row)]),
    ];
    await atomicWrite(file, `\uFEFF${stringifyCsv(table, ',')}`);
  }

  async function deleteRow(id, index) {
    const loaded = await load(id);
    const position = Number(index);
    if (!Number.isInteger(position) || position < 0 || position >= loaded.rows.length) {
      throw new DataError('row index is out of range', 'invalid-row');
    }
    const next = [...loaded.rows];
    const [removed] = next.splice(position, 1);
    const deleted = await readDeleted(id);
    deleted.push({ deletedAt: now().toISOString(), row: removed });
    await writeDeleted(id, deleted);
    await save(id, loaded, loaded.columns, next);
    return { index: position, row: removed };
  }

  async function deletedRows(id) {
    const deleted = await readDeleted(id);
    return {
      id,
      rows: deleted.map((entry, index) => ({
        index,
        deletedAt: entry.deletedAt,
        values: entry.row,
      })),
    };
  }

  async function restoreRow(id, index) {
    const loaded = await load(id);
    const deleted = await readDeleted(id);
    const position = Number(index);
    if (!Number.isInteger(position) || position < 0 || position >= deleted.length) {
      throw new DataError('deleted row index is out of range', 'invalid-row');
    }
    const [entry] = deleted.splice(position, 1);
    await writeDeleted(id, deleted);
    await save(id, loaded, loaded.columns, [...loaded.rows, entry.row]);
    return { row: entry.row };
  }

  async function propose({ dataset, operations, reason = '', agent = 'other' }) {
    const loaded = await load(dataset);
    if (!Array.isArray(operations) || operations.length === 0) {
      throw new DataError('at least one operation is required', 'invalid-proposal');
    }
    for (const operation of operations) {
      if (!['add_row', 'update_row', 'delete_row'].includes(operation?.op)) {
        throw new DataError(`unknown operation: ${operation?.op}`, 'invalid-proposal');
      }
    }
    const id = `${localStamp(now())}-${randomBytes(3).toString('hex')}`;
    const payload = {
      kind: 'data',
      dataset,
      expectedUpdatedAt: loaded.meta.updatedAt ?? null,
      operations,
      reason,
      agent,
      createdAt: now().toISOString(),
    };
    await fsp.mkdir(proposalsRoot, { recursive: true });
    await atomicWrite(path.join(proposalsRoot, `${id}.json`), `${JSON.stringify(payload, null, 2)}\n`);
    return { id, path: `proposals/data/${id}.json` };
  }

  async function listProposals() {
    try {
      const entries = await fsp.readdir(proposalsRoot);
      const proposals = [];
      for (const name of entries) {
        if (!name.endsWith('.json') || name.startsWith('applied-') || name.startsWith('discarded-')) {
          continue;
        }
        try {
          const payload = parseJson(
            await fsp.readFile(path.join(proposalsRoot, name), 'utf8'),
            name,
          );
          proposals.push({
            id: name.replace(/\.json$/, ''),
            dataset: payload.dataset,
            operations: payload.operations?.length ?? 0,
            reason: payload.reason ?? '',
            agent: payload.agent ?? 'other',
            createdAt: payload.createdAt ?? null,
          });
        } catch {
          // Ignore unreadable proposals.
        }
      }
      proposals.sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
      return { proposals };
    } catch {
      return { proposals: [] };
    }
  }

  function proposalPath(id) {
    if (!/^[A-Za-z0-9-]+$/.test(String(id ?? ''))) {
      throw new DataError('invalid proposal id', 'invalid-proposal');
    }
    return path.join(proposalsRoot, `${id}.json`);
  }

  async function applyProposal(id) {
    const file = proposalPath(id);
    let payload;
    try {
      payload = parseJson(await fsp.readFile(file, 'utf8'), `${id}.json`);
    } catch {
      throw new DataError('proposal not found', 'invalid-proposal');
    }

    const loaded = await load(payload.dataset);
    if (payload.expectedUpdatedAt && loaded.meta.updatedAt !== payload.expectedUpdatedAt) {
      throw new DataError(
        'the dataset changed after this proposal was written; review it again',
        'data-conflict',
      );
    }

    const rows = loaded.rows.map((row) => [...row]);
    for (const operation of payload.operations ?? []) {
      if (operation.op === 'add_row') {
        rows.push(rowFromValues(loaded.columns, operation.values));
      } else if (operation.op === 'update_row') {
        const position = Number(operation.index);
        if (!Number.isInteger(position) || position < 0 || position >= rows.length) {
          throw new DataError('proposal row index is out of range', 'invalid-row');
        }
        rows[position] = rowFromValues(loaded.columns, {
          ...Object.fromEntries(loaded.columns.map((column, index) => [column, rows[position][index]])),
          ...(operation.values ?? {}),
        });
      } else if (operation.op === 'delete_row') {
        const position = Number(operation.index);
        if (!Number.isInteger(position) || position < 0 || position >= rows.length) {
          throw new DataError('proposal row index is out of range', 'invalid-row');
        }
        rows.splice(position, 1);
      }
    }

    await save(payload.dataset, loaded, loaded.columns, rows);
    await fsp.rename(file, path.join(proposalsRoot, `applied-${id}.json`));
    return { applied: true, dataset: payload.dataset, rows: rows.length };
  }

  async function discardProposal(id) {
    const file = proposalPath(id);
    try {
      await fsp.rename(file, path.join(proposalsRoot, `discarded-${id}.json`));
    } catch {
      throw new DataError('proposal not found', 'invalid-proposal');
    }
    return { discarded: true };
  }

  return {
    list,
    createFromBuffer,
    createFromPath,
    schema,
    rows,
    query,
    addRow,
    updateRow,
    deleteRow,
    deletedRows,
    restoreRow,
    propose,
    listProposals,
    applyProposal,
    discardProposal,
    root,
  };
}
