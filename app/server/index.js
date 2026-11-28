import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.js';
import { ensureMemoryRoot } from './bootstrap.js';
import { loadMachineConfig, loadMemorySettings, resolveDirs } from './config.js';
import { acquireInstanceLock, assertPortAvailable } from './lock.js';
import { createLogger } from './logger.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function fail(message, code = 1) {
  process.stderr.write(`RecLastMem: ${message}\n`);
  process.exit(code);
}

async function main() {
  const dirs = resolveDirs();
  const logger = createLogger({ directory: dirs.logsDir });

  let config;
  try {
    ({ config } = loadMachineConfig({ repoRoot, dirs }));
  } catch (error) {
    fail(error.message);
  }

  let memory;
  try {
    memory = await ensureMemoryRoot({
      root: config.memoryRoot,
      baseDir: path.join(repoRoot, 'base'),
      logger,
    });
  } catch (error) {
    fail(`cannot prepare memory root: ${error.message}`);
  }

  let settings;
  try {
    ({ settings } = loadMemorySettings(config.memoryRoot));
  } catch (error) {
    fail(error.message);
  }

  let lock;
  try {
    lock = acquireInstanceLock(dirs.lockFile);
  } catch (error) {
    fail(`${error.message}. Close the other instance or delete ${dirs.lockFile}`, 3);
  }

  try {
    await assertPortAvailable(config.port, config.host);
  } catch (error) {
    lock.release();
    fail(error.message, 4);
  }

  const app = createApp({
    memoryRoot: config.memoryRoot,
    config,
    settings,
    logger,
    version: readVersion(),
  });

  const shutdown = async (signal) => {
    logger.info(`shutting down (${signal})`);
    try {
      await app.close();
    } finally {
      lock.release();
      process.exit(0);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  try {
    await app.listen({ port: config.port, host: config.host });
    logger.info(`listening on http://${config.host}:${config.port}`);
    if (memory.created) {
      logger.info(`first run: memory initialized at ${memory.root}`);
    }
  } catch (error) {
    lock.release();
    fail(`cannot start server: ${error.message}`);
  }
}

main().catch((error) => {
  fail(error.stack || error.message);
});
