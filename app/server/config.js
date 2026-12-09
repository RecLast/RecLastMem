import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseJson, readJsonFile } from './json.js';

export const DEFAULT_PORT = 47831;
export const DEFAULT_HOST = '127.0.0.1';

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
    this.code = 'config-error';
  }
}

/** Expands %VAR% (Windows style) and ${VAR} references from env. */
export function expandEnv(value, env = process.env) {
  if (typeof value !== 'string') {
    return value;
  }
  return value
    .replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (match, name) =>
      env[name] !== undefined ? env[name] : match,
    )
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name) =>
      env[name] !== undefined ? env[name] : match,
    );
}

/**
 * Machine-specific locations. Nothing here is written to the memory repo.
 * RECLASTMEM_CONFIG_DIR overrides the config directory (used by tests).
 */
export function resolveDirs(env = process.env) {
  const appData =
    env.APPDATA && env.APPDATA.length > 0
      ? env.APPDATA
      : path.join(os.homedir(), 'AppData', 'Roaming');

  const configDir = env.RECLASTMEM_CONFIG_DIR
    ? path.resolve(env.RECLASTMEM_CONFIG_DIR)
    : path.join(appData, 'RecLastMem');

  return {
    configDir,
    configFile: path.join(configDir, 'config.json'),
    logsDir: path.join(configDir, 'logs'),
    secretsFile: path.join(configDir, 'secrets.json'),
    lockFile: path.join(configDir, 'instance.lock'),
    backupsDir: path.join(configDir, 'backups'),
  };
}

/**
 * Resolves the memory root for CLI scripts: --root flag, then
 * RECLAST_MEMORY_ROOT, then the user profile default.
 */
export function resolveMemoryRoot(argv = [], env = process.env) {
  const index = argv.indexOf('--root');
  if (index !== -1 && argv[index + 1]) {
    return path.resolve(argv[index + 1]);
  }
  if (env.RECLAST_MEMORY_ROOT) {
    return path.resolve(env.RECLAST_MEMORY_ROOT);
  }
  return path.join(os.homedir(), '.reclastmem');
}

export function validateMachineConfig(config) {
  const errors = [];

  if (!config || typeof config !== 'object') {
    return { ok: false, errors: ['config must be an object'] };
  }

  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) {
    errors.push('port must be an integer between 1024 and 65535');
  }

  if (config.host !== DEFAULT_HOST) {
    errors.push(`host must be ${DEFAULT_HOST}; the service never listens on other interfaces`);
  }

  if (typeof config.memoryRoot !== 'string' || config.memoryRoot.trim().length === 0) {
    errors.push('memoryRoot must be a non-empty path');
  }

  return { ok: errors.length === 0, errors };
}

/** Writes config.json from config.example.json on first run. */
export function ensureMachineConfig({ repoRoot, dirs }) {
  fs.mkdirSync(dirs.configDir, { recursive: true });

  if (fs.existsSync(dirs.configFile)) {
    return { created: false, file: dirs.configFile };
  }

  const examplePath = path.join(repoRoot, 'config.example.json');
  if (!fs.existsSync(examplePath)) {
    throw new ConfigError(`config.example.json not found at ${examplePath}`);
  }

  const example = readJsonFile(examplePath);
  fs.writeFileSync(dirs.configFile, `${JSON.stringify(example, null, 2)}\n`, 'utf8');
  return { created: true, file: dirs.configFile };
}

/**
 * Loads and validates the machine config, expanding environment references.
 * @returns {{config: object, file: string}}
 */
export function loadMachineConfig({ repoRoot, dirs }) {
  ensureMachineConfig({ repoRoot, dirs });

  let parsed;
  try {
    parsed = parseJson(fs.readFileSync(dirs.configFile, 'utf8'), dirs.configFile);
  } catch (error) {
    throw new ConfigError(`cannot read ${error.message}`);
  }

  const config = {
    ...parsed,
    port: parsed.port ?? DEFAULT_PORT,
    host: parsed.host ?? DEFAULT_HOST,
    memoryRoot: path.resolve(expandEnv(parsed.memoryRoot, process.env)),
  };

  const validation = validateMachineConfig(config);
  if (!validation.ok) {
    throw new ConfigError(`invalid config: ${validation.errors.join('; ')}`);
  }

  return { config, file: dirs.configFile };
}

/** Writes the machine config without exposing secrets in the repo. */
export function saveMachineConfig(dirs, config) {
  const { apiToken, ...rest } = config;
  const payload = apiToken ? { ...rest, apiToken } : rest;
  fs.writeFileSync(dirs.configFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

const SETTINGS_FALLBACK = {
  version: 1,
  general: { language: 'en', theme: 'dark', alerts: 'popup' },
  distill: { autoApply: 'conflicts-only', confirmConflicts: true, maxFileLines: 4000 },
  llm: { backend: 'none', timeoutSeconds: 300 },
  routines: {},
  projects: [],
  graphify: { enabled: false, snapshotMaxMb: 50 },
  git: { autoPushWeekly: false, requirePrivateRemote: true },
  dashboard: { slots: ['kanban'] },
  notifications: {
    enabled: true,
    routines: true,
    tasks: true,
    overdue: true,
    sound: true,
    uiToast: true,
    trayBalloon: true,
    quietHours: { enabled: false, from: '23:00', to: '08:00' },
  },
};

/** Reads system/settings.json from the memory root, with defaults for missing files. */
export function loadMemorySettings(memoryRoot) {
  const file = path.join(memoryRoot, 'system', 'settings.json');
  if (!fs.existsSync(file)) {
    return { settings: structuredClone(SETTINGS_FALLBACK), file, exists: false };
  }

  try {
    const parsed = parseJson(fs.readFileSync(file, 'utf8'), file);
    return {
      settings: {
        ...structuredClone(SETTINGS_FALLBACK),
        ...parsed,
        distill: { ...SETTINGS_FALLBACK.distill, ...(parsed.distill ?? {}) },
        general: { ...SETTINGS_FALLBACK.general, ...(parsed.general ?? {}) },
        git: { ...SETTINGS_FALLBACK.git, ...(parsed.git ?? {}) },
        notifications: {
          ...SETTINGS_FALLBACK.notifications,
          ...(parsed.notifications ?? {}),
          quietHours: {
            ...SETTINGS_FALLBACK.notifications.quietHours,
            ...(parsed.notifications?.quietHours ?? {}),
          },
        },
      },
      file,
      exists: true,
    };
  } catch (error) {
    throw new ConfigError(`cannot read ${file}: ${error.message}`);
  }
}
