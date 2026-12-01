import { createMapService } from '../map.js';

/** Memory and code graphs for the map view (plan 10). */
export function registerMapRoutes(app, c) {
  const { guard, memoryRoot, logger } = c;
  const map = () => createMapService({ memoryRoot, logger });

  app.get(
    '/api/map/memory',
    guard(async () => map().memoryMap()),
  );

  app.get(
    '/api/map/code',
    guard(async (request) => map().codeMap({ slug: request.query?.slug })),
  );
}
