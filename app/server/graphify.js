import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { atomicWrite, readIfExists } from './atomic.js';
import { parseJson } from './json.js';

const execFileAsync = promisify(execFile);

export class GraphifyError extends Error {
  constructor(message, code = 'graphify-error') {
    super(message);
    this.name = 'GraphifyError';
    this.code = code;
  }
}

const SNAPSHOT_FILES = ['graph.json', 'GRAPH_REPORT.md'];

async function probe(command, args = ['--version']) {
  try {
    const { stdout } = await execFileAsync(command, args, {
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
  logger,
  runCommand = execFileAsync,
}) {
  function projectConfig(slug) {
    const project = (settings?.projects ?? []).find((entry) => entry.slug === slug);
    if (!project) {
      throw new GraphifyError(`project ${slug} is not registered in settings`, 'project-not-found');
    }
    if (!project.codePath || !fs.existsSync(project.codePath)) {
      throw new GraphifyError(`code path for ${slug} does not exist: ${project.codePath}`, 'code-path-missing');
    }
    return project;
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
        edges = Array.isArray(graph.edges) ? graph.edges.length : 0;
      } catch {
        // A malformed graph still gets snapshotted; counts stay zero.
      }
    }

    const meta = {
      generatedAt: new Date().toISOString(),
      sourceCommit: await sourceCommit(codePath),
      sourcePath: codePath,
      graphifyVersion: await probe('graphify'),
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
    async detect() {
      const [python, uv, graphify] = await Promise.all([
        probe('python'),
        probe('uv'),
        probe('graphify'),
      ]);
      return { python, uv, graphify, available: Boolean(graphify) };
    },

    async update({ slug }) {
      const project = projectConfig(slug);
      try {
        await runCommand('graphify', ['update', project.codePath], {
          cwd: project.codePath,
          encoding: 'utf8',
          windowsHide: true,
          timeout: 10 * 60_000,
          maxBuffer: 16 * 1024 * 1024,
        });
      } catch (error) {
        const detail = error.stderr?.trim() || error.message;
        throw new GraphifyError(`graphify update failed: ${detail}`, 'update-failed');
      }
      return snapshot({ slug, codePath: project.codePath });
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
      for (const project of settings?.projects ?? []) {
        const dir = snapshotDir(project.slug);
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
          slug: project.slug,
          codePath: project.codePath ?? null,
          enabled: project.graphify !== false,
          hasSnapshot: Boolean(meta),
          meta,
        });
      }
      return { detection, projects };
    },
  };
}
