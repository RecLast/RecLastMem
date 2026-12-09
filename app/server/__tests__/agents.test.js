import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AGENT_CATALOGUE,
  AgentError,
  detectAgents,
  isLimitError,
  orderAgents,
  runWithAgents,
} from '../agents.js';

test('detectAgents reports installed tools and never throws', async () => {
  const exec = async (bin) => {
    if (bin === 'claude') {
      return { stdout: '1.2.3\nmore' };
    }
    throw new Error('not found');
  };
  const detected = await detectAgents({ exec });
  const claude = detected.find((agent) => agent.key === 'claude');
  const codex = detected.find((agent) => agent.key === 'codex');
  assert.equal(claude.installed, true);
  assert.equal(claude.version, '1.2.3');
  assert.equal(codex.installed, false);
  assert.equal(detected.length, AGENT_CATALOGUE.length);
});

test('ordering uses the login order and puts the default first', () => {
  const detected = [
    { key: 'claude', label: 'Claude Code', installed: true, headless: true },
    { key: 'cursor', label: 'Cursor', installed: true, headless: true },
    { key: 'codex', label: 'Codex', installed: false, headless: false },
  ];
  const ordered = orderAgents({
    detected,
    signedIn: { claude: true, cursor: true, codex: true },
    order: ['claude', 'cursor'],
    defaultKey: 'cursor',
  });
  assert.deepEqual(ordered.map((agent) => agent.key), ['cursor', 'claude']);
});

test('agents that are not signed in or not installed are left out', () => {
  const detected = [
    { key: 'claude', label: 'Claude Code', installed: true, headless: true },
    { key: 'cursor', label: 'Cursor', installed: false, headless: false },
  ];
  const ordered = orderAgents({
    detected,
    signedIn: { claude: false, cursor: true },
    order: [],
  });
  assert.deepEqual(ordered.map((agent) => agent.key), []);
});

test('opencode runs non-interactively so tool permissions cannot block it', () => {
  const opencode = AGENT_CATALOGUE.find((agent) => agent.key === 'opencode');
  assert.deepEqual(opencode.args('hello'), ['run', '--auto', 'hello']);
});

test('the resolved executable path is used, not the bare command name', async () => {
  let seen = null;
  const exec = async (bin) => {
    seen = bin;
    return { stdout: 'ok' };
  };
  const result = await runWithAgents({
    prompt: 'distill',
    candidates: [{ key: 'opencode', path: 'C:\\tools\\opencode-cli.exe', headless: true }],
    exec,
  });
  assert.equal(result.agent, 'opencode');
  assert.equal(seen, 'C:\\tools\\opencode-cli.exe');
});

test('a detected agent without a headless mode is skipped', async () => {
  const exec = async () => ({ stdout: 'ok' });
  const result = await runWithAgents({
    prompt: 'distill',
    candidates: [
      { key: 'cursor', path: 'cursor-agent.cmd', headless: false },
      { key: 'claude', path: 'claude', headless: true },
    ],
    exec,
  });
  assert.equal(result.agent, 'claude');
  assert.equal(result.attempts[0].skipped, 'no-headless-mode');
});

test('a rate limit moves to the next agent', async () => {
  const exec = async (bin) => {
    if (bin === 'claude') {
      const error = new Error('rate limit reached');
      error.stderr = '429 too many requests';
      throw error;
    }
    return { stdout: 'distilled' };
  };
  const result = await runWithAgents({
    prompt: 'distill',
    candidates: ['claude', 'cursor'],
    exec,
  });
  assert.equal(result.agent, 'cursor');
  assert.equal(result.output, 'distilled');
  assert.equal(result.attempts[0].failed, 'limit');
});

test('a hard failure stops instead of silently switching agents', async () => {
  const exec = async () => {
    throw new Error('authentication failed');
  };
  await assert.rejects(
    () => runWithAgents({ prompt: 'distill', candidates: ['claude', 'cursor'], exec }),
    (error) => error instanceof AgentError && error.code === 'agent-failed',
  );
});

test('agents without a headless mode are skipped', async () => {
  const exec = async () => ({ stdout: 'ok' });
  const result = await runWithAgents({
    prompt: 'distill',
    candidates: ['antigravity', 'claude'],
    exec,
  });
  assert.equal(result.agent, 'claude');
  assert.equal(result.attempts[0].skipped, 'no-headless-mode');
});

test('isLimitError recognises common messages', () => {
  assert.equal(isLimitError('You have hit your usage limit'), true);
  assert.equal(isLimitError('HTTP 429'), true);
  assert.equal(isLimitError('all good'), false);
});
