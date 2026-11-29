import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './atomic.js';
import { parseFrontmatter } from './manifest.js';
import { setFrontmatterFields } from './markdown.js';
import { resolveInside } from './paths.js';

const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;
const RESERVED = new Set(['_template', '_archived', '_trash']);

export class ProjectError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ProjectError';
    this.code = code;
  }
}

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function validateSlug(slug) {
  if (!SLUG.test(slug)) {
    throw new ProjectError('invalid-slug', 'slug must be 2-41 characters: lowercase letters, numbers, dashes');
  }
  if (RESERVED.has(slug)) {
    throw new ProjectError('reserved-slug', `"${slug}" is reserved`);
  }
}

function readIndex(baseDir, slug) {
  const file = path.join(baseDir, slug, 'index.md');
  if (!fs.existsSync(file)) {
    return null;
  }
  const text = fs.readFileSync(file, 'utf8');
  const { data } = parseFrontmatter(text);
  return { file, text, data };
}

function toList(value) {
  if (Array.isArray(value)) {
    return value.filter(Boolean);
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.split(',').map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

/**
 * Project storage. Memory lives in the repo; the code path is machine-specific
 * and passed in by the caller (config.projectPaths).
 */
export function createProjectsService({ memoryRoot, templateDir, now = () => new Date() }) {
  const root = path.join(memoryRoot, 'projects');
  const archiveRoot = path.join(root, '_archived');

  async function copyTemplate(slug) {
    const target = resolveInside(root, slug);
    const template = templateDir ?? path.join(memoryRoot, 'projects', '_template');
    if (!fs.existsSync(template)) {
      await fsp.mkdir(target, { recursive: true });
      return;
    }
    await fsp.cp(template, target, { recursive: true });
    await fsp.rm(path.join(target, 'graphify', 'meta.json'), { force: true });
  }

  function summarize(slug, baseDir, codePaths) {
    const index = readIndex(baseDir, slug);
    if (!index) {
      return null;
    }
    return {
      slug,
      name: index.data.name || slug,
      goal: index.data.goal || '',
      status: index.data.status || 'active',
      departments: toList(index.data.departments),
      codePath: codePaths?.[slug] ?? null,
      updated: index.data.updated || null,
      archivedFrom: index.data.archivedFrom || '',
    };
  }

  function slugs(baseDir) {
    if (!fs.existsSync(baseDir)) {
      return [];
    }
    return fs
      .readdirSync(baseDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
      .map((entry) => entry.name)
      .sort();
  }

  return {
    async list({ codePaths = {} } = {}) {
      const active = slugs(root).map((slug) => summarize(slug, root, codePaths)).filter(Boolean);
      const archived = slugs(archiveRoot)
        .map((slug) => summarize(slug, archiveRoot, codePaths))
        .filter(Boolean);
      return { active, archived };
    },

    async create({ slug, name, goal, departments = [] }, { codePaths } = {}) {
      validateSlug(slug);
      if (!name || String(name).trim().length === 0) {
        throw new ProjectError('invalid-input', 'name is required');
      }
      if (fs.existsSync(path.join(root, slug)) || fs.existsSync(path.join(archiveRoot, slug))) {
        throw new ProjectError('slug-exists', `project "${slug}" already exists`);
      }

      await copyTemplate(slug);

      const indexFile = path.join(root, slug, 'index.md');
      const date = localDate(now());
      const base = fs.existsSync(indexFile)
        ? fs.readFileSync(indexFile, 'utf8')
        : '# Project\n';
      const updated = setFrontmatterFields(base, {
        type: 'index',
        scope: 'project',
        owner: slug,
        name: String(name).trim(),
        goal: String(goal ?? '').trim(),
        status: 'active',
        departments: toList(departments),
        archivedFrom: '',
        created: date,
        updated: date,
      });
      await atomicWrite(indexFile, updated);

      return {
        created: slug,
        file: `projects/${slug}/index.md`,
        codePath: codePaths?.[slug] ?? null,
      };
    },

    async update(slug, { name, goal, status, departments }) {
      const index = readIndex(root, slug);
      if (!index) {
        throw new ProjectError('not-found', `project "${slug}" not found`);
      }
      if (status !== undefined && !['active', 'paused'].includes(status)) {
        throw new ProjectError('invalid-status', 'status must be active or paused');
      }

      const updates = { updated: localDate(now()) };
      if (name !== undefined) updates.name = String(name).trim();
      if (goal !== undefined) updates.goal = String(goal).trim();
      if (status !== undefined) updates.status = status;
      if (departments !== undefined) updates.departments = toList(departments);

      await atomicWrite(index.file, setFrontmatterFields(index.text, updates));
      return { updated: slug };
    },

    async archive(slug) {
      const from = path.join(root, slug);
      const to = path.join(archiveRoot, slug);
      if (!fs.existsSync(from)) {
        throw new ProjectError('not-found', `project "${slug}" not found`);
      }
      if (fs.existsSync(to)) {
        throw new ProjectError('archive-exists', `an archived project "${slug}" already exists`);
      }

      await fsp.mkdir(archiveRoot, { recursive: true });
      await fsp.rename(from, to);

      const indexFile = path.join(to, 'index.md');
      if (fs.existsSync(indexFile)) {
        const text = fs.readFileSync(indexFile, 'utf8');
        await atomicWrite(
          indexFile,
          setFrontmatterFields(text, {
            status: 'archived',
            archivedFrom: `projects/${slug}`,
            updated: localDate(now()),
          }),
        );
      }

      return { archived: slug };
    },

    async restore(slug) {
      const from = path.join(archiveRoot, slug);
      const to = path.join(root, slug);
      if (!fs.existsSync(from)) {
        throw new ProjectError('not-found', `archived project "${slug}" not found`);
      }
      if (fs.existsSync(to)) {
        throw new ProjectError('target-exists', `project "${slug}" is already active`);
      }

      await fsp.rename(from, to);
      const indexFile = path.join(to, 'index.md');
      if (fs.existsSync(indexFile)) {
        const text = fs.readFileSync(indexFile, 'utf8');
        await atomicWrite(
          indexFile,
          setFrontmatterFields(text, {
            status: 'active',
            archivedFrom: '',
            updated: localDate(now()),
          }),
        );
      }

      return { restored: slug };
    },
  };
}
