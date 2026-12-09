import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Section } from './ui.jsx';

/**
 * One place to see what changed: local distillation commits and the GitHub
 * backup state (plan P11, item 7/8).
 */
export default function Backups({ t, notify }) {
  const [tab, setTab] = useState('local');
  const [commits, setCommits] = useState([]);
  const [patch, setPatch] = useState(null);
  const [remote, setRemote] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      if (tab === 'local') {
        const data = await api.gitLog(30);
        setCommits(data.commits ?? []);
      } else {
        setRemote(await api.gitRemote());
      }
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }, [tab, notify]);

  useEffect(() => {
    load();
  }, [load]);

  async function openCommit(hash) {
    try {
      const data = await api.gitShow(hash);
      setPatch(data.text);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <Section
          title={t('backups.title')}
          description={t('backups.subtitle')}
          actions={
            <div className="flex items-center gap-1">
              <button
                type="button"
                className={`btn h-7 text-[11px] ${tab === 'local' ? 'btn-primary' : ''}`}
                onClick={() => setTab('local')}
              >
                {t('backups.local')}
              </button>
              <button
                type="button"
                className={`btn h-7 text-[11px] ${tab === 'github' ? 'btn-primary' : ''}`}
                onClick={() => setTab('github')}
              >
                {t('backups.github')}
              </button>
              <button type="button" className="btn btn-ghost h-7 text-[11px]" onClick={load} disabled={busy}>
                {t('backups.refresh')}
              </button>
            </div>
          }
        >
          {tab === 'local' && (
            <div className="space-y-2">
              <p className="field-hint">{t('backups.resetHint')}</p>
              {commits.length === 0 && <p className="muted text-[12px]">{t('backups.noCommits')}</p>}
              {commits.map((commit) => (
                <button
                  key={commit.hash}
                  type="button"
                  className="flex w-full flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-left text-[12px]"
                  style={{ borderColor: 'var(--border)' }}
                  onClick={() => openCommit(commit.hash)}
                >
                  <code className="font-mono text-[10.5px]">{commit.hash.slice(0, 8)}</code>
                  <span className="min-w-0 flex-1 truncate">{commit.message}</span>
                  <span className="muted text-[10px]">{commit.date}</span>
                </button>
              ))}
            </div>
          )}

          {tab === 'github' && (
            <div className="space-y-2 text-[12px]">
              {!remote && <p className="muted text-[12px]">{t('backups.noRemote')}</p>}
              {remote && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="badge" style={{ color: remote.connected ? 'var(--ok)' : 'var(--warn)' }}>
                      {remote.connected ? t('backups.connected') : t('backups.notConnected')}
                    </span>
                    {remote.branch && <span className="muted">{t('backups.branch')}: {remote.branch}</span>}
                    <span className="muted">{t('backups.ahead')}: {remote.ahead ?? 0}</span>
                    <span className="muted">{t('backups.behind')}: {remote.behind ?? 0}</span>
                    <span className="muted">{t('backups.dirty')}: {remote.dirtyCount ?? 0}</span>
                  </div>
                  <p className="field-hint">{t('backups.githubHint')}</p>
                </>
              )}
            </div>
          )}
        </Section>
      </div>

      {patch && (
        <div className="card">
          <Section
            title={t('backups.patch')}
            actions={
              <button type="button" className="btn btn-ghost h-7 text-[11px]" onClick={() => setPatch(null)}>
                {t('backups.close')}
              </button>
            }
          >
            <pre className="max-h-[480px] overflow-auto whitespace-pre-wrap rounded border p-2 font-mono text-[11px]" style={{ borderColor: 'var(--border)' }}>
              {patch}
            </pre>
          </Section>
        </div>
      )}
    </div>
  );
}
