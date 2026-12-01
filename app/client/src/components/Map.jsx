import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { Section } from './ui.jsx';

const WIDTH = 1000;
const HEIGHT = 680;
const SCOPE_COLOR = {
  global: 'var(--accent)',
  department: 'var(--warn)',
  project: 'var(--ok)',
};

/**
 * Deterministic force layout: no dependency, a few hundred nodes at most.
 * Repulsion keeps clusters apart, springs pull linked files together.
 */
function layout(nodes, edges) {
  const positions = new Map();
  nodes.forEach((node, index) => {
    const angle = (index / Math.max(1, nodes.length)) * Math.PI * 2;
    const radius = node.scope === 'global' ? 70 : node.scope === 'department' ? 200 : 300;
    positions.set(node.id, {
      x: WIDTH / 2 + Math.cos(angle) * radius,
      y: HEIGHT / 2 + Math.sin(angle) * radius,
    });
  });

  const ids = nodes.map((node) => node.id);
  const links = edges.filter((edge) => positions.has(edge.from) && positions.has(edge.to));

  for (let step = 0; step < 80; step += 1) {
    const alpha = 1 - step / 80;
    for (let i = 0; i < ids.length; i += 1) {
      const a = positions.get(ids[i]);
      for (let j = i + 1; j < ids.length; j += 1) {
        const b = positions.get(ids[j]);
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let distance = Math.hypot(dx, dy);
        if (distance < 0.01) {
          dx = 0.5;
          dy = 0.5;
          distance = 0.7;
        }
        const push = (900 * alpha) / (distance * distance);
        const ux = (dx / distance) * push;
        const uy = (dy / distance) * push;
        a.x += ux;
        a.y += uy;
        b.x -= ux;
        b.y -= uy;
      }
    }
    for (const edge of links) {
      const a = positions.get(edge.from);
      const b = positions.get(edge.to);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy) || 1;
      const pull = ((distance - 110) * 0.02 * alpha) / distance;
      a.x += dx * pull;
      a.y += dy * pull;
      b.x -= dx * pull;
      b.y -= dy * pull;
    }
    for (const id of ids) {
      const point = positions.get(id);
      point.x += (WIDTH / 2 - point.x) * 0.004;
      point.y += (HEIGHT / 2 - point.y) * 0.004;
      point.x = Math.max(30, Math.min(WIDTH - 30, point.x));
      point.y = Math.max(24, Math.min(HEIGHT - 24, point.y));
    }
  }

  // Stretch the result to the viewBox so small memories still fill the frame.
  const xs = ids.map((id) => positions.get(id).x);
  const ys = ids.map((id) => positions.get(id).y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;
  for (const id of ids) {
    const point = positions.get(id);
    point.x = 70 + ((point.x - minX) / spanX) * (WIDTH - 140);
    point.y = 50 + ((point.y - minY) / spanY) * (HEIGHT - 100);
  }

  return positions;
}

export default function MapView({ t, notify }) {
  const [mode, setMode] = useState('memory');
  const [memory, setMemory] = useState({ nodes: [], edges: [] });
  const [projects, setProjects] = useState([]);
  const [slug, setSlug] = useState('');
  const [code, setCode] = useState({ nodes: [], edges: [] });
  const [selected, setSelected] = useState(null);
  const [content, setContent] = useState('');
  const [scopes, setScopes] = useState({ global: true, department: true, project: true });
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const dragRef = useRef(null);

  const loadMemory = useCallback(async () => {
    try {
      setMemory(await api.mapMemory());
    } catch (error) {
      notify(error.message, 'error');
    }
  }, [notify]);

  useEffect(() => {
    loadMemory();
  }, [loadMemory]);

  useEffect(() => {
    api
      .graphifyStatus()
      .then((data) => {
        const list = (data.projects ?? []).filter((project) => project.hasSnapshot);
        setProjects(list);
        if (list.length > 0) {
          setSlug((current) => current || list[0].slug);
        }
      })
      .catch(() => setProjects([]));
  }, []);

  useEffect(() => {
    if (mode !== 'code' || !slug) {
      return;
    }
    api
      .mapCode(slug)
      .then((data) => setCode({ nodes: data.nodes ?? [], edges: data.edges ?? [] }))
      .catch((error) => notify(error.message, 'error'));
  }, [mode, slug, notify]);

  const visibleNodes = useMemo(
    () => (mode === 'memory' ? memory.nodes.filter((node) => scopes[node.scope]) : code.nodes),
    [mode, memory.nodes, code.nodes, scopes],
  );
  const visibleEdges = useMemo(() => {
    const ids = new Set(visibleNodes.map((node) => node.id));
    const source = mode === 'memory' ? memory.edges : code.edges;
    return source.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
  }, [mode, memory.edges, code.edges, visibleNodes]);

  const positions = useMemo(
    () => layout(visibleNodes, visibleEdges),
    [visibleNodes, visibleEdges],
  );

  async function openNode(node) {
    setSelected(node);
    setContent('');
    if (mode !== 'memory' || !node.path) {
      return;
    }
    try {
      const data = await api.file(node.path);
      setContent(String(data.content ?? '').slice(0, 4000));
    } catch (error) {
      setContent(error.message);
    }
  }

  return (
    <div className="card">
      <Section
        title={t('map.title')}
        description={t('map.subtitle')}
        count={visibleNodes.length}
        actions={
          <div className="flex items-center gap-1">
            <button
              type="button"
              className={`btn h-7 text-[11px] ${mode === 'memory' ? 'btn-primary' : ''}`}
              onClick={() => setMode('memory')}
            >
              {t('map.memory')}
            </button>
            <button
              type="button"
              className={`btn h-7 text-[11px] ${mode === 'code' ? 'btn-primary' : ''}`}
              onClick={() => setMode('code')}
            >
              {t('map.code')}
            </button>
          </div>
        }
      >
        <div className="mb-2 flex flex-wrap items-center gap-3 text-[11px]">
          {mode === 'memory' ? (
            Object.keys(SCOPE_COLOR).map((scope) => (
              <label key={scope} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={scopes[scope] !== false}
                  onChange={(event) => setScopes({ ...scopes, [scope]: event.target.checked })}
                />
                <span className="dot" style={{ background: SCOPE_COLOR[scope] }} />
                {t(`map.scope.${scope}`)}
              </label>
            ))
          ) : (
            <>
              {projects.length === 0 && <span className="muted">{t('map.noSnapshot')}</span>}
              {projects.length > 0 && (
                <select className="select h-7 py-0 text-[11px]" value={slug} onChange={(event) => setSlug(event.target.value)}>
                  {projects.map((project) => (
                    <option key={project.slug} value={project.slug}>
                      {project.slug}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
          <span className="muted ml-auto">
            {visibleNodes.length} {t('map.nodes')} · {visibleEdges.length} {t('map.edges')}
          </span>
          <span className="flex items-center gap-1">
            <button type="button" className="btn h-6 w-6 p-0 text-[11px]" onClick={() => setView((v) => ({ ...v, k: Math.min(3, v.k + 0.2) }))} aria-label="+">+</button>
            <button type="button" className="btn h-6 w-6 p-0 text-[11px]" onClick={() => setView((v) => ({ ...v, k: Math.max(0.4, v.k - 0.2) }))} aria-label="-">-</button>
            <button type="button" className="btn h-6 text-[10.5px]" onClick={() => setView({ k: 1, x: 0, y: 0 })}>{t('map.fit')}</button>
          </span>
        </div>

        <div className="flex flex-col gap-2 lg:flex-row">
          <svg
            className="min-h-[560px] flex-1 select-none rounded-lg border"
            style={{ borderColor: 'var(--border)', background: 'var(--panel-2)', userSelect: 'none' }}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            role="img"
            aria-label={t('map.title')}
            onWheel={(event) => {
              setView((v) => ({ ...v, k: Math.max(0.4, Math.min(3, v.k - event.deltaY * 0.001)) }));
            }}
            onMouseDown={(event) => {
              if (event.target !== event.currentTarget && event.target.tagName !== 'svg') {
                return;
              }
              dragRef.current = { x: event.clientX, y: event.clientY, view };
            }}
            onMouseMove={(event) => {
              const state = dragRef.current;
              if (!state) {
                return;
              }
              setView({
                ...state.view,
                x: state.view.x + (event.clientX - state.x),
                y: state.view.y + (event.clientY - state.y),
              });
            }}
            onMouseUp={() => {
              dragRef.current = null;
            }}
            onMouseLeave={() => {
              dragRef.current = null;
            }}
          >
            <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
            {visibleEdges.map((edge) => {
              const a = positions.get(edge.from);
              const b = positions.get(edge.to);
              if (!a || !b) {
                return null;
              }
              return (
                <line
                  key={edge.id}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="var(--border-strong)"
                  strokeWidth={1}
                  opacity={0.55}
                />
              );
            })}
            {visibleNodes.map((node) => {
              const point = positions.get(node.id);
              if (!point) {
                return null;
              }
              const colour =
                mode === 'memory' ? SCOPE_COLOR[node.scope] ?? 'var(--accent)' : 'var(--accent)';
              const isSelected = selected?.id === node.id;
              return (
                <g
                  key={node.id}
                  style={{ cursor: 'pointer' }}
                  onClick={() => openNode(node)}
                  onMouseDown={(event) => event.stopPropagation()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      openNode(node);
                    }
                  }}
                >
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={isSelected ? 8 : 5}
                    fill={colour}
                    stroke={isSelected ? 'var(--text)' : 'transparent'}
                    strokeWidth={2}
                  />
                  <text x={point.x + 8} y={point.y + 3} fontSize={10} fill="var(--text)" style={{ pointerEvents: 'all' }}>
                    {node.label}
                  </text>
                </g>
              );
            })}
            </g>
          </svg>

          <div className="w-full space-y-2 rounded-lg border p-3 lg:w-72" style={{ borderColor: 'var(--border)' }}>
            {!selected && <p className="muted text-[11.5px]">{t('map.pickNode')}</p>}
            {selected && (
              <>
                <div className="text-[12px] font-medium">{selected.label}</div>
                <div className="muted font-mono text-[10.5px]">{selected.path ?? selected.kind ?? ''}</div>
                {mode === 'memory' && (
                  <div className="muted text-[10.5px]">
                    {t(`map.scope.${selected.scope}`)} · {selected.type}
                  </div>
                )}
                {content && (
                  <pre className="max-h-[240px] overflow-auto whitespace-pre-wrap rounded border p-2 text-[10.5px]" style={{ borderColor: 'var(--border)' }}>
                    {content}
                  </pre>
                )}
              </>
            )}
          </div>
        </div>
      </Section>
    </div>
  );
}
