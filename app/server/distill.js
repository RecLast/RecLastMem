import fs from 'node:fs';
import path from 'node:path';
import { readIfExists } from './atomic.js';
import { parseJson } from './json.js';
import { acquireInstanceLock } from './lock.js';
import {
  appendNewSection,
  appendToSection,
  ensureFrontmatter,
  findSectionRange,
  replaceSection,
  replaceTextInSection,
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
const BATCH_ID = /^\d{4}-\d{2}-\d{2}-\d{3}$/;

function requireBatch(batch) {
  const value = String(batch ?? '');
  if (!BATCH_ID.test(value)) {
    throw new DistillError(`invalid batch id: ${value}`, 'invalid-batch');
  }
  return value;
}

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


/** Body of a composed file without frontmatter and the H1 title. */
function bodyOf(text) {
  let value = String(text ?? '');
  if (value.startsWith('---')) {
    const end = value.indexOf('\n---', 3);
    if (end !== -1) {
      value = value.slice(end + 4);
    }
  }
  return value.replace(/^\s*#\s+.*$/m, '').trim();
}

function scopeOwner(key) {
  if (key.startsWith('projects/')) {
    return { scope: 'project', owner: key.split('/')[1] };
  }
  if (key.startsWith('departments/')) {
    return { scope: 'department', owner: key.split('/')[1] };
  }
  if (key.startsWith('personal/')) {
    return { scope: 'personal', owner: 'personal' };
  }
  return { scope: 'global', owner: 'global' };
}

function sectionBase(key, section, date) {
  const { scope, owner } = scopeOwner(key);
  const title =
    String(section ?? '').replace(/^##\s*/, '').trim() || path.basename(key, '.md');
  return ensureFrontmatter(`# ${title}\n`, { type: 'summary', scope, owner, date });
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

  /**
   * Writes a canonical file and, when it exceeds the line limit, splits it
   * into linked part files instead of silently growing one huge file.
   */
  async function writeWithParts({ key, content, date, touched }) {
    const limit = Math.max(100, Number(settings?.distill?.maxFileLines) || 4000);
    const lines = splitLines(content);
    if (lines.length <= limit) {
      await store.write(key, content);
      touched.add(key);
      return [key];
    }

    const ext = path.extname(key) || '.md';
    const base = key.endsWith(ext) ? key.slice(0, -ext.length) : key;
    // Leave room for the continuation link and part frontmatter.
    const chunkLimit = Math.max(100, limit - 10);
    const chunkCount = Math.ceil(lines.length / chunkLimit);
    const partKeys = [key];
    for (let index = 1; index < chunkCount; index += 1) {
      let candidate = `${base}-part${index + 1}${ext}`;
      let suffix = 2;
      while (fs.existsSync(path.join(memoryRoot, candidate))) {
        candidate = `${base}-part${index + 1}-${suffix}${ext}`;
        suffix += 1;
      }
      partKeys.push(candidate);
    }

    const scope = key.startsWith('projects/')
      ? 'project'
      : key.startsWith('departments/')
        ? 'department'
        : key.startsWith('personal/')
          ? 'personal'
          : 'global';
    const owner =
      key.startsWith('projects/') || key.startsWith('departments/')
        ? key.split('/')[1]
        : key.startsWith('personal/')
          ? 'personal'
          : 'global';
    const written = [];

    for (let index = 0; index < chunkCount; index += 1) {
      let text = lines.slice(index * chunkLimit, (index + 1) * chunkLimit).join('\n');
      if (index > 0) {
        text = ensureFrontmatter(`> Part ${index + 1} of [[${key}]]\n\n${text}`, {
          type: 'summary',
          scope,
          owner,
          date,
        });
      }
      if (index < chunkCount - 1) {
        text = `${text.trimEnd()}\n\n> Continued in [[${partKeys[index + 1]}]]\n`;
      }
      text = setUpdatedDate(text, date);
      await store.write(partKeys[index], text);
      written.push(partKeys[index]);
    }

    for (const part of written) {
      touched.add(part);
    }
    return written;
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
      requireBatch(batch);
      const file = `inbox/processing/${batch}.md`;
      const content = await readIfExists(path.join(memoryRoot, file));
      if (content === null) {
        throw new DistillError(`batch not found: ${batch}`, 'batch-not-found');
      }
      return { batch, file, content };
    },

    async readProposal({ batch }) {
      requireBatch(batch);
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
      requireBatch(batch);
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
        let plan = [];
        const pending = [];
        const skipped = [];

        for (const [index, change] of proposal.changes.entries()) {
          const decision = decisions[index];
          const isConflict = Boolean(change.conflict);

          // "skip" is a no-op record from the agent (for example an import
          // trace that was already in canonical memory). It never needs a
          // decision and must not keep the batch open.
          if (change.action === 'skip') {
            skipped.push({ index, target: change.target });
            continue;
          }

          if (isConflict && !decision) {
            pending.push({ index, reason: 'conflict', conflict: change.conflict, target: change.target });
            continue;
          }
          if (!isConflict && autoApply === 'ask-all' && !decision) {
            pending.push({ index, reason: 'confirmation-required', target: change.target });
            continue;
          }
          if (decision === 'skip' || decision === 'keep_existing' || decision === 'keep') {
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
            decision === 'replace'
              ? 'replace'
              : decision === 'accept_new'
                ? 'accept_new'
                : decision === 'both' || decision === 'append'
                  ? 'append'
                  : change.action === 'skip'
                    ? 'skip'
                    : 'apply';

          if (effective === 'skip') {
            skipped.push({ index, target: change.target });
            continue;
          }

          if (change.target.includes('/_archived/')) {
            pending.push({ index, reason: 'target-archived', target: change.target });
            continue;
          }

          const target = resolveInside(memoryRoot, change.target);
          plan.push({ index, change, effective, target });
        }

        // Validate the whole plan before writing anything. A stale target does
        // not abort the batch: the change waits, or a missing section target is
        // created, and every other change still applies.
        for (const item of plan) {
          const key = item.change.target;
          if (!cache.has(key)) {
            cache.set(key, await readIfExists(item.target));
          }
          const current = cache.get(key);

          if (item.change.action === 'create') {
            if (current === null) {
              continue;
            }
            // The same content may already be in the file from an earlier
            // import; never ask the user to approve an exact duplicate.
            if (sameText(current, bodyOf(item.change.content))) {
              item.blocked = true;
              skipped.push({ index: item.index, target: key, reason: 'duplicate' });
              continue;
            }
            item.blocked = true;
            pending.push({ index: item.index, reason: 'target-exists', target: key });
            continue;
          }
          if (current === null) {
            const section = String(item.change.section ?? '').trim();
            const anchor = String(item.change.anchor ?? '').trim();
            if (
              (item.change.action === 'append_section' && section.startsWith('## ')) ||
              ((item.change.action === 'append' || item.change.action === 'replace_section') &&
                anchor.startsWith('## '))
            ) {
              item.createMissing = true;
              continue;
            }
            item.blocked = true;
            pending.push({ index: item.index, reason: 'target-missing', target: key });
            continue;
          }
          if (
            item.change.action !== 'append' &&
            item.change.action !== 'append_section' &&
            item.change.action !== 'replace_section'
          ) {
            item.blocked = true;
            pending.push({ index: item.index, reason: 'invalid-action', target: key });
            continue;
          }
          if (item.change.action === 'append_section') {
            if (!String(item.change.section ?? '').trim().startsWith('## ')) {
              item.blocked = true;
              pending.push({ index: item.index, reason: 'missing-anchor', target: key });
            }
            continue;
          }
          if (!item.change.anchor) {
            item.blocked = true;
            pending.push({ index: item.index, reason: 'missing-anchor', target: key });
            continue;
          }
          if (!findSectionRange(splitLines(current), item.change.anchor)) {
            // Imported notes often target a heading that does not exist yet.
            // Treat it as a new section instead of blocking the whole batch.
            item.missingAnchor = true;
          }
        }
        plan = plan.filter((item) => !item.blocked);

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
            const { scope, owner } = scopeOwner(key);
            next = ensureFrontmatter(item.change.content, { type: 'summary', scope, owner, date });
          } else if (item.change.action === 'append_section') {
            const base = current ?? sectionBase(key, item.change.section, date);
            const sectionExists = findSectionRange(splitLines(base), item.change.section);
            next =
              item.effective === 'replace' && sectionExists
                ? replaceSection(base, item.change.section, item.change.content)
                : appendNewSection(base, item.change.section, item.change.content);
          } else if (item.change.action === 'replace_section') {
            const base = current ?? sectionBase(key, item.change.anchor, date);
            const missing = !current || item.missingAnchor;
            next = missing
              ? appendNewSection(base, item.change.anchor, item.change.content)
              : item.effective === 'append'
                ? appendToSection(base, item.change.anchor, item.change.content)
                : replaceSection(base, item.change.anchor, item.change.content);
          } else if (item.effective === 'replace' || item.effective === 'accept_new') {
            // Replace the conflicting text when there is one; otherwise replace
            // the whole section. Fall back to a new section when the heading or
            // the file is not present yet, and to append if the old text vanished.
            const base = current ?? sectionBase(key, item.change.anchor, date);
            const missing = !current || item.missingAnchor;
            const replaced = missing
              ? appendNewSection(base, item.change.anchor, item.change.content)
              : item.change.conflict?.existing
                ? replaceTextInSection(
                    base,
                    item.change.anchor,
                    item.change.conflict.existing,
                    item.change.content,
                  )
                : replaceSection(base, item.change.anchor, item.change.content);
            next = replaced ?? appendNewSection(base, item.change.anchor, item.change.content);
          } else {
            const base = current ?? sectionBase(key, item.change.anchor, date);
            const missing = !current || item.missingAnchor;
            next = missing
              ? appendNewSection(base, item.change.anchor, item.change.content)
              : appendToSection(base, item.change.anchor, item.change.content);
          }

          const withDate = setUpdatedDate(next, date);
          await writeWithParts({ key, content: withDate, date, touched });
          cache.set(key, withDate);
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

    /** Returns a frozen batch to the inbox, or discards an import proposal. */
    async cancel({ batch }) {
      requireBatch(batch);
      return withLock(async () => {
        const processingFile = `inbox/processing/${batch}.md`;
        const proposalFile = `proposals/${batch}.json`;
        const content = await readIfExists(path.join(memoryRoot, processingFile));
        const proposal = await readIfExists(path.join(memoryRoot, proposalFile));
        if (content === null && proposal === null) {
          throw new DistillError(`batch not found: ${batch}`, 'batch-not-found');
        }

        let restoredTo = null;
        if (content !== null) {
          const date = batch.slice(0, 10);
          restoredTo = `inbox/${date}.md`;
          const existing = (await readIfExists(path.join(memoryRoot, restoredTo))) ?? '';
          const merged =
            existing.trim().length > 0
              ? `${existing.trimEnd()}\n\n${content.trimEnd()}\n`
              : content;
          await store.write(restoredTo, merged);
          await store.remove(processingFile);
        }
        if (proposal !== null) {
          await store.remove(proposalFile);
        }

        return { batch, restoredTo, proposal: proposal !== null };
      });
    },
  };
}
