import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.js';
import { ensureMemoryRoot } from './bootstrap.js';
import { ensureApiToken } from './api-token.js';
import { createCredentialStore } from './credentials.js';
import { ensureGeneralSettings } from './general-settings.js';
import { loadMachineConfig, loadMemorySettings, resolveDirs, saveMachineConfig } from './config.js';
import { createGit } from './git.js';
import { detectAgents, orderAgents, runWithAgents } from './agents.js';
import { createGraphify } from './graphify.js';
import { applyStartOnLogin } from './startup.js';
import { acquireInstanceLock, assertPortAvailable } from './lock.js';
import { createLogger } from './logger.js';
import { migrateLegacyProjects } from './migrate-projects.js';
import { createScheduler } from './scheduler.js';
import { createTasks } from './tasks.js';
import { createTray } from './tray.js';
import { createUpdateChecker } from './update-check.js';
import { createUpdateApplier } from './update-apply.js';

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
const packaged = path.basename(process.execPath).toLowerCase() !== 'node.exe';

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
  // In the packaged SEA build there is no node.exe to run restart-child.js.
  // A short-lived relay waits for the old instance to release the lock, then
  // starts the same executable again without the flag.
  if (packaged && process.argv.includes('--restart')) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    spawn(process.execPath, [], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    return;
  }

  const dirs = resolveDirs();

  let config;
  try {
    ({ config } = loadMachineConfig({ repoRoot, dirs }));
  } catch (error) {
    fail(error.message);
  }

  const logger = createLogger({ directory: dirs.logsDir, level: config.logLevel ?? 'info' });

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
    if (packaged) {
      const startup = await applyStartOnLogin({
        enabled: config.startOnLogin === true,
        logger,
      });
      if (startup.applied === false && config.startOnLogin === true) {
        logger.warn(`start with Windows was not applied: ${startup.reason ?? 'unknown'}`);
      }
    }
  } catch (error) {
    logger.warn(`start with Windows could not be reconciled: ${error.message}`);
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
    lock = acquireInstanceLock(dirs.lockFile, { verifyOwner: true });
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
    projectPaths: () => config.projectPaths ?? {},
    logger,
  });
  const tasks = createTasks({
    memoryRoot: config.memoryRoot,
    settings,
    projectPaths: config.projectPaths ?? {},
    git,
    graphify,
    logger,
    runAgent: async () => {
      const current = loadMemorySettings(config.memoryRoot);
      const detected = await detectAgents();
      const signedIn = config.agents?.signedIn ?? {};
      const order = current.agents?.order ?? [];
      const defaultKey = current.agents?.default ?? null;
      const candidates = orderAgents({ detected, signedIn, order, defaultKey });
      if (candidates.length === 0) {
        throw new Error('no installed and signed-in agent');
      }
      const prompt =
        'Distill the pending RecLastMem batches. Call memory_inbox_pending, read each batch with ' +
        'memory_read_batch, follow system/distill-protocol.md, then save proposals with memory_propose. ' +
        'Every change must cite the inbox line it came from in sources. Never write to system/, ' +
        'departments/, projects/ or personal/ directly.';
      return runWithAgents({ prompt, candidates, timeoutMs: 10 * 60_000 });
    },
  });
  let appRef = null;
  async function eligibleAgents() {
    const current = loadMemorySettings(config.memoryRoot);
    const detected = await detectAgents();
    return orderAgents({
      detected,
      signedIn: config.agents?.signedIn ?? {},
      order: current.agents?.order ?? [],
      defaultKey: current.agents?.default ?? null,
    });
  }
  const scheduler = createScheduler({
    settings,
    stateFile: path.join(dirs.configDir, 'scheduler.json'),
    handlers: {
      daily: async () => {
        if ((await eligibleAgents()).length === 0) {
          return { skipped: 'no-agent' };
        }
        return tasks.daily();
      },
      weekly: async () => {
        if ((await eligibleAgents()).length === 0) {
          return { skipped: 'no-agent' };
        }
        const remote = await git.remoteStatus();
        if (!remote.connected) {
          return { skipped: 'no-github' };
        }
        return tasks.weekly();
      },
      minute: () => appRef?.notifications?.check(),
    },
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
  const canInstallUpdate = packaged && process.platform === 'win32';
  const updateApplier = createUpdateApplier({
    configDir: dirs.configDir,
    check: (options) => updateChecker.check(options),
    installEnabled: canInstallUpdate,
    logger,
  });
  const update = {
    check: async (options) => ({
      ...(await updateChecker.check(options)),
      canInstall: canInstallUpdate,
    }),
    install: updateApplier.install,
  };

  const app = createApp({
    memoryRoot: config.memoryRoot,
    config,
    settings,
    logger,
    version: readVersion(),
    dirs,
    repoRoot,
    scheduler,
    updateChecker: update,
    restart: () => restartRef.current?.(),
    credentials,
    apiToken,
  });
  // The scheduler's minute handler resolves the app lazily.
  appRef = app;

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
    if (packaged) {
      spawn(process.execPath, ['--restart'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
    } else {
      spawn(
        process.execPath,
        [
          path.join(repoRoot, 'app', 'server', 'restart-child.js'),
          path.join(repoRoot, 'app', 'server', 'index.js'),
          repoRoot,
        ],
        { detached: true, stdio: 'ignore', windowsHide: true },
      ).unref();
    }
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
        servicePid: process.pid,
        token: apiToken,
        iconPath: path.join(repoRoot, 'app', 'server', 'assets', 'tray.ico'),
        scriptPath: path.join(repoRoot, 'app', 'server', 'tray.ps1'),
        trayExePath: path.join(path.dirname(process.execPath), 'RecLastMem.Tray.exe'),
        logger,
      });
    }

    logger.info(`listening on http://${config.host}:${config.port}`);
    logger.info(
      `startup: memory=${config.memoryRoot} port=${config.port} logLevel=${config.logLevel ?? 'info'} tray=${config.tray !== false}`,
    );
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
