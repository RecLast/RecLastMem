import { useState } from 'react';
import { api, currentToken } from '../api.js';
import { CodeBlock, CopyButton, Section } from './ui.jsx';

const TOOL_KEYS = [
  ['memory_index', 'connect.tools.index'],
  ['memory_list', 'connect.tools.list'],
  ['memory_read', 'connect.tools.read'],
  ['memory_search', 'connect.tools.search'],
  ['memory_log', 'connect.tools.log'],
  ['memory_inbox_pending', 'connect.tools.pending'],
  ['memory_read_batch', 'connect.tools.batch'],
  ['memory_propose', 'connect.tools.propose'],
  ['graph_summary', 'connect.tools.graph'],
];

export default function Connect({ t, notify, config, online }) {
  const port = config?.port ?? 47831;
  const endpoint = `http://127.0.0.1:${port}/mcp`;
  const token = currentToken();
  const [restarting, setRestarting] = useState(false);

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

  const openCode = `{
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
    <div className="card divide-y" style={{ borderColor: 'var(--border)' }}>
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
            <p className="field-hint mt-1.5">{t('connect.testHint')}</p>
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

          {!online && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[12px]" style={{ color: 'var(--warn)' }}>
                {t('connect.offline')}
              </span>
              <button type="button" className="btn" onClick={restart} disabled={restarting}>
                {restarting ? t('connect.restarting') : t('connect.restart')}
              </button>
            </div>
          )}
        </div>
      </Section>

      <Section title="OpenCode">
        <div className="space-y-3">
          <div>
            <CodeBlock
              title="CLI" code={`opencode mcp add reclastmem --url ${endpoint} --header "Authorization=Bearer ${token}" --global`}
              label={t('common.copy')}
              copiedLabel={t('common.copied')}
            />
          </div>
          <div>
            <CodeBlock title="opencode.jsonc" code={openCode} label={t('common.copy')} copiedLabel={t('common.copied')} />
          </div>
        </div>
      </Section>

      <Section title="Cursor">
        <div className="space-y-3">
          <p className="field-hint">{'%USERPROFILE%\\.cursor\\mcp.json'}</p>
          <CodeBlock
            code={`{
  "mcpServers": {
    "reclastmem": {
      "url": "${endpoint}",
      "headers": { "Authorization": "Bearer ${token}" }
    }
  }
}`}
            label={t('common.copy')}
            copiedLabel={t('common.copied')}
          />
        </div>
      </Section>

      <Section title="Antigravity">
        <div className="space-y-3">
          <p className="field-hint">{'%USERPROFILE%\\.gemini\\config\\mcp_config.json'}</p>
          <CodeBlock
            code={`{
  "mcpServers": {
    "reclastmem": {
      "serverUrl": "${endpoint}",
      "headers": { "Authorization": "Bearer ${token}" }
    }
  }
}`}
            label={t('common.copy')}
            copiedLabel={t('common.copied')}
          />
        </div>
      </Section>

      <Section title="Codex">
        <div className="space-y-3">
          <p className="field-hint">{'%USERPROFILE%\\.codex\\config.toml'}</p>
          <CodeBlock
            code={`[mcp_servers.reclastmem]
url = "${endpoint}"
http_headers = { Authorization = "Bearer ${token}" }
startup_timeout_sec = 10
tool_timeout_sec = 60`}
            label={t('common.copy')}
            copiedLabel={t('common.copied')}
          />
        </div>
      </Section>

      <Section title="Claude Code">
        <CodeBlock
          code={`claude mcp add --transport http reclastmem ${endpoint} --header "Authorization: Bearer ${token}"`}
          label={t('common.copy')}
          copiedLabel={t('common.copied')}
        />
      </Section>

      <Section title={t('connect.toolsTitle')}>
        <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {TOOL_KEYS.map(([name, key]) => (
            <div key={name} className="flex items-baseline gap-2 text-[12px]">
              <code className="font-mono text-[11.5px]" style={{ color: 'var(--accent)' }}>
                {name}
              </code>
              <span className="muted truncate">{t(key)}</span>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
