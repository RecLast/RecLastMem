import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class CanvasError extends Error {
  constructor(message, code = 'canvas-error') {
    super(message);
    this.name = 'CanvasError';
    this.code = code;
  }
}

const NODE_TYPES = new Set(['text', 'image', 'rect', 'ellipse']);
const SIDES = new Set(['top', 'right', 'bottom', 'left']);
const MAX_NODES = 500;
const MAX_EDGES = 1000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MIME_EXTENSION = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const FILE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,90}\.(png|jpg|webp|gif)$/;

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Free-form canvas: text, images, containers and connectors (plan 9).
 * Stored as one small JSON file under tasks/canvas.
 */
export function createCanvasService({ memoryRoot, logger: _logger, now = () => new Date() }) {
  const attachments = path.join(memoryRoot, 'tasks', 'attachments');

  function validate({ nodes, edges }) {
    if (!Array.isArray(nodes) || !Array.isArray(edges)) {
      throw new CanvasError('nodes and edges must be arrays', 'invalid-canvas');
    }
    if (nodes.length > MAX_NODES) {
      throw new CanvasError(`at most ${MAX_NODES} nodes`, 'too-many-nodes');
    }
    if (edges.length > MAX_EDGES) {
      throw new CanvasError(`at most ${MAX_EDGES} edges`, 'too-many-edges');
    }

    const seen = new Set();
    const clean = nodes.map((node) => {
      const id = String(node?.id ?? '');
      if (!id || seen.has(id)) {
        throw new CanvasError('every node needs a unique id', 'invalid-node');
      }
      seen.add(id);
      if (!NODE_TYPES.has(node.type)) {
        throw new CanvasError(`unknown node type: ${node.type}`, 'invalid-node');
      }
      const imageId = node.imageId ? String(node.imageId) : null;
      if (node.type === 'image' && (!imageId || !FILE_PATTERN.test(imageId))) {
        throw new CanvasError('image nodes need a stored image', 'invalid-image');
      }
      return {
        id,
        type: node.type,
        x: number(node.x),
        y: number(node.y),
        w: Math.max(40, number(node.w, 160)),
        h: Math.max(24, number(node.h, 48)),
        text: String(node.text ?? '').slice(0, 4000),
        imageId,
        parentId: node.parentId ? String(node.parentId) : null,
      };
    });

    const byId = new Map(clean.map((node) => [node.id, node]));
    for (const node of clean) {
      if (!node.parentId) {
        continue;
      }
      const parent = byId.get(node.parentId);
      if (!parent) {
        throw new CanvasError(`parent not found: ${node.parentId}`, 'invalid-parent');
      }
      if (parent.type !== 'rect' && parent.type !== 'ellipse') {
        throw new CanvasError('a parent must be a container', 'invalid-parent');
      }
      if (parent.id === node.id) {
        throw new CanvasError('a node cannot contain itself', 'invalid-parent');
      }
    }

    const edgeIds = new Set();
    const cleanEdges = edges.map((edge) => {
      const id = String(edge?.id ?? '');
      if (!id || edgeIds.has(id)) {
        throw new CanvasError('every edge needs a unique id', 'invalid-edge');
      }
      edgeIds.add(id);
      if (!byId.has(String(edge.from)) || !byId.has(String(edge.to))) {
        throw new CanvasError('an edge must connect two existing nodes', 'invalid-edge');
      }
      if (String(edge.from) === String(edge.to)) {
        throw new CanvasError('an edge cannot connect a node to itself', 'invalid-edge');
      }
      return {
        id,
        from: String(edge.from),
        to: String(edge.to),
        fromSide: SIDES.has(edge.fromSide) ? edge.fromSide : 'right',
        toSide: SIDES.has(edge.toSide) ? edge.toSide : 'left',
        arrow: edge.arrow === true,
      };
    });

    return { nodes: clean, edges: cleanEdges };
  }

  async function addImage({ base64, mime, name }) {
    const extension = MIME_EXTENSION[String(mime ?? '')];
    if (!extension) {
      throw new CanvasError('only PNG, JPEG, WEBP or GIF images are allowed', 'invalid-image');
    }
    const buffer = Buffer.from(String(base64 ?? '').replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
      throw new CanvasError('image must be between 1 byte and 5 MB', 'image-too-large');
    }
    const base = String(name ?? 'image')
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    const stored = `c_${now().getTime()}_${randomUUID().slice(0, 6)}-${base || 'image'}.${extension}`;
    await fsp.mkdir(attachments, { recursive: true });
    await fsp.writeFile(path.join(attachments, stored), buffer);
    return { file: stored, mime, bytes: buffer.length };
  }

  return { addImage, validate };
}

export { FILE_PATTERN as CANVAS_IMAGE_PATTERN };
