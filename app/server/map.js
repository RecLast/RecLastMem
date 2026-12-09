import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseJson } from './json.js';
import { CANONICAL_DIRS, SKIP_DIRS, parseFrontmatter } from './manifest.js';

export class MapError extends Error {
  constructor(message, code = 'map-error') {
    super(message);
    this.name = 'MapError';
    this.code = code;
  }
}

const MAX_NODES = 300;
const MAX_EDGES = 900;
const MAX_FILE_BYTES = 512 * 1024;
const WIKILINK = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

function walk(root, dir, output) {
  const absolute = path.join(root, dir);
  if (!fs.existsSync(absolute)) {
    return;
  }
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    if (entry.isDirectory() && entry.name.startsWith('_')) {
      continue;
    }
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      walk(root, rel, output);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      output.push(rel);
    }
  }
}

function normaliseLink(value) {
  return String(value ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/, '$1')
    .replace(/^\.?\//, '')
    .replace(/\.md$/i, '')
    .replace(/\/+$/, '')
    .replace(/^\/+/, '');
}

function scopeOf(rel) {
  if (rel.startsWith('projects/')) {
    return 'project';
  }
  if (rel.startsWith('departments/')) {
    return 'department';
  }
  if (rel.startsWith('personal/')) {
    return 'personal';
  }
  return 'global';
}

/**
 * Memory graph for the map view: nodes are canonical files, edges are the
 * wikilinks and depends_on references between them (plan 10).
 */
export function createMapService({ memoryRoot, logger }) {
  async function memoryMap() {
    const files = [];
    for (const dir of CANONICAL_DIRS) {
      walk(memoryRoot, dir, files);
    }
    files.sort();

    const byId = new Map();
    const byBase = new Map();
    const nodes = [];

    for (const rel of files.slice(0, MAX_NODES)) {
      const absolute = path.join(memoryRoot, rel);
      let text = '';
      try {
        const stat = await fsp.stat(absolute);
        if (stat.size > MAX_FILE_BYTES) {
          continue;
        }
        text = await fsp.readFile(absolute, 'utf8');
      } catch {
        continue;
      }
      const { data, body } = parseFrontmatter(text);
      const heading = (body.match(/^#\s+(.+)$/m) ?? [])[1];
      const id = rel.replace(/\.md$/, '');
      const node = {
        id,
        path: rel,
        label: String(data.name ?? heading ?? path.basename(rel, '.md')).slice(0, 80),
        scope: scopeOf(rel),
        type: String(data.type ?? 'note'),
        owner: String(data.owner ?? rel.split('/')[1] ?? 'global'),
      };
      nodes.push(node);
      byId.set(id, node);
      const base = path.basename(id);
      if (!byBase.has(base)) {
        byBase.set(base, []);
      }
      byBase.get(base).push(id);

      node.links = [];
      node.depends = Array.isArray(data.depends_on) ? data.depends_on.map(normaliseLink) : [];
      if (Array.isArray(data.links)) {
        for (const link of data.links) {
          node.links.push(normaliseLink(link));
        }
      }
      // New model: department (primary) + also. Older projects only have the
      // departments list, so the first entry is treated as the primary one.
      const primary = String(data.department ?? '').trim();
      const extra = Array.isArray(data.also) ? data.also.map(String) : [];
      const legacy = Array.isArray(data.departments) ? data.departments.map(String) : [];
      const departments = primary ? [primary, ...extra] : [...legacy, ...extra];
      for (const department of departments) {
        if (department.trim()) {
          node.links.push(`departments/${department.trim()}/_base`);
        }
      }
      for (const match of body.matchAll(WIKILINK)) {
        node.links.push(normaliseLink(match[1]));
      }
    }

    function resolve(target) {
      if (!target) {
        return null;
      }
      if (byId.has(target)) {
        return target;
      }
      if (byId.has(`system/${target}`) && target.split('/').length === 1) {
        return `system/${target}`;
      }
      const suffix = [...byId.keys()].find(
        (id) => id.endsWith(`/${target}`) || id === target.split('/').pop(),
      );
      if (suffix) {
        return suffix;
      }
      const base = target.split('/').pop();
      const candidates = byBase.get(base) ?? [];
      return candidates.length === 1 ? candidates[0] : null;
    }

    const edges = [];
    const seen = new Set();
    for (const node of nodes) {
      for (const raw of [...node.links, ...node.depends]) {
        const target = resolve(raw);
        if (!target || target === node.id) {
          continue;
        }
        const key = `${node.id}->${target}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        edges.push({ id: key, from: node.id, to: target });
        if (edges.length >= MAX_EDGES) {
          break;
        }
      }
      delete node.links;
      delete node.depends;
      if (edges.length >= MAX_EDGES) {
        break;
      }
    }

    logger?.info(`map: ${nodes.length} nodes, ${edges.length} edges`);
    return { nodes, edges, truncated: files.length > MAX_NODES };
  }

  async function codeMap({ slug }) {
    if (!SLUG_PATTERN.test(String(slug ?? ''))) {
      throw new MapError('project must be a lowercase slug', 'invalid-project');
    }
    const dir = path.join(memoryRoot, 'projects', slug, 'graphify');
    const absolute = path.join(dir, 'graph.json');
    if (!fs.existsSync(absolute)) {
      throw new MapError(`no graphify snapshot for ${slug}`, 'no-snapshot');
    }

    const graph = parseJson(await fsp.readFile(absolute, 'utf8'), 'graph.json');
    const rawNodes = Array.isArray(graph.nodes) ? graph.nodes : [];
    const rawEdges = Array.isArray(graph.links)
      ? graph.links
      : Array.isArray(graph.edges)
        ? graph.edges
        : [];

    const idOf = (node) => String(node.id ?? node.name ?? node.label ?? '');
    const degree = new Map();
    for (const edge of rawEdges) {
      const from = String(edge.source ?? edge.from ?? '');
      const to = String(edge.target ?? edge.to ?? '');
      if (from && to && from !== to) {
        degree.set(from, (degree.get(from) ?? 0) + 1);
        degree.set(to, (degree.get(to) ?? 0) + 1);
      }
    }

    // Keep the most connected nodes, not the first rows of the file; otherwise
    // a large graph is mostly nodes whose neighbours were cut away.
    const nodes = rawNodes
      .slice()
      .sort((left, right) => (degree.get(idOf(right)) ?? 0) - (degree.get(idOf(left)) ?? 0))
      .slice(0, MAX_NODES)
      .map((node) => ({
        id: idOf(node),
        label: String(node.label ?? node.name ?? node.id ?? '').slice(0, 80),
        kind: String(node.file_type ?? node.type ?? node.kind ?? ''),
        sourceFile: String(node.source_file ?? node.file ?? node.path ?? '').slice(0, 300) || null,
        sourceLocation: String(node.source_location ?? node.line ?? node.loc ?? '').slice(0, 40) || null,
        community: Number.isFinite(node.community) ? node.community : null,
        communityName: String(node.community_name ?? '').slice(0, 80) || null,
        typePath: String(node.metadata?.type_path ?? '').slice(0, 120) || null,
      }));
    const ids = new Set(nodes.map((node) => node.id));
    const edges = [];
    for (const edge of rawEdges) {
      const from = String(edge.source ?? edge.from ?? '');
      const to = String(edge.target ?? edge.to ?? '');
      if (!ids.has(from) || !ids.has(to) || from === to) {
        continue;
      }
      edges.push({
        id: `${from}->${to}`,
        from,
        to,
        relation: String(edge.relation ?? edge.label ?? '').slice(0, 60) || null,
      });
      if (edges.length >= MAX_EDGES) {
        break;
      }
    }

    return {
      slug,
      nodes,
      edges,
      truncated: rawNodes.length > MAX_NODES || rawEdges.length > MAX_EDGES,
    };
  }

  return { memoryMap, codeMap };
}
