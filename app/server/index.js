import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.js';
import { ensureMemoryRoot } from './bootstrap.js';
import { ensureApiToken } from './api-token.js';
import { createCredentialStore } from './credentials.js';
import { ensureGeneralSettings } from './general-settings.js';
import { loadMachineConfig, loadMemorySettings, resolveDirs, saveMachineConfig } from './config.js';
import { createGit } from './git.js';
import { createDistillEngine } from './distill.js';
import { createGraphify } from './graphify.js';
import { acquireInstanceLock, assertPortAvailable } from './lock.js';
import { createLogger } from './logger.js';
import { migrateLegacyProjects } from './migrate-projects.js';
import { createScheduler } from './scheduler.js';
import { createTasks } from './tasks.js';
import { createTray } from './tray.js';
import { createUpdateChecker } from './update-check.js';

/**
 * In development the app lives in a repository checkout. In the packaged .exe
 * the resources (base/, app/client/dist) sit next to the executable.
 */
function resolveRepoRoot() {
  if (process.env.RECLASTMEM_HOME) {
    return path.resolve(process.env.RECLASTMEM_HOME);
  }
  const exeDir = path.dirname(process.execPath);
  const isPackaged = path.basename(process.execPath).toLowerCase() !== 'node.exe';
  if (isPackaged && fs.existsSync(path.join(exeDir, 'base'))) {
    return exeDir;
  }
  return path.resolve(import.meta.dirname, '..', '..');
}

const repoRoot = resolveRepoRoot();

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

function openDashboard(port) {
  const url = `http://127.0.0.1:${port}`;
  execFile('cmd', ['/c', 'start', '', url], { windowsHide: true }, () => {});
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
    settings = await ensureGeneralSettings({
      memoryRoot: config.memoryRoot,
      config,
      saveConfig: (next) => saveMachineConfig(dirs, next),
      logger,
    });
  } catch (error) {
    fail(error.message);
  }

  try {
    const migration = await migrateLegacyProjects({
      memoryRoot: config.memoryRoot,
      settings,
      config,
      templateDir: path.join(repoRoot, 'base', 'projects', '_template'),
      saveSettings: (next) => {
        settings = next;
        fs.writeFileSync(
          path.join(config.memoryRoot, 'system', 'settings.json'),
          `${JSON.stringify(next, null, 2)}\n`,
          'utf8',
        );
      },
      saveConfig: (next) => {
        config = { ...next };
        saveMachineConfig(dirs, config);
      },
      logger,
    });
    settings = migration.settings;
    config = { ...config, projectPaths: migration.projectPaths };
  } catch (error) {
    logger.warn(`project migration failed: ${error.message}`);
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

  const git = createGit({ memoryRoot: config.memoryRoot, settings, logger });
  const graphify = createGraphify({
    memoryRoot: config.memoryRoot,
    settings,
    projectPaths: config.projectPaths ?? {},
    logger,
  });
  const tasks = createTasks({
    memoryRoot: config.memoryRoot,
    settings,
    projectPaths: config.projectPaths ?? {},
    git,
    graphify,
    logger,
  });
  const scheduler = createScheduler({
    settings,
    stateFile: path.join(dirs.configDir, 'scheduler.json'),
    handlers: { daily: tasks.daily, weekly: tasks.weekly },
    logger,
  });

  const restartRef = { current: null };

  let credentials = null;
  try {
    credentials = createCredentialStore({ file: dirs.secretsFile });
  } catch {
    credentials = null;
  }
  const { token: apiToken, storage: tokenStorage } = await ensureApiToken({
    credentials,
    config,
    saveConfig: (next) => saveMachineConfig(dirs, next),
    logger,
  });
  logger.info(`api token storage: ${tokenStorage}`);

  const updateChecker = createUpdateChecker({
    currentVersion: readVersion(),
    cacheFile: path.join(dirs.configDir, 'state', 'update.json'),
    logger,
  });

  const app = createApp({
    memoryRoot: config.memoryRoot,
    config,
    settings,
    logger,
    version: readVersion(),
    dirs,
    repoRoot,
    scheduler,
    updateChecker,
    restart: () => restartRef.current?.(),
    credentials,
    apiToken,
  });

  let tray = null;

  const shutdown = async (signal) => {
    logger.info(`shutting down (${signal})`);
    try {
      scheduler.stop();
      await tray?.close();
      await app.close();
    } finally {
      lock.release();
      process.exit(0);
    }
  };

  restartRef.current = async () => {
    spawn(
      process.execPath,
      [
        path.join(repoRoot, 'app', 'server', 'restart-child.js'),
        path.join(repoRoot, 'app', 'server', 'index.js'),
        repoRoot,
      ],
      { detached: true, stdio: 'ignore', windowsHide: true },
    ).unref();
    await shutdown('restart');
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  try {
    await app.listen({ port: config.port, host: config.host });
    scheduler.start();

    fs.writeFileSync(path.join(dirs.configDir, '.initialized'), new Date().toISOString(), 'utf8');

    if (process.platform === 'win32' && config.tray !== false) {
      tray = await createTray({
        port: config.port,
        memoryRoot: config.memoryRoot,
        iconPath: path.join(repoRoot, 'app', 'server', 'assets', 'tray.ico'),
        scriptPath: path.join(repoRoot, 'app', 'server', 'tray.ps1'),
        logger,
        actions: {
          openDashboard: () => openDashboard(config.port),
          distill: async () => {
            const engine = createDistillEngine({
              memoryRoot: config.memoryRoot,
              settings,
              logger,
            });
            const result = await engine.start();
            logger.info(`tray: distillation started (${result.batches.length} batches)`);
          },
          push: async () => {
            await git.push();
          },
          quit: () => shutdown('tray'),
        },
      });
    }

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
