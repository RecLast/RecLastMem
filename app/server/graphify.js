import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { atomicWrite, readIfExists } from './atomic.js';
import { parseJson } from './json.js';

const execFileAsync = promisify(execFile);

const GRAPHIFY_PYTHON = '3.13';
const GRAPHIFY_PACKAGE = 'graphifyy==0.9.124';

function toolsRoot() {
  if (process.env.RECLASTMEM_TOOLS_DIR) {
    return process.env.RECLASTMEM_TOOLS_DIR;
  }
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(local, 'RecLastMem', 'tools');
}

function managedGraphify() {
  return path.join(toolsRoot(), 'bin', 'graphify.exe');
}

function uvEnvironment() {
  return {
    ...process.env,
    UV_PYTHON_INSTALL_DIR: path.join(toolsRoot(), 'python'),
    UV_TOOL_DIR: path.join(toolsRoot(), 'uv-tools'),
    UV_TOOL_BIN_DIR: path.join(toolsRoot(), 'bin'),
    UV_CACHE_DIR: path.join(toolsRoot(), 'cache'),
  };
}

const DEFAULT_GRAPHIFY_CANDIDATES =
  process.platform === 'win32'
    ? ['graphify', path.join(os.homedir(), '.local', 'bin', 'graphify.exe')]
    : ['graphify', path.join(os.homedir(), '.local', 'bin', 'graphify')];

const DEFAULT_UV_CANDIDATES =
  process.platform === 'win32'
    ? [
        path.join(path.dirname(process.execPath), 'tools', 'uv.exe'),
        path.join(process.cwd(), 'vendor', 'uv.exe'),
        'uv',
        path.join(os.homedir(), '.local', 'bin', 'uv.exe'),
      ]
    : [
        path.join(path.dirname(process.execPath), 'tools', 'uv'),
        path.join(process.cwd(), 'vendor', 'uv'),
        'uv',
        path.join(os.homedir(), '.local', 'bin', 'uv'),
      ];

export class GraphifyError extends Error {
  constructor(message, code = 'graphify-error') {
    super(message);
    this.name = 'GraphifyError';
    this.code = code;
  }
}

const SNAPSHOT_FILES = ['graph.json', 'GRAPH_REPORT.md'];

function isMissingRuntime(error) {
  const text = `${error?.message ?? ''} ${error?.stderr ?? ''}`;
  return (
    error?.code === 'ENOENT' ||
    /did not find executable|python\.exe|not found|cannot find|bulunamad/i.test(text)
  );
}

async function probe(command, args = ['--version'], runner = execFileAsync) {
  try {
    const { stdout } = await runner(command, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15_000,
    });
    return stdout.trim().split('\n')[0];
  } catch {
    return null;
  }
}

/**
 * Optional code-map integration. Everything degrades gracefully when Python,
 * uv or graphify are missing: the rest of RecLastMem keeps working.
 */
export function createGraphify({
  memoryRoot,
  settings = {},
  projectPaths = {},
  logger,
  runCommand = execFileAsync,
  candidateCommands = DEFAULT_GRAPHIFY_CANDIDATES,
  uvCommands = DEFAULT_UV_CANDIDATES,
  managedCommand = managedGraphify(),
}) {
  let resolvedCommand = 'graphify';

  function candidates() {
    return [...new Set([managedCommand, resolvedCommand, ...candidateCommands].filter(Boolean))];
  }

  function currentProjectPaths() {
    return typeof projectPaths === 'function' ? projectPaths() ?? {} : projectPaths;
  }

  function probeCommand(command) {
    return probe(command, ['--version'], runCommand);
  }
  function projectConfig(slug) {
    const codePath = currentProjectPaths()[slug];
    if (!codePath) {
      throw new GraphifyError(`project ${slug} has no code path`, 'project-not-found');
    }
    if (!fs.existsSync(codePath)) {
      throw new GraphifyError(`code path for ${slug} does not exist: ${codePath}`, 'code-path-missing');
    }
    return { slug, codePath };
  }

  function snapshotDir(slug) {
    return path.join(memoryRoot, 'projects', slug, 'graphify');
  }

  async function sourceCommit(codePath) {
    try {
      const { stdout } = await runCommand('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: codePath,
        encoding: 'utf8',
        windowsHide: true,
      });
      return stdout.trim();
    } catch {
      return null;
    }
  }

  async function snapshot({ slug, codePath }) {
    const source = path.join(codePath, 'graphify-out');
    const target = snapshotDir(slug);
    await fsp.mkdir(target, { recursive: true });

    let copied = 0;
    for (const name of SNAPSHOT_FILES) {
      const from = path.join(source, name);
      if (!fs.existsSync(from)) {
        continue;
      }
      await fsp.copyFile(from, path.join(target, name));
      copied += 1;
    }
    if (copied === 0) {
      throw new GraphifyError(`graphify-out not found in ${codePath}`, 'no-graph-output');
    }

    let nodes = 0;
    let edges = 0;
    const graphRaw = await readIfExists(path.join(target, 'graph.json'));
    if (graphRaw) {
      try {
        const graph = parseJson(graphRaw, 'graph.json');
        nodes = Array.isArray(graph.nodes) ? graph.nodes.length : 0;
        edges = Array.isArray(graph.links)
          ? graph.links.length
          : Array.isArray(graph.edges)
            ? graph.edges.length
            : 0;
      } catch {
        // A malformed graph still gets snapshotted; counts stay zero.
      }
    }

    const meta = {
      generatedAt: new Date().toISOString(),
      sourceCommit: await sourceCommit(codePath),
      sourcePath: codePath,
      graphifyVersion: await probeCommand(resolvedCommand),
      nodes,
      edges,
      snapshotBytes: SNAPSHOT_FILES.reduce((total, name) => {
        const file = path.join(target, name);
        return total + (fs.existsSync(file) ? fs.statSync(file).size : 0);
      }, 0),
    };

    await atomicWrite(path.join(target, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
    logger?.info(`graphify: snapshot for ${slug} (${nodes} nodes)`);
    return meta;
  }

  return {
    async install() {
      let uv = null;
      for (const command of uvCommands) {
        if (await probeCommand(command)) {
          uv = command;
          break;
        }
      }
      if (!uv) {
        throw new GraphifyError(
          'uv was not found; install uv first, then retry',
          'uv-missing',
        );
      }
      try {
        // Pin both sides: a moving uv-managed Python path is what broke the
        // old graphify shim. Recreate the tool with an explicit Python.
        await fsp.mkdir(toolsRoot(), { recursive: true });
        try {
          await runCommand(uv, ['python', 'install', GRAPHIFY_PYTHON], {
            encoding: 'utf8',
            windowsHide: true,
            timeout: 10 * 60_000,
            maxBuffer: 16 * 1024 * 1024,
            env: uvEnvironment(),
          });
        } catch {
          // uv tool install can still resolve Python itself.
        }
        await runCommand(
          uv,
          ['tool', 'install', '--force', '--python', GRAPHIFY_PYTHON, GRAPHIFY_PACKAGE],
          {
            encoding: 'utf8',
            windowsHide: true,
            timeout: 10 * 60_000,
            maxBuffer: 16 * 1024 * 1024,
            env: uvEnvironment(),
          },
        );
      } catch (error) {
        const detail = error.stderr?.trim() || error.message;
        throw new GraphifyError(`graphify install failed: ${detail}`, 'install-failed');
      }
      resolvedCommand = 'graphify';
      const detection = await this.detect();
      if (!detection.available) {
        throw new GraphifyError(
          'graphify was installed but is still not available; restart the app and retry',
          'install-not-visible',
        );
      }
      logger?.info(`graphify installed/updated: ${detection.graphify}`);
      return { installed: true, detection };
    },

    async detect() {
      let python = await probeCommand('python');
      if (!python) {
        try {
          const pythonRoot = path.join(toolsRoot(), 'python');
          const entries = await fsp.readdir(pythonRoot, { withFileTypes: true });
          for (const entry of entries) {
            if (!entry.isDirectory()) {
              continue;
            }
            const candidate = path.join(pythonRoot, entry.name, 'python.exe');
            if (fs.existsSync(candidate)) {
              python = await probeCommand(candidate);
              if (python) {
                break;
              }
            }
          }
        } catch {
          // No managed Python yet.
        }
      }
      let uv = null;
      for (const command of uvCommands) {
        const version = await probeCommand(command);
        if (version) {
          uv = version;
          break;
        }
      }
      let graphify = null;
      for (const command of candidates()) {
        const version = await probeCommand(command);
        if (version) {
          resolvedCommand = command;
          graphify = version;
          break;
        }
      }
      return { python, uv, graphify, available: Boolean(graphify) };
    },

    async update({ slug }) {
      const project = projectConfig(slug);
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        lastError = null;
        for (const command of candidates()) {
          try {
            await runCommand(command, ['update', project.codePath], {
              cwd: project.codePath,
              encoding: 'utf8',
              windowsHide: true,
              timeout: 10 * 60_000,
              maxBuffer: 16 * 1024 * 1024,
            });
            resolvedCommand = command;
            lastError = null;
            break;
          } catch (error) {
            lastError = error;
            // Try the next absolute candidate only when the binary is missing;
            // a real update failure is reported as is.
            if (error.code !== 'ENOENT') {
              break;
            }
          }
        }
        if (!lastError) {
          return snapshot({ slug, codePath: project.codePath });
        }
        if (attempt === 0 && isMissingRuntime(lastError)) {
          logger?.warn('graphify runtime is missing; reinstalling pinned tool');
          await this.install();
          continue;
        }
        break;
      }
      const detail = lastError?.stderr?.trim() || lastError?.message || 'unknown error';
      throw new GraphifyError(`graphify update failed: ${detail}`, 'update-failed');
    },

    /** Copies the stored snapshot back into the project's graphify-out folder. */
    async restore({ slug }) {
      const project = projectConfig(slug);
      const source = snapshotDir(slug);
      if (!fs.existsSync(source)) {
        throw new GraphifyError(`no snapshot stored for ${slug}`, 'no-snapshot');
      }

      const target = path.join(project.codePath, 'graphify-out');
      await fsp.mkdir(target, { recursive: true });
      const restored = [];
      for (const name of SNAPSHOT_FILES) {
        const from = path.join(source, name);
        if (fs.existsSync(from)) {
          await fsp.copyFile(from, path.join(target, name));
          restored.push(name);
        }
      }
      return { slug, restored, target };
    },

    async status() {
      const detection = await this.detect();
      const projects = [];
      for (const [slug, codePath] of Object.entries(currentProjectPaths())) {
        if (!fs.existsSync(path.join(memoryRoot, 'projects', slug))) {
          continue;
        }
        const dir = snapshotDir(slug);
        const metaRaw = await readIfExists(path.join(dir, 'meta.json'));
        let meta = null;
        if (metaRaw) {
          try {
            meta = parseJson(metaRaw, 'meta.json');
          } catch {
            meta = null;
          }
        }
        projects.push({
          slug,
          codePath: codePath ?? null,
          enabled: settings?.graphify?.enabled === true,
          hasSnapshot: Boolean(meta),
          meta,
        });
      }
      return { detection, projects };
    },
  };
}
