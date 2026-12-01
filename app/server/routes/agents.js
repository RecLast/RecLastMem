import path from 'node:path';
import { spawn } from 'node:child_process';
import { atomicWrite } from '../atomic.js';
import { AGENT_CATALOGUE, detectAgents, orderAgents, runWithAgents } from '../agents.js';

/**
 * Agent detection, login flags and the distillation order (plan 12).
 * Signed-in flags are machine specific; the order travels with the memory.
 */
export function registerAgentRoutes(app, c) {
  const { guard, memoryRoot, state, logger } = c;

  function snapshot(detected) {
    const signedIn = state.config.agents?.signedIn ?? {};
    const order = state.settings.agents?.order ?? [];
    const defaultKey = state.settings.agents?.default ?? null;
    return {
      detected,
      signedIn,
      order,
      defaultKey,
      ordered: orderAgents({ detected, signedIn, order, defaultKey }).map((agent) => agent.key),
      headless: AGENT_CATALOGUE.filter((agent) => agent.args).map((agent) => agent.key),
      logins: AGENT_CATALOGUE.map((agent) => ({
        key: agent.key,
        canLogin: Array.isArray(agent.login),
        docs: agent.docs ?? null,
        command: `${agent.bin}${agent.login ? ` ${agent.login.join(' ')}` : ''}`,
      })),
    };
  }

  app.get(
    '/api/agents',
    guard(async () => snapshot(await detectAgents())),
  );

  app.post(
    '/api/agents/detect',
    guard(async () => snapshot(await detectAgents())),
  );

  // Opens the tool's own login flow. RecLastMem never reads the credentials.
  app.post(
    '/api/agents/:key/login',
    guard(async (request) => {
      const agent = AGENT_CATALOGUE.find((item) => item.key === request.params.key);
      if (!agent) {
        return { error: 'unknown-agent', message: `unknown agent: ${request.params.key}` };
      }
      if (!Array.isArray(agent.login)) {
        // No CLI login command: the caller opens the vendor page in the browser.
        return { manual: true, docs: agent.docs ?? null, command: null };
      }
      try {
        const child = spawn(agent.bin, agent.login, {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
          shell: true,
        });
        child.unref();
        logger?.info(`agent login started: ${agent.key}`);
        return { started: true, command: `${agent.bin} ${agent.login.join(' ')}` };
      } catch (error) {
        return { manual: true, docs: agent.docs ?? null, command: `${agent.bin} ${agent.login.join(' ')}`, error: error.message };
      }
    }),
  );

  app.put(
    '/api/agents/signed-in',
    guard(async (request) => {
      const key = String(request.body?.key ?? '');
      if (!AGENT_CATALOGUE.some((agent) => agent.key === key)) {
        return { error: 'unknown-agent', message: `unknown agent: ${key}` };
      }
      const signedIn = { ...(state.config.agents?.signedIn ?? {}), [key]: request.body?.value === true };
      const next = { ...state.config, agents: { ...(state.config.agents ?? {}), signedIn } };
      await atomicWrite(c.dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
      state.config = next;
      return { saved: true, signedIn };
    }),
  );

  app.put(
    '/api/agents/order',
    guard(async (request) => {      const order = Array.isArray(request.body?.order)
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
      const detected = await detectAgents();
      const signedIn = state.config.agents?.signedIn ?? {};
      const order = state.settings.agents?.order ?? [];
      const defaultKey = state.settings.agents?.default ?? null;
      const candidates = orderAgents({ detected, signedIn, order, defaultKey });
      const prompt =
        'Distill the pending RecLastMem batches. Call memory_inbox_pending, read each batch with ' +
        'memory_read_batch, follow system/distill-protocol.md, then save proposals with memory_propose. ' +
        'Never write to system/, departments/ or projects/ directly.';
      const result = await runWithAgents({ prompt, candidates });
      return result;
    }),
  );
}
