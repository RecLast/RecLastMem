import { writeManifest } from '../manifest.js';
import { ScanError, scanProject } from '../project-scan.js';
import { DepartmentError } from '../departments.js';
import { ProjectError } from '../projects.js';

/** Departments and projects: the "how we work" and "what we do" roots. */
export function registerOrgRoutes(app, c) {
  const { guard, memoryRoot, state, logger, departments, projects, graphify, saveProjectPath } = c;
  let graphifyStatusCache = null;

  app.get(
    '/api/departments',
    guard(async () => {
      const service = departments();
      const list = await service.list();
      return {
        ...list,
        active: list.active.map((item) => ({ ...item, references: service.references(item.id) })),
      };
    }),
  );

  app.post(
    '/api/departments',
    guard(async (request) => {
      try {
        const created = await departments().create(request.body ?? {});
        await writeManifest(memoryRoot);
        return created;
      } catch (error) {
        if (error instanceof DepartmentError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.put(
    '/api/departments/:id',
    guard(async (request) => {
      try {
        const updated = await departments().update(request.params.id, request.body ?? {});
        await writeManifest(memoryRoot);
        return updated;
      } catch (error) {
        if (error instanceof DepartmentError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/departments/:id/archive',
    guard(async (request) => {
      try {
        const result = await departments().archive(request.params.id);
        await writeManifest(memoryRoot);
        return result;
      } catch (error) {
        if (error instanceof DepartmentError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/departments/:id/restore',
    guard(async (request) => {
      try {
        const result = await departments().restore(request.params.id);
        await writeManifest(memoryRoot);
        return result;
      } catch (error) {
        if (error instanceof DepartmentError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.get(
    '/api/projects',
    guard(async () => projects().list({ codePaths: state.config.projectPaths ?? {} })),
  );
  app.post(
    '/api/projects/scan',
    guard(async (request) => {
      try {
        const result = await scanProject({
          memoryRoot,
          targetPath: request.body?.path,
          name: request.body?.name,
          goal: request.body?.goal,
          departments: request.body?.departments ?? ['software'],
          runGraphify: request.body?.graphify !== false,
          projects: projects(),
          graphify: graphify(),
          saveProjectPath,
          logger,
        });
        await writeManifest(memoryRoot);
        return result;
      } catch (error) {
        if (error instanceof ScanError || error instanceof ProjectError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/projects',
    guard(async (request) => {
      try {
        const created = await projects().create(request.body ?? {}, {
          codePaths: state.config.projectPaths ?? {},
        });
        if (request.body?.codePath) {
          await saveProjectPath(created.created, request.body.codePath);
        }
        await writeManifest(memoryRoot);
        return {
          ...created,
          codePath: state.config.projectPaths?.[created.created] ?? request.body?.codePath ?? null,
        };
      } catch (error) {
        if (error instanceof ProjectError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.put(
    '/api/projects/:slug',
    guard(async (request) => {
      try {
        const { codePath, ...fields } = request.body ?? {};
        const updated = await projects().update(request.params.slug, fields);
        if (codePath !== undefined) {
          if (codePath === null || codePath === '') {
            await c.clearProjectPath(request.params.slug);
          } else {
            await saveProjectPath(request.params.slug, codePath);
          }
        }
        await writeManifest(memoryRoot);
        return updated;
      } catch (error) {
        if (error instanceof ProjectError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/projects/:slug/archive',
    guard(async (request) => {
      try {
        const result = await projects().archive(request.params.slug);
        await writeManifest(memoryRoot);
        return result;
      } catch (error) {
        if (error instanceof ProjectError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/projects/:slug/restore',
    guard(async (request) => {
      try {
        const result = await projects().restore(request.params.slug);
        await writeManifest(memoryRoot);
        return result;
      } catch (error) {
        if (error instanceof ProjectError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  // Graphify rebuilds the code map of a project; the snapshot writes under
  // projects/<slug>/graphify and never touches the code itself.
  // Detection spawns python/uv/graphify probes; cache it so tab switches do
  // not pay that cost again.
  app.get(
    '/api/graphify/status',
    guard(async () => {
      if (graphifyStatusCache && Date.now() - graphifyStatusCache.at < 60_000) {
        return graphifyStatusCache.data;
      }
      const data = await graphify().status();
      graphifyStatusCache = { at: Date.now(), data };
      return data;
    }),
  );

  app.post(
    '/api/graphify/update',
    guard(async (request) => {
      graphifyStatusCache = null;
      return graphify().update({ slug: String(request.body?.slug ?? '') });
    }),
  );

  app.post(
    '/api/graphify/install',
    guard(async () => {
      graphifyStatusCache = null;
      return graphify().install();
    }),
  );

  app.post(
    '/api/graphify/restore',
    guard(async (request) => {
      graphifyStatusCache = null;
      return graphify().restore({ slug: String(request.body?.slug ?? '') });
    }),
  );
}
