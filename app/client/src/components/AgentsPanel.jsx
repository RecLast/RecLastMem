import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

function StatusBadge({ ok, okLabel, badLabel }) {
  return (
    <span className="chip shrink-0" style={{ color: ok ? 'var(--ok)' : 'var(--danger)' }}>
      {ok ? okLabel : badLabel}
    </span>
  );
}

/** Agent detection, real sign-in checks and the distillation order (plan 12.3). */
export default function AgentsPanel({ t, notify }) {
  const [data, setData] = useState(null);
  const [clients, setClients] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [agents, clientList] = await Promise.all([api.agents(), api.clients()]);
      setData(agents);
      setClients(clientList.clients ?? []);
    } catch (error) {
      notify(error.message, 'error');
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  function eligibleKeys(current = data) {
    if (!current) {
      return [];
    }
    const installed = new Map(current.detected.map((agent) => [agent.key, agent]));
    return Object.keys(current.signedIn).filter((key) => {
      const agent = installed.get(key);
      return current.signedIn[key] === true && agent?.installed === true && agent?.headless === true;
    });
  }

  async function move(key, direction) {
    const keys = orderedKeys;
    const index = keys.indexOf(key);
    const target = index + direction;
    if (index === -1 || target < 0 || target >= keys.length) {
      return;
    }
    const next = [...keys];
    [next[index], next[target]] = [next[target], next[index]];
    setBusy(true);
    try {
      await api.saveAgentOrder(next, data.defaultKey);
      await load();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function toggleDefault(key) {
    setBusy(true);
    try {
      await api.saveAgentOrder(orderedKeys, key);
      await load();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function login(agent) {
    try {
      const result = await api.agentLogin(agent.key);
      if (result.error) {
        notify(result.message ?? result.error, 'error');
        return;
      }
      if (result.started) {
        notify(t('agents.loginStarted'), 'ok');
      } else if (result.docs) {
        // No usable CLI: open the vendor's sign-in page in the browser.
        try {
          await api.openUrl(result.docs);
          notify(t('agents.loginBrowser'), 'info');
        } catch {
          notify(`${t('agents.loginManual')}: ${result.docs}`, 'info');
        }
      } else if (result.command) {
        notify(`${t('agents.loginManual')}: ${result.command}`, 'info');
      }
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function verify(agent) {
    setBusy(true);
    try {
      const result = await api.agentVerify(agent.key);
      if (result.error === 'not-installed') {
        notify(t('agents.notInstalledHint'), 'warn');
      } else if (!result.supported) {
        notify(t('agents.verifyUnsupported'), 'info');
      } else if (result.signedIn) {
        notify(t('agents.verifyOk'), 'ok');
      } else {
        notify(t('agents.verifyFailed'), 'warn');
      }
      await load();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const eligible = eligibleKeys();
  const orderedKeys = (data?.order ?? []).filter((key) => eligible.includes(key)).concat(
    eligible.filter((key) => !(data?.order ?? []).includes(key)),
  );
  // Rows follow the order list, so number 1 is visually at the top.
  const rows = [...(data?.detected ?? [])].sort((left, right) => {
    const rank = (key) => {
      const index = orderedKeys.indexOf(key);
      return index === -1 ? 1000 : index;
    };
    return rank(left.key) - rank(right.key);
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <p className="field-hint">{t('agents.hint')}</p>
        <button
          type="button"
          className="btn btn-ghost ml-auto h-7 text-[11px]"
          onClick={() => load()}
          disabled={busy}
        >
          {t('agents.rescan')}
        </button>
      </div>

      <div className="space-y-2">
        {rows.map((agent) => {
          const verified = data?.verified?.[agent.key] === true;
          const signedIn = verified && data?.signedIn?.[agent.key] === true;
          const orderIndex = orderedKeys.indexOf(agent.key);
          const connected = clients.some((client) =>
            String(client.name ?? client.key ?? '')
              .toLowerCase()
              .includes(agent.key),
          );
          const loginMeta = (data?.logins ?? []).find((item) => item.key === agent.key);
          const canVerify = loginMeta?.canVerify === true && agent.installed;
          const agentBadLabel = !agent.installed
            ? t('agents.agentNotInstalled')
            : canVerify
              ? t('agents.agentNotSignedIn')
              : t('agents.agentUnverified');

          return (
            <div
              key={agent.key}
              className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2"
              style={{ borderColor: 'var(--border)' }}
            >
              <span
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold"
                style={{
                  background: orderIndex === -1 ? 'var(--panel)' : 'var(--accent-soft)',
                  color: orderIndex === -1 ? 'var(--muted)' : 'var(--accent)',
                }}
                title={t('agents.order')}
              >
                {orderIndex === -1 ? '-' : orderIndex + 1}
              </span>

              <div className="w-40 min-w-0 shrink-0">
                <div className="truncate text-[12.5px] font-medium">{agent.label}</div>
                <div className="muted truncate text-[10.5px]">
                  {agent.installed
                    ? `${t('agents.installed')}${agent.version ? ` · ${agent.version}` : ''}`
                    : t('agents.notInstalled')}
                  {agent.installed && !agent.headless ? ` · ${t('agents.manualOnly')}` : ''}
                </div>
              </div>

              <StatusBadge
                ok={connected}
                okLabel={t('agents.mcpConnected')}
                badLabel={t('agents.mcpDisconnected')}
              />
              <StatusBadge
                ok={signedIn}
                okLabel={t('agents.agentConnected')}
                badLabel={agentBadLabel}
              />

              <button
                type="button"
                className="btn btn-ghost h-6 shrink-0 text-[10.5px]"
                disabled={busy}
                onClick={() => login(agent)}
              >
                {t('agents.login')}
              </button>

              {canVerify && (
                <button
                  type="button"
                  className="btn btn-ghost h-6 shrink-0 text-[10.5px]"
                  disabled={busy}
                  onClick={() => verify(agent)}
                >
                  {t('agents.verify')}
                </button>
              )}

              <div className="ml-auto flex items-center gap-2">
                <label className="check text-[11px]">
                  <input
                    type="checkbox"
                    checked={data?.defaultKey === agent.key}
                    disabled={orderIndex === -1 || busy}
                    onChange={(event) => {
                      if (event.target.checked) {
                        toggleDefault(agent.key);
                      }
                    }}
                  />
                  {t('agents.makeDefault')}
                </label>
                <button
                  type="button"
                  className="btn btn-ghost h-6 w-6 p-0 text-[11px]"
                  disabled={orderIndex <= 0 || busy}
                  onClick={() => move(agent.key, -1)}
                  aria-label={t('agents.up')}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn btn-ghost h-6 w-6 p-0 text-[11px]"
                  disabled={orderIndex === -1 || orderIndex >= orderedKeys.length - 1 || busy}
                  onClick={() => move(agent.key, 1)}
                  aria-label={t('agents.down')}
                >
                  ↓
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <p className="field-hint">{t('agents.badgeHint')}</p>
      <p className="field-hint">{t('agents.loginHint')}</p>
      <p className="field-hint">{t('agents.orderHint')}</p>
      <p className="field-hint">{t('agents.headlessHint')}</p>
    </div>
  );
}
