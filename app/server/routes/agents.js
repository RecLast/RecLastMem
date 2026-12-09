import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { atomicWrite } from '../atomic.js';
import { createAgentJobs } from '../agent-jobs.js';
import { runAgentOnce } from '../agent-process.js';
import { createImportRunner } from '../import-runner.js';
import { createMemoryService } from '../memory-tools.js';
import {
  AGENT_CATALOGUE,
  AgentError,
  detectAgents,
  isLimitError,
  orderAgents,
  runWithAgents,
  verifyAgentAuth,
} from '../agents.js';

const VERIFY_TTL = 5 * 60_000;
const DETECT_TTL = 60_000;
const DISTILL_PROMPT =
  'Distill the pending RecLastMem batches. Call memory_inbox_pending, read each batch ' +
  'with memory_read_batch, follow system/distill-protocol.md, then save proposals with ' +
  'memory_propose. Never write to system/, departments/, projects/ or personal/ directly.';

/**
 * Agent detection, real sign-in checks and the distillation order (plan 12).
 * Signed-in flags are machine specific; the order travels with the memory.
 */
export function registerAgentRoutes(app, c) {
  const { guard, memoryRoot, state, logger, ingest, repoRoot, board, engine } = c;
  const verificationCache = new Map();
  let detectionCache = null;
  const jobs = createAgentJobs({ memoryRoot, logger });
  state.stopAgentJobs = () => jobs.stopAll();
  const boardService = board();
  const memoryService = createMemoryService({ memoryRoot, logger, boardService });
  const runImport = createImportRunner({
    memoryRoot,
    repoRoot,
    ingest: ingest(),
    memory: memoryService,
    board: boardService,
    logger,
  });
  app.addHook('onClose', async () => jobs.dispose());

  async function runDistillJob({ agents, job }) {
    // The prompt travels in a file, like the import runner. Passing a long
    // prompt as a shell argument breaks the vendor CLI on Windows.
    const promptFile = path.join(
      os.tmpdir(),
      `reclastmem-distill-${process.pid}-${Date.now()}.md`,
    );
    await fsp.writeFile(promptFile, `${DISTILL_PROMPT}\n`, 'utf8');
    try {
      for (const agent of agents) {
        if (job.stopped()) {
          return;
        }
        const catalogue = agent.catalogue ?? AGENT_CATALOGUE.find((item) => item.key === agent.key);
        if (!catalogue?.args) {
          continue;
        }
        const args =
          agent.key === 'opencode'
            ? [
                'run',
                '--auto',
                '--format',
                'json',
                '--file',
                promptFile,
                'Follow the attached distillation instructions.',
              ]
            : catalogue.args(DISTILL_PROMPT);
        job.log('info', `  ${agent.label} damıtıyor…`);
        const result = await runAgentOnce({
          bin: agent.path,
          args,
          prompt: DISTILL_PROMPT,
          cwd: memoryRoot,
          json: agent.key === 'opencode',
          timeoutMs: 15 * 60_000,
          onChild: (child) => job.setChild(child),
          onLine: (line) => {
            if (line.stream !== 'out') {
              job.log(line.stream, line.text);
            }
          },
        });
        job.setChild(null);
        if (job.stopped()) {
          return;
        }
        if (result.code === 0) {
          // A successful run that produced no proposal means there was nothing
          // permanent in the batch. Close those frozen batches so they do not
          // stay forever as "no proposal yet".
          const status = await engine().status();
          for (const batch of status.batches) {
            if (batch.hasProposal) {
              continue;
            }
            await fsp
              .rm(path.join(memoryRoot, 'inbox', 'processing', `${batch.batch}.md`), {
                force: true,
              })
              .catch(() => {});
            job.log('warn', `  ${batch.batch}: öneri üretilmedi; batch kapatıldı.`);
          }
          job.progress({ filesRead: 1, currentFile: null });
          job.log('ok', `  ${agent.label} tamamladı.`);
          return;
        }
        const text = `${result.error ?? ''}\n${result.output ?? ''}`;
        if (isLimitError(text)) {
          job.log('warn', `  ${agent.label} kotası dolu; sıradaki ajan deneniyor.`);
          continue;
        }
        throw new AgentError(
          String(result.error ?? text).trim().slice(0, 300) || `çıkış kodu ${result.code}`,
          'agent-failed',
        );
      }
      throw new AgentError('Damıtma için kullanılabilir ajan yok.', 'no-agent');
    } finally {
      await fsp.rm(promptFile, { force: true }).catch(() => {});
    }
  }

  async function readClients() {
    try {
      return typeof state.clients?.list === 'function' ? await state.clients.list() : [];
    } catch {
      return [];
    }
  }

  function mcpMap(detected, clients) {
    const result = {};
    for (const agent of detected) {
      result[agent.key] = clients.some((client) =>
        String(client.name ?? client.key ?? '')
          .toLowerCase()
          .includes(agent.key),
      );
    }
    return result;
  }

  async function detect({ force = false } = {}) {
    if (!force && detectionCache && Date.now() - detectionCache.at < DETECT_TTL) {
      return detectionCache.detected;
    }
    const detected = await detectAgents();
    detectionCache = { at: Date.now(), detected };
    return detected;
  }

  async function persistSignedIn(signedIn) {
    const next = { ...state.config, agents: { ...(state.config.agents ?? {}), signedIn } };
    await atomicWrite(c.dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
    state.config = next;
  }

  // Runs the vendor's own status command where one exists. This is what makes
  // the "agent connected" badge honest instead of a manual checklist.
  async function liveSignedIn(detected, { force = false } = {}) {
    const stored = state.config.agents?.signedIn ?? {};
    const signedIn = { ...stored };
    const verified = {};

    await Promise.all(
      detected.map(async (agent) => {
        const catalogue = AGENT_CATALOGUE.find((item) => item.key === agent.key);
        if (!agent.installed || !catalogue?.authCheck) {
          verified[agent.key] = false;
          return;
        }

        const cached = verificationCache.get(agent.key);
        let result;
        if (!force && cached && Date.now() - cached.at < VERIFY_TTL) {
          result = cached.result;
        } else {
          result = await verifyAgentAuth({ key: agent.key, bin: agent.path });
          verificationCache.set(agent.key, { at: Date.now(), result });
        }

        verified[agent.key] = result.supported === true;
        if (result.supported) {
          signedIn[agent.key] = result.signedIn === true;
        }
      }),
    );

    const changed = AGENT_CATALOGUE.some((agent) => signedIn[agent.key] !== stored[agent.key]);
    if (changed) {
      try {
        await persistSignedIn(signedIn);
      } catch (error) {
        logger?.warn(`agent sign-in state could not be saved: ${error.message}`);
      }
    }

    return { signedIn, verified };
  }

  async function snapshot(detected) {
    const { signedIn, verified } = await liveSignedIn(detected);
    const order = state.settings.agents?.order ?? [];
    const storedDefault = state.settings.agents?.default ?? null;
    const ordered = orderAgents({
      detected,
      signedIn,
      order,
      defaultKey: storedDefault,
    });
    const orderedKeys = ordered.map((agent) => agent.key);
    // With no explicit default, the first eligible agent is the default. This
    // keeps the first runnable agent selected instead of asking every time.
    const defaultKey =
      storedDefault && orderedKeys.includes(storedDefault)
        ? storedDefault
        : orderedKeys[0] ?? null;
    const mcp = mcpMap(detected, await readClients());
    return {
      detected,
      signedIn,
      verified,
      mcp,
      order,
      defaultKey,
      ordered: orderedKeys,
      headless: AGENT_CATALOGUE.filter((agent) => agent.args).map((agent) => agent.key),
      logins: AGENT_CATALOGUE.map((agent) => ({
        key: agent.key,
        canLogin: Array.isArray(agent.login),
        canVerify: Boolean(agent.authCheck),
        docs: agent.loginUrl ?? agent.docs ?? null,
        command: `${agent.bin}${agent.login ? ` ${agent.login.join(' ')}` : ''}`,
      })),
    };
  }

  app.get(
    '/api/agents',
    guard(async () => snapshot(await detect())),
  );

  app.post(
    '/api/agents/detect',
    guard(async () => snapshot(await detect({ force: true }))),
  );

  // Opens the tool's own login flow. RecLastMem never reads the credentials.
  app.post(
    '/api/agents/:key/login',
    guard(async (request) => {
      const agent = AGENT_CATALOGUE.find((item) => item.key === request.params.key);
      if (!agent) {
        return { error: 'unknown-agent', message: `unknown agent: ${request.params.key}` };
      }

      const detected = (await detect()).find((item) => item.key === agent.key);
      const bin = detected?.path ?? null;

      // No usable CLI: send the user to the vendor's sign-in page instead of
      // opening a terminal that would only print "command not found".
      if (!detected?.installed || detected.runnable !== true || !Array.isArray(agent.login) || !bin) {
        return {
          manual: true,
          docs: agent.loginUrl ?? agent.docs ?? null,
          command: null,
          installed: detected?.installed === true,
        };
      }

      const command = `${bin} ${agent.login.join(' ')}`;
      try {
        // A detached CLI with no console cannot show an interactive login.
        // Open a visible terminal so the user can actually finish the flow.
        const child =
          process.platform === 'win32'
            ? spawn('cmd.exe', ['/c', 'start', '', bin, ...agent.login], {
                detached: true,
                stdio: 'ignore',
                windowsHide: false,
              })
            : spawn(bin, agent.login, {
                detached: true,
                stdio: 'ignore',
                windowsHide: false,
              });
        child.on('error', () => {});
        child.unref();
        logger?.info(`agent login started: ${agent.key}`);
        return { started: true, command, docs: agent.loginUrl ?? null };
      } catch (error) {
        return { manual: true, docs: agent.loginUrl ?? agent.docs ?? null, command, error: error.message };
      }
    }),
  );

  app.post(
    '/api/agents/:key/verify',
    guard(async (request) => {
      const key = String(request.params.key ?? '');
      const detected = (await detect()).find((item) => item.key === key);
      if (!detected?.installed) {
        return { supported: false, key, error: 'not-installed' };
      }
      const result = await verifyAgentAuth({ key, bin: detected.path });
      if (!result.supported) {
        return result;
      }
      verificationCache.set(key, { at: Date.now(), result });
      const signedIn = {
        ...(state.config.agents?.signedIn ?? {}),
        [key]: result.signedIn === true,
      };
      try {
        await persistSignedIn(signedIn);
      } catch (error) {
        logger?.warn(`agent sign-in state could not be saved: ${error.message}`);
      }
      return { ...result, installed: true, signedIn: result.signedIn === true };
    }),
  );

  app.put(
    '/api/agents/order',
    guard(async (request) => {
      const order = Array.isArray(request.body?.order)
        ? request.body.order.map(String).filter((key) => AGENT_CATALOGUE.some((agent) => agent.key === key))
        : [];
      const defaultKey = AGENT_CATALOGUE.some((agent) => agent.key === request.body?.defaultKey)
        ? request.body.defaultKey
        : null;
      const next = { ...state.settings, agents: { ...(state.settings.agents ?? {}), order, default: defaultKey } };
      await atomicWrite(
        path.join(memoryRoot, 'system', 'settings.json'),
        `${JSON.stringify(next, null, 2)}\n`,
      );
      state.settings = next;
      logger?.info('agent order updated');
      return { saved: true, order, defaultKey };
    }),
  );

  app.post(
    '/api/distill/auto',
    guard(async () => {
      const detected = await detect();
      const { signedIn } = await liveSignedIn(detected);
      const order = state.settings.agents?.order ?? [];
      const defaultKey = state.settings.agents?.default ?? null;
      const candidates = orderAgents({ detected, signedIn, order, defaultKey });
      const prompt =
        'Distill the pending RecLastMem batches. Call memory_inbox_pending, read each batch with ' +
        'memory_read_batch, follow system/distill-protocol.md, then save proposals with memory_propose. ' +
        'Never write to system/, departments/, projects/ or personal/ directly.';
      const result = await runWithAgents({ prompt, candidates });
      return result;
    }),
  );

  // Background distillation: the agent reads the frozen batch through MCP and
  // writes proposals. The dashboard polls the normal agent-job endpoints and
  // can stop the run without leaving the page open.
  app.post(
    '/api/distill/agent',
    guard(async () => {
      const active = jobs.active();
      if (active.job) {
        return {
          error: 'agent-busy',
          message: 'another agent run is still in progress',
          job: active.job,
        };
      }

      const detected = await detect();
      const { signedIn } = await liveSignedIn(detected);
      const order = state.settings.agents?.order ?? [];
      const defaultKey = state.settings.agents?.default ?? null;
      const candidates = orderAgents({ detected, signedIn, order, defaultKey });
      if (candidates.length === 0) {
        return {
          error: 'no-agent',
          message: 'no signed-in agent is available; open Settings → Agents first',
        };
      }

      const mcp = mcpMap(detected, await readClients());
      const usable = candidates.filter((item) => mcp[item.key] === true);
      if (usable.length === 0) {
        return {
          error: 'no-mcp',
          message: 'the signed-in agents have no RecLastMem MCP connection; open Connect first',
        };
      }

      const started = jobs.startRunner({
        batch: 'distill',
        agentKey: usable[0].key,
        agentLabel: usable[0].label,
        filesTotal: 1,
        run: (job) => runDistillJob({ agents: usable, job }),
      });
      logger?.info(`distill job queued: agent=${usable[0].key}`);
      return started;
    }),
  );

  app.get(
    '/api/agent-jobs/active',
    guard(async (request) => {
      const since = request.query?.since;
      return jobs.active(since == null ? null : Number(since));
    }),
  );

  app.get(
    '/api/agent-jobs/latest',
    guard(async (request) => jobs.latest(String(request.query?.batch ?? ''))),
  );

  app.get(
    '/api/agent-jobs/:id',
    guard(async (request) => {
      const data = jobs.get(String(request.params.id), Number(request.query?.since ?? 0));
      return data ?? { error: 'job-not-found', message: 'agent job not found' };
    }),
  );

  app.post(
    '/api/agent-jobs/:id/stop',
    guard(async (request) => jobs.stop(String(request.params.id))),
  );

  app.post(
    '/api/ingest/:batch/agent',
    guard(async (request) => {
      const batch = String(request.params.batch ?? '');
      if (!batch) {
        return { error: 'invalid-batch', message: 'batch is required' };
      }
      const manifest = await ingest().manifest(batch);

      const active = jobs.active();
      if (active.job) {
        return {
          error: 'agent-busy',
          message: 'another agent run is still in progress',
          job: active.job,
        };
      }

      const detected = await detect();
      const { signedIn } = await liveSignedIn(detected);
      const order = state.settings.agents?.order ?? [];
      const defaultKey = state.settings.agents?.default ?? null;
      const candidates = orderAgents({ detected, signedIn, order, defaultKey });
      if (candidates.length === 0) {
        return {
          error: 'no-agent',
          message: 'no signed-in agent is available; open Settings → Agents first',
        };
      }

      const mcp = mcpMap(detected, await readClients());
      const usable = candidates.filter((item) => mcp[item.key] === true);
      if (usable.length === 0) {
        return {
          error: 'no-mcp',
          message: 'the signed-in agents have no RecLastMem MCP connection; open Connect first',
        };
      }

      const agent = usable[0];
      const catalogue = AGENT_CATALOGUE.find((item) => item.key === agent.key);
      if (!catalogue?.args) {
        return { error: 'no-headless-agent', message: 'the selected agent has no headless mode' };
      }

      const files = (manifest.files ?? []).filter((file) => !file.quarantine);
      const started = jobs.startRunner({
        batch,
        agentKey: agent.key,
        agentLabel: agent.label,
        filesTotal: files.length,
        run: (job) => runImport({ batch, agents: usable, job }),
      });
      logger?.info(`import job queued: ${batch} files=${files.length} agent=${agent.key}`);
      return started;
    }),
  );
}
