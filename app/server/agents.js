import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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
  {
    key: 'claude',
    label: 'Claude Code',
    bin: 'claude',
    args: (prompt) => ['-p', prompt],
    login: ['auth', 'login'],
    loginUrl: 'https://claude.ai/login',
    docs: 'https://docs.anthropic.com/en/docs/claude-code',
    authCheck: {
      args: ['auth', 'status'],
      parse: (text) => {
        try {
          return JSON.parse(text).loggedIn === true;
        } catch {
          return false;
        }
      },
    },
  },
  {
    key: 'codex',
    label: 'Codex',
    bin: 'codex',
    args: (prompt) => ['exec', prompt],
    login: ['login'],
    loginUrl: 'https://chatgpt.com',
    docs: 'https://github.com/openai/codex',
  },
  {
    key: 'antigravity',
    label: 'Antigravity',
    bin: 'antigravity',
    args: null,
    login: null,
    loginUrl: 'https://antigravity.google',
    docs: 'https://antigravity.google',
  },
  {
    key: 'opencode',
    label: 'OpenCode',
    bin: 'opencode',
    // The desktop app ships a usable CLI outside PATH.
    candidates: () => [
      process.env.LOCALAPPDATA &&
        path.join(
          process.env.LOCALAPPDATA,
          'Programs',
          'ai.opencode.desktop',
          'resources',
          'opencode-cli.exe',
        ),
      process.env.LOCALAPPDATA &&
        path.join(process.env.LOCALAPPDATA, 'Programs', 'opencode', 'opencode.exe'),
    ],
    // --auto approves tool use that is not explicitly denied. Without it a
    // headless run waits forever for an interactive permission prompt.
    args: (prompt, options = {}) => [
      'run',
      '--auto',
      ...(options.json ? ['--format', 'json'] : []),
      prompt,
    ],
    login: ['auth', 'login'],
    loginUrl: 'https://opencode.ai',
    docs: 'https://opencode.ai/docs',
    authCheck: {
      args: ['auth', 'list'],
      // `opencode auth list` prints one line per stored credential.
      parse: (text) => /\bstored\b|\bapi key\b/i.test(String(text ?? '')),
    },
  },
  {
    key: 'cursor',
    label: 'Cursor',
    bin: 'cursor-agent',
    args: (prompt) => ['-p', prompt],
    login: ['login'],
    loginUrl: 'https://cursor.com/login',
    docs: 'https://cursor.com',
    authCheck: {
      args: ['status'],
      parse: (text) => {
        const value = String(text ?? '');
        return /logged in|login successful/i.test(value) && !/not logged|not authenticated|login required/i.test(value);
      },
    },
  },
];

/** npm installs .cmd shims on Windows; they need cmd.exe to run. */
function isCommandShim(bin) {
  return process.platform === 'win32' && /\.(cmd|bat)$/i.test(String(bin ?? ''));
}

function commandFor(bin, args) {
  if (isCommandShim(bin)) {
    return { file: 'cmd.exe', args: ['/d', '/s', '/c', bin, ...args] };
  }
  return { file: bin, args };
}

/** Runs a tool even when it is a Windows .cmd shim. */
export function execAgent(exec, bin, args, options) {
  const command = commandFor(bin, args);
  return exec(command.file, command.args, options);
}

/** Finds a tool on PATH. Never throws. */
async function pathMatches(bin, exec) {
  try {
    const command =
      process.platform === 'win32'
        ? { file: 'where', args: [bin] }
        : { file: 'which', args: ['-a', bin] };
    const { stdout } = await exec(command.file, command.args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    return String(stdout ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Resolves the executable for an agent. Explicit candidates (such as the CLI
 * bundled with the OpenCode desktop app) come first, then PATH. This avoids
 * mistaking a same-named GUI executable for a CLI.
 */
export async function resolveAgentBin(agent, { exec = execFileAsync } = {}) {
  for (const candidate of agent.candidates?.() ?? []) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  const matches = await pathMatches(agent.bin, exec);
  return (
    matches.find((file) => /\.exe$/i.test(file)) ??
    matches.find((file) => /\.(cmd|bat)$/i.test(file)) ??
    matches.find((file) => /\.ps1$/i.test(file)) ??
    matches[0] ??
    null
  );
}

const LIMIT_PATTERN =
  /rate.?limit|quota|usage limit|too many requests|\b429\b|limit reached|exceeded|insufficient|credit/i;

export function isLimitError(text) {
  return LIMIT_PATTERN.test(String(text ?? ''));
}

/**
 * Detects installed command line tools. Never throws: a missing tool is a
 * normal state, reported as installed:false. A tool is only "installed" when
 * its executable was actually resolved, so a same-named GUI app cannot make a
 * missing CLI look available.
 */
export async function detectAgents({ exec = execFileAsync, catalogue = AGENT_CATALOGUE } = {}) {
  const options = { encoding: 'utf8', windowsHide: true, timeout: 10_000 };
  const results = await Promise.all(
    catalogue.map(async (agent) => {
      let bin = null;
      let version = null;
      let runnable = false;

      try {
        const { stdout } = await exec(agent.bin, ['--version'], options);
        bin = agent.bin;
        version = String(stdout ?? '').trim().split(/\r?\n/)[0].slice(0, 60);
        runnable = true;
      } catch {
        bin = await resolveAgentBin(agent, { exec });
        if (bin) {
          try {
            const { stdout } = await execAgent(exec, bin, ['--version'], options);
            version = String(stdout ?? '').trim().split(/\r?\n/)[0].slice(0, 60);
            runnable = true;
          } catch {
            runnable = false;
          }
        }
      }

      return {
        key: agent.key,
        label: agent.label,
        installed: Boolean(bin),
        runnable,
        path: bin,
        version,
        // Prompts are passed as command line arguments. That is not safe for
        // .cmd/.bat shims, so those stay interactive-only.
        headless: Boolean(agent.args) && runnable && !isCommandShim(bin),
      };
    }),
  );
  return results;
}

/**
 * Asks a CLI for its real authentication state where the vendor exposes one.
 * A failed command may still carry the status JSON on stdout.
 */
export async function verifyAgentAuth({
  key,
  bin = null,
  exec = execFileAsync,
  catalogue = AGENT_CATALOGUE,
} = {}) {
  const agent = catalogue.find((item) => item.key === key);
  if (!agent) {
    return { supported: false, error: 'unknown-agent' };
  }
  if (!agent.authCheck) {
    return { supported: false, key };
  }
  try {
    const { stdout } = await execAgent(exec, bin ?? agent.bin, agent.authCheck.args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15_000,
    });
    return { supported: true, key, signedIn: agent.authCheck.parse(stdout) };
  } catch (error) {
    const text = `${error?.stdout ?? ''}\n${error?.stderr ?? ''}`;
    return {
      supported: true,
      key,
      signedIn: agent.authCheck.parse(text),
      detail: String(error?.message ?? '').slice(0, 200),
    };
  }
}

export function orderAgents({
  detected = [],
  signedIn = {},
  order = [],
  defaultKey = null,
} = {}) {
  const installed = new Map(detected.map((agent) => [agent.key, agent]));
  const eligible = Object.keys(signedIn).filter((key) => {
    const agent = installed.get(key);
    return signedIn[key] === true && agent?.installed === true && agent?.headless === true;
  });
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
    const detected = typeof candidate === 'string' ? null : candidate;
    const key = detected?.key ?? candidate;
    const agent = byKey.get(key);
    if (!agent) {
      continue;
    }
    if (!agent.args || detected?.headless === false) {
      attempts.push({ agent: agent.key, skipped: 'no-headless-mode' });
      continue;
    }
    const bin = detected?.path ?? agent.bin;
    try {
      const { stdout } = await execAgent(exec, bin, agent.args(prompt), {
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
        const detail =
          error?.code === 'ENOENT'
            ? 'command not found'
            : String(error?.message ?? 'failed').slice(0, 200);
        throw new AgentError(`${agent.label}: ${detail}`, 'agent-failed');
      }
    }
  }

  throw new AgentError('no agent could run the distillation', 'no-agent');
}
