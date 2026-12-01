import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../mcp.js';
import { createMemoryService } from '../memory-tools.js';
import { createDataService } from '../data/service.js';

test('exposes and runs the data tools', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-data-mcp-'));
  const memory = createMemoryService({ memoryRoot: root });
  const dataService = createDataService({
    memoryRoot: root,
    backupsDir: path.join(root, 'backups'),
  });
  await dataService.createFromBuffer({
    id: 'films',
    name: 'Films',
    fileName: 'films.csv',
    buffer: Buffer.from('title,watched\nA,true\nB,false\n', 'utf8'),
  });

  const server = createMcpServer({ service: memory, dataService, version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(clientTransport);

  try {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    for (const name of ['data_list', 'data_schema', 'data_query', 'data_propose']) {
      assert.ok(names.includes(name), `missing ${name}`);
    }

    const query = await client.callTool({
      name: 'data_query',
      arguments: {
        dataset: 'films',
        filter: [{ column: 'watched', op: 'eq', value: 'true' }],
      },
    });
    assert.equal(query.isError, undefined);
    const parsed = JSON.parse(query.content[0].text);
    assert.equal(parsed.total, 1);
    assert.deepEqual(parsed.rows[0], ['A', 'true']);

    const proposed = await client.callTool({
      name: 'data_propose',
      arguments: {
        dataset: 'films',
        operations: [{ op: 'add_row', values: { title: 'C', watched: 'false' } }],
        reason: 'test',
        agent: 'opencode',
      },
    });
    assert.equal(proposed.isError, undefined);
    assert.equal((await dataService.listProposals()).proposals.length, 1);
  } finally {
    await client.close();
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
