import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { EmptyState, Section } from './ui.jsx';

export default function Graphify({ t, notify, onOpenMap }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setData(await api.graphifyStatus());
  }, []);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
  }, [refresh, notify]);

  async function run(action, slug) {
    setBusy(true);
    try {
      await action(slug);
      notify(t('common.saved'), 'ok');
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return <EmptyState>{t('common.loading')}</EmptyState>;
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <Section title={t('graphify.title')}>
          <div className="flex flex-wrap gap-4 text-[12px]">
            <span className="muted">python: {data.detection.python ?? '—'}</span>
            <span className="muted">uv: {data.detection.uv ?? '—'}</span>
            <span className="muted">graphify: {data.detection.graphify ?? '—'}</span>
            <button
              type="button"
              className="btn btn-ghost ml-auto h-7 text-[11px]"
              disabled={busy}
              onClick={() => run(api.graphifyInstall)}
            >
              {t('graphify.install')}
            </button>
          </div>
          {!data.detection.available && (
            <p className="mt-2 text-[12px]" style={{ color: 'var(--warn)' }}>
              {t('graphify.missing')}
            </p>
          )}
        </Section>
      </div>

      {data.projects.length === 0 && (
        <div className="card p-8 text-center">
          <p className="muted text-[12.5px]">{t('graphify.projectsEmpty')}</p>
        </div>
      )}

      {data.projects.map((project) => (
        <section key={project.slug} className="card">
          <div
            className="flex flex-wrap items-center gap-2 border-b px-5 py-3"
            style={{ borderColor: 'var(--border)' }}
          >
            <strong className="text-[13px]">{project.slug}</strong>
            <span className="badge">
              {project.hasSnapshot ? t('graphify.snapshot') : t('graphify.noSnapshot')}
            </span>
            <div className="ml-auto flex gap-2">
              <button
                type="button"
                className="btn"
                disabled={!project.hasSnapshot}
                onClick={() => onOpenMap?.(project.slug)}
              >
                {t('graphify.openMap')}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => run(api.graphifyUpdate, project.slug)}
              >
                {t('graphify.update')}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || !project.hasSnapshot}
                onClick={() => run(api.graphifyRestore, project.slug)}
              >
                {t('graphify.restore')}
              </button>
            </div>
          </div>
          <div className="space-y-1 px-5 py-3">
            <p className="muted font-mono text-[11.5px]">{project.codePath ?? '—'}</p>
            {project.meta && (
              <p className="muted text-[11.5px]">
                {project.meta.nodes} {t('graphify.nodes')} · {project.meta.edges}{' '}
                {t('graphify.edges')} · {project.meta.generatedAt}
              </p>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
