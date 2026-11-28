import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { createCredentialStore } from './credentials.js';
import { resolveDirs } from './config.js';
import { parseJson } from './json.js';
import { registerMcpRoute } from './mcp-http.js';
import { createMemoryService } from './memory-tools.js';
import { registerApiRoutes } from './routes.js';

const startedAt = Date.now();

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

/**
 * Builds the Fastify instance. Kept separate from index.js so tests can use
 * app.inject() without opening a port.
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
}) {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  const memory = createMemoryService({ memoryRoot, logger });

  let credentialStore = credentials;
  if (!credentialStore) {
    try {
      credentialStore = createCredentialStore({ file: dirs.secretsFile });
    } catch {
      credentialStore = fallbackCredentials();
    }
  }

  const state = {
    settings,
    config,
    credentials: credentialStore,
    scheduler: scheduler ?? null,
    restart: restart ?? null,
  };

  registerMcpRoute(app, { service: memory, version, logger });
  registerApiRoutes(app, { memoryRoot, dirs, state, logger, version, repoRoot });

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
      memoryRoot,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      language: state.settings?.general?.language ?? config.language,
      theme: state.settings?.general?.theme ?? config.theme,
      scheduler: Boolean(state.scheduler),
      manifest,
    };
  });

  const distDir = path.join(repoRoot, 'app', 'client', 'dist');
  if (fs.existsSync(distDir)) {
    // wildcard: true keeps serving new hashed assets after a rebuild; the SPA
    // fallback below only catches navigation routes, never asset paths.
    app.register(fastifyStatic, { root: distDir, prefix: '/' });
    app.setNotFoundHandler((request, reply) => {
      if (
        request.url.startsWith('/api') ||
        request.url.startsWith('/mcp') ||
        request.url.startsWith('/assets/')
      ) {
        return reply.code(404).send({ error: 'not-found' });
      }
      return reply.sendFile('index.html');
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
