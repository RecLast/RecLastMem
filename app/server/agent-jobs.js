import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAX_JOBS = 20;
const MAX_LINES = 3000;
const MAX_LINE_CHARS = 2000;
const MAX_TRACKED_FILES = 2000;
const JOB_TIMEOUT = 30 * 60_000;

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

function stripAnsi(value) {
  return String(value ?? '')
    .replace(ANSI, '')
    .replace(/\r/g, '');
}

function preview(value, size = 240) {
  const text = stripAnsi(typeof value === 'string' ? value : JSON.stringify(value))
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > size ? `${text.slice(0, size)}…` : text;
}

function summarizeInput(input) {
  if (!input || typeof input !== 'object') {
    return preview(input, 160);
  }
  for (const key of ['command', 'path', 'file', 'batch', 'query', 'target', 'name', 'title', 'pattern']) {
    if (typeof input[key] === 'string' && input[key].trim()) {
      return preview(`${key}=${input[key]}`, 180);
    }
  }
  return preview(input, 180);
}

function formatClock(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Runs agent CLIs as background jobs with a live line buffer and a stop switch.
 * A job keeps running when the browser tab closes; the client polls its lines.
 */
export function createAgentJobs({ memoryRoot, logger, spawnImpl = spawn }) {
  const jobs = new Map();
  const order = [];
  let activeId = null;

  function countProposals() {
    try {
      return fs
        .readdirSync(path.join(memoryRoot, 'proposals'))
        .filter((name) => name.endsWith('.json')).length;
    } catch {
      return 0;
    }
  }

  function summary(job) {
    const end = job.endedAt ? Date.parse(job.endedAt) : Date.now();
    const finished = job.runner
      ? (job.filesRead ?? 0) + (job.failedCount ?? 0)
      : job.touched.size;
    const progress =
      job.status === 'succeeded'
        ? 100
        : job.filesTotal > 0
          ? Math.min(99, Math.round((finished / job.filesTotal) * 100))
          : null;
    return {
      id: job.id,
      batch: job.batch,
      agentKey: job.agentKey,
      agentLabel: job.agentLabel,
      status: job.status,
      startedAt: job.startedAt,
      endedAt: job.endedAt,
      elapsedMs: Math.max(0, end - Date.parse(job.startedAt)),
      exitCode: job.exitCode,
      error: job.error,
      sessionId: job.sessionId ?? null,
      filesTotal: job.filesTotal,
      filesRead: job.runner ? job.filesRead ?? 0 : job.touched.size,
      filesFailed: job.failedCount ?? 0,
      filesNoChange: job.noChangeCount ?? 0,
      currentFile: job.currentFile ?? null,
      progress,
      steps: job.steps,
      toolCalls: job.toolCalls,
      proposalsBefore: job.proposalsBefore,
      proposalsAfter: job.proposalsAfter,
      proposalsAdded: Math.max(0, job.proposalsAfter - job.proposalsBefore),
      tokensIn: job.tokensIn ?? 0,
      tokensOut: job.tokensOut ?? 0,
      tokensCached: job.tokensCached ?? 0,
      cost: job.cost ?? 0,
      failures: job.failures ?? [],
    };
  }

  function pushLine(job, stream, text) {
    const clean = stripAnsi(text);
    for (const raw of clean.split('\n')) {
      const line = raw.trimEnd();
      if (!line.trim()) {
        continue;
      }
      job.nextSeq += 1;
      job.lines.push({
        seq: job.nextSeq,
        at: Date.now(),
        stream,
        text: line.slice(0, MAX_LINE_CHARS),
      });
    }
    if (job.lines.length > MAX_LINES) {
      job.lines.splice(0, job.lines.length - MAX_LINES);
    }
  }

  function trackFiles(job, input) {
    if (job.filesTotal === 0 || job.files.length === 0) {
      return;
    }
    let serialized;
    try {
      serialized = JSON.stringify(input ?? {});
    } catch {
      return;
    }
    if (!serialized) {
      return;
    }
    for (const file of job.files) {
      if (job.touched.has(file.path)) {
        continue;
      }
      if (
        serialized.includes(file.path) ||
        serialized.includes(`_import/${job.batch}/${file.path}`) ||
        (file.base && job.baseCounts.get(file.base) === 1 && serialized.includes(file.base))
      ) {
        job.touched.add(file.path);
      }
    }
  }

  function handleJsonEvent(job, event) {
    if (event?.sessionID) {
      job.sessionId = event.sessionID;
    }
    const type = event?.type;
    if (type === 'text') {
      const text = event.part?.text;
      if (text) {
        pushLine(job, 'out', text);
      }
      return;
    }
    if (type === 'tool_use') {
      const part = event.part ?? {};
      const tool = String(part.tool ?? 'tool');
      job.toolCalls += 1;
      const summaryText = summarizeInput(part.state?.input);
      pushLine(job, 'tool', `↳ ${tool}${summaryText ? ` · ${summaryText}` : ''}`);
      trackFiles(job, part.state?.input);
      if (part.state?.status === 'error' && part.state?.error) {
        pushLine(job, 'err', preview(part.state.error, 300));
      } else if (part.state?.output) {
        pushLine(job, 'out', `  ${preview(part.state.output)}`);
      }
      return;
    }
    if (type === 'step_start') {
      job.steps += 1;
      pushLine(job, 'step', `— adım ${job.steps} —`);
      return;
    }
    if (type === 'step_finish') {
      const tokens = event.part?.tokens;
      if (tokens) {
        pushLine(
          job,
          'step',
          `  giriş ${tokens.input ?? 0} · çıkış ${tokens.output ?? 0} token` +
            (event.part?.cost ? ` · $${Number(event.part.cost).toFixed(4)}` : ''),
        );
      }
      return;
    }
    if (type === 'error' || type === 'session_error') {
      pushLine(job, 'err', preview(event.part?.message ?? event.message ?? event, 300));
    }
  }

  function consumeChunk(job, stream, chunk) {
    job.buffers[stream] += chunk;
    let index = job.buffers[stream].indexOf('\n');
    while (index !== -1) {
      const line = job.buffers[stream].slice(0, index);
      job.buffers[stream] = job.buffers[stream].slice(index + 1);
      consumeLine(job, stream, line);
      index = job.buffers[stream].indexOf('\n');
    }
  }

  function consumeLine(job, stream, rawLine) {
    const line = stripAnsi(rawLine).trim();
    if (!line) {
      return;
    }
    if (stream !== 'out' || !job.json) {
      pushLine(job, stream, line);
      return;
    }
    try {
      handleJsonEvent(job, JSON.parse(line));
    } catch {
      pushLine(job, 'out', line);
    }
  }

  function flushBuffers(job) {
    for (const stream of ['out', 'err']) {
      if (job.buffers[stream]) {
        consumeLine(job, stream, job.buffers[stream]);
        job.buffers[stream] = '';
      }
    }
  }

  function finish(job, status, exitCode = null, error = null) {
    if (job.endedAt) {
      return;
    }
    job.endedAt = new Date().toISOString();
    job.status = status;
    job.exitCode = exitCode ?? job.exitCode;
    job.error = error ?? job.error;
    job.proposalsAfter = countProposals();
    // A failed runner may still own a child process; never leave it writing
    // into memory after the job has been reported as finished.
    if (status !== 'succeeded') {
      killJob(job);
    }
    if (job.timer) {
      clearInterval(job.timer);
      job.timer = null;
    }
    if (job.timeout) {
      clearTimeout(job.timeout);
      job.timeout = null;
    }
    if (activeId === job.id) {
      activeId = null;
    }
    if (status === 'succeeded') {
      pushLine(job, 'ok', 'Ajan tamamlandı.');
      // Runner jobs plan without tools on purpose; only warn for direct runs.
      if (job.toolCalls === 0 && !job.runner) {
        pushLine(job, 'warn', 'Ajan hiç araç çağırmadı; öneri üretmemiş olabilir.');
      }
    } else if (status === 'cancelled') {
      pushLine(job, 'warn', 'Ajan durduruldu.');
    } else {
      pushLine(job, 'err', `Ajan başarısız: ${error ?? `çıkış kodu ${exitCode}`}`);
    }
  }

  function killProcessTree(child) {
    if (!child) {
      return;
    }
    if (process.platform === 'win32' && child.pid) {
      const killer = spawnImpl('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on?.('error', () => {});
    }
    try {
      child.kill();
    } catch {
      // Already gone.
    }
  }

  function killJob(job) {
    for (const child of job.children ?? new Set()) {
      killProcessTree(child);
    }
    if (job.child) {
      killProcessTree(job.child);
    } else if (job.pid) {
      // Legacy start() jobs only store pid.
      if (process.platform === 'win32') {
        const killer = spawnImpl('taskkill', ['/pid', String(job.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
        killer.on?.('error', () => {});
      }
    }
  }

  function trimJobs() {
    while (order.length > MAX_JOBS) {
      const id = order.shift();
      if (id === activeId) {
        order.push(id);
        break;
      }
      const job = jobs.get(id);
      if (job?.timer) {
        clearInterval(job.timer);
      }
      if (job?.timeout) {
        clearTimeout(job.timeout);
      }
      jobs.delete(id);
    }
  }

  function start({ batch, agentKey, agentLabel, bin, args, json = false, files = [] }) {
    if (activeId) {
      const active = jobs.get(activeId);
      return {
        error: 'agent-busy',
        message: 'another agent run is still in progress',
        job: active ? summary(active) : null,
      };
    }

    const tracked = files.slice(0, MAX_TRACKED_FILES).map((file) => ({
      path: String(file.path),
      base: path.basename(String(file.path)),
    }));
    const baseCounts = new Map();
    for (const file of tracked) {
      baseCounts.set(file.base, (baseCounts.get(file.base) ?? 0) + 1);
    }

    const job = {
      id: randomUUID(),
      batch,
      agentKey,
      agentLabel,
      bin,
      status: 'running',
      startedAt: new Date().toISOString(),
      endedAt: null,
      exitCode: null,
      error: null,
      sessionId: null,
      steps: 0,
      toolCalls: 0,
      files: tracked,
      baseCounts,
      filesTotal: files.length,
      touched: new Set(),
      lines: [],
      nextSeq: 0,
      buffers: { out: '', err: '' },
      json,
      stopRequested: false,
      proposalsBefore: countProposals(),
      proposalsAfter: countProposals(),
      timer: null,
      timeout: null,
      pid: null,
      child: null,
    };

    jobs.set(job.id, job);
    order.push(job.id);
    activeId = job.id;
    trimJobs();

    pushLine(job, 'info', `Ajan başlatıldı: ${agentLabel}`);
    pushLine(
      job,
      'info',
      `Komut: ${bin} ${args.slice(0, -1).join(' ')}` + (files.length ? ` · ${files.length} dosya` : ''),
    );
    pushLine(job, 'info', `Saat: ${formatClock()}`);

    job.timer = setInterval(() => {
      job.proposalsAfter = countProposals();
    }, 3000);
    job.timer.unref?.();

    job.timeout = setTimeout(() => {
      if (job.endedAt) {
        return;
      }
      pushLine(job, 'err', 'Zaman aşımı: ajan 30 dakika içinde bitmedi.');
      killJob(job);
      finish(job, 'failed', null, 'zaman aşımı');
    }, JOB_TIMEOUT);
    job.timeout.unref?.();

    let child;
    try {
      child = spawnImpl(bin, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish(job, 'failed', null, error.message);
      return { job: summary(job), lines: job.lines };
    }

    job.child = child;
    job.pid = child.pid ?? null;
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => consumeChunk(job, 'out', chunk));
    child.stderr?.on('data', (chunk) => consumeChunk(job, 'err', chunk));
    child.on('error', (error) => finish(job, 'failed', null, error.message));
    child.on('close', (code) => {
      flushBuffers(job);
      if (job.stopRequested) {
        finish(job, 'cancelled', code ?? 0, null);
      } else if (code === 0) {
        finish(job, 'succeeded', code, null);
      } else {
        finish(job, 'failed', code ?? -1, `çıkış kodu ${code ?? 'bilinmiyor'}`);
      }
    });

    logger?.info(`agent job started: ${job.id} ${agentKey} ${batch}`);
    return { job: summary(job), lines: job.lines };
  }

  /**
   * A runner-based job owns the whole import: it may start one agent process
   * per file, try fallback agents, and update progress between files.
   */
  function startRunner({ batch, agentKey, agentLabel, filesTotal, run }) {
    if (activeId) {
      const active = jobs.get(activeId);
      return {
        error: 'agent-busy',
        message: 'another agent run is still in progress',
        job: active ? summary(active) : null,
      };
    }

    const job = {
      id: randomUUID(),
      batch,
      agentKey,
      agentLabel,
      bin: null,
      status: 'running',
      startedAt: new Date().toISOString(),
      endedAt: null,
      exitCode: null,
      error: null,
      sessionId: null,
      steps: 0,
      toolCalls: 0,
      files: [],
      baseCounts: new Map(),
      filesTotal,
      filesRead: 0,
      failedCount: 0,
      noChangeCount: 0,
      currentFile: null,
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      cost: 0,
      failures: [],
      children: new Set(),
      runner: true,
      touched: new Set(),
      lines: [],
      nextSeq: 0,
      buffers: { out: '', err: '' },
      json: true,
      stopRequested: false,
      proposalsBefore: countProposals(),
      proposalsAfter: countProposals(),
      timer: null,
      timeout: null,
      pid: null,
      child: null,
    };

    jobs.set(job.id, job);
    order.push(job.id);
    activeId = job.id;
    trimJobs();

    pushLine(job, 'info', `İçe aktarma başlatıldı: ${agentLabel}`);
    pushLine(job, 'info', `${filesTotal} dosya`);
    pushLine(job, 'info', `Saat: ${formatClock()}`);

    job.timer = setInterval(() => {
      job.proposalsAfter = countProposals();
    }, 3000);
    job.timer.unref?.();

    job.timeout = setTimeout(() => {
      if (job.endedAt) {
        return;
      }
      pushLine(job, 'err', 'Zaman aşımı: içe aktarma 60 dakika içinde bitmedi.');
      killJob(job);
      finish(job, 'failed', null, 'zaman aşımı');
    }, 60 * 60_000);
    job.timeout.unref?.();

    const context = {
      log: (stream, text) => pushLine(job, stream, text),
      progress: (patch = {}) => {
        if (Number.isFinite(patch.filesRead)) {
          job.filesRead = patch.filesRead;
        }
        if (Number.isFinite(patch.failedCount)) {
          job.failedCount = patch.failedCount;
        }
        if (Number.isFinite(patch.noChangeCount)) {
          job.noChangeCount = patch.noChangeCount;
        }
        if (Number.isFinite(patch.steps)) {
          job.steps = patch.steps;
        }
        if (Number.isFinite(patch.toolCalls)) {
          job.toolCalls = patch.toolCalls;
        }
        if (Number.isFinite(patch.tokensIn)) {
          job.tokensIn = patch.tokensIn;
        }
        if (Number.isFinite(patch.tokensOut)) {
          job.tokensOut = patch.tokensOut;
        }
        if (Number.isFinite(patch.tokensCached)) {
          job.tokensCached = patch.tokensCached;
        }
        if (Number.isFinite(patch.cost)) {
          job.cost = patch.cost;
        }
        if (patch.failure) {
          job.failures = [...job.failures, patch.failure].slice(-50);
        }
        if (patch.sessionId) {
          job.sessionId = String(patch.sessionId);
        }
        if ('currentFile' in patch) {
          job.currentFile = patch.currentFile ? String(patch.currentFile) : null;
        }
      },
      setChild: (child) => {
        job.children.clear();
        job.child = child ?? null;
        job.pid = child?.pid ?? null;
        if (child) {
          job.children.add(child);
        }
      },
      attachChild: (child) => {
        if (!child) {
          return;
        }
        job.children.add(child);
        job.child = child;
        job.pid = child.pid ?? null;
      },
      releaseChild: (child) => {
        if (!child) {
          return;
        }
        job.children.delete(child);
        if (job.child === child) {
          const last = [...job.children].pop() ?? null;
          job.child = last;
          job.pid = last?.pid ?? null;
        }
      },
      killChild: (child) => {
        if (child) {
          killProcessTree(child);
        } else {
          killJob(job);
        }
      },
      stopped: () => job.stopRequested === true,
      countProposals,
    };

    Promise.resolve()
      .then(() => run(context))
      .then(() => {
        if (job.stopRequested) {
          finish(job, 'cancelled', 0, null);
        } else {
          finish(job, 'succeeded', 0, null);
        }
      })
      .catch((error) => {
        if (job.stopRequested) {
          finish(job, 'cancelled', 0, null);
        } else {
          finish(job, 'failed', null, error?.message ?? 'içe aktarma başarısız');
        }
      });

    logger?.info(`import job started: ${job.id} ${batch}`);
    return { job: summary(job), lines: job.lines };
  }

  function stop(id) {
    const job = jobs.get(id);
    if (!job) {
      return { error: 'job-not-found' };
    }
    if (job.status !== 'running' && job.status !== 'stopping') {
      return { stopped: false, job: summary(job) };
    }
    job.stopRequested = true;
    job.status = 'stopping';
    pushLine(job, 'warn', 'Durduruluyor…');
    killJob(job);
    logger?.warn(`agent job stop requested: ${job.id}`);
    return { stopping: true, job: summary(job) };
  }

  function get(id, since = 0) {
    const job = jobs.get(id);
    if (!job) {
      return null;
    }
    const from = Math.max(0, Number(since) || 0);
    return {
      job: summary(job),
      lines: job.lines.filter((line) => line.seq > from),
    };
  }

  function active(since = null) {
    if (!activeId) {
      return { job: null, lines: [] };
    }
    const job = jobs.get(activeId);
    if (!job) {
      return { job: null, lines: [] };
    }
    const lines =
      since == null ? job.lines : job.lines.filter((line) => line.seq > Number(since));
    return { job: summary(job), lines };
  }

  function latest(batch) {
    for (let index = order.length - 1; index >= 0; index -= 1) {
      const job = jobs.get(order[index]);
      if (job && (!batch || job.batch === batch)) {
        return { job: summary(job), lines: job.lines };
      }
    }
    return { job: null, lines: [] };
  }

  function stopAll(timeoutMs = 15_000) {
    const running = [...jobs.values()].filter(
      (job) => job.status === 'running' || job.status === 'stopping',
    );
    for (const job of running) {
      job.stopRequested = true;
      job.status = 'stopping';
      pushLine(job, 'warn', 'Durduruluyor…');
      killJob(job);
    }
    if (running.length === 0) {
      return Promise.resolve({ stopped: true, timedOut: false });
    }
    const started = Date.now();
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        const active = [...jobs.values()].some(
          (job) => !job.endedAt && (job.status === 'running' || job.status === 'stopping'),
        );
        if (!active) {
          clearInterval(timer);
          resolve({ stopped: true, timedOut: false });
          return;
        }
        if (Date.now() - started > timeoutMs) {
          clearInterval(timer);
          resolve({ stopped: false, timedOut: true });
        }
      }, 100);
      timer.unref?.();
    });
  }

  function dispose() {
    for (const job of jobs.values()) {
      if (job.status === 'running' || job.status === 'stopping') {
        job.stopRequested = true;
        killJob(job);
      }
      if (job.timer) {
        clearInterval(job.timer);
      }
      if (job.timeout) {
        clearTimeout(job.timeout);
      }
    }
  }

  return { start, startRunner, stop, stopAll, get, active, latest, dispose };
}
