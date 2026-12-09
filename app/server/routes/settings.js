import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from '../atomic.js';
import { TOKEN_SECRET_NAME } from '../api-token.js';
import { updateGeneralSettings, validateGeneral } from '../general-settings.js';
import { applyStartOnLogin } from '../startup.js';
import { GITHUB_TOKEN_NAME } from '../github.js';
import { ClientPathError, ensureClientFolder } from '../client-paths.js';

/** Settings, machine config, secrets, routines and client helpers. */
export function registerSettingsRoutes(app, c) {
  const { guard, memoryRoot, dirs, state, logger } = c;

  app.get('/api/settings', guard(async () => ({ settings: state.settings })));

  app.patch(
    '/api/settings/general',
    guard(async (request) => {
      try {
        const updated = await updateGeneralSettings({
          memoryRoot,
          patch: request.body ?? {},
        });
        state.settings = updated;
        return { saved: true, general: updated.general };
      } catch (error) {
        return { error: error.code, message: error.message };
      }
    }),
  );

  app.put(
    '/api/settings',
    guard(async (request) => {
      const next = request.body?.settings;
      if (!next || typeof next !== 'object') {
        return { error: 'invalid-body', message: 'settings object is required' };
      }
      if (next.general) {
        try {
          validateGeneral(next.general);
        } catch (error) {
          return { error: error.code, message: error.message };
        }
      }
      await atomicWrite(
        path.join(memoryRoot, 'system', 'settings.json'),
        `${JSON.stringify(next, null, 2)}\n`,
      );
      state.settings = next;
      logger?.info('settings updated');
      return { saved: true, settings: state.settings };
    }),
  );

  app.get(
    '/api/machine-config',
    guard(async () => {
      const { apiToken: _token, ...safe } = state.config;
      return { config: safe, file: dirs.configFile };
    }),
  );

  app.put(
    '/api/machine-config',
    guard(async (request) => {
      // The token is never accepted here; it changes only through rotate-token.
      const { apiToken: _ignored, ...patch } = request.body?.config ?? {};
      const next = { ...state.config, ...patch, host: '127.0.0.1' };
      delete next.apiToken;
      if (patch.port !== undefined) {
        const port = Number(patch.port);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) {
          return { error: 'invalid-port', message: 'port must be between 1024 and 65535' };
        }
        next.port = port;
      }
      if (patch.memoryRoot !== undefined) {
        next.memoryRoot = path.resolve(String(patch.memoryRoot));
      }

      await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
      state.config = next;
      const startup =
        patch.startOnLogin === undefined
          ? null
          : await applyStartOnLogin({ enabled: next.startOnLogin === true, logger });
      return {
        saved: true,
        restartRequired: patch.port !== undefined || patch.memoryRoot !== undefined,
        startup,
      };
    }),
  );

  app.get(
    '/api/secrets',
    guard(async () => ({
      names: (await state.credentials.list()).filter(
        (name) => name !== TOKEN_SECRET_NAME && name !== GITHUB_TOKEN_NAME,
      ),
    })),
  );

  app.put(
    '/api/secrets',
    guard(async (request) => {
      const { name, value } = request.body ?? {};
      if (name === TOKEN_SECRET_NAME) {
        return { error: 'reserved-name', message: 'this name is reserved for the API token' };
      }
      if (name === GITHUB_TOKEN_NAME) {
        return {
          error: 'github-token-managed',
          message: 'connect GitHub from Settings → Routines → GitHub backup',
        };
      }
      if (!name || !value) {
        return { error: 'invalid-body', message: 'name and value are required' };
      }
      await state.credentials.set(String(name), String(value));
      return { saved: true, name };
    }),
  );

  app.delete(
    '/api/secrets/:name',
    guard(async (request) => {
      const name = String(request.params.name);
      if (name === TOKEN_SECRET_NAME) {
        return { error: 'reserved-name', message: 'the API token is changed only by rotation' };
      }
      if (name === GITHUB_TOKEN_NAME) {
        return { error: 'github-token-managed', message: 'use Settings → GitHub to disconnect the token' };
      }
      return { removed: await state.credentials.remove(name) };
    }),
  );

  app.get(
    '/api/routines',
    guard(async () => ({
      routines: state.settings?.routines ?? {},
      history: state.scheduler ? await state.scheduler.history() : null,
    })),
  );

  app.put(
    '/api/routines',
    guard(async (request) => {
      const routines = request.body?.routines;
      if (!routines || typeof routines !== 'object') {
        return { error: 'invalid-body', message: 'routines object is required' };
      }
      const next = { ...state.settings, routines };
      await atomicWrite(
        path.join(memoryRoot, 'system', 'settings.json'),
        `${JSON.stringify(next, null, 2)}\n`,
      );
      state.settings = next;
      state.scheduler?.reconfigure?.(state.settings);
      return { saved: true, routines };
    }),
  );

  app.get(
    '/api/obsidian',
    guard(async () => ({
      enabled: state.settings?.obsidian?.enabled === true,
      installed: fs.existsSync(path.join(memoryRoot, '.obsidian')),
    })),
  );

  app.get(
    '/api/clients',
    guard(async () => ({
      clients: typeof state.clients?.list === 'function' ? await state.clients.list() : [],
    })),
  );

  app.post(
    '/api/mcp/test',
    guard(async () => state.runSelfTest({ port: state.config.port, token: state.apiToken })),
  );

  app.post(
    '/api/system/open-client',
    guard(async (request) => {
      try {
        const info = ensureClientFolder({ client: String(request.body?.client ?? '') });
        await state.openExternal(info.folder, 'folder');
        return info;
      } catch (error) {
        if (error instanceof ClientPathError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );
}
