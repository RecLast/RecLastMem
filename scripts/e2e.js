#!/usr/bin/env node
/**
 * End-to-end check against a real server process and a throwaway memory root.
 * Covers: first run, HTTP API, distillation, conflict resolution, archive.
 *
 * Usage: npm run e2e
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');
const port = 47900 + Math.floor(Math.random() * 80);
const base = `http://127.0.0.1:${port}`;

let failures = 0;
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? ` - ${detail}` : ''}`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let token = '';

function rawRequest(url, headers) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const request = http.request(
      { hostname: target.hostname, port: target.port, path: target.pathname, headers },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    );
    request.on('error', reject);
    request.end();
  });
}

async function waitForHealth(timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) {
        return true;
      }
    } catch {
      // Not up yet.
    }
    await sleep(300);
  }
  return false;
}

async function json(url, options = {}) {
  const headers = { 'x-reclastmem-token': token, ...(options.headers ?? {}) };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }

  const response = await fetch(`${base}${url}`, { ...options, headers });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${url} -> ${response.status} ${JSON.stringify(body)}`);
  }
  return body;
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-e2e-'));
const memoryRoot = path.join(work, 'memory');
const configDir = path.join(work, 'config');
fs.mkdirSync(configDir, { recursive: true });
fs.writeFileSync(
  path.join(configDir, 'config.json'),
  JSON.stringify(
    { version: 1, memoryRoot, port, host: '127.0.0.1', language: 'en', theme: 'dark' },
    null,
    2,
  ),
  'utf8',
);

const server = spawn(process.execPath, [path.join(repoRoot, 'app', 'server', 'index.js')], {
  cwd: repoRoot,
  env: { ...process.env, RECLASTMEM_CONFIG_DIR: configDir, NODE_ENV: 'test' },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let stderr = '';
server.stderr.on('data', (chunk) => {
  stderr += chunk.toString();
});

try {
  const healthy = await waitForHealth();
  check('server starts and answers /api/health', healthy, stderr.slice(-400));
  if (!healthy) {
    throw new Error('server did not start');
  }

  // The token is injected into index.html, not exposed by an API route.
  const pageHtml = await (await fetch(`${base}/`)).text();
  const match = /<meta name="reclastmem-token" content="([^"]+)"/.exec(pageHtml);
  check('dashboard HTML carries the token meta tag', Boolean(match));
  token = match?.[1] ?? '';

  const session = await json('/api/session', {
    headers: { 'x-reclastmem-token': token },
  });
  check('session payload does not expose the token', session.token === undefined);

  const headers = { 'content-type': 'application/json', 'x-reclastmem-token': token };

  const noToken = await fetch(`${base}/api/tree`);
  check('API rejects requests without a token', noToken.status === 401);

  const badHostStatus = await rawRequest(`${base}/api/tree`, {
    host: 'evil.example:1',
    'x-reclastmem-token': token,
  });
  check('API rejects a foreign Host header', badHostStatus === 421, String(badHostStatus));

  check('first run initialises the memory root', fs.existsSync(path.join(memoryRoot, 'AGENTS.md')));
  check('git repository created', fs.existsSync(path.join(memoryRoot, '.git')));
  check(
    'daily notes are ignored by git',
    fs.readFileSync(path.join(memoryRoot, '.gitignore'), 'utf8').includes('inbox/'),
  );

  // 1. Agent writes a note (same file shape as memory_log).
  fs.writeFileSync(
    path.join(memoryRoot, 'inbox', '2026-11-27.md'),
    '### 10:00 | cursor | demo\n- Auth: switch to JWT.\n',
    'utf8',
  );

  const started = await json('/api/distill/start', { method: 'POST', headers, body: '{}' });
  check('distill start freezes one batch', started.batches.length === 1, JSON.stringify(started));
  const batch = started.batches[0]?.batch;
  check('batch id is dated', /^2026-11-27-\d{3}$/.test(batch ?? ''), String(batch));

  const detail = await json(`/api/distill/${batch}`);
  check('batch content is readable', detail.content.includes('switch to JWT'));

  // 2. Agent proposes a change (same shape as memory_propose output).
  fs.writeFileSync(
    path.join(memoryRoot, 'proposals', `${batch}.json`),
    JSON.stringify({
      batch,
      status: 'pending',
      changes: [
        {
          action: 'append',
          target: 'departments/software/_base.md',
          anchor: '## Review checklist',
          content: '- [ ] Auth flow reviewed',
          sources: ['inbox/2026-11-27.md#10:00'],
        },
      ],
    }),
    'utf8',
  );

  const applied = await json(`/api/distill/${batch}/apply`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ decisions: {} }),
  });
  check('proposal applies without conflicts', applied.complete === true, JSON.stringify(applied));
  check(
    'canonical file updated',
    fs.readFileSync(path.join(memoryRoot, 'departments', 'software', '_base.md'), 'utf8').includes('Auth flow reviewed'),
  );
  check('batch removed after apply', !fs.existsSync(path.join(memoryRoot, 'inbox', 'processing', `${batch}.md`)));

  // 3. Conflict path.
  fs.writeFileSync(
    path.join(memoryRoot, 'inbox', '2026-11-28.md'),
    '### 09:00 | opencode | demo\n- Auth: use sessions instead.\n',
    'utf8',
  );
  const second = await json('/api/distill/start', { method: 'POST', headers, body: '{}' });
  const conflictBatch = second.batches[0]?.batch;

  fs.writeFileSync(
    path.join(memoryRoot, 'proposals', `${conflictBatch}.json`),
    JSON.stringify({
      batch: conflictBatch,
      status: 'pending',
      changes: [
        {
          action: 'append',
          target: 'departments/software/_base.md',
          anchor: '## Review checklist',
          content: '- [ ] Session auth reviewed',
          conflict: { existing: 'JWT auth reviewed', incoming: 'Session auth reviewed' },
        },
      ],
    }),
    'utf8',
  );

  const held = await json(`/api/distill/${conflictBatch}/apply`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ decisions: {} }),
  });
  check('conflict is held for a decision', held.complete === false && held.pending.length === 1);

  const resolved = await json(`/api/distill/${conflictBatch}/apply`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ decisions: { 0: 'both' } }),
  });
  check('conflict resolution completes the batch', resolved.complete === true);
  const softwareBase = fs.readFileSync(
    path.join(memoryRoot, 'departments', 'software', '_base.md'),
    'utf8',
  );
  check(
    'both decisions are kept',
    softwareBase.includes('No secrets in code') && softwareBase.includes('Session auth reviewed'),
  );

  const gitStatus = await json('/api/git/status');
  check('git sees the memory changes', gitStatus.changes.length > 0, JSON.stringify(gitStatus.changes));

  check('health checkup runs', (await json('/api/health/checkup', { method: 'POST', headers, body: '{}' })).summary.files > 0);

  const page = await fetch(`${base}/`);
  check('dashboard is served', page.ok && (await page.text()).includes('id="root"'));

  // --- Acceptance walkthrough: department, project, agent note, distillation ---
  const department = await json('/api/departments', {
    method: 'POST',
    body: JSON.stringify({ id: 'video', name: 'Video', description: 'Video work' }),
  });
  check('a department can be created from the UI API', department.created === 'video');

  const project = await json('/api/projects', {
    method: 'POST',
    body: JSON.stringify({
      slug: 'acceptance',
      name: 'Acceptance',
      goal: 'Walkthrough',
      departments: ['video'],
    }),
  });
  check('a project can be created with a department link', project.created === 'acceptance');
  check(
    'project index records the department',
    fs.readFileSync(path.join(memoryRoot, 'projects', 'acceptance', 'index.md'), 'utf8').includes('departments: [video]'),
  );

  const mcp = async (body) => {
    const response = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-11-25',
      },
      body: JSON.stringify(body),
    });
    return response.json();
  };

  const init = await mcp({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'cursor', version: '1.0' },
    },
  });
  check('an agent can initialize over MCP with the token', Boolean(init.result?.serverInfo));

  const logged = await mcp({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: {
      name: 'memory_log',
      arguments: { agent: 'cursor', project: 'acceptance', text: 'Acceptance note from an agent.' },
    },
  });
  check('an agent can log a note over MCP', logged.result?.isError !== true);

  const started2 = await json('/api/distill/start', { method: 'POST', body: '{}' });
  const acceptBatch = started2.batches[0]?.batch;
  check('the agent note becomes a distillation batch', Boolean(acceptBatch));

  fs.writeFileSync(
    path.join(memoryRoot, 'proposals', `${acceptBatch}.json`),
    JSON.stringify({
      batch: acceptBatch,
      status: 'pending',
      changes: [
        {
          action: 'append',
          target: 'projects/acceptance/decisions.md',
          anchor: '## Example decision title',
          content: '- Acceptance note approved.',
          sources: [`inbox/processing/${acceptBatch}.md`],
        },
      ],
    }),
    'utf8',
  );

  const accepted = await json(`/api/distill/${acceptBatch}/apply`, {
    method: 'POST',
    body: JSON.stringify({ decisions: {} }),
  });
  check('the proposal applies and the batch closes', accepted.complete === true);
  check(
    'the decision lands in the project file',
    fs.readFileSync(path.join(memoryRoot, 'projects', 'acceptance', 'decisions.md'), 'utf8').includes('Acceptance note approved.'),
  );

  const clients = await json('/api/clients');
  check('the agent is recorded on the dashboard', clients.clients?.some((entry) => entry.name === 'cursor'));

  const selfTest = await json('/api/mcp/test', { method: 'POST', body: '{}' });
  check('the built-in connection test passes', selfTest.ok === true && selfTest.tools?.includes('project_scan'));
} catch (error) {
  failures += 1;
  console.log(`FAIL  unexpected error: ${error.message}`);
  if (stderr) {
    console.log(stderr.slice(-1000));
  }
} finally {
  server.kill();
  await sleep(300);
  fs.rmSync(work, { recursive: true, force: true });
}

console.log(failures === 0 ? '\nE2E passed.' : `\n${failures} E2E check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
