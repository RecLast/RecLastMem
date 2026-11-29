import { useEffect, useState } from 'react';
import { api, currentToken, updateToken } from '../api.js';
import { Field, Section } from './ui.jsx';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const BACKENDS = ['none', 'claude', 'codex', 'gemini', 'opencode'];

export default function Settings({
  t,
  settings,
  machineConfig,
  memoryRoot,
  notify,
  onSaved,
  onTheme,
  onLanguage,
}) {
  const [draft, setDraft] = useState(settings);
  const [machine, setMachine] = useState(machineConfig);
  const [secrets, setSecrets] = useState([]);
  const [secretName, setSecretName] = useState('github.token');
  const [secretValue, setSecretValue] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [memoryPath, setMemoryPath] = useState(memoryRoot ?? '');
  const [restartNeeded, setRestartNeeded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tokenVisible, setTokenVisible] = useState(false);

  useEffect(() => setDraft(settings), [settings]);
  useEffect(() => setMachine(machineConfig), [machineConfig]);
  useEffect(() => setMemoryPath(memoryRoot ?? ''), [memoryRoot]);

  useEffect(() => {
    api
      .secrets()
      .then((data) => setSecrets(data.names ?? []))
      .catch(() => setSecrets([]));
  }, []);

  const patch = (section, value) =>
    setDraft((current) => ({ ...current, [section]: { ...(current[section] ?? {}), ...value } }));

  async function save() {
    setBusy(true);
    try {
      await api.saveSettings(draft);
      await api.saveMachineConfig({
        language: draft.general?.language,
        theme: draft.general?.theme,
        startOnLogin: machine.startOnLogin,
      });
      onLanguage?.(draft.general?.language ?? 'en');
      onTheme?.(draft.general?.theme ?? 'dark');
      onSaved?.(draft);
      notify(t('saved'), 'ok');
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
      notify(t('savedSecret'), 'ok');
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
      notify(result.warning ?? t('restartRequired'), result.warning ? 'warn' : 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function rotate() {
    if (!window.confirm(t('rotateConfirm'))) {
      return;
    }
    setBusy(true);
    try {
      const result = await api.rotateToken();
      updateToken(result.token);
      notify(t('rotated'), 'ok');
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
      notify(t('restarting'), 'info');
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
      } else {
        notify(`${t('reset')}: ${result.reset}`, 'ok');
        setConfirmText('');
      }
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  function updateProject(index, value) {
    setDraft((current) => {
      const projects = [...(current.projects ?? [])];
      projects[index] = { ...projects[index], ...value };
      return { ...current, projects };
    });
  }

  const routines = draft.routines ?? {};

  return (
    <div className="card">
      <div
        className="flex items-center gap-3 border-b px-5 py-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <h2 className="text-[14px] font-semibold">{t('settings')}</h2>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? t('saving') : t('save')}
          </button>
        </div>
      </div>

      <Section title={t('general')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('language')}>
            <select
              className="select"
              value={draft.general?.language ?? 'en'}
              onChange={(event) => patch('general', { language: event.target.value })}
            >
              <option value="en">English</option>
              <option value="tr">Türkçe</option>
            </select>
          </Field>
          <Field label={t('theme')}>
            <select
              className="select"
              value={draft.general?.theme ?? 'dark'}
              onChange={(event) => patch('general', { theme: event.target.value })}
            >
              <option value="dark">{t('dark')}</option>
              <option value="light">{t('light')}</option>
            </select>
          </Field>
          <Field label={t('autoApply')}>
            <select
              className="select"
              value={draft.distill?.autoApply ?? 'conflicts-only'}
              onChange={(event) => patch('distill', { autoApply: event.target.value })}
            >
              <option value="conflicts-only">{t('conflictsOnly')}</option>
              <option value="ask-all">{t('askAll')}</option>
            </select>
          </Field>
          <Field label={t('llmBackend')}>
            <select
              className="select"
              value={draft.llm?.backend ?? 'none'}
              onChange={(event) => patch('llm', { backend: event.target.value })}
            >
              {BACKENDS.map((backend) => (
                <option key={backend} value={backend}>
                  {backend}
                </option>
              ))}
            </select>
          </Field>
          <label className="check">
            <input
              type="checkbox"
              checked={Boolean(machine.startOnLogin)}
              onChange={(event) => setMachine({ ...machine, startOnLogin: event.target.checked })}
            />
            {t('startOnLogin')}
          </label>
        </div>
      </Section>

      <Section title={t('memoryLocation')} description={t('memoryLocationHint')}>
        <div className="flex flex-col gap-3">
          <input
            className="input font-mono text-[12px]"
            value={memoryPath}
            onChange={(event) => setMemoryPath(event.target.value)}
            spellCheck={false}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn" onClick={() => relocate('adopt')} disabled={busy}>
              {t('adoptFolder')}
            </button>
            <button type="button" className="btn" onClick={() => relocate('move')} disabled={busy}>
              {t('moveMemory')}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => api.openFolder('memory')}>
              {t('openFolder')}
            </button>
          </div>

          {restartNeeded && (
            <div
              className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-[12px]"
              style={{ borderColor: 'var(--warn)', background: 'color-mix(in srgb, var(--warn) 8%, transparent)' }}
            >
              <span>{t('restartRequired')}</span>
              <button type="button" className="btn ml-auto" onClick={restart} disabled={busy}>
                {t('restart')}
              </button>
            </div>
          )}
        </div>
      </Section>

      <Section title={t('routines')}>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-3">
            <label className="check">
              <input
                type="checkbox"
                checked={routines.daily?.enabled !== false}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    routines: { ...routines, daily: { ...(routines.daily ?? {}), enabled: event.target.checked } },
                  })
                }
              />
              {t('daily')}
            </label>
            <Field label={t('time')}>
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
            <label className="check">
              <input
                type="checkbox"
                checked={routines.weekly?.enabled !== false}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    routines: { ...routines, weekly: { ...(routines.weekly ?? {}), enabled: event.target.checked } },
                  })
                }
              />
              {t('weekly')}
            </label>
            <Field label={t('day')}>
              <select
                className="select"
                value={routines.weekly?.day ?? 'sunday'}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    routines: { ...routines, weekly: { ...(routines.weekly ?? {}), day: event.target.value } },
                  })
                }
              >
                {DAYS.map((day) => (
                  <option key={day} value={day}>
                    {day}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('time')}>
              <input
                className="input"
                type="time"
                value={routines.weekly?.time ?? '04:00'}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    routines: { ...routines, weekly: { ...(routines.weekly ?? {}), time: event.target.value } },
                  })
                }
              />
            </Field>
          </div>
        </div>
      </Section>

      <Section
        title={t('projects')}
        description="Register a project and its code path to enable code maps."
        actions={
          <button
            type="button"
            className="btn"
            onClick={() =>
              setDraft((current) => ({
                ...current,
                projects: [...(current.projects ?? []), { slug: '', codePath: '', graphify: true }],
              }))
            }
          >
            {t('add')}
          </button>
        }
      >
        <div className="space-y-2">
          {(draft.projects ?? []).length === 0 && (
            <p className="field-hint">No projects yet. Add one when you want a code map.</p>
          )}
          {(draft.projects ?? []).map((project, index) => (
            <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1.6fr_auto_auto]">
              <input
                className="input"
                placeholder={t('projectSlug')}
                value={project.slug ?? ''}
                onChange={(event) => updateProject(index, { slug: event.target.value })}
              />
              <input
                className="input font-mono text-[12px]"
                placeholder={t('codePath')}
                value={project.codePath ?? ''}
                onChange={(event) => updateProject(index, { codePath: event.target.value })}
              />
              <label className="check justify-center">
                <input
                  type="checkbox"
                  checked={project.graphify !== false}
                  onChange={(event) => updateProject(index, { graphify: event.target.checked })}
                />
                graph
              </label>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() =>
                  setDraft((current) => ({
                    ...current,
                    projects: (current.projects ?? []).filter((_, position) => position !== index),
                  }))
                }
              >
                {t('delete')}
              </button>
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('github')} description={t('neverShown')}>
        <div className="space-y-4">
          <Field label={t('repoUrl')} hint={t('repoUrlHint')}>
            <input
              className="input font-mono text-[12px]"
              placeholder="https://github.com/<user>/<memory-repo>.git"
              value={draft.git?.remoteUrl ?? ''}
              onChange={(event) => patch('git', { remoteUrl: event.target.value })}
            />
          </Field>

          <label className="check">
            <input
              type="checkbox"
              checked={draft.git?.autoPushWeekly === true}
              onChange={(event) => patch('git', { autoPushWeekly: event.target.checked })}
            />
            {t('autoPush')}
          </label>

          <div className="space-y-2">
            <div className="field-label">{t('storedSecrets')}</div>
            {secrets.length === 0 && <p className="field-hint">—</p>}
            {secrets.map((name) => (
              <div key={name} className="flex items-center gap-3 text-[12px]">
                <code className="font-mono">{name}</code>
                <span className="muted">••••••••</span>
                <button type="button" className="btn btn-ghost ml-auto" onClick={() => removeSecret(name)}>
                  {t('delete')}
                </button>
              </div>
            ))}
          </div>

          <div className="grid gap-2 sm:grid-cols-[1fr_1.6fr_auto]">
            <input
              className="input"
              placeholder={t('secretName')}
              value={secretName}
              onChange={(event) => setSecretName(event.target.value)}
            />
            <input
              className="input"
              type="password"
              placeholder={t('secretValue')}
              value={secretValue}
              onChange={(event) => setSecretValue(event.target.value)}
            />
            <button type="button" className="btn" onClick={saveSecret} disabled={busy}>
              {t('save')}
            </button>
          </div>
        </div>
      </Section>

      <Section title={t('security')} description={t('securityHint')}>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border px-3 py-2 font-mono text-[12px]"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--panel-2)' }}
            >
              {tokenVisible ? currentToken() : '•'.repeat(24)}
            </code>
            <button type="button" className="btn" onClick={() => setTokenVisible((value) => !value)}>
              {tokenVisible ? t('hideToken') : t('showToken')}
            </button>
            <button type="button" className="btn btn-danger" onClick={rotate} disabled={busy}>
              {t('rotateToken')}
            </button>
          </div>
          <p className="field-hint">{t('rotateWarning')}</p>
        </div>
      </Section>

      <Section title={t('reset')} description={t('resetWarning')}>
        <div className="max-w-md space-y-3">
          <p className="field-hint">
            {t('confirmPhrase')}: <code>RESET</code> / <code>RESET ALL</code>
          </p>
          <input
            className="input"
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            placeholder="RESET"
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-danger" onClick={() => reset('system')} disabled={busy}>
              {t('resetSystem')}
            </button>
            <button type="button" className="btn btn-danger" onClick={() => reset('full')} disabled={busy}>
              {t('resetFull')}
            </button>
          </div>
        </div>
      </Section>
    </div>
  );
}
