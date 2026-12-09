import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { TOKEN_SECRET_NAME, tokensMatch } from './api-token.js';
import { createClientRegistry } from './clients.js';
import { createCredentialStore } from './credentials.js';
import { createGraphify } from './graphify.js';
import { createProjectsService } from './projects.js';
import { scanProject } from './project-scan.js';
import { assertLocation } from './projects-location.js';
import { resolveDirs } from './config.js';
import { atomicWrite } from './atomic.js';
import { parseJson } from './json.js';
import { writeManifest } from './manifest.js';
import { registerMcpRoute } from './mcp-http.js';
import { runMcpSelfTest } from './mcp-self-test.js';
import { openFolder } from './native-open.js';
import { createMemoryService } from './memory-tools.js';
import { createDataService } from './data/service.js';
import { createBoardService } from './board.js';
import { createNotificationsService, notificationStateFile } from './notifications.js';
import { createIngestService } from './ingest.js';
import { createQuickNotesService } from './quick-notes.js';
import { registerApiRoutes } from './routes.js';

const startedAt = Date.now();

/** Routes that never require the token. Host and Origin checks still apply. */
const PUBLIC_ROUTES = new Set(['/api/health']);

function fallbackCredentials() {
  return {
    async list() {
      return [];
    },
    async set() {
      throw new Error('the credential store is unavailable on this platform');
    },
    async remove() {
      throw new Error('the credential store is unavailable on this platform');
    },
    async get() {
      return null;
    },
  };
}

function reject(reply, status, error, message) {
  return reply.code(status).send({ error, message });
}

/**
 * Builds the Fastify instance. Kept separate from index.js so tests can use
 * app.inject() without opening a port.
 *
 * Security layers, in order for every request:
 *  1. Host must be the loopback address of this service (anti DNS rebinding).
 *  2. Origin, when present, must be the loopback address of this service.
 *  3. /api/* requires the x-reclastmem-token header; /mcp requires a Bearer token.
 */
export function createApp({
  memoryRoot,
  config,
  settings,
  logger,
  version = '0.0.0',
  dirs = resolveDirs(),
  repoRoot = path.resolve(import.meta.dirname, '..', '..'),
  credentials,
  scheduler,
  restart,
  apiToken,
  openExternal,
  selfTest,
  updateChecker,
}) {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  // Agent runs can take minutes; Node's default request timeout would cut the
  // import request off while the CLI is still working.
  app.server.requestTimeout = 0;

  // Slow requests are the first clue when a tab hangs: 300 ms warns, 1 s errors.
  app.addHook('onRequest', async (request) => {
    request.startTime = process.hrtime.bigint();
  });
  app.addHook('onResponse', async (request, reply) => {
    if (!request.startTime) {
      return;
    }
    const ms = Number(process.hrtime.bigint() - request.startTime) / 1e6;
    const line = `${request.method} ${request.url} ${Math.round(ms)}ms ${reply.statusCode}`;
    // A long-running request that still returned 200 is slow, not broken.
    if (ms > 300) {
      logger?.warn(`slow api ${line}`);
    }
  });

  app.register(multipart, {
    limits: {
      fileSize: 1024 * 1024 * 1024,
      files: 1,
    },
  });
  const boardService = createBoardService({ memoryRoot, logger });
  const memory = createMemoryService({ memoryRoot, logger, boardService });
  const dataService = createDataService({
    memoryRoot,
    backupsDir: dirs.backupsDir,
    logger,
  });
  const ingestService = createIngestService({
    memoryRoot,
    dataService,
    backupsDir: dirs.backupsDir,
    logger,
  });
  const quickService = createQuickNotesService({ memoryRoot, logger });
  const clients = createClientRegistry({ file: path.join(dirs.configDir, 'state', 'clients.json') });

  let credentialStore = credentials;
  if (!credentialStore) {
    try {
      credentialStore = createCredentialStore({ file: dirs.secretsFile });
    } catch {
      credentialStore = fallbackCredentials();
    }
  }

  const port = config.port;
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);

  const state = {
    settings,
    config,
    credentials: credentialStore,
    scheduler: scheduler ?? null,
    restart: restart ?? null,
    apiToken: apiToken ?? '',
    // Injected so tests never launch real applications.
    openExternal:
      openExternal ??
      (async (target, kind = 'uri') => {
        if (kind === 'folder') {
          await openFolder(target);
          return;
        }
        // Do not pass user-controlled URLs through cmd.exe: '&' and similar
        // characters would be interpreted as shell syntax. rundll32 opens the
        // protocol handler with the URL as a single argument.
        await new Promise((resolve, reject) => {
          const command = process.platform === 'win32' ? 'rundll32' : 'xdg-open';
          const args =
            process.platform === 'win32'
              ? ['url.dll,FileProtocolHandler', target]
              : [target];
          const child = spawn(command, args, { windowsHide: true, stdio: 'ignore' });
          child.on('error', reject);
          child.on('spawn', resolve);
        });
      }),
    clients,
    runSelfTest: selfTest ?? runMcpSelfTest,
    update: updateChecker ?? null,
    async persistToken(token) {
      await credentialStore.set(TOKEN_SECRET_NAME, token);
    },
  };

  const notifications = createNotificationsService({
    file: notificationStateFile(dirs.configDir),
    settingsProvider: () => state.settings,
    boardService,
    logger,
  });
  state.notifications = notifications;
  app.decorate('notifications', notifications);

  app.addHook('onRequest', async (request, reply) => {
    const host = request.headers.host ?? '';
    if (!allowedHosts.has(host)) {
      return reject(reply, 421, 'misdirected-request', 'host is not allowed');
    }

    const origin = request.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      return reject(reply, 403, 'forbidden-origin', 'origin is not allowed');
    }

    const url = request.url.split('?')[0];
    if (url === '/mcp') {
      const header = request.headers.authorization ?? '';
      const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
      if (!tokensMatch(bearer, state.apiToken)) {
        return reply.code(401).header('www-authenticate', 'Bearer').send({
          error: 'unauthorized',
          message: 'missing or invalid bearer token',
        });
      }
      return;
    }

    if (
      !url.startsWith('/api') ||
      PUBLIC_ROUTES.has(url) ||
      url.startsWith('/api/quick/image/')
    ) {
      return;
    }

    if (!tokensMatch(request.headers['x-reclastmem-token'], state.apiToken)) {
      return reject(reply, 401, 'unauthorized', 'missing or invalid token');
    }
  });

  async function persistProjectPath(slug, codePath) {
    const projectPaths = { ...(state.config.projectPaths ?? {}), [slug]: codePath };
    const next = { ...state.config, projectPaths };
    await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
    state.config = next;
  }

  const scanProjectHandler = async (args) => {
    const result = await scanProject({
      memoryRoot,
      targetPath: args?.path,
      name: args?.name,
      goal: args?.goal,
      departments: args?.departments ?? ['software'],
      runGraphify: args?.graphify !== false,
      projects: createProjectsService({
        memoryRoot,
        templateDir: path.join(repoRoot, 'base', 'projects', '_template'),
      }),
      graphify: createGraphify({
        memoryRoot,
        settings: state.settings,
        projectPaths: () => state.config.projectPaths ?? {},
        logger,
      }),
      saveProjectPath: persistProjectPath,
      logger,
    });
    // The API route used to do this; the MCP path must keep the manifest in
    // sync too, otherwise memory_index reports zero projects after a scan.
    await writeManifest(memoryRoot);
    return result;
  };

  const relocateProjectHandler = async ({ slug, path: target }) => {
    const resolved = await assertLocation({ slug, target });
    await persistProjectPath(slug, resolved);
    return { saved: true, slug, path: resolved };
  };

  const projectInfoHandler = async ({ slug } = {}) => {
    const service = createProjectsService({
      memoryRoot,
      templateDir: path.join(repoRoot, 'base', 'projects', '_template'),
    });
    const list = await service.list({ codePaths: state.config.projectPaths ?? {} });
    const projects = list.active.map((project) => ({
      slug: project.slug,
      name: project.name,
      repo: project.repo || null,
      requirements: project.requirements ?? [],
      codePath: project.codePath ?? null,
      cloned: Boolean(project.codePath),
      departments: project.departments,
      color: project.color,
    }));
    if (slug) {
      return { projects: projects.filter((project) => project.slug === slug) };
    }
    return { projects };
  };

  registerMcpRoute(app, {
    service: memory,
    version,
    logger,
    clients,
    scanProject: scanProjectHandler,
    relocateProject: relocateProjectHandler,
    projectInfo: projectInfoHandler,
    dataService,
    ingestService,
    boardService,
    quickService,
  });
  registerApiRoutes(app, {
    memoryRoot,
    dirs,
    state,
    logger,
    version,
    repoRoot,
    dataService,
    boardService,
    ingestService,
    quickService,
  });

  app.get('/api/health', async () => {
    let manifest = null;
    try {
      const raw = fs.readFileSync(path.join(memoryRoot, 'manifest.json'), 'utf8');
      const parsed = parseJson(raw, 'manifest.json');
      manifest = { generatedAt: parsed.generatedAt, counts: parsed.counts };
    } catch {
      manifest = null;
    }

    return {
      status: 'ok',
      version,
      port: config.port,
      host: config.host,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      language: state.settings?.general?.language ?? config.language,
      theme: state.settings?.general?.theme ?? config.theme,
      scheduler: Boolean(state.scheduler),
      manifest,
    };
  });

  const distDir = path.join(repoRoot, 'app', 'client', 'dist');
  if (fs.existsSync(distDir)) {
    // The token is injected into index.html only. Static assets stay public
    // because they contain no data; every data route still checks the token.
    const serveIndex = async (_request, reply) => {
      const html = await fsp.readFile(path.join(distDir, 'index.html'), 'utf8');
      const meta = `<meta name="reclastmem-token" content="${state.apiToken}" />`;
      return reply
        .header('cache-control', 'no-store')
        .type('text/html; charset=utf-8')
        .send(html.replace('</head>', `${meta}\n  </head>`));
    };

    app.register(fastifyStatic, { root: distDir, prefix: '/', index: false });
    app.get('/', serveIndex);
    app.setNotFoundHandler((request, reply) => {
      if (
        request.url.startsWith('/api') ||
        request.url.startsWith('/mcp') ||
        request.url.startsWith('/assets/')
      ) {
        return reply.code(404).send({ error: 'not-found' });
      }
      return serveIndex(request, reply);
    });
  }

  app.setErrorHandler((error, request, reply) => {
    logger?.error(`${request.method} ${request.url} failed: ${error.message}`);
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    reply.status(status).send({
      error: error.code || 'internal-error',
      message: status === 500 ? 'internal error' : error.message,
    });
  });

  return app;
}
