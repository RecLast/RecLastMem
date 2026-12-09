import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { writeManifest } from '../manifest.js';
import { toPosix } from '../paths.js';
import { copyDir } from './context.js';

/** Reset the memory to the shipped base templates, after a backup. */
export function registerResetRoutes(app, c) {
  const { guard, memoryRoot, dirs, logger, git, repoRoot, state } = c;

  app.post(
    '/api/reset/:mode',
    guard(async (request) => {
      const mode = request.params.mode;
      const { confirm, force } = request.body ?? {};
      if (mode !== 'system' && mode !== 'full') {
        return { error: 'invalid-mode', message: 'mode must be system or full' };
      }
      if (confirm !== (mode === 'full' ? 'RESET ALL' : 'RESET')) {
        return {
          error: 'confirmation-required',
          message: `type ${mode === 'full' ? 'RESET ALL' : 'RESET'} to confirm`,
        };
      }

      const remote = await git().remoteSummary();
      if (remote.differs && force !== true) {
        return {
          error: 'remote-differs',
          message: 'the remote backup has a different history; review it and retry with force',
          remote,
        };
      }

      // Stop import jobs and wait for their child processes to release files
      // before the memory tree is touched.
      await state.stopAgentJobs?.();

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backup = path.join(dirs.backupsDir, `${mode}-${stamp}`);
      await fsp.mkdir(backup, { recursive: true });

      const base = path.join(repoRoot, 'base');

      if (mode === 'system') {
        await copyDir(path.join(memoryRoot, 'system'), path.join(backup, 'system'));
        await copyDir(path.join(memoryRoot, 'departments'), path.join(backup, 'departments'));
        const baseSystem = path.join(base, 'system');
        for (const name of await fsp.readdir(baseSystem)) {
          if (name === 'settings.json') {
            continue;
          }
          await fsp.copyFile(path.join(baseSystem, name), path.join(memoryRoot, 'system', name));
        }
        for (const dept of await fsp.readdir(path.join(base, 'departments'))) {
          const source = path.join(base, 'departments', dept, '_base.md');
          if (fs.existsSync(source)) {
            await fsp.copyFile(source, path.join(memoryRoot, 'departments', dept, '_base.md'));
          }
        }
        // Root guides are agent-facing system files too; a system reset must
        // refresh them instead of leaving an old copy behind.
        for (const name of ['AGENTS.md', 'CLAUDE.md', 'README.md']) {
          const source = path.join(base, name);
          const target = path.join(memoryRoot, name);
          if (!fs.existsSync(source)) {
            continue;
          }
          if (fs.existsSync(target)) {
            await fsp.copyFile(target, path.join(backup, name));
          }
          await fsp.copyFile(source, target);
        }
      } else {
        // A full reset is a clean install: everything the app created under the
        // memory root goes away, and only the shipped base template returns.
        // Language, theme and alert style are device preferences, so they stay.
        let general = null;
        try {
          const current = JSON.parse(
            await fsp.readFile(path.join(memoryRoot, 'system', 'settings.json'), 'utf8'),
          );
          general = current.general ?? null;
        } catch {
          general = null;
        }
        // Most likely locked directory first: if it cannot be removed, abort
        // before the rest of the memory is deleted.
        const managed = [
          '_import',
          'inbox',
          'proposals',
          'tasks',
          'data',
          'projects',
          'personal',
          'departments',
          'system',
          '_archived',
        ];
        for (const name of managed) {
          const source = path.join(memoryRoot, name);
          if (fs.existsSync(source)) {
            await copyDir(source, path.join(backup, name));
          }
        }
        for (const name of ['AGENTS.md', 'CLAUDE.md', 'README.md']) {
          const source = path.join(memoryRoot, name);
          if (fs.existsSync(source)) {
            await fsp.copyFile(source, path.join(backup, name));
          }
        }
        try {
          for (const name of managed) {
            await fsp.rm(path.join(memoryRoot, name), {
              recursive: true,
              force: true,
              maxRetries: 8,
              retryDelay: 250,
            });
          }
          await fsp.cp(base, memoryRoot, { recursive: true });
          const settingsPath = path.join(memoryRoot, 'system', 'settings.json');
          await fsp.rm(settingsPath, { force: true });
          await fsp.copyFile(path.join(memoryRoot, 'system', 'settings.example.json'), settingsPath);
          if (general) {
            const fresh = JSON.parse(await fsp.readFile(settingsPath, 'utf8'));
            fresh.general = { ...(fresh.general ?? {}), ...general };
            await fsp.writeFile(settingsPath, `${JSON.stringify(fresh, null, 2)}\n`, 'utf8');
          }
          await fsp.mkdir(path.join(memoryRoot, 'inbox', 'processing'), { recursive: true });
          await fsp.mkdir(path.join(memoryRoot, 'proposals'), { recursive: true });
          // Keep the running process in step even if the client cannot restart.
          state.settings = JSON.parse(await fsp.readFile(settingsPath, 'utf8'));
          // A full reset also forgets where the deleted projects used to live;
          // otherwise the code-map page lists stale projects from machine config.
          if (state.config?.projectPaths && Object.keys(state.config.projectPaths).length > 0) {
            const next = { ...state.config, projectPaths: {} };
            await fsp.writeFile(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
            state.config = next;
          }
        } catch (error) {
          // Restore the directories that were removed before the failure so a
          // locked file cannot leave a half-reset memory.
          for (const name of managed) {
            const saved = path.join(backup, name);
            const current = path.join(memoryRoot, name);
            if (fs.existsSync(saved) && !fs.existsSync(current)) {
              await copyDir(saved, current).catch(() => {});
            }
          }
          for (const name of ['AGENTS.md', 'CLAUDE.md', 'README.md']) {
            const saved = path.join(backup, name);
            const current = path.join(memoryRoot, name);
            if (fs.existsSync(saved) && !fs.existsSync(current)) {
              await fsp.copyFile(saved, current).catch(() => {});
            }
          }
          logger?.warn(`reset full failed: ${error.message}; backup at ${backup}`);
          return {
            error: 'memory-busy',
            message:
              `Hafıza sıfırlanamadı: ${error.code ?? 'kilitli dosya'}. ` +
              'Explorer, ajan veya terminal penceresini kapatıp tekrar dene. ' +
              `Yedek: ${toPosix(path.relative(dirs.configDir, backup))}`,
            backup: toPosix(path.relative(dirs.configDir, backup)),
          };
        }
      }

      if (mode === 'full') {
        await state.notifications?.clear?.();
      }

      await writeManifest(memoryRoot);
      let commit = null;
      try {
        commit = await git().commit({ message: `chore(memory): reset to base (${mode})` });
      } catch (error) {
        commit = { committed: false, error: error.message };
      }

      logger?.warn(`reset ${mode}; backup at ${backup}`);
      return { reset: mode, backup: toPosix(path.relative(dirs.configDir, backup)), commit, remote };
    }),
  );
}
