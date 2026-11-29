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
      // Language and theme belong to settings.json only (single source).
      await api.saveMachineConfig({ startOnLogin: machine.startOnLogin });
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
    if (!window.confirm(t('security.confirm'))) {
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
      } else {
        notify(`${t('settings.reset')}: ${result.reset}`, 'ok');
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
        <h2 className="text-[14px] font-semibold">{t('nav.settings')}</h2>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </div>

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
          <Field label={t('settings.llmBackend')}>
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
            {t('settings.startOnLogin')}
          </label>
        </div>
      </Section>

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

      <Section title={t('settings.routines')}>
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
              {t('settings.daily')}
            </label>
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
              {t('settings.weekly')}
            </label>
            <Field label={t('settings.day')}>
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
        title={t('settings.projects')}
        description={t('settings.projectsDesc')}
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
            {t('common.add')}
          </button>
        }
      >
        <div className="space-y-2">
          {(draft.projects ?? []).length === 0 && (
            <p className="field-hint">{t('settings.noProjects')}</p>
          )}
          {(draft.projects ?? []).map((project, index) => (
            <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1.6fr_auto_auto]">
              <input
                className="input"
                placeholder={t('settings.projectSlug')}
                value={project.slug ?? ''}
                onChange={(event) => updateProject(index, { slug: event.target.value })}
              />
              <input
                className="input font-mono text-[12px]"
                placeholder={t('settings.codePath')}
                value={project.codePath ?? ''}
                onChange={(event) => updateProject(index, { codePath: event.target.value })}
              />
              <label className="check justify-center">
                <input
                  type="checkbox"
                  checked={project.graphify !== false}
                  onChange={(event) => updateProject(index, { graphify: event.target.checked })}
                />
                {t('settings.graphColumn')}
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
                {t('common.delete')}
              </button>
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('settings.github')} description={t('settings.neverShown')}>
        <div className="space-y-4">
          <Field label={t('settings.repoUrl')} hint={t('settings.repoUrlHint')}>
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
            {t('settings.autoPush')}
          </label>

          <div className="space-y-2">
            <div className="field-label">{t('settings.storedSecrets')}</div>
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

          <div className="grid gap-2 sm:grid-cols-[1fr_1.6fr_auto]">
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
        <div className="max-w-md space-y-3">
          <p className="field-hint">
            {t('settings.confirmPhrase')}: <code>RESET</code> / <code>RESET ALL</code>
          </p>
          <input
            className="input"
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            placeholder="RESET"
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-danger" onClick={() => reset('system')} disabled={busy}>
              {t('settings.resetSystem')}
            </button>
            <button type="button" className="btn btn-danger" onClick={() => reset('full')} disabled={busy}>
              {t('settings.resetFull')}
            </button>
          </div>
        </div>
      </Section>
    </div>
  );
}
