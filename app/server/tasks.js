import { runHealthCheck } from './health.js';
import { writeManifest } from './manifest.js';

/**
 * Mechanical routines. No LLM is involved, so these can run unattended.
 * Distillation stays manual unless an LLM backend is configured.
 */
export function createTasks({ memoryRoot, settings, projectPaths = {}, git, graphify, logger }) {
  async function refreshGraphs() {
    if (!graphify || settings?.graphify?.enabled !== true) {
      return { skipped: 'graphify-disabled' };
    }
    const results = [];
    for (const slug of Object.keys(projectPaths)) {
      try {
        results.push(await graphify.update({ slug }));
      } catch (error) {
        results.push({ slug, error: error.message });
      }
    }
    return results;
  }

  async function daily() {
    const manifest = await writeManifest(memoryRoot);
    const health = runHealthCheck(memoryRoot);
    const graphs = await refreshGraphs();

    let committed = null;
    if (git) {
      try {
        committed = await git.commit({ message: `chore(memory): daily snapshot ${new Date().toISOString().slice(0, 10)}` });
      } catch (error) {
        committed = { committed: false, error: error.message };
      }
    }

    return {
      files: manifest.counts.files,
      errors: health.summary.errors,
      warnings: health.summary.warnings,
      graphs,
      committed,
    };
  }

  async function weekly() {
    const summary = await daily();

    let pushed = null;
    if (git && settings?.git?.autoPushWeekly === true) {
      try {
        pushed = await git.push();
      } catch (error) {
        pushed = { pushed: false, error: error.message };
        logger?.warn(`weekly push skipped: ${error.message}`);
      }
    }

    return { ...summary, pushed };
  }

  return { daily, weekly };
}
