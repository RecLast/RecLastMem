import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, loadSession } from './api.js';
import Connect from './components/Connect.jsx';
import Dashboard from './components/Dashboard.jsx';
import Distill from './components/Distill.jsx';
import Editor from './components/Editor.jsx';
import Graphify from './components/Graphify.jsx';
import Health from './components/Health.jsx';
import Settings from './components/Settings.jsx';
import Tree from './components/Tree.jsx';
import { EmptyState, Icon, IconButton } from './components/ui.jsx';
import { translator } from './i18n.js';

const TABS = ['dashboard', 'memory', 'inbox', 'distill', 'graphify', 'connect', 'health'];

export default function App() {
  const [session, setSession] = useState(null);
  const [tab, setTab] = useState('dashboard');
  const [lang, setLang] = useState(localStorage.getItem('reclastmem.lang') ?? 'en');
  const [theme, setTheme] = useState(localStorage.getItem('reclastmem.theme') ?? 'dark');
  const [tree, setTree] = useState([]);
  const [file, setFile] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [toast, setToast] = useState(null);
  const [git, setGit] = useState(null);
  const [diff, setDiff] = useState(null);
  const [online, setOnline] = useState(true);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sidebar, setSidebar] = useState(false);
  const toastTimer = useRef(null);

  const t = useMemo(() => translator(lang), [lang]);

  const notify = useCallback((message, kind = 'info') => {
    setToast({ message, kind });
    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
    }
    toastTimer.current = setTimeout(() => setToast(null), 4500);
  }, []);

  // Theme and language are stored on the server. localStorage is only a paint
  // cache so the correct theme shows before /api/session resolves.
  const applyTheme = useCallback(
    (value, { persist = false } = {}) => {
      setTheme(value);
      localStorage.setItem('reclastmem.theme', value);
      document.documentElement.classList.toggle('dark', value === 'dark');
      if (persist) {
        api
          .updateGeneral({ theme: value })
          .then((result) => setSession((current) => (current ? { ...current, settings: { ...current.settings, general: result.general } } : current)))
          .catch((error) => notify(error.message, 'error'));
      }
    },
    [notify],
  );

  const applyLanguage = useCallback(
    (value, { persist = false } = {}) => {
      setLang(value);
      localStorage.setItem('reclastmem.lang', value);
      if (persist) {
        api
          .updateGeneral({ language: value })
          .then((result) => setSession((current) => (current ? { ...current, settings: { ...current.settings, general: result.general } } : current)))
          .catch((error) => notify(error.message, 'error'));
      }
    },
    [notify],
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => {
    loadSession()
      .then((data) => {
        setSession(data);
        const settings = data.settings ?? {};
        if (settings.general?.language) {
          applyLanguage(settings.general.language);
        }
        if (settings.general?.theme) {
          applyTheme(settings.general.theme);
        }
        if (data.firstRun) {
          setTab('connect');
        }
      })
      .catch(() => setOnline(false));
  }, [applyLanguage, applyTheme]);

  const refreshTree = useCallback(async () => {
    const data = await api.tree();
    setTree(data.entries ?? []);
  }, []);

  const refreshGit = useCallback(async () => {
    try {
      setGit(await api.gitStatus());
    } catch {
      setGit(null);
    }
  }, []);

  useEffect(() => {
    if (!session) {
      return;
    }
    refreshTree().catch((error) => notify(error.message, 'error'));
    refreshGit();
  }, [session, refreshTree, refreshGit, notify]);

  useEffect(() => {
    const timer = setInterval(() => {
      fetch('/api/health')
        .then((response) => setOnline(response.ok))
        .catch(() => setOnline(false));
    }, 20000);
    return () => clearInterval(timer);
  }, []);

  const openFile = useCallback(
    async (path) => {
      if (dirty && file && !window.confirm(t('editor.unsaved'))) {
        return;
      }
      try {
        const data = await api.file(path);
        setFile({ path: data.path, content: data.content, mtimeMs: data.mtimeMs });
        setDirty(false);
        setTab('memory');
        setSidebar(false);
        setResults(null);
      } catch (error) {
        notify(error.message, 'error');
      }
    },
    [dirty, file, notify, t],
  );

  const saveFile = useCallback(async () => {
    if (!file) {
      return;
    }
    setBusy(true);
    try {
      const result = await api.saveFile(file.path, file.content, file.mtimeMs);
      if (result.conflict) {
        if (window.confirm(t('editor.reloadConfirm'))) {
          setFile({ path: file.path, content: result.content, mtimeMs: result.mtimeMs });
          setDirty(false);
        }
      } else {
        setFile({ ...file, mtimeMs: result.mtimeMs });
        setDirty(false);
        notify(t('common.saved'), 'ok');
        await refreshGit();
      }
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }, [file, notify, refreshGit, t]);

  useEffect(() => {
    function onKeyDown(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveFile();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveFile]);

  async function runSearch(event) {
    event.preventDefault();
    if (search.trim().length < 2) {
      setResults(null);
      return;
    }
    try {
      setResults(await api.search(search.trim()));
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function push() {
    setBusy(true);
    try {
      const result = await api.gitPush();
      notify(result.pushed ? t('common.push') : `${t('common.push')}: ${t('common.upToDate')}`, 'ok');
      await refreshGit();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function showDiff() {
    try {
      setDiff(await api.gitDiff());
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  const changeCount = git?.changes?.length ?? 0;

  if (!session) {
    return (
      <div className="flex h-full items-center justify-center text-sm">
        {online ? t('common.loading') : t('app.serviceOffline')}
      </div>
    );
  }

  const nav = (
    <nav className="nav">
      {TABS.map((item) => (
        <button
          key={item}
          type="button"
          className={`nav-tab ${tab === item ? 'active' : ''}`}
          onClick={() => {
            setTab(item);
            setSidebar(false);
          }}
        >
          {t(`nav.${item}`)}
        </button>
      ))}
    </nav>
  );

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0" style={{ background: 'var(--panel)' }}>
        <div
          className="flex h-[50px] items-center gap-2 border-b px-3 sm:gap-3 sm:px-4"
          style={{ borderColor: 'var(--border)' }}
        >
          <button
            type="button"
            className="icon-btn shrink-0 md:hidden"
            onClick={() => setSidebar((value) => !value)}
            aria-label={t('tree.filesToggle')}
          >
            <Icon name="menu" />
          </button>

          <button
            type="button"
            className="flex shrink-0 items-center gap-2 rounded-lg px-1 py-1"
            style={{ background: 'transparent' }}
            onClick={() => setTab('dashboard')}
            aria-label={t('nav.dashboard')}
            title={t('nav.dashboard')}
          >
            <img src="/logo.png" alt="" className="h-[22px] w-[22px] rounded" />
            <span className="hidden text-[13.5px] font-semibold tracking-tight sm:inline">
              {t('app.name')}
            </span>
            <span className="muted hidden text-[11px] xl:inline">v{session.version}</span>
          </button>

          <span className="muted ml-1 hidden items-center gap-1.5 text-[11.5px] md:flex">
            <span
              className="dot"
              style={{ background: online ? 'var(--ok)' : 'var(--danger)' }}
            />
            {online ? t('app.serviceOnline') : t('app.serviceOffline')}
          </span>

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <span className="badge">{changeCount} {t('common.changes')}</span>
            <button
              type="button"
              className="btn hidden sm:inline-flex"
              onClick={showDiff}
              disabled={changeCount === 0}
            >
              {t('common.diff')}
            </button>
            <button
              type="button"
              className="btn hidden sm:inline-flex"
              onClick={push}
              disabled={busy || changeCount === 0}
            >
              {t('common.push')}
            </button>
            <IconButton
              icon={theme === 'dark' ? 'sun' : 'moon'}
              label={theme === 'dark' ? t('settings.light') : t('settings.dark')}
              onClick={() => applyTheme(theme === 'dark' ? 'light' : 'dark', { persist: true })}
            />
            <button
              type="button"
              className="btn btn-ghost h-8 px-2 text-[11px] font-semibold"
              aria-label={t('settings.language')}
              title={t('settings.language')}
              onClick={() => applyLanguage(lang === 'en' ? 'tr' : 'en', { persist: true })}
            >
              {lang === 'en' ? 'TR' : 'EN'}
            </button>
            <IconButton
              icon="gear"
              label={t('nav.settings')}
              onClick={() => setTab('settings')}
              className={tab === 'settings' ? 'active' : ''}
            />
          </div>
        </div>

        <div className="border-b px-2 sm:px-3" style={{ borderColor: 'var(--border)' }}>
          {nav}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside
          className={`${sidebar ? 'flex' : 'hidden'} min-h-0 w-full min-w-0 shrink-0 flex-col overflow-x-hidden border-b md:flex md:w-[248px] md:border-b-0 md:border-r`}
          style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}
        >
          <form onSubmit={runSearch} className="flex gap-2 p-3">
            <input
              className="input h-8 min-w-0 flex-1"
              placeholder={t('tree.searchPlaceholder')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button type="submit" className="icon-btn shrink-0" aria-label={t('common.search')}>
              <Icon name="search" size={14} />
            </button>
          </form>

          <div className="min-h-0 flex-1 overflow-y-auto pb-3">
            {results ? (
              <div className="px-2">
                <div className="muted mb-1 flex items-center gap-2 px-1 text-[11px]">
                  <span>
                    {results.count} {t('common.results')}
                  </span>
                  <button type="button" className="btn btn-ghost ml-auto h-6 text-[11px]" onClick={() => setResults(null)}>
                    {t('common.close')}
                  </button>
                </div>
                {results.results.map((hit, index) => (
                  <button key={index} type="button" className="tree-item" onClick={() => openFile(hit.path)}>
                    <span className="truncate font-mono text-[11px]">{hit.path}</span>
                    <span className="muted ml-auto text-[10px]">{hit.line}</span>
                  </button>
                ))}
              </div>
            ) : (
              <Tree entries={tree} selected={file?.path} onSelect={openFile} t={t} />
            )}
          </div>
        </aside>

        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {tab === 'memory' && (
            <Editor
              file={file}
              dirty={dirty}
              busy={busy}
              t={t}
              onChange={(content) => {
                setFile({ ...file, content });
                setDirty(true);
              }}
              onSave={saveFile}
            />
          )}

          {tab !== 'memory' && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto w-full max-w-5xl p-4 sm:p-6">
                {tab === 'dashboard' && (
                  <Dashboard
                    t={t}
                    notify={notify}
                    session={session}
                    online={online}
                    git={git}
                    onNavigate={setTab}
                    onOpenFolder={() => api.openFolder('memory')}
                  />
                )}
                {tab === 'inbox' && <Inbox t={t} notify={notify} onOpen={openFile} />}
                {tab === 'distill' && <Distill t={t} notify={notify} onApplied={refreshGit} />}
                {tab === 'graphify' && <Graphify t={t} notify={notify} />}
                {tab === 'connect' && (
                  <Connect t={t} notify={notify} config={session.config} online={online} />
                )}
                {tab === 'health' && <Health t={t} notify={notify} />}
                {tab === 'settings' && (
                  <Settings
                    t={t}
                    notify={notify}
                    settings={session.settings}
                    machineConfig={session.config}
                    memoryRoot={session.memoryRoot}
                    onSaved={(next) => setSession({ ...session, settings: next })}
                    onTheme={applyTheme}
                    onLanguage={applyLanguage}
                  />
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {toast && (
        <button
          type="button"
          onClick={() => setToast(null)}
          className="fixed bottom-5 right-5 z-40 max-w-sm rounded-lg border px-4 py-2.5 text-left text-[12.5px] shadow-lg"
          style={{
            background: 'var(--panel)',
            borderColor:
              toast.kind === 'error'
                ? 'var(--danger)'
                : toast.kind === 'warn'
                  ? 'var(--warn)'
                  : 'var(--ok)',
          }}
        >
          {toast.message}
        </button>
      )}

      {diff && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/55 p-4 sm:p-8"
          onClick={() => setDiff(null)}
        >
          <div
            className="card flex max-h-[85vh] w-full max-w-3xl flex-col p-4"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center">
              <strong className="section-title">{t('common.diff')}</strong>
              <button type="button" className="btn btn-ghost ml-auto" onClick={() => setDiff(null)}>
                {t('common.close')}
              </button>
            </div>
            <pre className="muted mb-2 overflow-x-auto text-[11.5px]">{diff.stat || diff.staged || '—'}</pre>
            <pre
              className="min-h-0 flex-1 overflow-auto rounded-lg border p-3 text-[11.5px]"
              style={{ borderColor: 'var(--border)', background: 'var(--panel-2)' }}
            >
              {diff.patch || '—'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

function Inbox({ t, notify, onOpen }) {
  const [pending, setPending] = useState(null);
  const [today, setToday] = useState(null);

  useEffect(() => {
    Promise.all([api.pending(), api.inboxToday()])
      .then(([pendingData, todayData]) => {
        setPending(pendingData);
        setToday(todayData);
      })
      .catch((error) => notify(error.message, 'error'));
  }, [notify]);

  if (!pending || !today) {
    return <EmptyState>{t('common.loading')}</EmptyState>;
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <div className="flex items-center gap-2 border-b px-5 py-3" style={{ borderColor: 'var(--border)' }}>
          <h3 className="section-title">{t('nav.inbox')}</h3>
          <code className="muted ml-auto font-mono text-[11px]">{today.path}</code>
        </div>
        <pre className="max-h-72 overflow-auto p-5 font-mono text-[11.5px] leading-relaxed">
          {today.content || '—'}
        </pre>
      </div>

      <div className="card">
        <SectionHeader title={t('distill.pendingDays')} />
        <div className="px-3 pb-3">
          {(pending.pendingDays ?? []).length === 0 && (
            <p className="muted px-2 py-2 text-[12px]">{t('distill.noPending')}</p>
          )}
          {(pending.pendingDays ?? []).map((path) => (
            <button key={path} type="button" className="tree-item" onClick={() => onOpen(path)}>
              <span className="font-mono text-[11.5px]">{path}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function SectionHeader({ title }) {
  return (
    <div className="border-b px-5 py-3" style={{ borderColor: 'var(--border)' }}>
      <h3 className="section-title">{title}</h3>
    </div>
  );
}
