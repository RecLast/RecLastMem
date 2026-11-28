import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite, readIfExists } from './atomic.js';
import { createDistillEngine, DistillError } from './distill.js';
import { GitError, createGit } from './git.js';
import { createGraphify, GraphifyError } from './graphify.js';
import { runHealthCheck } from './health.js';
import { writeManifest } from './manifest.js';
import { createMemoryService } from './memory-tools.js';
import { PathViolationError, isInside, resolveInside, toPosix } from './paths.js';
import { SecretDetectedError } from './secrets.js';

const TREE_SKIP = new Set(['.git', 'node_modules', '.obsidian', 'dist', 'logs']);

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildTree(absoluteDir, root, relative = '') {
  const entries = [];
  for (const entry of fs.readdirSync(absoluteDir, { withFileTypes: true })) {
    if (TREE_SKIP.has(entry.name)) {
      continue;
    }
    // Hide template and trash folders, but keep files such as _base.md.
    if (entry.isDirectory() && entry.name.startsWith('_')) {
      continue;
    }
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (TREE_SKIP.has(entry.name)) {
        continue;
      }
      entries.push({
        name: entry.name,
        path: rel,
        type: 'dir',
        children: buildTree(path.join(absoluteDir, entry.name), root, rel),
      });
    } else if (entry.name.endsWith('.md') || entry.name === 'manifest.json') {
      entries.push({ name: entry.name, path: rel, type: 'file' });
    }
  }

  return entries.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === 'dir' ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
}

async function copyDir(source, target) {
  await fsp.mkdir(target, { recursive: true });
  for (const entry of await fsp.readdir(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      await copyDir(from, to);
    } else if (entry.isFile()) {
      await fsp.copyFile(from, to);
    }
  }
}

export function registerApiRoutes(app, ctx) {
  const { memoryRoot, dirs, state, logger, version } = ctx;

  const guard = (handler) => async (request, reply) => {
    try {
      return await handler(request, reply);
    } catch (error) {
      if (error instanceof PathViolationError) {
        return reply.code(400).send({ error: 'invalid-path', message: error.message });
      }
      if (error instanceof SecretDetectedError) {
        return reply.code(422).send({ error: 'secret-detected', message: error.message });
      }
      if (
        error instanceof DistillError ||
        error instanceof GitError ||
        error instanceof GraphifyError
      ) {
        return reply.code(400).send({ error: error.code, message: error.message });
      }
      logger?.error(`api ${request.method} ${request.url}: ${error.stack || error.message}`);
      return reply.code(500).send({ error: 'internal-error', message: 'internal error' });
    }
  };

  const engine = () => createDistillEngine({ memoryRoot, settings: state.settings, logger });
  const git = () => createGit({ memoryRoot, settings: state.settings, logger });
  const graphify = () => createGraphify({ memoryRoot, settings: state.settings, logger });

  // Token check for every mutating request. MCP has its own route and stays open.
  app.addHook('preHandler', async (request, reply) => {
    if (!request.url.startsWith('/api')) {
      return;
    }
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') {
      return;
    }
    if (request.headers['x-reclastmem-token'] !== state.config.apiToken) {
      return reply.code(401).send({ error: 'unauthorized', message: 'missing or invalid token' });
    }
  });

  app.get(
    '/api/tree',
    guard(async () => ({ root: memoryRoot, entries: buildTree(memoryRoot, memoryRoot) })),
  );

  app.get(
    '/api/file',
    guard(async (request) => {
      const rel = String(request.query?.path ?? '');
      const absolute = resolveInside(memoryRoot, rel);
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
    '/api/distill/start',
    guard(async () => {
      const result = await engine().start();
      return {
        ...result,
        prompt:
          'Distill the pending RecLastMem batches. Call memory_inbox_pending, read each batch ' +
          'with memory_read_batch, follow system/distill-protocol.md, then save proposals with ' +
          'memory_propose. Never write to system/, departments/ or projects/ directly.',
      };
    }),
  );

  app.get(
    '/api/distill/:batch',
    guard(async (request) => {
      const batch = request.params.batch;
      const engineInstance = engine();
      const [batchData, status] = await Promise.all([
        engineInstance.readBatch({ batch }),
        engineInstance.status(),
      ]);

      let proposal = null;
      try {
        proposal = await engineInstance.readProposal({ batch });
      } catch {
        proposal = null;
      }

      const info = status.batches.find((item) => item.batch === batch) ?? null;
      return { batch, ...batchData, proposal, status: info };
    }),
  );

  app.post(
    '/api/distill/:batch/apply',
    guard(async (request) => {
      const decisions = request.body?.decisions ?? {};
      return engine().apply({ batch: request.params.batch, decisions });
    }),
  );

  app.post(
    '/api/proposals/:batch/resolve',
    guard(async (request) => {
      const decisions = request.body?.decisions ?? {};
      return engine().apply({ batch: request.params.batch, decisions });
    }),
  );

  app.post(
    '/api/distill/:batch/cancel',
    guard(async (request) => engine().cancel({ batch: request.params.batch })),
  );

  app.get('/api/settings', guard(async () => ({ settings: state.settings })));

  app.put(
    '/api/settings',
    guard(async (request) => {
      const next = request.body?.settings;
      if (!next || typeof next !== 'object') {
        return { error: 'invalid-body', message: 'settings object is required' };
      }
      await atomicWrite(
        path.join(memoryRoot, 'system', 'settings.json'),
        `${JSON.stringify(next, null, 2)}\n`,
      );
      state.settings = next;
      logger?.info('settings updated');
      return { saved: true, settings: state.settings };
    }),
  );

  app.get(
    '/api/machine-config',
    guard(async () => {
      const { apiToken: _token, ...safe } = state.config;
      return { config: safe, file: dirs.configFile };
    }),
  );

  app.put(
    '/api/machine-config',
    guard(async (request) => {
      const patch = request.body?.config ?? {};
      const next = { ...state.config, ...patch, host: '127.0.0.1' };
      if (patch.port !== undefined) {
        const port = Number(patch.port);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) {
          return { error: 'invalid-port', message: 'port must be between 1024 and 65535' };
        }
        next.port = port;
      }
      if (patch.memoryRoot !== undefined) {
        next.memoryRoot = path.resolve(String(patch.memoryRoot));
      }

      await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
      state.config = next;
      return {
        saved: true,
        restartRequired: patch.port !== undefined || patch.memoryRoot !== undefined,
      };
    }),
  );

  app.get(
    '/api/secrets',
    guard(async () => ({ names: await state.credentials.list() })),
  );

  app.put(
    '/api/secrets',
    guard(async (request) => {
      const { name, value } = request.body ?? {};
      if (!name || !value) {
        return { error: 'invalid-body', message: 'name and value are required' };
      }
      await state.credentials.set(String(name), String(value));
      return { saved: true, name };
    }),
  );

  app.delete(
    '/api/secrets/:name',
    guard(async (request) => ({
      removed: await state.credentials.remove(String(request.params.name)),
    })),
  );

  app.get(
    '/api/git/status',
    guard(async () => git().status()),
  );

  app.get(
    '/api/git/diff',
    guard(async () => git().diff()),
  );

  app.post(
    '/api/git/push',
    guard(async () => git().push()),
  );

  app.post(
    '/api/git/commit',
    guard(async (request) => git().commit({ message: request.body?.message })),
  );

  app.post(
    '/api/health/checkup',
    guard(async () => runHealthCheck(memoryRoot)),
  );

  app.get(
    '/api/graphify/status',
    guard(async () => graphify().status()),
  );

  app.post(
    '/api/graphify/update',
    guard(async (request) => graphify().update({ slug: String(request.body?.slug ?? '') })),
  );

  app.post(
    '/api/graphify/restore',
    guard(async (request) => graphify().restore({ slug: String(request.body?.slug ?? '') })),
  );

  app.post(
    '/api/memory/relocate',
    guard(async (request) => {
      const raw = String(request.body?.target ?? '').trim();
      const mode = request.body?.mode === 'adopt' ? 'adopt' : 'move';
      if (raw.length === 0) {
        return { error: 'invalid-target', message: 'a folder path is required' };
      }

      const target = path.resolve(raw);
      const current = path.resolve(memoryRoot);

      if (target.toLowerCase() === current.toLowerCase()) {
        return { error: 'same-path', message: 'the memory is already in this folder' };
      }
      if (isInside(current, target)) {
        throw new PathViolationError('the target cannot be inside the current memory folder');
      }
      if (isInside(target, current)) {
        throw new PathViolationError('the target cannot contain the current memory folder');
      }

      const exists = fs.existsSync(target);

      if (mode === 'adopt') {
        if (!exists || !fs.existsSync(path.join(target, 'AGENTS.md'))) {
          return {
            error: 'not-a-memory-folder',
            message: 'that folder does not contain a RecLastMem memory (AGENTS.md missing)',
          };
        }
      } else {
        if (exists && (await fsp.readdir(target)).length > 0) {
          return { error: 'target-not-empty', message: 'choose an empty or new folder' };
        }
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.cp(current, target, { recursive: true });

        if (!fs.existsSync(path.join(target, 'AGENTS.md'))) {
          return { error: 'copy-failed', message: 'the memory could not be copied' };
        }

        try {
          await fsp.rm(current, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch (error) {
          const next = { ...state.config, memoryRoot: target };
          await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
          state.config = next;
          return {
            copied: true,
            moved: false,
            target,
            restartRequired: true,
            warning: `copied, but the old folder could not be removed: ${error.message}`,
          };
        }
      }

      const next = { ...state.config, memoryRoot: target };
      await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
      state.config = next;
      logger?.info(`memory relocated to ${target} (${mode})`);

      return {
        moved: mode === 'move',
        adopted: mode === 'adopt',
        target,
        restartRequired: true,
      };
    }),
  );

  app.post(
    '/api/service/restart',
    guard(async () => {
      if (typeof state.restart !== 'function') {
        return { restarting: false, message: 'restart is not available' };
      }
      setTimeout(() => {
        state.restart().catch(() => {});
      }, 300);
      return { restarting: true };
    }),
  );

  app.post(
    '/api/system/open',
    guard(async (request) => {
      const target = request.body?.target === 'config' ? dirs.configDir : memoryRoot;
      execFile('explorer.exe', [target], { windowsHide: true }, () => {});
      return { opened: target };
    }),
  );

  app.get(
    '/api/routines',
    guard(async () => ({
      routines: state.settings?.routines ?? {},
      history: state.scheduler ? await state.scheduler.history() : null,
    })),
  );

  app.put(
    '/api/routines',
    guard(async (request) => {
      const routines = request.body?.routines;
      if (!routines || typeof routines !== 'object') {
        return { error: 'invalid-body', message: 'routines object is required' };
      }
      const next = { ...state.settings, routines };
      await atomicWrite(
        path.join(memoryRoot, 'system', 'settings.json'),
        `${JSON.stringify(next, null, 2)}\n`,
      );
      state.settings = next;
      state.scheduler?.reconfigure?.(state.settings);
      return { saved: true, routines };
    }),
  );

  app.post(
    '/api/reset/:mode',
    guard(async (request) => {
      const mode = request.params.mode;
      const { confirm, force } = request.body ?? {};
      if (mode !== 'system' && mode !== 'full') {
        return { error: 'invalid-mode', message: 'mode must be system or full' };
      }
      if (confirm !== (mode === 'full' ? 'RESET ALL' : 'RESET')) {
        return {
          error: 'confirmation-required',
          message: `type ${mode === 'full' ? 'RESET ALL' : 'RESET'} to confirm`,
        };
      }

      const remote = await git().remoteSummary();
      if (remote.differs && force !== true) {
        return {
          error: 'remote-differs',
          message: 'the remote backup has a different history; review it and retry with force',
          remote,
        };
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backup = path.join(dirs.backupsDir, `${mode}-${stamp}`);
      await fsp.mkdir(backup, { recursive: true });

      const base = path.join(ctx.repoRoot, 'base');

      if (mode === 'system') {
        await copyDir(path.join(memoryRoot, 'system'), path.join(backup, 'system'));
        await copyDir(path.join(memoryRoot, 'departments'), path.join(backup, 'departments'));
        const baseSystem = path.join(base, 'system');
        for (const name of await fsp.readdir(baseSystem)) {
          if (name === 'settings.json') {
            continue;
          }
          await fsp.copyFile(path.join(baseSystem, name), path.join(memoryRoot, 'system', name));
        }
        for (const dept of await fsp.readdir(path.join(base, 'departments'))) {
          const source = path.join(base, 'departments', dept, '_base.md');
          if (fs.existsSync(source)) {
            await fsp.copyFile(source, path.join(memoryRoot, 'departments', dept, '_base.md'));
          }
        }
      } else {
        await copyDir(path.join(memoryRoot, 'system'), path.join(backup, 'system'));
        await copyDir(path.join(memoryRoot, 'departments'), path.join(backup, 'departments'));
        if (fs.existsSync(path.join(memoryRoot, 'projects'))) {
          await copyDir(path.join(memoryRoot, 'projects'), path.join(backup, 'projects'));
        }

        for (const dir of ['projects', 'departments']) {
          await fsp.rm(path.join(memoryRoot, dir), { recursive: true, force: true });
        }
        await fsp.cp(base, memoryRoot, { recursive: true });
        await fsp.rm(path.join(memoryRoot, 'system', 'settings.json'), { force: true });
        await fsp.copyFile(
          path.join(memoryRoot, 'system', 'settings.example.json'),
          path.join(memoryRoot, 'system', 'settings.json'),
        );
      }

      await writeManifest(memoryRoot);
      let commit = null;
      try {
        commit = await git().commit({ message: `chore(memory): reset to base (${mode})` });
      } catch (error) {
        commit = { committed: false, error: error.message };
      }

      logger?.warn(`reset ${mode}; backup at ${backup}`);
      return { reset: mode, backup: toPosix(path.relative(dirs.configDir, backup)), commit, remote };
    }),
  );

  // The token is readable only from the same origin; browsers block cross-origin
  // reads without CORS headers, which this server never sends.
  app.get('/api/session', async () => {
    const { apiToken, ...safe } = state.config;
    return {
      token: apiToken,
      version,
      memoryRoot,
      firstRun: !fs.existsSync(path.join(dirs.configDir, '.initialized')),
      config: safe,
      settings: state.settings,
    };
  });

  app.get('/api/version', async () => ({ version }));
}
