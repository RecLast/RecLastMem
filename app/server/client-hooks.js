import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { atomicWrite } from './atomic.js';

export class ClientHookError extends Error {
  constructor(message, code = 'client-hook-error') {
    super(message);
    this.name = 'ClientHookError';
    this.code = code;
  }
}

const SESSION_SCRIPT = 'claude-session-start.mjs';
const COMPACT_SCRIPT = 'claude-precompact.mjs';
const OPENCODE_FILE = 'reclastmem-memory.js';

export const HOOK_TARGETS = ['claude', 'opencode'];

export function clientHookPaths({ memoryRoot, home = os.homedir() }) {
  const scriptDir = path.join(memoryRoot, '_hooks');
  const opencodeDir = path.join(home, '.config', 'opencode', 'plugins');
  return {
    home,
    scriptDir,
    sessionScript: path.join(scriptDir, SESSION_SCRIPT),
    compactScript: path.join(scriptDir, COMPACT_SCRIPT),
    claudeSettings: path.join(home, '.claude', 'settings.json'),
    opencodeDir,
    opencodeFile: path.join(opencodeDir, OPENCODE_FILE),
  };
}

export function sessionStartScript() {
  return `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const index = path.join(root, 'system', 'INDEX.md');
try {
  process.stdout.write(fs.readFileSync(index, 'utf8').trimEnd());
  process.stdout.write('\\n\\n');
} catch {
  process.stdout.write('RecLastMem: system/INDEX.md could not be read.\\n');
}
process.stdout.write(
  'RecLastMem: read system/rules.md once, then open only the department and project files you need. ' +
    'Log lasting facts with memory_log as they happen; before compaction, write anything still pending.\\n',
);
`;
}

export function preCompactScript() {
  return `#!/usr/bin/env node
process.stdout.write(
  'RecLastMem: write every pending decision, rule, solved bug, open task or preference with memory_log ' +
    'before this summary is produced. Never include chat, greetings, secrets, tokens or exact personal data. ' +
    'Canonical memory and routines stay in English.\\n',
);
`;
}

export function opencodePlugin() {
  return `// RecLastMem memory bridge. Installed by RecLastMem; safe to remove.
export const RecLastMemMemory = async () => ({
  'experimental.session.compacting': async (_input, output) => {
    output.context.push(
      'RecLastMem: before this summary is kept, write every pending decision, rule, solved bug, ' +
        'open task or preference with memory_log. Never log chat, secrets, tokens or exact personal data. ' +
        'Canonical memory and routines stay in English.',
    );
  },
});
`;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readSettings(file) {
  let raw;
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return {};
    }
    throw new ClientHookError(`settings could not be read: ${error.message}`, 'settings-unreadable');
  }
  if (!raw.trim()) {
    return {};
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ClientHookError(
      `${file} is not valid JSON; fix it before installing hooks`,
      'settings-invalid',
    );
  }
  if (!isObject(parsed)) {
    throw new ClientHookError(`${file} must contain a JSON object`, 'settings-invalid');
  }
  return parsed;
}

function handlerFor(script, timeout = 30) {
  // Exec form avoids shell quoting differences on Windows paths with spaces.
  return { type: 'command', command: 'node', args: [script], timeout };
}

function handlerUsesScript(handler, script) {
  const args = Array.isArray(handler?.args) ? handler.args.map(String) : [];
  if (args.some((value) => value === script)) {
    return true;
  }
  return String(handler?.command ?? '').includes(script);
}

function addHandler(settings, event, matcher, script) {
  settings.hooks = isObject(settings.hooks) ? settings.hooks : {};
  const groups = Array.isArray(settings.hooks[event]) ? settings.hooks[event] : [];
  const exists = groups.some((group) =>
    (Array.isArray(group?.hooks) ? group.hooks : []).some((handler) =>
      handlerUsesScript(handler, script),
    ),
  );
  if (!exists) {
    groups.push({ ...(matcher ? { matcher } : {}), hooks: [handlerFor(script)] });
  }
  settings.hooks[event] = groups;
}

function removeHandlers(settings, scripts) {
  if (!isObject(settings.hooks)) {
    return false;
  }
  let changed = false;
  for (const event of Object.keys(settings.hooks)) {
    const groups = Array.isArray(settings.hooks[event]) ? settings.hooks[event] : [];
    const next = groups
      .map((group) => {
        const hooks = Array.isArray(group?.hooks) ? group.hooks : [];
        const kept = hooks.filter(
          (handler) => !scripts.some((script) => handlerUsesScript(handler, script)),
        );
        if (kept.length !== hooks.length) {
          changed = true;
        }
        return { ...group, hooks: kept };
      })
      .filter((group) => group.hooks.length > 0);
    if (next.length === 0) {
      delete settings.hooks[event];
    } else {
      settings.hooks[event] = next;
    }
  }
  if (Object.keys(settings.hooks).length === 0) {
    delete settings.hooks;
  }
  return changed;
}

function settingsUseScript(settings, script) {
  if (!isObject(settings.hooks)) {
    return false;
  }
  return Object.values(settings.hooks).some((groups) =>
    (Array.isArray(groups) ? groups : []).some((group) =>
      (Array.isArray(group?.hooks) ? group.hooks : []).some((handler) =>
        handlerUsesScript(handler, script),
      ),
    ),
  );
}

async function writeScripts(paths) {
  await fsp.mkdir(paths.scriptDir, { recursive: true });
  await atomicWrite(paths.sessionScript, sessionStartScript());
  await atomicWrite(paths.compactScript, preCompactScript());
}

export async function installClaudeHooks({ memoryRoot, home, logger }) {
  const paths = clientHookPaths({ memoryRoot, home });
  await writeScripts(paths);
  const settings = await readSettings(paths.claudeSettings);
  addHandler(settings, 'SessionStart', 'startup|resume|clear|compact|fork', paths.sessionScript);
  addHandler(settings, 'PreCompact', 'manual|auto', paths.compactScript);
  await fsp.mkdir(path.dirname(paths.claudeSettings), { recursive: true });
  await atomicWrite(paths.claudeSettings, `${JSON.stringify(settings, null, 2)}\n`);
  logger?.info(`claude hooks installed: ${paths.claudeSettings}`);
  return { target: 'claude', installed: true, settingsPath: paths.claudeSettings };
}

export async function removeClaudeHooks({ memoryRoot, home, logger }) {
  const paths = clientHookPaths({ memoryRoot, home });
  const settings = await readSettings(paths.claudeSettings);
  if (removeHandlers(settings, [paths.sessionScript, paths.compactScript])) {
    await atomicWrite(paths.claudeSettings, `${JSON.stringify(settings, null, 2)}\n`);
  }
  await fsp.rm(paths.sessionScript, { force: true }).catch(() => {});
  await fsp.rm(paths.compactScript, { force: true }).catch(() => {});
  logger?.info(`claude hooks removed: ${paths.claudeSettings}`);
  return { target: 'claude', installed: false, settingsPath: paths.claudeSettings };
}

export async function installOpencodePlugin({ memoryRoot, home, logger }) {
  const paths = clientHookPaths({ memoryRoot, home });
  await fsp.mkdir(paths.opencodeDir, { recursive: true });
  await atomicWrite(paths.opencodeFile, opencodePlugin());
  logger?.info(`opencode plugin installed: ${paths.opencodeFile}`);
  return { target: 'opencode', installed: true, settingsPath: paths.opencodeFile };
}

export async function removeOpencodePlugin({ memoryRoot, home, logger }) {
  const paths = clientHookPaths({ memoryRoot, home });
  await fsp.rm(paths.opencodeFile, { force: true });
  logger?.info(`opencode plugin removed: ${paths.opencodeFile}`);
  return { target: 'opencode', installed: false, settingsPath: paths.opencodeFile };
}

export async function clientHookStatus({ memoryRoot, home }) {
  const paths = clientHookPaths({ memoryRoot, home });
  let claudeInstalled = false;
  let error = null;
  try {
    const settings = await readSettings(paths.claudeSettings);
    claudeInstalled = settingsUseScript(settings, paths.sessionScript);
  } catch (caught) {
    error = caught.message;
  }
  return {
    claude: {
      installed: claudeInstalled,
      scriptsExist:
        fs.existsSync(paths.sessionScript) && fs.existsSync(paths.compactScript),
      settingsPath: paths.claudeSettings,
      scripts: [paths.sessionScript, paths.compactScript],
      error,
    },
    opencode: {
      installed: fs.existsSync(paths.opencodeFile),
      settingsPath: paths.opencodeFile,
      error: null,
    },
  };
}

export async function installClientHook({ target, memoryRoot, home, logger }) {
  if (target === 'claude') {
    return installClaudeHooks({ memoryRoot, home, logger });
  }
  if (target === 'opencode') {
    return installOpencodePlugin({ memoryRoot, home, logger });
  }
  throw new ClientHookError(`unknown hook target: ${target}`, 'unknown-target');
}

export async function removeClientHook({ target, memoryRoot, home, logger }) {
  if (target === 'claude') {
    return removeClaudeHooks({ memoryRoot, home, logger });
  }
  if (target === 'opencode') {
    return removeOpencodePlugin({ memoryRoot, home, logger });
  }
  throw new ClientHookError(`unknown hook target: ${target}`, 'unknown-target');
}
