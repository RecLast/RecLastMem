import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite, readIfExists } from '../atomic.js';
import { writeManifest } from '../manifest.js';
import { createMemoryService } from '../memory-tools.js';
import { runHealthCheck } from '../health.js';
import { PathViolationError, resolveInside } from '../paths.js';
import { buildTree, localDate } from './context.js';

/** Tree, file editing, search and inbox access. Read only unless explicitly saved. */
export function registerMemoryRoutes(app, c) {
  const { guard, memoryRoot, logger, engine } = c;

  app.get(
    '/api/tree',
    guard(async () => ({ root: memoryRoot, entries: buildTree(memoryRoot, memoryRoot) })),
  );

  app.get(
    '/api/file',
    guard(async (request, reply) => {
      const rel = String(request.query?.path ?? '');
      const absolute = resolveInside(memoryRoot, rel);
      if (!fs.existsSync(absolute)) {
        return reply.code(404).send({ error: 'not-found', message: 'file no longer exists' });
      }
      const stat = await fsp.stat(absolute);
      if (stat.isDirectory()) {
        throw new PathViolationError('path is a directory');
      }
      return {
        path: rel,
        mtimeMs: stat.mtimeMs,
        content: await fsp.readFile(absolute, 'utf8'),
      };
    }),
  );

  app.put(
    '/api/file',
    guard(async (request) => {
      const { path: rel, content, mtimeMs } = request.body ?? {};
      if (typeof rel !== 'string' || typeof content !== 'string') {
        return { error: 'invalid-body', message: 'path and content are required' };
      }
      const absolute = resolveInside(memoryRoot, rel);
      if (!rel.endsWith('.md') && !rel.endsWith('.json')) {
        throw new PathViolationError('only .md and .json files can be saved');
      }

      if (fs.existsSync(absolute) && typeof mtimeMs === 'number') {
        const stat = await fsp.stat(absolute);
        if (Math.abs(stat.mtimeMs - mtimeMs) > 1) {
          return {
            conflict: true,
            mtimeMs: stat.mtimeMs,
            content: await fsp.readFile(absolute, 'utf8'),
            message: 'file changed on disk since it was loaded',
          };
        }
      }

      await atomicWrite(absolute, content);
      const stat = await fsp.stat(absolute);
      await writeManifest(memoryRoot);
      return { saved: true, path: rel, mtimeMs: stat.mtimeMs };
    }),
  );

  app.get(
    '/api/search',
    guard(async (request) => {
      const query = String(request.query?.q ?? '');
      if (query.trim().length < 2) {
        return { query, count: 0, results: [] };
      }
      const service = createMemoryService({ memoryRoot, logger });
      return service.search({ query, limit: 20 });
    }),
  );

  app.get(
    '/api/inbox/today',
    guard(async () => {
      const rel = `inbox/${localDate()}.md`;
      const content = (await readIfExists(path.join(memoryRoot, rel))) ?? '';
      return { path: rel, content };
    }),
  );

  app.get(
    '/api/inbox/pending',
    guard(async () => engine().status()),
  );

  app.post(
    '/api/health/checkup',
    guard(async () => runHealthCheck(memoryRoot)),
  );

  // Estimated context an agent loads at session start (plan 1.9).
  app.get(
    '/api/memory/load',
    guard(async () => {
      const readText = async (relative) =>
        (await readIfExists(path.join(memoryRoot, relative))) ?? '';
      const index = await readText('system/INDEX.md');
      const rules = await readText('system/rules.md');
      const cards = [];
      const projectsDir = path.join(memoryRoot, 'projects');
      if (fs.existsSync(projectsDir)) {
        for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith('_')) {
            continue;
          }
          const card = await readText(`projects/${entry.name}/card.md`);
          if (card) {
            cards.push({ slug: entry.name, chars: card.length });
          }
        }
      }
      const tokens = (chars) => Math.ceil(chars / 4);
      const smallest = cards.length > 0 ? Math.min(...cards.map((card) => card.chars)) : 0;
      return {
        indexTokens: tokens(index.length),
        rulesTokens: tokens(rules.length),
        cards: cards.map((card) => ({ slug: card.slug, tokens: tokens(card.chars) })),
        sessionTokens: tokens(index.length + rules.length + smallest),
      };
    }),
  );
}
