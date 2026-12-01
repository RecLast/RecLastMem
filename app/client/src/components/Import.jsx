import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { CodeBlock, EmptyState, Section, confirmAction } from './ui.jsx';

export default function Import({ t, notify }) {
  const [batches, setBatches] = useState([]);
  const [source, setSource] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(null);
  const [manifest, setManifest] = useState(null);
  const [placeFile, setPlaceFile] = useState(null);
  const [placeTarget, setPlaceTarget] = useState('');

  const refresh = useCallback(async () => {
    const result = await api.ingestList();
    setBatches(result.batches ?? []);
    return result.batches ?? [];
  }, []);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
  }, [refresh, notify]);

  async function scan(event) {
    event.preventDefault();
    if (!source.trim()) {
      return;
    }
    setBusy(true);
    try {
      const result = await api.ingestScan(source.trim(), name.trim());
      setSource('');
      setName('');
      await refresh();
      await open(result.batch);
      notify(
        result.duplicate
          ? t('import.duplicate')
          : t('import.scanned', { files: result.counts.files }),
        result.duplicate ? 'warn' : 'ok',
      );
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function open(batch) {
    try {
      const data = await api.ingestManifest(batch);
      setActive(batch);
      setManifest(data);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function addDataset(file) {
    setBusy(true);
    try {
      const dataset = await api.ingestData(active, file.path);
      notify(t('import.added', { name: dataset.name }), 'ok');
      setManifest(await api.ingestManifest(active));
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function place() {
    if (!placeFile || !placeTarget.trim()) {
      return;
    }
    setBusy(true);
    try {
      const result = await api.ingestPlace(active, placeFile.path, placeTarget.trim());
      notify(t('import.placedDone', { path: result.path }), 'ok');
      setPlaceFile(null);
      setPlaceTarget('');
      setManifest(await api.ingestManifest(active));
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function clear(batch) {
    if (!(await confirmAction(t('import.clearConfirm')))) {
      return;
    }
    setBusy(true);
    try {
      await api.ingestClear(batch);
      if (active === batch) {
        setActive(null);
        setManifest(null);
      }
      await refresh();
      notify(t('import.cleared'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const prompt = t('import.prompt', { batch: active ?? '' });

  return (
    <div className="space-y-4">
      <div className="card">
        <Section title={t('import.title')} description={t('import.intro')}>
          <form onSubmit={scan} className="space-y-3">
            <label className="field">
              <span className="field-label">{t('import.sourcePath')}</span>
              <input
                className="input font-mono text-[12px]"
                value={source}
                onChange={(event) => setSource(event.target.value)}
                placeholder={t('import.sourcePlaceholder')}
                spellCheck={false}
              />
              <span className="field-hint">{t('import.sourceHint')}</span>
            </label>
            <div className="flex flex-wrap items-end gap-2">
              <label className="field max-w-[240px]">
                <span className="field-label">{t('import.name')}</span>
                <input
                  className="input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? t('import.scanning') : t('import.scan')}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => api.openFolder('import')}>
                {t('import.openFolder')}
              </button>
            </div>
          </form>
        </Section>
      </div>

      <div className="card">
        <Section title={t('import.batches')}>
          {batches.length === 0 && <p className="muted text-[12px]">{t('import.empty')}</p>}
          <div className="space-y-2">
            {batches.map((batch) => (
              <div
                key={batch.batch}
                className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[12px]"
                style={{ borderColor: 'var(--border)' }}
              >
                <code className="font-mono text-[11px]">{batch.batch}</code>
                <span className="muted truncate">{batch.source}</span>
                <span className="chip">
                  {t('import.files')}: {batch.counts?.files ?? 0}
                </span>
                <span className="chip">
                  {t('import.data')}: {batch.counts?.data ?? 0}
                </span>
                {batch.counts?.quarantine > 0 && (
                  <span className="chip" style={{ color: 'var(--warn)' }}>
                    {t('import.quarantine')}: {batch.counts.quarantine}
                  </span>
                )}
                {batch.counts?.personal > 0 && (
                  <span className="chip" style={{ color: 'var(--warn)' }}>
                    {t('import.personal')}: {batch.counts.personal}
                  </span>
                )}
                <div className="ml-auto flex gap-1">
                  <button type="button" className="btn h-7 text-[11px]" onClick={() => open(batch.batch)}>
                    {t('common.open')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost h-7 text-[11px]"
                    onClick={() => clear(batch.batch)}
                    disabled={busy}
                  >
                    {t('import.clear')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>

      {!active && batches.length > 0 && <EmptyState>{t('import.selectBatch')}</EmptyState>}

      {placeFile && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setPlaceFile(null)}
        >
          <div className="card w-full max-w-md p-4" onClick={(event) => event.stopPropagation()}>
            <h3 className="section-title">{t('import.placeTitle')}</h3>
            <p className="muted mt-1 text-[11.5px]">{t('import.placeHint')}</p>
            <label className="field mt-3">
              <span className="field-label">{t('import.placeTarget')}</span>
              <input
                className="input font-mono text-[12px]"
                value={placeTarget}
                onChange={(event) => setPlaceTarget(event.target.value)}
                placeholder={`departments/software/${placeFile.path.split('/').pop()}`}
                spellCheck={false}
              />
            </label>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="btn btn-primary"
                onClick={place}
                disabled={busy || !placeTarget.trim()}
              >
                {t('import.place')}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setPlaceFile(null)}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {active && manifest && (
        <div className="card">
          <Section
            title={t('import.manifestTitle', { batch: active })}
            description={t('import.manifestHint')}
          >
            <div className="space-y-3">
              {manifest.counts?.quarantine > 0 && (
                <p className="text-[12px]" style={{ color: 'var(--warn)' }}>
                  {t('import.secretWarning')}
                </p>
              )}
              {manifest.counts?.personal > 0 && (
                <p className="text-[12px]" style={{ color: 'var(--warn)' }}>
                  {t('import.personalWarning')}
                </p>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12px]">
                  <thead>
                    <tr className="muted border-b" style={{ borderColor: 'var(--border)' }}>
                      <th className="py-2 pr-3 font-medium">{t('import.file')}</th>
                      <th className="py-2 pr-3 font-medium">{t('import.kind')}</th>
                      <th className="py-2 pr-3 font-medium">{t('import.status')}</th>
                      <th className="py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {manifest.files.map((file) => (
                      <tr
                        key={file.path}
                        className="border-b last:border-0"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <td className="py-1.5 pr-3">
                          <code className="break-all font-mono text-[11px]">{file.path}</code>
                          {file.personal && (
                            <span className="chip ml-2" style={{ color: 'var(--warn)' }}>
                              {t('import.personal')}
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 pr-3">{file.kind}</td>
                        <td
                          className="py-1.5 pr-3"
                          style={{ color: file.quarantine ? 'var(--warn)' : 'var(--ok)' }}
                        >
                          {file.quarantine ? t('import.quarantined') : t('import.ok')}
                        </td>
                        <td className="py-1.5 text-right">
                          {file.kind === 'data' && !file.quarantine && (
                            <button
                              type="button"
                              className="btn btn-ghost h-7 text-[11px]"
                              onClick={() => addDataset(file)}
                              disabled={busy || Boolean(file.importedDataset)}
                            >
                              {file.importedDataset ? t('import.datasetAdded') : t('import.addDataset')}
                            </button>
                          )}
                          {file.kind === 'text' && !file.quarantine && (
                            <button
                              type="button"
                              className="btn btn-ghost h-7 text-[11px]"
                              onClick={() => {
                                setPlaceFile(file);
                                setPlaceTarget('');
                              }}
                              disabled={busy || Boolean(file.placedAt)}
                            >
                              {file.placedAt ? t('import.placed') : t('import.place')}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-1">
                <div className="field-label">{t('import.promptTitle')}</div>
                <p className="field-hint">{t('import.promptHint')}</p>
                <CodeBlock
                  code={prompt}
                  label={t('common.copy')}
                  copiedLabel={t('common.copied')}
                />
              </div>
            </div>
          </Section>
        </div>
      )}
    </div>
  );
}
