import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from '../atomic.js';
import { parseJson } from '../json.js';
import { pickFolder } from '../native-open.js';
import { generateToken } from '../api-token.js';
import { assertAdoptable, assertEmptyTarget, copyMemory, validateTarget } from '../relocate.js';
import { TRAY_STRINGS } from './context.js';

/** Session, version, tray labels, relocation, restart and opening folders. */
export function registerSystemRoutes(app, c) {
  const { guard, memoryRoot, dirs, state, logger, version } = c;

  // Recent log lines for the Health tab. Reads the tail, never the whole file.
  app.get(
    '/api/logs',
    guard(async (request) => {
      const level = String(request.query?.level ?? 'all').toLowerCase();
      const limit = Math.min(Math.max(Number(request.query?.limit ?? 200), 1), 1000);
      const file = path.join(dirs.logsDir, 'reclastmem.log');
      if (!fs.existsSync(file)) {
        return { file: null, lines: [], total: 0, level };
      }
      const size = fs.statSync(file).size;
      const start = Math.max(0, size - 256 * 1024);
      const handle = await fsp.open(file, 'r');
      let raw = '';
      try {
        const buffer = Buffer.alloc(size - start);
        await handle.read(buffer, 0, buffer.length, start);
        raw = buffer.toString('utf8');
      } finally {
        await handle.close();
      }
      const all = raw.split(/\r?\n/).filter(Boolean);
      const wanted = level === 'all' ? null : level.toUpperCase();
      const chosen = wanted ? all.filter((line) => line.includes(` ${wanted} `)) : all;
      const lines = chosen.slice(-limit).map((line) => {
        const match = line.match(/^(\S+) (DEBUG|INFO|WARN|ERROR)\s+(.*)$/s);
        return match
          ? { at: match[1], level: match[2], text: match[3] }
          : { at: '', level: 'INFO', text: line };
      });
      return { file, total: all.length, lines, level };
    }),
  );

  // The token is readable only from the same origin; browsers block cross-origin
  // reads without CORS headers, which this server never sends.
  app.get('/api/session', async () => {
    const { apiToken: _legacy, ...safe } = state.config;

    let manifest = null;
    try {
      const parsed = parseJson(
        fs.readFileSync(path.join(memoryRoot, 'manifest.json'), 'utf8'),
        'manifest.json',
      );
      manifest = { generatedAt: parsed.generatedAt, counts: parsed.counts, projects: parsed.projects };
    } catch {
      manifest = null;
    }

    return {
      version,
      memoryRoot,
      uptimeSeconds: Math.round(process.uptime()),
      manifest,
      firstRun: !fs.existsSync(path.join(dirs.configDir, '.initialized')),
      config: safe,
      settings: state.settings,
    };
  });

  app.get('/api/version', async () => ({ version }));

  app.get(
    '/api/tray/strings',
    guard(async () => {
      const language = state.settings?.general?.language === 'tr' ? 'tr' : 'en';
      return { language, strings: TRAY_STRINGS[language] };
    }),
  );

  app.get(
    '/api/update/check',
    guard(async (request) => {
      if (!state.update) {
        return { enabled: false, current: version, updateAvailable: false };
      }
      return state.update.check({ force: request.query?.force === '1' });
    }),
  );

  app.post(
    '/api/update/install',
    guard(async () => {
      if (!state.update?.install) {
        return { error: 'unavailable', message: 'update install is not available' };
      }
      try {
        return await state.update.install();
      } catch (error) {
        return { error: error.code ?? 'update-failed', message: error.message };
      }
    }),
  );

  app.post(
    '/api/security/rotate-token',
    guard(async () => {
      const token = generateToken();
      await state.persistToken(token);
      state.apiToken = token;
      logger?.warn('api token rotated; MCP clients must be updated');
      return { rotated: true, token };
    }),
  );

  app.post(
    '/api/service/restart',
    guard(async () => {
      if (typeof state.restart !== 'function') {
        return { restarting: false, message: 'restart is not available' };
      }
      setTimeout(() => {
        state.restart().catch(() => {});
      }, 300);
      return { restarting: true };
    }),
  );

  app.post(
    '/api/memory/relocate',
    guard(async (request) => {
      const mode = request.body?.mode === 'adopt' ? 'adopt' : 'move';
      const target = validateTarget({
        raw: request.body?.target,
        currentRoot: memoryRoot,
        configDir: dirs.configDir,
      });

      if (mode === 'adopt') {
        await assertAdoptable(target);
      } else {
        await assertEmptyTarget(target);
      }

      let warning = null;
      if (mode === 'move') {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        ({ warning } = await copyMemory({
          from: path.resolve(memoryRoot),
          to: target,
          backupsDir: dirs.backupsDir,
          stamp,
        }));
      }

      const next = { ...state.config, memoryRoot: target };
      await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
      state.config = next;
      logger?.info(`memory relocated to ${target} (${mode})`);

      return {
        moved: mode === 'move',
        adopted: mode === 'adopt',
        target,
        restartRequired: true,
        warning,
      };
    }),
  );

  app.post(
    '/api/system/open-url',
    guard(async (request) => {
      const url = String(request.body?.url ?? '');
      if (!/^https?:\/\//i.test(url)) {
        return { error: 'invalid-url', message: 'only http(s) URLs are allowed' };
      }
      await state.openExternal(url, 'uri');
      return { opened: url };
    }),
  );

  app.post(
    '/api/system/pick-folder',
    guard(async (request) => {
      const title = String(request.body?.title ?? '').trim().slice(0, 120);
      try {
        return await pickFolder(title ? { title } : {});
      } catch (error) {
        return { error: 'picker-failed', message: error.message };
      }
    }),
  );

  app.post(
    '/api/system/open',
    guard(async (request) => {
      if (request.body?.target === 'obsidian') {
        if (!fs.existsSync(path.join(memoryRoot, '.obsidian'))) {
          return { error: 'not-a-vault', message: '.obsidian folder is missing in the memory folder' };
        }
        // Obsidian URI scheme, documented at help.obsidian.md/Using+obsidian+URI.
        const uri = `obsidian://open?path=${encodeURIComponent(memoryRoot)}`;
        await state.openExternal(uri);
        return { opened: uri };
      }

      if (request.body?.target === 'backups') {
        await fsp.mkdir(dirs.backupsDir, { recursive: true });
      }
      if (request.body?.target === 'data') {
        await fsp.mkdir(path.join(memoryRoot, 'data'), { recursive: true });
      }
      if (request.body?.target === 'import') {
        await fsp.mkdir(path.join(memoryRoot, '_import'), { recursive: true });
      }
      const target =
        request.body?.target === 'config'
          ? dirs.configDir
          : request.body?.target === 'backups'
            ? dirs.backupsDir
            : request.body?.target === 'data'
              ? path.join(memoryRoot, 'data')
              : request.body?.target === 'import'
                ? path.join(memoryRoot, '_import')
                : memoryRoot;
      await state.openExternal(target, 'folder');
      return { opened: target };
    }),
  );
}
