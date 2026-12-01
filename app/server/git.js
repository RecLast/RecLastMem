import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { findSecretPatterns } from '../shared/secret-patterns.js';

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  constructor(message, code = 'git-error') {
    super(message);
    this.name = 'GitError';
    this.code = code;
  }
}

const AUTHOR = ['-c', 'user.name=RecLastMem', '-c', 'user.email=memory@reclastmem.local'];

/**
 * Reads `git diff --numstat` and decides whether a push removes more than it
 * adds. Growth is safe to upload; a shrink needs an explicit confirmation.
 */
export function classifyDiff(numstat) {
  let additions = 0;
  let deletions = 0;
  let removedFiles = 0;
  let files = 0;
  for (const line of String(numstat ?? '').split(/\r?\n/)) {
    const match = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!match) {
      continue;
    }
    files += 1;
    const add = match[1] === '-' ? 0 : Number(match[1]);
    const del = match[2] === '-' ? 0 : Number(match[2]);
    additions += add;
    deletions += del;
    if (del > 0 && add === 0) {
      removedFiles += 1;
    }
  }
  return {
    files,
    additions,
    deletions,
    removedFiles,
    destructive: removedFiles > 0 || deletions > 50,
  };
}

async function git(cwd, args, { allowFailure = false } = {}) {
  try {
    const { stdout } = await execFileAsync('git', [...AUTHOR, ...args], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout.trimEnd();
  } catch (error) {
    if (allowFailure) {
      return { error: error.stderr?.trim() || error.message, code: error.code };
    }
    throw new GitError(error.stderr?.trim() || error.message, 'git-command-failed');
  }
}

export function createGit({ memoryRoot, settings = {}, logger, commandRunner = git }) {
  const requirePrivate = settings?.git?.requirePrivateRemote !== false;

  async function hasRemote() {
    const remotes = await commandRunner(memoryRoot, ['remote'], { allowFailure: true });
    return typeof remotes === 'string' && remotes.split('\n').includes('origin');
  }

  /** Applies the remote URL from settings, adding or updating origin. */
  async function ensureRemote() {
    const url = settings?.git?.remoteUrl;
    if (typeof url !== 'string' || url.trim().length === 0) {
      return;
    }
    const current = await commandRunner(memoryRoot, ['remote', 'get-url', 'origin'], {
      allowFailure: true,
    });
    if (typeof current === 'string' && current.trim() === url.trim()) {
      return;
    }
    if (typeof current === 'string') {
      await commandRunner(memoryRoot, ['remote', 'set-url', 'origin', url.trim()]);
    } else {
      await commandRunner(memoryRoot, ['remote', 'add', 'origin', url.trim()]);
    }
  }

  return {
    async status() {
      if (!fs.existsSync(path.join(memoryRoot, '.git'))) {
        return { isRepo: false, branch: null, changes: [], ahead: 0, behind: 0, remote: null };
      }

      const branch = await commandRunner(memoryRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], {
        allowFailure: true,
      });
      const porcelain = await commandRunner(memoryRoot, ['status', '--porcelain'], {
        allowFailure: true,
      });
      const changes =
        typeof porcelain === 'string' && porcelain.length > 0
          ? porcelain.split('\n').filter(Boolean).map((line) => ({
              status: line.slice(0, 2).trim(),
              path: line.slice(3).trim(),
            }))
          : [];

      const remoteUrl = await commandRunner(memoryRoot, ['remote', 'get-url', 'origin'], {
        allowFailure: true,
      });

      let ahead = 0;
      let behind = 0;
      if (typeof remoteUrl === 'string' && typeof branch === 'string') {
        const counts = await commandRunner(
          memoryRoot,
          ['rev-list', '--left-right', '--count', `origin/${branch}...HEAD`],
          { allowFailure: true },
        );
        if (typeof counts === 'string' && counts.includes('\t')) {
          const [remoteOnly, localOnly] = counts.split('\t').map(Number);
          behind = Number.isFinite(remoteOnly) ? remoteOnly : 0;
          ahead = Number.isFinite(localOnly) ? localOnly : 0;
        }
      }

      return {
        isRepo: true,
        branch: typeof branch === 'string' ? branch : null,
        changes,
        ahead,
        behind,
        remote: typeof remoteUrl === 'string' ? remoteUrl : null,
        clean: changes.length === 0,
      };
    },

    /** Summary used before exports: is a remote configured, and is it dirty? */
    async remoteStatus() {
      const current = await this.status();
      return {
        connected: current.isRepo && Boolean(current.remote),
        dirtyCount: current.changes.length,
        branch: current.branch,
        ahead: current.ahead,
        behind: current.behind,
      };
    },

    async diff() {
      const stat = await commandRunner(memoryRoot, ['diff', '--stat'], { allowFailure: true });
      const staged = await commandRunner(memoryRoot, ['diff', '--cached', '--stat'], {
        allowFailure: true,
      });
      const patch = await commandRunner(memoryRoot, ['diff', '--unified=2'], { allowFailure: true });

      return {
        stat: typeof stat === 'string' ? stat : '',
        staged: typeof staged === 'string' ? staged : '',
        patch: typeof patch === 'string' ? patch.slice(0, 200_000) : '',
        truncated: typeof patch === 'string' && patch.length > 200_000,
      };
    },

    /** Returns the staged files that contain secret-like content. */
    async scanForSecrets() {
      const files = await commandRunner(memoryRoot, ['diff', '--cached', '--name-only'], {
        allowFailure: true,
      });
      if (typeof files !== 'string' || files.length === 0) {
        return [];
      }

      const hits = [];
      for (const rel of files.split('\n').filter(Boolean)) {
        const absolute = path.join(memoryRoot, rel);
        if (!fs.existsSync(absolute) || fs.statSync(absolute).isDirectory()) {
          continue;
        }
        const size = fs.statSync(absolute).size;
        if (size > 2 * 1024 * 1024) {
          continue;
        }
        const text = await fsp.readFile(absolute, 'utf8');
        const findings = findSecretPatterns(text);
        if (findings.length > 0) {
          hits.push({ path: rel, patterns: findings.map((finding) => finding.code) });
        }
      }
      return hits;
    },

    async commit({ message, date = new Date() } = {}) {
      await commandRunner(memoryRoot, ['add', '-A']);
      const staged = await commandRunner(memoryRoot, ['diff', '--cached', '--name-only']);
      if (typeof staged !== 'string' || staged.length === 0) {
        return { committed: false, reason: 'nothing-to-commit' };
      }

      const secrets = await this.scanForSecrets();
      if (secrets.length > 0) {
        throw new GitError(
          `refusing to commit secrets in: ${secrets.map((hit) => hit.path).join(', ')}`,
          'secret-detected',
        );
      }

      const stamp = date.toISOString().slice(0, 10);
      const summary = `${message ?? `chore(memory): distill ${stamp}`}`;
      await commandRunner(memoryRoot, ['commit', '-m', summary]);
      const hash = await commandRunner(memoryRoot, ['rev-parse', '--short', 'HEAD']);
      logger?.info(`git: committed ${summary}`);
      return { committed: true, hash };
    },

    async ensurePrivateRemote() {
      if (!requirePrivate) {
        return { checked: false };
      }

      let output;
      try {
        const result = await execFileAsync(
          'gh',
          ['repo', 'view', '--json', 'visibility', '--jq', '.visibility'],
          { cwd: memoryRoot, encoding: 'utf8', windowsHide: true },
        );
        output = result.stdout.trim().toLowerCase();
      } catch {
        throw new GitError(
          'cannot verify the remote is private (GitHub CLI missing or not signed in). ' +
            'Run "gh auth login" or set git.requirePrivateRemote to false.',
          'visibility-unverified',
        );
      }

      if (output !== 'private') {
        throw new GitError('the memory repository is not private; push refused', 'remote-not-private');
      }
      return { checked: true, visibility: output };
    },

    async push({ branch, confirm = false } = {}) {
      await ensureRemote();
      if (!(await hasRemote())) {
        throw new GitError('no origin remote configured', 'no-remote');
      }

      const currentBranch = branch ?? (await commandRunner(memoryRoot, ['rev-parse', '--abbrev-ref', 'HEAD']));

      await this.ensurePrivateRemote();

      await commandRunner(memoryRoot, ['fetch', 'origin', currentBranch], { allowFailure: true });

      // A push that removes content is never silent: growth is fine, a shrink
      // must be confirmed by the user (plan 2.4).
      const summary = await this.changeSummary({ branch: currentBranch });
      if (summary.destructive && confirm !== true) {
        throw new GitError(
          `this push removes content: ${summary.removedFiles} emptied file(s), ${summary.deletions} deleted line(s)`,
          'destructive-push',
        );
      }

      const counts = await commandRunner(
        memoryRoot,
        ['rev-list', '--left-right', '--count', `origin/${currentBranch}...HEAD`],
        { allowFailure: true },
      );

      if (typeof counts === 'string' && counts.includes('\t')) {
        const [behind, ahead] = counts.split('\t').map(Number);
        if (Number.isFinite(behind) && behind > 0) {
          throw new GitError(
            `remote has ${behind} commit(s) you do not have. Pull first; force push is never used.`,
            'diverged',
          );
        }
        if (Number.isFinite(ahead) && ahead === 0) {
          return { pushed: false, reason: 'up-to-date' };
        }
      }

      await commandRunner(memoryRoot, ['push', 'origin', currentBranch]);
      logger?.info(`git: pushed ${currentBranch}`);
      return { pushed: true, branch: currentBranch, summary };
    },

    /** Numbers behind the destructive-push guard. */
    async changeSummary({ branch } = {}) {
      const currentBranch =
        branch ??
        (await commandRunner(memoryRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], {
          allowFailure: true,
        }));
      const base = `origin/${String(currentBranch ?? '').trim()}`;
      let comparedTo = 'HEAD';
      try {
        await commandRunner(memoryRoot, ['rev-parse', '--verify', base], { allowFailure: false });
        comparedTo = base;
      } catch {
        comparedTo = 'HEAD';
      }

      const numstat = await commandRunner(memoryRoot, ['diff', '--numstat', comparedTo], {
        allowFailure: true,
      });
      const untracked = await commandRunner(
        memoryRoot,
        ['ls-files', '--others', '--exclude-standard'],
        { allowFailure: true },
      );
      const summary = classifyDiff(numstat);
      return {
        ...summary,
        untrackedFiles: String(untracked ?? '')
          .split(/\r?\n/)
          .filter(Boolean).length,
        comparedTo,
      };
    },

    /** Remote summary used before destructive actions such as reset. */
    async log({ limit = 20 } = {}) {
      const max = Math.min(Math.max(Number(limit) || 20, 1), 100);
      const raw = await commandRunner(memoryRoot, [
        'log',
        `--max-count=${max}`,
        '--pretty=format:%H%x09%ad%x09%s',
        '--date=iso',
      ], { allowFailure: true });
      return {
        commits: String(raw ?? '')
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => {
            const [hash, date, ...message] = line.split('\t');
            return { hash, date, message: message.join('\t') };
          }),
      };
    },

    /** One commit with its patch, capped so the UI stays responsive. */
    async show({ hash }) {
      if (!/^[0-9a-f]{7,40}$/i.test(String(hash ?? ''))) {
        throw new GitError('invalid commit hash', 'invalid-hash');
      }
      const raw = await commandRunner(memoryRoot, [
        'show',
        '--stat',
        '--patch',
        '--no-color',
        '--format=%H%n%ad%n%s',
        '--date=iso',
        String(hash),
      ], { allowFailure: true });
      return { hash, text: String(raw ?? '').slice(0, 40_000) };
    },

    async remoteSummary() {
      await ensureRemote();
      if (!(await hasRemote())) {
        return { hasRemote: false };
      }
      const url = await commandRunner(memoryRoot, ['remote', 'get-url', 'origin'], {
        allowFailure: true,
      });
      const branch = await commandRunner(memoryRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], {
        allowFailure: true,
      });
      await commandRunner(memoryRoot, ['fetch', 'origin', branch], { allowFailure: true });

      const counts = await commandRunner(
        memoryRoot,
        ['rev-list', '--left-right', '--count', `origin/${branch}...HEAD`],
        { allowFailure: true },
      );

      let behind = 0;
      let ahead = 0;
      if (typeof counts === 'string' && counts.includes('\t')) {
        [behind, ahead] = counts.split('\t').map(Number);
      }

      const lastCommit = await commandRunner(
        memoryRoot,
        ['log', '-1', '--format=%h %ad %s', '--date=short', `origin/${branch}`],
        { allowFailure: true },
      );

      return {
        hasRemote: true,
        url: typeof url === 'string' ? url : null,
        branch: typeof branch === 'string' ? branch : null,
        ahead: Number.isFinite(ahead) ? ahead : 0,
        behind: Number.isFinite(behind) ? behind : 0,
        lastRemoteCommit: typeof lastCommit === 'string' ? lastCommit : null,
        differs: (Number.isFinite(ahead) && ahead > 0) || (Number.isFinite(behind) && behind > 0),
      };
    },
  };
}
