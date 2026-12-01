import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Alert } from './Alert.jsx';
import { Field } from './ui.jsx';

/** Connect GitHub, list repositories and clone without touching local work. */
export default function GithubPanel({ t, notify, git = {}, onGitChange }) {
  const [status, setStatus] = useState(null);
  const [token, setToken] = useState('');
  const [repos, setRepos] = useState([]);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [restart, setRestart] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await api.githubStatus();
      setStatus(data);
      if (data.connected) {
        const list = await api.githubRepos();
        setRepos(list.repos ?? []);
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

  async function cloneMemory(repo) {
    if (!target.trim()) {
      notify(t('github.targetRequired'), 'warn');
      return;
    }
    setBusy(true);
    try {
      const result = await api.githubCloneMemory({ repo, target: target.trim() });
      setRestart(Boolean(result.restartRequired));
      notify(t('github.memoryCloned'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function cloneProject(repo) {
    // Project repositories are cloned by the IDE or CLI, never by RecLastMem.
    try {
      await navigator.clipboard.writeText(`git clone https://github.com/${repo}.git`);
      notify(t('github.cloneCommandCopied'), 'ok');
    } catch {
      notify(`git clone https://github.com/${repo}.git`, 'info');
    }
  }

  return (
    <div className="space-y-3">
      {!status?.connected && (
        <>
          <p className="field-hint">{t('github.connectHint')}</p>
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
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="badge" style={{ color: 'var(--ok)' }}>
            {t('github.connectedAs', { login: status.login ?? '' })}
          </span>
          <button type="button" className="btn btn-ghost ml-auto" onClick={disconnect} disabled={busy}>
            {t('github.disconnect')}
          </button>
        </div>
      )}

      {restart && (
        <Alert severity="warn" title={t('github.restartTitle')}>
          {t('github.restartBody')}
        </Alert>
      )}

      {status?.connected && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={git.autoPushWeekly === true}
              onChange={(event) => onGitChange?.({ autoPushWeekly: event.target.checked })}
            />
            {t('settings.autoPush')}
          </label>
          <p className="field-hint">{t('github.autoPushHint')}</p>

          <Field label={t('github.targetLabel')} hint={t('github.targetHint')}>
            <input
              className="input font-mono text-[12px]"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              placeholder={t('github.targetPlaceholder')}
            />
          </Field>

          <div className="space-y-1">
            <div className="field-label">{t('github.repos')}</div>
            {repos.length === 0 && <p className="field-hint">{t('github.noRepos')}</p>}
            {repos.map((repo) => (
              <div
                key={repo.fullName}
                className="flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1.5 text-[11.5px]"
                style={{ borderColor: 'var(--border)' }}
              >
                <code className="font-mono">{repo.fullName}</code>
                <span className="chip" style={{ color: repo.private ? 'var(--ok)' : 'var(--warn)' }}>
                  {repo.private ? t('github.private') : t('github.public')}
                </span>
                <div className="ml-auto flex gap-1">
                  <button
                    type="button"
                    className="btn btn-ghost h-6 text-[10.5px]"
                    onClick={() => cloneMemory(repo.fullName)}
                    disabled={busy || !repo.private}
                    title={repo.private ? t('github.useAsMemory') : t('github.publicRefused')}
                  >
                    {t('github.useAsMemory')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost h-6 text-[10.5px]"
                    onClick={() => cloneProject(repo.fullName)}
                    disabled={busy}
                  >
                    {t('github.cloneCommand')}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <p className="field-hint">{t('github.safety')}</p>
        </>
      )}
    </div>
  );
}
