import { createMemoryService } from '../memory-tools.js';
import { assertLocation, discoverLocation, listCandidates } from '../projects-location.js';

/**
 * Project locations are machine-specific: they live in config.json, never in
 * memory files or the repository (plan 11.1, 11.2).
 */
export function registerLocationRoutes(app, c) {
  const { guard, memoryRoot, dirs, state, logger, projects, saveProjectPath } = c;

  async function trace(slug) {
    try {
      await createMemoryService({ memoryRoot, logger }).log({
        agent: 'other',
        text: `[project] location updated: ${slug}`,
        kind: 'project',
        project: slug,
      });
    } catch (error) {
      logger?.warn(`project trace failed: ${error.message}`);
    }
  }

  async function saveRoots(roots) {
    const clean = roots
      .map((root) => String(root ?? '').trim())
      .filter((root) => root.length > 0)
      .slice(0, 10);
    const next = { ...state.config, projectRoots: clean };
    await c.writeConfig(next);
    state.config = next;
    return clean;
  }

  app.get(
    '/api/project-roots',
    guard(async () => ({ roots: state.config.projectRoots ?? [] })),
  );

  app.put(
    '/api/project-roots',
    guard(async (request) => {
      const roots = Array.isArray(request.body?.roots) ? request.body.roots : [];
      return { roots: await saveRoots(roots) };
    }),
  );

  app.get(
    '/api/projects/locations/candidates',
    guard(async () => ({
      candidates: listCandidates({ roots: state.config.projectRoots ?? [] }),
    })),
  );

  app.put(
    '/api/projects/:slug/location',
    guard(async (request) => {      const slug = String(request.params.slug ?? '');
      const target = await assertLocation({ slug, target: request.body?.path });
      await saveProjectPath(slug, target);
      await trace(slug);
      return { saved: true, slug, path: target };
    }),
  );

  // One match per project is applied; several matches are returned to the user.
  app.post(
    '/api/projects/locations/discover',
    guard(async () => {
      const roots = state.config.projectRoots ?? [];
      const codePaths = state.config.projectPaths ?? {};
      const { active } = await projects().list({ codePaths });
      const applied = [];
      const ambiguous = [];
      const missing = [];

      for (const project of active) {
        if (codePaths[project.slug]) {
          continue;
        }
        const found = await discoverLocation({ slug: project.slug, roots });
        if (found.auto) {
          await saveProjectPath(project.slug, found.auto);
          await trace(project.slug);
          applied.push({ slug: project.slug, path: found.auto });
        } else if (found.matches.length > 1) {
          ambiguous.push({ slug: project.slug, matches: found.matches });
        } else {
          missing.push(project.slug);
        }
      }

      return { applied, ambiguous, missing };
    }),
  );

  void dirs;
}