import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './atomic.js';
import { parseFrontmatter } from './manifest.js';
import { setFrontmatterFields } from './markdown.js';
import { resolveInside } from './paths.js';
import { normaliseColor } from './palette.js';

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

  /**
   * card.md is the small, cheap summary an agent reads before opening the rest
   * of a project (plan 1.9). It is generated, never hand edited.
   */
  async function writeCard({ slug, name, goal, departments, repo, requirements }) {
    const date = localDate(now());
    const list = toList(departments);
    const needs = toList(requirements);
    const body = `---
type: card
scope: project
owner: ${slug}
status: active
updated: ${date}
depends_on: []
tags: []
---

# ${String(name ?? slug).trim() || slug}

- Goal: ${String(goal ?? '').trim() || 'not set yet'}
- Departments: ${list.length > 0 ? list.join(', ') : 'not set yet'}
- Repository: ${String(repo ?? '').trim() || 'not set yet'}
- Requirements: ${needs.length > 0 ? needs.join(', ') : 'not set yet'}
- Open work and decisions: see \`tasks.md\` and \`decisions.md\`; open them only when needed.

Read this card first. The code path lives on the local machine, never here.
`;
    await atomicWrite(path.join(root, slug, 'card.md'), body);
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
      color: normaliseColor(index.data.color),
      repo: String(index.data.repo ?? ''),
      requirements: toList(index.data.requirements),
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
    async list({ codePaths = {} } = {}) {      const active = slugs(root).map((slug) => summarize(slug, root, codePaths)).filter(Boolean);
      const archived = slugs(archiveRoot)
        .map((slug) => summarize(slug, archiveRoot, codePaths))
        .filter(Boolean);
      return { active, archived };
    },

    async create({ slug, name, goal, departments = [], color, repo, requirements }, { codePaths } = {}) {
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
      const titled = base.replace(/^# .+$/m, () => `# ${String(name).trim()}`);
      const withGoal = String(goal ?? '').trim()
        ? titled.replace(
            /^One sentence: what this project is for\.$/m,
            () => String(goal).trim(),
          )
        : titled;
      const departmentList = toList(departments);
      const updated = setFrontmatterFields(withGoal, {
        type: 'index',
        scope: 'project',
        owner: slug,
        name: String(name).trim(),
        goal: String(goal ?? '').trim(),
        status: 'active',
        departments: departmentList,
        department: departmentList[0] ?? '',
        also: departmentList.slice(1),
        color: normaliseColor(color),
        repo: String(repo ?? '').trim(),
        requirements: toList(requirements),
        archivedFrom: '',
        created: date,
        updated: date,
      });
      await atomicWrite(indexFile, updated);
      await writeCard({ slug, name, goal, departments, repo, requirements });

      // Keep the rest of the template usable: they must belong to this slug
      // and carry the creation date instead of the template placeholders.
      for (const name of ['decisions.md', 'bugs.md', 'tasks.md']) {
        const file = path.join(root, slug, name);
        if (!fs.existsSync(file)) {
          continue;
        }
        const text = fs.readFileSync(file, 'utf8');
        await atomicWrite(file, setFrontmatterFields(text, { owner: slug, updated: date }));
      }

      return {
        created: slug,
        file: `projects/${slug}/index.md`,
        codePath: codePaths?.[slug] ?? null,
      };
    },

    async update(slug, { name, goal, status, departments, color, repo, requirements }) {
      validateSlug(slug);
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
      if (departments !== undefined) {
        const list = toList(departments);
        updates.departments = list;
        updates.department = list[0] ?? '';
        updates.also = list.slice(1);
      }
      if (color !== undefined) updates.color = normaliseColor(color);
      if (repo !== undefined) updates.repo = String(repo).trim();
      if (requirements !== undefined) updates.requirements = toList(requirements);

      await atomicWrite(index.file, setFrontmatterFields(index.text, updates));
      await writeCard({
        slug,
        name: updates.name ?? index.data.name ?? slug,
        goal: updates.goal ?? index.data.goal ?? '',
        departments: updates.departments ?? index.data.departments ?? [],
        repo: updates.repo ?? index.data.repo ?? '',
        requirements: updates.requirements ?? index.data.requirements ?? [],
      });
      return { updated: slug };
    },

    async archive(slug) {
      validateSlug(slug);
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
      validateSlug(slug);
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
