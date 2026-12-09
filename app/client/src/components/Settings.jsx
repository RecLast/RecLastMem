import { useEffect, useState } from 'react';
import { api, currentToken, updateToken } from '../api.js';
import { DepartmentsSection, ProjectsSection } from './Manage.jsx';
import Transfer from './Transfer.jsx';
import { Field, Section, Switch, confirmAction } from './ui.jsx';
import GithubPanel from './GithubPanel.jsx';
import AgentsPanel from './AgentsPanel.jsx';

// Display order only: stored values stay the same, so existing settings keep working.

const TABS = ['general', 'memory', 'routines', 'agents', 'notifications', 'updates', 'advanced'];

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

function LockBadge({ open, label, title }) {
  return (
    <span
      className="chip inline-flex items-center gap-1"
      title={title}
      style={{ color: open ? 'var(--ok)' : 'var(--warn)' }}
    >
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="5" y="11" width="14" height="10" rx="2" />
        {open ? <path d="M8 11V7a4 4 0 0 1 7.5-2" strokeLinecap="round" /> : <path d="M8 11V7a4 4 0 0 1 8 0v4" strokeLinecap="round" />}
      </svg>
      {label}
    </span>
  );
}

export default function Settings({
  t,
  settings,
  machineConfig,
  memoryRoot,
  notify,
  onSaved,
  onTheme,
  onLanguage,
  onOpenHelp,
  initialTab = 'general',
}) {
  const [draft, setDraft] = useState(settings);
  const [machine, setMachine] = useState(machineConfig);
  const [secrets, setSecrets] = useState([]);
  const [secretName, setSecretName] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [memoryPath, setMemoryPath] = useState(memoryRoot ?? '');
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateError, setUpdateError] = useState('');
  const [restartNeeded, setRestartNeeded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tokenVisible, setTokenVisible] = useState(false);
  const [tab, setTab] = useState(initialTab);
  const [agentReady, setAgentReady] = useState(null);
  const [githubReady, setGithubReady] = useState(null);
  const [load, setLoad] = useState(null);

  useEffect(() => setDraft(settings), [settings]);
  useEffect(() => setMachine(machineConfig), [machineConfig]);
  useEffect(() => setMemoryPath(memoryRoot ?? ''), [memoryRoot]);
  useEffect(() => setTab(initialTab), [initialTab]);

  useEffect(() => {
    api
      .secrets()
      .then((data) => setSecrets(data.names ?? []))
      .catch(() => setSecrets([]));
  }, []);

  // Scheduled distillation needs at least one signed-in, installed agent.
  useEffect(() => {
    api
      .agents()
      .then((data) => setAgentReady((data.ordered ?? []).length > 0))
      .catch(() => setAgentReady(false));
  }, []);

  useEffect(() => {
    api
      .memoryLoad()
      .then(setLoad)
      .catch(() => setLoad(null));
  }, []);

  useEffect(() => {
    api
      .githubStatus()
      .then((data) => setGithubReady(data.connected === true))
      .catch(() => setGithubReady(false));
  }, []);

  // Signing an agent in happens on another tab; recheck when Routines opens so
  // the ticks unlock without a reload.
  useEffect(() => {
    if (tab !== 'routines') {
      return;
    }
    api
      .agents()
      .then((data) => setAgentReady((data.ordered ?? []).length > 0))
      .catch(() => setAgentReady(false));
    api
      .githubStatus()
      .then((data) => setGithubReady(data.connected === true))
      .catch(() => setGithubReady(false));
  }, [tab]);

  // The dashboard already checks once; reuse the six-hour cache when the tab
  // opens and only hit GitHub again when the user presses Check now.
  useEffect(() => {
    if (tab !== 'updates') {
      return undefined;
    }
    let alive = true;
    setUpdateError('');
    api
      .updateCheck()
      .then((data) => {
        if (alive) {
          setUpdateInfo(data);
        }
      })
      .catch((error) => {
        if (alive) {
          setUpdateError(error.message);
        }
      });
    return () => {
      alive = false;
    };
  }, [tab]);
  useEffect(() => {
    if (!draft?.routines) {
      return;
    }
    const dailyLocked = agentReady === false;
    const weeklyLocked =
      agentReady === false || githubReady === false || !draft.git?.memoryRepo;
    const dailyOn = draft.routines.daily?.enabled === true;
    const weeklyOn = draft.routines.weekly?.enabled === true;
    if (!(dailyLocked && dailyOn) && !(weeklyLocked && weeklyOn)) {
      return;
    }
    const next = {
      ...draft,
      routines: {
        ...draft.routines,
        daily: { ...(draft.routines.daily ?? {}), enabled: dailyLocked ? false : dailyOn },
        weekly: { ...(draft.routines.weekly ?? {}), enabled: weeklyLocked ? false : weeklyOn },
      },
    };
    setDraft(next);
    api
      .saveSettings(next)
      .then(() => onSaved?.(next))
      .catch(() => {});
  }, [agentReady, githubReady]);

  const patch = (section, value) =>
    setDraft((current) => ({ ...current, [section]: { ...(current[section] ?? {}), ...value } }));

  function patchWeekly(value) {
    setDraft((current) => {
      const weekly = { ...(current.routines?.weekly ?? {}), ...value };
      return {
        ...current,
        routines: { ...(current.routines ?? {}), weekly },
        git: { ...(current.git ?? {}), autoPushWeekly: weekly.enabled === true },
      };
    });
  }

  async function backupNow() {
    setBusy(true);
    try {
      await api.gitCommit(t('github.firstBackupMessage'));
      const result = await api.gitPush();
      if (result?.pushed === false && result?.reason === 'up-to-date') {
        notify(t('github.backupUpToDate'), 'info');
      } else if (result?.error) {
        notify(result.error, 'error');
      } else {
        notify(t('github.backupDone'), 'ok');
      }
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    try {
      await api.saveSettings(draft);
      // Language and theme belong to settings.json only (single source).
      const machineResult = await api.saveMachineConfig({ startOnLogin: machine.startOnLogin });
      if (machine.startOnLogin === true && machineResult?.startup?.applied === false) {
        notify(t('settings.startOnLoginFailed'), 'warn');
      }
      onLanguage?.(draft.general?.language ?? 'en');
      onTheme?.(draft.general?.theme ?? 'dark');
      onSaved?.(draft);
      notify(t('common.saved'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveSecret() {
    if (!secretName || !secretValue) {
      return;
    }
    setBusy(true);
    try {
      await api.saveSecret(secretName, secretValue);
      setSecretValue('');
      setSecrets((await api.secrets()).names ?? []);
      notify(t('common.saved'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function removeSecret(name) {
    try {
      await api.deleteSecret(name);
      setSecrets((await api.secrets()).names ?? []);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function relocate(mode) {
    setBusy(true);
    try {
      const result = await api.relocate(memoryPath, mode);
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      setRestartNeeded(true);
      notify(result.warning ?? t('settings.restartRequired'), result.warning ? 'warn' : 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function rotate() {
    if (!(await confirmAction(t('security.confirm')))) {
      return;
    }
    setBusy(true);
    try {
      const result = await api.rotateToken();
      updateToken(result.token);
      notify(t('security.rotated'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function restart() {
    setBusy(true);
    try {
      await api.restart();
      notify(t('settings.restarting'), 'info');
      setTimeout(() => window.location.reload(), 4500);
    } catch (error) {
      notify(error.message, 'error');
      setBusy(false);
    }
  }

  async function reset(mode) {
    setBusy(true);
    try {
      const result = await api.reset(mode, confirmText, false);
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      setConfirmText('');
      if (mode === 'full') {
        // Full reset replaces settings and every working list; restart so the
        // scheduler and cached settings cannot keep old values.
        try {
          await api.restart();
        } catch {
          // The reload below still shows the reset files.
        }
        notify(t('settings.restarting'), 'info');
        window.setTimeout(() => window.location.reload(), 4500);
      } else {
        notify(`${t('settings.reset')}: ${result.reset}`, 'ok');
        window.setTimeout(() => window.location.reload(), 600);
      }
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function checkUpdate() {
    setUpdateBusy(true);
    setUpdateError('');
    try {
      setUpdateInfo(await api.updateCheck(true));
    } catch (error) {
      setUpdateError(error.message);
    } finally {
      setUpdateBusy(false);
    }
  }

  async function installUpdate() {
    if (!updateInfo?.latest) {
      return;
    }
    if (!(await confirmAction(t('settings.updateConfirm', { version: updateInfo.latest })))) {
      return;
    }
    setUpdateBusy(true);
    setUpdateError('');
    try {
      const result = await api.updateInstall();
      if (result.error) {
        setUpdateError(result.message);
        notify(result.message, 'error');
      } else {
        notify(t('settings.updateStarted'), 'ok');
      }
    } catch (error) {
      setUpdateError(error.message);
    } finally {
      setUpdateBusy(false);
    }
  }

  const routines = draft.routines ?? {};
  const weeklyUnlocked = githubReady === true && Boolean(draft.git?.memoryRepo);
  const notifications = draft.notifications ?? {};
  const quiet = notifications.quietHours ?? {};

  const patchNotifications = (value) =>
    setDraft({ ...draft, notifications: { ...notifications, ...value } });
  const patchQuiet = (value) =>
    patchNotifications({ quietHours: { ...quiet, ...value } });

  return (
    <div className="card">
      <div
        className="flex items-center gap-3 border-b px-5 py-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <h2 className="text-[14px] font-semibold">{t('nav.settings')}</h2>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </div>

      <div
        className="flex gap-1 overflow-x-auto border-b px-3 py-2"
        style={{ borderColor: 'var(--border)' }}
        role="tablist"
      >
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`btn h-7 shrink-0 text-[11.5px] ${tab === key ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setTab(key)}
          >
            {t(`settings.tabs.${key}`)}
          </button>
        ))}
      </div>

      <div hidden={tab !== 'general'}>
      <Section title={t('settings.general')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('settings.language')}>
            <select
              className="select"
              value={draft.general?.language ?? 'en'}
              onChange={(event) => patch('general', { language: event.target.value })}
            >
              <option value="en">English</option>
              <option value="tr">Türkçe</option>
            </select>
          </Field>
          <Field label={t('settings.theme')}>
            <select
              className="select"
              value={draft.general?.theme ?? 'dark'}
              onChange={(event) => patch('general', { theme: event.target.value })}
            >
              <option value="dark">{t('settings.dark')}</option>
              <option value="light">{t('settings.light')}</option>
            </select>
          </Field>
          <Field label={t('settings.alerts')}>
            <select
              className="select"
              value={draft.general?.alerts ?? 'popup'}
              onChange={(event) => patch('general', { alerts: event.target.value })}
            >
              <option value="popup">{t('settings.alertsPopup')}</option>
              <option value="toast">{t('settings.alertsToast')}</option>
            </select>
          </Field>
          <Field label={t('settings.autoApply')}>
            <select
              className="select"
              value={draft.distill?.autoApply ?? 'conflicts-only'}
              onChange={(event) => patch('distill', { autoApply: event.target.value })}
            >
              <option value="conflicts-only">{t('settings.conflictsOnly')}</option>
              <option value="ask-all">{t('settings.askAll')}</option>
            </select>
          </Field>
          <label className="check">
            <input
              type="checkbox"
              checked={Boolean(machine.startOnLogin)}
              onChange={(event) => setMachine({ ...machine, startOnLogin: event.target.checked })}
            />
            {t('settings.startOnLogin')}
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.obsidian?.enabled === true}
              onChange={(event) => patch('obsidian', { enabled: event.target.checked })}
            />
            {t('settings.obsidian')}
          </label>
        </div>
        <p className="field-hint mt-2">{t('settings.obsidianHint')}</p>
      </Section>
      </div>

      <div hidden={tab !== 'notifications'}>
      <Section title={t('notifications.settingsTitle')} description={t('notifications.settingsHint')}>
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {['enabled', 'routines', 'tasks', 'overdue', 'sound', 'uiToast', 'trayBalloon'].map((key) => (
              <div
                key={key}
                className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                style={{ borderColor: 'var(--border)' }}
              >
                <span className="text-[12px]">{t(`notifications.${key}`)}</span>
                <Switch
                  checked={notifications[key] !== false}
                  onChange={(value) => patchNotifications({ [key]: value })}
                  label={t(`notifications.${key}`)}
                />
              </div>
            ))}
            {['h24', 'h12', 'm30'].map((key) => (
              <div
                key={key}
                className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                style={{ borderColor: 'var(--border)' }}
              >
                <span className="text-[12px]">{t(`notifications.reminder${key.slice(1)}`)}</span>
                <Switch
                  checked={notifications.reminderTypes?.[key] !== false}
                  onChange={(value) =>
                    patchNotifications({
                      reminderTypes: {
                        ...(notifications.reminderTypes ?? {}),
                        [key]: value,
                      },
                    })
                  }
                  label={t(`notifications.reminder${key.slice(1)}`)}
                />
              </div>
            ))}
          </div>
          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
            <div className="flex items-center gap-2">
              <span className="text-[12px]">{t('notifications.quietHours')}</span>
              <span className="ml-auto" />
              <Switch
                checked={quiet.enabled === true}
                onChange={(value) => patchQuiet({ enabled: value })}
                label={t('notifications.quietHours')}
              />
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <Field label={t('notifications.from')}>
                <input
                  className="input"
                  type="time"
                  value={quiet.from ?? '23:00'}
                  onChange={(event) => patchQuiet({ from: event.target.value })}
                />
              </Field>
              <Field label={t('notifications.to')}>
                <input
                  className="input"
                  type="time"
                  value={quiet.to ?? '08:00'}
                  onChange={(event) => patchQuiet({ to: event.target.value })}
                />
              </Field>
            </div>
          </div>
        </div>
      </Section>
      </div>

      <div hidden={tab !== 'memory'}>
      <Section title={t('settings.memoryLocation')} description={t('settings.memoryLocationHint')}>
        <div className="flex flex-col gap-3">
          <input
            className="input font-mono text-[12px]"
            value={memoryPath}
            onChange={(event) => setMemoryPath(event.target.value)}
            spellCheck={false}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn" onClick={() => relocate('adopt')} disabled={busy}>
              {t('settings.adopt')}
            </button>
            <button type="button" className="btn" onClick={() => relocate('move')} disabled={busy}>
              {t('settings.move')}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => api.openFolder('memory')}>
              {t('settings.openFolder')}
            </button>
            {draft.obsidian?.enabled && (
              <button type="button" className="btn btn-ghost" onClick={() => api.openFolder('obsidian')}>
                {t('dashboard.openObsidian')}
              </button>
            )}
          </div>

          {restartNeeded && (
            <div
              className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-[12px]"
              style={{ borderColor: 'var(--warn)', background: 'color-mix(in srgb, var(--warn) 8%, transparent)' }}
            >
              <span>{t('settings.restartRequired')}</span>
              <button type="button" className="btn ml-auto" onClick={restart} disabled={busy}>
                {t('settings.restart')}
              </button>
            </div>
          )}
        </div>
      </Section>
      </div>

      <div hidden={tab !== 'routines'}>
      <Section title={t('settings.routines')}>
        {agentReady !== true && (
          <p className="field-hint mb-3">{t('settings.agentRequired')}</p>
        )}
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="check">
                <input
                  type="checkbox"
                  checked={agentReady === true && routines.daily?.enabled === true}
                  disabled={agentReady !== true}
                  title={agentReady !== true ? t('settings.agentRequired') : undefined}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      routines: { ...routines, daily: { ...(routines.daily ?? {}), enabled: event.target.checked } },
                    })
                  }
                />
                {t('settings.routineDaily.title')}
              </label>
              <LockBadge
                open={agentReady === true}
                label={
                  agentReady === true
                    ? t('settings.routineUnlocked')
                    : t('settings.routineLockAgent')
                }
                title={
                  agentReady === true
                    ? t('settings.routineUnlockedHint')
                    : t('settings.agentRequired')
                }
              />
            </div>
            <p className="field-hint">{t('settings.routineDaily.body')}</p>
            <Field label={t('settings.time')}>
              <input
                className="input"
                type="time"
                value={routines.daily?.time ?? '03:00'}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    routines: { ...routines, daily: { ...(routines.daily ?? {}), time: event.target.value } },
                  })
                }
              />
            </Field>
          </div>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="check">
                <input
                  type="checkbox"
                  checked={weeklyUnlocked && routines.weekly?.enabled === true}
                  disabled={!weeklyUnlocked || busy}
                  title={!weeklyUnlocked ? t('github.weeklyLocked') : undefined}
                  onChange={(event) => patchWeekly({ enabled: event.target.checked })}
                />
                {t('settings.routineWeekly.title')}
              </label>
              <LockBadge
                open={weeklyUnlocked}
                label={
                  weeklyUnlocked
                    ? t('settings.routineUnlocked')
                    : t('settings.routineLockGithub')
                }
                title={
                  weeklyUnlocked
                    ? t('settings.routineUnlockedHint')
                    : t('github.weeklyLocked')
                }
              />
            </div>
            <p className="field-hint">
              {weeklyUnlocked ? t('settings.routineWeekly.body') : t('github.weeklyLocked')}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('settings.day')}>
                <select
                  className="select"
                  value={routines.weekly?.day ?? 'sunday'}
                  disabled={!weeklyUnlocked || busy}
                  onChange={(event) => patchWeekly({ day: event.target.value })}
                >
                  {DAYS.map((day) => (
                    <option key={day} value={day}>
                      {t(`settings.days.${day}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('settings.time')}>
                <input
                  className="input"
                  type="time"
                  value={routines.weekly?.time ?? '04:00'}
                  disabled={!weeklyUnlocked || busy}
                  onChange={(event) => patchWeekly({ time: event.target.value })}
                />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn"
                onClick={backupNow}
                disabled={!weeklyUnlocked || busy}
              >
                {t('github.backupNow')}
              </button>
              <span className="field-hint">{t('github.backupNowHint')}</span>
            </div>
          </div>
        </div>
      </Section>
      </div>

      <div hidden={tab !== 'memory'}>
      <Section title={t('settings.sessionLoad')} description={t('settings.sessionLoadHint')}>
        {load ? (
          <p className="text-[12px]">
            ≈ <strong>{load.sessionTokens}</strong> {t('settings.tokens')} · INDEX {load.indexTokens} ·{' '}
            {t('settings.rules')} {load.rulesTokens} · {load.cards.length} {t('settings.cards')}
          </p>
        ) : (
          <p className="field-hint">—</p>
        )}
      </Section>
      <DepartmentsSection t={t} notify={notify} />

      <ProjectsSection
        t={t}
        notify={notify}
        settings={draft}
        onSaveSettings={async (next) => {
          setDraft(next);
          await api.saveSettings(next);
          onSaved?.(next);
        }}
      />
      </div>

      <div hidden={tab !== 'routines'}>
      <Section title={t('settings.github')} description={t('settings.neverShown')}>
        <div className="space-y-4">
          <GithubPanel
            t={t}
            notify={notify}
            git={draft.git ?? {}}
            memoryRoot={memoryRoot}
            onGitSave={async (value) => {
              const next = { ...draft, git: { ...(draft.git ?? {}), ...value } };
              setDraft(next);
              await api.saveSettings(next);
              onSaved?.(next);
            }}
            onHelp={onOpenHelp}
          />
        </div>
      </Section>
      </div>

      <div hidden={tab !== 'memory'}>
      <Transfer t={t} notify={notify} />
      </div>

      <div hidden={tab !== 'agents'}>
      <Section title={t('settings.agents')} description={t('settings.agentsHint')}>
        <AgentsPanel t={t} notify={notify} />
      </Section>
      </div>

      <div hidden={tab !== 'updates'}>
      <Section title={t('settings.updateTitle')} description={t('settings.updateHint')}>
        <div className="max-w-2xl space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
              <div className="muted text-[10.5px] uppercase tracking-wide">
                {t('settings.updateCurrent')}
              </div>
              <div className="mt-1 text-[18px] font-semibold">
                {updateInfo?.current ?? '—'}
              </div>
            </div>
            <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
              <div className="muted text-[10.5px] uppercase tracking-wide">
                {t('settings.updateLatest')}
              </div>
              <div className="mt-1 text-[18px] font-semibold">
                {updateInfo?.latest ?? '—'}
              </div>
            </div>
          </div>

          {updateError && (
            <p className="text-[11.5px]" style={{ color: 'var(--danger)' }}>{updateError}</p>
          )}

          {updateInfo?.updateAvailable ? (
            <div
              className="space-y-2 rounded-lg border p-3"
              style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)' }}
            >
              <p className="text-[12px] font-medium">
                {t('settings.updateAvailable', { latest: updateInfo.latest })}
              </p>
              {updateInfo.notes && (
                <pre
                  className="max-h-44 overflow-auto whitespace-pre-wrap rounded border p-2 text-[11px]"
                  style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}
                >
                  {updateInfo.notes}
                </pre>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {updateInfo.canInstall ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={installUpdate}
                    disabled={updateBusy}
                  >
                    {updateBusy ? t('settings.updateDownloading') : t('settings.updateInstall')}
                  </button>
                ) : (
                  <p className="field-hint">{t('settings.updateSourceOnly')}</p>
                )}
                {updateInfo.url && (
                  <a
                    className="btn btn-ghost"
                    href={updateInfo.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('settings.updateRelease')}
                  </a>
                )}
              </div>
            </div>
          ) : (
            <p className="field-hint">
              {updateInfo?.enabled === false
                ? t('settings.updateDisabled')
                : updateInfo?.latest
                  ? t('settings.updateUpToDate')
                  : t('settings.updateNoRelease')}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn" onClick={checkUpdate} disabled={updateBusy}>
              {updateBusy ? t('settings.updateChecking') : t('settings.updateCheck')}
            </button>
            {updateInfo?.checkedAt && (
              <span className="field-hint">
                {t('settings.updateChecked', {
                  time: new Date(updateInfo.checkedAt).toLocaleString(),
                })}
              </span>
            )}
          </div>
        </div>
      </Section>
      </div>

      <div hidden={tab !== 'advanced'}>
      <Section title={t('settings.storedSecrets')} description={t('settings.secretsHint')}>
        <p className="field-hint mb-2">{t('settings.secretsGithubHint')}</p>
        <div className="space-y-2">
          {secrets.length === 0 && <p className="field-hint">—</p>}
          {secrets.map((name) => (
            <div key={name} className="flex items-center gap-3 text-[12px]">
              <code className="font-mono">{name}</code>
              <span className="muted">••••••••</span>
              <button type="button" className="btn btn-ghost ml-auto" onClick={() => removeSecret(name)}>
                {t('common.delete')}
              </button>
            </div>
          ))}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1.6fr_auto]">
          <input
            className="input"
            placeholder={t('settings.secretName')}
            value={secretName}
            onChange={(event) => setSecretName(event.target.value)}
          />
          <input
            className="input"
            type="password"
            placeholder={t('settings.secretValue')}
            value={secretValue}
            onChange={(event) => setSecretValue(event.target.value)}
          />
          <button type="button" className="btn" onClick={saveSecret} disabled={busy}>
            {t('common.save')}
          </button>
        </div>
      </Section>

      <Section title={t('security.title')} description={t('security.hint')}>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border px-3 py-2 font-mono text-[12px]"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--panel-2)' }}
            >
              {tokenVisible ? currentToken() : '•'.repeat(24)}
            </code>
            <button type="button" className="btn" onClick={() => setTokenVisible((value) => !value)}>
              {tokenVisible ? t('security.hide') : t('security.show')}
            </button>
            <button type="button" className="btn btn-danger" onClick={rotate} disabled={busy}>
              {t('security.rotate')}
            </button>
          </div>
          <p className="field-hint">{t('security.warning')}</p>
        </div>
      </Section>

      <Section title={t('settings.reset')} description={t('settings.resetWarning')}>
        <div className="max-w-3xl space-y-3">
          <p className="field-hint">
            {t('settings.confirmPhrase')}: <code>RESET</code> / <code>RESET ALL</code>
          </p>
          <input
            className="input max-w-md"
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            placeholder="RESET"
          />
          <div className="grid gap-2 md:grid-cols-2">
            <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                className="btn btn-danger w-full"
                onClick={() => reset('system')}
                disabled={busy}
              >
                {t('settings.resetSystem')}
              </button>
              <p className="field-hint mt-2">{t('settings.resetSystemHint')}</p>
            </div>
            <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                className="btn btn-danger w-full"
                onClick={() => reset('full')}
                disabled={busy}
              >
                {t('settings.resetFull')}
              </button>
              <p className="field-hint mt-2">{t('settings.resetFullHint')}</p>
            </div>
          </div>
        </div>
      </Section>
      </div>
    </div>
  );
}
