import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Field } from './ui.jsx';

/** Connect GitHub, pick one private memory repo and keep it as the backup target. */
export default function GithubPanel({
  t,
  notify,
  git = {},
  memoryRoot,
  onGitSave,
  onHelp,
}) {
  const [status, setStatus] = useState(null);
  const [token, setToken] = useState('');
  const [repos, setRepos] = useState([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await api.githubStatus();
      setStatus(data);
      if (data.connected) {
        const list = await api.githubRepos();
        // Only private repositories can hold memory. Public ones are not shown
        // here; the advanced clone flow is separate.
        setRepos((list.repos ?? []).filter((repo) => repo.private === true));
      } else {
        setRepos([]);
      }
    } catch (error) {
      notify(error.message, 'error');
    }
  }, [notify]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Older selections saved the repository before the token-based check was
  // added. Verify once and stop requiring the GitHub CLI for pushes.
  useEffect(() => {
    if (
      !status?.connected ||
      !git.memoryRepo ||
      git.requirePrivateRemote === false
    ) {
      return undefined;
    }
    let alive = true;
    api
      .githubCheckMemory(git.memoryRepo)
      .then(() => {
        if (alive) {
          onGitSave?.({ requirePrivateRemote: false });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [status?.connected, git.memoryRepo, git.requirePrivateRemote, onGitSave]);

  async function connect() {
    if (!token.trim()) {
      return;
    }
    setBusy(true);
    try {
      await api.githubConnect(token.trim());
      setToken('');
      await refresh();
      notify(t('common.saved'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api.githubDisconnect();
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function useAsMemory(repo) {
    setBusy(true);
    try {
      // The token already proved access; this also refuses a public repo.
      await api.githubCheckMemory(repo.fullName);
      await onGitSave?.({
        remoteUrl: `https://github.com/${repo.fullName}.git`,
        memoryRepo: repo.fullName,
        // The repository was verified through the GitHub token, so the push
        // does not depend on the GitHub CLI being installed or signed in.
        requirePrivateRemote: false,
      });
      notify(t('github.memorySelected', { repo: repo.fullName }), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const selected = git.memoryRepo ?? '';

  return (
    <div className="space-y-4">
      {!status?.connected && (
        <>
          <p className="field-hint">{t('github.connectHint')}</p>
          {onHelp && (
            <button type="button" className="btn btn-ghost h-7 text-[11px]" onClick={onHelp}>
              {t('github.tokenHelp')}
            </button>
          )}
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <input
              className="input font-mono text-[12px]"
              type="password"
              placeholder={t('github.tokenPlaceholder')}
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            <button type="button" className="btn btn-primary" onClick={connect} disabled={busy}>
              {t('github.connect')}
            </button>
          </div>
        </>
      )}

      {status?.connected && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="badge" style={{ color: 'var(--ok)' }}>
              {t('github.connectedAs', { login: status.login ?? '' })}
            </span>
            <button type="button" className="btn btn-ghost ml-auto" onClick={disconnect} disabled={busy}>
              {t('github.disconnect')}
            </button>
          </div>

          <Field label={t('github.localFolder')} hint={t('github.localFolderHint')}>
            <div className="flex flex-wrap items-center gap-2">
              <input className="input font-mono text-[12px]" readOnly value={memoryRoot ?? ''} />
              <button
                type="button"
                className="btn"
                onClick={() => api.openFolder('memory').catch((error) => notify(error.message, 'error'))}
              >
                {t('settings.openFolder')}
              </button>
            </div>
          </Field>

          <div className="space-y-1">
            <div className="field-label">{t('github.memoryRepo')}</div>
            <p className="field-hint">{t('github.memoryRepoHint')}</p>
            {repos.length === 0 && <p className="field-hint">{t('github.noPrivateRepos')}</p>}
            {repos.map((repo) => {
              const active = selected === repo.fullName;
              return (
                <div
                  key={repo.fullName}
                  className="flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1.5 text-[11.5px]"
                  style={{ borderColor: active ? 'var(--ok)' : 'var(--border)' }}
                >
                  <code className="font-mono">{repo.fullName}</code>
                  <span className="chip" style={{ color: 'var(--ok)' }}>
                    {t('github.private')}
                  </span>
                  <button
                    type="button"
                    className={`btn ml-auto h-6 text-[10.5px] ${active ? 'btn-primary' : ''}`}
                    onClick={() => useAsMemory(repo)}
                    disabled={busy || active}
                  >
                    {active ? t('github.memorySelectedShort') : t('github.useAsMemory')}
                  </button>
                </div>
              );
            })}
          </div>

        </>
      )}

    </div>
  );
}
