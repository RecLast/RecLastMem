import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export class GithubError extends Error {
  constructor(message, code = 'github-error') {
    super(message);
    this.name = 'GithubError';
    this.code = code;
  }
}

export const GITHUB_TOKEN_NAME = 'github.token';
const API = 'https://api.github.com';
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function requireRepo(value) {
  const name = String(value ?? '').trim();
  if (!REPO_PATTERN.test(name)) {
    throw new GithubError('repository must look like owner/name', 'invalid-repo');
  }
  return name;
}

/**
 * GitHub access with a fine-grained token. The token never reaches the disk in
 * plain text: it is stored through the credential store (DPAPI on Windows) and
 * is only sent in the Authorization header of API calls (plan 11.2, 11.6).
 */
export function createGithubService({
  credentials,
  fetchImpl = fetch,
  git = execFileAsync,
  now = () => new Date(),
}) {
  async function token() {
    const stored = await credentials.get(GITHUB_TOKEN_NAME).catch(() => null);
    return stored ?? null;
  }

  async function call(pathname, { method = 'GET', token: auth, body } = {}) {
    const bearer = auth ?? (await token());
    if (!bearer) {
      throw new GithubError('GitHub is not connected', 'not-connected');
    }
    const response = await fetchImpl(`${API}${pathname}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${bearer}`,
        'user-agent': 'RecLastMem',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401) {
      throw new GithubError('the GitHub token was rejected', 'unauthorized');
    }
    if (response.status === 404) {
      throw new GithubError('repository not found or no access', 'not-found');
    }
    if (!response.ok) {
      throw new GithubError(`GitHub returned ${response.status}`, 'github-status');
    }
    return response.json();
  }

  async function connect({ token: value }) {
    const clean = String(value ?? '').trim();
    if (clean.length === 0) {
      throw new GithubError('a token is required', 'invalid-token');
    }
    const user = await call('/user', { token: clean });
    await credentials.set(GITHUB_TOKEN_NAME, clean);
    return { connected: true, login: user.login, addedAt: now().toISOString() };
  }

  async function status() {
    if (!(await token())) {
      return { connected: false };
    }
    try {
      const user = await call('/user');
      return { connected: true, login: user.login };
    } catch (error) {
      return { connected: false, error: error.code ?? 'github-status' };
    }
  }

  async function disconnect() {
    await credentials.remove(GITHUB_TOKEN_NAME);
    return { connected: false };
  }

  async function listRepos() {
    const repos = await call('/user/repos?per_page=100&affiliation=owner&sort=updated');
    return {
      repos: (Array.isArray(repos) ? repos : []).map((repo) => ({
        fullName: repo.full_name,
        private: repo.private === true,
        cloneUrl: repo.clone_url,
        updatedAt: repo.updated_at,
      })),
    };
  }

  /** Memory must be private; a public repository is refused outright. */
  async function assertPrivate(fullName) {
    const repo = requireRepo(fullName);
    const data = await call(`/repos/${repo}`);
    if (data.private !== true) {
      throw new GithubError('the memory repository must be private', 'not-private');
    }
    return { fullName: repo, cloneUrl: data.clone_url, defaultBranch: data.default_branch };
  }

  async function clone({ fullName, target, depth = 1 }) {
    const repo = requireRepo(fullName);
    const absolute = path.resolve(String(target ?? ''));
    if (fs.existsSync(absolute)) {
      const entries = await fsp.readdir(absolute);
      if (entries.length > 0) {
        // Never overwrite local work: an existing folder is left untouched.
        throw new GithubError('the target folder already has files', 'target-not-empty');
      }
    }
    await fsp.mkdir(path.dirname(absolute), { recursive: true });

    const auth = await token();
    const env = { ...process.env };
    if (auth) {
      // The token travels in the environment, not in argv, so it stays out of
      // process listings and logs.
      env.GIT_CONFIG_COUNT = '1';
      env.GIT_CONFIG_KEY_0 = 'http.extraHeader';
      env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`x-access-token:${auth}`).toString('base64')}`;
    }
    try {
      await git(
        'git',
        ['clone', '--depth', String(depth), `https://github.com/${repo}.git`, absolute],
        { env, windowsHide: true, timeout: 10 * 60_000 },
      );
    } catch (error) {
      throw new GithubError(`clone failed: ${String(error.message ?? '').slice(0, 200)}`, 'clone-failed');
    }
    return { cloned: true, fullName: repo, path: absolute };
  }

  return { connect, status, disconnect, listRepos, assertPrivate, clone };
}
