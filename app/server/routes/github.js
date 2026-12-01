import path from 'node:path';
import { createGithubService } from '../github.js';
import { assertAdoptable } from '../relocate.js';
import { atomicWrite } from '../atomic.js';

/**
 * GitHub connection, repository listing and cloning (plan 11.2 - 11.5).
 * The token lives in the encrypted credential store; writes are limited to the
 * memory repository and clones never overwrite an existing folder.
 */
export function registerGithubRoutes(app, c) {
  const { guard, dirs, state, logger } = c;
  const github = () => createGithubService({ credentials: state.credentials });

  app.get(
    '/api/github/status',
    guard(async () => github().status()),
  );

  app.post(
    '/api/github/connect',
    guard(async (request) => github().connect({ token: request.body?.token })),
  );

  app.post(
    '/api/github/disconnect',
    guard(async () => github().disconnect()),
  );

  app.get(
    '/api/github/repos',
    guard(async () => github().listRepos()),
  );

  // A public repository can never become the memory root.
  app.post(
    '/api/github/memory/check',
    guard(async (request) => github().assertPrivate(request.body?.repo)),
  );

  app.post(
    '/api/github/memory/clone',
    guard(async (request) => {
      const repo = await github().assertPrivate(request.body?.repo);
      const target = path.resolve(String(request.body?.target ?? ''));
      await assertAdoptable(target);
      await github().clone({ fullName: repo.fullName, target });

      const next = { ...state.config, memoryRoot: target };
      await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
      state.config = next;
      logger?.info(`memory repository ${repo.fullName} cloned to ${target}`);

      return { cloned: true, fullName: repo.fullName, path: target, restartRequired: true };
    }),
  );
}
