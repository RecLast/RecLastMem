import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../mcp.js';
import { createBoardService } from '../board.js';
import { writeManifest } from '../manifest.js';
import { createMemoryService } from '../memory-tools.js';

async function setup({ board = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-mcp-'));
  fs.mkdirSync(path.join(root, 'system'), { recursive: true });
  fs.mkdirSync(path.join(root, 'projects', 'demo'), { recursive: true });
  fs.rmSync(path.join(root, 'inbox'), { recursive: true, force: true });

  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Agent guide\n', 'utf8');
  fs.writeFileSync(path.join(root, 'system', 'INDEX.md'), '# Index\n', 'utf8');
  fs.writeFileSync(
    path.join(root, 'projects', 'demo', 'index.md'),
    `---
type: index
scope: project
owner: demo
status: active
updated: 2026-01-01
---

# Demo
`,
    'utf8',
  );
  await writeManifest(root);

  const service = createMemoryService({
    memoryRoot: root,
    now: () => new Date(2026, 10, 28, 9, 15),
  });
  const boardService = board
    ? createBoardService({ memoryRoot: root, now: () => new Date(2026, 10, 28, 9, 15) })
    : undefined;
  const server = createMcpServer({ service, version: '0.1.0', boardService });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(clientTransport);

  return {
    root,
    client,
    boardService,
    async close() {
      await client.close();
      await server.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('exposes the planned tool set', async () => {
  const ctx = await setup();
  try {
    const { tools } = await ctx.client.listTools();
    const names = tools.map((tool) => tool.name).sort();

    assert.deepEqual(names, [
      'graph_summary',
      'memory_inbox_pending',
      'memory_index',
      'memory_list',
      'memory_log',
      'memory_propose',
      'memory_read',
      'memory_read_batch',
      'memory_search',
    ]);
    assert.equal(tools.every((tool) => typeof tool.description === 'string'), true);
  } finally {
    await ctx.close();
  }
});

test('board_today returns due cards and today\'s routines', async () => {
  const ctx = await setup({ board: true });
  try {
    await ctx.boardService.createCard({ title: 'Today card', due: '2026-11-28' });
    await ctx.boardService.createRoutine({
      title: 'Daily check',
      schedule: { type: 'daily', time: '09:00' },
    });

    const result = await ctx.client.callTool({ name: 'board_today', arguments: {} });
    assert.equal(result.isError, undefined);
    const today = JSON.parse(result.content[0].text);
    assert.deepEqual(today.cards.map((card) => card.title), ['Today card']);
    assert.deepEqual(today.routines.map((routine) => routine.title), ['Daily check']);
  } finally {
    await ctx.close();
  }
});

test('memory_index returns the guide', async () => {
  const ctx = await setup();
  try {
    const result = await ctx.client.callTool({ name: 'memory_index', arguments: {} });
    assert.equal(result.isError, undefined);
    assert.match(result.content[0].text, /Agent guide/);
    assert.match(result.content[0].text, /demo/);
  } finally {
    await ctx.close();
  }
});

test('memory_log writes to the inbox and memory_read sees canonical files', async () => {
  const ctx = await setup();
  try {
    const logged = await ctx.client.callTool({
      name: 'memory_log',
      arguments: { agent: 'cursor', project: 'demo', text: 'Use sessions.' },
    });
    assert.equal(logged.isError, undefined);

    const file = path.join(ctx.root, 'inbox', '2026-11-28.md');
    assert.match(fs.readFileSync(file, 'utf8'), /### 09:15 \| cursor \| demo/);

    const read = await ctx.client.callTool({
      name: 'memory_read',
      arguments: { path: 'projects/demo/index.md' },
    });
    assert.equal(read.isError, undefined);
    assert.match(read.content[0].text, /# Demo/);
  } finally {
    await ctx.close();
  }
});

test('tool errors come back as isError results, not crashes', async () => {
  const ctx = await setup();
  try {
    const result = await ctx.client.callTool({
      name: 'memory_read',
      arguments: { path: 'inbox/2026-11-28.md' },
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /only canonical/);
  } finally {
    await ctx.close();
  }
});

test('proposal ids use the highest number so gaps do not collide', async () => {
  const ctx = await setup();
  try {
    fs.mkdirSync(path.join(ctx.root, 'proposals'), { recursive: true });
    fs.writeFileSync(path.join(ctx.root, 'proposals', '2026-11-28-001.json'), '{}');
    fs.writeFileSync(path.join(ctx.root, 'proposals', '2026-11-28-003.json'), '{}');
    const proposed = await ctx.client.callTool({
      name: 'memory_propose',
      arguments: {
        changes: [
          {
            action: 'append',
            target: 'projects/demo/index.md',
            content: '- Another fact.',
            sources: ['inbox/2026-11-28.md#09:15'],
          },
        ],
      },
    });
    assert.equal(proposed.isError, undefined);
    assert.equal(JSON.parse(proposed.content[0].text).batch, '2026-11-28-004');
  } finally {
    await ctx.close();
  }
});

test('memory_propose stores a proposal and inbox_pending sees it', async () => {
  const ctx = await setup();
  try {
    const proposed = await ctx.client.callTool({
      name: 'memory_propose',
      arguments: {
        changes: [
          {
            action: 'append',
            target: 'projects/demo/index.md',
            content: '- New fact.',
            sources: ['inbox/2026-11-28.md#09:15'],
          },
        ],
      },
    });
    assert.equal(proposed.isError, undefined);

    const pending = await ctx.client.callTool({ name: 'memory_inbox_pending', arguments: {} });
    const body = JSON.parse(pending.content[0].text);
    assert.equal(body.proposals.length, 1);
  } finally {
    await ctx.close();
  }
});
