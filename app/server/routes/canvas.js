import fs from 'node:fs';
import path from 'node:path';
import { createCanvasService, CANVAS_IMAGE_PATTERN } from '../canvas.js';

/** Canvas images. The canvas document itself lives inside each quick note. */
export function registerCanvasRoutes(app, c) {
  const { guard, memoryRoot, logger } = c;
  const canvas = () => createCanvasService({ memoryRoot, logger });

  app.post(
    '/api/canvas/image',
    guard(async (request) => canvas().addImage(request.body ?? {})),
  );

  app.get(
    '/api/canvas/image/:file',
    guard(async (request, reply) => {
      const name = String(request.params.file ?? '');
      if (!CANVAS_IMAGE_PATTERN.test(name)) {
        return reply.code(400).send({ error: 'invalid-file' });
      }
      const file = path.join(memoryRoot, 'tasks', 'attachments', name);
      if (!fs.existsSync(file)) {
        return reply.code(404).send({ error: 'not-found' });
      }
      const extension = path.extname(name).slice(1);
      const mime = extension === 'jpg' ? 'image/jpeg' : `image/${extension}`;
      return reply.type(mime).send(fs.createReadStream(file));
    }),
  );
}
