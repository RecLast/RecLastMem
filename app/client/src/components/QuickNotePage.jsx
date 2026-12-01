import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Canvas from './Canvas.jsx';
import { Tick, confirmAction, paletteStyle } from './ui.jsx';

function seedCanvas(note) {
  const nodes = [];
  if (Array.isArray(note.canvas?.nodes) && note.canvas.nodes.length > 0) {
    return note.canvas;
  }
  if (note.text) {
    nodes.push({
      id: `seed_${note.id}`,
      type: 'text',
      x: 20,
      y: 20,
      w: 360,
      h: 60,
      text: String(note.text).slice(0, 4000),
      imageId: null,
      parentId: null,
    });
  }
  (note.images ?? []).forEach((image, index) => {
    nodes.push({
      id: `seed_img_${note.id}_${index}`,
      type: 'image',
      x: 20,
      y: 100 + index * 190,
      w: 260,
      h: 180,
      text: '',
      imageId: image.file,
      parentId: null,
    });
  });
  return { nodes, edges: [] };
}

/**
 * A quick note is a tickable page whose body is a small canvas (plan P6).
 * `embedded` hides the outer row so the dashboard can keep its own list row.
 */
export default function QuickNotePage({
  t,
  note,
  notes,
  onChanged,
  onArchive,
  onConvert,
  notify,
  embedded = false,
}) {
  const [open, setOpen] = useState(embedded);
  const [title, setTitle] = useState(note.title ?? '');
  const [canvas, setCanvas] = useState(() => seedCanvas(note));
  const [links, setLinks] = useState(Array.isArray(note.links) ? note.links : []);
  const [project, setProject] = useState(note.project ?? '');
  const [department, setDepartment] = useState(note.department ?? '');
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState([]);
  const [departments, setDepartments] = useState([]);

  useEffect(() => {
    Promise.all([api.projects(), api.departments()])
      .then(([projectList, departmentList]) => {
        setProjects((projectList.active ?? []).map((item) => item.slug));
        setDepartments((departmentList.active ?? []).map((item) => item.id));
      })
      .catch(() => {
        setProjects([]);
        setDepartments([]);
      });
  }, []);

  const options = (notes ?? []).filter(
    (item) => item.id !== note.id && !item.archivedAt && !links.includes(item.id),
  );
  const byId = new Map((notes ?? []).map((item) => [item.id, item]));

  async function save() {
    setBusy(true);
    try {
      await api.updateQuickNote(note.id, {
        title,
        canvas,
        links,
        project: project || null,
        department: department || null,
      });
      notify?.(t('common.saved'), 'ok');
      await onChanged?.();
    } catch (error) {
      notify?.(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function toggleDone() {
    try {
      await api.updateQuickNote(note.id, { done: !note.done });
      await onChanged?.();
    } catch (error) {
      notify?.(error.message, 'error');
    }
  }

  function addLink() {
    if (pick && !links.includes(pick)) {
      setLinks([...links, pick]);
      setPick('');
    }
  }

  async function patchNote(patch) {
    try {
      await api.updateQuickNote(note.id, patch);
      await onChanged?.();
    } catch (error) {
      notify?.(error.message, 'error');
    }
  }

  async function convert(kind) {
    const label = kind === 'card' ? t('board.toCard') : t('board.toRoutine');
    if (await confirmAction(t('board.convertConfirm', { kind: label }))) {
      onConvert?.(note, kind);
    }
  }

  async function remove() {
    const label = title || note.title || String(note.text ?? '').split('\n')[0];
    if (!(await confirmAction(t('board.deleteNoteConfirm', { title: label })))) {
      return;
    }
    setBusy(true);
    try {
      await api.deleteQuickNote(note.id);
      notify?.(t('common.deleted'), 'ok');
      await onChanged?.();
    } catch (error) {
      notify?.(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const editor = (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-end gap-1">
        {onConvert && (
          <>
            <button
              type="button"
              className="btn h-7 text-[11px]"
              style={paletteStyle('blue')}
              onClick={() => convert('card')}
            >
              {t('board.toCard')}
            </button>
            <button
              type="button"
              className="btn h-7 text-[11px]"
              style={paletteStyle('violet')}
              onClick={() => convert('routine')}
            >
              {t('board.toRoutine')}
            </button>
          </>
        )}
        <button type="button" className="btn btn-primary h-7 text-[11px]" onClick={save} disabled={busy}>
          {t('common.save')}
        </button>
        <button
          type="button"
          className="btn btn-danger h-7 text-[11px]"
          onClick={remove}
          disabled={busy}
        >
          {t('common.delete')}
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-[1.6fr_1fr_1fr]">
        <input
          className="input w-full text-[12px]"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={t('board.noteTitle')}
          aria-label={t('board.noteTitle')}
        />
        <select
          className="select text-[11px]"
          value={project}
          onChange={(event) => {
            setProject(event.target.value);
            patchNote({ project: event.target.value || null });
          }}
          aria-label={t('board.project')}
        >
          <option value="">{t('board.general')}</option>
          {projects.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
        <select
          className="select text-[11px]"
          value={department}
          onChange={(event) => {
            setDepartment(event.target.value);
            patchNote({ department: event.target.value || null });
          }}
          aria-label={t('board.department')}
        >
          <option value="">{t('board.general')}</option>
          {departments.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
      </div>

      <Canvas t={t} notify={notify} value={canvas} onChange={setCanvas} />

      <div className="space-y-1">
        <div className="field-label">{t('board.noteLinks')}</div>
        {links.length === 0 && <p className="field-hint">{t('board.noteLinksEmpty')}</p>}
        <div className="flex flex-wrap gap-1">
          {links.map((id) => (
            <span key={id} className="chip">
              {byId.get(id)?.title ?? id}
              <button
                type="button"
                className="ml-1"
                aria-label={t('common.delete')}
                onClick={() => setLinks(links.filter((value) => value !== id))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          <select
            className="select h-7 min-w-0 flex-1 py-0 text-[11px]"
            value={pick}
            onChange={(event) => setPick(event.target.value)}
            aria-label={t('board.noteLinkAdd')}
          >
            <option value="">{t('board.noteLinkAdd')}</option>
            {options.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title || String(item.text ?? '').split('\n')[0]}
              </option>
            ))}
          </select>
          <button type="button" className="btn h-7 text-[10.5px]" onClick={addLink} disabled={!pick}>
            +
          </button>
        </div>
      </div>
    </div>
  );

  if (embedded) {
    return editor;
  }

  return (
    <div
      className="rounded-lg border p-3 text-[12px]"
      style={{ borderColor: 'var(--border)', background: 'var(--panel-2)' }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Tick checked={note.done === true} onChange={toggleDone} label={t('board.doneToday')} />
        <button
          type="button"
          className="min-w-0 flex-1 truncate text-left font-medium"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          style={{
            textDecoration: note.done ? 'line-through' : 'none',
            opacity: note.done ? 0.6 : 1,
          }}
        >
          {note.title || String(note.text ?? '').split('\n')[0]}
        </button>

        {(note.project || note.department) && (
          <span className="muted hidden text-[10.5px] sm:inline">
            {[note.project, note.department].filter(Boolean).join(' · ')}
          </span>
        )}

        <span className="muted text-[10px]">
          {new Date(note.updatedAt ?? note.createdAt).toLocaleDateString()}
        </span>
        {note.done && onArchive && (
          <button type="button" className="btn btn-ghost h-6 text-[10.5px]" onClick={() => onArchive(note.id)}>
            {t('board.archive')}
          </button>
        )}
        <button type="button" className="btn btn-ghost h-6 text-[10.5px]" onClick={() => setOpen((value) => !value)}>
          {open ? t('board.noteClose') : t('board.noteOpen')}
        </button>
      </div>

      {!open && (
        <p className="muted mt-1 line-clamp-2 whitespace-pre-wrap text-[11.5px]">
          {note.text}
        </p>
      )}

      {open && <div className="mt-3">{editor}</div>}
    </div>
  );
}
