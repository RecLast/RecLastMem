import { useEffect, useState } from 'react';
import { api, currentToken } from '../api.js';
import { CodeBlock, CopyButton, Section } from './ui.jsx';

const TOOLS = [
  ['memory_index', 'connect.tools.index'],
  ['memory_list', 'connect.tools.list'],
  ['memory_read', 'connect.tools.read'],
  ['memory_search', 'connect.tools.search'],
  ['memory_log', 'connect.tools.log'],
  ['memory_inbox_pending', 'connect.tools.pending'],
  ['memory_read_batch', 'connect.tools.batch'],
  ['memory_propose', 'connect.tools.propose'],
  ['project_scan', 'connect.tools.scan'],
  ['graph_summary', 'connect.tools.graph'],
];

function ClientCard({
  t,
  id,
  title,
  pathLabel,
  code,
  codeTitle,
  clientKey,
  clients,
  onFolder,
}) {
  const used = clients.find((entry) => entry.name?.toLowerCase() === clientKey);
  return (
    <Section title={title} description={t(`connect.clients.${id}`)}>
      <div className="space-y-3">
        <div
          className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="min-w-0 flex-1">
            <div className="field-label">{t('connect.where')}</div>
            <code className="muted block truncate font-mono text-[11.5px]">{pathLabel}</code>
          </div>
          <button type="button" className="btn" onClick={() => onFolder(id)}>
            {t('connect.openFolder')}
          </button>
        </div>

        <CodeBlock code={code} title={codeTitle} label={t('common.copy')} copiedLabel={t('common.copied')} />

        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
            <div className="field-label mb-1">{t('connect.verify')}</div>
            <p className="muted text-[11.5px]">{t('connect.testHint')}</p>
          </div>
          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
            <div className="field-label mb-1">{t('connect.troubleshoot')}</div>
            <ul className="muted space-y-0.5 text-[11.5px]">
              <li>• {t('connect.t1')}</li>
              <li>• {t('connect.t2')}</li>
              <li>• {t('connect.t3')}</li>
            </ul>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
          <span className="badge">
            <span className="dot" style={{ background: used ? 'var(--ok)' : 'var(--border-strong)' }} />
            {used ? `${t('connect.lastUsed')}: ${new Date(used.lastSeen).toLocaleString()}` : t('connect.neverUsed')}
          </span>
          {used?.lastTool && <span className="muted font-mono">{used.lastTool}</span>}
        </div>
      </div>
    </Section>
  );
}

export default function Connect({ t, notify, config, online }) {
  const port = config?.port ?? 47831;
  const endpoint = `http://127.0.0.1:${port}/mcp`;
  const token = currentToken();
  const [clients, setClients] = useState([]);
  const [test, setTest] = useState(null);
  const [busy, setBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);

  useEffect(() => {
    api
      .clients()
      .then((data) => setClients(data.clients ?? []))
      .catch(() => setClients([]));
  }, []);

  async function openFolder(client) {
    try {
      const result = await api.openClientFolder(client);
      if (result.error) {
        notify(result.message, 'error');
      }
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function runTest() {
    setBusy(true);
    try {
      setTest(await api.testMcp());
    } catch (error) {
      setTest({ ok: false, error: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function restart() {
    setRestarting(true);
    try {
      await api.restart();
      notify(t('connect.restarting'), 'info');
      setTimeout(() => window.location.reload(), 4500);
    } catch (error) {
      notify(error.message, 'error');
      setRestarting(false);
    }
  }

  const openCodeJson = `{
  "mcp": {
    "servers": {
      "reclastmem": {
        "type": "remote",
        "url": "${endpoint}",
        "headers": { "Authorization": "Bearer ${token}" },
        "oauth": false,
        "protocol": "legacy"
      }
    }
  }
}`;

  return (
    <div className="space-y-4">
      <div className="card">
        <Section
          title={t('connect.title')}
          description={t('connect.intro')}
          actions={
            <span className="badge">
              <span className="dot" style={{ background: online ? 'var(--ok)' : 'var(--danger)' }} />
              {online ? t('app.serviceOnline') : t('app.serviceOffline')}
            </span>
          }
        >
          <div className="space-y-3">
            <div>
              <div className="field-label mb-1.5">{t('connect.endpoint')}</div>
              <div
                className="flex items-center gap-2 rounded-lg border px-3 py-2"
                style={{ borderColor: 'var(--border-strong)', background: 'var(--panel-2)' }}
              >
                <code className="flex-1 truncate font-mono text-[12.5px]">{endpoint}</code>
                <CopyButton value={endpoint} label={t('common.copy')} copiedLabel={t('common.copied')} />
              </div>
            </div>

            <div>
              <div className="field-label mb-1.5">{t('connect.token')}</div>
              <div
                className="flex items-center gap-2 rounded-lg border px-3 py-2"
                style={{ borderColor: 'var(--border-strong)', background: 'var(--panel-2)' }}
              >
                <code className="flex-1 truncate font-mono text-[12.5px]">{token}</code>
                <CopyButton value={token} label={t('common.copy')} copiedLabel={t('common.copied')} />
              </div>
              <p className="field-hint mt-1.5">{t('connect.tokenHint')}</p>
            </div>

            <ol className="muted space-y-1 text-[12px]">
              <li>
                {t('connect.step')} 1 — {t('connect.step1')}
              </li>
              <li>
                {t('connect.step')} 2 — {t('connect.step2')}
              </li>
              <li>
                {t('connect.step')} 3 — {t('connect.step3')}
              </li>
            </ol>

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-primary" onClick={runTest} disabled={busy}>
                {busy ? t('common.loading') : t('connect.test')}
              </button>
              {!online && (
                <button type="button" className="btn" onClick={restart} disabled={restarting}>
                  {restarting ? t('connect.restarting') : t('connect.restart')}
                </button>
              )}
              {test && (
                <span
                  className="text-[12px]"
                  style={{ color: test.ok ? 'var(--ok)' : 'var(--danger)' }}
                >
                  {test.ok
                    ? t('connect.testOk', { tools: test.tools.length, ms: test.ms })
                    : `${t('connect.testFail')}: ${test.error}`}
                </span>
              )}
            </div>

            {!online && (
              <p className="text-[12px]" style={{ color: 'var(--warn)' }}>
                {t('connect.offline')}
              </p>
            )}

            <p className="field-hint">{t('connect.copyWarning')}</p>
          </div>
        </Section>
      </div>

      <div className="card divide-y" style={{ borderColor: 'var(--border)' }}>
        <ClientCard
          t={t}
          id="opencode"
          title="OpenCode"
          clientKey="opencode"
          clients={clients}
          onFolder={openFolder}
          pathLabel="%USERPROFILE%\.config\opencode\opencode.jsonc"
          codeTitle="opencode.jsonc"
          code={openCodeJson}
        />

        <ClientCard
          t={t}
          id="cursor"
          title="Cursor"
          clientKey="cursor"
          clients={clients}
          onFolder={openFolder}
          pathLabel="%USERPROFILE%\.cursor\mcp.json"
          codeTitle="mcp.json"
          code={`{
  "mcpServers": {
    "reclastmem": {
      "url": "${endpoint}",
      "headers": { "Authorization": "Bearer ${token}" }
    }
  }
}`}
        />

        <ClientCard
          t={t}
          id="antigravity"
          title="Antigravity"
          clientKey="antigravity"
          clients={clients}
          onFolder={openFolder}
          pathLabel="%USERPROFILE%\.gemini\config\mcp_config.json"
          codeTitle="mcp_config.json"
          code={`{
  "mcpServers": {
    "reclastmem": {
      "serverUrl": "${endpoint}",
      "headers": { "Authorization": "Bearer ${token}" }
    }
  }
}`}
        />

        <ClientCard
          t={t}
          id="codex"
          title="Codex"
          clientKey="codex"
          clients={clients}
          onFolder={openFolder}
          pathLabel="%USERPROFILE%\.codex\config.toml"
          codeTitle="config.toml"
          code={`[mcp_servers.reclastmem]
url = "${endpoint}"
http_headers = { Authorization = "Bearer ${token}" }
startup_timeout_sec = 10
tool_timeout_sec = 60`}
        />

        <ClientCard
          t={t}
          id="claude"
          title="Claude Code"
          clientKey="claude"
          clients={clients}
          onFolder={openFolder}
          pathLabel="%USERPROFILE%\.claude\mcp.json"
          codeTitle="CLI"
          code={`claude mcp add --transport http reclastmem ${endpoint} --header "Authorization: Bearer ${token}"`}
        />

        <Section title={t('connect.toolsTitle')}>
          <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {TOOLS.map(([name, key]) => (
              <div key={name} className="flex items-baseline gap-2 text-[12px]">
                <code className="font-mono text-[11.5px]" style={{ color: 'var(--accent)' }}>
                  {name}
                </code>
                <span className="muted truncate">{t(key)}</span>
              </div>
            ))}
          </div>
        </Section>

        <Section title={t('connect.faqTitle')}>
          <div className="space-y-2 text-[12px]">
            {['1', '2', '3'].map((index) => (
              <div key={index}>
                <p className="font-medium">{t(`connect.q${index}`)}</p>
                <p className="muted">{t(`connect.a${index}`)}</p>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}
