import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Graphify({ t, notify }) {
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
      notify('ok', 'ok');
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return <p className="muted p-4 text-sm">{t('loading')}</p>;
  }

  return (
    <div className="space-y-4 p-4">
      <div className="panel rounded-lg border p-3 text-xs">
        <div className="flex flex-wrap gap-4">
          <span>python: {data.detection.python ?? '—'}</span>
          <span>uv: {data.detection.uv ?? '—'}</span>
          <span>graphify: {data.detection.graphify ?? '—'}</span>
        </div>
        {!data.detection.available && (
          <p className="mt-2" style={{ color: 'var(--warn)' }}>
            {t('graphifyMissing')}
          </p>
        )}
      </div>

      {data.projects.length === 0 && <p className="muted text-sm">{t('projects')}: 0</p>}

      {data.projects.map((project) => (
        <section key={project.slug} className="panel rounded-lg border p-3">
          <header className="mb-2 flex items-center gap-2">
            <strong className="text-sm">{project.slug}</strong>
            <span className="badge">{project.hasSnapshot ? 'snapshot' : 'no snapshot'}</span>
            <div className="ml-auto flex gap-2">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => run(api.graphifyUpdate, project.slug)}
              >
                {t('updateGraph')}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || !project.hasSnapshot}
                onClick={() => run(api.graphifyRestore, project.slug)}
              >
                {t('restoreGraph')}
              </button>
            </div>
          </header>
          <p className="muted font-mono text-xs">{project.codePath ?? '—'}</p>
          {project.meta && (
            <p className="muted mt-1 text-xs">
              {project.meta.nodes} nodes · {project.meta.edges} edges · {project.meta.generatedAt}
            </p>
          )}
        </section>
      ))}
    </div>
  );
}
