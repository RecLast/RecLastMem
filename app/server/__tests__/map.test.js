import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MapError, createMapService } from '../map.js';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-map-'));
  fs.mkdirSync(path.join(root, 'system'), { recursive: true });
  fs.mkdirSync(path.join(root, 'departments', 'software'), { recursive: true });
  fs.mkdirSync(path.join(root, 'projects', 'demo'), { recursive: true });

  fs.writeFileSync(
    path.join(root, 'system', 'rules.md'),
    '---\ntype: rules\nscope: global\nowner: system\n---\n\n# Rules\n\nSee [[departments/software/_base]].\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(root, 'departments', 'software', '_base.md'),
    '---\ntype: rules\nscope: department\nowner: software\ndepends_on: ["[[system/rules]]"]\n---\n\n# Software\n\nRead [[rules|the rules]] first.\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(root, 'projects', 'demo', 'index.md'),
    '---\ntype: index\nscope: project\nowner: demo\nname: Demo\n---\n\n# Demo\n',
    'utf8',
  );

  return {
    root,
    service: createMapService({ memoryRoot: root }),
    close() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('memory map lists canonical files as nodes', async () => {
  const ctx = setup();
  try {
    const map = await ctx.service.memoryMap();
    const ids = map.nodes.map((node) => node.id).sort();
    assert.deepEqual(ids, [
      'departments/software/_base',
      'projects/demo/index',
      'system/rules',
    ]);
    const demo = map.nodes.find((node) => node.id === 'projects/demo/index');
    assert.equal(demo.label, 'Demo');
    assert.equal(demo.scope, 'project');
  } finally {
    ctx.close();
  }
});

test('code map reads Graphify links as edges', async () => {
  const ctx = setup();
  try {
    const graphDir = path.join(ctx.root, 'projects', 'demo', 'graphify');
    fs.mkdirSync(graphDir, { recursive: true });
    fs.writeFileSync(
      path.join(graphDir, 'graph.json'),
      JSON.stringify({
        nodes: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
          { id: 'c', label: 'C' },
        ],
        links: [
          { source: 'a', target: 'b' },
          { source: 'a', target: 'c' },
        ],
      }),
      'utf8',
    );

    const map = await ctx.service.codeMap({ slug: 'demo' });
    assert.equal(map.nodes.length, 3);
    assert.equal(map.edges.length, 2);
    assert.deepEqual(
      map.edges.map((edge) => `${edge.from}->${edge.to}`).sort(),
      ['a->b', 'a->c'],
    );
  } finally {
    ctx.close();
  }
});

test('memory map resolves wikilinks and depends_on into edges', async () => {
  const ctx = setup();
  try {
    const map = await ctx.service.memoryMap();
    const pairs = map.edges.map((edge) => `${edge.from}->${edge.to}`).sort();
    assert.ok(pairs.includes('system/rules->departments/software/_base'));
    assert.ok(pairs.includes('departments/software/_base->system/rules'));
  } finally {
    ctx.close();
  }
});

test('a project links to its primary and secondary departments, facets stay inside the project', async () => {
  const ctx = setup();
  try {
    fs.mkdirSync(path.join(ctx.root, 'departments', 'design'), { recursive: true });
    fs.writeFileSync(
      path.join(ctx.root, 'departments', 'design', '_base.md'),
      '---\ntype: rules\nscope: department\nowner: design\n---\n\n# Design\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(ctx.root, 'projects', 'demo', 'index.md'),
      '---\ntype: index\nscope: project\nowner: demo\nname: Demo\ndepartment: software\nalso: [design]\n---\n\n# Demo\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(ctx.root, 'projects', 'demo', 'design.md'),
      '---\ntype: summary\nscope: project\nowner: demo\nfacet: design\n---\n\n# Demo design\n',
      'utf8',
    );

    const map = await ctx.service.memoryMap();
    const pairs = map.edges.map((edge) => `${edge.from}->${edge.to}`);
    assert.ok(pairs.includes('projects/demo/index->departments/software/_base'));
    assert.ok(pairs.includes('projects/demo/index->departments/design/_base'));
    assert.ok(map.nodes.some((node) => node.id === 'projects/demo/design'));
    assert.ok(
      !pairs.some((pair) => pair.startsWith('projects/demo/design->departments/')),
      'a facet has no automatic department edge',
    );
  } finally {
    ctx.close();
  }
});

test('legacy departments and frontmatter links become map edges', async () => {
  const ctx = setup();
  try {
    fs.mkdirSync(path.join(ctx.root, 'departments', 'design'), { recursive: true });
    fs.writeFileSync(
      path.join(ctx.root, 'departments', 'design', '_base.md'),
      '---\ntype: rules\nscope: department\nowner: design\n---\n\n# Design\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(ctx.root, 'projects', 'demo', 'index.md'),
      '---\ntype: index\nscope: project\nowner: demo\nname: Demo\ndepartments: [software, design]\nlinks: ["[[system/rules]]"]\n---\n\n# Demo\n',
      'utf8',
    );

    const map = await ctx.service.memoryMap();
    const pairs = map.edges.map((edge) => `${edge.from}->${edge.to}`);
    assert.ok(pairs.includes('projects/demo/index->departments/software/_base'));
    assert.ok(pairs.includes('projects/demo/index->departments/design/_base'));
    assert.ok(pairs.includes('projects/demo/index->system/rules'));
  } finally {
    ctx.close();
  }
});

test('memory map skips archived and template folders', async () => {
  const ctx = setup();
  try {
    fs.mkdirSync(path.join(root(ctx), 'projects', '_archived', 'old'), { recursive: true });
    fs.writeFileSync(
      path.join(root(ctx), 'projects', '_archived', 'old', 'index.md'),
      '# Old\n',
      'utf8',
    );
    const map = await ctx.service.memoryMap();
    assert.ok(map.nodes.every((node) => !node.id.includes('_archived')));
  } finally {
    ctx.close();
  }
});

function root(ctx) {
  return ctx.root;
}

test('code map refuses a missing snapshot or a bad slug', async () => {
  const ctx = setup();
  try {
    await assert.rejects(
      () => ctx.service.codeMap({ slug: 'demo' }),
      (error) => error instanceof MapError && error.code === 'no-snapshot',
    );
    await assert.rejects(
      () => ctx.service.codeMap({ slug: '../etc' }),
      (error) => error instanceof MapError && error.code === 'invalid-project',
    );
  } finally {
    ctx.close();
  }
});
