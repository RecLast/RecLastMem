import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { writeManifest } from './manifest.js';

const GIT_AUTHOR = ['-c', 'user.name=RecLastMem', '-c', 'user.email=memory@reclastmem.local'];

export function isGitAvailable() {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function git(cwd, args) {
  execFileSync('git', [...GIT_AUTHOR, ...args], { cwd, stdio: 'ignore' });
}

function initRepository(root) {
  const gitDir = path.join(root, '.git');
  if (fs.existsSync(gitDir)) {
    return false;
  }
  git(root, ['init', '-b', 'main']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-m', 'chore(memory): initialize from RecLastMem base']);
  return true;
}

function ensureDirectories(root) {
  fs.mkdirSync(path.join(root, 'inbox', 'processing'), { recursive: true });
  fs.mkdirSync(path.join(root, 'proposals'), { recursive: true });
}

/** New template files that existing memory roots should receive on upgrade. */
function ensureRootGuides(root, baseDir) {
  for (const name of ['README.md']) {
    const source = path.join(baseDir, name);
    const target = path.join(root, name);
    if (fs.existsSync(source) && !fs.existsSync(target)) {
      fs.copyFileSync(source, target);
    }
  }
}

function ensureSettings(root) {
  const settingsPath = path.join(root, 'system', 'settings.json');
  const examplePath = path.join(root, 'system', 'settings.example.json');
  if (fs.existsSync(settingsPath) || !fs.existsSync(examplePath)) {
    return false;
  }
  fs.copyFileSync(examplePath, settingsPath);
  return true;
}

/**
 * Staged imports must never be committed. Older memory roots do not have the
 * line yet, so it is appended once instead of replacing their .gitignore.
 */
function ensureGeneratedIgnores(root) {
  const file = path.join(root, '.gitignore');
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    text = '';
  }
  const missing = ['_import/', 'system/map.json'].filter(
    (entry) => !new RegExp(`^${entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm').test(text),
  );
  if (missing.length === 0) {
    return;
  }
  const prefix = text.length > 0 && !text.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(file, `${text}${prefix}${missing.join('\n')}\n`, 'utf8');
}

/**
 * Creates the memory root from base/ on first run and repairs missing pieces
 * on later runs. Idempotent: running it twice changes nothing the second time.
 */
export async function ensureMemoryRoot({ root, baseDir, logger } = {}) {
  if (!root) {
    throw new Error('memory root is required');
  }
  if (!baseDir || !fs.existsSync(baseDir)) {
    throw new Error(`base template not found: ${baseDir}`);
  }

  const created = !fs.existsSync(root);

  if (created) {
    const parent = path.dirname(root);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true });
    }
    fs.cpSync(baseDir, root, { recursive: true });
    logger?.info(`memory root created at ${root}`);
  }

  ensureDirectories(root);
  ensureRootGuides(root, baseDir);
  const settingsCreated = ensureSettings(root);
  ensureGeneratedIgnores(root);
  const manifest = await writeManifest(root);

  let gitInitialized = false;
  if (isGitAvailable()) {
    gitInitialized = initRepository(root);
  } else if (logger) {
    logger.warn('git is not installed; memory backup is disabled until it is');
  }

  return {
    root,
    created,
    settingsCreated,
    gitInitialized,
    manifest,
  };
}
