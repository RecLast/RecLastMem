import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './atomic.js';
import { parseFrontmatter } from './manifest.js';
import { setFrontmatterFields, yamlValue } from './markdown.js';
import { resolveInside } from './paths.js';
import { normaliseColor } from './palette.js';

export const RESERVED_DEPARTMENT_IDS = new Set([
  'system',
  'projects',
  'departments',
  'inbox',
  'proposals',
  '_archived',
  '_template',
]);

const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;

export class DepartmentError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DepartmentError';
    this.code = code;
  }
}

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function validateId(id) {
  if (!SLUG.test(id)) {
    throw new DepartmentError('invalid-id', 'id must be 2-41 characters: lowercase letters, numbers, dashes');
  }
  if (RESERVED_DEPARTMENT_IDS.has(id)) {
    throw new DepartmentError('reserved-id', `"${id}" is reserved`);
  }
}

function template({ id, name, description, whenToUse, color, date }) {
  return `---
type: rules
scope: department
owner: ${id}
name: ${yamlValue(name)}
description: ${yamlValue(description)}
whenToUse: ${yamlValue(whenToUse)}
color: ${normaliseColor(color)}
status: active
archivedFrom: ""
updated: ${date}
depends_on: []
tags: []
---

# ${name}

## Principles
- 

## Workflow
1. 

## Review checklist
- [ ] 
`;
}

function readBase(file) {
  if (!fs.existsSync(file)) {
    return null;
  }
  const text = fs.readFileSync(file, 'utf8');
  const { data, body } = parseFrontmatter(text);
  return { text, data, body };
}

function summarize(id, base, archived) {
  return {
    id,
    name: base.data.name || id,
    description: base.data.description || '',
    whenToUse: base.data.whenToUse || '',
    color: normaliseColor(base.data.color),
    status: archived ? 'archived' : base.data.status || 'active',
    archivedFrom: base.data.archivedFrom || '',
    updated: base.data.updated || null,
  };
}

/**
 * Department storage. "Delete" is archive: nothing is removed from disk.
 * A department used by a project is reported before archiving.
 */
export function createDepartmentsService({ memoryRoot, now = () => new Date() }) {
  const root = path.join(memoryRoot, 'departments');
  const archiveRoot = path.join(root, '_archived');

  function activeIds() {
    if (!fs.existsSync(root)) {
      return [];
    }
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
      .map((entry) => entry.name)
      .sort();
  }

  function archivedIds() {
    if (!fs.existsSync(archiveRoot)) {
      return [];
    }
    return fs
      .readdirSync(archiveRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  }

  /** Active projects that reference this department in their index.md. */
  function references(id) {
    const projectsDir = path.join(memoryRoot, 'projects');
    if (!fs.existsSync(projectsDir)) {
      return [];
    }
    const hits = [];
    for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('_')) {
        continue;
      }
      const index = path.join(projectsDir, entry.name, 'index.md');
      if (!fs.existsSync(index)) {
        continue;
      }
      const { data } = parseFrontmatter(fs.readFileSync(index, 'utf8'));
      const list = Array.isArray(data.departments)
        ? data.departments
        : typeof data.departments === 'string' && data.departments.length > 0
          ? [data.departments]
          : [];
      if (list.includes(id)) {
        hits.push({ slug: entry.name, name: data.name || entry.name });
      }
    }
    return hits;
  }

  return {
    async list() {
      const active = activeIds().map((id) => {
        const base = readBase(path.join(root, id, '_base.md'));
        return base ? summarize(id, base, false) : null;
      });
      const archived = archivedIds().map((id) => {
        const base = readBase(path.join(archiveRoot, id, '_base.md'));
        return base ? summarize(id, base, true) : null;
      });

      return {
        active: active.filter(Boolean),
        archived: archived.filter(Boolean),
      };
    },

    async create({ id, name, description, whenToUse, color }) {
      validateId(id);
      if (!name || String(name).trim().length === 0) {
        throw new DepartmentError('invalid-input', 'name is required');
      }
      if (fs.existsSync(path.join(root, id)) || fs.existsSync(path.join(archiveRoot, id))) {
        throw new DepartmentError('id-exists', `department "${id}" already exists`);
      }

      const target = resolveInside(root, `${id}/_base.md`);
      await atomicWrite(
        target,
        template({
          id,
          name: String(name).trim(),
          description: String(description ?? '').trim(),
          whenToUse: String(whenToUse ?? '').trim(),
          color,
          date: localDate(now()),
        }),
      );

      return { created: id, file: `departments/${id}/_base.md` };
    },

    async update(id, { name, description, whenToUse, color }) {
      validateId(id);
      const file = path.join(root, id, '_base.md');
      if (!fs.existsSync(file)) {
        throw new DepartmentError('not-found', `department "${id}" not found`);
      }

      const updates = { updated: localDate(now()) };
      if (name !== undefined) updates.name = String(name).trim();
      if (description !== undefined) updates.description = String(description).trim();
      if (whenToUse !== undefined) updates.whenToUse = String(whenToUse).trim();
      if (color !== undefined) updates.color = normaliseColor(color);

      const text = fs.readFileSync(file, 'utf8');
      await atomicWrite(file, setFrontmatterFields(text, updates));
      return { updated: id };
    },

    async archive(id) {
      validateId(id);
      const from = path.join(root, id);
      const to = path.join(archiveRoot, id);
      if (!fs.existsSync(from)) {
        throw new DepartmentError('not-found', `department "${id}" not found`);
      }
      if (fs.existsSync(to)) {
        throw new DepartmentError('archive-exists', `an archived department "${id}" already exists`);
      }

      await fsp.mkdir(archiveRoot, { recursive: true });
      await fsp.rename(from, to);

      const file = path.join(to, '_base.md');
      if (fs.existsSync(file)) {
        const text = fs.readFileSync(file, 'utf8');
        await atomicWrite(
          file,
          setFrontmatterFields(text, {
            status: 'archived',
            archivedFrom: `departments/${id}`,
            updated: localDate(now()),
          }),
        );
      }

      return { archived: id, references: references(id) };
    },

    async restore(id) {
      validateId(id);
      const from = path.join(archiveRoot, id);
      const to = path.join(root, id);
      if (!fs.existsSync(from)) {
        throw new DepartmentError('not-found', `archived department "${id}" not found`);
      }
      if (fs.existsSync(to)) {
        throw new DepartmentError('target-exists', `department "${id}" is already active`);
      }

      await fsp.rename(from, to);
      const file = path.join(to, '_base.md');
      if (fs.existsSync(file)) {
        const text = fs.readFileSync(file, 'utf8');
        await atomicWrite(
          file,
          setFrontmatterFields(text, {
            status: 'active',
            archivedFrom: '',
            updated: localDate(now()),
          }),
        );
      }

      return { restored: id };
    },

    references,
  };
}
