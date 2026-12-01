import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Section } from './ui.jsx';

function fileName(value) {
  if (!value) {
    return '';
  }
  return value.split(/[\\/]/).pop();
}

function formatBytes(bytes) {
  const value = Number(bytes ?? 0);
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  if (value < 1024 * 1024 * 1024) {
    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function Transfer({ t, notify }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState(null);
  const [exportPrompt, setExportPrompt] = useState(null);
  const [zip, setZip] = useState(null);
  const [report, setReport] = useState(null);
  const [result, setResult] = useState(null);
  const [confirmText, setConfirmText] = useState('');
  const fileRef = useRef(null);

  const refresh = useCallback(async () => {
    setStatus(await api.transferStatus());
  }, []);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
  }, [refresh, notify]);

  const confirmWord = t('transfer.confirmWord');

  async function runExport() {
    setBusy(true);
    setAction('export');
    try {
      const created = await api.exportBackup();
      setResult({ export: created });
      notify(t('transfer.exportDone', { name: fileName(created.path) }), 'ok');
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
      setAction(null);
    }
  }

  async function startExport() {
    setBusy(true);
    try {
      const current = await api.transferStatus();
      setStatus(current);
      if (current.git?.connected && current.git.dirtyCount > 0) {
        setExportPrompt(current);
        setBusy(false);
        return;
      }
    } catch (error) {
      notify(error.message, 'error');
      setBusy(false);
      return;
    }
    setBusy(false);
    await runExport();
  }

  async function pushThenExport() {
    setBusy(true);
    setAction('export');
    try {
      await api.gitPush();
      setExportPrompt(null);
      const created = await api.exportBackup();
      setResult({ export: created });
      notify(t('transfer.exportDone', { name: fileName(created.path) }), 'ok');
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
      setAction(null);
    }
  }

  async function chooseZip(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    setBusy(true);
    setAction('import');
    setReport(null);
    setResult(null);
    setConfirmText('');
    try {
      const uploaded = await api.uploadBackup(file);
      setZip(uploaded);
      setReport(await api.importDryRun(uploaded.zipPath));
    } catch (error) {
      setZip(null);
      notify(error.message, 'error');
    } finally {
      setBusy(false);
      setAction(null);
    }
  }

  async function restore() {
    if (!zip || confirmText !== confirmWord) {
      return;
    }
    setBusy(true);
    setAction('restore');
    try {
      const imported = await api.importBackup(zip.zipPath, confirmText);
      setResult({ import: imported });
      setReport(null);
      setZip(null);
      setConfirmText('');
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
      setAction(null);
    }
  }

  const latest = status?.latest;
  const gitConnected = status?.git?.connected === true;

  return (
    <div className="space-y-4">
      <Section title={t('transfer.title')} description={t('transfer.intro')}>
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg border p-3 text-[12px]" style={{ borderColor: 'var(--border)' }}>
              <div className="field-label mb-1">{t('transfer.statusTitle')}</div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="dot" style={{ background: gitConnected ? 'var(--ok)' : 'var(--border-strong)' }} />
                <span>{gitConnected ? t('transfer.gitConnected') : t('transfer.gitDisconnected')}</span>
                {gitConnected && (
                  <span className="muted">
                    {status.git.dirtyCount > 0
                      ? t('transfer.dirty', { count: status.git.dirtyCount })
                      : t('transfer.clean')}
                  </span>
                )}
              </div>
              {!gitConnected && <p className="field-hint mt-2">{t('transfer.noGit')}</p>}
            </div>
            <div className="rounded-lg border p-3 text-[12px]" style={{ borderColor: 'var(--border)' }}>
              <div className="field-label mb-1">{t('transfer.latest')}</div>
              {latest ? (
                <div className="space-y-1">
                  <code className="font-mono text-[11px]">{latest.name}</code>
                  <div className="muted">
                    {formatBytes(latest.bytes)} · {new Date(latest.mtime).toLocaleString()}
                  </div>
                </div>
              ) : (
                <span className="muted">{t('transfer.noBackup')}</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary" onClick={startExport} disabled={busy}>
              {action === 'export' ? t('transfer.exporting') : t('transfer.export')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
            >
              {action === 'import' ? t('transfer.checking') : t('transfer.import')}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => api.openFolder('backups')}>
              {t('transfer.openBackups')}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={chooseZip}
            />
          </div>
        </div>
      </Section>

      {report && (
        <Section title={t('transfer.reportTitle')} description={t('transfer.reportIntro')}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ['transfer.added', report.counts.added],
                ['transfer.conflicts', report.counts.conflicts],
                ['transfer.same', report.counts.same],
                ['transfer.total', report.counts.total],
              ].map(([key, value]) => (
                <div
                  key={key}
                  className="rounded-lg border p-3 text-[12px]"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <div className="field-label">{t(key)}</div>
                  <div className="mt-1 text-[18px] font-semibold">{value}</div>
                </div>
              ))}
            </div>

            {report.counts.conflicts > 0 && (
              <p className="text-[12px]" style={{ color: 'var(--warn)' }}>
                {t('transfer.conflictNote')}
              </p>
            )}

            <div className="space-y-1 text-[11.5px]">
              <div className="field-label">{t('transfer.confirmHint', { word: confirmWord })}</div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className="input max-w-[220px] font-mono"
                  value={confirmText}
                  onChange={(event) => setConfirmText(event.target.value)}
                  placeholder={confirmWord}
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={restore}
                  disabled={busy || confirmText !== confirmWord}
                >
                  {action === 'restore' ? t('transfer.restoring') : t('transfer.restore')}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setReport(null);
                    setZip(null);
                    setConfirmText('');
                  }}
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          </div>
        </Section>
      )}

      {result?.import && (
        <Section title={t('transfer.importDone')}>
          <div className="space-y-2 text-[12px]">
            <p>
              {t('transfer.importCounts', {
                added: result.import.counts.added,
                conflicts: result.import.counts.conflicts,
                same: result.import.counts.same,
              })}
            </p>
            <div className="field-label">{t('transfer.backupPath')}</div>
            <code className="block break-all font-mono text-[11px]">{result.import.backupPath}</code>
            {result.import.conflictDir && (
              <>
                <div className="field-label">{t('transfer.conflictPath')}</div>
                <code className="block break-all font-mono text-[11px]">{result.import.conflictDir}</code>
              </>
            )}
            <button type="button" className="btn" onClick={() => api.openFolder('backups')}>
              {t('transfer.openBackups')}
            </button>
          </div>
        </Section>
      )}

      {result?.export && (
        <Section title={t('transfer.exportDone', { name: fileName(result.export.path) })}>
          <code className="block break-all font-mono text-[11px]">{result.export.path}</code>
        </Section>
      )}

      {exportPrompt && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setExportPrompt(null)}
        >
          <div className="card w-full max-w-md p-4" onClick={(event) => event.stopPropagation()}>
            <h3 className="section-title">{t('transfer.gitDirtyTitle')}</h3>
            <p className="muted mt-2 text-[12px]">
              {t('transfer.gitDirty', { count: exportPrompt.git.dirtyCount })}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary" onClick={pushThenExport} disabled={busy}>
                {t('transfer.pushFirst')}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setExportPrompt(null);
                  runExport();
                }}
                disabled={busy}
              >
                {t('transfer.exportAnyway')}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setExportPrompt(null)}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
