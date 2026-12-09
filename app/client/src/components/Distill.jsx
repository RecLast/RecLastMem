import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { CopyButton, Section } from './ui.jsx';

export default function Distill({ t, notify, onApplied }) {
  const [status, setStatus] = useState(null);
  const [batches, setBatches] = useState({});
  const [prompt, setPrompt] = useState('');
  const [decisions, setDecisions] = useState({});
  const [busy, setBusy] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [agent, setAgent] = useState({ ready: false, label: null, loading: true });
  const [job, setJob] = useState(null);
  const [jobLines, setJobLines] = useState([]);
  const jobSeq = useRef(0);
  const jobRunning = job?.status === 'running' || job?.status === 'stopping';

  const refresh = useCallback(async () => {
    const next = await api.pending();
    setStatus(next);

    const loaded = {};
    await Promise.all(
      next.batches
        .filter((item) => item.hasProposal)
        .map(async (item) => {
          try {
            loaded[item.batch] = await api.batch(item.batch);
          } catch {
            // A batch without a readable proposal is shown as empty.
          }
        }),
    );
    setBatches(loaded);
  }, []);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
  }, [refresh, notify]);

  useEffect(() => {
    api
      .agents()
      .then((data) => {
        const key = (data.ordered ?? []).find(
          (candidate) => data.signedIn?.[candidate] && data.mcp?.[candidate],
        );
        const detected = (data.detected ?? []).find((entry) => entry.key === key);
        setAgent({ ready: Boolean(key), label: detected?.label ?? key ?? null, loading: false });
      })
      .catch(() => setAgent({ ready: false, label: null, loading: false }));
  }, []);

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

  function adoptJob(data, { replace = false } = {}) {
    if (!data?.job) {
      return;
    }
    setJob(data.job);
    const incoming = data.lines ?? [];
    if (replace) {
      jobSeq.current = incoming[incoming.length - 1]?.seq ?? 0;
      setJobLines(incoming);
      return;
    }
    if (incoming.length > 0) {
      jobSeq.current = incoming[incoming.length - 1].seq;
      setJobLines((current) => [...current, ...incoming].slice(-200));
    }
  }

  useEffect(() => {
    api
      .activeAgentJob()
      .then((data) => {
        if (data?.job?.batch === 'distill' && ['running', 'stopping'].includes(data.job.status)) {
          adoptJob(data, { replace: true });
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!job || !['running', 'stopping'].includes(job.status)) {
      return undefined;
    }
    const timer = setInterval(async () => {
      try {
        const data = await api.agentJob(job.id, jobSeq.current);
        if (!data?.job) {
          return;
        }
        adoptJob(data);
        if (!['running', 'stopping'].includes(data.job.status)) {
          if (data.job.status === 'succeeded') {
            notify(t('distill.agentDone', { agent: data.job.agentLabel ?? '' }), 'ok');
            await refresh();
          } else if (data.job.status === 'failed') {
            notify(data.job.error ?? t('distill.agentFailed'), 'error');
          }
        }
      } catch {
        // Keep polling; a transient request error must not stop the job.
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [job?.id, job?.status, notify, refresh, t]);

  async function runAgent() {
    setAgentBusy(true);
    setBusy(true);
    try {
      // Freeze today's notes first, then let the connected agent read the
      // batch through MCP and write proposals. Nothing is applied here.
      const started = await api.distillStart();
      setPrompt(started.prompt ?? '');
      const pendingNow = await api.pending();
      await refresh();
      if ((pendingNow.batches ?? []).length === 0) {
        notify(t('distill.noPending'), 'info');
        return;
      }
      const result = await api.distillAgent();
      if (result?.error) {
        notify(result.message, 'error');
        return;
      }
      jobSeq.current = 0;
      setJobLines([]);
      adoptJob(result, { replace: true });
      notify(t('distill.agentStarted'), 'info');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setAgentBusy(false);
      setBusy(false);
    }
  }

  async function stopJob() {
    if (!job) {
      return;
    }
    try {
      await api.stopAgentJob(job.id);
      notify(t('distill.agentStopping'), 'warn');
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  function setDecision(batch, index, value) {
    setDecisions((current) => ({
      ...current,
      [batch]: { ...(current[batch] ?? {}), [index]: value },
    }));
  }

  function effectiveDecisions(batch) {
    const detail = batches[batch];
    const current = decisions[batch] ?? {};
    const merged = { ...current };
    (detail?.proposal?.changes ?? []).forEach((change, index) => {
      if (merged[index] !== undefined) {
        return;
      }
      const context = detail?.contexts?.[index] ?? {};
      const targetMissing = context.exists === false && change.action === 'append';
      const createExists = change.action === 'create' && context.exists;
      // Existing create targets and missing append targets cannot be applied.
      // Everything else starts with "add on top" so no existing text is lost;
      // the user can switch to Replace or Keep current.
      merged[index] = targetMissing || createExists ? 'keep' : 'append';
    });
    return merged;
  }

  async function apply(batch) {
    setBusy(true);
    try {
      const result = await api.apply(batch, effectiveDecisions(batch));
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
          <p className="muted mt-2 text-[11.5px]">{t('distill.startHint')}</p>
          <ul className="muted mt-2 space-y-1 text-[11.5px]">
            <li>• {t('distill.flowFreeze')}</li>
            <li>• {t('distill.flowAgent')}</li>
            <li>• {t('distill.flowPropose')}</li>
            <li>• {t('distill.flowChoices')}</li>
            <li>• {t('distill.flowConflict')}</li>
          </ul>
        </Section>
      </div>

      <div className="card">
        <Section
          title={t('distill.agentTitle')}
          description={t('distill.agentHint')}
          actions={
            <button
              type="button"
              className="btn btn-primary"
              onClick={runAgent}
              disabled={
                busy ||
                agentBusy ||
                jobRunning ||
                !agent.ready ||
                (pendingCount === 0 && batchCount === 0)
              }
            >
              {jobRunning || agentBusy ? t('distill.agentRunning') : t('distill.agentRun')}
            </button>
          }
        >
          <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
            <span className="badge">
              <span
                className="dot"
                style={{ background: agent.ready ? 'var(--ok)' : 'var(--border-strong)' }}
              />
              {agent.loading
                ? t('common.loading')
                : agent.ready
                  ? t('distill.agentReady', { agent: agent.label ?? '' })
                  : t('distill.agentNotReady')}
            </span>
          </div>
        </Section>
      </div>

      {job && (
        <div className="card">
          <Section
            title={t('distill.jobTitle')}
            description={t('distill.jobHint')}
            actions={
              jobRunning ? (
                <button type="button" className="btn" onClick={stopJob}>
                  {t('distill.stop')}
                </button>
              ) : null
            }
          >
            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <span className="badge">
                <span
                  className="dot"
                  style={{
                    background:
                      job.status === 'succeeded'
                        ? 'var(--ok)'
                        : job.status === 'failed'
                          ? 'var(--danger)'
                          : 'var(--accent)',
                  }}
                />
                {job.status === 'succeeded'
                  ? t('import.agentStatusSucceeded')
                  : job.status === 'failed'
                    ? t('import.agentStatusFailed')
                    : job.status === 'cancelled'
                      ? t('import.agentStatusCancelled')
                      : job.status === 'stopping'
                        ? t('import.agentStatusStopping')
                        : t('import.agentStatusRunning')}
              </span>
              <span className="muted">
                {Math.round((job.elapsedMs ?? 0) / 1000)}s
              </span>
            </div>
            {jobLines.length > 0 && (
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded border p-2 font-mono text-[10.5px]" style={{ borderColor: 'var(--border)' }}>
                {jobLines.slice(-14).map((line) => line.text).join('\n')}
              </pre>
            )}
          </Section>
        </div>
      )}

      {prompt && (
        <div className="card">
          <Section
            title={t('distill.prompt')}
            actions={
              <CopyButton
                value={prompt}
                label={t('common.copy')}
                copiedLabel={t('common.copied')}
              />
            }
          >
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
        const contexts = detail?.contexts ?? {};
        const visibleChanges = changes
          .map((change, index) => ({ change, index }))
          .filter(({ change }) => change.action !== 'skip');

        return (
          <section key={item.batch} className="card">
            <div
              className="flex flex-wrap items-center gap-2 border-b px-5 py-3"
              style={{ borderColor: 'var(--border)' }}
            >
              <strong className="font-mono text-[12.5px]">{item.batch}</strong>
              {!item.hasProposal && (
                <span className="chip" style={{ background: 'color-mix(in srgb, var(--warn) 14%, transparent)', color: 'var(--warn)' }}>
                  {t('distill.notProcessed')}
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
              {changes.length > 0 && visibleChanges.length === 0 && (
                <p className="muted text-[12px]">{t('distill.onlySkipped')}</p>
              )}

              {visibleChanges.map(({ change, index }) => {
                const conflict = change.conflict;
                const context = contexts[index] ?? {};
                const createExists = change.action === 'create' && context.exists;
                const targetMissing = context.exists === false && change.action === 'append';
                const value =
                  decisions[item.batch]?.[index] ??
                  (createExists || targetMissing ? 'keep' : 'append');
                const actionLabel =
                  change.action === 'create'
                    ? t('distill.actionCreate')
                    : change.action === 'append'
                      ? t('distill.actionAppend')
                      : change.action === 'append_section'
                        ? t('distill.actionAppendSection')
                        : change.action === 'replace_section'
                          ? t('distill.actionReplace')
                          : change.action;
                const targetPath = String(change.target ?? '');
                const targetScope = targetPath.startsWith('projects/')
                  ? 'project'
                  : targetPath.startsWith('departments/')
                    ? 'department'
                    : targetPath.startsWith('personal/')
                      ? 'personal'
                      : 'global';
                const scope = change.scope ?? targetScope;
                const owner =
                  change.department ??
                  (targetScope === 'project' || targetScope === 'department'
                    ? targetPath.split('/')[1]
                    : targetScope);
                const normalise = (value) =>
                  String(value ?? '')
                    .toLowerCase()
                    .replace(/\s+/g, ' ')
                    .trim();
                const newText = normalise(change.content);
                const duplicate =
                  change.action !== 'create' &&
                  newText.length > 20 &&
                  normalise(context.section).includes(newText.slice(0, 200));
                return (
                  <div
                    key={index}
                    className="rounded-lg border p-3"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="chip">{actionLabel}</span>
                      <span className="chip">{t(`map.scope.${scope}`)}</span>
                      {(scope === 'project' || scope === 'department') && owner && (
                        <span className="muted text-[11px]">
                          {t('distill.department')}: {owner}
                        </span>
                      )}
                      {change.facet && (
                        <span className="muted text-[11px]">
                          {t('distill.facet')}: {change.facet}
                        </span>
                      )}
                      <span className="font-mono text-[11.5px]">{change.target}</span>
                      {change.anchor && <span className="muted text-[11px]">{change.anchor}</span>}
                      {change.section && !change.anchor && (
                        <span className="muted text-[11px]">{change.section}</span>
                      )}
                      {createExists && (
                        <span className="chip" style={{ color: 'var(--danger)' }}>
                          {t('distill.createExists')}
                        </span>
                      )}
                      {context.exists === false && change.action === 'append' && (
                        <span className="chip" style={{ color: 'var(--danger)' }}>
                          {t('distill.targetMissing')}
                        </span>
                      )}
                      {context.exists === false && change.action === 'append_section' && (
                        <span className="chip" style={{ color: 'var(--ok)' }}>
                          {t('distill.willCreate')}
                        </span>
                      )}
                      {(change.possibleDuplicate || duplicate) && (
                        <span className="chip" style={{ color: 'var(--warn)' }}>
                          {t('distill.duplicate')}
                        </span>
                      )}
                      {change.scopeQuestion && (
                        <span className="chip" style={{ color: 'var(--warn)' }}>
                          {t('distill.scopeQuestion')}
                        </span>
                      )}
                    </div>

                    {change.reason && (
                      <p className="mb-2 text-[12px]">{change.reason}</p>
                    )}

                    {(change.sources ?? []).length > 0 && (
                      <div className="mb-2 flex flex-wrap items-center gap-1 text-[10.5px]">
                        <span className="muted">{t('distill.sources')}:</span>
                        {change.sources.map((source) => (
                          <code key={source} className="chip font-mono">
                            {source}
                          </code>
                        ))}
                      </div>
                    )}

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
                        <p className="muted mt-1.5 text-[10.5px]">{t('distill.conflictHint')}</p>
                      </div>
                    )}

                    {change.action === 'append_section' ? (
                      <div
                        className="mb-2 rounded-md border p-2"
                        style={{
                          borderColor: 'color-mix(in srgb, var(--ok) 32%, transparent)',
                          background: 'color-mix(in srgb, var(--ok) 6%, transparent)',
                        }}
                      >
                        <div className="mb-1 text-[11px] font-semibold" style={{ color: 'var(--ok)' }}>
                          {t('distill.newSection')} {change.section}
                        </div>
                        <pre className="max-h-56 overflow-auto font-mono text-[11.5px]">
                          {change.content}
                        </pre>
                      </div>
                    ) : change.action === 'create' ? (
                      <div
                        className="mb-2 rounded-md border p-2"
                        style={{
                          borderColor: 'color-mix(in srgb, var(--ok) 32%, transparent)',
                          background: 'color-mix(in srgb, var(--ok) 6%, transparent)',
                        }}
                      >
                        <div className="mb-1 text-[11px] font-semibold" style={{ color: 'var(--ok)' }}>
                          {t('distill.newFile')}
                        </div>
                        <pre
                          className="max-h-56 overflow-auto font-mono text-[11.5px]"
                          style={{ background: 'transparent' }}
                        >
                          {change.content}
                        </pre>
                      </div>
                    ) : (
                      <div className="mb-2 grid gap-2">
                        <div
                          className="rounded-md border p-2"
                          style={{
                            borderColor: 'color-mix(in srgb, var(--danger) 30%, transparent)',
                            background: 'color-mix(in srgb, var(--danger) 5%, transparent)',
                          }}
                        >
                          <div className="mb-1 text-[11px] font-semibold" style={{ color: 'var(--danger)' }}>
                            {t('distill.currentSection')}
                          </div>
                          {context.section ? (
                            <pre className="max-h-40 overflow-auto font-mono text-[11.5px]">
                              {context.section}
                            </pre>
                          ) : (
                            <p className="muted text-[11.5px]">{t('distill.sectionMissing')}</p>
                          )}
                        </div>
                        <div
                          className="rounded-md border p-2"
                          style={{
                            borderColor: 'color-mix(in srgb, var(--ok) 32%, transparent)',
                            background: 'color-mix(in srgb, var(--ok) 6%, transparent)',
                          }}
                        >
                          <div className="mb-1 text-[11px] font-semibold" style={{ color: 'var(--ok)' }}>
                            {change.action === 'replace_section'
                              ? t('distill.newSection')
                              : t('distill.incomingSection')}
                          </div>
                          <pre className="max-h-56 overflow-auto font-mono text-[11.5px]">
                            {change.content}
                          </pre>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        className="select max-w-[220px]"
                        value={value}
                        onChange={(event) => setDecision(item.batch, index, event.target.value)}
                      >
                        {createExists || targetMissing ? (
                          <option value="keep">{t('distill.keepExisting')}</option>
                        ) : change.action === 'create' ? (
                          <>
                            <option value="append">{t('distill.both')}</option>
                            <option value="keep">{t('distill.keepExisting')}</option>
                          </>
                        ) : (
                          <>
                            <option value="append">{t('distill.both')}</option>
                            <option value="replace">{t('distill.acceptNew')}</option>
                            <option value="keep">{t('distill.keepExisting')}</option>
                          </>
                        )}
                      </select>
                      <span className="muted text-[11px]">
                        {value === 'keep' || value === 'skip' || value === 'keep_existing'
                          ? t('distill.willSkip')
                          : t('distill.willApply')}
                      </span>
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
