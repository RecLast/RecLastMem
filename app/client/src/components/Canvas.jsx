import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const TOOLS = ['select', 'text', 'rect', 'ellipse', 'connect'];
const TOOL_ICONS = {
  select: 'M5 3l14 8-6 1.5L10 19z',
  text: 'M4 6h16M12 6v12M8 18h8',
  rect: 'M4 5h16v14H4z',
  ellipse: 'M12 5c5 0 8 3 8 7s-3 7-8 7-8-3-8-7 3-7 8-7z',
  connect: 'M7 17L17 7M7 7h.01M17 17h.01',
  image: 'M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4',
};

function ToolIcon({ name }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d={TOOL_ICONS[name] ?? TOOL_ICONS.select} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 2.5;

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function centre(node) {
  return { x: node.x + node.w / 2, y: node.y + node.h / 2 };
}

/** Connector endpoints: choose the facing sides from the relative position. */
const SIDES = ['top', 'right', 'bottom', 'left'];

function anchor(node, side) {
  const centreX = node.x + node.w / 2;
  const centreY = node.y + node.h / 2;
  if (side === 'top') return { x: centreX, y: node.y };
  if (side === 'bottom') return { x: centreX, y: node.y + node.h };
  if (side === 'left') return { x: node.x, y: centreY };
  return { x: node.x + node.w, y: centreY };
}

function nearestSide(node, point) {
  const distances = {
    left: Math.abs(point.x - node.x),
    right: Math.abs(point.x - (node.x + node.w)),
    top: Math.abs(point.y - node.y),
    bottom: Math.abs(point.y - (node.y + node.h)),
  };
  return Object.keys(distances).reduce((best, side) =>
    distances[side] < distances[best] ? side : best,
  );
}

function edgePoints(from, to, edge = {}) {
  if (SIDES.includes(edge.fromSide) && SIDES.includes(edge.toSide)) {
    const a = anchor(from, edge.fromSide);
    const b = anchor(to, edge.toSide);
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  }
  const a = centre(from);
  const b = centre(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { x1: from.x + from.w, y1: a.y, x2: to.x, y2: b.y }
      : { x1: from.x, y1: a.y, x2: to.x + to.w, y2: b.y };
  }
  return dy >= 0
    ? { x1: a.x, y1: from.y + from.h, x2: b.x, y2: to.y }
    : { x1: a.x, y1: from.y, x2: b.x, y2: to.y + to.h };
}

export default function Canvas({ t, notify, value, onChange }) {
  const [tool, setTool] = useState('select');
  const [selected, setSelected] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [editing, setEditing] = useState(null);
  const [linkDrag, setLinkDrag] = useState(null);
  const [selectedEdge, setSelectedEdge] = useState(null);
  const drag = useRef(null);
  const linkRef = useRef(null);
  const canvasRef = useRef(null);

  // Link mode is click-click: the first click pins the start, the line trails
  // the pointer and snaps to whatever item it is over, the second click sets
  // the end. The ref keeps mouse handlers from reading stale state.
  function updateLink(next) {
    linkRef.current = next;
    setLinkDrag(next);
  }

  const nodes = Array.isArray(value?.nodes) ? value.nodes : [];
  const edges = Array.isArray(value?.edges) ? value.edges : [];
  const latest = useRef({ nodes, edges });
  latest.current = { nodes, edges };

  function commit(nextNodes, nextEdges = edges) {
    onChange({ nodes: nextNodes, edges: nextEdges });
  }

  function toCanvas(event) {
    const rect = canvasRef.current.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left - pan.x) / zoom,
      y: (event.clientY - rect.top - pan.y) / zoom,
    };
  }

  function addNode(type, at) {
    const size = type === 'text' ? { w: 180, h: 30 } : { w: 220, h: 130 };
    const node = {
      id: uid('n'),
      type,
      x: Math.round(at.x),
      y: Math.round(at.y),
      w: size.w,
      h: size.h,
      text: type === 'text' ? t('canvas.newText') : '',
      imageId: null,
      parentId: null,
    };
    commit([...nodes, node], edges);
    setSelected(node.id);
    setTool('select');
  }

  function onBackgroundDown(event) {
    if (event.target !== event.currentTarget) {
      return;
    }
    setSelected(null);
    setSelectedEdge(null);
    if (tool === 'connect') {
      // A click on empty space abandons the pending connector.
      updateLink(null);
      return;
    }
    if (tool === 'text' || tool === 'rect' || tool === 'ellipse') {
      addNode(tool, toCanvas(event));
      return;
    }
    drag.current = { mode: 'pan', startX: event.clientX, startY: event.clientY, pan: { ...pan } };
  }

  function onNodeDown(event, node) {
    event.stopPropagation();
    if (tool === 'connect') {
      event.preventDefault();
      const point = toCanvas(event);
      const side = nearestSide(node, point);
      const current = linkRef.current;
      if (!current) {
        // First click: pin the connector to this item and start trailing.
        updateLink({ from: node.id, fromSide: side, x: point.x, y: point.y, targetId: null, targetSide: null });
      } else if (current.from === node.id) {
        // Clicking the source again cancels.
        updateLink(null);
      } else {
        // Second click: the target under the pointer completes the connector.
        const targetSide = nearestSide(node, point);
        commit(nodes, [
          ...edges,
          {
            id: uid('e'),
            from: current.from,
            to: node.id,
            fromSide: current.fromSide,
            toSide: targetSide,
            arrow: true,
          },
        ]);
        updateLink(null);
      }
      return;
    }
    setSelected(node.id);
    setSelectedEdge(null);
    const group = [node, ...nodes.filter((item) => item.parentId === node.id)];
    drag.current = {
      mode: 'node',
      id: node.id,
      startX: event.clientX,
      startY: event.clientY,
      origins: group.map((item) => ({ id: item.id, x: item.x, y: item.y })),
    };
  }

  function setText(id, text) {
    commit(
      nodes.map((node) => (node.id === id ? { ...node, text } : node)),
      edges,
    );
  }

  function centreOf(node) {
    return { x: node.x + node.w / 2, y: node.y + node.h / 2 };
  }

  function pointInside(point, node) {
    return (
      point.x >= node.x &&
      point.x <= node.x + node.w &&
      point.y >= node.y &&
      point.y <= node.y + node.h
    );
  }

  function beginLink(event, node, side) {
    event.stopPropagation();
    const point = toCanvas(event);
    updateLink({ from: node.id, fromSide: side, x: point.x, y: point.y, targetId: null, targetSide: null });
  }

  function startResize(event, node, corner) {
    event.stopPropagation();
    setSelected(node.id);
    drag.current = {
      mode: 'resize',
      id: node.id,
      corner,
      startX: event.clientX,
      startY: event.clientY,
      origin: { x: node.x, y: node.y, w: node.w, h: node.h },
    };
  }

  useEffect(() => {
    function move(event) {
      // Pending connector: trail the pointer and snap to the item under it.
      const link = linkRef.current;
      if (link) {
        const point = toCanvas(event);
        const current = latest.current;
        let target = null;
        for (let index = current.nodes.length - 1; index >= 0; index -= 1) {
          const candidate = current.nodes[index];
          if (candidate.id !== link.from && pointInside(point, candidate)) {
            target = candidate;
            break;
          }
        }
        if (target) {
          const toSide = nearestSide(target, point);
          const end = anchor(target, toSide);
          updateLink({ ...link, targetId: target.id, targetSide: toSide, x: end.x, y: end.y });
        } else {
          updateLink({ ...link, targetId: null, targetSide: null, x: point.x, y: point.y });
        }
        return;
      }
      const state = drag.current;
      if (!state) {
        return;
      }
      if (state.mode === 'pan') {
        setPan({
          x: state.pan.x + (event.clientX - state.startX),
          y: state.pan.y + (event.clientY - state.startY),
        });
        return;
      }
      const dx = (event.clientX - state.startX) / zoom;
      const dy = (event.clientY - state.startY) / zoom;
      const current = latest.current;
      if (state.mode === 'resize') {
        const next = { x: state.origin.x, y: state.origin.y, w: state.origin.w, h: state.origin.h };
        if (state.corner.includes('e')) next.w = Math.max(40, state.origin.w + dx);
        if (state.corner.includes('s')) next.h = Math.max(24, state.origin.h + dy);
        if (state.corner.includes('w')) {
          next.w = Math.max(40, state.origin.w - dx);
          next.x = state.origin.x + (state.origin.w - next.w);
        }
        if (state.corner.includes('n')) {
          next.h = Math.max(24, state.origin.h - dy);
          next.y = state.origin.y + (state.origin.h - next.h);
        }
        commit(
          current.nodes.map((node) =>
            node.id === state.id
              ? {
                  ...node,
                  x: Math.round(next.x),
                  y: Math.round(next.y),
                  w: Math.round(next.w),
                  h: Math.round(next.h),
                }
              : node,
          ),
          current.edges,
        );
        return;
      }
      const byId = new Map(state.origins.map((item) => [item.id, item]));
      commit(
        current.nodes.map((node) => {
          const origin = byId.get(node.id);
          return origin
            ? { ...node, x: Math.round(origin.x + dx), y: Math.round(origin.y + dy) }
            : node;
        }),
        current.edges,
      );
    }
    function up() {
      const state = drag.current;
      drag.current = null;
      // Connectors finish on click, not on release, so nothing to do here.
      if (!state || state.mode !== 'node') {
        return;
      }
      // Dropping a text/image over a container attaches it; outside detaches it.
      const current = latest.current;
      const moved = current.nodes.find((node) => node.id === state.id);
      if (!moved || moved.type === 'rect' || moved.type === 'ellipse') {
        return;
      }
      const point = centreOf(moved);
      const container = current.nodes.find(
        (node) =>
          node.id !== moved.id &&
          (node.type === 'rect' || node.type === 'ellipse') &&
          pointInside(point, node),
      );
      const parentId = container ? container.id : null;
      if ((moved.parentId ?? null) !== parentId) {
        commit(
          current.nodes.map((node) => (node.id === moved.id ? { ...node, parentId } : node)),
          current.edges,
        );
      }
    }
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [zoom, pan]);

  useEffect(() => {
    function onKey(event) {
      if (event.target.tagName === 'TEXTAREA' || event.target.tagName === 'INPUT') {
        return;
      }
      if (event.key === 'Escape') {
        updateLink(null);
        setSelectedEdge(null);
        setEditing(null);
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        if (selectedEdge) {
          commit(nodes, edges.filter((edge) => edge.id !== selectedEdge));
          setSelectedEdge(null);
          return;
        }
        if (!selected) {
          return;
        }
        commit(
          nodes.filter((node) => node.id !== selected && node.parentId !== selected),
          edges.filter((edge) => edge.from !== selected && edge.to !== selected),
        );
        setSelected(null);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, selectedEdge]);

  async function pickImage(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new globalThis.FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('could not read the file'));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.split(',')[1];
      const stored = await api.uploadCanvasImage({ base64, mime: file.type, name: file.name });
      const at = { x: -pan.x / zoom + 40, y: -pan.y / zoom + 40 };
      const node = {
        id: uid('n'),
        type: 'image',
        x: Math.round(at.x),
        y: Math.round(at.y),
        w: 260,
        h: 180,
        text: '',
        imageId: stored.file,
        parentId: null,
      };
      commit([...nodes, node], edges);
      setSelected(node.id);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  const selectedNode = nodes.find((node) => node.id === selected) ?? null;

  function addInside(type) {
    if (!selectedNode) {
      return;
    }
    const node = {
      id: uid('n'),
      type,
      x: selectedNode.x + 16,
      y: selectedNode.y + 16,
      w: type === 'text' ? 160 : 180,
      h: type === 'text' ? 28 : 110,
      text: type === 'text' ? t('canvas.newText') : '',
      imageId: null,
      parentId: selectedNode.id,
    };
    commit([...nodes, node], edges);
    setSelected(node.id);
  }

  function removeSelected() {
    if (selectedEdge) {
      commit(nodes, edges.filter((edge) => edge.id !== selectedEdge));
      setSelectedEdge(null);
      return;
    }
    if (!selected) {
      return;
    }
    commit(
      nodes.filter((node) => node.id !== selected && node.parentId !== selected),
      edges.filter((edge) => edge.from !== selected && edge.to !== selected),
    );
    setSelected(null);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1">
        {TOOLS.map((name) => (
          <button
            key={name}
            type="button"
            className={`btn h-7 w-7 p-0 ${tool === name ? 'btn-primary' : ''}`}
            title={t(`canvas.tool.${name}`)}
            aria-label={t(`canvas.tool.${name}`)}
            onClick={() => {
              if (name !== 'connect') {
                updateLink(null);
              }
              setTool(name);
            }}
          >
            <ToolIcon name={name} />
          </button>
        ))}
        <label
          className="btn h-7 w-7 cursor-pointer p-0"
          title={t('canvas.tool.image')}
          aria-label={t('canvas.tool.image')}
        >
          <ToolIcon name="image" />
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={pickImage}
          />
        </label>
        <button type="button" className="btn h-7 text-[11px]" onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z + 0.1))}>
          +
        </button>
        <button type="button" className="btn h-7 text-[11px]" onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z - 0.1))}>
          −
        </button>
        <button
          type="button"
          className="btn h-7 text-[11px]"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
        >
          {t('canvas.reset')}
        </button>
        <button type="button" className="btn btn-danger ml-auto h-7 text-[11px]" onClick={removeSelected} disabled={!selected && !selectedEdge}>
          {t('canvas.delete')}
        </button>
      </div>

      <div>
        <svg
          ref={canvasRef}
          className="min-h-[460px] w-full select-none rounded-lg border"
          style={{
            borderColor: 'var(--border)',
            background: 'var(--panel-2)',
            backgroundImage: 'radial-gradient(var(--border-strong) 1px, transparent 1px)',
            backgroundSize: '18px 18px',
            cursor: tool === 'select' ? 'default' : 'crosshair',
            userSelect: 'none',
          }}
          onMouseDown={onBackgroundDown}
          onWheel={(event) => {
            if (!event.ctrlKey) {
              return;
            }
            setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z - event.deltaY * 0.001)));
          }}
          role="application"
          aria-label={t('canvas.title')}
        >
          <defs>
            <marker id="canvas-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
              <path d="M0,0 L6,3 L0,6 z" fill="var(--border-strong)" />
            </marker>
          </defs>
          <g transform={`translate(${pan.x},${pan.y}) scale(${zoom})`}>
            {nodes.length === 0 && (
              <text x={24} y={40} fill="var(--muted)" fontSize={13}>
                {t('canvas.empty')}
              </text>
            )}
            {edges.map((edge) => {
              const from = nodes.find((node) => node.id === edge.from);
              const to = nodes.find((node) => node.id === edge.to);
              if (!from || !to) {
                return null;
              }
              const points = edgePoints(from, to, edge);
              const isSelected = selectedEdge === edge.id;
              return (
                <g key={edge.id}>
                  <line
                    x1={points.x1}
                    y1={points.y1}
                    x2={points.x2}
                    y2={points.y2}
                    stroke={isSelected ? 'var(--accent)' : 'var(--border-strong)'}
                    strokeWidth={isSelected ? 3 : 1.5}
                    markerEnd={edge.arrow ? 'url(#canvas-arrow)' : undefined}
                  />
                  <line
                    x1={points.x1}
                    y1={points.y1}
                    x2={points.x2}
                    y2={points.y2}
                    stroke="transparent"
                    strokeWidth={14}
                    style={{ cursor: 'pointer' }}
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelectedEdge(edge.id);
                      setSelected(null);
                    }}
                  >
                    <title>{t('canvas.deleteEdgeHint')}</title>
                  </line>
                </g>
              );
            })}
            {linkDrag &&
              (() => {
                const from = nodes.find((node) => node.id === linkDrag.from);
                if (!from) {
                  return null;
                }
                const start = anchor(from, linkDrag.fromSide);
                return (
                  <g pointerEvents="none">
                    <line
                      x1={start.x}
                      y1={start.y}
                      x2={linkDrag.x}
                      y2={linkDrag.y}
                      stroke="var(--accent)"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      markerEnd="url(#canvas-arrow)"
                    />
                    <circle cx={linkDrag.x} cy={linkDrag.y} r={linkDrag.targetId ? 5 : 3} fill="var(--accent)" />
                  </g>
                );
              })()}
            {nodes.map((node) => {
              const isSelected = node.id === selected;
              const isTarget = linkDrag?.targetId === node.id;
              const stroke = isSelected || isTarget ? 'var(--accent)' : 'var(--border)';
              const nodeCursor = tool === 'connect' ? 'crosshair' : 'move';
              if (node.type === 'text') {
                const lines = String(node.text ?? '').split('\n');
                return (
                  <g
                    key={node.id}
                    onMouseDown={(event) => onNodeDown(event, node)}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      setSelected(node.id);
                      setEditing(node.id);
                    }}
                    style={{ cursor: nodeCursor }}
                  >
                    <rect
                      x={node.x}
                      y={node.y}
                      width={node.w}
                      height={Math.max(node.h, lines.length * 16 + 8)}
                      fill="transparent"
                      stroke={isSelected || isTarget ? stroke : 'transparent'}
                      strokeWidth={isTarget ? 2 : 1}
                    />
                    {editing === node.id ? (
                      <foreignObject x={node.x} y={node.y} width={node.w} height={Math.max(60, node.h)}>
                        <textarea
                          autoFocus
                          value={node.text}
                          onChange={(event) => setText(node.id, event.target.value)}
                          onBlur={() => setEditing(null)}
                          style={{
                            width: '100%',
                            height: '100%',
                            resize: 'none',
                            border: '1px solid var(--accent)',
                            borderRadius: 4,
                            background: 'var(--panel)',
                            color: 'var(--text)',
                            font: '13px inherit',
                            padding: 4,
                          }}
                        />
                      </foreignObject>
                    ) : (
                      <text x={node.x + 4} y={node.y + 18} fill="var(--text)" fontSize={13}>
                        {lines.map((line, index) => (
                          <tspan key={index} x={node.x + 4} dy={index === 0 ? 0 : 16}>
                            {line || ' '}
                          </tspan>
                        ))}
                      </text>
                    )}
                  </g>
                );
              }
              if (node.type === 'image') {
                return (
                  <g key={node.id} onMouseDown={(event) => onNodeDown(event, node)} style={{ cursor: nodeCursor }}>
                    <rect x={node.x} y={node.y} width={node.w} height={node.h} rx={8} fill="var(--panel)" stroke={stroke} strokeWidth={isTarget ? 2 : 1} />
                    <image
                      href={`/api/canvas/image/${encodeURIComponent(node.imageId)}`}
                      x={node.x + 2}
                      y={node.y + 2}
                      width={node.w - 4}
                      height={node.h - 4}
                      preserveAspectRatio="xMidYMid slice"
                    />
                  </g>
                );
              }
              const shape =
                node.type === 'ellipse' ? (
                  <ellipse
                    cx={node.x + node.w / 2}
                    cy={node.y + node.h / 2}
                    rx={node.w / 2}
                    ry={node.h / 2}
                    fill="var(--panel)"
                    stroke={stroke}
                    strokeWidth={isTarget ? 2 : 1}
                  />
                ) : (
                  <rect x={node.x} y={node.y} width={node.w} height={node.h} rx={10} fill="var(--panel)" stroke={stroke} strokeWidth={isTarget ? 2 : 1} />
                );
              return (
                <g key={node.id} onMouseDown={(event) => onNodeDown(event, node)} style={{ cursor: nodeCursor }}>
                  {shape}
                  <text x={node.x + 12} y={node.y + 22} fill="var(--text)" fontSize={12} fontWeight={600}>
                    {node.text}
                  </text>
                  {isSelected && (
                    <g>
                      <g
                        style={{ cursor: 'pointer' }}
                        onMouseDown={(event) => event.stopPropagation()}
                        onClick={() => addInside('text')}
                      >
                        <rect x={node.x + node.w - 52} y={node.y + 6} width={20} height={18} rx={4} fill="var(--panel)" stroke="var(--accent)" />
                        <text x={node.x + node.w - 46} y={node.y + 19} fontSize={11} fill="var(--accent)">T</text>
                      </g>
                      <g
                        style={{ cursor: 'pointer' }}
                        onMouseDown={(event) => event.stopPropagation()}
                        onClick={() => addInside('image')}
                      >
                        <rect x={node.x + node.w - 26} y={node.y + 6} width={20} height={18} rx={4} fill="var(--panel)" stroke="var(--accent)" />
                        <text x={node.x + node.w - 21} y={node.y + 19} fontSize={11} fill="var(--accent)">▣</text>
                      </g>
                    </g>
                  )}
                </g>
              );
            })}
            {(() => {
              const node = nodes.find((item) => item.id === selected);
              if (!node) {
                return null;
              }
              const corners = [
                ['nw', node.x, node.y],
                ['ne', node.x + node.w, node.y],
                ['sw', node.x, node.y + node.h],
                ['se', node.x + node.w, node.y + node.h],
              ];
              return corners.map(([corner, x, y]) => (
                <rect
                  key={corner}
                  x={x - 4}
                  y={y - 4}
                  width={8}
                  height={8}
                  fill="var(--panel)"
                  stroke="var(--accent)"
                  strokeWidth={1.5}
                  style={{ cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize' }}
                  onMouseDown={(event) => startResize(event, node, corner)}
                />
              ));
            })()}
            {(() => {
              const node = nodes.find((item) => item.id === selected);
              if (!node) {
                return null;
              }
              return SIDES.map((side) => {
                const point = anchor(node, side);
                return (
                  <circle
                    key={`anchor-${side}`}
                    cx={point.x}
                    cy={point.y}
                    r={4}
                    fill="var(--panel)"
                    stroke="var(--accent)"
                    strokeWidth={1.5}
                    style={{ cursor: 'crosshair' }}
                    onMouseDown={(event) => beginLink(event, node, side)}
                  >
                    <title>{t('canvas.connectHint')}</title>
                  </circle>
                );
              });
            })()}
          </g>
        </svg>
      </div>
    </div>
  );
}
