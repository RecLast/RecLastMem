import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import { parseJson } from './json.js';
import { registerMcpRoute } from './mcp-http.js';
import { createMemoryService } from './memory-tools.js';

const startedAt = Date.now();

/**
 * Builds the Fastify instance. Kept separate from index.js so tests can use
 * app.inject() without opening a port.
 */
export function createApp({ memoryRoot, config, settings, logger, version = '0.0.0' }) {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  const memory = createMemoryService({ memoryRoot, logger });

  registerMcpRoute(app, { service: memory, version, logger });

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
      language: settings?.general?.language ?? config.language,
      theme: settings?.general?.theme ?? config.theme,
      manifest,
    };
  });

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
