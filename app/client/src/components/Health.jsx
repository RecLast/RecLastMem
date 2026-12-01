import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Section } from './ui.jsx';

const LEVEL_COLOR = {
  ERROR: 'var(--danger)',
  WARN: 'var(--warn)',
  INFO: 'var(--accent)',
  DEBUG: 'var(--border-strong)',
};

export default function Health({ t, notify }) {
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState([]);
  const [logLevel, setLogLevel] = useState('warn');
  const [logBusy, setLogBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      setReport(await api.checkup());
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const loadLogs = useCallback(
    async (level = logLevel) => {
      setLogBusy(true);
      try {
        const data = await api.logs(level, 200);
        setLogs(data.lines ?? []);
      } catch (error) {
        notify(error.message, 'error');
      } finally {
        setLogBusy(false);
      }
    },
    [logLevel, notify],
  );

  useEffect(() => {
    loadLogs(logLevel);
  }, [logLevel]);

  return (
    <div className="space-y-4">
      <div className="card">
        <Section
          title={t('health.title')}
          description={t('health.noIssues')}
          actions={
            <button type="button" className="btn btn-primary" onClick={run} disabled={busy}>
              {busy ? t('common.loading') : t('health.checkup')}
            </button>
          }
        >
        {!report && <p className="muted text-[12.5px]">{t('health.noIssues')}</p>}

        {report && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <span className="badge">
                {report.summary.files} {t('health.files')}
              </span>
              <span className="badge">
                {report.summary.errors} {t('health.errors')}
              </span>
              <span className="badge">
                {report.summary.warnings} {t('health.warnings')}
              </span>
            </div>

            {report.issues.length === 0 && <p className="text-[12.5px]">{t('health.noIssues')}</p>}

            <ul className="space-y-1.5 text-[12px]">
              {report.issues.map((issue, index) => (
                <li key={index} className="flex flex-wrap items-baseline gap-2">
                  <span
                    className="badge shrink-0"
                    style={{
                      color: issue.severity === 'error' ? 'var(--danger)' : 'var(--warn)',
                      borderColor: issue.severity === 'error' ? 'var(--danger)' : 'var(--warn)',
                    }}
                  >
                    {issue.severity}
                  </span>
                  <span className="font-mono">{issue.file}</span>
                  <span className="muted">{issue.message}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>
      </div>

      <div className="card">
        <Section
          title={t('health.logs')}
          description={t('health.logsHint')}
          actions={
            <div className="flex items-center gap-2">
              <select
                className="select h-7 py-0 text-[11px]"
                value={logLevel}
                onChange={(event) => setLogLevel(event.target.value)}
                aria-label={t('health.logLevel')}
              >
                <option value="all">{t('health.logAll')}</option>
                <option value="warn">{t('health.logWarn')}</option>
                <option value="error">{t('health.logError')}</option>
                <option value="info">{t('health.logInfo')}</option>
              </select>
              <button
                type="button"
                className="btn h-7 text-[11px]"
                onClick={() => loadLogs()}
                disabled={logBusy}
              >
                {t('health.refresh')}
              </button>
            </div>
          }
        >
          {logs.length === 0 && <p className="muted text-[12px]">{t('health.logEmpty')}</p>}
          <div className="max-h-[420px] space-y-1 overflow-auto font-mono text-[11px]">
            {logs.map((line, index) => (
              <div key={index} className="flex gap-2">
                <span
                  className="w-12 shrink-0 font-semibold"
                  style={{ color: LEVEL_COLOR[line.level] ?? 'var(--muted)' }}
                >
                  {line.level}
                </span>
                <span className="muted shrink-0">{String(line.at).slice(11, 19)}</span>
                <span className="min-w-0 break-words">{line.text}</span>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}
