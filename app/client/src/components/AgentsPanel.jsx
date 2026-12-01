import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

/** Agent detection, sign-in flags and the distillation order (plan 12.3). */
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
    return Object.keys(current.signedIn).filter(
      (key) => current.signedIn[key] === true && installed.get(key)?.installed === true,
    );
  }

  async function toggleSignedIn(agent) {
    setBusy(true);
    try {
      await api.setAgentSignedIn(agent.key, !data.signedIn[agent.key]);
      await load();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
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

  async function setDefault(key) {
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
      if (result.started) {
        notify(t('agents.loginStarted'), 'ok');
      } else if (result.docs) {
        // No CLI login: open the vendor's sign-in page in the browser.
        window.open(result.docs, '_blank', 'noreferrer');
        notify(t('agents.loginBrowser'), 'info');
      } else if (result.command) {
        notify(`${t('agents.loginManual')}: ${result.command}`, 'info');
      }
    } catch (error) {
      notify(error.message, 'error');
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
        <button type="button" className="btn btn-ghost ml-auto h-7 text-[11px]" onClick={() => load()} disabled={busy}>
          {t('agents.rescan')}
        </button>
      </div>

      <div className="space-y-2">
        {rows.map((agent) => {
          const signedIn = data?.signedIn?.[agent.key] === true;
          const orderIndex = orderedKeys.indexOf(agent.key);
          const connected = clients.some((client) =>
            String(client.name ?? client.key ?? '')
              .toLowerCase()
              .includes(agent.key),
          );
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
                  {agent.headless ? '' : ` · ${t('agents.manualOnly')}`}
                </div>
              </div>

              <label className="check shrink-0 text-[11px]">
                <input
                  type="checkbox"
                  checked={signedIn}
                  disabled={!agent.installed || busy}
                  onChange={() => toggleSignedIn(agent)}
                />
                {t('agents.signedIn')}
              </label>

              <button
                type="button"
                className="btn btn-ghost h-6 shrink-0 text-[10.5px]"
                onClick={() => login(agent)}
              >
                {t('agents.login')}
              </button>

              {connected && (
                <span className="chip shrink-0" style={{ color: 'var(--ok)' }}>
                  {t('agents.mcpConnected')}
                </span>
              )}

              <div className="ml-auto flex items-center gap-1">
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
                <button
                  type="button"
                  className={`btn h-6 text-[10.5px] ${data?.defaultKey === agent.key ? 'btn-primary' : 'btn-ghost'}`}
                  disabled={orderIndex === -1 || busy}
                  onClick={() => setDefault(agent.key)}
                >
                  {t('agents.makeDefault')}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <p className="field-hint">{t('agents.orderHint')}</p>
      <p className="field-hint">{t('agents.headlessHint')}</p>
    </div>
  );
}
