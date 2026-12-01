import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GithubError, createGithubService } from '../github.js';

function fakeCredentials() {
  const store = new Map();
  return {
    store,
    async get(name) {
      return store.get(name) ?? null;
    },
    async set(name, value) {
      store.set(name, value);
    },
    async remove(name) {
      return store.delete(name);
    },
  };
}

function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url, options });
    const key = Object.keys(responses).find((pattern) => url.includes(pattern));
    if (!key) {
      return { ok: false, status: 404, json: async () => ({}) };
    }
    const value = responses[key];
    return { ok: value.status ? value.status < 400 : true, status: value.status ?? 200, json: async () => value.body };
  };
  return { impl, calls };
}

test('connect validates the token and stores it through the credential store', async () => {
  const credentials = fakeCredentials();
  const { impl, calls } = fakeFetch({ '/user': { body: { login: 'octocat' } } });
  const github = createGithubService({ credentials, fetchImpl: impl });

  const result = await github.connect({ token: 'ghp_fake_123' });
  assert.equal(result.login, 'octocat');
  assert.equal(await credentials.get('github.token'), 'ghp_fake_123');
  assert.ok(calls[0].url.endsWith('/user'));
  assert.equal(calls[0].options.headers.authorization, 'Bearer ghp_fake_123');
});

test('status is disconnected when no token is stored', async () => {
  const github = createGithubService({ credentials: fakeCredentials(), fetchImpl: fakeFetch({}).impl });
  assert.deepEqual(await github.status(), { connected: false });
});

test('listRepos marks private and public repositories', async () => {
  const credentials = fakeCredentials();
  await credentials.set('github.token', 'ghp_fake');
  const { impl } = fakeFetch({
    '/user/repos': {
      body: [
        { full_name: 'acme/memory', private: true, clone_url: 'https://github.com/acme/memory.git' },
        { full_name: 'acme/public', private: false, clone_url: 'https://github.com/acme/public.git' },
      ],
    },
  });
  const github = createGithubService({ credentials, fetchImpl: impl });
  const { repos } = await github.listRepos();
  assert.equal(repos.length, 2);
  assert.equal(repos[0].private, true);
  assert.equal(repos[1].private, false);
});

test('a public repository is refused as memory', async () => {
  const credentials = fakeCredentials();
  await credentials.set('github.token', 'ghp_fake');
  const { impl } = fakeFetch({ '/repos/acme/public': { body: { private: false } } });
  const github = createGithubService({ credentials, fetchImpl: impl });

  await assert.rejects(
    () => github.assertPrivate('acme/public'),
    (error) => error instanceof GithubError && error.code === 'not-private',
  );
});

test('clone refuses a folder that already has files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-clone-'));
  try {
    const target = path.join(root, 'memory');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'keep.md'), 'local work', 'utf8');

    const github = createGithubService({
      credentials: fakeCredentials(),
      fetchImpl: fakeFetch({}).impl,
      git: async () => {
        throw new Error('git must not run');
      },
    });

    await assert.rejects(
      () => github.clone({ fullName: 'acme/memory', target }),
      (error) => error instanceof GithubError && error.code === 'target-not-empty',
    );
    assert.equal(fs.readFileSync(path.join(target, 'keep.md'), 'utf8'), 'local work');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('clone passes the token in the environment, not in argv', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-clone2-'));
  try {
    const credentials = fakeCredentials();
    await credentials.set('github.token', 'ghp_fake_secret');
    let seen = null;
    const github = createGithubService({
      credentials,
      fetchImpl: fakeFetch({}).impl,
      git: async (file, args, options) => {
        seen = { file, args, options };
        return { stdout: '', stderr: '' };
      },
    });

    await github.clone({ fullName: 'acme/memory', target: path.join(root, 'memory') });
    assert.equal(seen.file, 'git');
    assert.ok(seen.args.includes('https://github.com/acme/memory.git'));
    assert.equal(seen.args.some((arg) => arg.includes('ghp_fake_secret')), false);
    assert.match(seen.options.env.GIT_CONFIG_VALUE_0, /^Authorization: Basic /);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
