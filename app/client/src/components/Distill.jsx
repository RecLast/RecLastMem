import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

function changeTitle(change) {
  return `${change.action} → ${change.target}`;
}

export default function Distill({ t, notify, onApplied }) {
  const [status, setStatus] = useState(null);
  const [batches, setBatches] = useState({});
  const [prompt, setPrompt] = useState('');
  const [decisions, setDecisions] = useState({});
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const next = await api.pending();
    setStatus(next);

    const loaded = {};
    for (const item of next.batches) {
      if (!item.hasProposal) {
        continue;
      }
      try {
        const detail = await api.batch(item.batch);
        loaded[item.batch] = detail;
      } catch {
        // A batch without a readable proposal is shown as empty.
      }
    }
    setBatches(loaded);
  }, []);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
  }, [refresh, notify]);

  async function start() {
    setBusy(true);
    try {
      const result = await api.distillStart();
      setPrompt(result.prompt ?? '');
      await refresh();
      if (result.batches.length === 0) {
        notify(t('noPending'), 'info');
      }
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  function setDecision(batch, index, value) {
    setDecisions((current) => ({
      ...current,
      [batch]: { ...(current[batch] ?? {}), [index]: value },
    }));
  }

  async function apply(batch) {
    setBusy(true);
    try {
      const result = await api.apply(batch, decisions[batch] ?? {});
      notify(result.complete ? t('complete') : t('partial'), result.complete ? 'ok' : 'warn');
      await refresh();
      onApplied?.();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(batch) {
    setBusy(true);
    try {
      await api.cancelBatch(batch);
      notify(t('cancel'), 'info');
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" onClick={start} disabled={busy}>
          {t('distillStart')}
        </button>
        <span className="muted text-xs">
          {t('pendingDays')}: {status?.pendingDays?.length ?? 0} · {t('batches')}:{' '}
          {status?.batches?.length ?? 0}
        </span>
      </div>

      {prompt && (
        <div className="panel rounded-lg border p-3">
          <p className="muted mb-2 text-xs">{t('distillPrompt')}</p>
          <textarea className="textarea h-24" readOnly value={prompt} />
        </div>
      )}

      {(status?.batches ?? []).map((item) => {
        const detail = batches[item.batch];
        const changes = detail?.proposal?.changes ?? [];

        return (
          <section key={item.batch} className="panel rounded-lg border p-3">
            <header className="mb-3 flex items-center gap-2">
              <strong className="font-mono text-sm">{item.batch}</strong>
              {!item.hasProposal && (
                <span className="badge" style={{ color: 'var(--warn)', borderColor: 'var(--warn)' }}>
                  no proposal yet
                </span>
              )}
              <div className="ml-auto flex gap-2">
                <button type="button" className="btn" onClick={() => cancel(item.batch)} disabled={busy}>
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => apply(item.batch)}
                  disabled={busy || changes.length === 0}
                >
                  {t('apply')}
                </button>
              </div>
            </header>

            {changes.length === 0 && item.hasProposal && (
              <p className="muted text-xs">Proposal is empty or unreadable.</p>
            )}

            <div className="space-y-3">
              {changes.map((change, index) => {
                const conflict = change.conflict;
                const value = decisions[item.batch]?.[index] ?? (conflict ? '' : 'apply');
                return (
                  <div key={index} className="rounded-md border p-3" style={{ borderColor: 'var(--border)' }}>
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="badge">{change.action}</span>
                      <span className="font-mono text-xs">{changeTitle(change)}</span>
                      {(change.sources ?? []).map((source) => (
                        <span key={source} className="muted text-[11px]">
                          {source}
                        </span>
                      ))}
                    </div>

                    {conflict && (
                      <div className="mb-2 rounded-md p-2 text-xs" style={{ background: 'color-mix(in srgb, var(--warn) 10%, transparent)' }}>
                        <div className="mb-1 font-semibold" style={{ color: 'var(--warn)' }}>
                          {t('conflict')}
                        </div>
                        <div>
                          <span className="muted">{t('current')}:</span> {conflict.existing}
                        </div>
                        <div>
                          <span className="muted">{t('incoming')}:</span> {conflict.incoming}
                        </div>
                      </div>
                    )}

                    <pre className="mb-2 max-h-40 overflow-auto rounded-md p-2 text-xs" style={{ background: 'color-mix(in srgb, var(--text) 5%, transparent)' }}>
                      {change.content}
                    </pre>

                    <div className="flex items-center gap-2">
                      <select
                        className="select max-w-xs"
                        value={value}
                        onChange={(event) => setDecision(item.batch, index, event.target.value)}
                      >
                        {conflict ? (
                          <>
                            <option value="">—</option>
                            <option value="accept_new">{t('acceptNew')}</option>
                            <option value="keep_existing">{t('keepExisting')}</option>
                            <option value="both">{t('both')}</option>
                          </>
                        ) : (
                          <>
                            <option value="apply">{t('apply')}</option>
                            <option value="skip">{t('reject')}</option>
                          </>
                        )}
                      </select>
                      {change.reason && <span className="muted text-xs">{change.reason}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
