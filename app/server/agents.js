import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Finds a tool on PATH, including Windows .ps1 shims that `where` ignores.
 * Returns { found, runnable } where runnable is false for shims.
 */
function probePath(bin) {
  const dirs = String(process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  // Tools installed per-user often sit outside PATH; check the usual homes too.
  for (const extra of [process.env.LOCALAPPDATA, process.env.APPDATA]) {
    if (!extra) {
      continue;
    }
    dirs.push(
      extra,
      path.join(extra, 'Programs'),
      path.join(extra, 'Programs', bin),
      path.join(extra, 'Programs', bin, 'bin'),
      path.join(extra, 'npm'),
    );
  }
  for (const base of ['C:\\Program Files', 'C:\\Program Files (x86)']) {
    dirs.push(base, path.join(base, 'nodejs'), path.join(base, bin));
  }
  const extensions = [...String(process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';'), '.ps1'];
  const hasFile = (dir, extension) =>
    fs.existsSync(path.join(dir, `${bin}${extension.toLowerCase()}`)) ||
    fs.existsSync(path.join(dir, `${bin}${extension.toUpperCase()}`));
  for (const dir of dirs) {
    for (const extension of extensions) {
      if (hasFile(dir, extension)) {
        return { found: true, runnable: extension.toLowerCase() !== '.ps1' };
      }
    }
  }
  // Some installers bury the CLI one level down (Programs\<Product>\...).
  for (const base of [process.env.LOCALAPPDATA, process.env.APPDATA]) {
    const programs = base ? path.join(base, 'Programs') : null;
    if (!programs || !fs.existsSync(programs)) {
      continue;
    }
    for (const entry of fs.readdirSync(programs, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      for (const sub of [path.join(programs, entry.name), path.join(programs, entry.name, 'bin')]) {
        for (const extension of extensions) {
          if (hasFile(sub, extension)) {
            return { found: true, runnable: extension.toLowerCase() !== '.ps1' };
          }
        }
      }
    }
  }
  return { found: false, runnable: false };
}

export class AgentError extends Error {
  constructor(message, code = 'agent-error') {
    super(message);
    this.name = 'AgentError';
    this.code = code;
  }
}

/**
 * The five clients RecLastMem supports. `args` builds the headless prompt for
 * scheduled distillation; null means the client has no verified headless mode
 * yet and can only be used interactively (plan 12.1, 12.3).
 */
export const AGENT_CATALOGUE = [
  { key: 'claude', label: 'Claude Code', bin: 'claude', args: (prompt) => ['-p', prompt], login: null, docs: 'https://docs.anthropic.com/en/docs/claude-code' },
  { key: 'codex', label: 'Codex', bin: 'codex', args: (prompt) => ['exec', prompt], login: ['login'], docs: 'https://github.com/openai/codex' },
  { key: 'antigravity', label: 'Antigravity', bin: 'antigravity', args: null, login: null, docs: 'https://antigravity.google' },
  { key: 'opencode', label: 'OpenCode', bin: 'opencode', args: (prompt) => ['run', prompt], login: ['auth', 'login'], docs: 'https://opencode.ai' },
  { key: 'cursor', label: 'Cursor', bin: 'cursor-agent', args: (prompt) => ['-p', prompt], login: ['login'], docs: 'https://cursor.com' },
];

const LIMIT_PATTERN = /rate.?limit|quota|usage limit|too many requests|\b429\b|limit reached|exceeded/i;

export function isLimitError(text) {
  return LIMIT_PATTERN.test(String(text ?? ''));
}

/**
 * Detects installed command line tools. Never throws: a missing tool is a
 * normal state, reported as installed:false.
 */
export async function detectAgents({ exec = execFileAsync, catalogue = AGENT_CATALOGUE } = {}) {
  const results = await Promise.all(
    catalogue.map(async (agent) => {
      try {
        const { stdout } = await exec(agent.bin, ['--version'], {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 10_000,
        });
        const version = String(stdout ?? '').trim().split(/\r?\n/)[0].slice(0, 60);
        return { key: agent.key, label: agent.label, installed: true, version, headless: Boolean(agent.args) };
      } catch {
        // Windows shims such as cursor-agent.ps1 cannot be executed directly,
        // so at least detect that the tool exists and mark it manual-only.
        let probe = { found: false, runnable: false };
        try {
          const { stdout } = await exec('where', [agent.bin], {
            encoding: 'utf8',
            windowsHide: true,
            timeout: 5000,
          });
          probe = { found: String(stdout ?? '').trim().length > 0, runnable: false };
        } catch {
          probe = probePath(agent.bin);
        }
        return {
          key: agent.key,
          label: agent.label,
          installed: probe.found,
          version: null,
          headless: Boolean(agent.args) && probe.runnable,
        };
      }
    }),
  );
  return results;
}

/**
 * Ordering is the login order the user chose (plan 12.3): only agents that are
 * installed, signed in and chosen in settings take part. The default goes first.
 */
export function orderAgents({
  detected = [],
  signedIn = {},
  order = [],
  defaultKey = null,
} = {}) {
  const installed = new Map(detected.map((agent) => [agent.key, agent]));
  const eligible = Object.keys(signedIn).filter(
    (key) => signedIn[key] === true && installed.get(key)?.installed === true,
  );
  const rank = (key) => {
    if (key === defaultKey) {
      return -1;
    }
    const index = order.indexOf(key);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  return eligible
    .map((key) => installed.get(key))
    .sort((left, right) => rank(left.key) - rank(right.key) || left.label.localeCompare(right.label));
}

/**
 * Runs the distillation prompt on the first agent that answers. A rate limit
 * moves to the next agent; any other failure stops (plan 12.3).
 */
export async function runWithAgents({
  prompt,
  candidates,
  exec = execFileAsync,
  timeoutMs = 300_000,
  catalogue = AGENT_CATALOGUE,
}) {
  const byKey = new Map(catalogue.map((agent) => [agent.key, agent]));
  const attempts = [];

  for (const candidate of candidates) {
    const agent = byKey.get(candidate.key ?? candidate);
    if (!agent) {
      continue;
    }
    if (!agent.args) {
      attempts.push({ agent: agent.key, skipped: 'no-headless-mode' });
      continue;
    }
    try {
      const { stdout } = await exec(agent.bin, agent.args(prompt), {
        encoding: 'utf8',
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
      });
      return { agent: agent.key, output: String(stdout ?? ''), attempts };
    } catch (error) {
      const text = `${error?.message ?? ''}\n${error?.stdout ?? ''}\n${error?.stderr ?? ''}`;
      attempts.push({ agent: agent.key, failed: isLimitError(text) ? 'limit' : 'error' });
      if (!isLimitError(text)) {
        throw new AgentError(`${agent.label}: ${String(error.message ?? 'failed').slice(0, 200)}`, 'agent-failed');
      }
    }
  }

  throw new AgentError('no agent could run the distillation', 'no-agent');
}
