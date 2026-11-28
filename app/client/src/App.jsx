import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, loadSession } from './api.js';
import Distill from './components/Distill.jsx';
import Editor from './components/Editor.jsx';
import Graphify from './components/Graphify.jsx';
import Health from './components/Health.jsx';
import Settings from './components/Settings.jsx';
import Tree from './components/Tree.jsx';
import { translator } from './i18n.js';

const TABS = ['memory', 'inbox', 'distill', 'graphify', 'health', 'settings'];

export default function App() {
  const [session, setSession] = useState(null);
  const [tab, setTab] = useState('memory');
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
  const toastTimer = useRef(null);

  const t = useMemo(() => translator(lang), [lang]);

  const notify = useCallback((message, kind = 'info') => {
    setToast({ message, kind });
    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
    }
    toastTimer.current = setTimeout(() => setToast(null), 4500);
  }, []);

  const applyTheme = useCallback((value) => {
    setTheme(value);
    localStorage.setItem('reclastmem.theme', value);
    document.documentElement.classList.toggle('dark', value === 'dark');
  }, []);

  const applyLanguage = useCallback((value) => {
    setLang(value);
    localStorage.setItem('reclastmem.lang', value);
  }, []);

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
          setTab('settings');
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
      if (dirty && file && !window.confirm(t('unsaved'))) {
        return;
      }
      try {
        const data = await api.file(path);
        setFile({ path: data.path, content: data.content, mtimeMs: data.mtimeMs });
        setDirty(false);
        setTab('memory');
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
        if (window.confirm('File changed on disk. Reload it?')) {
          setFile({ path: file.path, content: result.content, mtimeMs: result.mtimeMs });
          setDirty(false);
        }
      } else {
        setFile({ ...file, mtimeMs: result.mtimeMs });
        setDirty(false);
        notify(t('saved'), 'ok');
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
      notify(result.pushed ? t('push') : `${t('push')}: up-to-date`, 'ok');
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
        {online ? t('loading') : t('serviceOffline')}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <header
        className="flex flex-wrap items-center gap-3 border-b px-4 py-2"
        style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}
      >
        <div className="flex items-center gap-2">
          <img src="/logo.png" alt="" className="h-6 w-6 rounded" />
          <span className="text-sm font-semibold">{t('appName')}</span>
          <span
            className="badge"
            style={{
              color: online ? 'var(--ok)' : 'var(--danger)',
              borderColor: online ? 'var(--ok)' : 'var(--danger)',
            }}
          >
            {online ? t('serviceOnline') : t('serviceOffline')}
          </span>
        </div>

        <nav className="flex flex-wrap gap-1">
          {TABS.map((item) => (
            <button
              key={item}
              type="button"
              className={`btn ${tab === item ? 'btn-primary' : ''}`}
              onClick={() => setTab(item)}
            >
              {t(item)}
            </button>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <span className="badge">
            {changeCount} {t('changes')}
          </span>
          <button type="button" className="btn" onClick={showDiff} disabled={changeCount === 0}>
            {t('diff')}
          </button>
          <button type="button" className="btn" onClick={push} disabled={busy || changeCount === 0}>
            {t('push')}
          </button>
          <button type="button" className="btn" onClick={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? t('light') : t('dark')}
          </button>
          <button type="button" className="btn" onClick={() => applyLanguage(lang === 'en' ? 'tr' : 'en')}>
            {lang === 'en' ? 'TR' : 'EN'}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside
          className="w-64 shrink-0 overflow-y-auto border-r"
          style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}
        >
          <form onSubmit={runSearch} className="space-y-2 p-3">
            <input
              className="input"
              placeholder={t('searchPlaceholder')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button type="submit" className="btn w-full">
              {t('search')}
            </button>
          </form>

          {results ? (
            <div className="border-t px-2 py-2" style={{ borderColor: 'var(--border)' }}>
              <div className="muted mb-1 flex items-center gap-2 px-1 text-[11px]">
                <span>
                  {results.count} {t('results')}
                </span>
                <button type="button" className="btn ml-auto" onClick={() => setResults(null)}>
                  {t('close')}
                </button>
              </div>
              {results.results.map((hit, index) => (
                <button
                  key={index}
                  type="button"
                  className="tree-item"
                  onClick={() => openFile(hit.path)}
                >
                  <span className="truncate font-mono text-[11px]">{hit.path}</span>
                  <span className="muted ml-auto text-[10px]">{hit.line}</span>
                </button>
              ))}
            </div>
          ) : (
            <Tree entries={tree} selected={file?.path} onSelect={openFile} />
          )}
        </aside>

        <main className="min-w-0 flex-1 overflow-hidden">
          {tab === 'memory' && (
            <Editor
              file={file}
              dirty={dirty}
              t={t}
              onChange={(content) => {
                setFile({ ...file, content });
                setDirty(true);
              }}
              onSave={saveFile}
            />
          )}
          {tab === 'inbox' && <Inbox t={t} notify={notify} onOpen={openFile} />}
          {tab === 'distill' && <Distill t={t} notify={notify} onApplied={refreshGit} />}
          {tab === 'graphify' && <Graphify t={t} notify={notify} />}
          {tab === 'health' && <Health t={t} notify={notify} />}
          {tab === 'settings' && (
            <Settings
              t={t}
              notify={notify}
              settings={session.settings}
              machineConfig={session.config}
              onSaved={(next) => setSession({ ...session, settings: next })}
              onTheme={applyTheme}
              onLanguage={applyLanguage}
            />
          )}
        </main>
      </div>

      {toast && (
        <div
          className="fixed bottom-4 right-4 rounded-lg border px-4 py-2 text-sm shadow-lg"
          style={{
            background: 'var(--panel)',
            borderColor:
              toast.kind === 'error' ? 'var(--danger)' : toast.kind === 'warn' ? 'var(--warn)' : 'var(--ok)',
          }}
        >
          {toast.message}
        </div>
      )}

      {diff && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/50 p-6" onClick={() => setDiff(null)}>
          <div
            className="panel flex max-h-[80vh] w-full max-w-3xl flex-col rounded-lg border p-4"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-2 flex items-center">
              <strong className="text-sm">{t('diff')}</strong>
              <button type="button" className="btn ml-auto" onClick={() => setDiff(null)}>
                {t('close')}
              </button>
            </div>
            <pre className="muted mb-2 overflow-auto text-xs">{diff.stat || diff.staged || '—'}</pre>
            <pre className="flex-1 overflow-auto rounded-md p-2 text-xs" style={{ background: 'color-mix(in srgb, var(--text) 5%, transparent)' }}>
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

  return (
    <div className="space-y-4 overflow-y-auto p-4">
      <section className="panel rounded-lg border p-3">
        <h3 className="mb-2 text-sm font-semibold">{t('inbox')}</h3>
        <p className="muted mb-2 font-mono text-xs">{today?.path ?? '—'}</p>
        <pre className="max-h-72 overflow-auto rounded-md p-2 text-xs" style={{ background: 'color-mix(in srgb, var(--text) 5%, transparent)' }}>
          {today?.content || '—'}
        </pre>
      </section>

      <section className="panel rounded-lg border p-3">
        <h3 className="mb-2 text-sm font-semibold">{t('pendingDays')}</h3>
        {(pending?.pendingDays ?? []).length === 0 && <p className="muted text-xs">{t('noPending')}</p>}
        <div className="space-y-1">
          {(pending?.pendingDays ?? []).map((path) => (
            <button key={path} type="button" className="tree-item" onClick={() => onOpen(path)}>
              <span className="font-mono text-xs">{path}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
