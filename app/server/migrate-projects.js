import { createProjectsService, validateSlug } from './projects.js';

/**
 * Older versions kept the project list in settings.projects[]. The source of
 * truth is now projects/<slug>/index.md plus config.projectPaths.
 * Idempotent: running it again changes nothing.
 */
export async function migrateLegacyProjects({
  memoryRoot,
  settings,
  config,
  templateDir,
  saveSettings,
  saveConfig,
  logger,
}) {
  const legacy = Array.isArray(settings?.projects) ? settings.projects : [];
  const projectPaths = { ...(config?.projectPaths ?? {}) };
  let migrated = 0;

  if (legacy.length > 0) {
    const projects = createProjectsService({ memoryRoot, templateDir });
    for (const entry of legacy) {
      const slug = String(entry?.slug ?? '').trim();
      if (slug.length === 0) {
        continue;
      }
      try {
        validateSlug(slug);
      } catch {
        logger?.warn(`project migration: skipping invalid slug "${slug}"`);
        continue;
      }

      if (entry?.codePath) {
        projectPaths[slug] = entry.codePath;
      }

      try {
        await projects.create({ slug, name: entry?.name ?? slug, goal: '', departments: [] });
        migrated += 1;
      } catch (error) {
        if (error.code !== 'slug-exists') {
          logger?.warn(`project migration: ${slug}: ${error.message}`);
        }
      }
    }
  }

  const cleanedSettings =
    legacy.length > 0 ? { ...settings, projects: [] } : settings;

  if (legacy.length > 0) {
    saveSettings(cleanedSettings);
  }

  if (JSON.stringify(projectPaths) !== JSON.stringify(config?.projectPaths ?? {})) {
    saveConfig({ ...config, projectPaths });
  }

  if (migrated > 0) {
    logger?.info(`project migration: ${migrated} project(s) moved to projects/ and projectPaths`);
  }

  return { migrated, settings: cleanedSettings, projectPaths };
}
