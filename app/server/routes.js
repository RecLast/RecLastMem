import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite, readIfExists } from './atomic.js';
import { parseJson } from './json.js';
import { TOKEN_SECRET_NAME, generateToken } from './api-token.js';
import { updateGeneralSettings, validateGeneral } from './general-settings.js';
import { ClientPathError, ensureClientFolder } from './client-paths.js';
import { DepartmentError, createDepartmentsService } from './departments.js';
import { createDistillEngine, DistillError } from './distill.js';
import { GitError, createGit } from './git.js';
import { createGraphify, GraphifyError } from './graphify.js';
import { runHealthCheck } from './health.js';
import { writeManifest } from './manifest.js';
import { createMemoryService } from './memory-tools.js';
import { ProjectError, createProjectsService } from './projects.js';
import { ScanError, scanProject } from './project-scan.js';
import { PathViolationError, resolveInside, toPosix } from './paths.js';
import {
  RelocateError,
  assertAdoptable,
  assertEmptyTarget,
  copyMemory,
  validateTarget,
} from './relocate.js';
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
  const { memoryRoot, dirs, state, logger, version, repoRoot } = ctx;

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
        error instanceof GraphifyError ||
        error instanceof RelocateError
      ) {
        return reply.code(400).send({ error: error.code, message: error.message });
      }
      logger?.error(`api ${request.method} ${request.url}: ${error.stack || error.message}`);
      return reply.code(500).send({ error: 'internal-error', message: 'internal error' });
    }
  };

  const engine = () => createDistillEngine({ memoryRoot, settings: state.settings, logger });
  const git = () => createGit({ memoryRoot, settings: state.settings, logger });
  const graphify = () =>
    createGraphify({
      memoryRoot,
      settings: state.settings,
      projectPaths: state.config.projectPaths ?? {},
      logger,
    });

  const departments = () => createDepartmentsService({ memoryRoot });
  const projects = () =>
    createProjectsService({
      memoryRoot,
      templateDir: path.join(repoRoot, 'base', 'projects', '_template'),
    });

  // Token and Host checks run in app.js (onRequest) before any route here.

  app.get(
    '/api/departments',
    guard(async () => {
      const service = departments();
      const list = await service.list();
      return {
        ...list,
        active: list.active.map((item) => ({ ...item, references: service.references(item.id) })),
      };
    }),
  );

  app.post(
    '/api/departments',
    guard(async (request) => {
      try {
        const created = await departments().create(request.body ?? {});
        await writeManifest(memoryRoot);
        return created;
      } catch (error) {
        if (error instanceof DepartmentError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.put(
    '/api/departments/:id',
    guard(async (request) => {
      try {
        const updated = await departments().update(request.params.id, request.body ?? {});
        await writeManifest(memoryRoot);
        return updated;
      } catch (error) {
        if (error instanceof DepartmentError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/departments/:id/archive',
    guard(async (request) => {
      try {
        const result = await departments().archive(request.params.id);
        await writeManifest(memoryRoot);
        return result;
      } catch (error) {
        if (error instanceof DepartmentError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/departments/:id/restore',
    guard(async (request) => {
      try {
        const result = await departments().restore(request.params.id);
        await writeManifest(memoryRoot);
        return result;
      } catch (error) {
        if (error instanceof DepartmentError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.get(
    '/api/projects',
    guard(async () => projects().list({ codePaths: state.config.projectPaths ?? {} })),
  );

  app.post(
    '/api/projects/scan',
    guard(async (request) => {
      try {
        const result = await scanProject({
          memoryRoot,
          targetPath: request.body?.path,
          name: request.body?.name,
          goal: request.body?.goal,
          departments: request.body?.departments ?? ['software'],
          runGraphify: request.body?.graphify !== false,
          projects: projects(),
          graphify: graphify(),
          saveProjectPath: async (slug, codePath) => {
            const projectPaths = { ...(state.config.projectPaths ?? {}), [slug]: codePath };
            const next = { ...state.config, projectPaths };
            await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
            state.config = next;
          },
          logger,
        });
        await writeManifest(memoryRoot);
        return result;
      } catch (error) {
        if (error instanceof ScanError || error instanceof ProjectError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/projects',
    guard(async (request) => {
      try {
        const created = await projects().create(request.body ?? {}, {
          codePaths: state.config.projectPaths ?? {},
        });
        if (request.body?.codePath) {
          const projectPaths = {
            ...(state.config.projectPaths ?? {}),
            [created.created]: String(request.body.codePath),
          };
          const next = { ...state.config, projectPaths };
          await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
          state.config = next;
        }
        await writeManifest(memoryRoot);
        return {
          ...created,
          codePath: state.config.projectPaths?.[created.created] ?? request.body?.codePath ?? null,
        };
      } catch (error) {
        if (error instanceof ProjectError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.put(
    '/api/projects/:slug',
    guard(async (request) => {
      try {
        const { codePath, ...fields } = request.body ?? {};
        const updated = await projects().update(request.params.slug, fields);
        if (codePath !== undefined) {
          const projectPaths = { ...(state.config.projectPaths ?? {}) };
          if (codePath === null || codePath === '') {
            delete projectPaths[request.params.slug];
          } else {
            projectPaths[request.params.slug] = String(codePath);
          }
          const next = { ...state.config, projectPaths };
          await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
          state.config = next;
        }
        await writeManifest(memoryRoot);
        return updated;
      } catch (error) {
        if (error instanceof ProjectError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/projects/:slug/archive',
    guard(async (request) => {
      try {
        const result = await projects().archive(request.params.slug);
        await writeManifest(memoryRoot);
        return result;
      } catch (error) {
        if (error instanceof ProjectError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/projects/:slug/restore',
    guard(async (request) => {
      try {
        const result = await projects().restore(request.params.slug);
        await writeManifest(memoryRoot);
        return result;
      } catch (error) {
        if (error instanceof ProjectError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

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

  app.patch(
    '/api/settings/general',
    guard(async (request) => {
      try {
        const updated = await updateGeneralSettings({
          memoryRoot,
          patch: request.body ?? {},
        });
        state.settings = updated;
        return { saved: true, general: updated.general };
      } catch (error) {
        return { error: error.code, message: error.message };
      }
    }),
  );

  app.put(
    '/api/settings',
    guard(async (request) => {
      const next = request.body?.settings;
      if (!next || typeof next !== 'object') {
        return { error: 'invalid-body', message: 'settings object is required' };
      }
      if (next.general) {
        try {
          validateGeneral(next.general);
        } catch (error) {
          return { error: error.code, message: error.message };
        }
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
      // The token is never accepted here; it changes only through rotate-token.
      const { apiToken: _ignored, ...patch } = request.body?.config ?? {};
      const next = { ...state.config, ...patch, host: '127.0.0.1' };
      delete next.apiToken;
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
    guard(async () => ({
      names: (await state.credentials.list()).filter((name) => name !== TOKEN_SECRET_NAME),
    })),
  );

  app.put(
    '/api/secrets',
    guard(async (request) => {
      const { name, value } = request.body ?? {};
      if (name === TOKEN_SECRET_NAME) {
        return { error: 'reserved-name', message: 'this name is reserved for the API token' };
      }
      if (!name || !value) {
        return { error: 'invalid-body', message: 'name and value are required' };
      }
      await state.credentials.set(String(name), String(value));
      return { saved: true, name };
    }),
  );

  app.delete(
    '/api/secrets/:name',
    guard(async (request) => {
      const name = String(request.params.name);
      if (name === TOKEN_SECRET_NAME) {
        return { error: 'reserved-name', message: 'the API token is changed only by rotation' };
      }
      return { removed: await state.credentials.remove(name) };
    }),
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
      const mode = request.body?.mode === 'adopt' ? 'adopt' : 'move';
      const target = validateTarget({
        raw: request.body?.target,
        currentRoot: memoryRoot,
        configDir: dirs.configDir,
      });

      if (mode === 'adopt') {
        await assertAdoptable(target);
      } else {
        await assertEmptyTarget(target);
      }

      let warning = null;
      if (mode === 'move') {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        ({ warning } = await copyMemory({
          from: path.resolve(memoryRoot),
          to: target,
          backupsDir: dirs.backupsDir,
          stamp,
        }));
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
        warning,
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
      if (request.body?.target === 'obsidian') {
        if (!fs.existsSync(path.join(memoryRoot, '.obsidian'))) {
          return { error: 'not-a-vault', message: '.obsidian folder is missing in the memory folder' };
        }
        // Obsidian URI scheme, documented at help.obsidian.md/Using+obsidian+URI.
        const uri = `obsidian://open?path=${encodeURIComponent(memoryRoot)}`;
        await state.openExternal(uri);
        return { opened: uri };
      }

      const target = request.body?.target === 'config' ? dirs.configDir : memoryRoot;
      await state.openExternal(target, 'folder');
      return { opened: target };
    }),
  );

  app.post(
    '/api/system/open-client',
    guard(async (request) => {
      try {
        const info = ensureClientFolder({ client: String(request.body?.client ?? '') });
        await state.openExternal(info.folder, 'folder');
        return info;
      } catch (error) {
        if (error instanceof ClientPathError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/mcp/test',
    guard(async () => state.runSelfTest({ port: state.config.port, token: state.apiToken })),
  );

  app.get(
    '/api/clients',
    guard(async () => ({
      clients: typeof state.clients?.list === 'function' ? await state.clients.list() : [],
    })),
  );

  app.get(
    '/api/obsidian',
    guard(async () => ({
      enabled: state.settings?.obsidian?.enabled === true,
      installed: fs.existsSync(path.join(memoryRoot, '.obsidian')),
    })),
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
    const { apiToken: _legacy, ...safe } = state.config;

    let manifest = null;
    try {
      const parsed = parseJson(
        fs.readFileSync(path.join(memoryRoot, 'manifest.json'), 'utf8'),
        'manifest.json',
      );
      manifest = { generatedAt: parsed.generatedAt, counts: parsed.counts, projects: parsed.projects };
    } catch {
      manifest = null;
    }

    return {
      version,
      memoryRoot,
      uptimeSeconds: Math.round(process.uptime()),
      manifest,
      firstRun: !fs.existsSync(path.join(dirs.configDir, '.initialized')),
      config: safe,
      settings: state.settings,
    };
  });

  app.post(
    '/api/security/rotate-token',
    guard(async () => {
      const token = generateToken();
      await state.persistToken(token);
      state.apiToken = token;
      logger?.warn('api token rotated; MCP clients must be updated');
      return { rotated: true, token };
    }),
  );

  app.get(
    '/api/update/check',
    guard(async (request) => {
      if (!state.update) {
        return { enabled: false, current: version, updateAvailable: false };
      }
      return state.update.check({ force: request.query?.force === '1' });
    }),
  );

  app.get('/api/version', async () => ({ version }));
}
