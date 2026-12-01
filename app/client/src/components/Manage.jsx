import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { ColorDot, ColorPicker, Field, Section, confirmAction } from './ui.jsx';

const EMPTY_DEPARTMENT = { id: '', name: '', description: '', whenToUse: '', color: 'slate' };
const EMPTY_PROJECT = { slug: '', name: '', goal: '', codePath: '', repo: '', requirements: '', departments: [], color: 'slate' };

export function DepartmentsSection({ t, notify }) {
  const [data, setData] = useState({ active: [], archived: [] });
  const [draft, setDraft] = useState(EMPTY_DEPARTMENT);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const refresh = useCallback(async () => {
    setData(await api.departments());
  }, []);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
  }, [refresh, notify]);

  async function create() {
    setBusy(true);
    try {
      const result = await api.createDepartment(draft);
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      setDraft(EMPTY_DEPARTMENT);
      await refresh();
      notify(t('common.saved'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    setBusy(true);
    try {
      const result = await api.updateDepartment(editing.id, editing);
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      setEditing(null);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function archive(item) {
    const used = item.references?.length ?? 0;
    const warning =
      used > 0
        ? t('manage.departmentUsedWarning', {
            count: used,
            projects: item.references.map((project) => project.name).join(', '),
          })
        : t('manage.archiveConfirm', { name: item.name });
    if (!(await confirmAction(warning))) {
      return;
    }
    setBusy(true);
    try {
      const result = await api.archiveDepartment(item.id);
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function restore(item) {
    setBusy(true);
    try {
      const result = await api.restoreDepartment(item.id);
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title={t('manage.departments')}
      description={t('manage.departmentsHint')}
      actions={
        <button type="button" className="btn btn-ghost" onClick={() => setShowArchived((value) => !value)}>
          {t('manage.archived')} ({data.archived.length})
        </button>
      }
    >
      <div className="space-y-3">
        {showArchived && data.archived.length > 0 && (
          <div className="space-y-1.5">
            {data.archived.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[12px]" style={{ borderColor: 'var(--border)' }}>
                <ColorDot color={item.color} />
                <span className="font-medium">{item.name}</span>
                <code className="muted font-mono text-[11px]">{item.id}</code>
                <span className="chip">{t('manage.archivedBadge')}</span>
                <button type="button" className="btn btn-ghost ml-auto" onClick={() => restore(item)} disabled={busy}>
                  {t('manage.restore')}
                </button>
              </div>
            ))}
          </div>
        )}

        {data.active.map((item) => (
          <div key={item.id} className="rounded-lg border px-3 py-2" style={{ borderColor: 'var(--border)' }}>
            {editing?.id === item.id ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <input className="input" value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
                <input className="input" value={editing.description} onChange={(event) => setEditing({ ...editing, description: event.target.value })} />
                <input className="input sm:col-span-2" value={editing.whenToUse} onChange={(event) => setEditing({ ...editing, whenToUse: event.target.value })} />
                <ColorPicker
                  label={t('manage.color')}
                  value={editing.color ?? 'slate'}
                  onChange={(color) => setEditing({ ...editing, color })}
                />
                <div className="flex gap-2 sm:col-span-2">
                  <button type="button" className="btn btn-primary" onClick={saveEdit} disabled={busy}>
                    {t('common.save')}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                  <ColorDot color={item.color} />
                <span className="font-medium">{item.name}</span>
                  <code className="muted font-mono text-[11px]">{item.id}</code>
                  {item.references.length > 0 && (
                    <span className="badge">
                      {item.references.length} {t('manage.projectsUsing')}
                    </span>
                  )}
                  <div className="ml-auto flex gap-1">
                    <button type="button" className="btn btn-ghost" onClick={() => setEditing(item)}>
                      {t('common.edit')}
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => archive(item)} disabled={busy}>
                      {t('manage.archive')}
                    </button>
                  </div>
                </div>
                {item.description && <p className="muted mt-1 text-[11.5px]">{item.description}</p>}
                {item.whenToUse && <p className="muted text-[11.5px]">{item.whenToUse}</p>}
              </>
            )}
          </div>
        ))}

        <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2" style={{ borderColor: 'var(--border)' }}>
          <Field label={t('manage.id')}>
            <input className="input font-mono" placeholder="video-production" value={draft.id} onChange={(event) => setDraft({ ...draft, id: event.target.value })} />
          </Field>
          <Field label={t('manage.name')}>
            <input className="input" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          </Field>
          <Field label={t('manage.description')}>
            <input className="input" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
          </Field>
          <Field label={t('manage.whenToUse')}>
            <input className="input" value={draft.whenToUse} onChange={(event) => setDraft({ ...draft, whenToUse: event.target.value })} />
          </Field>
          <ColorPicker
            label={t('manage.color')}
            value={draft.color ?? 'slate'}
            onChange={(color) => setDraft({ ...draft, color })}
          />
          <div className="sm:col-span-2">
            <button type="button" className="btn" onClick={create} disabled={busy || !draft.id || !draft.name}>
              {t('manage.addDepartment')}
            </button>
          </div>
        </div>
      </div>
    </Section>
  );
}

export function ProjectsSection({ t, notify, settings, onSaveSettings }) {
  const [data, setData] = useState({ active: [], archived: [] });
  const [departments, setDepartments] = useState([]);
  const [draft, setDraft] = useState(EMPTY_PROJECT);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [scan, setScan] = useState({ path: '', name: '', departments: ['software'] });
  const [scanning, setScanning] = useState(false);

  const refresh = useCallback(async () => {
    const [projects, departmentsData] = await Promise.all([api.projects(), api.departments()]);
    setData(projects);
    setDepartments(departmentsData.active ?? []);
  }, []);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
  }, [refresh, notify]);

  function toggleDepartment(current, id) {
    return current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
  }

  async function create() {
    setBusy(true);
    try {
      const result = await api.createProject(draft);
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      setDraft(EMPTY_PROJECT);
      await refresh();
      notify(t('common.saved'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    setBusy(true);
    try {
      const result = await api.updateProject(editing.slug, editing);
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      setEditing(null);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function archive(item) {
    if (!(await confirmAction(t('manage.archiveConfirm', { name: item.name })))) {
      return;
    }
    setBusy(true);
    try {
      const result = await api.archiveProject(item.slug);
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function restore(item) {
    setBusy(true);
    try {
      const result = await api.restoreProject(item.slug);
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runScan() {
    setScanning(true);
    try {
      const result = await api.scanProject({
        path: scan.path,
        name: scan.name || undefined,
        departments: scan.departments,
      });
      if (result.error) {
        notify(result.message, 'error');
        return;
      }
      notify(
        t('manage.scanDone', { name: result.name, files: result.files }),
        result.graphify?.ok ? 'ok' : 'warn',
      );
      setScan({ path: '', name: '', departments: ['software'] });
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setScanning(false);
    }
  }

  async function toggleGraphify(enabled) {
    const next = { ...settings, graphify: { ...(settings.graphify ?? {}), enabled } };
    await onSaveSettings(next);
  }

  return (
    <Section
      title={t('manage.projects')}
      description={t('manage.projectsHint')}
      actions={
        <div className="flex items-center gap-2">
          <label className="check">
            <input
              type="checkbox"
              checked={settings.graphify?.enabled === true}
              onChange={(event) => toggleGraphify(event.target.checked)}
            />
            {t('manage.codeMaps')}
          </label>
          <button type="button" className="btn btn-ghost" onClick={() => setShowArchived((value) => !value)}>
            {t('manage.archived')} ({data.archived.length})
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        {showArchived && data.archived.length > 0 && (
          <div className="space-y-1.5">
            {data.archived.map((item) => (
              <div key={item.slug} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[12px]" style={{ borderColor: 'var(--border)' }}>
                <ColorDot color={item.color} />
                <span className="font-medium">{item.name}</span>
                <code className="muted font-mono text-[11px]">{item.slug}</code>
                <span className="chip">{t('manage.archivedBadge')}</span>
                <button type="button" className="btn btn-ghost ml-auto" onClick={() => restore(item)} disabled={busy}>
                  {t('manage.restore')}
                </button>
              </div>
            ))}
          </div>
        )}

        {data.active.map((item) => (
          <div key={item.slug} className="rounded-lg border px-3 py-2" style={{ borderColor: 'var(--border)' }}>
            {editing?.slug === item.slug ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <input className="input" value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
                <input className="input" value={editing.goal} onChange={(event) => setEditing({ ...editing, goal: event.target.value })} />
                <input className="input font-mono sm:col-span-2" placeholder={t('settings.codePath')} value={editing.codePath ?? ''} onChange={(event) => setEditing({ ...editing, codePath: event.target.value })} />
                <input className="input font-mono sm:col-span-2" placeholder={t('manage.repo')} value={editing.repo ?? ''} onChange={(event) => setEditing({ ...editing, repo: event.target.value })} />
                <input className="input sm:col-span-2" placeholder={t('manage.requirements')} value={editing.requirements ?? ''} onChange={(event) => setEditing({ ...editing, requirements: event.target.value })} />
                <ColorPicker
                  label={t('manage.color')}
                  value={editing.color ?? 'slate'}
                  onChange={(color) => setEditing({ ...editing, color })}
                />
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  {departments.map((department) => (
                    <label key={department.id} className="check">
                      <input
                        type="checkbox"
                        checked={(editing.departments ?? []).includes(department.id)}
                        onChange={() =>
                          setEditing({
                            ...editing,
                            departments: toggleDepartment(editing.departments ?? [], department.id),
                          })
                        }
                      />
                      {department.name}
                    </label>
                  ))}
                </div>
                <div className="flex gap-2 sm:col-span-2">
                  <button type="button" className="btn btn-primary" onClick={saveEdit} disabled={busy}>
                    {t('common.save')}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                  <ColorDot color={item.color} />
                <span className="font-medium">{item.name}</span>
                  <code className="muted font-mono text-[11px]">{item.slug}</code>
                  {item.status === 'paused' && <span className="chip">{t('manage.paused')}</span>}
                  <div className="ml-auto flex gap-1">
                    <button type="button" className="btn btn-ghost" onClick={() => setEditing(item)}>
                      {t('common.edit')}
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => archive(item)} disabled={busy}>
                      {t('manage.archive')}
                    </button>
                  </div>
                </div>
                {item.goal && <p className="muted mt-1 text-[11.5px]">{item.goal}</p>}
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {(item.departments ?? []).map((id) => (
                    <span key={id} className="badge">{id}</span>
                  ))}
                  {item.codePath && <span className="muted font-mono text-[11px]">{item.codePath}</span>}
                </div>
              </>
            )}
          </div>
        ))}

        <div
          className="rounded-lg border p-3"
          style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)' }}
        >
          <div className="mb-2">
            <div className="section-title">{t('manage.scanTitle')}</div>
            <p className="field-hint">{t('manage.scanHint')}</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]">
            <input
              className="input font-mono text-[12px]"
              placeholder="D:\\Projects\\my-project"
              value={scan.path}
              onChange={(event) => setScan({ ...scan, path: event.target.value })}
              spellCheck={false}
            />
            <input
              className="input"
              placeholder={t('manage.name')}
              value={scan.name}
              onChange={(event) => setScan({ ...scan, name: event.target.value })}
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={runScan}
              disabled={scanning || scan.path.trim().length === 0}
            >
              {scanning ? t('manage.scanRunning') : t('manage.scanButton')}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {departments.map((department) => (
              <label key={department.id} className="check">
                <input
                  type="checkbox"
                  checked={scan.departments.includes(department.id)}
                  onChange={() =>
                    setScan({ ...scan, departments: toggleDepartment(scan.departments, department.id) })
                  }
                />
                {department.name}
              </label>
            ))}
          </div>
        </div>

        <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2" style={{ borderColor: 'var(--border)' }}>
          <Field label={t('settings.projectSlug')}>
            <input className="input font-mono" placeholder="example-web-app" value={draft.slug} onChange={(event) => setDraft({ ...draft, slug: event.target.value })} />
          </Field>
          <Field label={t('manage.name')}>
            <input className="input" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          </Field>
          <Field label={t('manage.goal')}>
            <input className="input" value={draft.goal} onChange={(event) => setDraft({ ...draft, goal: event.target.value })} />
          </Field>
          <Field label={t('settings.codePath')} hint={t('manage.codePathHint')}>
            <input className="input font-mono" value={draft.codePath} onChange={(event) => setDraft({ ...draft, codePath: event.target.value })} />
          </Field>
          <Field label={t('manage.repo')} hint={t('manage.repoHint')}>
            <input className="input font-mono" value={draft.repo} onChange={(event) => setDraft({ ...draft, repo: event.target.value })} />
          </Field>
          <Field label={t('manage.requirements')} hint={t('manage.requirementsHint')}>
            <input className="input" value={draft.requirements} onChange={(event) => setDraft({ ...draft, requirements: event.target.value })} />
          </Field>
          <ColorPicker
            label={t('manage.color')}
            value={draft.color ?? 'slate'}
            onChange={(color) => setDraft({ ...draft, color })}
          />
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            {departments.map((department) => (
              <label key={department.id} className="check">
                <input
                  type="checkbox"
                  checked={draft.departments.includes(department.id)}
                  onChange={() => setDraft({ ...draft, departments: toggleDepartment(draft.departments, department.id) })}
                />
                {department.name}
              </label>
            ))}
          </div>
          <div className="sm:col-span-2">
            <button type="button" className="btn" onClick={create} disabled={busy || !draft.slug || !draft.name}>
              {t('manage.addProject')}
            </button>
          </div>
        </div>
      </div>
    </Section>
  );
}
