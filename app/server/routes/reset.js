import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { writeManifest } from '../manifest.js';
import { toPosix } from '../paths.js';
import { copyDir } from './context.js';

/** Reset the memory to the shipped base templates, after a backup. */
export function registerResetRoutes(app, c) {
  const { guard, memoryRoot, dirs, logger, git, repoRoot } = c;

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
      } else {
        await copyDir(path.join(memoryRoot, 'system'), path.join(backup, 'system'));
        await copyDir(path.join(memoryRoot, 'departments'), path.join(backup, 'departments'));
        if (fs.existsSync(path.join(memoryRoot, 'projects'))) {
          await copyDir(path.join(memoryRoot, 'projects'), path.join(backup, 'projects'));
        }

        for (const dir of ['projects', 'departments']) {
          await fsp.rm(path.join(memoryRoot, dir), { recursive: true, force: true });
        }
        await fsp.cp(base, memoryRoot, { recursive: true });
        await fsp.rm(path.join(memoryRoot, 'system', 'settings.json'), { force: true });
        await fsp.copyFile(
          path.join(memoryRoot, 'system', 'settings.example.json'),
          path.join(memoryRoot, 'system', 'settings.json'),
        );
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
