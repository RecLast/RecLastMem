import { useEffect, useState } from 'react';
import { api } from '../api.js';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const BACKENDS = ['none', 'claude', 'codex', 'gemini', 'opencode'];

export default function Settings({ t, settings, machineConfig, notify, onSaved, onTheme, onLanguage }) {
  const [draft, setDraft] = useState(settings);
  const [machine, setMachine] = useState(machineConfig);
  const [secrets, setSecrets] = useState([]);
  const [secretName, setSecretName] = useState('github.token');
  const [secretValue, setSecretValue] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => setDraft(settings), [settings]);
  useEffect(() => setMachine(machineConfig), [machineConfig]);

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

  async function reset(mode) {
    setBusy(true);
    try {
      const result = await api.reset(mode, confirmText, false);
      if (result.error === 'remote-differs') {
        notify(result.message, 'error');
      } else if (result.error) {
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

  function addProject() {
    setDraft((current) => ({
      ...current,
      projects: [...(current.projects ?? []), { slug: '', codePath: '', graphify: true }],
    }));
  }

  function removeProject(index) {
    setDraft((current) => ({
      ...current,
      projects: (current.projects ?? []).filter((_, position) => position !== index),
    }));
  }

  const routines = draft.routines ?? {};

  return (
    <div className="space-y-4 p-4">
      <div className="flex justify-end">
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
          {t('save')}
        </button>
      </div>

      <section className="panel rounded-lg border p-3">
        <h3 className="mb-3 text-sm font-semibold">{t('general')}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs">
            <span className="muted block">{t('language')}</span>
            <select
              className="select mt-1"
              value={draft.general?.language ?? 'en'}
              onChange={(event) => patch('general', { language: event.target.value })}
            >
              <option value="en">English</option>
              <option value="tr">Türkçe</option>
            </select>
          </label>
          <label className="text-xs">
            <span className="muted block">{t('theme')}</span>
            <select
              className="select mt-1"
              value={draft.general?.theme ?? 'dark'}
              onChange={(event) => patch('general', { theme: event.target.value })}
            >
              <option value="dark">{t('dark')}</option>
              <option value="light">{t('light')}</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={Boolean(machine.startOnLogin)}
              onChange={(event) => setMachine({ ...machine, startOnLogin: event.target.checked })}
            />
            {t('startOnLogin')}
          </label>
          <label className="text-xs">
            <span className="muted block">{t('autoApply')}</span>
            <select
              className="select mt-1"
              value={draft.distill?.autoApply ?? 'conflicts-only'}
              onChange={(event) => patch('distill', { autoApply: event.target.value })}
            >
              <option value="conflicts-only">{t('conflictsOnly')}</option>
              <option value="ask-all">{t('askAll')}</option>
            </select>
          </label>
          <label className="text-xs">
            <span className="muted block">{t('llmBackend')}</span>
            <select
              className="select mt-1"
              value={draft.llm?.backend ?? 'none'}
              onChange={(event) => patch('llm', { backend: event.target.value })}
            >
              {BACKENDS.map((backend) => (
                <option key={backend} value={backend}>
                  {backend}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className="panel rounded-lg border p-3">
        <h3 className="mb-3 text-sm font-semibold">{t('routines')}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={routines.daily?.enabled !== false}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    routines: {
                      ...routines,
                      daily: { ...(routines.daily ?? {}), enabled: event.target.checked },
                    },
                  })
                }
              />
              {t('daily')}
            </label>
            <input
              className="input"
              type="time"
              value={routines.daily?.time ?? '03:00'}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  routines: {
                    ...routines,
                    daily: { ...(routines.daily ?? {}), time: event.target.value },
                  },
                })
              }
            />
          </div>
          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={routines.weekly?.enabled !== false}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    routines: {
                      ...routines,
                      weekly: { ...(routines.weekly ?? {}), enabled: event.target.checked },
                    },
                  })
                }
              />
              {t('weekly')}
            </label>
            <select
              className="select"
              value={routines.weekly?.day ?? 'sunday'}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  routines: {
                    ...routines,
                    weekly: { ...(routines.weekly ?? {}), day: event.target.value },
                  },
                })
              }
            >
              {DAYS.map((day) => (
                <option key={day} value={day}>
                  {day}
                </option>
              ))}
            </select>
            <input
              className="input"
              type="time"
              value={routines.weekly?.time ?? '04:00'}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  routines: {
                    ...routines,
                    weekly: { ...(routines.weekly ?? {}), time: event.target.value },
                  },
                })
              }
            />
          </div>
        </div>
      </section>

      <section className="panel rounded-lg border p-3">
        <h3 className="mb-3 text-sm font-semibold">{t('projects')}</h3>
        <div className="space-y-2">
          {(draft.projects ?? []).map((project, index) => (
            <div key={index} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto_auto]">
              <input
                className="input"
                placeholder={t('projectSlug')}
                value={project.slug ?? ''}
                onChange={(event) => updateProject(index, { slug: event.target.value })}
              />
              <input
                className="input"
                placeholder={t('codePath')}
                value={project.codePath ?? ''}
                onChange={(event) => updateProject(index, { codePath: event.target.value })}
              />
              <label className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={project.graphify !== false}
                  onChange={(event) => updateProject(index, { graphify: event.target.checked })}
                />
                graph
              </label>
              <button type="button" className="btn" onClick={() => removeProject(index)}>
                {t('delete')}
              </button>
            </div>
          ))}
          <button type="button" className="btn" onClick={addProject}>
            {t('add')}
          </button>
        </div>
      </section>

      <section className="panel rounded-lg border p-3">
        <h3 className="mb-1 text-sm font-semibold">{t('github')}</h3>
        <p className="muted mb-3 text-xs">{t('neverShown')}</p>
        <div className="space-y-2">
          {secrets.map((name) => (
            <div key={name} className="flex items-center gap-2 text-xs">
              <span className="font-mono">{name}</span>
              <span className="muted">••••••</span>
              <button type="button" className="btn ml-auto" onClick={() => removeSecret(name)}>
                {t('delete')}
              </button>
            </div>
          ))}
          <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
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
          <label className="text-xs">
            <span className="muted block">Memory repository URL (private)</span>
            <input
              className="input mt-1"
              placeholder="https://github.com/<user>/<memory-repo>.git"
              value={draft.git?.remoteUrl ?? ''}
              onChange={(event) => patch('git', { remoteUrl: event.target.value })}
            />
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={draft.git?.autoPushWeekly === true}
              onChange={(event) => patch('git', { autoPushWeekly: event.target.checked })}
            />
            {t('autoPush')}
          </label>
        </div>
      </section>

      <section className="panel rounded-lg border p-3" style={{ borderColor: 'var(--danger)' }}>
        <h3 className="mb-2 text-sm font-semibold" style={{ color: 'var(--danger)' }}>
          {t('reset')}
        </h3>
        <p className="muted mb-2 text-xs">{t('resetWarning')}</p>
        <p className="muted mb-2 text-xs">
          {t('confirmPhrase')}: <code>RESET</code> / <code>RESET ALL</code>
        </p>
        <input
          className="input mb-2"
          value={confirmText}
          onChange={(event) => setConfirmText(event.target.value)}
          placeholder="RESET"
        />
        <div className="flex gap-2">
          <button type="button" className="btn btn-danger" onClick={() => reset('system')} disabled={busy}>
            {t('resetSystem')}
          </button>
          <button type="button" className="btn btn-danger" onClick={() => reset('full')} disabled={busy}>
            {t('resetFull')}
          </button>
        </div>
      </section>
    </div>
  );
}
