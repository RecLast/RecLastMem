import fs from 'node:fs';
import path from 'node:path';
import { createMemoryService } from '../memory-tools.js';

/**
 * Board cards, routines, calendar occurrences and quick notes.
 * Every write here also leaves a short trace in the daily inbox (plan 1.4).
 */
export function registerBoardRoutes(app, c) {
  const { guard, memoryRoot, logger, board, quick } = c;

  async function trace(kind, message, project) {
    try {
      await createMemoryService({ memoryRoot, logger }).log({
        agent: 'other',
        text: `[${kind}] ${message}`,
        kind,
        project: project || 'none',
      });
    } catch (error) {
      logger?.warn(`${kind} trace failed: ${error.message}`);
    }
  }

  app.get(
    '/api/board',
    guard(async () => board().list()),
  );

  app.get(
    '/api/board/today',
    guard(async () => board().today()),
  );

  app.get(
    '/api/calendar',
    guard(async (request) =>
      board().occurrences({
        from: request.query?.from,
        to: request.query?.to,
      }),
    ),
  );

  app.post(
    '/api/board/cards',
    guard(async (request) => {
      const card = await board().createCard(request.body ?? {});
      await trace('board', `added: ${card.title}`, card.project);
      return card;
    }),
  );

  app.patch(
    '/api/board/cards/:id',
    guard(async (request) => {
      const card = await board().updateCard(request.params.id, request.body ?? {});
      if (request.body?.status === 'done') {
        await trace('board', `done: ${card.title}`, card.project);
      }
      return card;
    }),
  );

  app.post(
    '/api/board/cards/:id/archive',
    guard(async (request) => board().archiveCard(request.params.id)),
  );

  app.delete(
    '/api/board/cards/:id',
    guard(async (request) => board().deleteCard(request.params.id)),
  );

  app.get(
    '/api/board/routines',
    guard(async () => board().listRoutines()),
  );

  app.post(
    '/api/board/routines',
    guard(async (request) => {
      const routine = await board().createRoutine(request.body ?? {});
      await trace('routine', `added: ${routine.title}`, routine.project);
      return routine;
    }),
  );

  app.patch(
    '/api/board/routines/:id',
    guard(async (request) => board().updateRoutine(request.params.id, request.body ?? {})),
  );

  app.post(
    '/api/board/routines/:id/done',
    guard(async (request) => {
      const result = await board().routineDone(request.params.id);
      await trace('routine', `done: ${result?.routine?.title ?? request.params.id}`, result?.routine?.project);
      return result;
    }),
  );

  app.post(
    '/api/board/routines/:id/archive',
    guard(async (request) => board().archiveRoutine(request.params.id)),
  );

  app.delete(
    '/api/board/routines/:id',
    guard(async (request) => board().deleteRoutine(request.params.id)),
  );

  app.get(
    '/api/quick',
    guard(async () => quick().list()),
  );

  app.post(
    '/api/quick',
    guard(async (request) => {
      const note = await quick().add(request.body ?? {});
      await trace('note', `added: ${note.title || note.id}`, note.project);
      return note;
    }),
  );

  app.get(
    '/api/quick/image/:file',
    guard(async (request, reply) => {
      const name = String(request.params.file ?? '');
      if (!/^q_[A-Za-z0-9_-]+\.(png|jpg|webp|gif)$/.test(name)) {
        return reply.code(400).send({ error: 'invalid-file' });
      }
      const file = path.join(memoryRoot, 'tasks', 'quick', 'attachments', name);
      if (!fs.existsSync(file)) {
        return reply.code(404).send({ error: 'not-found' });
      }
      const extension = path.extname(name).slice(1);
      const mime = extension === 'jpg' ? 'image/jpeg' : `image/${extension}`;
      return reply.type(mime).send(fs.createReadStream(file));
    }),
  );

  app.post(
    '/api/quick/:id/archive',
    guard(async (request) => quick().archive(request.params.id)),
  );

  app.delete(
    '/api/quick/:id',
    guard(async (request) => quick().remove(request.params.id)),
  );

  app.patch(
    '/api/quick/:id',
    guard(async (request) => quick().update(request.params.id, request.body ?? {})),
  );

  app.post(
    '/api/quick/:id/converted',
    guard(async (request) =>
      quick().update(request.params.id, { convertedTo: request.body?.target ?? null }),
    ),
  );
}
