import { useState } from 'react';
import { api } from '../api.js';
import { Section } from './ui.jsx';

export default function Health({ t, notify }) {
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);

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

  return (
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
  );
}
