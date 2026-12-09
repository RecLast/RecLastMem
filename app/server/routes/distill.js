import fsp from 'node:fs/promises';
import { findSectionRange, splitLines } from '../markdown.js';
import { resolveInside } from '../paths.js';

const DISTILL_PROMPT =
  'Distill the pending RecLastMem batches. Call memory_inbox_pending, read each batch ' +
  'with memory_read_batch, follow system/distill-protocol.md, then save proposals with ' +
  'memory_propose. Never write to system/, departments/, projects/ or personal/ directly.';

/** Freeze, read, apply and cancel distillation batches. */
export function registerDistillRoutes(app, c) {
  const { guard, engine, memoryRoot } = c;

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

      // Import proposals are created without a frozen inbox batch, so a missing
      // processing file must not hide a perfectly valid proposal.
      let batchData = { batch, file: null, content: '' };
      try {
        batchData = await engineInstance.readBatch({ batch });
      } catch {
        // No processing file; the proposal is still readable.
      }

      const status = await engineInstance.status();
      let proposal = null;
      try {
        proposal = await engineInstance.readProposal({ batch });
      } catch {
        proposal = null;
      }

      // Include the current section for append/replace changes so the review
      // screen can show old and new side by side.
      const contexts = {};
      if (proposal?.changes) {
        for (const [index, change] of proposal.changes.entries()) {
          let current = null;
          try {
            current = await fsp.readFile(resolveInside(memoryRoot, String(change.target)), 'utf8');
          } catch {
            current = null;
          }
          let section = null;
          if (current && change.anchor) {
            try {
              const lines = splitLines(current);
              const range = findSectionRange(lines, change.anchor);
              if (range) {
                section = lines.slice(range.start, range.end).join('\n').slice(0, 20_000);
              }
            } catch {
              section = null;
            }
          }
          contexts[index] = {
            exists: current !== null,
            section,
          };
        }
      }

      const info = status.batches.find((item) => item.batch === batch) ?? null;
      return { batch, ...batchData, proposal, contexts, status: info };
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
