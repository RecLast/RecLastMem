const DISTILL_PROMPT =
  'Distill the pending RecLastMem batches. Call memory_inbox_pending, read each batch ' +
  'with memory_read_batch, follow system/distill-protocol.md, then save proposals with ' +
  'memory_propose. Never write to system/, departments/ or projects/ directly.';

/** Freeze, read, apply and cancel distillation batches. */
export function registerDistillRoutes(app, c) {
  const { guard, engine } = c;

  app.get(
    '/api/inbox/status',
    guard(async () => engine().status()),
  );

  app.post(
    '/api/distill/start',
    guard(async () => {
      const result = await engine().start();
      return { ...result, prompt: DISTILL_PROMPT };
    }),
  );

  app.get(
    '/api/distill/:batch',
    guard(async (request) => {
      const batch = request.params.batch;
      const engineInstance = engine();
      const [batchData, status] = await Promise.all([
        engineInstance.readBatch({ batch }),
        engineInstance.status(),
      ]);

      let proposal = null;
      try {
        proposal = await engineInstance.readProposal({ batch });
      } catch {
        proposal = null;
      }

      const info = status.batches.find((item) => item.batch === batch) ?? null;
      return { batch, ...batchData, proposal, status: info };
    }),
  );

  app.post(
    '/api/distill/:batch/apply',
    guard(async (request) => {
      const decisions = request.body?.decisions ?? {};
      return engine().apply({ batch: request.params.batch, decisions });
    }),
  );

  app.post(
    '/api/proposals/:batch/resolve',
    guard(async (request) => {
      const decisions = request.body?.decisions ?? {};
      return engine().apply({ batch: request.params.batch, decisions });
    }),
  );

  app.post(
    '/api/distill/:batch/cancel',
    guard(async (request) => engine().cancel({ batch: request.params.batch })),
  );
}
