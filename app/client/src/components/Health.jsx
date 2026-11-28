import { useState } from 'react';
import { api } from '../api.js';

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
    <div className="space-y-4 p-4">
      <button type="button" className="btn btn-primary" onClick={run} disabled={busy}>
        {t('checkup')}
      </button>

      {report && (
        <div className="panel rounded-lg border p-3">
          <div className="muted mb-2 text-xs">
            {report.summary.files} files · {report.summary.errors} errors · {report.summary.warnings} warnings
          </div>
          {report.issues.length === 0 && <p className="text-sm">{t('noIssues')}</p>}
          <ul className="space-y-1 text-xs">
            {report.issues.map((issue, index) => (
              <li key={index} className="flex gap-2">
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
    </div>
  );
}
