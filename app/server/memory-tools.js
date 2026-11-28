import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite, readIfExists } from './atomic.js';
import { parseJson } from './json.js';
import { CANONICAL_DIRS, SKIP_DIRS } from './manifest.js';
import { resolveInside } from './paths.js';
import { assertNoSecrets } from './secrets.js';
import { FileStore } from './write-queue.js';

export class ToolError extends Error {
  constructor(message, code = 'tool-error') {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

const AGENTS = new Set(['opencode', 'cursor', 'antigravity', 'codex', 'claude', 'other']);
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BATCH_PATTERN = /^\d{4}-\d{2}-\d{2}-\d{3}$/;
const ACTIONS = new Set(['append', 'replace_section', 'create', 'skip']);
const MAX_SEARCH_RESULTS = 20;
const MAX_TEXT_LENGTH = 20_000;

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function localTime(date = new Date()) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function listMarkdown(root, dir, output) {
  const absolute = path.join(root, dir);
  if (!fs.existsSync(absolute)) {
    return;
  }
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) {
        continue;
      }
      listMarkdown(root, rel, output);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      output.push(rel);
    }
  }
}

function isCanonicalPath(relativePath) {
  if (!relativePath.endsWith('.md')) {
    return false;
  }
  return CANONICAL_DIRS.some((dir) => relativePath.startsWith(`${dir}/`));
}

/**
 * Memory operations used by both MCP tools and HTTP routes.
 * One instance per process keeps every write in a single queue.
 */
export function createMemoryService({ memoryRoot, logger, now = () => new Date() }) {
  const store = new FileStore(memoryRoot);

  async function readManifest() {
    const raw = await store.readOptional('manifest.json');
    if (!raw) {
      return null;
    }
    try {
      return parseJson(raw, 'manifest.json');
    } catch {
      return null;
    }
  }

  return {
    root: memoryRoot,

    async getIndex() {
      const [agents, index, manifest] = await Promise.all([
        store.readOptional('AGENTS.md'),
        store.readOptional('system/INDEX.md'),
        readManifest(),
      ]);

      if (agents === null) {
        throw new ToolError('AGENTS.md is missing; the memory root is not initialized', 'not-initialized');
      }

      return {
        agents,
        index: index ?? '',
        counts: manifest?.counts ?? null,
        projects: manifest?.projects ?? [],
      };
    },

    async list({ scope, project } = {}) {
      const manifest = await readManifest();
      if (!manifest) {
        throw new ToolError('manifest.json is missing; run build-manifest', 'no-manifest');
      }

      let files = manifest.files;
      if (scope) {
        files = files.filter((file) => file.scope === scope);
      }
      if (project) {
        files = files.filter((file) => file.owner === project);
      }

      return {
        count: files.length,
        files: files.map((file) => ({
          path: file.path,
          title: file.title,
          type: file.type,
          scope: file.scope,
          owner: file.owner,
          updated: file.updated,
        })),
      };
    },

    async read({ path: relativePath }) {
      if (!isCanonicalPath(relativePath)) {
        throw new ToolError(
          'only .md files under system/, departments/ or projects/ can be read',
          'path-not-allowed',
        );
      }

      const content = await store.read(relativePath);
      const stat = await store.stat(relativePath);

      return {
        path: relativePath,
        lines: content.split(/\r?\n/).length,
        updatedAt: stat.mtime.toISOString(),
        content,
      };
    },

    async search({ query, scope, limit = 10 }) {
      const trimmed = String(query ?? '').trim();
      if (trimmed.length < 2) {
        throw new ToolError('query must be at least 2 characters', 'invalid-query');
      }

      const max = Math.min(Math.max(Number(limit) || 10, 1), MAX_SEARCH_RESULTS);
      const paths = [];
      for (const dir of CANONICAL_DIRS) {
        listMarkdown(memoryRoot, dir, paths);
      }

      const needle = trimmed.toLowerCase();
      const results = [];

      for (const rel of paths.sort()) {
        if (scope && !rel.startsWith(`${scope}/`) && !rel.includes(`/${scope}/`)) {
          continue;
        }
        const content = await fsp.readFile(path.join(memoryRoot, rel), 'utf8');
        const lines = content.split(/\r?\n/);
        for (let index = 0; index < lines.length; index += 1) {
          if (!lines[index].toLowerCase().includes(needle)) {
            continue;
          }
          results.push({
            path: rel,
            line: index + 1,
            text: lines[index].trim().slice(0, 240),
          });
          if (results.length >= max) {
            return { query: trimmed, count: results.length, results };
          }
        }
      }

      return { query: trimmed, count: results.length, results };
    },

    async log({ agent, project = 'none', text }) {
      const body = String(text ?? '').trim();
      if (body.length === 0) {
        throw new ToolError('text is required', 'invalid-input');
      }
      if (body.length > MAX_TEXT_LENGTH) {
        throw new ToolError(`text is longer than ${MAX_TEXT_LENGTH} characters`, 'input-too-large');
      }

      assertNoSecrets(body, 'memory_log');

      const label = AGENTS.has(String(agent).toLowerCase()) ? String(agent).toLowerCase() : 'other';
      const slug = String(project ?? 'none').toLowerCase();
      if (slug !== 'none' && !SLUG_PATTERN.test(slug)) {
        throw new ToolError('project must be a lowercase slug like my-project, or none', 'invalid-project');
      }

      const date = now();
      const file = `inbox/${localDate(date)}.md`;
      const bullets = body
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => (line.startsWith('- ') ? line : `- ${line}`))
        .join('\n');

      const entry = `### ${localTime(date)} | ${label} | ${slug}\n${bullets}`;
      await store.appendBlock(file, entry);

      logger?.info(`memory_log: ${label} -> ${file}`);
      return { file, entry };
    },

    async inboxPending() {
      const days = [];
      const processing = [];
      const proposals = [];

      const inboxDir = path.join(memoryRoot, 'inbox');
      if (fs.existsSync(inboxDir)) {
        for (const entry of fs.readdirSync(inboxDir, { withFileTypes: true })) {
          if (entry.isFile() && entry.name.endsWith('.md')) {
            const rel = `inbox/${entry.name}`;
            const content = await fsp.readFile(path.join(memoryRoot, rel), 'utf8');
            days.push({
              file: rel,
              lines: content.split(/\r?\n/).length,
              entries: (content.match(/^### /gm) ?? []).length,
            });
          }
        }
      }

      const processingDir = path.join(inboxDir, 'processing');
      if (fs.existsSync(processingDir)) {
        for (const entry of fs.readdirSync(processingDir, { withFileTypes: true })) {
          if (entry.isFile() && entry.name.endsWith('.md')) {
            processing.push({ file: `inbox/processing/${entry.name}` });
          }
        }
      }

      const proposalsDir = path.join(memoryRoot, 'proposals');
      if (fs.existsSync(proposalsDir)) {
        for (const entry of fs.readdirSync(proposalsDir, { withFileTypes: true })) {
          if (entry.isFile() && entry.name.endsWith('.json')) {
            proposals.push({ file: `proposals/${entry.name}` });
          }
        }
      }

      return {
        pendingDays: days.sort((a, b) => a.file.localeCompare(b.file)),
        processing: processing.sort((a, b) => a.file.localeCompare(b.file)),
        proposals: proposals.sort((a, b) => a.file.localeCompare(b.file)),
      };
    },

    async readProcessing({ file }) {
      const allowed = /^inbox\/processing\/[0-9A-Za-z._-]+\.md$/;
      if (!allowed.test(file)) {
        throw new ToolError('file must be a batch under inbox/processing/', 'path-not-allowed');
      }
      return { file, content: await store.read(file) };
    },

    async propose({ batch, changes }) {
      if (!Array.isArray(changes) || changes.length === 0) {
        throw new ToolError('changes must be a non-empty array', 'invalid-input');
      }

      const validated = changes.map((change, index) => {
        const label = `changes[${index}]`;
        if (!change || typeof change !== 'object') {
          throw new ToolError(`${label} must be an object`, 'invalid-change');
        }
        if (!ACTIONS.has(change.action)) {
          throw new ToolError(`${label}.action must be one of ${[...ACTIONS].join(', ')}`, 'invalid-change');
        }
        if (typeof change.target !== 'string' || !isCanonicalPath(change.target)) {
          throw new ToolError(`${label}.target must be a .md file under a canonical folder`, 'invalid-change');
        }
        resolveInside(memoryRoot, change.target);

        const content = String(change.content ?? '');
        if (change.action !== 'skip' && content.trim().length === 0) {
          throw new ToolError(`${label}.content is required for action ${change.action}`, 'invalid-change');
        }
        if (content.length > MAX_TEXT_LENGTH) {
          throw new ToolError(`${label}.content is too large`, 'input-too-large');
        }
        assertNoSecrets(content, `${label}.content`);

        const sources = Array.isArray(change.sources) ? change.sources.map(String) : [];

        let conflict = null;
        if (change.conflict && typeof change.conflict === 'object') {
          conflict = {
            existing: String(change.conflict.existing ?? ''),
            incoming: String(change.conflict.incoming ?? ''),
            options: ['accept_new', 'keep_existing', 'both'],
          };
        }

        return {
          action: change.action,
          target: change.target,
          anchor: typeof change.anchor === 'string' ? change.anchor : null,
          content,
          reason: String(change.reason ?? ''),
          sources,
          conflict,
        };
      });

      let batchId = batch;
      if (batchId === undefined || batchId === null || batchId === '') {
        const date = localDate(now());
        const prefix = `${date}-`;
        const existing = fs.existsSync(path.join(memoryRoot, 'proposals'))
          ? fs
              .readdirSync(path.join(memoryRoot, 'proposals'))
              .filter((name) => name.startsWith(prefix) && name.endsWith('.json')).length
          : 0;
        batchId = `${prefix}${String(existing + 1).padStart(3, '0')}`;
      }

      if (!BATCH_PATTERN.test(batchId)) {
        throw new ToolError('batch must look like YYYY-MM-DD-NNN', 'invalid-batch');
      }

      const rel = `proposals/${batchId}.json`;
      const target = resolveInside(memoryRoot, rel);
      if (fs.existsSync(target)) {
        throw new ToolError(`proposal ${batchId} already exists`, 'proposal-exists');
      }

      const payload = {
        batch: batchId,
        createdAt: now().toISOString(),
        status: 'pending',
        changes: validated,
      };

      await atomicWrite(target, `${JSON.stringify(payload, null, 2)}\n`);
      logger?.info(`memory_propose: ${rel} (${validated.length} changes)`);

      return { file: rel, batch: batchId, changes: validated.length };
    },

    async graphSummary({ project }) {
      const slug = String(project ?? '');
      if (!SLUG_PATTERN.test(slug)) {
        throw new ToolError('project must be a lowercase slug', 'invalid-project');
      }

      const base = `projects/${slug}/graphify`;
      const meta = await readIfExists(path.join(memoryRoot, base, 'meta.json'));
      const report = await readIfExists(path.join(memoryRoot, base, 'GRAPH_REPORT.md'));

      if (!meta && !report) {
        throw new ToolError(
          `no graphify snapshot for ${slug}; run graphify update in the project`,
          'no-snapshot',
        );
      }

      return {
        project: slug,
        meta: meta ? parseJson(meta, 'meta.json') : null,
        report: report ? report.slice(0, 6000) : null,
      };
    },
  };
}
