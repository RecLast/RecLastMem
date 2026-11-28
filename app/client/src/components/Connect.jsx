import { useState } from 'react';
import { api } from '../api.js';
import { CodeBlock, CopyButton, Section } from './ui.jsx';

const TOOLS = [
  ['memory_index', 'Memory map and project list'],
  ['memory_list', 'List canonical files'],
  ['memory_read', 'Read one memory file'],
  ['memory_search', 'Text search'],
  ['memory_log', 'Append a note to today\'s inbox'],
  ['memory_inbox_pending', 'Pending batches'],
  ['memory_read_batch', 'Read a distillation batch'],
  ['memory_propose', 'Write distillation proposals'],
  ['graph_summary', 'Graphify report for a project'],
];

export default function Connect({ t, notify, config, online }) {
  const port = config?.port ?? 47831;
  const endpoint = `http://127.0.0.1:${port}/mcp`;
  const [restarting, setRestarting] = useState(false);

  async function restart() {
    setRestarting(true);
    try {
      await api.restart();
      notify(t('restarting'), 'info');
      setTimeout(() => window.location.reload(), 4500);
    } catch (error) {
      notify(error.message, 'error');
      setRestarting(false);
    }
  }

  return (
    <div className="card divide-y" style={{ borderColor: 'var(--border)' }}>
      <Section
        title={t('connectTitle')}
        description={t('connectIntro')}
        actions={
          <span className="badge">
            <span
              className="dot"
              style={{ background: online ? 'var(--ok)' : 'var(--danger)' }}
            />
            {online ? t('serviceOnline') : t('serviceOffline')}
          </span>
        }
      >
        <div className="flex flex-col gap-3">
          <div>
            <div className="field-label mb-1.5">{t('endpoint')}</div>
            <div
              className="flex items-center gap-2 rounded-lg border px-3 py-2"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--panel-2)' }}
            >
              <code className="flex-1 truncate font-mono text-[12.5px]">{endpoint}</code>
              <CopyButton value={endpoint} label={t('copy')} copiedLabel={t('copied')} />
            </div>
            {!online && <p className="field-hint mt-2" style={{ color: 'var(--warn)' }}>{t('offlineHint')}</p>}
          </div>

          <ol className="muted space-y-1 text-[12px]">
            <li>{t('step')} 1 — {t('keepServiceRunning')}</li>
            <li>{t('step')} 2 — {t('clientConfig')}</li>
            <li>{t('step')} 3 — {t('testHint')}</li>
          </ol>

          {!online && (
            <button type="button" className="btn self-start" onClick={restart} disabled={restarting}>
              {restarting ? t('restarting') : t('restart')}
            </button>
          )}
        </div>
      </Section>

      <Section title="OpenCode">
        <div className="space-y-3">
          <div>
            <div className="field-label mb-1.5">CLI</div>
            <CodeBlock
              code={`opencode mcp add reclastmem --url ${endpoint} --global`}
              label={t('copy')}
              copiedLabel={t('copied')}
            />
          </div>
          <div>
            <div className="field-label mb-1.5">opencode.jsonc</div>
            <CodeBlock
              code={`{
  "mcp": {
    "servers": {
      "reclastmem": {
        "type": "remote",
        "url": "${endpoint}",
        "oauth": false,
        "protocol": "legacy"
      }
    }
  }
}`}
              label={t('copy')}
              copiedLabel={t('copied')}
            />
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
      "url": "${endpoint}"
    }
  }
}`}
            label={t('copy')}
            copiedLabel={t('copied')}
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
      "serverUrl": "${endpoint}"
    }
  }
}`}
            label={t('copy')}
            copiedLabel={t('copied')}
          />
        </div>
      </Section>

      <Section title="Codex">
        <div className="space-y-3">
          <p className="field-hint">{'%USERPROFILE%\\.codex\\config.toml'}</p>
          <CodeBlock
            code={`[mcp_servers.reclastmem]
url = "${endpoint}"
startup_timeout_sec = 10
tool_timeout_sec = 60`}
            label={t('copy')}
            copiedLabel={t('copied')}
          />
        </div>
      </Section>

      <Section title="Claude Code">
        <CodeBlock
          code={`claude mcp add --transport http reclastmem ${endpoint}`}
          label={t('copy')}
          copiedLabel={t('copied')}
        />
      </Section>

      <Section title={t('toolsTitle')}>
        <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {TOOLS.map(([name, description]) => (
            <div key={name} className="flex items-baseline gap-2 text-[12px]">
              <code className="font-mono text-[11.5px]" style={{ color: 'var(--accent)' }}>
                {name}
              </code>
              <span className="muted truncate">{description}</span>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
