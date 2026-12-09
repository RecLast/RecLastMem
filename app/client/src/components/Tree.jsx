import { useState } from 'react';

function Node({ node, depth, selected, onSelect }) {
  const [open, setOpen] = useState(depth < 1);

  if (node.type === 'dir') {
    return (
      <div>
        <button
          type="button"
          className="tree-item"
          style={{ paddingLeft: 8 + depth * 12 }}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="muted w-3">{open ? '▾' : '▸'}</span>
          <span className="font-medium">{node.name}</span>
          <span className="muted ml-auto text-[11px]">{node.children.length}</span>
        </button>
        {open && (
          <div>
            {node.children.map((child) => (
              <Node
                key={child.path}
                node={child}
                depth={depth + 1}
                selected={selected}
                onSelect={onSelect}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  const kind =
    node.type === 'dataset'
      ? 'set'
      : node.type === 'data'
        ? 'data'
        : node.type === 'asset'
          ? 'img'
          : 'md';
  return (
    <button
      type="button"
      className={`tree-item ${selected === node.path ? 'active' : ''}`}
      style={{ paddingLeft: 8 + depth * 12 }}
      onClick={() => onSelect(node.path, node)}
    >
      <span className="muted w-3 text-[10px]">{kind}</span>
      <span className="truncate">{node.name}</span>
    </button>
  );
}

export default function Tree({ entries, selected, onSelect, t }) {
  if (!entries?.length) {
    return <p className="muted p-3 text-xs">{t('tree.noFiles')}</p>;
  }
  return (
    <div className="p-2">
      {entries.map((node) => (
        <Node key={node.path} node={node} depth={0} selected={selected} onSelect={onSelect} />
      ))}
    </div>
  );
}
