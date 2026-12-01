import { runHealthCheck } from './health.js';
import { createDistillEngine } from './distill.js';
import { writeManifest } from './manifest.js';

/**
 * Mechanical routines plus the daily freeze. Freezing turns today's inbox into
 * distillation batches; applying proposals always stays a reviewed step.
 */
export function createTasks({
  memoryRoot,
  settings,
  projectPaths = {},
  git,
  graphify,
  logger,
  distill = true,
  onDistill,
  runAgent,
}) {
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

    // Freeze pending daily notes, then apply the safe (non-conflicting)
    // proposals that already exist. Conflicts stay pending for the user.
    let distilled = null;
    if (distill) {
      try {
        const engine = createDistillEngine({ memoryRoot, settings, logger });
        const result = await engine.start();
        const batches = Array.isArray(result?.batches) ? result.batches : [];
        let applied = 0;
        let waiting = 0;

        // Ask an agent to propose changes, at most three times. Without a
        // proposal the batch simply stays for the next run.
        if (batches.length > 0 && typeof runAgent === 'function') {
          for (let attempt = 1; attempt <= 3; attempt += 1) {
            try {
              await runAgent();
            } catch (error) {
              logger?.warn(`daily: agent attempt ${attempt} failed: ${error.message}`);
            }
            const current = await engine.status();
            if (current.batches.some((item) => item.hasProposal)) {
              break;
            }
          }
        }

        for (const batch of batches) {
          const status = await engine.status();
          const info = status.batches.find((item) => item.batch === batch.batch);
          if (!info?.hasProposal) {
            continue;
          }
          try {
            const outcome = await engine.apply({
              batch: batch.batch,
              decisions: {},
              safeOnly: true,
            });
            applied += outcome.applied ?? 0;
            waiting += Array.isArray(outcome.pending) ? outcome.pending.length : 0;
          } catch (error) {
            logger?.warn(`daily: apply ${batch.batch} failed: ${error.message}`);
          }
        }
        distilled = { batches: batches.length, applied, pending: waiting };
        if (batches.length > 0) {
          logger?.info(
            `daily: froze ${batches.length} batch(es), applied ${applied} change(s), ${waiting} waiting`,
          );
          await onDistill?.(distilled);
        }
      } catch (error) {
        distilled = { error: error.message };
        logger?.warn(`daily: distillation freeze failed: ${error.message}`);
      }
    }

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
      distilled,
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
