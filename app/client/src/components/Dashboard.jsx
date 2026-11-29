import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Section } from './ui.jsx';

function Stat({ label, value, hint }) {
  return (
    <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
      <div className="muted text-[11px] uppercase tracking-wide">{label}</div>
      <div
        className="mt-1 text-[20px] font-semibold leading-none"
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {value}
      </div>
      {hint && <div className="muted mt-1 text-[11px]">{hint}</div>}
    </div>
  );
}

function timeAgo(value, t) {
  if (!value) {
    return t('common.never');
  }
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) {
    return `${Math.max(0, Math.round(diff / 1000))}s`;
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  return `${Math.round(hours / 24)}d`;
}

export default function Dashboard({ t, notify, session, online, git, onNavigate, onOpenFolder }) {
  const [pending, setPending] = useState(null);
  const [clients, setClients] = useState([]);
  const [graphify, setGraphify] = useState(null);
  const [routines, setRoutines] = useState(null);
  const [obsidian, setObsidian] = useState(null);
  const [update, setUpdate] = useState(null);

  const refresh = useCallback(async () => {
    const [pendingData, clientsData, graphData, routinesData, obsidianData] = await Promise.all([
      api.pending(),
      api.clients(),
      api.graphifyStatus(),
      api.routines(),
      api.obsidian(),
    ]);
    setPending(pendingData);
    setClients(clientsData.clients ?? []);
    setGraphify(graphData);
    setRoutines(routinesData);
    setObsidian(obsidianData);

    // Update checks are best-effort and never block the dashboard.
    api
      .updateCheck()
      .then(setUpdate)
      .catch(() => setUpdate(null));
  }, []);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
  }, [refresh, notify]);

  async function openObsidian() {
    try {
      const result = await api.openFolder('obsidian');
      if (result.error) {
        notify(result.message, 'error');
      }
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  const counts = session?.manifest?.counts ?? {};
  const uptime = Math.floor((session?.uptimeSeconds ?? 0) / 60);
  const history = routines?.history?.history ?? [];
  const graphProjects = graphify?.projects ?? [];

  return (
    <div className="space-y-4">
      <div className="card">
        <Section
          title={t('dashboard.title')}
          description={t('dashboard.subtitle')}
          actions={
            <span className="badge">
              <span className="dot" style={{ background: online ? 'var(--ok)' : 'var(--danger)' }} />
              {online ? t('app.serviceOnline') : t('app.serviceOffline')}
            </span>
          }
        >
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label={t('dashboard.files')}
              value={counts.files ?? '—'}
              hint={`${t('dashboard.uptime')}: ${uptime}m`}
            />
            <Stat label={t('dashboard.projects')} value={counts.projects ?? '—'} />
            <Stat label={t('dashboard.departments')} value={counts.departments ?? '—'} />
            <Stat
              label={t('dashboard.pending')}
              value={pending?.pendingDays?.length ?? '—'}
              hint={`${t('dashboard.batches')}: ${pending?.batches?.length ?? 0}`}
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="badge">
              {git?.changes?.length ?? 0} {t('dashboard.changes')}
            </span>
            <span className="muted truncate font-mono text-[11px]">{session?.memoryRoot}</span>
          </div>
        </Section>
      </div>

      {update?.updateAvailable && (
        <div
          className="card"
          style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)' }}
        >
          <Section
            title={t('dashboard.updateTitle')}
            description={t('dashboard.updateBody', {
              latest: update.latest,
              current: update.current,
            })}
            actions={
              update.url && (
                <a className="btn btn-primary" href={update.url} target="_blank" rel="noreferrer">
                  {t('dashboard.updateAction')}
                </a>
              )
            }
          />
        </div>
      )}

      <div className="card">
        <Section title={t('dashboard.quick')}>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={onOpenFolder}>
              {t('dashboard.openMemory')}
            </button>
            {obsidian?.enabled && obsidian?.installed && (
              <button type="button" className="btn" onClick={openObsidian}>
                {t('dashboard.openObsidian')}
              </button>
            )}
            {session?.settings?.git?.remoteUrl && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const url = String(session.settings.git.remoteUrl).replace(/\.git$/, '');
                  if (/^https?:\/\//.test(url)) {
                    window.open(url, '_blank', 'noreferrer');
                  }
                }}
              >
                {t('dashboard.openRepo')}
              </button>
            )}
            <button type="button" className="btn" onClick={() => onNavigate('connect')}>
              {t('dashboard.openConnect')}
            </button>
            <button type="button" className="btn" onClick={() => onNavigate('distill')}>
              {t('dashboard.openDistill')}
            </button>
            <button type="button" className="btn" onClick={() => onNavigate('settings')}>
              {t('dashboard.openSettings')}
            </button>
          </div>
        </Section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <Section title={t('dashboard.clients')}>
            {clients.length === 0 && <p className="muted text-[12px]">{t('dashboard.noClients')}</p>}
            <div className="space-y-2">
              {clients.map((client) => (
                <div
                  key={client.key}
                  className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[12px]"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <span className="font-medium">{client.name}</span>
                  {client.version && <span className="badge">v{client.version}</span>}
                  <span className="muted">
                    {t('dashboard.lastSeen')}: {timeAgo(client.lastSeen, t)}
                  </span>
                  <span className="muted ml-auto font-mono text-[11px]">
                    {client.lastTool ?? '—'}
                  </span>
                </div>
              ))}
            </div>
          </Section>
        </div>

        <div className="card">
          <Section title={t('dashboard.codeMap')}>
            {graphProjects.length === 0 && (
              <p className="muted text-[12px]">{t('dashboard.noCodeMap')}</p>
            )}
            <div className="space-y-2">
              {graphProjects.map((project) => (
                <div
                  key={project.slug}
                  className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[12px]"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <span className="font-medium">{project.slug}</span>
                  <span className="badge">
                    {project.hasSnapshot ? t('graphify.snapshot') : t('graphify.noSnapshot')}
                  </span>
                  {project.meta && (
                    <span className="muted">
                      {project.meta.nodes} {t('graphify.nodes')} · {project.meta.edges}{' '}
                      {t('graphify.edges')}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </Section>
        </div>
      </div>

      <div className="card">
        <Section title={t('dashboard.activity')}>
          {history.length === 0 && <p className="muted text-[12px]">{t('dashboard.noActivity')}</p>}
          <div className="space-y-1.5">
            {history
              .slice()
              .reverse()
              .slice(0, 8)
              .map((entry, index) => (
                <div key={index} className="flex flex-wrap items-center gap-2 text-[12px]">
                  <span
                    className="dot"
                    style={{ background: entry.ok ? 'var(--ok)' : 'var(--danger)' }}
                  />
                  <span className="font-medium">{entry.routine}</span>
                  <span className="muted">{new Date(entry.at).toLocaleString()}</span>
                  <span className="muted ml-auto">{timeAgo(entry.at, t)}</span>
                </div>
              ))}
          </div>
        </Section>
      </div>
    </div>
  );
}
