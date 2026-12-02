import fs from 'node:fs';
import path from 'node:path';
import { isInside } from './paths.js';

const STACK_MARKERS = [
  ['node', 'package.json'],
  ['php', 'composer.json'],
  ['python', 'pyproject.toml'],
  ['python', 'requirements.txt'],
  ['rust', 'Cargo.toml'],
  ['go', 'go.mod'],
  ['java', 'pom.xml'],
  ['ruby', 'Gemfile'],
];

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'vendor', 'target']);

export class ScanError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ScanError';
    this.code = code;
  }
}

export function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/^@[^/]+\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function detectStack(dir) {
  const stack = new Set();
  for (const [name, marker] of STACK_MARKERS) {
    if (fs.existsSync(path.join(dir, marker))) {
      stack.add(name);
    }
  }

  try {
    const entries = fs.readdirSync(dir);
    if (entries.some((entry) => entry.endsWith('.csproj') || entry.endsWith('.sln'))) {
      stack.add('dotnet');
    }
    if (entries.some((entry) => entry === 'tsconfig.json')) {
      stack.add('typescript');
    }
    if (entries.some((entry) => entry.endsWith('.php'))) {
      stack.add('php');
    }
  } catch {
    // Unreadable directory: return what we have.
  }

  return [...stack];
}

function readPackageJson(dir) {
  const file = path.join(dir, 'package.json');
  if (!fs.existsSync(file)) {
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      name: typeof parsed.name === 'string' ? parsed.name : null,
      description: typeof parsed.description === 'string' ? parsed.description : null,
      scripts: parsed.scripts && typeof parsed.scripts === 'object' ? Object.keys(parsed.scripts) : [],
    };
  } catch {
    return null;
  }
}

export function countFiles(dir, limit = 5000, depth = 0) {
  if (depth > 4) {
    return 0;
  }
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (total >= limit) {
      break;
    }
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) {
        continue;
      }
      total += countFiles(path.join(dir, entry.name), limit - total, depth + 1);
    } else if (entry.isFile()) {
      total += 1;
    }
  }
  return total;
}

async function uniqueSlug(base, { exists }) {
  if (!(await exists(base))) {
    return base;
  }
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${base}-${index}`.slice(0, 41);
    if (!(await exists(candidate))) {
      return candidate;
    }
  }
  throw new ScanError('slug-exhausted', 'could not find a free project slug');
}

/**
 * Registers an existing folder as a project and runs the first code-map scan.
 * Reuses the projects service, so archive rules and frontmatter stay identical.
 */
export async function scanProject({
  memoryRoot,
  targetPath,
  name,
  goal,
  departments = ['software'],
  runGraphify = true,
  projects,
  graphify,
  saveProjectPath,
  logger,
}) {
  const input = String(targetPath ?? '').trim();
  if (input.length === 0) {
    throw new ScanError('invalid-path', 'a project folder is required');
  }
  if (!path.isAbsolute(input)) {
    throw new ScanError('invalid-path', 'use an absolute path');
  }

  const dir = path.resolve(input);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new ScanError('not-found', `folder not found: ${dir}`);
  }
  if (isInside(memoryRoot, dir)) {
    throw new ScanError('invalid-path', 'the memory folder cannot be scanned as a project');
  }

  const pkg = readPackageJson(dir);
  const stack = detectStack(dir);
  const files = countFiles(dir);

  const base = slugify(pkg?.name ?? path.basename(dir));
  if (base.length < 2) {
    throw new ScanError('invalid-name', 'could not derive a project name from the folder');
  }

  const exists = async (candidate) =>
    fs.existsSync(path.join(memoryRoot, 'projects', candidate)) ||
    fs.existsSync(path.join(memoryRoot, 'projects', '_archived', candidate));
  const slug = await uniqueSlug(base, { exists });

  const finalName = String(name ?? pkg?.name ?? path.basename(dir)).trim();
  const finalGoal =
    String(goal ?? pkg?.description ?? `Imported from ${dir}`).trim() || `Imported from ${dir}`;

  await projects.create({
    slug,
    name: finalName,
    goal: finalGoal,
    departments,
    // The stack is a first hint; the user can refine requirements later.
    requirements: [...stack],
  });
  await saveProjectPath(slug, dir);

  let graphifyResult;
  if (runGraphify === false) {
    graphifyResult = { skipped: true, reason: 'disabled-by-request' };
  } else if (!graphify) {
    graphifyResult = { skipped: true, reason: 'graphify-unavailable' };
  } else {
    try {
      let detection = await graphify.detect();
      if (!detection.available && typeof graphify.install === 'function') {
        // A first scan should bootstrap the optional code map instead of
        // requiring a separate visit to the Code map page.
        try {
          detection = (await graphify.install()).detection;
        } catch (error) {
          graphifyResult = {
            skipped: true,
            reason: 'graphify-install-failed',
            error: error.message,
          };
        }
      }
      if (!graphifyResult) {
        if (!detection.available) {
          graphifyResult = { skipped: true, reason: 'graphify-not-installed' };
        } else {
          const meta = await graphify.update({ slug });
          graphifyResult = { ok: true, meta };
        }
      }
    } catch (error) {
      graphifyResult = { ok: false, error: error.message };
    }
  }

  logger?.info(`project scan: ${slug} from ${dir}`);

  return {
    slug,
    name: finalName,
    goal: finalGoal,
    path: dir,
    stack,
    files,
    scripts: pkg?.scripts ?? [],
    graphify: graphifyResult,
  };
}
