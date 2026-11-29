import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Section } from './ui.jsx';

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
        loaded[item.batch] = await api.batch(item.batch);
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
        notify(t('distill.noPending'), 'info');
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
      notify(result.complete ? t('distill.complete') : t('distill.partial'), result.complete ? 'ok' : 'warn');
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
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const pendingCount = status?.pendingDays?.length ?? 0;
  const batchCount = status?.batches?.length ?? 0;

  return (
    <div className="space-y-4">
      <div className="card">
        <Section
          title={t('distill.title')}
          description={t('distill.description')}
          actions={
            <button type="button" className="btn btn-primary" onClick={start} disabled={busy}>
              {t('distill.start')}
            </button>
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="badge">
              {t('distill.pendingDays')}: {pendingCount}
            </span>
            <span className="badge">
              {t('distill.batches')}: {batchCount}
            </span>
          </div>
        </Section>
      </div>

      {prompt && (
        <div className="card">
          <Section title={t('distill.prompt')}>
            <textarea className="textarea h-24" readOnly value={prompt} />
          </Section>
        </div>
      )}

      {batchCount === 0 && (
        <div className="card p-8 text-center">
          <p className="muted text-[12.5px]">{t('distill.noPending')}</p>
        </div>
      )}

      {(status?.batches ?? []).map((item) => {
        const detail = batches[item.batch];
        const changes = detail?.proposal?.changes ?? [];

        return (
          <section key={item.batch} className="card">
            <div
              className="flex flex-wrap items-center gap-2 border-b px-5 py-3"
              style={{ borderColor: 'var(--border)' }}
            >
              <strong className="font-mono text-[12.5px]">{item.batch}</strong>
              {!item.hasProposal && (
                <span className="chip" style={{ background: 'color-mix(in srgb, var(--warn) 14%, transparent)', color: 'var(--warn)' }}>
                  no proposal yet
                </span>
              )}
              <div className="ml-auto flex gap-2">
                <button type="button" className="btn" onClick={() => cancel(item.batch)} disabled={busy}>
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => apply(item.batch)}
                  disabled={busy || changes.length === 0}
                >
                  {t('common.apply')}
                </button>
              </div>
            </div>

            <div className="space-y-3 p-4">
              {changes.length === 0 && item.hasProposal && (
                <p className="muted text-[12px]">{t('distill.emptyProposal')}</p>
              )}

              {changes.map((change, index) => {
                const conflict = change.conflict;
                const value = decisions[item.batch]?.[index] ?? (conflict ? '' : 'apply');
                return (
                  <div
                    key={index}
                    className="rounded-lg border p-3"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="chip">{change.action}</span>
                      <span className="font-mono text-[11.5px]">{change.target}</span>
                      {change.anchor && <span className="muted text-[11px]">{change.anchor}</span>}
                    </div>

                    {conflict && (
                      <div
                        className="mb-2 rounded-md border p-2.5 text-[12px]"
                        style={{
                          borderColor: 'color-mix(in srgb, var(--warn) 40%, transparent)',
                          background: 'color-mix(in srgb, var(--warn) 8%, transparent)',
                        }}
                      >
                        <div className="mb-1 text-[11px] font-semibold" style={{ color: 'var(--warn)' }}>
                          {t('distill.conflict')}
                        </div>
                        <div>
                          <span className="muted">{t('distill.current')}:</span> {conflict.existing}
                        </div>
                        <div>
                          <span className="muted">{t('distill.incoming')}:</span> {conflict.incoming}
                        </div>
                      </div>
                    )}

                    <pre
                      className="mb-2 max-h-40 overflow-auto rounded-md border p-2 font-mono text-[11.5px]"
                      style={{ borderColor: 'var(--border)', background: 'var(--panel-2)' }}
                    >
                      {change.content}
                    </pre>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        className="select max-w-[220px]"
                        value={value}
                        onChange={(event) => setDecision(item.batch, index, event.target.value)}
                      >
                        {conflict ? (
                          <>
                            <option value="">—</option>
                            <option value="accept_new">{t('distill.acceptNew')}</option>
                            <option value="keep_existing">{t('distill.keepExisting')}</option>
                            <option value="both">{t('distill.both')}</option>
                          </>
                        ) : (
                          <>
                            <option value="apply">{t('common.apply')}</option>
                            <option value="skip">{t('common.reject')}</option>
                          </>
                        )}
                      </select>
                      {change.reason && <span className="muted text-[11.5px]">{change.reason}</span>}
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
