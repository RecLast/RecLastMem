import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from '../atomic.js';
import { DepartmentError, createDepartmentsService } from '../departments.js';
import { createDistillEngine, DistillError } from '../distill.js';
import { GitError, createGit } from '../git.js';
import { createGraphify, GraphifyError } from '../graphify.js';
import { ProjectError, createProjectsService } from '../projects.js';
import { PathViolationError } from '../paths.js';
import { RelocateError } from '../relocate.js';
import { SecretDetectedError } from '../secrets.js';
import { TransferError, createTransfer } from '../transfer.js';
import { DataError } from '../data/error.js';
import { createDataService } from '../data/service.js';
import { BoardError, createBoardService } from '../board.js';
import { IngestError, createIngestService } from '../ingest.js';
import { QuickNoteError, createQuickNotesService } from '../quick-notes.js';
import { AgentError } from '../agents.js';
import { ClientHookError } from '../client-hooks.js';

const TREE_SKIP = new Set(['.git', 'node_modules', '.obsidian', 'dist', 'logs']);
const DATA_EXTENSIONS = new Set(['.csv', '.json', '.jsonl']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp']);

// The tray helper is a separate process without the dashboard bundle, so it
// receives the few labels it needs from the service in the active language.
export const TRAY_STRINGS = {
  en: {
    open: 'Open dashboard',
    memory: 'Open memory folder',
    notifications: 'Notifications',
    notificationsOn: 'Turn notifications off',
    notificationsOff: 'Turn notifications on',
    quit: 'Stop and exit',
    balloon: 'Running in the background. Double-click the icon to open the dashboard.',
  },
  tr: {
    open: 'Paneli aç',
    memory: 'Hafıza klasörünü aç',
    notifications: 'Bildirimler',
    notificationsOn: 'Bildirimleri kapat',
    notificationsOff: 'Bildirimleri aç',
    quit: 'Durdur ve çık',
    balloon: 'Arka planda çalışıyor. Paneli açmak için simgeye çift tıklayın.',
  },
};

export function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function buildTree(absoluteDir, root, relative = '') {
  const entries = [];
  const inData = relative === 'data' || relative.startsWith('data/');
  for (const entry of fs.readdirSync(absoluteDir, { withFileTypes: true })) {
    if (TREE_SKIP.has(entry.name)) {
      continue;
    }
    // Hide template and trash folders, but keep files such as _base.md.
    if (entry.isDirectory() && entry.name.startsWith('_')) {
      continue;
    }
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      // A dataset folder is one logical item; its data.csv/dataset.json are
      // internal files and are opened through the Data tab.
      if (inData && fs.existsSync(path.join(absoluteDir, entry.name, 'dataset.json'))) {
        entries.push({ name: entry.name, path: rel, type: 'dataset' });
        continue;
      }
      entries.push({
        name: entry.name,
        path: rel,
        type: 'dir',
        children: buildTree(path.join(absoluteDir, entry.name), root, rel),
      });
    } else if (entry.name.endsWith('.md') || entry.name === 'manifest.json') {
      entries.push({ name: entry.name, path: rel, type: 'file' });
    } else if (inData) {
      const extension = path.extname(entry.name).toLowerCase();
      if (DATA_EXTENSIONS.has(extension)) {
        entries.push({ name: entry.name, path: rel, type: 'data' });
      } else if (IMAGE_EXTENSIONS.has(extension)) {
        entries.push({ name: entry.name, path: rel, type: 'asset' });
      }
    }
  }

  return entries.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === 'dir' ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
}

export async function copyDir(source, target) {
  await fs.promises.mkdir(target, { recursive: true });
  for (const entry of await fs.promises.readdir(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      await copyDir(from, to);
    } else if (entry.isFile()) {
      await fs.promises.copyFile(from, to);
    }
  }
}

export function createGuard(logger) {
  return (handler) => async (request, reply) => {
    try {
      return await handler(request, reply);
    } catch (error) {
      if (error instanceof PathViolationError) {
        return reply.code(400).send({ error: 'invalid-path', message: error.message });
      }
      if (error instanceof SecretDetectedError) {
        return reply.code(422).send({ error: 'secret-detected', message: error.message });
      }
      if (
        error instanceof TransferError ||
        error instanceof DataError ||
        error instanceof BoardError ||
        error instanceof IngestError ||
        error instanceof QuickNoteError ||
        error instanceof AgentError ||
        error instanceof ClientHookError
      ) {
        return reply.code(400).send({ error: error.code, message: error.message });
      }
      if (error?.code === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.code(413).send({ error: 'too-large', message: 'the uploaded file is too large' });
      }
      if (typeof error?.code === 'string' && error.code.startsWith('FST_')) {
        return reply.code(400).send({ error: 'invalid-upload', message: error.message });
      }
      if (
        error instanceof DistillError ||
        error instanceof GitError ||
        error instanceof GraphifyError ||
        error instanceof RelocateError
      ) {
        return reply.code(400).send({ error: error.code, message: error.message });
      }
      logger?.error(`api ${request.method} ${request.url}: ${error.stack || error.message}`);
      return reply.code(500).send({ error: 'internal-error', message: 'internal error' });
    }
  };
}

/**
 * Builds every lazily created service and the shared helpers once, so the
 * route modules do not repeat imports or cache their own instances.
 */
export function createRouteContext(ctx) {
  const {
    memoryRoot,
    dirs,
    state,
    logger,
    version,
    repoRoot,
    dataService,
    boardService,
    ingestService,
    quickService,
  } = ctx;

  const engine = () => createDistillEngine({ memoryRoot, settings: state.settings, logger });
  const git = () => createGit({ memoryRoot, settings: state.settings, logger });
  const transfer = () =>
    createTransfer({
      memoryRoot,
      backupsDir: dirs.backupsDir,
      appVersion: version,
      logger,
    });
  const data = () =>
    dataService ??
    createDataService({
      memoryRoot,
      backupsDir: dirs.backupsDir,
      logger,
    });
  const board = () => boardService ?? createBoardService({ memoryRoot, logger });
  const quick = () => quickService ?? createQuickNotesService({ memoryRoot, logger });
  const ingest = () =>
    ingestService ??
    createIngestService({
      memoryRoot,
      dataService: data(),
      backupsDir: dirs.backupsDir,
      logger,
    });
  const graphify = () =>
    createGraphify({
      memoryRoot,
      settings: state.settings,
      projectPaths: () => state.config.projectPaths ?? {},
      logger,
    });

  const departments = () => createDepartmentsService({ memoryRoot });
  const projects = () =>
    createProjectsService({
      memoryRoot,
      templateDir: path.join(repoRoot, 'base', 'projects', '_template'),
    });

  async function saveProjectPath(slug, codePath) {
    const projectPaths = { ...(state.config.projectPaths ?? {}), [slug]: String(codePath) };
    const next = { ...state.config, projectPaths };
    await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
    state.config = next;
  }

  return {
    ...ctx,
    guard: createGuard(logger),
    engine,
    git,
    transfer,
    data,
    board,
    quick,
    ingest,
    graphify,
    departments,
    projects,
    saveProjectPath,
    async writeConfig(next) {
      await atomicWrite(dirs.configFile, `${JSON.stringify(next, null, 2)}\n`);
      state.config = next;
    },
    async clearProjectPath(slug) {
      const projectPaths = { ...(state.config.projectPaths ?? {}) };
      delete projectPaths[slug];
      await atomicWrite(
        dirs.configFile,
        `${JSON.stringify({ ...state.config, projectPaths }, null, 2)}\n`,
      );
      state.config = { ...state.config, projectPaths };
    },
  };
}

export { DepartmentError, ProjectError, DistillError, GitError, GraphifyError, RelocateError };
