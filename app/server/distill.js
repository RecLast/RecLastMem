import fs from 'node:fs';
import path from 'node:path';
import { readIfExists } from './atomic.js';
import { parseJson } from './json.js';
import { acquireInstanceLock } from './lock.js';
import {
  appendToSection,
  ensureFrontmatter,
  findSectionRange,
  replaceSection,
  setUpdatedDate,
  splitLines,
} from './markdown.js';
import { writeManifest } from './manifest.js';
import { resolveInside } from './paths.js';
import { FileStore } from './write-queue.js';

export class DistillError extends Error {
  constructor(message, code = 'distill-error') {
    super(message);
    this.name = 'DistillError';
    this.code = code;
  }
}

const BATCH_FILE = /^(\d{4}-\d{2}-\d{2})-(\d{3})\.md$/;

/** True when every meaningful line of `block` already exists as a line. */
function sameText(haystack, block) {
  const normalise = (value) =>
    String(value ?? '')
      .toLowerCase()
      .replace(/^[-*]\s+/, '')
      .replace(/\s+/g, ' ')
      .trim();
  const existing = new Set(
    String(haystack ?? '')
      .split(/\r?\n/)
      .map(normalise),
  );
  const lines = String(block ?? '')
    .split(/\r?\n/)
    .map(normalise)
    .filter((line) => line.length >= 8);
  if (lines.length === 0) {
    return false;
  }
  return lines.every((line) => existing.has(line));
}


function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function countEntries(text) {
  return (text.match(/^### /gm) ?? []).length;
}

/**
 * Distillation: freezes daily notes into batches, applies reviewed proposals,
 * and removes the temporary files only after a successful apply.
 */
export function createDistillEngine({ memoryRoot, settings = {}, logger, now = () => new Date() }) {
  const store = new FileStore(memoryRoot);
  const autoApply = settings?.distill?.autoApply === 'ask-all' ? 'ask-all' : 'conflicts-only';

  async function withLock(task) {
    let lock;
    try {
      lock = acquireInstanceLock(path.join(memoryRoot, '.distill.lock'));
    } catch (error) {
      throw new DistillError(error.message, 'distill-busy');
    }
    try {
      return await task();
    } finally {
      lock.release();
    }
  }

  function nextBatchFile(date) {
    const dir = path.join(memoryRoot, 'inbox', 'processing');
    fs.mkdirSync(dir, { recursive: true });
    const used = fs
      .readdirSync(dir)
      .map((name) => BATCH_FILE.exec(name))
      .filter((match) => match && match[1] === date)
      .map((match) => Number(match[2]));
    const next = used.length > 0 ? Math.max(...used) + 1 : 1;
    return `${date}-${String(next).padStart(3, '0')}.md`;
  }

  return {
    get autoApply() {
      return autoApply;
    },

    /** Moves every pending daily note into processing/ and returns the batches. */
    async start() {
      return withLock(async () => {
        const inboxDir = path.join(memoryRoot, 'inbox');
        if (!fs.existsSync(inboxDir)) {
          return { batches: [] };
        }

        const days = fs
          .readdirSync(inboxDir, { withFileTypes: true })
          .filter((entry) => entry.isFile() && /^\d{4}-\d{2}-\d{2}\.md$/.test(entry.name))
          .map((entry) => entry.name)
          .sort();

        const batches = [];
        for (const name of days) {
          const date = name.replace(/\.md$/, '');
          const content = fs.readFileSync(path.join(inboxDir, name), 'utf8');
          if (content.trim().length === 0) {
            fs.rmSync(path.join(inboxDir, name), { force: true });
            continue;
          }

          const batchFile = nextBatchFile(date);
          const batch = batchFile.replace(/\.md$/, '');
          fs.renameSync(path.join(inboxDir, name), path.join(inboxDir, 'processing', batchFile));
          batches.push({
            batch,
            file: `inbox/processing/${batchFile}`,
            date,
            entries: countEntries(content),
          });
          logger?.info(`distill: froze ${name} as ${batch}`);
        }

        return { batches };
      });
    },

    /** Batches that still have a processing file or a proposal. */
    async status() {
      const processingDir = path.join(memoryRoot, 'inbox', 'processing');
      const proposalsDir = path.join(memoryRoot, 'proposals');
      const list = (dir, pattern) =>
        fs.existsSync(dir)
          ? fs
              .readdirSync(dir)
              .filter((name) => pattern.test(name))
              .sort()
          : [];

      const batches = new Map();
      for (const name of list(processingDir, /^.+\.md$/)) {
        const id = name.replace(/\.md$/, '');
        batches.set(id, { batch: id, file: `inbox/processing/${name}`, hasProposal: false });
      }
      for (const name of list(proposalsDir, /^.+\.json$/)) {
        const id = name.replace(/\.json$/, '');
        const existing = batches.get(id) ?? { batch: id, hasProposal: false };
        existing.hasProposal = true;
        existing.proposalFile = `proposals/${name}`;
        batches.set(id, existing);
      }

      const pendingDays = fs.existsSync(path.join(memoryRoot, 'inbox'))
        ? fs
            .readdirSync(path.join(memoryRoot, 'inbox'), { withFileTypes: true })
            .filter((entry) => entry.isFile() && /^\d{4}-\d{2}-\d{2}\.md$/.test(entry.name))
            .map((entry) => `inbox/${entry.name}`)
            .sort()
        : [];

      return { autoApply, pendingDays, batches: [...batches.values()] };
    },

    async readBatch({ batch }) {
      const file = `inbox/processing/${batch}.md`;
      const content = await readIfExists(path.join(memoryRoot, file));
      if (content === null) {
        throw new DistillError(`batch not found: ${batch}`, 'batch-not-found');
      }
      return { batch, file, content };
    },

    async readProposal({ batch }) {
      const file = `proposals/${batch}.json`;
      const content = await readIfExists(path.join(memoryRoot, file));
      if (content === null) {
        throw new DistillError(`proposal not found for ${batch}`, 'proposal-not-found');
      }
      return parseJson(content, file);
    },

    /**
     * Applies a proposal.
     * decisions maps a change index to: apply | accept_new | keep_existing | both | skip.
     * Conflicts and, in ask-all mode, plain changes without a decision stay pending.
     */
    async apply({ batch, decisions = {}, safeOnly = false }) {
      return withLock(async () => {
        const proposalPath = `proposals/${batch}.json`;
        const raw = await readIfExists(path.join(memoryRoot, proposalPath));
        if (raw === null) {
          throw new DistillError(`proposal not found for ${batch}`, 'proposal-not-found');
        }

        const proposal = parseJson(raw, proposalPath);
        if (!Array.isArray(proposal.changes) || proposal.changes.length === 0) {
          throw new DistillError('proposal has no changes', 'empty-proposal');
        }

        const date = localDate(now());
        const cache = new Map();
        const plan = [];
        const pending = [];
        const skipped = [];

        for (const [index, change] of proposal.changes.entries()) {
          const decision = decisions[index];
          const isConflict = Boolean(change.conflict);

          if (isConflict && !decision) {
            pending.push({ index, reason: 'conflict', conflict: change.conflict, target: change.target });
            continue;
          }
          if (!isConflict && autoApply === 'ask-all' && !decision) {
            pending.push({ index, reason: 'confirmation-required', target: change.target });
            continue;
          }
          if (decision === 'skip' || decision === 'keep_existing') {
            skipped.push({ index, target: change.target });
            continue;
          }
          // Automatic runs are conservative: a section rewrite or a change
          // without a source waits for the user (plan P11).
          if (safeOnly && !decision) {
            if (change.action === 'replace_section') {
              pending.push({ index, reason: 'replace-needs-confirmation', target: change.target });
              continue;
            }
            if (!Array.isArray(change.sources) || change.sources.length === 0) {
              pending.push({ index, reason: 'missing-source', target: change.target });
              continue;
            }
          }

          const effective =
            decision === 'accept_new' || decision === 'both'
              ? decision
              : change.action === 'skip'
                ? 'skip'
                : 'apply';

          if (effective === 'skip') {
            skipped.push({ index, target: change.target });
            continue;
          }

          if (change.target.includes('/_archived/')) {
            throw new DistillError(
              `${change.target} is archived; restore it before writing`,
              'target-archived',
            );
          }

          const target = resolveInside(memoryRoot, change.target);
          plan.push({ index, change, effective, target });
        }

        // Validate the whole plan before writing anything.
        for (const item of plan) {
          const key = item.change.target;
          if (!cache.has(key)) {
            cache.set(key, await readIfExists(item.target));
          }
          const current = cache.get(key);

          if (item.change.action === 'create') {
            if (current !== null) {
              throw new DistillError(
                `${key} already exists; use replace_section or append`,
                'target-exists',
              );
            }
            continue;
          }
          if (current === null) {
            throw new DistillError(`${key} does not exist; use create`, 'target-missing');
          }
          if (item.change.action !== 'append' && item.change.action !== 'replace_section') {
            throw new DistillError(`unknown action: ${item.change.action}`, 'invalid-action');
          }
          if (!item.change.anchor) {
            throw new DistillError(`${key} needs an anchor for ${item.change.action}`, 'missing-anchor');
          }
          if (!findSectionRange(splitLines(current), item.change.anchor)) {
            throw new DistillError(`${key}: anchor not found: ${item.change.anchor}`, 'anchor-not-found');
          }
        }

        // Duplicate guard: never append text the file already contains. This is
        // the second half of the "write once" rule (plan 1.9).
        for (const item of [...plan]) {
          const current = cache.get(item.change.target);
          if (
            item.change.action === 'append' &&
            current !== null &&
            sameText(current, item.change.content)
          ) {
            plan.splice(plan.indexOf(item), 1);
            skipped.push({ index: item.index, target: item.change.target, reason: 'duplicate' });
          }
        }

        // Apply in order and recompute from the latest cached content, so two
        // changes to the same file do not overwrite each other.
        const touched = new Set();
        for (const item of plan) {
          const key = item.change.target;
          const current = cache.get(key);
          let next;

          if (item.change.action === 'create') {
            const scope = key.startsWith('projects/')
              ? 'project'
              : key.startsWith('departments/')
                ? 'department'
                : 'global';
            const owner = key.startsWith('projects/') || key.startsWith('departments/')
              ? key.split('/')[1]
              : 'global';
            next = ensureFrontmatter(item.change.content, { type: 'summary', scope, owner, date });
          } else if (item.effective === 'both') {
            next = appendToSection(
              current,
              item.change.anchor,
              `**Conditional variant**\n${item.change.content}`,
            );
          } else if (item.change.action === 'replace_section') {
            next = replaceSection(current, item.change.anchor, item.change.content);
          } else {
            next = appendToSection(current, item.change.anchor, item.change.content);
          }

          const withDate = setUpdatedDate(next, date);
          await store.write(key, withDate);
          cache.set(key, withDate);
          touched.add(key);
        }

        const manifest = await writeManifest(memoryRoot);

        const complete = pending.length === 0;
        if (complete) {
          await store.remove(`inbox/processing/${batch}.md`);
          await store.remove(proposalPath);
          logger?.info(`distill: applied ${batch}`);
        }

        return {
          batch,
          applied: plan.length,
          skipped: skipped.length,
          pending,
          complete,
          files: [...touched].sort(),
          manifestCounts: manifest.counts,
        };
      });
    },

    /** Returns a batch to the inbox without applying anything. */
    async cancel({ batch }) {
      return withLock(async () => {
        const processingFile = `inbox/processing/${batch}.md`;
        const content = await readIfExists(path.join(memoryRoot, processingFile));
        if (content === null) {
          throw new DistillError(`batch not found: ${batch}`, 'batch-not-found');
        }

        const date = batch.slice(0, 10);
        const target = `inbox/${date}.md`;
        const existing = (await readIfExists(path.join(memoryRoot, target))) ?? '';
        const merged = existing.trim().length > 0 ? `${existing.trimEnd()}\n\n${content.trimEnd()}\n` : content;

        await store.write(target, merged);
        await store.remove(processingFile);
        await store.remove(`proposals/${batch}.json`);

        return { batch, restoredTo: target };
      });
    },
  };
}
