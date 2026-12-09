import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, loadSession } from './api.js';
import Board from './components/Board.jsx';
import Connect from './components/Connect.jsx';
import Dashboard from './components/Dashboard.jsx';
import Data from './components/Data.jsx';
import { Dialog } from './components/Dialog.jsx';
import Distill from './components/Distill.jsx';
import Import from './components/Import.jsx';
import Editor from './components/Editor.jsx';
import Graphify from './components/Graphify.jsx';
import Health from './components/Health.jsx';
import Help from './components/Help.jsx';
import Backups from './components/Backups.jsx';
import MapView from './components/Map.jsx';
import Settings from './components/Settings.jsx';
import Tree from './components/Tree.jsx';
import { EmptyState, Icon, IconButton, QuickMenu, confirmAction } from './components/ui.jsx';
import { translator } from './i18n.js';

const TABS = [
  'dashboard',
  'memory',
  'inbox',
  'distill',
  'data',
  'board',
  'map',
  'import',
  'graphify',
  'connect',
  'health',
  'help',
  'backups',
];

function quietNow(config) {
  const quiet = config?.quietHours;
  if (!quiet?.enabled) {
    return false;
  }
  const toMinutes = (value) => {
    const [hours, minutes] = String(value ?? '00:00').split(':').map(Number);
    return hours * 60 + minutes;
  };
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();
  const from = toMinutes(quiet.from ?? '23:00');
  const to = toMinutes(quiet.to ?? '08:00');
  return from <= to ? current >= from && current < to : current >= from || current < to;
}

function playTone() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      return;
    }
    const context = new Ctx();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.25);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.3);
  } catch {
    // Audio is best-effort; the notification still appears.
  }
}

export default function App() {
  const [session, setSession] = useState(null);
  const [tab, setTab] = useState('dashboard');
  const [settingsTab, setSettingsTab] = useState('general');
  const [lang, setLang] = useState(localStorage.getItem('reclastmem.lang') ?? 'en');
  const [theme, setTheme] = useState(localStorage.getItem('reclastmem.theme') ?? 'dark');
  const [tree, setTree] = useState([]);
  const [dataFocus, setDataFocus] = useState(null);
  const [assetFocus, setAssetFocus] = useState(null);
  const [mapTarget, setMapTarget] = useState(null);
  const [file, setFile] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [toast, setToast] = useState(null);
  const [alertBox, setAlertBox] = useState(null);
  const [confirmBox, setConfirmBox] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unread, setUnread] = useState(0);
  const [showNotifications, setShowNotifications] = useState(false);
  const [git, setGit] = useState(null);
  const [diff, setDiff] = useState(null);
  const [online, setOnline] = useState(true);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sidebar, setSidebar] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem('reclastmem.sidebar') === 'collapsed',
  );
  const toastTimer = useRef(null);
  const lastUnread = useRef(0);

  const t = useMemo(() => translator(lang), [lang]);

  const notify = useCallback(
    (message, kind = 'info') => {
      // A stopped service is already shown by the header badge; do not stack a
      // "Failed to fetch" popup on top of it.
      if (kind === 'error' && /failed to fetch|networkerror|load failed/i.test(String(message))) {
        setOnline(false);
        return;
      }
      const popup = session?.settings?.general?.alerts !== 'toast';
      if ((kind === 'error' || kind === 'warn') && popup) {
        setAlertBox({ message, severity: kind });
        return;
      }
      setToast({ message, kind });
      if (toastTimer.current) {
        clearTimeout(toastTimer.current);
      }
      toastTimer.current = setTimeout(() => setToast(null), 4500);
    },
    [session],
  );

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
    window.reclastmemConfirm = (message, options = {}) =>
      new Promise((resolve) => setConfirmBox({ message, ...options, resolve }));
    return () => {
      delete window.reclastmemConfirm;
    };
  }, []);

  function resolveConfirm(value) {
    confirmBox?.resolve(value);
    setConfirmBox(null);
  }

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

  useEffect(() => {
    if (!session) {
      return undefined;
    }
    let active = true;

    async function loadNotifications() {
      try {
        const data = await api.notifications();
        if (!active) {
          return;
        }
        setNotifications(data.notifications ?? []);
        setUnread(data.unread ?? 0);
        const config = session.settings?.notifications ?? {};
        if (data.unread > lastUnread.current && config.enabled !== false) {
          const first = (data.notifications ?? []).find((item) => !item.readAt);
          if (first && config.uiToast !== false && !quietNow(config)) {
            notify(t(first.titleKey, first.params), 'info');
          }
          if (config.sound !== false && !quietNow(config)) {
            playTone();
          }
        }
        lastUnread.current = data.unread ?? 0;
      } catch {
        // The next poll retries.
      }
    }

    loadNotifications();
    const timer = setInterval(loadNotifications, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [session, notify, t]);

  async function openMemoryFolder() {
    try {
      await api.openFolder('memory');
      try {
        await navigator.clipboard.writeText(session?.memoryRoot ?? '');
        notify(t('quick.folderOpenedCopied'), 'ok');
      } catch {
        notify(t('quick.folderOpened'), 'ok');
      }
    } catch {
      try {
        await navigator.clipboard.writeText(session?.memoryRoot ?? '');
        notify(t('quick.folderCopied'), 'info');
      } catch {
        notify(`${t('quick.folderFailed')}: ${session?.memoryRoot ?? ''}`, 'warn');
      }
    }
  }

  async function openNotification(item) {
    if (!item.readAt) {
      try {
        await api.readNotification(item.id);
        setNotifications((current) =>
          current.map((entry) =>
            entry.id === item.id ? { ...entry, readAt: new Date().toISOString() } : entry,
          ),
        );
        setUnread((value) => Math.max(0, value - 1));
      } catch (error) {
        notify(error.message, 'error');
      }
    }
  }

  async function markAllNotifications() {
    try {
      await api.readAllNotifications();
      const stamp = new Date().toISOString();
      setNotifications((current) => current.map((entry) => ({ ...entry, readAt: entry.readAt ?? stamp })));
      setUnread(0);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  const openFile = useCallback(
    async (path, node) => {
      if (path.startsWith('data/')) {
        if (node?.type === 'asset') {
          setAssetFocus(path);
          setTab('data');
          setSidebar(false);
          setResults(null);
          return;
        }
        const parts = path.split('/');
        if (node?.type === 'dataset' || parts.length === 2) {
          setDataFocus(parts[1] ?? null);
          setTab('data');
          setSidebar(false);
          setResults(null);
          return;
        }
      }
      if (dirty && file && !(await confirmAction(t('editor.unsaved')))) {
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
        if (error.code === 'not-found' || /ENOENT/.test(error.message ?? '')) {
          refreshTree().catch(() => {});
          notify(t('editor.fileGone'), 'warn');
        } else {
          notify(error.message, 'error');
        }
      }
    },
    [dirty, file, notify, refreshTree, t],
  );

  const saveFile = useCallback(async () => {
    if (!file) {
      return;
    }
    setBusy(true);
    try {
      const result = await api.saveFile(file.path, file.content, file.mtimeMs);
      if (result.conflict) {
        if (await confirmAction(t('editor.reloadConfirm'))) {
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
      let result;
      try {
        result = await api.gitPush();
      } catch (error) {
        if (error.code !== 'destructive-push') {
          throw error;
        }
        // A shrink is never silent: show what is removed and ask once.
        const proceed = await confirmAction(t('common.pushDestructive', { message: error.message }), {
          title: t('common.pushDestructiveTitle'),
          confirmLabel: t('common.push'),
          danger: true,
        });
        if (!proceed) {
          return;
        }
        result = await api.gitPush(true);
      }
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
          <span className="md:hidden">
            <IconButton
              icon="menu"
              label={sidebar ? t('tree.filesClose') : t('tree.filesOpen')}
              onClick={() => setSidebar((value) => !value)}
              className="shrink-0"
            />
          </span>

          <span className="hidden md:inline-flex">
            <IconButton
              icon="panelleft"
              label={sidebarCollapsed ? t('tree.expand') : t('tree.collapse')}
              onClick={() => {
                const next = !sidebarCollapsed;
                setSidebarCollapsed(next);
                localStorage.setItem('reclastmem.sidebar', next ? 'collapsed' : 'open');
              }}
              className="shrink-0"
            />
          </span>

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
            <span className="hidden items-center gap-1.5 sm:inline-flex">
              <button
                type="button"
                className="btn"
                onClick={showDiff}
                disabled={changeCount === 0}
              >
                {t('common.diff')}
              </button>
              <button
                type="button"
                className="btn"
                onClick={push}
                disabled={busy || changeCount === 0}
              >
                {t('common.push')}
              </button>
            </span>
            <span className="relative inline-flex">
              <IconButton
                icon="bell"
                label={t('notifications.title')}
                onClick={() => setShowNotifications((value) => !value)}
              />
              {unread > 0 && (
                <span
                  className="absolute -right-1 -top-1 min-w-[15px] rounded-full px-1 text-center text-[9px] font-semibold leading-[15px]"
                  style={{ background: 'var(--danger)', color: '#fff' }}
                >
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </span>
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

        <div
          className="flex items-center gap-2 border-b px-2 sm:px-3"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="min-w-0 flex-1">{nav}</div>
          <div className="ml-auto shrink-0">
            <QuickMenu
              t={t}
              onOpenFolder={openMemoryFolder}
              onMcp={() => setTab('connect')}
              onAgents={() => {
                setSettingsTab('agents');
                setTab('settings');
              }}
              onDistill={() => setTab('distill')}
              onSettings={() => setTab('settings')}
            />
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside
          id="file-tree"
          className={`${sidebar ? 'flex' : 'hidden'} ${
            sidebarCollapsed ? 'md:hidden' : 'md:flex'
          } min-h-0 w-full min-w-0 shrink-0 flex-col overflow-x-hidden border-b md:w-[248px] md:border-b-0 md:border-r`}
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
                  />
                )}
                {tab === 'inbox' && <Inbox t={t} notify={notify} onOpen={openFile} />}
                {tab === 'distill' && (
          <Distill
            t={t}
            notify={notify}
            onApplied={() => {
              refreshTree().catch(() => {});
              refreshGit().catch(() => {});
            }}
          />
        )}
                {tab === 'data' && (
          <Data
            t={t}
            notify={notify}
            focusId={dataFocus}
            focusAsset={assetFocus}
            onFocusHandled={() => {
              setDataFocus(null);
              setAssetFocus(null);
            }}
          />
        )}
                {tab === 'board' && (
          <Board
            t={t}
            notify={notify}
            onOpenSettings={() => {
              setSettingsTab('routines');
              setTab('settings');
            }}
          />
        )}
        {tab === 'map' && (
          <MapView
            t={t}
            notify={notify}
            target={mapTarget}
            onTargetHandled={() => setMapTarget(null)}
          />
        )}
                {tab === 'import' && (
                  <Import
                    t={t}
                    notify={notify}
                    onOpenAgents={() => {
                      setSettingsTab('agents');
                      setTab('settings');
                    }}
                    onOpenConnect={() => setTab('connect')}
                  />
                )}
                {tab === 'graphify' && (
          <Graphify
            t={t}
            notify={notify}
            onOpenMap={(slug) => {
              setMapTarget({ mode: 'code', slug });
              setTab('map');
            }}
          />
        )}
                {tab === 'connect' && (
                  <Connect
                    t={t}
                    notify={notify}
                    config={session.config}
                    online={online}
                    onHelp={() => setTab('help')}
                  />
                )}
                {tab === 'health' && <Health t={t} notify={notify} />}
                {tab === 'help' && <Help t={t} />}
        {tab === 'backups' && <Backups t={t} notify={notify} />}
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
                    onOpenHelp={() => setTab('help')}
                    initialTab={settingsTab}
                  />
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {showNotifications && (
        <div className="fixed inset-0 z-30" onClick={() => setShowNotifications(false)}>
          <div
            className="absolute right-3 top-[104px] w-[360px] max-w-[calc(100vw-24px)] overflow-hidden rounded-lg border shadow-xl"
            style={{ background: 'var(--panel)', borderColor: 'var(--border)' }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--border)' }}>
              <strong className="text-[12.5px]">{t('notifications.title')}</strong>
              <span className="muted text-[11px]">{unread}</span>
              <button
                type="button"
                className="btn btn-ghost ml-auto h-6 text-[11px]"
                onClick={() => setShowNotifications(false)}
              >
                {t('common.close')}
              </button>
            </div>
            <div className="max-h-[360px] overflow-y-auto">
              {notifications.length === 0 && (
                <p className="muted p-4 text-[12px]">{t('notifications.empty')}</p>
              )}
              {notifications.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="block w-full border-b px-3 py-2 text-left last:border-0 hover:bg-[var(--panel-2)]"
                  style={{ borderColor: 'var(--border)' }}
                  onClick={() => openNotification(item)}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: item.readAt ? 'var(--border-strong)' : 'var(--accent)' }}
                    />
                    <span className="text-[12px] font-medium">{t(item.titleKey, item.params)}</span>
                    <span className="muted ml-auto text-[10px]">
                      {new Date(item.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="muted mt-0.5 pl-3.5 text-[11px]">{t(item.bodyKey, item.params)}</p>
                </button>
              ))}
            </div>
            <div className="flex gap-1 border-t px-2 py-1.5" style={{ borderColor: 'var(--border)' }}>
              <button type="button" className="btn btn-ghost h-7 text-[11px]" onClick={markAllNotifications}>
                {t('notifications.markAll')}
              </button>
              <button
                type="button"
                className="btn btn-ghost ml-auto h-7 text-[11px]"
                onClick={() => {
                  setShowNotifications(false);
                  setTab('settings');
                }}
              >
                {t('notifications.openSettings')}
              </button>
            </div>
          </div>
        </div>
      )}

      <Dialog
        open={Boolean(confirmBox)}
        title={confirmBox?.title ?? t('alert.confirm')}
        severity={confirmBox?.severity ?? 'warn'}
        onClose={() => resolveConfirm(false)}
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => resolveConfirm(false)}>
              {t('alert.cancel')}
            </button>
            <button
              type="button"
              className={confirmBox?.danger ? 'btn btn-danger' : 'btn btn-primary'}
              onClick={() => resolveConfirm(true)}
            >
              {confirmBox?.confirmLabel ?? t('alert.confirm')}
            </button>
          </>
        }
      >
        <p className="text-[12px] leading-relaxed">{confirmBox?.message}</p>
      </Dialog>

      <Dialog
        open={Boolean(alertBox)}
        title={alertBox?.severity === 'error' ? t('alert.errorTitle') : t('alert.warnTitle')}
        severity={alertBox?.severity ?? 'info'}
        role="alertdialog"
        onClose={() => setAlertBox(null)}
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setAlertBox(null)}>
            {t('alert.ok')}
          </button>
        }
      >
        <p className="text-[12px] leading-relaxed">{alertBox?.message}</p>
      </Dialog>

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
