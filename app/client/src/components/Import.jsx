import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { CodeBlock, EmptyState, Section, confirmAction } from './ui.jsx';

const ACTIVE_JOB = new Set(['running', 'stopping']);
const STATUS_COLOR = {
  running: 'var(--accent)',
  stopping: 'var(--warn)',
  succeeded: 'var(--ok)',
  failed: 'var(--danger)',
  cancelled: 'var(--muted)',
};
const LINE_COLOR = {
  out: 'var(--text)',
  tool: 'var(--accent)',
  step: 'var(--muted)',
  err: 'var(--danger)',
  warn: 'var(--warn)',
  info: 'var(--muted)',
  ok: 'var(--ok)',
};
const STATUS_KEY = {
  running: 'Running',
  stopping: 'Stopping',
  succeeded: 'Succeeded',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

function formatDuration(milliseconds) {
  const total = Math.max(0, Math.round(milliseconds / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

export default function Import({ t, notify, onOpenAgents, onOpenConnect }) {
  const [batches, setBatches] = useState([]);
  const [source, setSource] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [active, setActive] = useState(null);
  const [manifest, setManifest] = useState(null);
  const [placeFile, setPlaceFile] = useState(null);
  const [placeTarget, setPlaceTarget] = useState('');
  const [agentReady, setAgentReady] = useState(false);
  const [agentLabel, setAgentLabel] = useState('');
  const [mcpReady, setMcpReady] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [job, setJob] = useState(null);
  const [activeJob, setActiveJob] = useState(null);
  const [jobLines, setJobLines] = useState([]);
  const lastSeq = useRef(0);
  const terminalRef = useRef(null);
  const stickToBottom = useRef(true);

  const refresh = useCallback(async () => {
    const result = await api.ingestList();
    setBatches(result.batches ?? []);
    return result.batches ?? [];
  }, []);

  const loadAgents = useCallback(async () => {
    try {
      const data = await api.agents();
      const ordered = data.ordered ?? [];
      // Prefer the first signed-in agent that also has a usable MCP connection.
      const key =
        ordered.find((candidate) => data.mcp?.[candidate] === true) ?? ordered[0] ?? '';
      const first = (data.detected ?? []).find((agent) => agent.key === key);
      setAgentReady(Boolean(key));
      setAgentLabel(first?.label ?? '');
      setMcpReady(Boolean(key) && data.mcp?.[key] === true);
    } catch {
      setAgentReady(false);
      setAgentLabel('');
      setMcpReady(false);
    }
  }, []);

  const applyJob = useCallback((data, { replace = false } = {}) => {
    if (!data?.job) {
      setJob(null);
      setJobLines([]);
      lastSeq.current = 0;
      return;
    }
    setJob(data.job);
    const incoming = data.lines ?? [];
    if (replace) {
      const tail = incoming.slice(-1500);
      setJobLines(tail);
      lastSeq.current = tail.length ? tail[tail.length - 1].seq : 0;
      stickToBottom.current = true;
      return;
    }
    if (incoming.length > 0) {
      lastSeq.current = incoming[incoming.length - 1].seq;
      setJobLines((previous) => [...previous, ...incoming].slice(-1500));
    }
  }, []);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
    loadAgents();
  }, [refresh, loadAgents, notify]);

  // A run keeps going on the server. Coming back to this tab re-opens its batch
  // and reconnects the terminal instead of losing the progress.
  useEffect(() => {
    let alive = true;
    api
      .activeAgentJob()
      .then(async (active) => {
        let data = active?.job ? active : null;
        if (!data) {
          // Also restore a run that finished while another tab was open.
          const latest = await api.latestAgentJob('');
          const endedAt = latest?.job?.endedAt ? Date.parse(latest.job.endedAt) : 0;
          if (latest?.job && Date.now() - endedAt <= 10 * 60_000) {
            data = latest;
          }
        }
        if (!alive || !data?.job) {
          return;
        }
        setActive(data.job.batch);
        try {
          setManifest(await api.ingestManifest(data.job.batch));
        } catch {
          // The batch may have been archived in the meantime.
        }
        applyJob(data, { replace: true });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [applyJob]);

  // Tracks the run that owns the single server-side agent slot, so the batch
  // list and other batches still show it while the terminal is elsewhere.
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const data = await api.activeAgentJob(Number.MAX_SAFE_INTEGER);
        if (alive) {
          setActiveJob(data?.job ?? null);
        }
      } catch {
        // The next tick retries.
      }
    };
    tick();
    const timer = setInterval(tick, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!job || !ACTIVE_JOB.has(job.status)) {
      return undefined;
    }
    let alive = true;
    const timer = setInterval(async () => {
      try {
        const data = await api.agentJob(job.id, lastSeq.current);
        if (alive) {
          applyJob(data, { replace: false });
        }
      } catch {
        // Transient local error; the next tick retries.
      }
    }, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [job?.id, job?.status, applyJob]);

  // When the run ends, refresh the batch list so the "Completed" badge and the
  // processed counts appear without reopening the tab.
  useEffect(() => {
    if (!job || ACTIVE_JOB.has(job.status)) {
      return;
    }
    refresh().catch(() => {});
    if (job.batch) {
      api
        .ingestManifest(job.batch)
        .then((data) => setManifest(data))
        .catch(() => {});
    }
  }, [job?.status, job?.batch, refresh]);

  useEffect(() => {
    const element = terminalRef.current;
    if (element && stickToBottom.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [jobLines]);

  function onTerminalScroll(event) {
    const element = event.currentTarget;
    stickToBottom.current =
      element.scrollHeight - element.scrollTop - element.clientHeight < 48;
  }

  async function browse() {
    setPicking(true);
    try {
      const result = await api.pickFolder(t('import.pickTitle'));
      if (result?.path) {
        setSource(result.path);
      } else if (result?.error) {
        notify(result.message ?? t('import.browseFailed'), 'error');
      }
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setPicking(false);
    }
  }

  async function openFolder() {
    try {
      await api.openFolder('import');
    } catch (error) {
      notify(error.message, 'error');
    }
  }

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

  async function runAgent() {
    if (!active) {
      return;
    }
    setAgentBusy(true);
    try {
      const result = await api.startIngestAgent(active);
      if (result?.error === 'agent-busy') {
        notify(t('import.agentBusy'), 'warn');
        const data = await api.activeAgentJob();
        if (data?.job) {
          setActive(data.job.batch);
          setManifest(await api.ingestManifest(data.job.batch));
          applyJob(data, { replace: true });
        }
        return;
      }
      if (result?.error) {
        notify(result.message ?? t('import.agentMissing'), 'warn');
        await loadAgents();
        return;
      }
      setActiveJob(result.job ?? null);
      applyJob(result, { replace: true });
    } catch (error) {
      notify(error.message, 'error');
      await loadAgents();
    } finally {
      setAgentBusy(false);
    }
  }

  async function stopAgent() {
    if (!job) {
      return;
    }
    setAgentBusy(true);
    try {
      await api.stopAgentJob(job.id);
      notify(t('import.agentStopping'), 'info');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setAgentBusy(false);
    }
  }

  async function open(batch) {
    try {
      const [data, latestJob] = await Promise.all([
        api.ingestManifest(batch),
        api.latestAgentJob(batch),
      ]);
      setActive(batch);
      setManifest(data);
      applyJob(latestJob, { replace: true });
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
      if (job && job.batch === batch && ACTIVE_JOB.has(job.status)) {
        await api.stopAgentJob(job.id).catch(() => {});
      }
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

  const jobActive = job ? ACTIVE_JOB.has(job.status) : false;
  const statusLabel = job ? t(`import.agentStatus${STATUS_KEY[job.status]}`) : '';
  const statusColor = job ? STATUS_COLOR[job.status] ?? 'var(--muted)' : 'var(--muted)';
  const indeterminate = jobActive && (!job.progress || job.progress <= 0);
  const progressWidth = indeterminate ? 35 : job?.progress ?? 0;
  const activeProgress = batches.find((batch) => batch.batch === active)?.progress;
  const activeComplete =
    activeProgress &&
    activeProgress.total > 0 &&
    activeProgress.done + activeProgress.noChange + activeProgress.failed >= activeProgress.total &&
    activeProgress.failed === 0;

  return (
    <div className="space-y-4">
      <div className="card">
        <Section title={t('import.title')} description={t('import.intro')}>
          <form onSubmit={scan} className="space-y-3">
            <label className="field">
              <span className="field-label">{t('import.sourcePath')}</span>
              <div className="flex gap-2">
                <input
                  className="input min-w-0 flex-1 font-mono text-[12px]"
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                  placeholder={t('import.sourcePlaceholder')}
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="btn shrink-0"
                  onClick={browse}
                  disabled={busy || picking}
                >
                  {picking ? t('import.browsing') : t('import.browse')}
                </button>
              </div>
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
              <button type="button" className="btn btn-ghost" onClick={openFolder}>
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
            {batches.map((batch) => {
              const progress = batch.progress;
              const handled = (progress?.done ?? 0) + (progress?.noChange ?? 0);
              const complete =
                progress && progress.total > 0 && handled + progress.failed >= progress.total;
              return (
              <div
                key={batch.batch}
                className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[12px]"
                style={{ borderColor: 'var(--border)' }}
              >
                <code className="font-mono text-[11px]">{batch.batch}</code>
                <span className="muted truncate">{batch.source}</span>
                {activeJob?.batch === batch.batch && (
                  <span className="chip" style={{ color: 'var(--accent)' }}>
                    {t('import.agentStatusRunning')}
                  </span>
                )}
                {complete && (
                  <span
                    className="chip"
                    style={{ color: progress.failed > 0 ? 'var(--warn)' : 'var(--ok)' }}
                  >
                    {progress.failed > 0
                      ? t('import.completedWithErrors', { count: progress.failed })
                      : t('import.completed')}
                  </span>
                )}
                {!complete && progress && handled > 0 && (
                  <span className="chip">
                    {t('import.progressCount', { done: handled, total: progress.total })}
                  </span>
                )}
                <span className="chip">
                  {t('import.files')}: {batch.counts?.files ?? 0}
                </span>
                <span className="chip">
                  {t('import.data')}: {batch.counts?.data ?? 0}
                </span>
                {batch.counts?.images > 0 && (
                  <span className="chip">
                    {t('import.images')}: {batch.counts.images}
                  </span>
                )}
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
              );
            })}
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
            </div>
          </Section>
        </div>
      )}

      {active && manifest && (
        <div className="card">
          <Section title={t('import.agentTitle')} description={t('import.agentSectionHint')}>
            <div className="space-y-3">
              <div
                className="rounded-lg border px-3 py-2"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="field-label">{t('import.flowTitle')}</div>
                <ul className="muted mt-1 list-disc space-y-1 pl-4 text-[11.5px]">
                  <li>{t('import.flowRead')}</li>
                  <li>{t('import.flowPropose')}</li>
                  <li>{t('import.flowData')}</li>
                  <li>{t('import.flowResume')}</li>
                  <li>{t('import.flowReview')}</li>
                </ul>
                <p className="field-hint mt-2">{t('import.personalHint')}</p>
                {mcpReady && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[11.5px]" style={{ color: 'var(--accent)' }}>
                      {t('import.manualPrompt')}
                    </summary>
                    <p className="field-hint">{t('import.manualPromptHint')}</p>
                    <CodeBlock
                      code={t('import.manualPromptText', { batch: active ?? '' })}
                      label={t('common.copy')}
                      copiedLabel={t('common.copied')}
                    />
                  </details>
                )}
              </div>

              <div
                className="rounded-lg border"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                  {activeJob && activeJob.batch !== active ? (
                    <>
                      <span className="chip" style={{ color: 'var(--accent)' }}>
                        {t('import.agentOtherBatch')}
                      </span>
                      <span className="field-hint">
                        {t('import.agentOtherBatchHint', { batch: activeJob.batch })}
                      </span>
                      <button
                        type="button"
                        className="btn ml-auto h-7 text-[11px]"
                        onClick={() => open(activeJob.batch)}
                      >
                        {t('import.openRunningBatch')}
                      </button>
                    </>
                  ) : agentReady && mcpReady ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-primary h-7 text-[11px]"
                        onClick={runAgent}
                        disabled={busy || agentBusy || jobActive || activeComplete}
                      >
                        {jobActive
                          ? t('import.agentRunning')
                          : activeComplete
                            ? t('import.completed')
                            : t('import.agentRun')}
                      </button>
                      {activeComplete && (
                        <span className="chip" style={{ color: 'var(--ok)' }}>
                          {t('import.noMoreFiles')}
                        </span>
                      )}
                      <span className="chip" style={{ color: 'var(--ok)' }}>
                        {t('agents.mcpConnected')}
                      </span>
                      <span className="chip" style={{ color: 'var(--ok)' }}>
                        {t('agents.agentConnected')}
                      </span>
                      <span className="field-hint">
                        {t('import.agentReady', { agent: agentLabel })}
                      </span>
                    </>
                  ) : agentReady && !mcpReady ? (
                    <>
                      <span className="chip" style={{ color: 'var(--danger)' }}>
                        {t('agents.mcpDisconnected')}
                      </span>
                      <span className="chip" style={{ color: 'var(--ok)' }}>
                        {t('agents.agentConnected')}
                      </span>
                      <span className="field-hint">{t('import.mcpRequired', { agent: agentLabel })}</span>
                      <button
                        type="button"
                        className="btn ml-auto h-7 text-[11px]"
                        onClick={onOpenConnect}
                      >
                        {t('import.openConnect')}
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="chip" style={{ color: 'var(--danger)' }}>
                        {t('import.agentNotConnected')}
                      </span>
                      <span className="field-hint">{t('import.agentMissing')}</span>
                      <button
                        type="button"
                        className="btn ml-auto h-7 text-[11px]"
                        onClick={onOpenAgents}
                      >
                        {t('import.openAgents')}
                      </button>
                    </>
                  )}
                </div>

                {job && (
                  <div className="border-t px-3 py-2" style={{ borderColor: 'var(--border)' }}>
                    <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                      <span className="chip" style={{ color: statusColor }}>
                        {statusLabel}
                      </span>
                      <span className="muted">
                        {t('import.agentElapsed', { time: formatDuration(job.elapsedMs) })}
                      </span>
                      {job.filesTotal > 0 && (
                        <span className="muted">
                          {t('import.agentFilesProgress', {
                            read: job.filesRead,
                            total: job.filesTotal,
                          })}
                        </span>
                      )}
                      <span className="muted">
                        {t('import.agentSteps', {
                          steps: job.steps,
                          tools: job.toolCalls,
                        })}
                      </span>
                      {job.currentFile && (
                        <span className="chip max-w-[280px] truncate font-mono" title={job.currentFile}>
                          {t('import.agentCurrentFile', { file: job.currentFile })}
                        </span>
                      )}
                      {job.filesFailed > 0 && (
                        <span className="chip" style={{ color: 'var(--danger)' }}>
                          {t('import.agentFilesFailed', { count: job.filesFailed })}
                        </span>
                      )}
                      {job.filesNoChange > 0 && (
                        <span className="chip" style={{ color: 'var(--warn)' }}>
                          {t('import.agentFilesNoChange', { count: job.filesNoChange })}
                        </span>
                      )}
                      {job.proposalsAdded > 0 && (
                        <span className="chip" style={{ color: 'var(--ok)' }}>
                          {t('import.agentProposals', { count: job.proposalsAdded })}
                        </span>
                      )}
                      {(job.tokensIn > 0 || job.tokensOut > 0) && (
                        <span className="chip">
                          {t('import.agentTokens', {
                            input: job.tokensIn,
                            output: job.tokensOut,
                          })}
                          {job.tokensCached > 0
                            ? ` · ${t('import.agentCacheTokens', { count: job.tokensCached })}`
                            : ''}
                          {job.cost > 0 ? ` · $${Number(job.cost).toFixed(4)}` : ''}
                        </span>
                      )}
                      {jobActive && (
                        <button
                          type="button"
                          className="btn btn-danger ml-auto h-7 text-[11px]"
                          onClick={stopAgent}
                          disabled={agentBusy || job.status === 'stopping'}
                        >
                          {job.status === 'stopping'
                            ? t('import.agentStopping')
                            : t('import.agentStop')}
                        </button>
                      )}
                    </div>

                    <div
                      className="mt-2 h-1.5 overflow-hidden rounded-full"
                      style={{ background: 'var(--panel-2)' }}
                    >
                      <div
                        className={indeterminate ? 'animate-pulse' : ''}
                        style={{
                          height: '100%',
                          width: `${progressWidth}%`,
                          background: statusColor,
                          transition: 'width 300ms ease',
                        }}
                      />
                    </div>
                    {(job.failures ?? []).length > 0 && (
                      <details className="mt-2">
                        <summary
                          className="cursor-pointer text-[11px]"
                          style={{ color: 'var(--danger)' }}
                        >
                          {t('import.agentFailureList', { count: job.failures.length })}
                        </summary>
                        <ul className="mt-1 space-y-1 text-[11px]">
                          {job.failures.map((failure, index) => (
                            <li key={`${failure.file}-${index}`}>
                              <code className="font-mono">{failure.file}</code>
                              {' — '}
                              {failure.reason}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                      <span className="muted">
                        {job.progress == null || (jobActive && job.progress === 0)
                          ? t('import.agentProgressUnknown')
                          : t('import.agentProgress', { percent: job.progress })}
                      </span>
                      {job.error && (
                        <span style={{ color: 'var(--danger)' }}>{job.error}</span>
                      )}
                    </div>

                    <div className="mt-2 flex items-center gap-2">
                      <span className="field-label">{t('import.agentTerminal')}</span>
                      <span className="muted text-[10.5px]">
                        {job.sessionId ? job.sessionId : job.agentLabel}
                      </span>
                    </div>
                    <div
                      ref={terminalRef}
                      onScroll={onTerminalScroll}
                      className="mt-1 max-h-[360px] overflow-auto rounded-lg border p-2 font-mono text-[11px]"
                      style={{ background: 'var(--panel-2)', borderColor: 'var(--border)' }}
                    >
                      {jobLines.length === 0 ? (
                        <p className="muted m-0">{t('import.agentNoOutput')}</p>
                      ) : (
                        <div className="space-y-[2px]">
                          {jobLines.map((line) => (
                            <div key={line.seq} className="flex gap-2">
                              <span className="muted shrink-0">
                                {new Date(line.at).toLocaleTimeString(undefined, {
                                  hour12: false,
                                })}
                              </span>
                              <span
                                className="whitespace-pre-wrap break-words"
                                style={{ color: LINE_COLOR[line.stream] ?? 'var(--text)' }}
                              >
                                {line.text}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Section>
        </div>
      )}
    </div>
  );
}
