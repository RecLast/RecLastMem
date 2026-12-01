/** Import staging: scan a folder, inspect it, place files, then clear. */
export function registerIngestRoutes(app, c) {
  const { guard, ingest } = c;

  app.get(
    '/api/ingest',
    guard(async () => ingest().list()),
  );

  app.post(
    '/api/ingest/scan',
    guard(async (request) =>
      ingest().scan({
        sourcePath: request.body?.path,
        name: request.body?.name,
      }),
    ),
  );

  app.get(
    '/api/ingest/:batch',
    guard(async (request) => ingest().manifest(request.params.batch)),
  );

  app.post(
    '/api/ingest/:batch/data',
    guard(async (request) =>
      ingest().importData({
        batch: request.params.batch,
        file: request.body?.file,
        id: request.body?.id,
      }),
    ),
  );

  app.post(
    '/api/ingest/:batch/place',
    guard(async (request) =>
      ingest().place({
        batch: request.params.batch,
        file: request.body?.file,
        target: request.body?.target,
      }),
    ),
  );

  app.post(
    '/api/ingest/:batch/clear',
    guard(async (request) => ingest().clear(request.params.batch)),
  );
}
