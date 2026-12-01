/** Git status, diff and the two manual operations. */
export function registerGitRoutes(app, c) {
  const { guard, git } = c;

  app.get(
    '/api/git/status',
    guard(async () => git().status()),
  );

  app.get(
    '/api/git/diff',
    guard(async () => git().diff()),
  );

  app.post(
    '/api/git/push',
    guard(async (request) => git().push({ confirm: request.body?.confirm === true })),
  );

  app.post(
    '/api/git/commit',
    guard(async (request) => git().commit({ message: request.body?.message })),
  );

  app.get(
    '/api/git/remote',
    guard(async () => git().remoteStatus()),
  );

  app.get(
    '/api/git/log',
    guard(async (request) => git().log({ limit: request.query?.limit })),
  );

  app.get(
    '/api/git/show',
    guard(async (request) => git().show({ hash: request.query?.hash })),
  );
}
