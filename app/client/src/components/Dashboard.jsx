import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Section, Tick, confirmAction } from './ui.jsx';
import TodayBoard from './TodayBoard.jsx';
import QuickNotePage from './QuickNotePage.jsx';

function Stat({ label, value, hint }) {
  return (
    <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
      <div className="muted text-[11px] uppercase tracking-wide">{label}</div>
      <div
        className="mt-1 text-[20px] font-semibold leading-none"
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {value}
      </div>
      {hint && <div className="muted mt-1 text-[11px]">{hint}</div>}
    </div>
  );
}

function timeAgo(value, t) {
  if (!value) {
    return t('common.never');
  }
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) {
    return `${Math.max(0, Math.round(diff / 1000))}s`;
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  return `${Math.round(hours / 24)}d`;
}

export default function Dashboard({ t, notify, session, online, git, onNavigate }) {
  const [pending, setPending] = useState(null);
  const [clients, setClients] = useState([]);
  const [graphify, setGraphify] = useState(null);
  const [routines, setRoutines] = useState(null);
  const [update, setUpdate] = useState(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [notes, setNotes] = useState([]);
  const [notesOpen, setNotesOpen] = useState(
    () => globalThis.localStorage?.getItem('reclastmem.quickOpen') === '1',
  );
  const [noteDraft, setNoteDraft] = useState('');
  const [noteProject, setNoteProject] = useState('');
  const [noteDepartment, setNoteDepartment] = useState('');
  const [noteComposer, setNoteComposer] = useState(false);
  const [expandedNote, setExpandedNote] = useState(null);
  const [projects, setProjects] = useState([]);
  const [departments, setDepartments] = useState([]);

  const refresh = useCallback(async () => {
    const [pendingData, clientsData, routinesData, quick] = await Promise.all([
      api.pending(),
      api.clients(),
      api.routines(),
      api.quickNotes(),
    ]);
    setPending(pendingData);
    setClients(clientsData.clients ?? []);
    setRoutines(routinesData);
    setNotes(quick.notes ?? []);

    Promise.all([api.projects(), api.departments()])
      .then(([projectList, departmentList]) => {
        setProjects((projectList.active ?? []).map((item) => item.slug));
        setDepartments((departmentList.active ?? []).map((item) => item.id));
      })
      .catch(() => {});

    // Slow, optional extras load after the first paint so the dashboard opens
    // immediately: the code-map list and the update check are not blocking.
    window.setTimeout(() => {
      api
        .graphifyStatus()
        .then(setGraphify)
        .catch(() => setGraphify(null));
      api
        .updateCheck()
        .then(setUpdate)
        .catch(() => setUpdate(null));
    }, 1200);
  }, []);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
  }, [refresh, notify]);

  function toggleNotes() {
    setNotesOpen((value) => {
      const next = !value;
      globalThis.localStorage?.setItem('reclastmem.quickOpen', next ? '1' : '0');
      return next;
    });
  }

  async function installUpdate() {
    if (!update?.latest) {
      return;
    }
    if (!(await confirmAction(t('dashboard.updateConfirm', { version: update.latest })))) {
      return;
    }
    setUpdateBusy(true);
    try {
      const result = await api.updateInstall();
      if (result.error) {
        notify(result.message, 'error');
      } else {
        notify(t('dashboard.updateStarted'), 'ok');
      }
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setUpdateBusy(false);
    }
  }

  async function addNote() {
    if (!noteDraft.trim()) {
      return;
    }
    try {
      await api.addQuickNote({
        text: noteDraft.trim(),
        project: noteProject || null,
        department: noteDepartment || null,
      });
      setNoteDraft('');
      setNoteProject('');
      setNoteDepartment('');
      setNoteComposer(false);
      setNotesOpen(true);
      globalThis.localStorage?.setItem('reclastmem.quickOpen', '1');
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function archiveNote(id) {
    try {
      await api.archiveQuickNote(id);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function toggleNoteDone(note) {
    try {
      await api.updateQuickNote(note.id, { done: !note.done });
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  const counts = session?.manifest?.counts ?? {};
  const uptime = Math.floor((session?.uptimeSeconds ?? 0) / 60);
  const history = routines?.history?.history ?? [];
  const graphProjects = graphify?.projects ?? [];

  return (
    <div className="space-y-4">
      <div className="card">
        <Section
          title={t('dashboard.title')}
          description={t('dashboard.subtitle')}
          actions={
            <span className="badge">
              <span className="dot" style={{ background: online ? 'var(--ok)' : 'var(--danger)' }} />
              {online ? t('app.serviceOnline') : t('app.serviceOffline')}
            </span>
          }
        >
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label={t('dashboard.files')}
              value={counts.files ?? '—'}
              hint={`${t('dashboard.uptime')}: ${uptime}m`}
            />
            <Stat label={t('dashboard.projects')} value={counts.projects ?? '—'} />
            <Stat label={t('dashboard.departments')} value={counts.departments ?? '—'} />
            <Stat
              label={t('dashboard.pending')}
              value={pending?.pendingDays?.length ?? '—'}
              hint={`${t('dashboard.batches')}: ${pending?.batches?.length ?? 0}`}
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="badge">
              {git?.changes?.length ?? 0} {t('dashboard.changes')}
            </span>
            <span className="muted truncate font-mono text-[11px]">{session?.memoryRoot}</span>
          </div>
        </Section>
      </div>

      {update?.updateAvailable && (
        <div
          className="card"
          style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)' }}
        >
          <Section
            title={t('dashboard.updateTitle')}
            description={t('dashboard.updateBody', {
              latest: update.latest,
              current: update.current,
            })}
            actions={
              <div className="flex flex-wrap items-center gap-1">
                {update.canInstall && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={installUpdate}
                    disabled={updateBusy}
                  >
                    {updateBusy ? t('dashboard.updateDownloading') : t('dashboard.updateInstall')}
                  </button>
                )}
                {update.url && (
                  <a
                    className="btn btn-ghost"
                    href={update.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('dashboard.updateAction')}
                  </a>
                )}
              </div>
            }
          />
        </div>
      )}

      <TodayBoard t={t} notify={notify} onOpenBoard={() => onNavigate('board')} />

      <div className="card">
        <Section
          title={t('dashboard.quickNotes')}
          description={t('dashboard.quickNotesDesc')}
          count={notes.length}
          actions={
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="btn"
                title={t('dashboard.quickNew')}
                aria-label={t('dashboard.quickNew')}
                onClick={() => {
                  setNoteComposer(true);
                  setNotesOpen(true);
                }}
              >
                +
              </button>
              <button type="button" className="btn btn-ghost" onClick={toggleNotes}>
                {notesOpen ? t('dashboard.quickHide') : t('dashboard.quickShow')}
              </button>
            </div>
          }
        >
          {notesOpen && (
            <div className="space-y-2">
              {noteComposer && (
                <div className="space-y-2">
                  <textarea
                    className="input min-h-[70px] w-full"
                    value={noteDraft}
                    onChange={(event) => setNoteDraft(event.target.value)}
                    placeholder={t('dashboard.quickPlaceholder')}
                  />
                  <div className="grid gap-2 sm:grid-cols-2">
                    <select
                      className="select text-[11px]"
                      value={noteProject}
                      onChange={(event) => setNoteProject(event.target.value)}
                      aria-label={t('board.project')}
                    >
                      <option value="">{t('board.general')}</option>
                      {projects.map((item) => (
                        <option key={item} value={item}>{item}</option>
                      ))}
                    </select>
                    <select
                      className="select text-[11px]"
                      value={noteDepartment}
                      onChange={(event) => setNoteDepartment(event.target.value)}
                      aria-label={t('board.department')}
                    >
                      <option value="">{t('board.general')}</option>
                      {departments.map((item) => (
                        <option key={item} value={item}>{item}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex justify-end gap-1">
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setNoteComposer(false);
                        setNoteDraft('');
                      }}
                    >
                      {t('common.cancel')}
                    </button>
                    <button type="button" className="btn btn-primary" onClick={addNote}>
                      {t('common.save')}
                    </button>
                  </div>
                </div>
              )}
              {notes.length === 0 && (
                <p className="muted text-[11.5px]">{t('dashboard.quickEmpty')}</p>
              )}
              {notes.map((note) => (
                <div
                  key={note.id}
                  className="rounded-lg border px-3 py-2"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <div className="flex items-center gap-2">
                    <Tick
                      checked={note.done === true}
                      onChange={() => toggleNoteDone(note)}
                      label={t('dashboard.quickDone')}
                    />
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-[12px]"
                      onClick={() => setExpandedNote(expandedNote === note.id ? null : note.id)}
                      style={{
                        textDecoration: note.done ? 'line-through' : 'none',
                        opacity: note.done ? 0.6 : 1,
                      }}
                    >
                      {note.title || String(note.text).split('\n')[0]}
                    </button>
                    {note.done && (
                      <button
                        type="button"
                        className="btn btn-ghost h-6 text-[10px]"
                        onClick={() => archiveNote(note.id)}
                      >
                        {t('board.archive')}
                      </button>
                    )}
                    <span className="muted text-[10px]">
                      {new Date(note.updatedAt ?? note.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  {expandedNote === note.id && (
                    <div className="mt-2">
                      <QuickNotePage
                        t={t}
                        note={note}
                        notes={notes}
                        notify={notify}
                        onChanged={refresh}
                        onArchive={archiveNote}
                        embedded
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <Section title={t('dashboard.clients')}>
            {clients.length === 0 && <p className="muted text-[12px]">{t('dashboard.noClients')}</p>}
            <div className="space-y-2">
              {clients.map((client) => (
                <div
                  key={client.key}
                  className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[12px]"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <span className="font-medium">{client.name}</span>
                  {client.version && <span className="badge">v{client.version}</span>}
                  <span className="muted">
                    {t('dashboard.lastSeen')}: {timeAgo(client.lastSeen, t)}
                  </span>
                  <span className="muted ml-auto font-mono text-[11px]">
                    {client.lastTool ?? '—'}
                  </span>
                </div>
              ))}
            </div>
          </Section>
        </div>

        <div className="card">
          <Section title={t('dashboard.codeMap')}>
            {graphProjects.length === 0 && (
              <p className="muted text-[12px]">{t('dashboard.noCodeMap')}</p>
            )}
            <div className="space-y-2">
              {graphProjects.map((project) => (
                <div
                  key={project.slug}
                  className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[12px]"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <span className="font-medium">{project.slug}</span>
                  <span className="badge">
                    {project.hasSnapshot ? t('graphify.snapshot') : t('graphify.noSnapshot')}
                  </span>
                  {project.meta && (
                    <span className="muted">
                      {project.meta.nodes} {t('graphify.nodes')} · {project.meta.edges}{' '}
                      {t('graphify.edges')}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </Section>
        </div>
      </div>

      <div className="card">
        <Section title={t('dashboard.activity')}>
          {history.length === 0 && <p className="muted text-[12px]">{t('dashboard.noActivity')}</p>}
          <div className="space-y-1.5">
            {history
              .slice()
              .reverse()
              .slice(0, 8)
              .map((entry, index) => (
                <div key={index} className="flex flex-wrap items-center gap-2 text-[12px]">
                  <span
                    className="dot"
                    style={{ background: entry.ok ? 'var(--ok)' : 'var(--danger)' }}
                  />
                  <span className="font-medium">{entry.routine}</span>
                  <span className="muted">{new Date(entry.at).toLocaleString()}</span>
                  <span className="muted ml-auto">{timeAgo(entry.at, t)}</span>
                </div>
              ))}
          </div>
        </Section>
      </div>
    </div>
  );
}
