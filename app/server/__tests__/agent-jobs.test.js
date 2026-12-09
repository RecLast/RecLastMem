import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createAgentJobs } from '../agent-jobs.js';

function fakeChild() {
  const child = new EventEmitter();
  child.pid = 4321;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
  };
  return child;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

function startJob(jobs, overrides = {}) {
  return jobs.start({
    batch: 'batch-1',
    agentKey: 'opencode',
    agentLabel: 'OpenCode',
    bin: 'opencode',
    args: ['run', '--auto', '--format', 'json', 'prompt'],
    json: true,
    files: [{ path: 'a.md' }, { path: 'notes/b.md' }],
    ...overrides,
  });
}

test('an agent job streams structured lines, tool calls and file progress', async () => {
  const child = fakeChild();
  const jobs = createAgentJobs({
    memoryRoot: os.tmpdir(),
    spawnImpl: () => child,
  });

  const started = startJob(jobs);
  assert.equal(started.job.status, 'running');
  assert.equal(started.job.filesTotal, 2);

  child.stdout.write('{"type":"step_start","sessionID":"ses_1","part":{}}\n');
  child.stdout.write(
    '{"type":"tool_use","part":{"tool":"memory_read","state":{"input":{"path":"_import/batch-1/a.md"},"output":"# hi"}}}\n',
  );
  await tick();
  await tick();

  const mid = jobs.get(started.job.id, 0);
  assert.equal(mid.job.filesRead, 1);
  assert.equal(mid.job.progress, 50);
  assert.equal(mid.job.toolCalls, 1);
  assert.equal(mid.job.sessionId, 'ses_1');
  assert.ok(mid.lines.some((line) => line.stream === 'tool' && line.text.includes('memory_read')));
  assert.ok(mid.lines.some((line) => line.text.includes('# hi')));

  child.emit('close', 0);
  await tick();

  const done = jobs.get(started.job.id, 0);
  assert.equal(done.job.status, 'succeeded');
  assert.equal(done.job.progress, 100);
  assert.equal(jobs.active().job, null);
  assert.equal(jobs.latest('batch-1').job.id, started.job.id);
});

test('active can return the summary without the log lines', () => {
  const child = fakeChild();
  const jobs = createAgentJobs({ memoryRoot: os.tmpdir(), spawnImpl: () => child });
  const started = startJob(jobs);
  const active = jobs.active(Number.MAX_SAFE_INTEGER);
  assert.equal(active.job.id, started.job.id);
  assert.equal(active.lines.length, 0);
  child.emit('close', 0);
});

test('a runner job exposes file progress and can be stopped', async () => {
  const jobs = createAgentJobs({ memoryRoot: os.tmpdir(), spawnImpl: () => fakeChild() });
  let release;
  const started = jobs.startRunner({
    batch: 'batch-runner',
    agentLabel: 'OpenCode',
    filesTotal: 4,
    run: async (job) => {
      job.progress({ filesRead: 2, failedCount: 1, noChangeCount: 1, currentFile: 'c.md' });
      await new Promise((resolve) => {
        release = resolve;
      });
    },
  });

  await tick();
  const mid = jobs.get(started.job.id, 0);
  assert.equal(mid.job.filesRead, 2);
  assert.equal(mid.job.filesFailed, 1);
  assert.equal(mid.job.filesNoChange, 1);
  assert.equal(mid.job.currentFile, 'c.md');

  jobs.stop(started.job.id);
  release();
  await tick();
  await tick();

  const done = jobs.get(started.job.id, 0);
  assert.equal(done.job.status, 'cancelled');
});

test('a second job is refused while one is running', () => {
  const child = fakeChild();
  const jobs = createAgentJobs({ memoryRoot: os.tmpdir(), spawnImpl: () => child });
  const first = startJob(jobs);
  const second = startJob(jobs);
  assert.equal(second.error, 'agent-busy');
  assert.equal(second.job.id, first.job.id);
  child.emit('close', 0);
});

test('stop marks the job stopping and ends it as cancelled', async () => {
  const child = fakeChild();
  const spawned = [];
  const jobs = createAgentJobs({
    memoryRoot: os.tmpdir(),
    spawnImpl: (file) => {
      spawned.push(file);
      return file === 'taskkill' ? new EventEmitter() : child;
    },
  });

  const started = startJob(jobs, { json: false, files: [] });
  const stopped = jobs.stop(started.job.id);
  assert.equal(stopped.stopping, true);
  assert.equal(stopped.job.status, 'stopping');
  assert.ok(spawned.includes('taskkill') || child.killed);

  child.emit('close', 1);
  await tick();

  const done = jobs.get(started.job.id, 0);
  assert.equal(done.job.status, 'cancelled');
});
